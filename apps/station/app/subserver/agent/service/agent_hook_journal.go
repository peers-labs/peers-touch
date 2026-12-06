package service

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const maxAgentHookOutputBytes = 32 << 10

// An action claim is committed before dispatch. Replayed delivery may read it,
// but cannot acquire it again, including when the original outcome is unknown.
func claimAgentHookActionTx(tx *gorm.DB, rule *model.AgentHookRule, payload *model.AgentHookPayload,
	index uint32, location, nativeInvocationID string,
) (*persistence.AgentHookRun, bool, error) {
	if rule == nil || payload == nil || rule.Definition == nil || rule.HookId == "" ||
		rule.Version == 0 || int(index) >= len(rule.Definition.Actions) ||
		payload.ProtocolVersion != agentHookProtocol || payload.Ptid == "" ||
		payload.AgentId == "" || payload.ConversationId == "" || payload.SessionId == "" ||
		payload.EventId == "" || payload.Event != rule.Definition.Event ||
		(payload.TurnId == "") != (payload.AttemptId == "") ||
		(payload.TurnId == "" && payload.Event != "SessionStart" && payload.Event != "SessionEnd") || location == "" ||
		(!agentHookMatches(rule, payload) && !(location == "unavailable" &&
			strings.HasPrefix(payload.EventId, "unsupported:") && payload.ToolCallId == "" && payload.ToolName == "")) {
		return nil, false, hookRequestError("Hook dispatch requires its original event, rule and action identity")
	}
	if err := validateAgentHookDefinition(rule.Definition, rule.OwnerKind == "station"); err != nil {
		return nil, false, hookRequestError(err.Error())
	}
	marshal := proto.MarshalOptions{Deterministic: true}
	eventBytes, err := marshal.Marshal(payload)
	if err != nil || len(eventBytes) > 1<<20 {
		return nil, false, hookRequestError("Hook event payload exceeds its limit")
	}
	ruleBytes, err := marshal.Marshal(rule)
	if err != nil {
		return nil, false, err
	}
	now := time.Now().UTC()
	row := &persistence.AgentHookRun{
		ID: agentHookActionID(rule, payload, index), ActorPTID: payload.Ptid, AgentID: payload.AgentId,
		ConversationID: payload.ConversationId, SessionID: payload.SessionId, TurnID: payload.TurnId,
		AttemptID: payload.AttemptId, HookID: rule.HookId, HookVersion: rule.Version,
		EventID: payload.EventId, Event: payload.Event, ActionIndex: index,
		ExecutionLocation: location, NativeInvocationID: nativeInvocationID,
		PayloadHash:  hashBytes(append(append(ruleBytes, 0), eventBytes...)),
		Payload:      eventBytes,
		RuleSnapshot: ruleBytes,
		Status:       "started", StartedAt: now, Sequence: 1,
	}
	result := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(row)
	if result.Error != nil {
		return nil, false, result.Error
	}
	if result.RowsAffected == 1 {
		return row, true, nil
	}
	var original persistence.AgentHookRun
	if err := tx.First(&original, "id = ?", row.ID).Error; err != nil {
		return nil, false, err
	}
	if original.PayloadHash != row.PayloadHash || original.ExecutionLocation != location ||
		original.NativeInvocationID != nativeInvocationID {
		return nil, false, hookConflict("replayed Hook changed its original payload or execution location")
	}
	return &original, false, nil
}

func agentHookActionID(rule *model.AgentHookRule, payload *model.AgentHookPayload, index uint32) string {
	identity := strings.Join([]string{payload.Ptid, payload.AgentId, payload.ConversationId,
		payload.SessionId, payload.EventId, payload.Event,
		rule.HookId, fmt.Sprint(rule.Version), fmt.Sprint(index)}, "\x00")
	return "hook_run_" + hashString(identity)[:48]
}

