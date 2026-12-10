package service

import (
	"bytes"
	"context"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

func agentToolResultHookPayload(config *TurnConfig, call *persistence.ToolCall, result *persistence.ToolResult) *model.AgentHookPayload {
	event := "PostToolUse"
	if result.Status == persistence.ToolReceiptStatusFailed {
		event = "PostToolUseFailure"
	}
	payload := agentTurnHookPayload(config, event, event+":"+call.ToolCallID+":"+result.ID)
	payload.ToolCallId, payload.ToolName = call.ToolCallID, call.ToolName
	payload.ArgumentsJson = append([]byte(nil), call.BoundedArguments...)
	payload.ResultJson = append([]byte(nil), result.BoundedResult...)
	payload.ErrorCode = result.ErrorCode
	payload.TaskAttributes["capability_id"] = call.CapabilityID
	return payload
}

// The receipt owner, not a tool heading or an approval, establishes execution.
// Unknown effects, refusals and failures before the effect latch are excluded.
func executedToolResult(call *persistence.ToolCall, result *persistence.ToolResult) bool {
	return call.ResultPersisted && call.ResultID == result.ID &&
		((call.Status == persistence.ToolCallStatusSucceeded && result.Status == persistence.ToolReceiptStatusApplied) ||
			(call.Status == persistence.ToolCallStatusFailed && result.Status == persistence.ToolReceiptStatusFailed &&
				result.ExecutionStarted))
}

func verifyAgentHookToolResultPayloadTx(tx *gorm.DB, config *TurnConfig, payload *model.AgentHookPayload) error {
	var call persistence.ToolCall
	if err := tx.Where("tool_call_id = ? AND actor_id = ? AND conversation_id = ? AND turn_id = ? AND attempt_id = ?",
		payload.ToolCallId, config.ActorID, config.ConversationID, config.TurnID, config.AttemptID).
		First(&call).Error; err != nil {
		return hookConflict("post-tool Hook lost its original call")
	}
	var batch persistence.ToolBatch
	if err := tx.Where("id = ? AND actor_id = ? AND agent_id = ? AND conversation_id = ? AND turn_id = ? AND attempt_id = ?",
		call.ToolBatchID, config.ActorID, config.AgentID, config.ConversationID, config.TurnID, config.AttemptID).
		First(&batch).Error; err != nil || batch.ResultConsumer == persistence.ToolResultConsumerHook {
		return hookConflict("post-tool Hook lost its original batch owner")
	}
	var result persistence.ToolResult
	if err := tx.Where("id = ? AND tool_call_id = ? AND tool_batch_id = ? AND turn_id = ? AND attempt_id = ?",
		call.ResultID, call.ToolCallID, call.ToolBatchID, call.TurnID, call.AttemptID).First(&result).Error; err != nil ||
		!executedToolResult(&call, &result) || !proto.Equal(payload, agentToolResultHookPayload(config, &call, &result)) {
		return hookConflict("post-tool Hook differs from its original executed result")
	}
	switch call.ExecutionOwner {
	case persistence.ToolOwnerStation:
		if call.StationEffectStartedAt == nil || !result.ExecutionStarted ||
			call.StationReceiptStatus != result.Status || call.StationReceiptPayloadHash != result.PayloadHash ||
			call.StationReceiptErrorCode != result.ErrorCode || !bytes.Equal(call.StationReceiptResult, result.BoundedResult) {
			return hookConflict("post-tool Hook lost its original Station receipt")
		}
	case persistence.ToolOwnerClientCapability:
		status := model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_APPLIED
		if result.Status == persistence.ToolReceiptStatusFailed {
			status = model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_FAILED
		}
		if result.PayloadHash != terminalResultHash(&model.ClientCapabilityReceipt{
			ResultId: result.ID, Status: status, ErrorCode: result.ErrorCode,
			BoundedResult: result.BoundedResult, ExecutionStarted: result.ExecutionStarted,
		}) {
			return hookConflict("post-tool Hook lost its original client receipt")
		}
	case persistence.ToolOwnerNativeAgent:
		if result.PayloadHash != hashBytes(result.BoundedResult) {
			return hookConflict("post-tool Hook lost its original native item")
		}
	default:
		return hookConflict("post-tool Hook has no original execution owner")
	}
	return nil
}

// Runs before the original model continuation, outside its receipt transaction.
// Reclaimed continuations read the same action journal; Hook capabilities never
// recursively produce foreground post-tool events.
func (s *TurnService) observeAgentHookToolResults(ctx context.Context, config *TurnConfig, batchID string) error {
	// A recovered ToolBatch has not crossed the Provider boundary yet. Read
	// its pinned snapshot before deciding whether any post-tool rules exist.
	if config.reviewRuntimeSnapshot == nil {
		if err := s.validateProviderCallRuntimeAuthority(ctx, config); err != nil {
			return err
		}
	}
	if len(config.reviewRuntimeSnapshot.GetHookSnapshot().GetRules()) == 0 {
		return nil
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	var payloads []*model.AgentHookPayload
	if err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockAgentHookEventTurnTx(tx, config); err != nil {
			return err
		}
		var batch persistence.ToolBatch
		if err := tx.Where("id = ? AND actor_id = ? AND conversation_id = ? AND turn_id = ?",
			batchID, config.ActorID, config.ConversationID, config.TurnID).First(&batch).Error; err != nil {
			return err
		}
		if batch.ResultConsumer != "" || batch.AttemptID != config.AttemptID {
			return nil
		}
		var calls []persistence.ToolCall
		if err := tx.Where("tool_batch_id = ? AND result_persisted = ?", batch.ID, true).
			Order("dispatch_sequence ASC, created_at ASC, tool_call_id ASC").Find(&calls).Error; err != nil {
			return err
		}
		for index := range calls {
			call := &calls[index]
			var result persistence.ToolResult
			if err := tx.First(&result, "id = ? AND tool_call_id = ?", call.ResultID, call.ToolCallID).Error; err != nil {
				return err
			}
			if !executedToolResult(call, &result) {
				continue
			}
			payload := agentToolResultHookPayload(config, call, &result)
			if err := verifyAgentHookToolResultPayloadTx(tx, config, payload); err != nil {
				return err
			}
			payloads = append(payloads, payload)
		}
		return nil
	}); err != nil {
		return err
	}
	for _, payload := range payloads {
		if _, err := s.dispatchAgentHookEvent(ctx, config, payload); err != nil {
			return err
		}
	}
	return nil
}
