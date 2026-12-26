package service

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// The result consumer is bound to the original admitted CLI attempt. It is
// not an execution owner: Station and device workers still execute the tools.
func validateNativeToolConsumerTx(tx *gorm.DB, p ToolBatchProposal) error {
	var attempt persistence.TurnAttempt
	if err := tx.Table("agent_turn_attempts AS attempts").Select("attempts.*").
		Joins("JOIN agent_turns AS turns ON turns.id = attempts.turn_id").
		Joins("JOIN agent_conversations AS conversations ON conversations.id = turns.conversation_id").
		Where("attempts.id = ? AND attempts.turn_id = ? AND turns.agent_id = ? AND conversations.id = ? AND conversations.agent_id = ? AND conversations.actor_ptid = ?",
			p.AttemptID, p.TurnID, p.AgentID, p.ConversationID, p.AgentID, p.ActorID).
		First(&attempt).Error; err != nil {
		return capabilityStateError("native tool consumer does not own the original attempt", err)
	}
	snapshot, err := persistence.UnmarshalRuntimeSnapshot(attempt.RuntimeSnapshot)
	if err != nil || !isNativeCLISnapshot(snapshot) {
		return capabilityStateError("native tool consumer requires an admitted CLI", err)
	}
	digest, err := runtimeSnapshotHash(snapshot)
	if err != nil || attempt.RuntimeSnapshotHash != digest || digest == "" ||
		attempt.EndedAt != nil ||
		attempt.ReadinessSnapshotID != p.ReadinessSnapshotID ||
		snapshot.GetProviderId() != p.Provider || snapshot.GetModelId() != p.Model {
		return capabilityStateError("native tool consumer snapshot identity changed", err)
	}
	var latest uint32
	if err := tx.Model(&persistence.TurnAttempt{}).Where("turn_id = ?", p.TurnID).
		Select("MAX(attempt_index)").Scan(&latest).Error; err != nil || latest != attempt.AttemptIndex {
		return capabilityStateError("native tool attempt has been replaced", err)
	}
	return nil
}

func (s *TurnService) dispatchExternalRuntimeTool(
	ctx context.Context, original *TurnConfig, wireID, name string, arguments json.RawMessage,
) (*domain.ToolResult, error) {
	return s.dispatchCallerOwnedTool(ctx, original, wireID, name, arguments, persistence.ToolResultConsumerNative, "")
}

