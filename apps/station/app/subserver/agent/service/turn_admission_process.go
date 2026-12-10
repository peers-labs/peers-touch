package service

import (
	"errors"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

func deferProcessNotification(row *persistence.TerminalSession, now time.Time) {
	if row.ProcessDeadline == nil || !row.ProcessDeadline.After(now) {
		row.NotificationDisposition = "suppressed"
		row.NotificationRetryAt = nil
		return
	}
	row.NotificationRetries++
	delay := time.Second << min(row.NotificationRetries, 5)
	next := now.Add(delay)
	row.NotificationRetryAt = &next
}

func (s *TerminalSessionService) admitProcessNotificationTx(
	tx *gorm.DB, conversation *persistence.Conversation, origin *persistence.AgentTurn,
	row *persistence.TerminalSession, now time.Time,
) error {
	if row.NotificationDisposition != "pending" {
		return nil
	}
	if conversation.Status != string(domain.ConversationStatusActive) ||
		(origin.Status != string(domain.TurnStatusRunning) &&
			origin.Status != string(domain.TurnStatusWaitingLocalTool) &&
			origin.Status != string(domain.TurnStatusCompleted)) {
		row.NotificationDisposition = "suppressed"
		return nil
	}
	if row.Status == terminalStatusRunning {
		if _, _, err := verifyProcessAuthorityTx(tx, row, origin, now); err != nil {
			if !errors.Is(err, errProcessAuthority) {
				return err
			}
			row.NotificationDisposition = "suppressed"
		}
		row.NotificationRetryAt = nil
		return nil
	}
	if row.Status != terminalStatusExited {
		return nil
	}
	if origin.Status == string(domain.TurnStatusRunning) ||
		origin.Status == string(domain.TurnStatusWaitingLocalTool) {
		deferProcessNotification(row, now)
		return nil
	}
	browserHeld, err := hasLiveBrowserReservationTx(tx, conversation.ID)
	if err != nil {
		return err
	}
	if browserHeld {
		deferProcessNotification(row, now)
		return nil
	}
	if !processOriginEligible(conversation, origin) || s.admission == nil ||
		s.admission.requestPreflight == nil {
		row.NotificationDisposition = "suppressed"
		return nil
	}
	snapshot, deadline, err := verifyProcessAuthorityTx(tx, row, origin, now)
	if err != nil {
		// Invalid/revoked authority is a durable suppression; storage failures
		// must roll back so a healthy retry can recover the original fact.
		if errors.Is(err, errProcessAuthority) {
			row.NotificationDisposition = "suppressed"
			return nil
		}
		return err
	}
	var pending int64
	if err := tx.Model(&persistence.TurnQueueEntry{}).
		Where("conversation_id = ? AND status = ?", conversation.ID, queueStatusPending).
		Count(&pending).Error; err != nil {
		return err
	}
	if pending >= int64(turnQueueCapacity) {
		deferProcessNotification(row, now)
		return nil
	}
	budget, err := reserveProcessBudgetTx(tx, row, origin, snapshot.GetBudget(), deadline, now)
	if err != nil {
		return err
	}
	if budget == nil {
		row.NotificationDisposition = "suppressed"
		return nil
	}
	var observation model.TerminalProcessObservation
	if err := proto.Unmarshal(row.ProcessObservation, &observation); err != nil {
		return err
	}
	source := &model.TerminalProcessSource{
		Observation: &observation, OriginContextHeadId: origin.ContextInputHeadID,
		OriginContextBranchId: origin.ContextInputBranchID,
	}
	request := &model.ExecuteTurnRequest{
		ConversationId: conversation.ID, AgentId: origin.AgentID,
		ClientIdempotencyKey: "process-exit:" + row.ID,
		AdmissionIntent:      model.TurnAdmissionIntent_TURN_ADMISSION_INTENT_QUEUE_ONLY,
		Provider:             stringPointerValue(snapshot.GetProviderId()), Model: stringPointerValue(snapshot.GetModelId()),
		ClientCapabilitySessionId: stringPointerValue(observation.GetIdentity().GetCapabilitySessionId()),
		ProcessSource:             source, RequestedBudget: budget, MemoryDisabled: proto.Bool(true),
	}
	selection, err := s.admission.requestPreflight(tx.Statement.Context, row.ActorPTID, request)
	if err != nil {
		row.NotificationDisposition = "suppressed"
		return nil
	}
	if err := selection.validate(); err != nil {
		return err
	}
	if err := validateSelectionAtAdmissionTx(tx, row.ActorPTID, request, selection); err != nil {
		row.NotificationDisposition = "suppressed"
		return nil
	}
	payload, err := proto.MarshalOptions{Deterministic: true}.Marshal(request)
	if err != nil {
		return err
	}
	admitted, err := s.admission.enqueueTurnTx(tx, row.ActorPTID, conversation, request,
		selection, sha256BytesHex(payload), payload, pending, now)
	if err != nil {
		return err
	}
	row.ProcessDeadline = &deadline
	row.NotificationDisposition, row.NotificationTurnID = "admitted", admitted.GetTurnId()
	row.NotificationRetryAt = nil
	row.ReservedSteps, row.ReservedTools, row.ReservedAttempts =
		budget.GetMaxAgentSteps(), budget.GetMaxToolCalls(), budget.GetMaxAttempts()
	return nil
}

var errProcessAuthority = errors.New("original process authority is unavailable")

// verifyProcessAuthorityTx consumes original receipt and current authority;
// routine lease renewal is allowed, replacement of resource/grant is not.
func verifyProcessAuthorityTx(
	tx *gorm.DB, row *persistence.TerminalSession, origin *persistence.AgentTurn, now time.Time,
) (*model.RuntimeSnapshot, time.Time, error) {
	var identity model.TerminalProcessIdentity
	if proto.Unmarshal(row.ProcessIdentity, &identity) != nil {
		return nil, time.Time{}, errProcessAuthority
	}
	var call persistence.ToolCall
	if err := tx.Where("tool_call_id = ? AND actor_id = ? AND turn_id = ? AND attempt_id = ?",
		identity.GetToolCallId(), row.ActorPTID, origin.ID, identity.GetAttemptId()).First(&call).Error; err != nil {
		return nil, time.Time{}, err
	}
	var result persistence.ToolResult
	if err := tx.Where("id = ? AND tool_call_id = ?", row.ProcessStartResultID,
		call.ToolCallID).First(&result).Error; err != nil {
		return nil, time.Time{}, err
	}
	if result.Status != persistence.ToolReceiptStatusApplied || call.Status != persistence.ToolCallStatusSucceeded ||
		call.ResultID != result.ID || call.FencingToken != identity.GetFencingToken() ||
		call.DispatchSequence != identity.GetDispatchSequence() {
		return nil, time.Time{}, errProcessAuthority
	}
	var attempt persistence.TurnAttempt
	if err := tx.Where("id = ? AND turn_id = ?", identity.GetAttemptId(), origin.ID).
		First(&attempt).Error; err != nil {
		return nil, time.Time{}, err
	}
	snapshot, err := persistence.UnmarshalRuntimeSnapshot(attempt.RuntimeSnapshot)
	if err != nil {
		return nil, time.Time{}, err
	}
	hash, err := runtimeSnapshotHash(snapshot)
	if err != nil {
		return nil, time.Time{}, err
	}
	if snapshot.GetBudget() == nil || hash != attempt.RuntimeSnapshotHash ||
		snapshot.GetRuntimeKind() != model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL ||
		snapshot.GetBudget().GetWallTimeMs() == 0 || snapshot.GetBudget().GetWallTimeMs() > 86400000 {
		return nil, time.Time{}, errProcessAuthority
	}
	deadline := origin.StartedAt.Add(time.Duration(snapshot.GetBudget().GetWallTimeMs()) * time.Millisecond)
	if row.ProcessDeadline != nil && row.ProcessDeadline.Before(deadline) {
		deadline = *row.ProcessDeadline
	}
	if !deadline.After(now) {
		return nil, time.Time{}, errProcessAuthority
	}
	lease, err := loadActiveCapabilityLeaseTx(tx, row.ActorPTID, identity.GetCapabilitySessionId(), now)
	if err != nil {
		return nil, time.Time{}, errProcessAuthority
	}
	if lease.GetDeviceId() != identity.GetDeviceId() ||
		!leaseAllowsCapability(lease, call.CapabilityID, call.SchemaVersion, len(call.BoundedArguments)) {
		return nil, time.Time{}, errProcessAuthority
	}
	grant, err := activeResourceGrantTx(tx, lease, call.CapabilityID, now)
	if err != nil {
		return nil, time.Time{}, errProcessAuthority
	}
	var originalRefs model.ClientCapabilityRequest
	if proto.Unmarshal(call.ResourceRefs, &originalRefs) != nil || len(originalRefs.GetResourceRefs()) != 1 {
		return nil, time.Time{}, errProcessAuthority
	}
	originalGrant := originalRefs.GetResourceRefs()[0]
	if grant.GetResourceRef() != identity.GetResourceRef() ||
		grant.GetPermissionGrantId() != originalGrant.GetPermissionGrantId() ||
		grant.GetIntegrityHash() != originalGrant.GetIntegrityHash() {
		return nil, time.Time{}, errProcessAuthority
	}
	return snapshot, deadline, nil
}

// Reservations never return to the origin pool. Thus sibling notifications
// cannot recycle unused allowances after cancellation or a failed dispatch.
func reserveProcessBudgetTx(tx *gorm.DB, row *persistence.TerminalSession, origin *persistence.AgentTurn,
	budget *model.RuntimeBudget, deadline, now time.Time,
) (*model.RuntimeBudget, error) {
	var reserved struct{ Steps, Tools, Attempts uint64 }
	if err := tx.Model(&persistence.TerminalSession{}).Where("turn_id = ? AND actor_ptid = ?", origin.ID, row.ActorPTID).
		Select("COALESCE(SUM(reserved_steps),0) AS steps, COALESCE(SUM(reserved_tools),0) AS tools, COALESCE(SUM(reserved_attempts),0) AS attempts").
		Scan(&reserved).Error; err != nil {
		return nil, err
	}
	var tools int64
	if err := tx.Model(&persistence.ToolCall{}).Where("turn_id = ?", origin.ID).Count(&tools).Error; err != nil {
		return nil, err
	}
	remaining := func(limit uint32, used uint64, bound uint32) uint32 {
		if used >= uint64(limit) {
			return 0
		}
		return uint32(min(uint64(limit)-used, uint64(bound)))
	}
	steps := remaining(budget.GetMaxAgentSteps(), uint64(origin.ProviderContinuationCount)+reserved.Steps, 3)
	toolLimit := remaining(budget.GetMaxToolCalls(), uint64(tools)+reserved.Tools, 4)
	attempts := remaining(budget.GetMaxAttempts(), uint64(origin.ProviderRetryCount)+reserved.Attempts, 1)
	if steps == 0 || toolLimit == 0 || attempts == 0 || !deadline.After(now) {
		return nil, nil
	}
	bounded := cloneRuntimeBudget(budget)
	bounded.MaxAgentSteps, bounded.MaxToolCalls, bounded.MaxAttempts = steps, toolLimit, attempts
	bounded.WallTimeMs = uint64(deadline.Sub(now).Milliseconds())
	if bounded.WallTimeMs == 0 {
		return nil, nil
	}
	return bounded, nil
}

func (s *TurnAdmissionService) validateQueuedProcessSourceTx(
	tx *gorm.DB, actorID string, entry *persistence.TurnQueueEntry, request *model.ExecuteTurnRequest, now time.Time,
) error {
	source := request.GetProcessSource()
	var turn persistence.AgentTurn
	if err := tx.Where("id = ? AND conversation_id = ?", entry.AdmittedTurnID, entry.ConversationID).
		First(&turn).Error; err != nil {
		return err
	}
	encoded, err := proto.MarshalOptions{Deterministic: true}.Marshal(source)
	if err != nil {
		return err
	}
	if turn.UserInput != nil || string(turn.ProcessSource) != string(encoded) ||
		actorID != entry.Ptid || request.GetUserInput() != "" {
		return errProcessAuthority
	}
	var row persistence.TerminalSession
	if err := tx.Where("id = ? AND actor_ptid = ? AND notification_turn_id = ? AND notification_disposition = ?",
		source.GetObservation().GetIdentity().GetSessionId(), actorID, turn.ID, "admitted").
		First(&row).Error; err != nil {
		return errProcessAuthority
	}
	// This producing Turn is already completed and its reserved budget is
	// immutable. Promotion reads it without reversing the notifier's
	// Turn -> lease -> resource -> Conversation acquisition order.
	var origin persistence.AgentTurn
	if err := tx.Where("id = ? AND conversation_id = ?", row.TurnID, row.ConversationID).
		First(&origin).Error; err != nil {
		return err
	}
	var conversation persistence.Conversation
	if err := tx.First(&conversation, "id = ?", row.ConversationID).Error; err != nil {
		return err
	}
	if !processOriginEligible(&conversation, &origin) ||
		source.GetOriginContextHeadId() != origin.ContextInputHeadID ||
		source.GetOriginContextBranchId() != origin.ContextInputBranchID {
		return errProcessAuthority
	}
	_, deadline, err := verifyProcessAuthorityTx(tx, &row, &origin, now)
	if err != nil {
		return err
	}
	if request.GetRequestedBudget() == nil || row.ReservedSteps == 0 ||
		request.GetRequestedBudget().GetMaxAgentSteps() != row.ReservedSteps ||
		request.GetRequestedBudget().GetMaxToolCalls() != row.ReservedTools ||
		request.GetRequestedBudget().GetMaxAttempts() != row.ReservedAttempts {
		return errProcessAuthority
	}
	request.RequestedBudget.WallTimeMs = uint64(max(deadline.Sub(now).Milliseconds(), 0))
	if request.RequestedBudget.WallTimeMs == 0 {
		return errProcessAuthority
	}
	return nil
}
