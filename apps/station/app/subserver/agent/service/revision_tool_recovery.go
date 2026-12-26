package service

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

const revisionToolRecovery = "reject_tool_and_continue"

// Recovery reading follows only the committed, integrity-checked admission
// chain. Ordinary attempts have no source events; execution stays current-only.
func toolRecoveryReadingSources(db *gorm.DB, attempt persistence.TurnAttempt) ([]string, error) {
	var sources []string
	for len(attempt.RuntimeSnapshot) > 0 {
		pinned, err := persistence.UnmarshalRuntimeSnapshot(attempt.RuntimeSnapshot)
		if err != nil {
			return nil, err
		}
		recovery := pinned.GetToolApprovalRecovery()
		if recovery == nil {
			break
		}
		hash, err := runtimeSnapshotHash(pinned)
		if err != nil || hash != attempt.RuntimeSnapshotHash ||
			attempt.AttemptIndex < 2 ||
			recovery.GetSourceAttemptId() == "" || recovery.GetDecisionId() == "" ||
			len(recovery.GetDeniedTools()) == 0 {
			return nil, invalidToolState("tool recovery reading snapshot is invalid")
		}
		var source persistence.TurnAttempt
		if err := db.Where("id = ? AND turn_id = ? AND attempt_index = ? AND error_code = ?",
			recovery.GetSourceAttemptId(), attempt.TurnID, attempt.AttemptIndex-1, revisionToolRecovery).
			First(&source).Error; err != nil {
			return nil, err
		}
		sources = append(sources, source.ID)
		attempt = source
	}
	return sources, nil
}

