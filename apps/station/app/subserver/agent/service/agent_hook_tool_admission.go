package service

import (
	"context"
	"errors"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

const agentHookToolDeniedCode = "agent_hook_tool_denied"

// Request-local preparation, consumed only by the original ToolDispatch
// transaction. Durable authority and replay remain its ToolCall records.
type agentHookToolAdmission struct {
	config *TurnConfig
	calls  []agentHookToolCallAdmission
}

type agentHookToolCallAdmission struct {
	callID        string
	authorization *toolCapabilityAuthorization
	judgements    []agentHookToolJudgement
	payloadHash   string
}

type agentHookToolJudgement struct {
	payload *model.AgentHookPayload
	outcome *model.AgentHookOutcome
}

func (call *agentHookToolCallAdmission) refusal() *agentHookToolJudgement {
	for index := range call.judgements {
		if call.judgements[index].outcome.Decision == "deny" {
			return &call.judgements[index]
		}
	}
	return nil
}

func (call *agentHookToolCallAdmission) denied() bool { return call.refusal() != nil }

func agentHookCallAdmission(proposal ToolBatchProposal, callID string) *agentHookToolCallAdmission {
	if proposal.agentHookAdmission != nil {
		for index := range proposal.agentHookAdmission.calls {
			if proposal.agentHookAdmission.calls[index].callID == callID {
				return &proposal.agentHookAdmission.calls[index]
			}
		}
	}
	return nil
}

func agentHookApprovalContext(call *agentHookToolCallAdmission) string {
	if call != nil {
		for _, judgement := range call.judgements {
			if judgement.payload.Event == "PermissionRequest" {
				return judgement.outcome.AdditionalContext
			}
		}
	}
	return ""
}

func (s *TurnService) prepareAgentHookToolAdmission(ctx context.Context, config *TurnConfig, proposal *ToolBatchProposal) error {
	if len(config.reviewRuntimeSnapshot.GetHookSnapshot().GetRules()) == 0 {
		return nil
	}
	if proposal.ResultConsumer != "" || s.toolDispatch == nil {
		return hookConflict("tool Hook admission requires the original Peers tool dispatcher")
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	var existing persistence.ToolBatch
	if err := db.WithContext(ctx).Where("id = ? AND actor_id = ?", proposal.ToolBatchID, proposal.ActorID).
		First(&existing).Error; err == nil {
		// Original durable replay checks the full batch/call tuple. It neither
		// re-judges an event nor reauthorizes a historical dispatch.
		return nil
	} else if !errors.Is(err, gorm.ErrRecordNotFound) {
		return err
	}
	admission := &agentHookToolAdmission{config: config}
	for _, call := range proposal.Calls {
		prepared := agentHookToolCallAdmission{callID: call.ToolCallID}
		payload := agentToolHookPayload(config, "PreToolUse", call)
		outcome, err := s.dispatchAgentHookEvent(ctx, config, payload)
		if err != nil {
			return err
		}
		prepared.judgements = append(prepared.judgements, agentHookToolJudgement{payload, outcome})
		if outcome.Decision == "deny" {
			// The frozen declaration supplies identity for an unexecuted
			// result; this is not a live capability authorization.
			tool, ok := config.AuthorizedCapabilities.ResolveToolCall(call.ToolName, string(call.Arguments))
			if !ok || tool.Manifest.CapabilityId != call.CapabilityID ||
				tool.Manifest.Version != call.SchemaVersion || tool.Binding.BindingId != call.BindingID ||
				tool.Binding.Revision != call.BindingRevision || tool.Manifest.ExecutionOwner != call.ExecutionOwner {
				return hookConflict("refused tool differs from its original admitted declaration")
			}
			policy, err := toolPolicyFromCapabilityBinding(tool.Binding.ApprovalPolicy)
			if err != nil {
				return err
			}
			prepared.authorization = &toolCapabilityAuthorization{
				ManifestID: call.CapabilityID, ManifestVersion: call.SchemaVersion,
				BindingID: call.BindingID, BindingRevision: call.BindingRevision,
				ReadinessSnapshotID: proposal.ReadinessSnapshotID, ExecutionOwner: call.ExecutionOwner,
				Risk: normalizeToolCallRisk(tool.Manifest.RiskClass), Policy: policy,
				BoundedArguments: append([]byte(nil), call.Arguments...),
			}
		} else {
			// Use the original policy resolver, release all locks before a
			// judgement, then revalidate its complete result at final admission.
			err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
				if err := lockAgentHookEventTurnTx(tx, config); err != nil {
					return err
				}
				var resolveErr error
				prepared.authorization, resolveErr = resolveToolCapabilityAuthorizationTx(tx, *proposal, call, s.toolDispatch.now())
				return resolveErr
			})
			if err != nil {
				return err
			}
			manual := prepared.authorization.Policy == ToolPolicyManual ||
				(call.ToolName == clarificationToolName && prepared.authorization.Policy != ToolPolicyDeny)
			if manual {
				payload := agentToolHookPayload(config, "PermissionRequest", call)
				outcome, err := s.dispatchAgentHookEvent(ctx, config, payload)
				if err != nil {
					return err
				}
				prepared.judgements = append(prepared.judgements, agentHookToolJudgement{payload, outcome})
			}
		}
		admission.calls = append(admission.calls, prepared)
	}
	proposal.agentHookAdmission = admission
	return nil
}

