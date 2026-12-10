package service

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

const controlTurnQueueCommand = "control_turn_queue"

type queueTurnCanceller interface {
	RequestCancelTurn(context.Context, string, *model.CancelTurnRequest) (*model.CancelTurnResponse, error)
}

func (s *TurnAdmissionService) SetQueueTurnCanceller(canceller queueTurnCanceller) {
	s.queueTurnCanceller = canceller
}

func queueControlConflict() error {
	return errcode.New(errcode.AgentInvalidSourceState, http.StatusConflict,
		"queue control confirmation or selected-entry promotion is pending", nil)
}

func requireQueueMutable(conversation *persistence.Conversation) error {
	if len(conversation.QueueControlBarrier) > 0 || conversation.QueueRunNextEntryID != "" {
		return queueControlConflict()
	}
	return nil
}

// One row lock and the original revision ledger own all queue mutations.
// Cancellation happens after commit, outside the Conversation lock.
func (s *TurnAdmissionService) Control(
	ctx context.Context, actorID string, request *model.ControlTurnQueueRequest,
) (*model.ControlTurnQueueResponse, error) {
	actorID = strings.TrimSpace(actorID)
	if actorID == "" || request == nil || request.GetConversationId() == "" ||
		request.GetIdempotencyKey() == "" || request.GetExpectedConversationVersion() == 0 ||
		request.GetAction() < model.TurnQueueControlAction_TURN_QUEUE_CONTROL_ACTION_PAUSE ||
		request.GetAction() > model.TurnQueueControlAction_TURN_QUEUE_CONTROL_ACTION_STOP_ALL {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest,
			"conversation, action, idempotency key and observed version are required", nil)
	}
	input, err := proto.MarshalOptions{Deterministic: true}.Marshal(request)
	if err != nil {
		return nil, admissionInternal("encode queue control", err)
	}
	payloadHash := sha256BytesHex(input)
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var response *model.ControlTurnQueueResponse
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Ownership before replay; replay before lifecycle/CAS.
		var conversation persistence.Conversation
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND actor_ptid = ?", request.GetConversationId(), actorID).
			First(&conversation).Error; err != nil {
			return errcode.New(errcode.AgentNotFound, http.StatusNotFound, "conversation not found", err)
		}
		var command persistence.RevisionCommand
		err := tx.Where("ptid = ? AND command_kind = ? AND idempotency_key = ?",
			actorID, controlTurnQueueCommand, request.GetIdempotencyKey()).First(&command).Error
		if err == nil {
			if command.PayloadHash != payloadHash {
				return errcode.NewAdmissionDuplicateConflict(request.GetIdempotencyKey(), command.ID)
			}
			response = &model.ControlTurnQueueResponse{}
			if err := protojson.Unmarshal([]byte(command.ResponseJSON), response); err != nil {
				return admissionInternal("decode queue control replay", err)
			}
			response.Replayed = true
			return nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return admissionInternal("read queue control command", err)
		}
		if conversation.Status != string(domain.ConversationStatusActive) {
			return errcode.NewLifecycleTerminalMutation(conversation.ID, conversation.Status)
		}
		if err := requireQueueMutable(&conversation); err != nil {
			return err
		}
		if conversation.Version != request.GetExpectedConversationVersion() {
			return errcode.NewLifecycleStaleVersion(conversation.ID,
				request.GetExpectedConversationVersion(), conversation.Version)
		}
		commandID := generateID("revision")
		response = &model.ControlTurnQueueResponse{
			CommandId: commandID, Status: model.TurnQueueControlStatus_TURN_QUEUE_CONTROL_STATUS_APPLIED,
		}
		switch request.GetAction() {
		case model.TurnQueueControlAction_TURN_QUEUE_CONTROL_ACTION_PAUSE:
			conversation.QueuePaused = true
		case model.TurnQueueControlAction_TURN_QUEUE_CONTROL_ACTION_RESUME:
			conversation.QueuePaused = false
		case model.TurnQueueControlAction_TURN_QUEUE_CONTROL_ACTION_REORDER:
			if err := reorderPendingQueueTx(tx, &conversation, request.GetOrderedQueueEntryIds(), s.now()); err != nil {
				return err
			}
		default:
			if err := s.validateQueueBarrierTx(ctx, tx, actorID, &conversation, request); err != nil {
				return err
			}
			barrier := &model.TurnQueueControlBarrier{
				CommandId: commandID, Request: request, PreviousPaused: conversation.QueuePaused,
			}
			conversation.QueueControlBarrier, err = proto.Marshal(barrier)
			if err != nil {
				return admissionInternal("encode queue cancellation barrier", err)
			}
			conversation.QueuePaused = true
			conversation.QueueControlCheckedAt = nil
			response.Status = model.TurnQueueControlStatus_TURN_QUEUE_CONTROL_STATUS_PENDING
			response.StoppedTurnId = request.GetCurrentTurnId()
		}
		conversation.Version++
		conversation.UpdatedAt = s.now()
		if err := tx.Save(&conversation).Error; err != nil {
			return admissionInternal("persist queue control", err)
		}
		response.Queue, err = listQueuedTurnsTx(tx, &conversation)
		if err != nil {
			return err
		}
		encoded, err := protojson.Marshal(response)
		if err != nil {
			return admissionInternal("encode queue control receipt", err)
		}
		return tx.Create(&persistence.RevisionCommand{
			ID: commandID, Ptid: actorID, CommandKind: controlTurnQueueCommand,
			IdempotencyKey: request.GetIdempotencyKey(), PayloadHash: payloadHash,
			ResponseJSON: string(encoded), CreatedAt: s.now(),
		}).Error
	})
	if err != nil {
		return nil, err
	}
	if response.GetStatus() == model.TurnQueueControlStatus_TURN_QUEUE_CONTROL_STATUS_PENDING {
		// An accepted barrier remains a queryable PENDING receipt on failure.
		// The existing worker retries this original identity after restart.
		applied, reconcileErr := s.reconcileQueueControl(ctx, actorID, request.GetConversationId())
		if reconcileErr == nil && applied != nil && applied.CommandId == response.CommandId {
			applied.Replayed = response.Replayed
			response = applied
		}
	}
	return response, nil
}

