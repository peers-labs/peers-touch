package service

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func agentTurnHookPayload(config *TurnConfig, event, eventID string) *model.AgentHookPayload {
	payload := &model.AgentHookPayload{
		ProtocolVersion: agentHookProtocol, Event: event, EventId: eventID,
		Ptid: config.ActorID, AgentId: config.AgentID, ConversationId: config.ConversationID,
		SessionId: config.ConversationID, TurnId: config.TurnID, AttemptId: config.AttemptID,
		ExecutionSelection: config.reviewRuntimeSnapshot.GetExecutionSelection(),
		TaskAttributes:     map[string]string{"task_id": config.TaskID, "step_id": config.StepID},
	}
	if config.WorkspaceReference != "" {
		payload.WorkspaceRefs = []string{config.WorkspaceReference}
	}
	return payload
}

func (s *TurnService) submitAgentHookInput(ctx context.Context, config *TurnConfig, input string) (*model.AgentHookOutcome, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	if err := requireSettledAgentSessionStartTx(db.WithContext(ctx), config); err != nil {
		return nil, err
	}
	payload := agentTurnHookPayload(config, "UserPromptSubmit", "input:"+config.TurnID)
	payload.Input = input
	return s.dispatchAgentHookEvent(ctx, config, payload)
}

// The runtime's original session callback confirms creation or actual resume.
// This is a host lifecycle observation using the real admitted Turn, not a
// vendor Hook callback or another Conversation creation event.
func (s *TurnService) startExternalRuntimeSessionHooks(ctx context.Context, config *TurnConfig, sessionID string) error {
	if config == nil || sessionID == "" {
		return hookRequestError("runtime SessionStart requires its original session and Turn")
	}
	if err := s.validatePinnedRuntimeAuthority(ctx, config); err != nil {
		return err
	}
	if config.reviewRuntimeSnapshot.GetRuntimeKind() != model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT ||
		config.reviewRuntimeSnapshot.GetExternalSessionId() != sessionID {
		return hookConflict("runtime SessionStart differs from its original bound session")
	}
	if isNativeCLISnapshot(config.reviewRuntimeSnapshot) {
		support, err := s.agentHookEventSupport(ctx, config)
		if err != nil {
			return err
		}
		if !support["SessionStart"] {
			// Admission already records optional unsupported actions. A late
			// session observation cannot turn them into current-input support.
			return nil
		}
	}
	payload := agentTurnHookPayload(config, "SessionStart",
		"runtime-session:"+config.AttemptID+":"+hashString(sessionID))
	_, err := s.dispatchAgentHookEvent(ctx, config, payload)
	return err
}

func agentHookDeniedError(event string, outcome *model.AgentHookOutcome) error {
	return errcode.New(errcode.AgentInvalidRequest, http.StatusForbidden,
		"Agent Hook rejected "+event+": "+redactArguments(outcome.GetReason()), nil)
}

