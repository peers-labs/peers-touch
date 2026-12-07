package service

import (
	"bytes"
	"context"
	"errors"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var errAgentHookEffectUnknown = errors.New("original Hook capability effect is unknown")

// The Hook is a caller of the existing capability dispatcher and workers.
// Its original action identity, method and arguments cannot be substituted.
func lockHookToolTurnTx(tx *gorm.DB, p ToolBatchProposal) error {
	if p.ResultConsumer != persistence.ToolResultConsumerHook || p.HookRunID == "" ||
		len(p.Calls) != 1 || p.ToolBatchID != "hook_tool_"+hashString(p.HookRunID)[:48] {
		return invalidToolRequest("Hook capability request has no original action identity")
	}
	if p.TurnID == "" && p.AttemptID == "" {
		return lockHookToolSessionTx(tx, p)
	}
	var turn persistence.AgentTurn
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ? AND conversation_id = ? AND agent_id = ?", p.TurnID, p.ConversationID, p.AgentID).
		First(&turn).Error; err != nil {
		return err
	}
	if isTerminalTurnDomainStatus(domain.TurnStatus(turn.Status)) {
		return invalidToolState("Hook capability Turn has ended")
	}
	var run persistence.AgentHookRun
	if err := tx.Where("id = ? AND actor_ptid = ? AND agent_id = ? AND conversation_id = ? AND turn_id = ? AND attempt_id = ? AND status = ?",
		p.HookRunID, p.ActorID, p.AgentID, p.ConversationID, p.TurnID, p.AttemptID, "started").
		First(&run).Error; err != nil {
		return capabilityStateError("Hook action is no longer active", err)
	}
	var attempt persistence.TurnAttempt
	if err := tx.Table("agent_turn_attempts AS attempts").Select("attempts.*").
		Joins("JOIN agent_conversations AS conversations ON conversations.id = ? AND conversations.actor_ptid = ? AND conversations.agent_id = ? AND conversations.status <> ?",
			p.ConversationID, p.ActorID, p.AgentID, "deleted").
		Where("attempts.id = ? AND attempts.turn_id = ? AND attempts.ended_at IS NULL AND attempts.attempt_index = (SELECT MAX(active.attempt_index) FROM agent_turn_attempts AS active WHERE active.turn_id = ?)",
			p.AttemptID, p.TurnID, p.TurnID).First(&attempt).Error; err != nil {
		return capabilityStateError("Hook capability original attempt is no longer active", err)
	}
	snapshot, err := checkedAttemptRuntimeSnapshot(&attempt)
	if err != nil || snapshot.GetHookSnapshot() == nil ||
		snapshot.GetProviderId() != p.Provider || snapshot.GetModelId() != p.Model ||
		attempt.ReadinessSnapshotID != p.ReadinessSnapshotID {
		return capabilityStateError("Hook capability original runtime changed", err)
	}
	payload := &model.AgentHookPayload{}
	if proto.Unmarshal(run.Payload, payload) != nil {
		return invalidToolState("Hook action payload is invalid")
	}
	originalInput, err := agentHookToolInputForRun(&run)
	if err != nil || !proto.Equal(originalInput, p.Calls[0].hookInput) {
		return capabilityStateError("Hook capability input differs from its original event", err)
	}
	for _, rule := range snapshot.HookSnapshot.Rules {
		if rule.HookId != run.HookID || rule.Version != run.HookVersion {
			continue
		}
		if int(run.ActionIndex) >= len(rule.GetDefinition().GetActions()) {
			break
		}
		action := rule.Definition.Actions[run.ActionIndex]
		call := p.Calls[0]
		ruleBytes, err := proto.MarshalOptions{Deterministic: true}.Marshal(rule)
		if err != nil || run.PayloadHash != hashBytes(append(append(ruleBytes, 0), run.Payload...)) ||
			!agentHookMatches(rule, payload) || (action.Kind != "command" && action.Kind != "http") ||
			call.ToolName != action.ToolName || call.CapabilityID != action.CapabilityId ||
			!bytes.Equal(call.Arguments, action.ArgumentsJson) || call.ToolCallID != p.ToolBatchID {
			return capabilityStateError("Hook capability method or payload changed", err)
		}
		return nil
	}
	return capabilityStateError("Hook action is outside the original frozen rules", nil)
}

func agentHookToolInputForRun(run *persistence.AgentHookRun) (*model.AgentHookToolInput, error) {
	rule, payload := &model.AgentHookRule{}, &model.AgentHookPayload{}
	if run == nil || proto.Unmarshal(run.RuleSnapshot, rule) != nil ||
		proto.Unmarshal(run.Payload, payload) != nil || rule.Definition == nil ||
		int(run.ActionIndex) >= len(rule.Definition.Actions) || run.HookID != rule.HookId ||
		run.HookVersion != rule.Version || run.ActorPTID != payload.Ptid ||
		run.AgentID != payload.AgentId || run.ConversationID != payload.ConversationId ||
		run.TurnID != payload.TurnId || run.AttemptID != payload.AttemptId ||
		run.EventID != payload.EventId || run.Event != payload.Event ||
		run.SessionID != payload.SessionId || run.ID != agentHookActionID(rule, payload, run.ActionIndex) ||
		run.PayloadHash != hashBytes(append(append(append([]byte(nil), run.RuleSnapshot...), 0), run.Payload...)) ||
		!agentHookMatches(rule, payload) {
		return nil, hookConflict("Hook tool input lost its original rule or event")
	}
	action := rule.Definition.Actions[run.ActionIndex]
	if action.Kind != "command" && action.Kind != "http" {
		return nil, hookConflict("model judgements cannot acquire tool input")
	}
	raw, err := protojson.Marshal(payload)
	if err != nil || len(raw) > 1<<20 {
		return nil, hookRequestError("Hook tool JSON input exceeds its transport bound")
	}
	return &model.AgentHookToolInput{HookRunId: run.ID, ActionKind: action.Kind, PayloadJson: raw}, nil
}

func marshalAgentHookToolInput(input *model.AgentHookToolInput) []byte {
	if input == nil {
		return nil
	}
	// This concrete message contains only strings and bytes, so serialization
	// has no failing extension or application callback.
	raw, _ := proto.MarshalOptions{Deterministic: true}.Marshal(input)
	return raw
}

func decodeAgentHookToolInput(raw []byte) (*model.AgentHookToolInput, error) {
	if len(raw) == 0 {
		return nil, nil
	}
	input := &model.AgentHookToolInput{}
	if len(raw) > (1<<20)+256 || proto.Unmarshal(raw, input) != nil ||
		input.HookRunId == "" || (input.ActionKind != "command" && input.ActionKind != "http") ||
		len(input.PayloadJson) == 0 || len(input.PayloadJson) > 1<<20 {
		return nil, hookConflict("original Hook tool input is invalid")
	}
	payload := &model.AgentHookPayload{}
	if protojson.Unmarshal(input.PayloadJson, payload) != nil || payload.ProtocolVersion != agentHookProtocol {
		return nil, hookConflict("original Hook tool input is not a common event payload")
	}
	return input, nil
}

func agentHookCommandStdin(raw []byte) []byte {
	input, err := decodeAgentHookToolInput(raw)
	if err != nil || input == nil || input.ActionKind != "command" {
		return nil
	}
	return append([]byte(nil), input.PayloadJson...)
}

func (s *ToolDispatchService) validateOriginalHookToolExecution(ctx context.Context, db *gorm.DB,
	batch *persistence.ToolBatch, call *persistence.ToolCall,
) (*model.AgentHookToolInput, error) {
	if batch.ResultConsumer != persistence.ToolResultConsumerHook {
		return s.validateOriginalHookToolExecutionTx(db, batch, call)
	}
	var input *model.AgentHookToolInput
	err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var err error
		input, err = s.validateOriginalHookToolExecutionTx(tx, batch, call)
		return err
	})
	return input, err
}