func (s *TurnAdmissionService) validateQueueBarrierTx(
	ctx context.Context, tx *gorm.DB, actorID string, conversation *persistence.Conversation,
	request *model.ControlTurnQueueRequest,
) error {
	var active []persistence.AgentTurn
	if err := tx.Where("conversation_id = ? AND status IN ?", conversation.ID,
		[]string{string(domain.TurnStatusRunning), string(domain.TurnStatusWaitingLocalTool)}).
		Find(&active).Error; err != nil {
		return admissionInternal("read observed active Turn", err)
	}
	if len(active) > 1 || (len(active) == 1 && active[0].ID != request.GetCurrentTurnId()) {
		return queueControlConflict()
	}
	if request.GetCurrentTurnId() != "" {
		var turn persistence.AgentTurn
		if err := tx.Where("id = ? AND conversation_id = ?", request.GetCurrentTurnId(), conversation.ID).
			First(&turn).Error; err != nil {
			return errcode.New(errcode.AgentNotFound, http.StatusNotFound, "observed Turn not found", err)
		}
		if len(active) == 0 && !isTerminalTurnDomainStatus(domain.TurnStatus(turn.Status)) {
			return queueControlConflict()
		}
	} else if request.GetAction() != model.TurnQueueControlAction_TURN_QUEUE_CONTROL_ACTION_RUN_NOW {
		return errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "observed Turn is required", nil)
	}
	if request.GetAction() != model.TurnQueueControlAction_TURN_QUEUE_CONTROL_ACTION_RUN_NOW {
		return nil
	}
	var entry persistence.TurnQueueEntry
	if err := tx.Where("id = ? AND conversation_id = ? AND ptid = ? AND status = ?",
		request.GetQueueEntryId(), conversation.ID, actorID, queueStatusPending).First(&entry).Error; err != nil {
		return errcode.New(errcode.AgentNotFound, http.StatusNotFound, "pending request not found", err)
	}
	if entry.Revision != request.GetExpectedEntryRevision() {
		return errcode.NewLifecycleStaleVersion(entry.ID, request.GetExpectedEntryRevision(), entry.Revision)
	}
	var frozen model.ExecuteTurnRequest
	if err := proto.Unmarshal(entry.RequestPayload, &frozen); err != nil {
		return admissionInternal("decode selected queued request", err)
	}
	if err := verifyQueuedModelSelectionTx(tx, actorID, &entry, &frozen); err != nil {
		return err
	}
	if s.requestPreflight == nil {
		return queueControlConflict()
	}
	selection, err := s.requestPreflight(ctx, actorID, &frozen)
	if err != nil {
		return err
	}
	if err := selection.validate(); err != nil {
		return err
	}
	if selection.ProviderID != frozen.GetProvider() || selection.ModelID != frozen.GetModel() {
		return invalidModelSelection("selected queued model identity changed", nil)
	}
	return nil
}