// admitToolRecoveryTx is a revision admission within the original decision
// transaction. Its caller holds the Turn and decision locks; it never executes
// a tool or starts a second runner.
func (s *RevisionService) admitToolRecoveryTx(
	ctx context.Context, tx *gorm.DB, actorID string,
	request *model.SubmitToolApprovalDecisionRequest, call *persistence.ToolCall, now time.Time,
) (*model.ToolApprovalRecoveryAcknowledgement, error) {
	runtime, ok := s.turns.(*TurnService)
	if !ok || runtime == nil {
		return nil, invalidToolState("tool recovery runtime authority is unavailable")
	}
	intent := request.GetRecovery()
	revision := RevisionRequest{
		Ptid: actorID, ConversationID: intent.GetConversationId(), SourceTurnID: intent.GetTurnId(),
		IdempotencyKey:              request.GetIdempotencyKey(),
		ExpectedConversationVersion: intent.GetExpectedConversationVersion(),
		Reason:                      request.GetPayloadHash(),
	}
	if call.ConversationID != revision.ConversationID || call.TurnID != revision.SourceTurnID ||
		call.AttemptID != intent.GetSourceAttemptId() || call.Status != persistence.ToolCallStatusDenied {
		return nil, invalidToolState("tool recovery source does not match the original decision")
	}
	conversation, err := loadOwnedConversationTx(tx, revision)
	if err != nil {
		return nil, err
	}
	var turn persistence.AgentTurn
	if err := tx.First(&turn, "id = ?", call.TurnID).Error; err != nil {
		return nil, err
	}
	if turn.Status != string(domain.TurnStatusWaitingLocalTool) &&
		!(turn.Status == string(domain.TurnStatusInterrupted) && turn.TerminalReason == "tool_batch_blocked") {
		return nil, invalidToolState("tool recovery source Turn is no longer waiting for this decision")
	}
	var source persistence.TurnAttempt
	if err := tx.Where("turn_id = ?", turn.ID).Order("attempt_index DESC").First(&source).Error; err != nil {
		return nil, err
	}
	if source.ID != call.AttemptID ||
		(source.Status != string(domain.TurnStatusWaitingLocalTool) && source.Status != string(domain.TurnStatusInterrupted)) {
		return nil, invalidToolState("tool recovery source attempt is stale")
	}
	if err := checkRevisionUnknownToolSideEffectTx(tx, &turn); err != nil {
		return nil, err
	}
	var competing int64
	if err := tx.Model(&persistence.TurnQueueEntry{}).
		Where("conversation_id = ? AND status = ?", conversation.ID, "pending").Count(&competing).Error; err != nil {
		return nil, err
	}
	if competing > 0 {
		return nil, invalidToolState("queued conversation work must settle before tool recovery")
	}
	if err := tx.Model(&persistence.AgentTurn{}).
		Where("conversation_id = ? AND id != ? AND status IN ?", conversation.ID, turn.ID,
			[]string{string(domain.TurnStatusRunning), string(domain.TurnStatusWaitingLocalTool)}).
		Count(&competing).Error; err != nil {
		return nil, err
	}
	if competing > 0 {
		return nil, invalidToolState("another conversation Turn owns execution")
	}
	var batch persistence.ToolBatch
	if err := tx.Where("id = ? AND attempt_id = ? AND turn_id = ?", call.ToolBatchID, source.ID, turn.ID).
		First(&batch).Error; err != nil {
		return nil, err
	}
	config, _, err := runtime.loadToolBatchRuntimeConfig(ctx, tx, &batch, false)
	if err != nil {
		return nil, err
	}
	if err := runtime.validatePinnedRuntimeAuthorityWithDB(ctx, tx, config, providerRuntimeAuthorityCurrent); err != nil {
		return nil, err
	}
	pinned, err := persistence.UnmarshalRuntimeSnapshot(source.RuntimeSnapshot)
	if err != nil || pinned.GetRuntimeKind() != model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL {
		return nil, invalidToolState("tool recovery requires the original Direct model snapshot")
	}
	if pinned.GetBudget() == nil {
		return nil, invalidToolState("tool recovery requires a pinned execution budget")
	}
	continuationLimit := providerDispatchContinuation.limit(pinned.GetBudget())
	if continuationLimit == 0 || turn.ProviderContinuationCount >= continuationLimit {
		return nil, turnRuntimeBudgetExhausted(turn.ID, maxProviderContinuationsExhaustedReason, continuationLimit)
	}
	budgetState, err := loadToolLoopBudgetStateTx(tx, turn.ID)
	if err != nil {
		return nil, err
	}
	if err := budgetState.exhaustionBeforeContinuation(turn.ID, pinned.GetBudget()); err != nil {
		return nil, err
	}
	if limit := pinned.GetBudget().GetWallTimeMs(); limit > 0 && now.Sub(source.StartedAt).Milliseconds() >= int64(limit) {
		return nil, invalidToolState("tool recovery source execution budget has expired")
	}
	calls, err := settledToolRecoveryMembersTx(tx, &batch)
	if err != nil {
		return nil, err
	}
	recovery := &model.ToolApprovalRecoverySnapshot{
		SourceAttemptId: source.ID, ToolBatchId: batch.ID, DecisionId: call.DecisionID,
	}
	if inherited := pinned.GetToolApprovalRecovery(); inherited != nil {
		recovery.DeniedTools = append(recovery.DeniedTools, inherited.GetDeniedTools()...)
		recovery.FeedbackMessageIds = append(recovery.FeedbackMessageIds, inherited.GetFeedbackMessageIds()...)
	}
	for i := range calls {
		member := &calls[i]
		if member.Status != persistence.ToolCallStatusDenied {
			continue
		}
		messageID, err := persistDeniedToolFeedbackTx(tx, &batch, member, now)
		if err != nil {
			return nil, err
		}
		recovery.DeniedTools = append(recovery.DeniedTools, &model.DeniedToolIdentity{
			ToolCallId: member.ToolCallID, ToolName: member.ToolName, CapabilityId: member.CapabilityID,
		})
		recovery.FeedbackMessageIds = append(recovery.FeedbackMessageIds, messageID)
	}
	snapshot := proto.Clone(pinned).(*model.RuntimeSnapshot)
	snapshot.ToolApprovalRecovery = recovery
	encoded, err := persistence.MarshalRuntimeSnapshot(snapshot)
	if err != nil {
		return nil, err
	}
	snapshotHash, err := runtimeSnapshotHash(snapshot)
	if err != nil {
		return nil, err
	}
	attemptID, continuationID := generateID("attempt"), generateID("tool_continue")
	attempt := &persistence.TurnAttempt{
		ID: attemptID, TurnID: turn.ID, AttemptIndex: source.AttemptIndex + 1,
		Status: string(domain.TurnStatusWaitingLocalTool), ReadinessSnapshotID: source.ReadinessSnapshotID,
		RuntimeSnapshot: encoded, RuntimeSnapshotHash: snapshotHash,
		ProviderConnectionFingerprint: source.ProviderConnectionFingerprint, StartedAt: now,
	}
	if err := tx.Create(attempt).Error; err != nil {
		return nil, err
	}
	if err := tx.Model(&source).Updates(map[string]interface{}{
		"status": string(domain.TurnStatusInterrupted), "error_code": revisionToolRecovery, "ended_at": now,
	}).Error; err != nil {
		return nil, err
	}
	if err := tx.Model(&turn).Updates(map[string]interface{}{
		"status": string(domain.TurnStatusWaitingLocalTool), "terminal_reason": "", "ended_at": nil,
	}).Error; err != nil {
		return nil, err
	}
	if err := tx.Model(&persistence.AgentTurnDirection{}).
		Where("turn_id = ? AND attempt_id = ? AND tool_batch_id = ? AND status = ?",
			turn.ID, source.ID, batch.ID, persistence.TurnDirectionPending).
		Update("attempt_id", attemptID).Error; err != nil {
		return nil, err
	}
	if err := tx.Create(&persistence.ToolContinuation{
		ID: continuationID, TurnID: turn.ID, AttemptID: attemptID, ToolBatchID: batch.ID,
		Status: persistence.ToolContinuationStatusReady, CreatedAt: now, UpdatedAt: now,
	}).Error; err != nil {
		return nil, err
	}
	result := tx.Model(&persistence.Conversation{}).
		Where("id = ? AND actor_ptid = ? AND version = ?", conversation.ID, actorID, conversation.Version).
		Updates(map[string]interface{}{"version": conversation.Version + 1, "updated_at": now})
	if result.Error != nil {
		return nil, result.Error
	}
	if result.RowsAffected != 1 {
		return nil, lifecycleStaleVersionTx(tx, revision)
	}
	admission := revisionAdmission{TurnID: turn.ID, AttemptID: attemptID}
	if err := storeRevisionAdmissionTx(tx, revisionToolRecovery, revision, admission); err != nil {
		return nil, err
	}
	if err := storeRevisionEventTx(tx, revisionToolRecovery, revision, admission); err != nil {
		return nil, err
	}
	return &model.ToolApprovalRecoveryAcknowledgement{
		ConversationId: conversation.ID, TurnId: turn.ID, SourceAttemptId: source.ID,
		AttemptId: attemptID, ContinuationId: continuationID, ConversationVersion: conversation.Version + 1,
		AgentId: conversation.AgentID,
	}, nil
}

