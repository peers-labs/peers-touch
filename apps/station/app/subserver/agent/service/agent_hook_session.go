package service

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/frame/core/logger"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Conversation creation/closure commits the original action claims in its own
// transaction. Only that caller executes acquired claims after commit. A lost
// caller leaves durable started records, never a new dispatch on replay.
func (s *ConversationService) prepareAgentSessionHooksTx(tx *gorm.DB,
	conversation *persistence.Conversation, event, closeReason string,
) ([]*persistence.AgentHookRun, error) {
	if s.hookOwner == nil {
		return nil, nil
	}
	if conversation == nil || (event != "SessionStart" && event != "SessionEnd") {
		return nil, hookRequestError("session Hook requires a Conversation lifecycle event")
	}
	eventID := fmt.Sprintf("conversation:%s:%d:%s", conversation.ID, conversation.Version, event)
	var original []persistence.AgentHookRun
	if err := tx.Where("actor_ptid = ? AND agent_id = ? AND conversation_id = ? AND event_id = ? AND event = ?",
		conversation.ActorPTID, conversation.AgentID, conversation.ID, eventID, event).Find(&original).Error; err != nil {
		return nil, err
	}
	if len(original) != 0 {
		for index := range original {
			if _, _, err := checkedAgentSessionHookRun(&original[index]); err != nil {
				return nil, err
			}
		}
		return nil, nil
	}
	snapshot, err := freezeAgentHooksTx(tx, conversation.ActorPTID, conversation.AgentID)
	if err != nil {
		return nil, err
	}
	selection, err := persistence.UnmarshalExecutionSelection(conversation.ExecutionSelection)
	if err != nil {
		return nil, err
	}
	payload := &model.AgentHookPayload{
		ProtocolVersion: agentHookProtocol, Event: event,
		EventId: eventID,
		Ptid:    conversation.ActorPTID, AgentId: conversation.AgentID,
		ConversationId: conversation.ID, SessionId: conversation.ID,
		ExecutionSelection: selection, CloseReason: closeReason,
	}
	var capabilities *AuthorizedCapabilitySet
	resolvedCapabilities := false
	for _, rule := range snapshot.Rules {
		if !agentHookMatches(rule, payload) {
			continue
		}
		for _, action := range rule.Definition.Actions {
			if action.Kind != "model" && !resolvedCapabilities {
				// An unavailable runtime is an observed action refusal, not a
				// reason to roll back the Conversation lifecycle itself.
				capabilities, err = s.resolveAgentSessionCapabilitiesTx(tx, conversation, selection)
				resolvedCapabilities = true
				if err != nil {
					capabilities = nil
				}
				break
			}
		}
		if resolvedCapabilities {
			break
		}
	}
	var acquired []*persistence.AgentHookRun
	for _, rule := range snapshot.Rules {
		if !agentHookMatches(rule, payload) {
			continue
		}
		for index, action := range rule.Definition.Actions {
			location := "unavailable"
			if action.Kind == "model" {
				location = "station.model"
			} else if tool, ok := capabilities.ResolveToolCall(action.ToolName, string(action.ArgumentsJson)); ok &&
				tool.Manifest.GetCapabilityId() == action.CapabilityId &&
				tool.Manifest.GetExecutionOwner() == model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION {
				location = persistence.ToolOwnerStation
			}
			run, owned, err := claimAgentHookActionTx(tx, rule, payload, uint32(index), location, "")
			if err != nil {
				return nil, err
			}
			if owned {
				if location == persistence.ToolOwnerStation {
					run.ReadinessSnapshotID = capabilities.SnapshotID
					if err := tx.Model(run).Update("readiness_snapshot_id", run.ReadinessSnapshotID).Error; err != nil {
						return nil, err
					}
				}
				acquired = append(acquired, run)
			}
		}
	}
	return acquired, nil
}

