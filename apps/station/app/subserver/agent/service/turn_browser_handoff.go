package service

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var errBrowserHandoffMaterialized = errors.New("original continuation transferred to browser question")

func (s *TurnService) materializeBrowserHandoff(ctx context.Context, config *TurnConfig, continuation *persistence.ToolContinuation) (bool, error) {
	if s.browserSessions == nil {
		return false, nil
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return false, err
	}
	var materialized bool
	err = db.Transaction(func(tx *gorm.DB) error {
		if _, err := lockDirectionTurnTx(tx, config.ActorID, config.ConversationID, config.TurnID); err != nil {
			return err
		}
		var err error
		materialized, err = s.materializeBrowserHandoffTx(tx, config, continuation)
		return err
	})
	if err == nil && materialized && s.convService != nil {
		s.convService.notifyTurnEvent(config.ConversationID, config.TurnID)
	}
	return materialized, err
}

// The original Turn is already locked. This operation does not call a Provider,
// release an execution claim or reinterpret any tool receipt as browser input.
func (s *TurnService) materializeBrowserHandoffTx(tx *gorm.DB, config *TurnConfig, continuation *persistence.ToolContinuation) (bool, error) {
	if s.browserSessions == nil || s.toolDispatch == nil || continuation == nil {
		return false, nil
	}
	var turn persistence.AgentTurn
	if err := tx.First(&turn, "id = ? AND conversation_id = ?", config.TurnID, config.ConversationID).Error; err != nil {
		return false, err
	}
	if turn.Status != string(domain.TurnStatusRunning) && turn.Status != string(domain.TurnStatusWaitingLocalTool) {
		return false, closeTurnBrowserIntentsTx(tx, turn.ID, "source_ended", s.browserSessions.now())
	}
	var rows []persistence.BrowserSession
	if err := tx.Where("actor_ptid = ? AND conversation_id = ? AND intent_json <> ''",
		config.ActorID, config.ConversationID).Order("id ASC").Find(&rows).Error; err != nil {
		return false, err
	}
	var candidate *persistence.BrowserSession
	for i := range rows {
		intent, err := browserIntent(&rows[i])
		if err != nil {
			return false, err
		}
		if intent != nil && intent.Source.GetActive() != nil &&
			intent.Source.GetActive().TurnId == config.TurnID && intent.Source.GetActive().AttemptId == config.AttemptID &&
			intent.State == model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_PENDING {
			if candidate != nil {
				return false, invalidToolState("multiple active browser interruption sources are ambiguous")
			}
			candidate = &rows[i]
		}
	}
	if candidate == nil {
		return false, nil
	}
	var claim persistence.ToolContinuation
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ? AND turn_id = ? AND attempt_id = ? AND tool_batch_id = ? AND status = ? "+
			"AND lease_id = ? AND fencing_token = ? AND provider_request_emitted = ? AND lease_expires_at > ?",
			continuation.ID, config.TurnID, config.AttemptID, continuation.ToolBatchID,
			persistence.ToolContinuationStatusClaimed, continuation.LeaseID, continuation.FencingToken, false, s.browserSessions.now()).
		First(&claim).Error; err != nil {
		return false, invalidToolState("browser interruption continuation custody is stale or emitted")
	}
	var batch persistence.ToolBatch
	if err := tx.First(&batch, "id = ?", claim.ToolBatchID).Error; err != nil {
		return false, err
	}
	if batch.ActorID != config.ActorID || batch.ConversationID != config.ConversationID ||
		batch.TurnID != config.TurnID || batch.AttemptID != config.AttemptID ||
		batch.Status != persistence.ToolBatchStatusReadyForContinuation ||
		batch.ExpectedCallCount == 0 || batch.TerminalCallCount != batch.ExpectedCallCount ||
		batch.ResultConsumer == persistence.ToolResultConsumerHook {
		return false, nil
	}
	var calls []persistence.ToolCall
	if err := tx.Where("actor_id = ? AND tool_batch_id = ?", config.ActorID, batch.ID).Find(&calls).Error; err != nil {
		return false, err
	}
	if len(calls) != int(batch.ExpectedCallCount) {
		return false, invalidToolState("browser interruption batch has incomplete original calls")
	}
	for _, call := range calls {
		if !call.ResultPersisted || call.ResultID == "" || call.TurnID != batch.TurnID || call.AttemptID != batch.AttemptID ||
			call.Status == persistence.ToolCallStatusUnknownSideEffect {
			return false, nil
		}
		var result persistence.ToolResult
		if err := tx.Where("id = ? AND tool_call_id = ? AND tool_batch_id = ? AND turn_id = ? AND attempt_id = ?",
			call.ResultID, call.ToolCallID, batch.ID, batch.TurnID, batch.AttemptID).First(&result).Error; err != nil {
			return false, invalidToolState("browser interruption has no exact original terminal result")
		}
	}
	var uploading int64
	if err := tx.Model(&persistence.TurnArtifact{}).
		Where("actor_ptid = ? AND conversation_id = ? AND tool_call_id IN ? AND station_object_ref = ? AND mime_type IN ?",
			config.ActorID, config.ConversationID, toolCallIDs(calls), "",
			[]string{"image/png", "image/jpeg", "image/webp", "audio/wav"}).Count(&uploading).Error; err != nil {
		return false, err
	}
	if uploading != 0 {
		return false, nil
	}
	authority, authorityErr := loadAuthorizedCapabilitySet(tx.Statement.Context, tx, config, true, false)
	if authorityErr != nil {
		var business *errcode.BizError
		if !errors.As(authorityErr, &business) || business.Cause != nil || business.HTTPStatus < 400 || business.HTTPStatus >= 500 {
			return false, authorityErr
		}
	}
	row, err := s.browserSessions.getOwnedTx(tx.Clauses(clause.Locking{Strength: "UPDATE"}), config.ActorID, candidate.ID)
	if err != nil {
		return false, err
	}
	if err := s.browserSessions.reconcileBrowserIntentTx(tx, row); err != nil {
		return false, err
	}
	intent, err := browserIntent(row)
	if err != nil || intent == nil || intent.State != model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_PENDING {
		return false, err
	}
	if intent.ResultConsumer != batch.ResultConsumer {
		return false, invalidToolState("browser interruption result consumer changed")
	}
	if intent.SourceToolBatchId != "" && intent.SourceToolBatchId != batch.ID {
		return false, invalidToolState("browser interruption continuation differs from the frozen batch")
	}
	if intent.DecisionOwner == model.BrowserHandoffDecisionOwner_BROWSER_HANDOFF_DECISION_OWNER_NATIVE_CALLBACK &&
		s.nativeBrowserCallbackID(config.TurnID, config.AttemptID) != intent.NativeCallbackId {
		return false, closeBrowserIntentTx(tx, row, intent, "runtime_boundary_unavailable", s.browserSessions.now())
	}
	digest, err := runtimeSnapshotHash(config.PinnedRuntimeSnapshot)
	if err != nil || digest != intent.RuntimeSnapshotHash {
		return false, invalidToolState("browser interruption runtime snapshot changed")
	}
	var attempt persistence.TurnAttempt
	if err := tx.Where("id = ? AND turn_id = ? AND ended_at IS NULL", config.AttemptID, config.TurnID).First(&attempt).Error; err != nil ||
		attempt.RuntimeSnapshotHash != intent.RuntimeSnapshotHash {
		return false, invalidToolState("browser interruption original attempt changed")
	}
	if row.Status != browserStatusActive || row.Lease != browserLeaseAgent || row.LeaseVersion != intent.ExpectedLeaseVersion ||
		browserTabByID(row, intent.TabId) == nil {
		return false, closeBrowserIntentTx(tx, row, intent, "browser_host_unavailable", s.browserSessions.now())
	}
	question, err := json.Marshal(clarificationQuestion{
		Prompt:  "Browser control was requested. Return this browser to continue the original task.",
		Browser: &clarificationBrowser{SessionID: row.ID, TabID: intent.TabId},
	})
	if err != nil {
		return false, err
	}
	// Fresh question admission uses current original authority, not the
	// receipt-only contracted mode of the completed browser action.
	if authorityErr != nil {
		return false, closeBrowserIntentTx(tx, row, intent, "authority_unavailable", s.browserSessions.now())
	}
	authorized, ok := authority.ResolveToolCall(clarificationToolName, string(question))
	if !ok || authorized.Manifest.GetExecutionOwner() != model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION {
		return false, closeBrowserIntentTx(tx, row, intent, "question_authority_unavailable", s.browserSessions.now())
	}
	var iteration uint32
	if err := tx.Model(&persistence.ToolBatch{}).Where("turn_id = ? AND attempt_id = ?", config.TurnID, config.AttemptID).
		Select("COALESCE(MAX(iteration), 0)").Scan(&iteration).Error; err != nil {
		return false, err
	}
	if iteration == ^uint32(0) {
		return false, closeBrowserIntentTx(tx, row, intent, "iteration_exhausted", s.browserSessions.now())
	}
	iteration++
	questionBatchID := stableToolBatchID(config.TurnID, config.AttemptID, int(iteration))
	entry := toolCallEntry{ToolName: clarificationToolName, Arguments: string(question)}
	entry.ProviderCallID = stableToolCallID(questionBatchID, 0, entry)
	budgetState, err := loadToolLoopBudgetStateTx(tx, config.TurnID)
	if err != nil {
		return false, err
	}
	if err := budgetState.admit(config.TurnID, config.RuntimeBudget, []toolCallEntry{entry}); err != nil {
		return false, closeBrowserIntentTx(tx, row, intent, "budget_exhausted", s.browserSessions.now())
	}
	proposal := ToolBatchProposal{
		ActorID: config.ActorID, TurnID: config.TurnID, AttemptID: config.AttemptID,
		ConversationID: config.ConversationID, AgentID: config.AgentID, ToolBatchID: questionBatchID,
		Provider: batch.Provider, Model: batch.Model, Effort: batch.Effort, ThinkingMode: batch.ThinkingMode,
		SystemPrompt: batch.SystemPrompt, Iteration: iteration, MaxRetries: batch.MaxRetries,
		ContextWindowSize: batch.ContextWindowSize, DelegationDepth: batch.DelegationDepth,
		TaskID: batch.TaskID, StepID: batch.StepID, ResultConsumer: batch.ResultConsumer,
		ClientCapabilitySessionID: authority.ClientCapabilitySessionID, ReadinessSnapshotID: authority.SnapshotID,
		RestrictedTools: config.RestrictedTools, Deadline: s.browserSessions.now().Add(localToolTimeout),
		Calls: []AuthorizedToolProposal{{
			ToolCallID: entry.ProviderCallID, ToolName: clarificationToolName, Arguments: question,
			CapabilityID: authorized.Manifest.GetCapabilityId(), SchemaVersion: authorized.Manifest.GetVersion(),
			BindingID: authorized.Binding.GetBindingId(), BindingRevision: authorized.Binding.GetRevision(),
			ExecutionOwner: authorized.Manifest.GetExecutionOwner(),
		}},
	}
	callsJSON, err := marshalProviderToolCalls([]toolCallEntry{entry})
	if err != nil {
		return false, err
	}
	events := []TurnEvent{{Type: "tool_call", ToolCallID: entry.ProviderCallID, ToolName: clarificationToolName,
		Arguments: string(question), Iteration: int(iteration), Source: "station_control_interruption"}}
	decisions, projected, err := s.toolDispatch.proposeBatchTx(tx, proposal, func(tx *gorm.DB) error {
		return s.persistToolCallProjectionTx(tx, config, config.TurnID, "", callsJSON, events)
	})
	if err != nil {
		return false, err
	}
	if !projected || len(decisions) != 1 || decisions[0].Status != persistence.ToolCallStatusWaitingApproval {
		return false, invalidToolState("browser interruption question did not receive fresh manual admission")
	}
	if s.convService != nil {
		event := toolDecisionTurnEvent(decisions[0], int(iteration))
		event.TurnID, event.AttemptID, event.ConversationID, event.AgentID = config.TurnID, config.AttemptID, config.ConversationID, config.AgentID
		event.Source = "station_control_interruption"
		payload, err := json.Marshal(event)
		if err != nil {
			return false, err
		}
		if _, err := s.convService.persistTurnEventTx(tx, config.ConversationID, config.TurnID, config.AttemptID,
			event.Type, payload, s.browserSessions.now()); err != nil {
			return false, err
		}
	}
	intent.SourceToolBatchId, intent.SourceContinuationId = batch.ID, claim.ID
	intent.SourceContinuationLeaseId, intent.SourceContinuationFencingToken = claim.LeaseID, claim.FencingToken
	intent.QuestionToolBatchId, intent.QuestionToolCallId, intent.ApprovalId = questionBatchID, entry.ProviderCallID, decisions[0].ApprovalID
	intent.BoundaryIteration, intent.State = batch.Iteration, model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_WAITING
	intent.Revision++
	if err := persistBrowserHandoffAssociationTx(tx, intent); err != nil {
		return false, err
	}
	// The original proposal persists the handoff through its own row load.
	if err := tx.First(row, "id = ?", row.ID).Error; err != nil {
		return false, err
	}
	handoff := browserHandoff(row)
	if handoff == nil || handoff.RequestId != intent.QuestionToolCallId {
		return false, invalidToolState("browser interruption question mapping changed")
	}
	handoff.IntentId, handoff.IntentRevision, handoff.DecisionOwner = intent.IntentId, intent.Revision, intent.DecisionOwner
	if err := persistBrowserHandoffTx(tx, row, handoff); err != nil {
		return false, err
	}
	if err := persistBrowserIntentTx(tx, row, intent); err != nil {
		return false, err
	}
	now := s.browserSessions.now()
	completed := tx.Model(&persistence.ToolContinuation{}).Where(
		"id = ? AND status = ? AND lease_id = ? AND fencing_token = ? AND provider_request_emitted = ? AND lease_expires_at > ?",
		claim.ID, persistence.ToolContinuationStatusClaimed, claim.LeaseID, claim.FencingToken, false, now).
		Updates(map[string]interface{}{"status": persistence.ToolContinuationStatusCompleted, "completed_at": now,
			"updated_at": now, "lease_expires_at": nil})
	if completed.Error != nil {
		return false, completed.Error
	}
	if completed.RowsAffected != 1 {
		return false, invalidToolState("browser interruption lost its original continuation claim")
	}
	return true, nil
}