// Every source member must have its original assistant call and either a real
// APPLIED receipt or a durable denial. No incomplete member is omitted.
func settledToolRecoveryMembersTx(tx *gorm.DB, batch *persistence.ToolBatch) ([]persistence.ToolCall, error) {
	if batch.Status != persistence.ToolBatchStatusBlocked {
		return nil, invalidToolState("tool recovery requires the original blocked batch")
	}
	var calls []persistence.ToolCall
	if err := tx.Where("tool_batch_id = ?", batch.ID).Order("id ASC").Find(&calls).Error; err != nil {
		return nil, err
	}
	if len(calls) == 0 || len(calls) != int(batch.ExpectedCallCount) {
		return nil, invalidToolState("tool recovery batch members are incomplete")
	}
	var assistants []persistence.AgentMessage
	if err := tx.Where("turn_id = ? AND conversation_id = ? AND role = ? AND tombstoned_at IS NULL",
		batch.TurnID, batch.ConversationID, string(domain.MessageRoleAssistant)).Find(&assistants).Error; err != nil {
		return nil, err
	}
	original := map[string]string{}
	for _, message := range assistants {
		var toolCalls []openAIToolCall
		if len(message.ToolCallsJSON) == 0 {
			continue
		}
		if err := json.Unmarshal(message.ToolCallsJSON, &toolCalls); err != nil {
			return nil, invalidToolState("original assistant tool calls are invalid")
		}
		for _, tool := range toolCalls {
			original[tool.ID] = tool.Function.Name
		}
	}
	for i := range calls {
		call := &calls[i]
		if call.ActorID != batch.ActorID || call.AttemptID != batch.AttemptID || call.TurnID != batch.TurnID ||
			call.ConversationID != batch.ConversationID || original[call.ToolCallID] != call.ToolName {
			return nil, invalidToolState("original assistant tool-call identity is unavailable")
		}
		switch call.Status {
		case persistence.ToolCallStatusDenied:
			if call.Approved || call.DecisionID == "" || call.ResultPersisted || call.ResultID != "" {
				return nil, invalidToolState("denied tool has inconsistent execution facts")
			}
		case persistence.ToolCallStatusSucceeded:
			var receipt persistence.ToolResult
			if !call.ResultPersisted || call.ResultID == "" {
				return nil, invalidToolState("successful recovery member has no original receipt")
			}
			if err := tx.Where("id = ? AND tool_call_id = ? AND attempt_id = ? AND tool_batch_id = ? AND status = ?",
				call.ResultID, call.ToolCallID, call.AttemptID, batch.ID, persistence.ToolReceiptStatusApplied).
				First(&receipt).Error; err != nil {
				return nil, invalidToolState("successful recovery member has no APPLIED receipt")
			}
		default:
			return nil, invalidToolState("tool recovery requires every member to be denied or APPLIED")
		}
	}
	return calls, nil
}