// Support is the actual integration, not the vendor's event vocabulary. An
// approval callback cannot prove interception of native auto-approved tools.
func (s *TurnService) agentHookEventSupport(ctx context.Context, config *TurnConfig) (map[string]bool, error) {
	if config.reviewRuntimeSnapshot.GetRuntimeKind() != model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT {
		return agentHookRecordEventSupport(nil), nil
	}
	if !isNativeCLISnapshot(config.reviewRuntimeSnapshot) {
		return map[string]bool{"SessionStart": true, "SessionEnd": true, "UserPromptSubmit": true}, nil
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var record persistence.AgentProvider
	if err := db.WithContext(ctx).First(&record, "id = ?", config.ExecutionSelection.GetRecordId()).Error; err != nil {
		return nil, err
	}
	return agentHookRecordEventSupport(&record), nil
}

// Both dispatch admission and the authorized model directory read this same
// integration capability. A vendor event name alone cannot imply interception.
func agentHookRecordEventSupport(record *persistence.AgentProvider) map[string]bool {
	if record == nil || record.RuntimeKind != providerRuntimeCLI {
		support := make(map[string]bool, len(agentHookEvents))
		for _, event := range agentHookEvents {
			support[event] = true
		}
		return support
	}
	support := map[string]bool{"SessionStart": true, "SessionEnd": true, "UserPromptSubmit": true}
	if adapter, ok := runtimeAdapters.resolve(record.Protocol); ok {
		support["SessionStart"] = runtimev1.HasCapability(adapter.descriptor, "session_input")
		support["UserPromptSubmit"] = support["SessionStart"]
		support["PermissionRequest"] = runtimev1.HasCapability(adapter.descriptor, "native_approval")
		for _, event := range adapter.descriptor.NativeHookEvents {
			support[event] = runtimev1.NativeHookSupported(adapter.descriptor, event, agentHookCanBlock(event))
		}
	} else if catalog := providerCatalog(record); catalog != nil {
		support["SessionStart"] = cli.NativeApprovalSupported(catalog.CLIArgv)
		support["UserPromptSubmit"] = support["SessionStart"]
		support["PermissionRequest"] = cli.NativeApprovalSupported(catalog.CLIArgv)
		for _, event := range []string{"PreToolUse", "Stop"} {
			support[event] = cli.NativeHookSupported(catalog.CLIArgv, event)
		}
		support["PostToolUse"] = cli.NativeItemHookObservationSupported(catalog.CLIArgv)
		support["PostToolUseFailure"] = support["PostToolUse"]
	}
	return support
}

func agentHookCatalogEvents(record *persistence.AgentProvider) (events, blocking []string) {
	support := agentHookRecordEventSupport(record)
	for _, event := range agentHookEvents {
		if !support[event] {
			continue
		}
		events = append(events, event)
		if agentHookCanBlock(event) {
			blocking = append(blocking, event)
		}
	}
	return events, blocking
}

// Required unavailable rules refuse before either judgement or foreground
// dispatch. Optional rules receive a durable non-execution fact, not a fake
// successful lifecycle notification.
func (s *TurnService) admitAgentHookSupport(ctx context.Context, config *TurnConfig) error {
	// Admission has just persisted the original attempt. Hydrate that exact
	// snapshot before the first lifecycle event, rather than waiting for the
	// later foreground-provider boundary.
	if err := s.validatePinnedRuntimeAuthority(ctx, config); err != nil {
		return err
	}
	rules := config.reviewRuntimeSnapshot.GetHookSnapshot().GetRules()
	if len(rules) == 0 {
		return nil
	}
	support, err := s.agentHookEventSupport(ctx, config)
	if err != nil {
		return err
	}
	var unavailable []*model.AgentHookRule
	for _, rule := range rules {
		matcher := rule.GetDefinition().GetMatcher()
		if matcher != nil && len(matcher.ExecutorRecordIds) != 0 &&
			!containsStr(matcher.ExecutorRecordIds, config.ExecutionSelection.GetRecordId()) {
			continue
		}
		matchesTask := true
		attributes := map[string]string{"task_id": config.TaskID, "step_id": config.StepID}
		for key, value := range matcher.GetTaskAttributes() {
			if actual, exists := attributes[key]; !exists || actual != value {
				matchesTask = false
			}
		}
		if !matchesTask {
			continue
		}
		if support[rule.GetDefinition().GetEvent()] {
			continue
		}
		if rule.GetDefinition().GetRequired() {
			return hookConflict(fmt.Sprintf("required Hook %s (%s) cannot run with the selected executor; select a supported executor or ask the Station administrator to revise this rule",
				rule.GetDefinition().GetName(), rule.GetDefinition().GetEvent()))
		}
		unavailable = append(unavailable, rule)
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	for _, rule := range unavailable {
		payload := agentTurnHookPayload(config, rule.Definition.Event, "unsupported:"+config.AttemptID+":"+rule.HookId)
		for index := range rule.Definition.Actions {
			var published *TurnEvent
			if err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
				if err := lockAgentHookEventTurnTx(tx, config); err != nil {
					return err
				}
				run, acquired, err := claimAgentHookActionTx(tx, rule, payload, uint32(index), "unavailable", "")
				if err != nil || !acquired {
					return err
				}
				run, err = settleAgentHookActionTx(tx, run, "not_executed", "hook_event_unsupported",
					&model.AgentHookOutcome{Decision: "allow", Reason: "selected executor does not support " + payload.Event})
				if err != nil {
					return err
				}
				published, err = s.agentHookRunEventTx(tx, config, run)
				return err
			}); err != nil {
				return err
			}
			s.notifyAgentHookRun(ctx, config, published)
		}
	}
	return nil
}

func lockAgentHookEventTurnTx(tx *gorm.DB, config *TurnConfig) error {
	var turn persistence.AgentTurn
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ? AND agent_id = ? AND conversation_id = ?", config.TurnID, config.AgentID, config.ConversationID).
		First(&turn).Error; err != nil {
		return err
	}
	if isTerminalTurnDomainStatus(domain.TurnStatus(turn.Status)) {
		return invalidToolState("Hook Turn has ended")
	}
	var attempt persistence.TurnAttempt
	if err := tx.Where("id = ? AND turn_id = ? AND ended_at IS NULL AND attempt_index = "+
		"(SELECT MAX(active.attempt_index) FROM agent_turn_attempts AS active WHERE active.turn_id = ?)",
		config.AttemptID, config.TurnID, config.TurnID).First(&attempt).Error; err != nil {
		return capabilityStateError("Hook original attempt is no longer active", err)
	}
	snapshot, err := checkedAttemptRuntimeSnapshot(&attempt)
	if err != nil || !proto.Equal(snapshot, config.reviewRuntimeSnapshot) {
		return capabilityStateError("Hook original snapshot changed", err)
	}
	return nil
}