func (s *TurnService) closeBrowserIntentsForTerminal(ctx context.Context, config *TurnConfig, reason string) error {
	if s.browserSessions == nil {
		return nil
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	return db.Transaction(func(tx *gorm.DB) error {
		if _, err := lockDirectionTurnTx(tx, config.ActorID, config.ConversationID, config.TurnID); err != nil {
			return err
		}
		return closeTurnBrowserIntentsTx(tx, config.TurnID, reason, s.browserSessions.now())
	})
}

func toolCallIDs(calls []persistence.ToolCall) []string {
	ids := make([]string, 0, len(calls))
	for _, call := range calls {
		ids = append(ids, call.ToolCallID)
	}
	return ids
}

func closeTurnBrowserIntentsTx(tx *gorm.DB, turnID, reason string, now time.Time) error {
	var rows []persistence.BrowserSession
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("intent_json <> '' AND conversation_id = (SELECT conversation_id FROM agent_turns WHERE id = ?)", turnID).
		Order("id ASC").Find(&rows).Error; err != nil {
		return err
	}
	for i := range rows {
		intent, err := browserIntent(&rows[i])
		if err != nil {
			return err
		}
		if intent != nil && intent.Source.GetActive() != nil && intent.Source.GetActive().TurnId == turnID {
			if err := closeBrowserIntentTx(tx, &rows[i], intent, reason, now); err != nil {
				return err
			}
		}
	}
	return nil
}