func reorderPendingQueueTx(tx *gorm.DB, conversation *persistence.Conversation, ids []string, now time.Time) error {
	var entries []persistence.TurnQueueEntry
	if err := tx.Where("conversation_id = ? AND status = ?", conversation.ID, queueStatusPending).
		Order("queue_sequence ASC").Find(&entries).Error; err != nil {
		return admissionInternal("read complete queue order", err)
	}
	byID := make(map[string]persistence.TurnQueueEntry, len(entries))
	for _, entry := range entries {
		byID[entry.ID] = entry
	}
	if len(ids) != len(entries) {
		return errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "complete queue order is required", nil)
	}
	// Reuse the existing sequence slots, so all subsequent enqueues sort after them.
	for index, id := range ids {
		entry, exists := byID[id]
		if !exists {
			return errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "queue order contains duplicate or foreign ID", nil)
		}
		delete(byID, id)
		if entry.QueueSequence == entries[index].QueueSequence {
			continue
		}
		if err := tx.Model(&persistence.TurnQueueEntry{}).Where("id = ?", id).
			Updates(map[string]interface{}{
				"queue_sequence": entries[index].QueueSequence, "revision": entry.Revision + 1, "updated_at": now,
			}).Error; err != nil {
			return admissionInternal("persist queue order", err)
		}
	}
	return nil
}

// ReconcilePendingQueueControls belongs to the original Turn queue worker.
func (s *TurnAdmissionService) ReconcilePendingQueueControls(ctx context.Context) error {
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	var conversations []persistence.Conversation
	if err := db.WithContext(ctx).Where("queue_control_barrier IS NOT NULL AND length(queue_control_barrier) > 0").
		Order("CASE WHEN queue_control_checked_at IS NULL THEN 0 ELSE 1 END ASC").
		Order("queue_control_checked_at ASC").Order("id ASC").Limit(32).Find(&conversations).Error; err != nil {
		return admissionInternal("read pending queue barriers", err)
	}
	var firstError error
	for _, conversation := range conversations {
		// Rotate attempted barriers without changing user-visible updated_at or
		// business revision. An unavailable Turn cannot monopolize the batch.
		if err := db.WithContext(ctx).Model(&persistence.Conversation{}).
			Where("id = ? AND queue_control_barrier = ?", conversation.ID, conversation.QueueControlBarrier).
			UpdateColumn("queue_control_checked_at", s.now()).Error; err != nil {
			if firstError == nil {
				firstError = err
			}
			continue
		}
		if _, err := s.reconcileQueueControl(ctx, conversation.ActorPTID, conversation.ID); err != nil {
			if firstError == nil {
				firstError = err
			}
		}
	}
	return firstError
}