// The complete original rule is part of the same journal, including events
// with no Turn. Mutable Agent/Hook configuration cannot substitute it.
func checkedAgentSessionHookRun(run *persistence.AgentHookRun) (*model.AgentHookRule, *model.AgentHookPayload, error) {
	rule, payload := &model.AgentHookRule{}, &model.AgentHookPayload{}
	if run == nil || proto.Unmarshal(run.RuleSnapshot, rule) != nil ||
		proto.Unmarshal(run.Payload, payload) != nil || rule.Definition == nil ||
		rule.HookId != run.HookID || rule.Version != run.HookVersion ||
		payload.ProtocolVersion != agentHookProtocol ||
		(payload.Event != "SessionStart" && payload.Event != "SessionEnd") ||
		payload.Event != run.Event || payload.EventId != run.EventID ||
		payload.Ptid != run.ActorPTID || payload.AgentId != run.AgentID ||
		payload.ConversationId != run.ConversationID || payload.SessionId != run.SessionID ||
		payload.SessionId != payload.ConversationId || payload.TurnId != "" || payload.AttemptId != "" ||
		run.TurnID != "" || run.AttemptID != "" || run.NativeInvocationID != "" ||
		payload.Input != "" || payload.ToolCallId != "" || payload.ToolName != "" ||
		len(payload.ArgumentsJson) != 0 || len(payload.ResultJson) != 0 || payload.ErrorCode != "" ||
		payload.SubSessionId != "" || len(payload.NativeExtensionJson) != 0 ||
		(payload.Event == "SessionStart" && payload.CloseReason != "") ||
		(payload.Event == "SessionEnd" && payload.CloseReason == "") ||
		int(run.ActionIndex) >= len(rule.Definition.Actions) ||
		run.ID != agentHookActionID(rule, payload, run.ActionIndex) ||
		run.PayloadHash != hashBytes(append(append([]byte(nil), run.RuleSnapshot...), append([]byte{0}, run.Payload...)...)) ||
		!agentHookMatches(rule, payload) {
		return nil, nil, hookConflict("session Hook differs from its original rule or lifecycle payload")
	}
	if err := validateAgentHookDefinition(rule.Definition, rule.OwnerKind == "station"); err != nil {
		return nil, nil, err
	}
	action := rule.Definition.Actions[run.ActionIndex]
	if (action.Kind == "model" && (run.ExecutionLocation != "station.model" || run.ReadinessSnapshotID != "")) ||
		(action.Kind != "model" && !((run.ExecutionLocation == persistence.ToolOwnerStation && run.ReadinessSnapshotID != "") ||
			(run.ExecutionLocation == "unavailable" && run.ReadinessSnapshotID == ""))) {
		return nil, nil, hookConflict("session Hook lost its original execution authority")
	}
	return rule, payload, nil
}

func (s *ConversationService) executeAgentSessionHooks(ctx context.Context, runs []*persistence.AgentHookRun) error {
	if len(runs) == 0 {
		return nil
	}
	if s.hookOwner == nil {
		return hookConflict("original session Hook owner is unavailable")
	}
	db, err := s.getDB(context.WithoutCancel(ctx))
	if err != nil {
		return err
	}
	lifecycleCtx, release, accepted := s.hookOwner.acquireExecutionLifecycle(ctx)
	defer release()
	// The event deadline starts at the committed claim, including time spent
	// waiting for an earlier rule. Shutdown joins this same original caller.
	deadline := runs[0].StartedAt.Add(120 * time.Second)
	for _, run := range runs {
		if candidate := run.StartedAt.Add(120 * time.Second); candidate.Before(deadline) {
			deadline = candidate
		}
	}
	eventCtx, finish := context.WithDeadline(ctx, deadline)
	defer finish()
	stopLifecycleCancellation := context.AfterFunc(lifecycleCtx, finish)
	defer stopLifecycleCancellation()
	if !accepted || lifecycleCtx.Err() != nil {
		finish()
	}
	for _, run := range runs {
		rule, payload, err := checkedAgentSessionHookRun(run)
		if err != nil {
			return err
		}
		action := rule.Definition.Actions[run.ActionIndex]
		actionCtx, cancel := context.WithTimeout(eventCtx, time.Duration(action.TimeoutMs)*time.Millisecond)
		var raw []byte
		dispatched := false
		capabilityUnavailable := false
		executionErr := actionCtx.Err()
		if executionErr == nil {
			if action.Kind == "model" {
				raw, dispatched, executionErr = s.hookOwner.callAgentHookModel(actionCtx, action, payload,
					func(callCtx context.Context) error {
						return reserveAgentSessionHookDispatch(callCtx, db, run)
					})
			} else if run.ReadinessSnapshotID != "" && run.ExecutionLocation == persistence.ToolOwnerStation {
				raw, dispatched, executionErr = s.executeAgentSessionCapability(actionCtx, db, run, action)
			} else {
				capabilityUnavailable = true
				executionErr = capabilityStateError("session Hook capability requires its original session authorization", nil)
			}
		}
		cancel()
		status, code := "completed", ""
		var outcome *model.AgentHookOutcome
		if executionErr == nil {
			outcome, executionErr = decodeAgentHookOutcome(raw, payload.Event)
		}
		if executionErr != nil {
			status, code, outcome = agentHookFailureOutcome(rule.Definition, executionErr, dispatched)
			if capabilityUnavailable {
				code = "hook_session_capability_unavailable"
			}
			if errors.Is(executionErr, errAgentHookEffectUnknown) {
				status, code = "unknown", "hook_effect_unknown"
			}
		}
		settleCtx, settled := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		err = db.WithContext(settleCtx).Transaction(func(tx *gorm.DB) error {
			_, err := settleAgentHookActionTx(tx, run, status, code, outcome)
			return err
		})
		settled()
		if err != nil {
			return err
		}
		s.hookOwner.publishAgentSessionHookInvalidation(ctx, run, "settled")
	}
	return nil
}