func settleAgentHookActionTx(tx *gorm.DB, original *persistence.AgentHookRun,
	status, errorCode string, outcome *model.AgentHookOutcome,
) (*persistence.AgentHookRun, error) {
	if original == nil {
		return nil, hookRequestError("Hook settlement requires the original claim")
	}
	switch status {
	case "completed", "denied", "failed", "timed_out", "cancelled", "not_executed", "unknown":
	default:
		return nil, hookRequestError("Hook settlement requires a terminal status")
	}
	if len(errorCode) > 100 {
		return nil, hookRequestError("Hook error code exceeds its limit")
	}
	if outcome == nil {
		outcome = &model.AgentHookOutcome{}
	}
	if len(outcome.Reason)+len(outcome.AdditionalContext) > maxAgentHookOutputBytes ||
		(outcome.Decision != "" && outcome.Decision != "allow" && outcome.Decision != "deny") ||
		(outcome.Decision == "deny" && !agentHookCanBlock(original.Event)) ||
		(status == "denied" && outcome.Decision != "deny") ||
		(status == "completed" && outcome.Decision != "allow") {
		return nil, hookRequestError("Hook settlement has an invalid or unbounded decision")
	}
	body, err := proto.MarshalOptions{Deterministic: true}.Marshal(outcome)
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	update := tx.Model(&persistence.AgentHookRun{}).Where(
		"id = ? AND payload_hash = ? AND execution_location = ? AND native_invocation_id = ? AND status = ? AND sequence = ?",
		original.ID, original.PayloadHash, original.ExecutionLocation, original.NativeInvocationID, "started", original.Sequence,
	).Updates(map[string]any{"status": status, "outcome": body, "error_code": errorCode,
		"ended_at": now, "sequence": original.Sequence + 1})
	if update.Error != nil {
		return nil, update.Error
	}
	var stored persistence.AgentHookRun
	if err := tx.First(&stored, "id = ?", original.ID).Error; err != nil {
		return nil, err
	}
	if update.RowsAffected != 1 && (stored.Status != status || stored.ErrorCode != errorCode ||
		!bytes.Equal(stored.Outcome, body) || stored.PayloadHash != original.PayloadHash ||
		stored.ExecutionLocation != original.ExecutionLocation || stored.NativeInvocationID != original.NativeInvocationID) {
		return nil, hookConflict("Hook outcome is already committed or its claim changed")
	}
	return &stored, nil
}

func decodeAgentHookOutcome(raw []byte, event string) (*model.AgentHookOutcome, error) {
	if len(raw) == 0 || len(raw) > maxAgentHookOutputBytes {
		return nil, hookRequestError("Hook must return a bounded JSON decision")
	}
	outcome := &model.AgentHookOutcome{}
	if err := protojson.Unmarshal(raw, outcome); err != nil ||
		(outcome.Decision != "allow" && outcome.Decision != "deny") ||
		(outcome.Decision == "deny" && !agentHookCanBlock(event)) {
		return nil, hookRequestError("Hook returned an invalid decision for " + event)
	}
	return outcome, nil
}

// Failure policy controls the blocked event, not the action's observed status.
// Cancellation and unknown side effects never become a successful completion.
func agentHookFailureOutcome(def *model.AgentHookDefinition, executionErr error, dispatched bool) (string, string, *model.AgentHookOutcome) {
	status, code := "failed", "hook_action_failed"
	switch {
	case errors.Is(executionErr, context.DeadlineExceeded):
		status, code = "timed_out", "hook_action_timed_out"
	case errors.Is(executionErr, context.Canceled):
		status, code = "cancelled", "hook_action_cancelled"
	case !dispatched:
		status, code = "not_executed", "hook_action_not_executed"
	}
	outcome := &model.AgentHookOutcome{Decision: "allow", Reason: code}
	if agentHookCanBlock(def.Event) && def.FailurePolicy == "deny" {
		outcome.Decision = "deny"
	}
	return status, code, outcome
}