func (s *TurnAdmissionService) reconcileQueueControl(
	ctx context.Context, actorID, conversationID string,
) (*model.ControlTurnQueueResponse, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var conversation persistence.Conversation
	if err := db.WithContext(ctx).Where("id = ? AND actor_ptid = ?", conversationID, actorID).
		First(&conversation).Error; err != nil {
		return nil, err
	}
	if len(conversation.QueueControlBarrier) == 0 {
		return nil, nil
	}
	var barrier model.TurnQueueControlBarrier
	if err := proto.Unmarshal(conversation.QueueControlBarrier, &barrier); err != nil || barrier.Request == nil {
		return nil, admissionInternal("decode pending queue barrier", err)
	}
	turnID := barrier.Request.GetCurrentTurnId()
	status := ""
	if turnID != "" {
		var turn persistence.AgentTurn
		if err := db.WithContext(ctx).Where("id = ? AND conversation_id = ?", turnID, conversationID).
			First(&turn).Error; err != nil {
			return nil, err
		}
		if !isTerminalTurnDomainStatus(domain.TurnStatus(turn.Status)) {
			if s.queueTurnCanceller == nil {
				return nil, queueControlConflict()
			}
			if _, err := s.queueTurnCanceller.RequestCancelTurn(ctx, actorID, &model.CancelTurnRequest{TurnId: turnID}); err != nil {
				// Completion can win cancellation; exact terminal readback below arbitrates.
				var business *errcode.BizError
				if !errors.As(err, &business) || business.Code != errcode.AgentLifecycleTerminalMutation {
					return nil, err
				}
			}
		}
		if err := db.WithContext(ctx).Where("id = ? AND conversation_id = ?", turnID, conversationID).
			First(&turn).Error; err != nil {
			return nil, err
		}
		if !isTerminalTurnDomainStatus(domain.TurnStatus(turn.Status)) {
			return nil, queueControlConflict()
		}
		status = turn.Status
	}
	var response *model.ControlTurnQueueResponse
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND actor_ptid = ?", conversationID, actorID).First(&conversation).Error; err != nil {
			return err
		}
		var current model.TurnQueueControlBarrier
		if len(conversation.QueueControlBarrier) == 0 {
			return nil
		}
		if err := proto.Unmarshal(conversation.QueueControlBarrier, &current); err != nil {
			return err
		}
		if current.CommandId != barrier.CommandId {
			return queueControlConflict()
		}
		conversation.QueuePaused = barrier.PreviousPaused
		if barrier.Request.Action == model.TurnQueueControlAction_TURN_QUEUE_CONTROL_ACTION_STOP_ALL {
			conversation.QueuePaused = true
		}
		if barrier.Request.Action == model.TurnQueueControlAction_TURN_QUEUE_CONTROL_ACTION_RUN_NOW {
			var entry persistence.TurnQueueEntry
			if err := tx.Where("id = ? AND conversation_id = ? AND status = ? AND revision = ?",
				barrier.Request.QueueEntryId, conversationID, queueStatusPending, barrier.Request.ExpectedEntryRevision).
				First(&entry).Error; err != nil {
				return admissionInternal("confirm selected queued request", err)
			}
			conversation.QueueRunNextEntryID = entry.ID
		}
		conversation.QueueControlBarrier = nil
		conversation.QueueControlCheckedAt = nil
		conversation.Version++
		conversation.UpdatedAt = s.now()
		if err := tx.Save(&conversation).Error; err != nil {
			return err
		}
		queue, err := listQueuedTurnsTx(tx, &conversation)
		if err != nil {
			return err
		}
		response = &model.ControlTurnQueueResponse{
			CommandId: barrier.CommandId, Status: model.TurnQueueControlStatus_TURN_QUEUE_CONTROL_STATUS_APPLIED,
			Queue: queue, StoppedTurnId: turnID, StoppedTurnStatus: status,
		}
		encoded, err := protojson.Marshal(response)
		if err != nil {
			return err
		}
		return tx.Model(&persistence.RevisionCommand{}).
			Where("id = ? AND ptid = ? AND command_kind = ?", barrier.CommandId, actorID, controlTurnQueueCommand).
			Update("response_json", string(encoded)).Error
	})
	return response, err
}

func listQueuedTurnsTx(tx *gorm.DB, conversation *persistence.Conversation) (*model.ListQueuedTurnsResponse, error) {
	var records []persistence.TurnQueueEntry
	if err := tx.Where("conversation_id = ? AND status = ?", conversation.ID, queueStatusPending).
		Order("queue_sequence ASC").Find(&records).Error; err != nil {
		return nil, admissionInternal("list queued turns", err)
	}
	entries := make([]*model.TurnQueueEntry, 0, len(records))
	for index := range records {
		entry := queueEntryToProto(&records[index], uint32(index+1))
		if entry.RequestSnapshot == nil {
			return nil, admissionInternal("decode queued request snapshot", errors.New("invalid request payload"))
		}
		entries = append(entries, entry)
	}
	response := &model.ListQueuedTurnsResponse{
		Entries: entries, QueueCapacity: turnQueueCapacity, ConversationVersion: conversation.Version,
		Paused: conversation.QueuePaused, RunNextQueueEntryId: conversation.QueueRunNextEntryID,
	}
	if len(conversation.QueueControlBarrier) > 0 {
		var barrier model.TurnQueueControlBarrier
		if err := proto.Unmarshal(conversation.QueueControlBarrier, &barrier); err != nil {
			return nil, admissionInternal("decode queue control projection", err)
		}
		response.PendingControlCommandId = barrier.CommandId
	}
	return response, nil
}