func agentToolHookPayload(config *TurnConfig, event string, call AuthorizedToolProposal) *model.AgentHookPayload {
	payload := agentTurnHookPayload(config, event, event+":"+call.ToolCallID)
	payload.ToolCallId, payload.ToolName = call.ToolCallID, call.ToolName
	payload.ArgumentsJson = append([]byte(nil), call.Arguments...)
	payload.TaskAttributes["capability_id"] = call.CapabilityID
	return payload
}

func verifyAgentHookToolAdmissionTx(tx *gorm.DB, proposal ToolBatchProposal) error {
	admission := proposal.agentHookAdmission
	if admission == nil {
		return nil
	}
	config := admission.config
	if proposal.ResultConsumer != "" || config == nil ||
		config.TurnID != proposal.TurnID || config.AttemptID != proposal.AttemptID ||
		config.ActorID != proposal.ActorID || config.AgentID != proposal.AgentID ||
		config.ConversationID != proposal.ConversationID ||
		len(admission.calls) != len(proposal.Calls) {
		return hookConflict("tool Hook admission lost its original execution tuple")
	}
	if err := lockAgentHookEventTurnTx(tx, config); err != nil {
		return err
	}
	state, err := loadToolLoopBudgetStateTx(tx, config.TurnID)
	if err != nil {
		return err
	}
	entries := make([]toolCallEntry, 0, len(proposal.Calls))
	for _, call := range proposal.Calls {
		entries = append(entries, toolCallEntry{ToolName: call.ToolName, Arguments: string(call.Arguments)})
	}
	if err := state.admit(config.TurnID, config.RuntimeBudget, entries); err != nil {
		return err
	}
	for index, proposed := range proposal.Calls {
		prepared := &admission.calls[index]
		if prepared.callID != proposed.ToolCallID || prepared.authorization == nil {
			return hookConflict("tool Hook admission lost its original call")
		}
		var source []byte
		for _, judgement := range prepared.judgements {
			expected := agentToolHookPayload(config, judgement.payload.Event, proposed)
			if !proto.Equal(judgement.payload, expected) {
				return hookConflict("tool Hook judgement belongs to a different call")
			}
			actual, err := readAgentHookToolJudgementTx(tx, config, expected)
			if err != nil || !proto.Equal(actual, judgement.outcome) {
				return hookConflict("tool Hook judgement differs from its original journal")
			}
			payloadBytes, _ := proto.MarshalOptions{Deterministic: true}.Marshal(expected)
			outcomeBytes, _ := proto.MarshalOptions{Deterministic: true}.Marshal(actual)
			source = append(append(append(source, payloadBytes...), 0), outcomeBytes...)
		}
		prepared.payloadHash = hashBytes(source)
	}
	return nil
}

func readAgentHookToolJudgementTx(tx *gorm.DB, config *TurnConfig, payload *model.AgentHookPayload) (*model.AgentHookOutcome, error) {
	combined := &model.AgentHookOutcome{Decision: "allow"}
	for _, rule := range config.reviewRuntimeSnapshot.GetHookSnapshot().GetRules() {
		if !agentHookMatches(rule, payload) {
			continue
		}
		for index := range rule.Definition.Actions {
			var run persistence.AgentHookRun
			if err := tx.First(&run, "id = ?", agentHookActionID(rule, payload, uint32(index))).Error; err != nil {
				return nil, err
			}
			if err := agentHookContextSource(&run, config); err != nil {
				return nil, err
			}
			outcome, err := agentHookStoredOutcome(&run)
			if err != nil {
				return nil, err
			}
			if outcome.AdditionalContext != "" {
				if combined.AdditionalContext != "" {
					combined.AdditionalContext += "\n"
				}
				combined.AdditionalContext += outcome.AdditionalContext
			}
			if len(combined.AdditionalContext) > maxAgentHookOutputBytes {
				return nil, hookConflict("tool Hook context exceeds its limit")
			}
			if outcome.Decision == "deny" {
				combined.Decision, combined.Reason = "deny", outcome.Reason
				return combined, nil
			}
			if outcome.Decision != "allow" {
				return nil, hookConflict("tool Hook journal has no valid judgement")
			}
		}
	}
	return combined, nil
}

func agentHookToolBatchReadyTx(tx *gorm.DB, batch *persistence.ToolBatch) (bool, error) {
	if batch.AppliedCallCount == batch.ExpectedCallCount {
		return true, nil
	}
	var returned int64
	err := tx.Table("agent_tool_calls AS calls").
		Joins("JOIN agent_tool_results AS results ON results.id = calls.result_id AND results.tool_call_id = calls.tool_call_id").
		Where("calls.tool_batch_id = ? AND calls.result_persisted = ? AND "+
			"((calls.status = ? AND calls.error_code = ? AND calls.approval_id = ? AND calls.execution_attempt_count = 0 "+
			"AND results.status = ? AND results.error_code = ?) OR "+
			"(calls.status = ? AND results.status = ? AND results.execution_started = ?))",
			batch.ID, true, persistence.ToolCallStatusDenied, agentHookToolDeniedCode, "",
			persistence.ToolReceiptStatusDenied, agentHookToolDeniedCode,
			persistence.ToolCallStatusFailed, persistence.ToolReceiptStatusFailed, true).Count(&returned).Error
	return err == nil && uint32(returned)+batch.AppliedCallCount == batch.ExpectedCallCount, err
}