func (s *TurnService) agentHookRunEventTx(tx *gorm.DB, config *TurnConfig, run *persistence.AgentHookRun) (*TurnEvent, error) {
	if s.convService == nil {
		return nil, nil
	}
	var active int64
	if err := tx.Model(&persistence.TurnAttempt{}).Where("id = ? AND turn_id = ? AND ended_at IS NULL",
		config.AttemptID, config.TurnID).Count(&active).Error; err != nil {
		return nil, err
	}
	if active == 0 {
		return nil, nil
	}
	projection, err := agentHookRunProjection(run)
	if err != nil {
		return nil, err
	}
	body, err := json.Marshal(projection)
	if err != nil {
		return nil, err
	}
	event := &TurnEvent{Type: "progress", Stage: "agent_hook", Result: string(body),
		AgentID: config.AgentID, ConversationID: config.ConversationID,
		TurnID: config.TurnID, AttemptID: config.AttemptID}
	encoded, err := json.Marshal(event)
	if err != nil {
		return nil, err
	}
	event.Seq, err = s.convService.persistTurnEventTx(tx, config.ConversationID,
		config.TurnID, config.AttemptID, event.Type, encoded, run.StartedAt)
	return event, err
}

func (s *TurnService) notifyAgentHookRun(ctx context.Context, config *TurnConfig, event *TurnEvent) {
	if event == nil {
		return
	}
	s.convService.notifyTurnEvent(config.ConversationID, config.TurnID)
	emitLiveTurnEvent(ctx, config, config.TurnID, *event)
}

// The public projection omits command/model output and additional context.
// The original execution owner reads its private bounded judgement directly.
func agentHookStoredOutcome(row *persistence.AgentHookRun) (*model.AgentHookOutcome, error) {
	outcome := &model.AgentHookOutcome{}
	if len(row.Outcome) != 0 && proto.Unmarshal(row.Outcome, outcome) != nil {
		return nil, hookConflict("persisted Hook outcome is invalid")
	}
	return outcome, nil
}

func (s *TurnService) dispatchNativePermissionHook(ctx context.Context, config *TurnConfig,
	request cli.NativeApprovalRequest, toolName string,
) (*model.AgentHookOutcome, error) {
	key, err := cli.NativeRPCRequestIdentity(request.ID)
	if err != nil {
		return nil, err
	}
	return s.dispatchAgentHookEvent(ctx, config, nativePermissionHookPayload(config, request, toolName, key))
}

func nativePermissionHookPayload(config *TurnConfig, request cli.NativeApprovalRequest, toolName, key string) *model.AgentHookPayload {
	payload := agentTurnHookPayload(config, "PermissionRequest", "permission:"+config.TurnID+":"+key)
	payload.ToolCallId = "native_approval_" + hashString(config.AttemptID + "\x00" + key)[:32]
	payload.ToolName = toolName
	payload.ArgumentsJson = json.RawMessage(request.Params)
	return payload
}

func (s *TurnService) agentHookCompletion(ctx context.Context, config *TurnConfig) (*model.AgentHookOutcome, error) {
	result := &model.AgentHookOutcome{Decision: "allow"}
	if len(config.reviewRuntimeSnapshot.GetHookSnapshot().GetRules()) == 0 ||
		config.reviewRuntimeSnapshot.GetRuntimeKind() == model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT {
		return result, nil
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var turn persistence.AgentTurn
	if err := db.WithContext(ctx).Select("provider_continuation_count").
		First(&turn, "id = ?", config.TurnID).Error; err != nil {
		return nil, err
	}
	events := []string{"Stop"}
	if config.Depth > 0 {
		events = []string{"SubagentStop", "Stop"}
	}
	for _, event := range events {
		payload := agentTurnHookPayload(config, event,
			fmt.Sprintf("completion:%s:%d:%s", config.TurnID, turn.ProviderContinuationCount, event))
		if config.Depth > 0 {
			payload.SubSessionId = config.ConversationID
		}
		outcome, err := s.dispatchAgentHookEvent(ctx, config, payload)
		if err != nil {
			return nil, err
		}
		if len(result.AdditionalContext)+len(outcome.AdditionalContext)+1 > maxAgentHookOutputBytes {
			return nil, hookConflict("combined completion Hook context exceeds its limit")
		}
		if outcome.AdditionalContext != "" {
			result.AdditionalContext += "\n" + outcome.AdditionalContext
		}
		if outcome.Decision == "deny" {
			result.Decision, result.Reason = outcome.Decision, outcome.Reason
			return result, nil
		}
	}
	return result, nil
}

func agentHookContinuationMessage(outcome *model.AgentHookOutcome) domain.Message {
	return domain.Message{Role: domain.MessageRoleSystem,
		Content: "Continue this same task within the remaining budget. The Agent Hook prevented normal completion:\n" +
			strings.TrimSpace(outcome.Reason)}
}