func (s *TurnService) publishAgentSessionHookInvalidation(ctx context.Context,
	run *persistence.AgentHookRun, commit string,
) {
	if s.eventBus == nil {
		return
	}
	// This is called only after the original transaction commits. Publication
	// failure cannot undo that commit or authorize a second execution; the
	// Settings Runtime's periodic read recovers a dropped notification.
	publishCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if err := s.eventBus.Publish(publishCtx, domain.DomainEvent{
		EventID: run.ID + ":" + commit, EventType: string(domain.EventTypeAgentHookRunInvalidated),
		OccurredAt: time.Now().UTC(), ActorPTID: run.ActorPTID, AgentID: run.AgentID,
		Payload: domain.AgentHookRunInvalidation{
			RunID: run.ID, ConversationID: run.ConversationID, SessionID: run.SessionID,
		},
		Metadata: map[string]string{"agent_id": run.AgentID},
	}); err != nil {
		logger.Warnf(publishCtx, "session Hook projection notification failed: run_id=%s err=%v", run.ID, err)
	}
}

// The existing capability authority captures the selected runtime and actual
// same-Actor/Agent bindings inside the Conversation transaction. No device
// session was selected by this lifecycle caller.
func (s *ConversationService) resolveAgentSessionCapabilitiesTx(tx *gorm.DB,
	conversation *persistence.Conversation, selection *model.ExecutionSelection,
) (*AuthorizedCapabilitySet, error) {
	if s.hookOwner == nil || s.hookOwner.admissionResolver == nil || selection == nil {
		return nil, capabilityStateError("session selected runtime is unavailable", nil)
	}
	var agent persistence.Agent
	if err := tx.Where("id = ? AND owner_actor_ptid = ?", conversation.AgentID, conversation.ActorPTID).
		First(&agent).Error; err != nil {
		return nil, capabilityStateError("session Agent capability authority is unavailable", err)
	}
	admission, err := s.hookOwner.admissionResolver.withDB(tx).
		ResolveSelection(tx.Statement.Context, conversation.ActorPTID, selection)
	if err != nil {
		return nil, err
	}
	snapshot, err := NewCapabilityAuthorityService(tx).ResolveReadiness(tx.Statement.Context,
		conversation.ActorPTID, conversation.AgentID, uint64(agent.Version),
		admission.SnapshotID, admission.Capabilities, nil, time.Now().UTC())
	if err != nil {
		return nil, err
	}
	return loadAuthorizedCapabilitySnapshot(tx.Statement.Context, tx, &TurnConfig{
		ActorID: conversation.ActorPTID, AgentID: conversation.AgentID,
	}, snapshot.SnapshotId, false, false)
}

func lockAgentSessionHookTx(tx *gorm.DB, runID string) (*persistence.AgentHookRun, error) {
	var original persistence.AgentHookRun
	if err := tx.First(&original, "id = ?", runID).Error; err != nil {
		return nil, err
	}
	var conversation persistence.Conversation
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ? AND actor_ptid = ? AND agent_id = ?", original.ConversationID,
			original.ActorPTID, original.AgentID).First(&conversation).Error; err != nil {
		return nil, err
	}
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&original, "id = ?", runID).Error; err != nil {
		return nil, err
	}
	_, payload, err := checkedAgentSessionHookRun(&original)
	if err != nil {
		return nil, err
	}
	selection, err := persistence.UnmarshalExecutionSelection(conversation.ExecutionSelection)
	if err != nil || !proto.Equal(selection, payload.ExecutionSelection) ||
		original.Status != "started" || original.Sequence != 1 ||
		(original.Event == "SessionStart" && conversation.Status == "deleted") ||
		(original.Event == "SessionEnd" && conversation.Status != "deleted") {
		return nil, hookConflict("original session capability lifecycle changed")
	}
	return &original, nil
}

