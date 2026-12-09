package service

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

type queuedSchedulingScope struct {
	sessionID string
	authority []byte
	bindings  []byte
}

type preparedQueuedAdmission struct {
	entry     persistence.TurnQueueEntry
	request   *model.ExecuteTurnRequest
	selection *TurnModelSelection
	rejected  error
}

// Runtime preflight may read the original store. It must not acquire another
// connection while holding the FIFO transaction on a single-connection owner.
// Promotion revalidates this exact entry and all current authority under lock.
func (s *TurnAdmissionService) prepareQueuedAdmission(
	ctx context.Context, db *gorm.DB, actorID, conversationID string,
) (*preparedQueuedAdmission, error) {
	conversation, err := loadAdmissionConversation(db.WithContext(ctx), actorID, conversationID, "")
	if err != nil {
		return nil, err
	}
	if len(conversation.QueueControlBarrier) > 0 ||
		(conversation.QueuePaused && conversation.QueueRunNextEntryID == "") {
		return nil, nil
	}
	var active int64
	if err := db.WithContext(ctx).Model(&persistence.AgentTurn{}).
		Where("conversation_id = ? AND status IN ?", conversationID,
			[]string{string(domain.TurnStatusRunning), string(domain.TurnStatusWaitingLocalTool)}).
		Count(&active).Error; err != nil {
		return nil, err
	}
	if active > 0 {
		return nil, nil
	}
	prepared := &preparedQueuedAdmission{request: &model.ExecuteTurnRequest{}}
	nextEntry := db.WithContext(ctx).Table("agent_turn_queue AS queue").Select("queue.*").
		Joins("JOIN agent_conversations AS conversation ON conversation.id = queue.conversation_id").
		Where("queue.conversation_id = ? AND queue.status = ? AND conversation.actor_ptid = ?",
			conversationID, queueStatusPending, actorID)
	if conversation.QueueRunNextEntryID != "" {
		nextEntry = nextEntry.Where("queue.id = ?", conversation.QueueRunNextEntryID)
	}
	err = nextEntry.Order("queue.queue_sequence ASC").First(&prepared.entry).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if err := proto.Unmarshal(prepared.entry.RequestPayload, prepared.request); err != nil {
		return nil, admissionInternal("decode queued preflight input", err)
	}
	if s.queueCapabilityAuthority != nil {
		sessionID, err := s.queueCapabilityAuthority.ResolveQueuedCapabilityAuthority(
			db.WithContext(ctx), actorID, prepared.entry.ClientCapabilitySessionID, prepared.entry.CapabilityAuthority)
		prepared.rejected = err
		if err == nil && sessionID != "" {
			prepared.request.ClientCapabilitySessionId = &sessionID
		}
	}
	if prepared.rejected == nil {
		if s.requestPreflight == nil {
			prepared.rejected = invalidModelSelection("turn admission preflight is unavailable", nil)
		} else {
			prepared.selection, prepared.rejected = s.requestPreflight(ctx, actorID, prepared.request)
		}
	}
	return prepared, nil
}

// EnqueueScheduled uses the original FIFO and original model/Provider owner.
// Provider/model preflight retains its original owner. Physical device
// reauthorization remains AdmitNext, before any execution.
func (s *TurnAdmissionService) EnqueueScheduled(
	ctx context.Context, actorID string, request *model.ExecuteTurnRequest, captured, bindings []byte,
) (*model.TurnAdmission, error) {
	if actorID == "" || request.GetConversationId() == "" || request.GetAgentId() == "" ||
		request.GetUserInput() == "" || request.GetClientIdempotencyKey() == "" ||
		request.GetProcessSource() != nil {
		return nil, invalidToolRequest("scheduled input scope is required")
	}
	payload, err := proto.MarshalOptions{Deterministic: true}.Marshal(request)
	if err != nil {
		return nil, admissionInternal("encode scheduled queue input", err)
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var admission *model.TurnAdmission
	hash := sha256BytesHex(payload)
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		conversation, err := lockAdmissionConversation(tx, actorID, request.ConversationId, request.AgentId)
		if err != nil {
			return err
		}
		admission, err = findAdmissionReplay(tx, conversation, request.ClientIdempotencyKey, hash)
		return err
	})
	if err != nil || admission != nil {
		return admission, err
	}
	if s.requestPreflight == nil {
		return nil, invalidModelSelection("turn admission preflight is unavailable", nil)
	}
	selection, err := s.requestPreflight(ctx, actorID, request)
	if err != nil {
		return nil, err
	}
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		admission, err = s.enqueueScheduledInTransaction(tx, actorID, request, selection, captured, bindings)
		return err
	})
	return admission, err
}

