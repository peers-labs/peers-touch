package service

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

const editQueuedTurnCommand = "edit_queued_turn"

// Edit changes only the text of an existing pending request. Admission identity,
// attachments, lease, Turn identity and FIFO sequence remain owned by enqueue.
// Cancel and promotion serialize through the same Conversation row.
func (s *TurnAdmissionService) Edit(
	ctx context.Context,
	actorID string,
	request *model.EditQueuedTurnRequest,
) (*model.EditQueuedTurnResponse, error) {
	actorID = strings.TrimSpace(actorID)
	if actorID == "" || request == nil ||
		strings.TrimSpace(request.GetConversationId()) == "" ||
		strings.TrimSpace(request.GetQueueEntryId()) == "" ||
		strings.TrimSpace(request.GetUserInput()) == "" ||
		strings.TrimSpace(request.GetIdempotencyKey()) == "" ||
		request.GetExpectedEntryRevision() == 0 ||
		request.GetExpectedConversationVersion() == 0 {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest,
			"conversation, queue entry, text, idempotency key and observed revisions are required", nil)
	}
	commandBytes, err := proto.MarshalOptions{Deterministic: true}.Marshal(request)
	if err != nil {
		return nil, admissionInternal("encode queued turn edit", err)
	}
	payloadHash := sha256BytesHex(commandBytes)
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var response *model.EditQueuedTurnResponse
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Ownership precedes replay; active/pending state and CAS follow replay.
		// A lost response can be recovered even after this Turn was promoted.
		var conversation persistence.Conversation
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND actor_ptid = ?", request.GetConversationId(), actorID).
			First(&conversation).Error; err != nil {
			return errcode.New(errcode.AgentNotFound, http.StatusNotFound, "conversation not found", err)
		}
		replay, replayErr := replayQueuedTurnEditTx(tx, actorID, request.GetIdempotencyKey(), payloadHash)
		if replayErr != nil || replay != nil {
			response = replay
			return replayErr
		}
		if conversation.Status != string(domain.ConversationStatusActive) {
			return errcode.NewLifecycleTerminalMutation(conversation.ID, conversation.Status)
		}
		var entry persistence.TurnQueueEntry
		if err := tx.Where("id = ? AND conversation_id = ? AND ptid = ?",
			request.GetQueueEntryId(), conversation.ID, actorID).First(&entry).Error; err != nil {
			return errcode.New(errcode.AgentNotFound, http.StatusNotFound, "queued turn not found", err)
		}
		if entry.Status != queueStatusPending {
			return errcode.NewLifecycleTerminalMutation(entry.ID, entry.Status)
		}
		if entry.Revision != request.GetExpectedEntryRevision() {
			return errcode.NewLifecycleStaleVersion(entry.ID, request.GetExpectedEntryRevision(), entry.Revision)
		}
		if conversation.Version != request.GetExpectedConversationVersion() {
			return errcode.NewLifecycleStaleVersion(conversation.ID,
				request.GetExpectedConversationVersion(), conversation.Version)
		}
		var input model.ExecuteTurnRequest
		if err := proto.Unmarshal(entry.RequestPayload, &input); err != nil {
			return admissionInternal("decode queued turn for edit", err)
		}
		if input.GetProcessSource() != nil {
			return errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest,
				"process observations have immutable input and cannot be edited as user text", nil)
		}
		input.UserInput = request.GetUserInput()
		nextPayload, err := proto.MarshalOptions{Deterministic: true}.Marshal(&input)
		if err != nil {
			return admissionInternal("encode edited queued turn", err)
		}
		now := s.now()
		turn := tx.Model(&persistence.AgentTurn{}).
			Where("id = ? AND conversation_id = ? AND status = ?",
				entry.AdmittedTurnID, conversation.ID, string(domain.TurnStatusQueued)).
			Update("user_input", request.GetUserInput())
		if turn.Error != nil {
			return admissionInternal("edit bound queued turn input", turn.Error)
		}
		if turn.RowsAffected != 1 {
			return errcode.New(errcode.AgentInvalidSourceState, http.StatusConflict,
				"queued turn has no pending bound Turn", nil)
		}
		entry.RequestPayload = nextPayload
		entry.Revision++
		entry.UpdatedAt = now
		if err := tx.Save(&entry).Error; err != nil {
			return admissionInternal("persist queued turn edit", err)
		}
		nextVersion := conversation.Version + 1
		if err := tx.Model(&conversation).Updates(map[string]interface{}{
			"version": nextVersion, "updated_at": now,
		}).Error; err != nil {
			return admissionInternal("advance queued edit conversation", err)
		}
		var position int64
		if err := tx.Model(&persistence.TurnQueueEntry{}).
			Where("conversation_id = ? AND status = ? AND queue_sequence <= ?",
				conversation.ID, queueStatusPending, entry.QueueSequence).Count(&position).Error; err != nil {
			return admissionInternal("read edited queue position", err)
		}
		response = &model.EditQueuedTurnResponse{
			Entry: queueEntryToProto(&entry, uint32(position)), ConversationVersion: nextVersion,
		}
		responseBytes, err := protojson.Marshal(response)
		if err != nil {
			return admissionInternal("encode queued edit result", err)
		}
		if err := tx.Create(&persistence.RevisionCommand{
			ID: generateID("revision"), Ptid: actorID, CommandKind: editQueuedTurnCommand,
			IdempotencyKey: request.GetIdempotencyKey(), PayloadHash: payloadHash,
			ResponseJSON: string(responseBytes), CreatedAt: now,
		}).Error; err != nil {
			return admissionInternal("persist queued edit command", err)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return response, nil
}

func replayQueuedTurnEditTx(
	tx *gorm.DB, actorID, key, payloadHash string,
) (*model.EditQueuedTurnResponse, error) {
	var command persistence.RevisionCommand
	err := tx.Where("ptid = ? AND command_kind = ? AND idempotency_key = ?",
		actorID, editQueuedTurnCommand, key).First(&command).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, admissionInternal("read queued edit command", err)
	}
	if command.PayloadHash != payloadHash {
		return nil, errcode.NewAdmissionDuplicateConflict(key, command.ID)
	}
	var response model.EditQueuedTurnResponse
	if err := protojson.Unmarshal([]byte(command.ResponseJSON), &response); err != nil {
		return nil, admissionInternal("decode stored queued edit result", err)
	}
	response.Replayed = true
	return &response, nil
}