func lockHookToolSessionTx(tx *gorm.DB, p ToolBatchProposal) error {
	run, err := lockAgentSessionHookTx(tx, p.HookRunID)
	if err != nil {
		return err
	}
	input, err := agentHookToolInputForRun(run)
	if err != nil {
		return err
	}
	rule, _, err := checkedAgentSessionHookRun(run)
	if err != nil {
		return err
	}
	action, call := rule.Definition.Actions[run.ActionIndex], p.Calls[0]
	if run.ActorPTID != p.ActorID || run.AgentID != p.AgentID || run.ConversationID != p.ConversationID ||
		run.ExecutionLocation != persistence.ToolOwnerStation || run.ReadinessSnapshotID == "" ||
		run.ReadinessSnapshotID != p.ReadinessSnapshotID || p.ClientCapabilitySessionID != "" ||
		p.Provider != "" || p.Model != "" || p.TurnID != "" || p.AttemptID != "" ||
		call.ToolName != action.ToolName || call.CapabilityID != action.CapabilityId ||
		call.ExecutionOwner != model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION ||
		!bytes.Equal(call.Arguments, action.ArgumentsJson) || !proto.Equal(call.hookInput, input) ||
		call.ToolCallID != p.ToolBatchID {
		return hookConflict("session capability differs from its original action or authority")
	}
	deadline := run.StartedAt.Add(time.Duration(action.TimeoutMs) * time.Millisecond)
	if p.Deadline.IsZero() || p.Deadline.After(deadline) {
		return hookConflict("session capability cannot extend its original deadline")
	}
	return nil
}

func (s *TurnService) loadAgentSessionToolConfig(ctx context.Context, db *gorm.DB,
	batch *persistence.ToolBatch,
) (*TurnConfig, time.Time, error) {
	var run *persistence.AgentHookRun
	if err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var err error
		run, err = lockAgentSessionHookTx(tx, batch.HookRunID)
		return err
	}); err != nil {
		return nil, time.Time{}, err
	}
	_, payload, err := checkedAgentSessionHookRun(run)
	if err != nil || s.admissionResolver == nil {
		return nil, time.Time{}, capabilityStateError("session runtime authority is unavailable", err)
	}
	config := &TurnConfig{ActorID: run.ActorPTID, AgentID: run.AgentID,
		ConversationID: run.ConversationID, ExecutionSelection: payload.ExecutionSelection}
	config.AuthorizedCapabilities, err = loadAuthorizedCapabilitySnapshot(ctx, db, config,
		run.ReadinessSnapshotID, false, false)
	if err != nil {
		return nil, time.Time{}, err
	}
	var readiness persistence.CapabilityReadinessSnapshot
	if err := db.WithContext(ctx).First(&readiness, "snapshot_id = ?", run.ReadinessSnapshotID).Error; err != nil {
		return nil, time.Time{}, err
	}
	frozen := &model.CapabilityReadinessSnapshot{}
	if err := proto.Unmarshal(readiness.Payload, frozen); err != nil {
		return nil, time.Time{}, err
	}
	admission, err := s.admissionResolver.ResolveSelection(ctx, run.ActorPTID, payload.ExecutionSelection)
	if err != nil || admission == nil || admission.SnapshotID != frozen.RuntimeSnapshotId {
		return nil, time.Time{}, capabilityStateError("session selected runtime changed", err)
	}
	config.RuntimeCapabilities = frozen.ModelCapabilities
	config.AvailableTools = config.AuthorizedCapabilities.ToolNamesForSelection(payload.ExecutionSelection)
	return config, run.StartedAt, nil
}