// Approval and execution use the same frozen action authority. Their caller
// locks Conversation/Turn -> Hook before locking the original ToolCall.
func (s *ToolDispatchService) validateOriginalHookToolExecutionTx(tx *gorm.DB,
	batch *persistence.ToolBatch, call *persistence.ToolCall,
) (*model.AgentHookToolInput, error) {
	input, err := decodeAgentHookToolInput(call.HookInput)
	if err != nil {
		return nil, err
	}
	if batch.ResultConsumer != persistence.ToolResultConsumerHook {
		if input != nil {
			return nil, hookConflict("ordinary tool execution cannot acquire private Hook input")
		}
		return nil, nil
	}
	executionOwner := model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_UNSPECIFIED
	for _, owner := range []model.ToolExecutionOwner{
		model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION,
		model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY,
	} {
		if toolExecutionOwnerStorageValue(owner) == call.ExecutionOwner {
			executionOwner = owner
		}
	}
	proposal := ToolBatchProposal{ActorID: batch.ActorID, AgentID: batch.AgentID,
		ConversationID: batch.ConversationID, TurnID: batch.TurnID, AttemptID: batch.AttemptID,
		ToolBatchID: batch.ID, HookRunID: batch.HookRunID, ResultConsumer: batch.ResultConsumer,
		Provider: batch.Provider, Model: batch.Model, ReadinessSnapshotID: call.ReadinessSnapID,
		ClientCapabilitySessionID: batch.CapabilitySessionID,
		Deadline: func() time.Time {
			if call.ExecutionDeadline != nil {
				return *call.ExecutionDeadline
			}
			return time.Time{}
		}(),
		Calls: []AuthorizedToolProposal{{ToolCallID: call.ToolCallID, ToolName: call.ToolName,
			CapabilityID: call.CapabilityID, ExecutionOwner: executionOwner,
			Arguments: call.BoundedArguments, hookInput: input}}}
	if err := lockHookToolTurnTx(tx, proposal); err != nil {
		return nil, err
	}
	return input, nil
}

