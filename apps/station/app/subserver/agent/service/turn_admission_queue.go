package service

import (
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

// enqueueTurnTx is the single FIFO writer for user and owned-resource inputs.
// The caller holds lockAdmissionConversation. Promotion remains AdmitNext.
func (s *TurnAdmissionService) enqueueTurnTx(
	tx *gorm.DB, actorID string, conversation *persistence.Conversation,
	request *model.ExecuteTurnRequest, selection *TurnModelSelection,
	payloadHash string, frozenPayload []byte, pendingCount int64, now time.Time,
) (*model.TurnAdmission, error) {
	if pendingCount >= int64(turnQueueCapacity) {
		return nil, errcode.NewQueueFull(conversation.ID, turnQueueCapacity)
	}
	var maxSequence uint64
	if err := tx.Model(&persistence.TurnQueueEntry{}).Where("conversation_id = ?", conversation.ID).
		Select("COALESCE(MAX(queue_sequence), 0)").Scan(&maxSequence).Error; err != nil {
		return nil, admissionInternal("allocate turn queue sequence", err)
	}
	var authority []byte
	var err error
	if s.queueCapabilityAuthority != nil {
		authority, err = s.queueCapabilityAuthority.CaptureQueuedCapabilityAuthority(
			tx, actorID, strings.TrimSpace(request.GetClientCapabilitySessionId()))
		if err != nil {
			return nil, err
		}
	}
	key := request.GetClientIdempotencyKey()
	executionBytes, err := persistence.MarshalExecutionSelection(selection.execution())
	if err != nil {
		return nil, admissionInternal("encode queued execution selection", err)
	}
	turn := &persistence.AgentTurn{
		ID: NewTurnID(), ConversationID: conversation.ID, AgentID: request.GetAgentId(),
		ClientIdempotencyKey: &key, AdmissionPayloadHash: payloadHash,
		AdmittedProviderID: selection.ProviderID, AdmittedModelID: selection.ModelID,
		AdmittedSelectionSource: selection.Source, UserInput: stringPointerValue(request.GetUserInput()),
		AdmittedExecutionSelection: executionBytes,
		Status:                     string(domain.TurnStatusQueued), StartedAt: now,
	}
	if source := request.GetProcessSource(); source != nil {
		turn.UserInput = nil
		turn.ProcessProviderLimit = request.GetRequestedBudget().GetMaxAgentSteps() + request.GetRequestedBudget().GetMaxAttempts()
		turn.ProcessSource, err = proto.MarshalOptions{Deterministic: true}.Marshal(source)
		if err != nil {
			return nil, admissionInternal("encode resource Turn source", err)
		}
		turn.ContextInputHeadID = source.GetOriginContextHeadId()
		turn.ContextInputBranchID = source.GetOriginContextBranchId()
		turn.ContextInputAnchored = true
	}
	if err := tx.Create(turn).Error; err != nil {
		return nil, admissionInternal("enqueue pre-created turn", err)
	}
	entry := &persistence.TurnQueueEntry{
		ID: generateID("queue"), ConversationID: conversation.ID, AgentID: request.GetAgentId(),
		Ptid: actorID, ClientIdempotencyKey: key, AdmissionPayloadHash: payloadHash,
		RequestPayload: frozenPayload, Revision: 1, QueueSequence: maxSequence + 1,
		Status: queueStatusPending, AdmittedTurnID: turn.ID,
		ClientCapabilitySessionID: strings.TrimSpace(request.GetClientCapabilitySessionId()),
		CapabilityAuthority:       authority, CreatedAt: now, UpdatedAt: now,
	}
	if err := tx.Create(entry).Error; err != nil {
		return nil, admissionInternal("enqueue turn", err)
	}
	nextVersion := conversation.Version + 1
	if err := tx.Model(conversation).Updates(map[string]interface{}{
		"queued_turn_count": pendingCount + 1, "version": nextVersion, "updated_at": now,
	}).Error; err != nil {
		return nil, admissionInternal("update queued turn projection", err)
	}
	return &model.TurnAdmission{
		Status: model.TurnAdmissionStatus_TURN_ADMISSION_STATUS_QUEUED, TurnId: turn.ID,
		QueueEntry:    queueEntryToProto(entry, uint32(pendingCount+1)),
		QueueCapacity: turnQueueCapacity, ConversationVersion: nextVersion,
	}, nil
}