func (s *ConversationService) executeAgentSessionCapability(ctx context.Context, db *gorm.DB,
	run *persistence.AgentHookRun, action *model.AgentHookAction,
) (raw []byte, dispatched bool, returnedErr error) {
	owner := s.hookOwner.toolDispatch
	if owner == nil {
		return nil, false, capabilityStateError("session capability dispatcher is unavailable", nil)
	}
	join, err := owner.registerHookToolCaller(ctx, run.ID)
	if err != nil {
		return nil, false, err
	}
	defer func() {
		returnedErr = errors.Join(returnedErr, join())
		var call persistence.ToolCall
		if err := db.WithContext(context.WithoutCancel(ctx)).
			First(&call, "actor_id = ? AND tool_call_id = ?", run.ActorPTID, "hook_tool_"+hashString(run.ID)[:48]).Error; err == nil {
			dispatched = call.ExecutionAttemptCount > 0
			if call.Status == persistence.ToolCallStatusUnknownSideEffect {
				raw, returnedErr = nil, errors.Join(returnedErr, errAgentHookEffectUnknown)
			}
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			returnedErr = errors.Join(returnedErr, err)
		}
	}()
	batch := &persistence.ToolBatch{ActorID: run.ActorPTID, AgentID: run.AgentID,
		ConversationID: run.ConversationID, ResultConsumer: persistence.ToolResultConsumerHook, HookRunID: run.ID}
	config, _, err := s.hookOwner.loadAgentSessionToolConfig(ctx, db, batch)
	if err != nil {
		return nil, false, err
	}
	tool, ok := config.AuthorizedCapabilities.ResolveToolCall(action.ToolName, string(action.ArgumentsJson))
	if !ok || tool.Manifest.GetCapabilityId() != action.CapabilityId ||
		tool.Manifest.GetExecutionOwner() != model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION {
		return nil, false, capabilityStateError("original session capability is unavailable", nil)
	}
	input, err := agentHookToolInputForRun(run)
	if err != nil {
		return nil, false, err
	}
	batchID := "hook_tool_" + hashString(run.ID)[:48]
	deadline := run.StartedAt.Add(time.Duration(action.TimeoutMs) * time.Millisecond)
	if callerDeadline, ok := ctx.Deadline(); ok && callerDeadline.Before(deadline) {
		deadline = callerDeadline
	}
	proposal := ToolBatchProposal{ActorID: run.ActorPTID, AgentID: run.AgentID,
		ConversationID: run.ConversationID, ToolBatchID: batchID, Iteration: 1,
		ResultConsumer: persistence.ToolResultConsumerHook, HookRunID: run.ID,
		ReadinessSnapshotID: run.ReadinessSnapshotID, Deadline: deadline,
		Calls: []AuthorizedToolProposal{{ToolCallID: batchID, ToolName: action.ToolName,
			CapabilityID: action.CapabilityId, SchemaVersion: tool.Manifest.GetVersion(),
			BindingID: tool.Binding.GetBindingId(), BindingRevision: tool.Binding.GetRevision(),
			ExecutionOwner: tool.Manifest.GetExecutionOwner(), Arguments: action.ArgumentsJson, hookInput: input}}}
	if _, err := owner.ProposeAuthorizedBatch(ctx, proposal); err != nil {
		return nil, false, err
	}
	s.hookOwner.publishAgentSessionHookInvalidation(ctx, run, "tool_call_committed")
	claim, result, err := owner.awaitCallerOwnedToolResult(ctx, proposal, toolContinuationLeaseTTL)
	if err != nil {
		return nil, false, err
	}
	if claim != nil {
		if err := owner.CompleteContinuation(ctx, claim.ID, claim.LeaseID, claim.FencingToken, nil); err != nil {
			return nil, false, err
		}
	}
	raw, err = agentHookCapabilityDecisionBytes(action, result)
	return raw, false, err
}