func (s *TurnService) dispatchCallerOwnedTool(ctx context.Context, original *TurnConfig,
	wireID, name string, arguments json.RawMessage, consumer, hookRunID string,
) (returned *domain.ToolResult, returnedErr error) {
	if s.toolDispatch == nil || original == nil || wireID == "" || !containsStr(original.AvailableTools, name) {
		return nil, capabilityStateError("native tool is outside the frozen authorized set", nil)
	}
	if consumer == persistence.ToolResultConsumerHook {
		join, err := s.toolDispatch.registerHookToolCaller(ctx, hookRunID)
		if err != nil {
			return nil, err
		}
		defer func() {
			if err := join(); err != nil {
				returned, returnedErr = nil, errors.Join(returnedErr, err)
			}
		}()
	}
	config := *original
	if err := s.validatePinnedRuntimeAuthority(ctx, &config); err != nil {
		return nil, err
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	config.AuthorizedCapabilities, err = LoadAuthorizedCapabilitySetForContinuation(ctx, db, &config)
	if err != nil {
		return nil, err
	}
	config.ClientCapabilitySessionID = config.AuthorizedCapabilities.ClientCapabilitySessionID
	authorized, ok := config.AuthorizedCapabilities.ResolveToolCall(name, string(arguments))
	if !ok || recoveryDeniesTool(config.ToolApprovalRecovery, name, authorized.Manifest.GetCapabilityId()) {
		return &domain.ToolResult{Content: "tool authority is no longer available", IsError: true}, nil
	}
	entry := toolCallEntry{ProviderCallID: wireID, ToolName: name, Arguments: string(arguments)}
	if err := validateStationToolBudgetBeforeExecution(&config, entry); err != nil {
		return nil, err
	}
	unlock, err := s.lockTurnExecutionOwnership(ctx, config.TurnID)
	if err != nil {
		return nil, err
	}
	var iteration uint32
	if err := db.WithContext(ctx).Model(&persistence.ToolBatch{}).
		Where("turn_id = ? AND attempt_id = ? AND result_consumer = ?", config.TurnID, config.AttemptID, consumer).
		Select("COALESCE(MAX(iteration), 0)").Scan(&iteration).Error; err != nil {
		unlock()
		return nil, err
	}
	iteration++
	batchID := stableToolBatchID(config.TurnID, config.AttemptID, int(iteration))
	callID := "native_tool_" + hashString(config.AttemptID + "\x00" + wireID)[:32]
	if consumer == persistence.ToolResultConsumerHook {
		batchID = "hook_tool_" + hashString(hookRunID)[:48]
		callID = batchID
	}
	var hookInput *model.AgentHookToolInput
	if consumer == persistence.ToolResultConsumerHook {
		var originalRun persistence.AgentHookRun
		if err := db.WithContext(ctx).First(&originalRun, "id = ?", hookRunID).Error; err != nil {
			unlock()
			return nil, err
		}
		hookInput, err = agentHookToolInputForRun(&originalRun)
		if err != nil {
			unlock()
			return nil, err
		}
	}
	entry.ProviderCallID = callID
	callsJSON, err := marshalProviderToolCalls([]toolCallEntry{entry})
	if err != nil {
		unlock()
		return nil, err
	}
	events := []TurnEvent{{Type: "tool_call", ToolCallID: callID, ToolName: name, Arguments: string(arguments), Iteration: int(iteration)}}
	deadline := time.Now().UTC().Add(localToolTimeout)
	if callerDeadline, ok := ctx.Deadline(); ok && callerDeadline.Before(deadline) {
		deadline = callerDeadline
	}
	proposal := ToolBatchProposal{
		ActorID: config.ActorID, TurnID: config.TurnID, AttemptID: config.AttemptID,
		ToolBatchID: batchID, ConversationID: config.ConversationID, AgentID: config.AgentID,
		Provider: config.Provider, Model: config.Model, Effort: config.Effort,
		ThinkingMode: string(config.ThinkingMode), Iteration: iteration,
		TaskID: config.TaskID, StepID: config.StepID, DelegationDepth: uint32(config.Depth),
		ClientCapabilitySessionID: config.ClientCapabilitySessionID,
		ReadinessSnapshotID:       config.AuthorizedCapabilities.SnapshotID,
		WorkspaceRoot:             config.WorkspaceRoot,
		PermissionMode:            config.PermissionMode,
		ResultConsumer:            consumer,
		HookRunID:                 hookRunID,
		RestrictedTools:           append([]string(nil), config.RestrictedTools...),
		Deadline:                  deadline,
		Calls: []AuthorizedToolProposal{{
			ToolCallID: callID, ToolName: name, CapabilityID: authorized.Manifest.GetCapabilityId(),
			SchemaVersion: authorized.Manifest.GetVersion(), BindingID: authorized.Binding.GetBindingId(),
			BindingRevision: authorized.Binding.GetRevision(), ExecutionOwner: authorized.Manifest.GetExecutionOwner(),
			Arguments: append([]byte(nil), arguments...), PermissionMode: config.PermissionMode,
			hookInput: hookInput,
		}},
	}
	decisions, projected, err := s.toolDispatch.proposeAuthorizedBatchWithProjection(ctx, proposal, func(tx *gorm.DB) error {
		state, err := loadToolLoopBudgetStateTx(tx, config.TurnID)
		if err != nil {
			return err
		}
		if err := state.admit(config.TurnID, config.RuntimeBudget, []toolCallEntry{entry}); err != nil {
			return err
		}
		if consumer == persistence.ToolResultConsumerHook {
			// The original ToolCall retains private capability evidence. Hook
			// output must not become an assistant/tool-result message or event.
			return nil
		}
		return s.persistToolCallProjectionTx(tx, &config, config.TurnID, "", callsJSON, events)
	})
	unlock()
	if err != nil {
		return nil, err
	}
	if consumer == persistence.ToolResultConsumerNative {
		release, err := s.registerNativeBrowserCallback(ctx, &config, wireID, batchID)
		if err != nil {
			return nil, err
		}
		defer func() {
			if err := release(); err != nil {
				returned, returnedErr = nil, errors.Join(returnedErr, err)
			}
		}()
	}
	if projected && consumer != persistence.ToolResultConsumerHook {
		if s.convService != nil {
			s.convService.notifyTurnEvent(config.ConversationID, config.TurnID)
		}
		for _, event := range events {
			emitLiveTurnEvent(ctx, &config, config.TurnID, event)
		}
	}
	for _, decision := range decisions {
		if consumer == persistence.ToolResultConsumerHook {
			break
		}
		if err := s.emitTurnEvent(ctx, &config, config.TurnID, toolDecisionTurnEvent(decision, int(iteration))); err != nil {
			return nil, err
		}
	}
	callCtx, stop := context.WithTimeout(ctx, localToolTimeout)
	defer stop()
	claim, result, err := s.toolDispatch.awaitCallerOwnedToolResult(callCtx, proposal, toolContinuationLeaseTTL)
	if err != nil {
		return nil, err
	}
	if consumer != persistence.ToolResultConsumerHook {
		if err := s.publishClientToolResultEvents(ctx, &config, config.TurnID, batchID); err != nil {
			return nil, err
		}
	}
	if consumer == persistence.ToolResultConsumerNative && claim != nil {
		held, err := s.awaitBrowserHandoffForNativeCallback(ctx, &config, wireID, proposal, claim)
		if err != nil {
			return nil, err
		}
		if held {
			// C was atomically completed by the real question; deliver the
			// original settled tool result once to the same CLI callback.
			return result, nil
		}
	}
	if claim != nil {
		response, err := json.Marshal(result)
		if err != nil {
			return nil, err
		}
		if err := s.toolDispatch.CompleteContinuation(ctx, claim.ID, claim.LeaseID, claim.FencingToken, response); err != nil {
			return nil, err
		}
	}
	return result, nil
}

// AwaitNativeToolResult reads the original ToolCall and receipt. Business
// refusals return to the same native loop without creating a model dispatch.
// Cancellation never invents a receipt or retries an unknown side effect.
func (s *ToolDispatchService) AwaitNativeToolResult(
	ctx context.Context, p ToolBatchProposal, leaseDuration time.Duration,
) (*persistence.ToolContinuation, *domain.ToolResult, error) {
	if p.ResultConsumer != persistence.ToolResultConsumerNative {
		return nil, nil, invalidToolRequest("native result requires its original consumer")
	}
	return s.awaitCallerOwnedToolResult(ctx, p, leaseDuration)
}

func (s *ToolDispatchService) awaitCallerOwnedToolResult(
	ctx context.Context, p ToolBatchProposal, leaseDuration time.Duration,
) (*persistence.ToolContinuation, *domain.ToolResult, error) {
	if (p.ResultConsumer != persistence.ToolResultConsumerNative && p.ResultConsumer != persistence.ToolResultConsumerHook) ||
		len(p.Calls) != 1 || leaseDuration <= 0 {
		return nil, nil, invalidToolRequest("native result requires its original single-call batch")
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, nil, err
	}
	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()
	for {
		if err := ctx.Err(); err != nil {
			return nil, nil, err
		}
		var batch persistence.ToolBatch
		if err := db.WithContext(ctx).Where("id = ? AND actor_id = ? AND turn_id = ? AND attempt_id = ? AND result_consumer = ?",
			p.ToolBatchID, p.ActorID, p.TurnID, p.AttemptID, p.ResultConsumer).First(&batch).Error; err != nil {
			return nil, nil, notFoundToolError("native tool batch", err)
		}
		if p.ResultConsumer == persistence.ToolResultConsumerHook && p.TurnID == "" && p.AttemptID == "" {
			if err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
				return lockHookToolSessionTx(tx, p)
			}); err != nil {
				return nil, nil, err
			}
		} else {
			var turn persistence.AgentTurn
			if err := db.WithContext(ctx).Where("id = ? AND conversation_id = ?", p.TurnID, p.ConversationID).First(&turn).Error; err != nil {
				return nil, nil, notFoundToolError("native tool turn", err)
			}
			if isTerminalTurnDomainStatus(domain.TurnStatus(turn.Status)) {
				return nil, nil, invalidToolState("native tool turn has ended")
			}
			var attempt persistence.TurnAttempt
			if err := db.WithContext(ctx).Where("id = ? AND turn_id = ? AND ended_at IS NULL AND attempt_index = (SELECT MAX(active.attempt_index) FROM agent_turn_attempts AS active WHERE active.turn_id = ?)",
				p.AttemptID, p.TurnID, p.TurnID).First(&attempt).Error; err != nil {
				return nil, nil, capabilityStateError("native tool attempt is no longer active", err)
			}
		}
		if batch.Status == persistence.ToolBatchStatusBlocked || batch.Status == persistence.ToolBatchStatusReadyForContinuation {
			var claim *persistence.ToolContinuation
			var result *domain.ToolResult
			err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
				lock := lockNativeToolTurnTx
				if p.ResultConsumer == persistence.ToolResultConsumerHook {
					lock = lockHookToolTurnTx
				}
				if err := lock(tx, p); err != nil {
					return err
				}
				var readErr error
				claim, result, readErr = s.readCallerOwnedToolResultTx(tx, p, leaseDuration)
				return readErr
			})
			if err != nil || result != nil {
				return claim, result, err
			}
		}
		select {
		case <-ctx.Done():
			return nil, nil, ctx.Err()
		case <-ticker.C:
		}
	}
}