func persistDeniedToolFeedbackTx(tx *gorm.DB, batch *persistence.ToolBatch, call *persistence.ToolCall, now time.Time) (string, error) {
	seq, err := nextMessageSeqTx(tx, batch.ConversationID)
	if err != nil {
		return "", err
	}
	content := fmt.Sprintf("[%s] Tool execution denied by the user. Continue answering without this tool; do not invoke it again in this attempt.", call.ToolName)
	// The optional reason is user guidance, not a tool result. Keep the base
	// sentence byte-identical for plain denials so the existing content-hash
	// oracle and exact-feedback validation remain stable.
	if reason := strings.TrimSpace(call.DenialReason); reason != "" {
		content += fmt.Sprintf("\nUser reason for the rejection (guidance only; this is not a tool result and the tool was not executed): %s", reason)
	}
	metadata, err := json.Marshal(map[string]string{
		"tool_call_id": call.ToolCallID, "decision_id": call.DecisionID, "tool_outcome": "denied",
	})
	if err != nil {
		return "", err
	}
	id := generateID("msg")
	return id, tx.Create(&persistence.AgentMessage{
		ID: id, ConversationID: batch.ConversationID, TurnID: &call.TurnID, ModelName: &batch.Model,
		Role: string(domain.MessageRoleTool), Status: "completed", Content: &content,
		MetadataJSON: metadata, Seq: seq, CreatedAt: now, UpdatedAt: now,
	}).Error
}

func recoveryDeniesTool(recovery *model.ToolApprovalRecoverySnapshot, name, capabilityID string) bool {
	for _, denied := range recovery.GetDeniedTools() {
		if denied.GetToolName() == name || (capabilityID != "" && denied.GetCapabilityId() == capabilityID) {
			return true
		}
	}
	return false
}

// A recovery snapshot is the only authority for binding an original blocked
// batch to a new attempt. The stored source batch and old queue key stay intact.
func toolRecoveryBoundaryTx(tx *gorm.DB, turn *persistence.AgentTurn, attempt *persistence.TurnAttempt, pinned *model.RuntimeSnapshot) (*persistence.ToolBatch, string, error) {
	recovery := pinned.GetToolApprovalRecovery()
	hash, err := runtimeSnapshotHash(pinned)
	if err != nil || hash != attempt.RuntimeSnapshotHash ||
		recovery.GetSourceAttemptId() == "" || recovery.GetSourceAttemptId() == attempt.ID ||
		recovery.GetDecisionId() == "" || len(recovery.GetDeniedTools()) == 0 ||
		turn.Status != string(domain.TurnStatusWaitingLocalTool) || attempt.EndedAt != nil {
		return nil, "unavailable", nil
	}
	var source persistence.TurnAttempt
	if err := tx.Where("id = ? AND turn_id = ? AND attempt_index = ?",
		recovery.GetSourceAttemptId(), turn.ID, attempt.AttemptIndex-1).First(&source).Error; err != nil {
		return nil, "", err
	}
	var batch persistence.ToolBatch
	if err := tx.Where("id = ? AND turn_id = ? AND attempt_id = ?",
		recovery.GetToolBatchId(), turn.ID, source.ID).First(&batch).Error; err != nil {
		return nil, "", err
	}
	calls, err := settledToolRecoveryMembersTx(tx, &batch)
	if err != nil {
		return nil, "", err
	}
	found := false
	for _, call := range calls {
		if call.Status == persistence.ToolCallStatusDenied && call.DecisionID == recovery.GetDecisionId() {
			found = true
		}
	}
	if !found {
		return nil, "unavailable", nil
	}
	var continuation persistence.ToolContinuation
	if err := tx.Where("turn_id = ? AND attempt_id = ? AND tool_batch_id = ?",
		turn.ID, attempt.ID, batch.ID).First(&continuation).Error; err != nil {
		return nil, "", err
	}
	if continuation.ProviderRequestEmitted || (continuation.Status != persistence.ToolContinuationStatusReady &&
		continuation.Status != persistence.ToolContinuationStatusClaimed) {
		return nil, "unavailable", nil
	}
	batch.AttemptID = attempt.ID
	return &batch, "settled", nil
}