// Recovery settles only interrupted original claims. It never dispatches an
// action or consults mutable rules. Startup supplies its own cutoff; the normal
// worker uses the event deadline plus the bounded settlement allowance.
func (s *ConversationService) ReconcileInterruptedAgentSessionHooks(ctx context.Context, before time.Time) (int64, error) {
	// Claims store UTC. SQLite compares their serialized timestamps, so the
	// same cutoff instant must use that timezone at both query boundaries.
	before = before.UTC()
	db, err := s.getDB(ctx)
	if err != nil {
		return 0, err
	}
	if !db.Migrator().HasTable(&persistence.AgentHookRun{}) {
		return 0, nil
	}
	var candidates []persistence.AgentHookRun
	if err := db.WithContext(ctx).
		Where("turn_id = '' AND attempt_id = '' AND event IN ? AND status = ? AND started_at < ?",
			[]string{"SessionStart", "SessionEnd"}, "started", before).
		Order("started_at ASC, id ASC").Limit(maxContinuationRecovery).Find(&candidates).Error; err != nil {
		return 0, err
	}
	var count int64
	for _, candidate := range candidates {
		settled := false
		err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			var conversation persistence.Conversation
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE", Options: "SKIP LOCKED"}).
				Where("id = ? AND actor_ptid = ? AND agent_id = ?", candidate.ConversationID,
					candidate.ActorPTID, candidate.AgentID).First(&conversation).Error; err != nil {
				if err == gorm.ErrRecordNotFound {
					return nil
				}
				return err
			}
			var original persistence.AgentHookRun
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE", Options: "SKIP LOCKED"}).
				Where("id = ? AND status = ? AND started_at < ?", candidate.ID, "started", before).
				First(&original).Error; err != nil {
				if err == gorm.ErrRecordNotFound {
					return nil
				}
				return err
			}
			if _, _, err := checkedAgentSessionHookRun(&original); err != nil {
				return err
			}
			status, code := "not_executed", "hook_session_dispatch_interrupted"
			if original.DispatchStartedAt != nil {
				status, code = "unknown", "hook_effect_unknown"
			}
			if _, err := settleAgentHookActionTx(tx, &original, status, code,
				&model.AgentHookOutcome{Decision: "allow", Reason: code}); err != nil {
				return err
			}
			settled = true
			return nil
		})
		if err != nil {
			return count, err
		}
		if settled {
			count++
			if s.hookOwner != nil {
				s.hookOwner.publishAgentSessionHookInvalidation(ctx, &candidate, "settled")
			}
		}
	}
	return count, nil
}

func (s *TurnService) ReconcileInterruptedAgentSessionHooks(ctx context.Context, before time.Time) (int64, error) {
	if s.convService == nil {
		return 0, nil
	}
	return s.convService.ReconcileInterruptedAgentSessionHooks(ctx, before)
}

func reserveAgentSessionHookDispatch(ctx context.Context, db *gorm.DB, original *persistence.AgentHookRun) error {
	return db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var conversation persistence.Conversation
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND actor_ptid = ? AND agent_id = ?",
				original.ConversationID, original.ActorPTID, original.AgentID).
			First(&conversation).Error; err != nil {
			return err
		}
		var run persistence.AgentHookRun
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&run, "id = ?", original.ID).Error; err != nil {
			return err
		}
		if _, _, err := checkedAgentSessionHookRun(&run); err != nil {
			return err
		}
		if run.PayloadHash != original.PayloadHash || run.Status != "started" ||
			run.Sequence != 1 || run.DispatchStartedAt != nil ||
			(run.Event == "SessionStart" && conversation.Status == "deleted") ||
			(run.Event == "SessionEnd" && conversation.Status != "deleted") {
			return hookConflict("session Hook dispatch is no longer owned by its original event")
		}
		var count int64
		if err := tx.Model(&persistence.AgentHookRun{}).
			Where("actor_ptid = ? AND conversation_id = ? AND event_id = ? AND execution_location = ? AND dispatch_started_at IS NOT NULL",
				run.ActorPTID, run.ConversationID, run.EventID, "station.model").Count(&count).Error; err != nil {
			return err
		}
		if count >= int64(maxAuxiliaryProviderCalls) {
			return hookConflict("session Hook model call budget exhausted")
		}
		now := time.Now().UTC()
		result := tx.Model(&persistence.AgentHookRun{}).
			Where("id = ? AND payload_hash = ? AND status = ? AND dispatch_started_at IS NULL",
				run.ID, run.PayloadHash, "started").Update("dispatch_started_at", now)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return hookConflict("session Hook dispatch was already reserved")
		}
		return nil
	})
}

func requireSettledAgentSessionStartTx(tx *gorm.DB, config *TurnConfig) error {
	if !tx.Migrator().HasTable(&persistence.AgentHookRun{}) {
		return nil
	}
	var pending int64
	if err := tx.Model(&persistence.AgentHookRun{}).
		Where("actor_ptid = ? AND agent_id = ? AND conversation_id = ? AND turn_id = '' AND event = ? AND status = ?",
			config.ActorID, config.AgentID, config.ConversationID, "SessionStart", "started").Count(&pending).Error; err != nil {
		return err
	}
	if pending != 0 {
		return hookConflict("original SessionStart actions are pending; user input cannot overtake session initialization")
	}
	return nil
}