func (s *ToolDispatchService) readCallerOwnedToolResultTx(
	tx *gorm.DB, p ToolBatchProposal, leaseDuration time.Duration,
) (*persistence.ToolContinuation, *domain.ToolResult, error) {
	var batch persistence.ToolBatch
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where(
		"id = ? AND actor_id = ? AND turn_id = ? AND attempt_id = ? AND result_consumer = ?",
		p.ToolBatchID, p.ActorID, p.TurnID, p.AttemptID, p.ResultConsumer).First(&batch).Error; err != nil {
		return nil, nil, notFoundToolError("native tool batch", err)
	}
	var call persistence.ToolCall
	if err := tx.Where("actor_id = ? AND tool_batch_id = ? AND tool_call_id = ?",
		p.ActorID, p.ToolBatchID, p.Calls[0].ToolCallID).First(&call).Error; err != nil {
		return nil, nil, notFoundToolError("native tool call", err)
	}
	if batch.Status == persistence.ToolBatchStatusBlocked {
		if call.Status == persistence.ToolCallStatusUnknownSideEffect {
			if p.ResultConsumer == persistence.ToolResultConsumerHook {
				return nil, nil, errAgentHookEffectUnknown
			}
			return nil, nil, invalidToolState("native tool effect is unknown")
		}
		if call.ResultPersisted {
			var result persistence.ToolResult
			if err := tx.Where("id = ? AND tool_call_id = ?", call.ResultID, call.ToolCallID).First(&result).Error; err != nil {
				return nil, nil, notFoundToolError("native tool receipt", err)
			}
			return nil, nativeToolResult(result), nil
		}
		switch call.Status {
		case persistence.ToolCallStatusDenied, persistence.ToolCallStatusExpired:
			reason := strings.TrimSpace(call.ErrorCode)
			if reason == "" {
				reason = call.Status
			}
			return nil, &domain.ToolResult{Content: reason, IsError: true}, nil
		case persistence.ToolCallStatusCancelled:
			return nil, nil, context.Canceled
		default:
			return nil, nil, invalidToolState("native tool batch is blocked without a terminal outcome")
		}
	}
	claim, results, ready, err := claimBatchContinuationTx(tx, &batch, leaseDuration, s.now())
	if err != nil || !ready {
		return nil, nil, err
	}
	if len(results) != 1 || results[0].ToolCallID != p.Calls[0].ToolCallID ||
		results[0].TurnID != p.TurnID || results[0].AttemptID != p.AttemptID {
		return nil, nil, errors.New("native tool result identity changed")
	}
	return &claim, nativeToolResult(results[0]), nil
}

// Terminal settlement uses the existing turn-first lock order. This check
// prevents an old native call from returning results after attempt replacement.
func lockNativeToolTurnTx(tx *gorm.DB, p ToolBatchProposal) error {
	var turn persistence.AgentTurn
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ? AND conversation_id = ?", p.TurnID, p.ConversationID).First(&turn).Error; err != nil {
		return notFoundToolError("native tool turn", err)
	}
	if isTerminalTurnDomainStatus(domain.TurnStatus(turn.Status)) {
		return invalidToolState("native tool turn has ended")
	}
	return validateNativeToolConsumerTx(tx, p)
}

func nativeToolResult(result persistence.ToolResult) *domain.ToolResult {
	content := string(result.BoundedResult)
	if content == "" {
		content = result.ErrorCode
	}
	return &domain.ToolResult{Content: content, IsError: result.Status != persistence.ToolReceiptStatusApplied}
}