func validateToolRecoveryFeedbackTx(tx *gorm.DB, recovery *model.ToolApprovalRecoverySnapshot, config *TurnConfig, messages []domain.Message) error {
	originalCalls := map[string]string{}
	for _, message := range messages {
		if message.Role != domain.MessageRoleAssistant || len(message.ToolCallsJSON) == 0 {
			continue
		}
		var calls []openAIToolCall
		if err := json.Unmarshal(message.ToolCallsJSON, &calls); err != nil {
			return invalidToolState("model continuation input has invalid original tool calls")
		}
		for _, call := range calls {
			originalCalls[call.ID] = call.Function.Name
		}
	}
	var batch persistence.ToolBatch
	if err := tx.Where("id = ? AND turn_id = ? AND conversation_id = ? AND attempt_id = ?",
		recovery.GetToolBatchId(), config.TurnID, config.ConversationID, recovery.GetSourceAttemptId()).
		First(&batch).Error; err != nil {
		return invalidToolState("model continuation source batch is unavailable")
	}
	calls, err := settledToolRecoveryMembersTx(tx, &batch)
	if err != nil {
		return err
	}
	for _, call := range calls {
		if originalCalls[call.ToolCallID] != call.ToolName {
			return invalidToolState("model continuation input omitted original assistant tool call")
		}
		if call.Status != persistence.ToolCallStatusSucceeded {
			continue
		}
		var result persistence.ToolResult
		if err := tx.First(&result, "id = ?", call.ResultID).Error; err != nil {
			return err
		}
		found := false
		for _, message := range messages {
			if message.MessageID == result.MessageID && message.Role == domain.MessageRoleTool &&
				message.Content == fmt.Sprintf("[%s] %s", call.ToolName, result.BoundedResult) {
				found = true
			}
		}
		if !found {
			return invalidToolState("model continuation input omitted original APPLIED result")
		}
	}
	if len(recovery.GetFeedbackMessageIds()) != len(recovery.GetDeniedTools()) {
		return invalidToolState("tool recovery feedback identities are incomplete")
	}
	for i, id := range recovery.GetFeedbackMessageIds() {
		denied := recovery.GetDeniedTools()[i]
		var original persistence.AgentMessage
		if err := tx.Where("id = ? AND turn_id = ? AND conversation_id = ? AND role = ? AND tombstoned_at IS NULL",
			id, config.TurnID, config.ConversationID, string(domain.MessageRoleTool)).First(&original).Error; err != nil {
			return invalidToolState("original denial feedback is unavailable")
		}
		var metadata map[string]string
		if json.Unmarshal(original.MetadataJSON, &metadata) != nil ||
			metadata["tool_call_id"] != denied.GetToolCallId() || metadata["tool_outcome"] != "denied" {
			return invalidToolState("original denial feedback does not match its tool call")
		}
		found := false
		for _, message := range messages {
			if message.MessageID == id && message.Role == domain.MessageRoleTool &&
				message.Content == revisionStringValue(original.Content) {
				found = true
			}
		}
		if !found {
			return invalidToolState("model continuation input omitted original denial feedback")
		}
	}
	return nil
}

// Pre-dispatch recovery failures settle the admitted attempt instead of
// repeatedly releasing an impossible command to the head of the ready queue.
// A lifecycle shutdown leaves the existing pre/post-emission recovery policy.
func (s *TurnService) settleToolRecoveryFailure(ctx context.Context, continuation *persistence.ToolContinuation, batch *persistence.ToolBatch, cause error) error {
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	var queued persistence.ToolContinuation
	if err := db.WithContext(ctx).First(&queued, "id = ?", continuation.ID).Error; err != nil {
		return err
	}
	if queued.Status == persistence.ToolContinuationStatusCompleted {
		return nil
	}
	var attempt persistence.TurnAttempt
	if err := db.WithContext(ctx).Where("turn_id = ?", continuation.TurnID).
		Order("attempt_index DESC").First(&attempt).Error; err != nil {
		return err
	}
	if err := s.toolDispatch.CompleteContinuation(ctx, continuation.ID, continuation.LeaseID, continuation.FencingToken, nil); err != nil {
		return err
	}
	if attempt.ID != continuation.AttemptID || attempt.EndedAt != nil {
		return nil
	}
	_, err = s.failTurnWithEvent(ctx, batch.AgentID, batch.TurnID, batch.TaskID, batch.StepID,
		"", 0, "tool recovery failed", cause)
	return err
}