// These are only the original dispatcher's in-flight cancellation/join handles.
// The Hook journal and ToolCall remain the sole durable execution authority.
func (s *ToolDispatchService) registerHookToolCaller(ctx context.Context, runID string) (func() error, error) {
	if runID == "" {
		return nil, hookRequestError("Hook caller requires its original action")
	}
	s.hookCallersMu.Lock()
	defer s.hookCallersMu.Unlock()
	if s.hookCallers == nil {
		s.hookCallers = make(map[string]*executionLifecycle)
	}
	if s.hookCallers[runID] != nil {
		return nil, hookConflict("original Hook tool caller is already registered")
	}
	lifecycle := newExecutionLifecycle(ctx)
	s.hookCallers[runID] = lifecycle
	return func() error {
		joinCtx, finish := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		defer finish()
		if err := lifecycle.stop(joinCtx); err != nil {
			// Retain the owned handle when a callback has not joined.
			return hookConflict("original Hook capability cleanup is unconfirmed")
		}
		if err := s.joinHookDeviceExecution(joinCtx, runID); err != nil {
			// Keep the same cancelled caller so subsequent signed pulls still
			// stop its original device invocation. No replacement is admitted.
			return err
		}
		s.hookCallersMu.Lock()
		if s.hookCallers[runID] == lifecycle {
			delete(s.hookCallers, runID)
		}
		s.hookCallersMu.Unlock()
		return nil
	}, nil
}

func (s *ToolDispatchService) hookToolCallerStopReason(runID string) string {
	s.hookCallersMu.Lock()
	defer s.hookCallersMu.Unlock()
	lifecycle := s.hookCallers[runID]
	if lifecycle == nil {
		return "hook_caller_unavailable"
	}
	if lifecycle.ctx.Err() != nil {
		return "hook_caller_cancelled"
	}
	return ""
}

// A result receipt precedes device thread/resource cleanup. Join consumes the
// original ToolCall's signed post-cleanup observation, never an invented result
// or a whole-device lease revocation.
func (s *ToolDispatchService) joinHookDeviceExecution(ctx context.Context, runID string) error {
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	ticker := time.NewTicker(50 * time.Millisecond)
	defer ticker.Stop()
	for {
		var call persistence.ToolCall
		err := db.WithContext(ctx).Where("tool_call_id = ?", "hook_tool_"+hashString(runID)[:48]).First(&call).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		input, err := decodeAgentHookToolInput(call.HookInput)
		if err != nil || input == nil || input.HookRunId != runID {
			return hookConflict("original Hook cleanup lost its capability input")
		}
		if call.ExecutionOwner != persistence.ToolOwnerClientCapability ||
			call.ExecutionAttemptCount == 0 || call.ClientExecutionJoinedAt != nil {
			return nil
		}
		select {
		case <-ctx.Done():
			return hookConflict("original Hook device cleanup is unconfirmed")
		case <-ticker.C:
		}
	}
}

func (s *ToolDispatchService) acquireHookToolExecution(ctx context.Context, runID string) (context.Context, func(), error) {
	s.hookCallersMu.Lock()
	lifecycle := s.hookCallers[runID]
	if lifecycle == nil {
		s.hookCallersMu.Unlock()
		return nil, nil, hookConflict("original Hook caller is unavailable; the action cannot be replayed")
	}
	callerCtx, release, accepted := lifecycle.acquire()
	s.hookCallersMu.Unlock()
	if !accepted {
		return nil, nil, context.Canceled
	}
	executionCtx, cancel := context.WithCancel(ctx)
	stop := context.AfterFunc(callerCtx, cancel)
	if callerCtx.Err() != nil {
		cancel()
	}
	return executionCtx, func() { stop(); cancel(); release() }, nil
}