// The schedule owner uses this original FIFO writer inside the occurrence-link
// transaction. Model preflight must already have completed outside that lock.
func (s *TurnAdmissionService) enqueueScheduledInTransaction(tx *gorm.DB, actorID string,
	request *model.ExecuteTurnRequest, selection *TurnModelSelection, captured, bindings []byte) (*model.TurnAdmission, error) {
	payload, err := proto.MarshalOptions{Deterministic: true}.Marshal(request)
	if err != nil {
		return nil, admissionInternal("encode scheduled queue input", err)
	}
	hash := sha256BytesHex(payload)
	conversation, err := lockAdmissionConversation(tx, actorID, request.ConversationId, request.AgentId)
	if err != nil {
		return nil, err
	}
	if replay, err := findAdmissionReplay(tx, conversation, request.ClientIdempotencyKey, hash); replay != nil || err != nil {
		return replay, err
	}
	if err := validateSelectionAtAdmissionTx(tx, actorID, request, selection); err != nil {
		return nil, err
	}
	if err := validateScheduledBindings(tx, actorID, request.AgentId, bindings); err != nil {
		return nil, err
	}
	var pending int64
	if err := tx.Model(&persistence.TurnQueueEntry{}).
		Where("conversation_id = ? AND status = ?", conversation.ID, queueStatusPending).Count(&pending).Error; err != nil {
		return nil, err
	}
	frozen := proto.Clone(request).(*model.ExecuteTurnRequest)
	frozen.Provider, frozen.Model = &selection.ProviderID, &selection.ModelID
	frozen.ExecutionSelection = selection.execution()
	frozenPayload, err := proto.MarshalOptions{Deterministic: true}.Marshal(frozen)
	if err != nil {
		return nil, err
	}
	return s.enqueueTurnTx(tx, actorID, conversation, frozen, selection, hash, frozenPayload, pending,
		s.now(), &queuedSchedulingScope{sessionID: request.GetClientCapabilitySessionId(), authority: captured, bindings: bindings})
}

// enqueueTurnTx is the single FIFO writer for user and owned-resource inputs.
// The caller holds lockAdmissionConversation. Promotion remains AdmitNext.
func (s *TurnAdmissionService) enqueueTurnTx(
	tx *gorm.DB, actorID string, conversation *persistence.Conversation,
	request *model.ExecuteTurnRequest, selection *TurnModelSelection,
	payloadHash string, frozenPayload []byte, pendingCount int64, now time.Time,
	schedulingScope ...*queuedSchedulingScope,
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
	waitForDevice := len(schedulingScope) > 0 && schedulingScope[0].sessionID != ""
	if waitForDevice {
		authority = schedulingScope[0].authority
		if len(authority) == 0 || s.queueCapabilityAuthority == nil {
			return nil, invalidToolState("scheduled device has no captured original authority")
		}
	} else if s.queueCapabilityAuthority != nil {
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
		WaitForDevice: waitForDevice,
	}
	if len(schedulingScope) > 0 {
		entry.ScheduledBindingAuthority = schedulingScope[0].bindings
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
