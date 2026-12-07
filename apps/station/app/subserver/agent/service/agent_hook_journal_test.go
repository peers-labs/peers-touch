package service

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
)

func TestAgentHookActionClaimNeverReexecutesAndRejectsChangedReplay(t *testing.T) {
	db, agent := agentHookFixture(t)
	rule := putAgentHookFixture(t, db, agent.OwnerActorPTID, false, agentHookTestDefinition("gate", "PreToolUse"))
	payload := &model.AgentHookPayload{
		ProtocolVersion: agentHookProtocol, Event: "PreToolUse", EventId: "original-event",
		Ptid: agent.OwnerActorPTID, AgentId: agent.ID, ConversationId: "conversation", SessionId: "session",
		TurnId: "turn", AttemptId: "attempt", ToolCallId: "call", ToolName: "shell_execute",
		ArgumentsJson: []byte(`{"command":"true"}`),
	}
	first, acquired, err := claimAgentHookActionTx(db, rule, payload, 0, "original-worker", "")
	if err != nil || !acquired || first.Status != "started" {
		t.Fatal(first, acquired, err)
	}
	replay, acquired, err := claimAgentHookActionTx(db, rule, payload, 0, "original-worker", "")
	if err != nil || acquired || replay.ID != first.ID || replay.Status != "started" {
		t.Fatal("a concurrent delivery reclaimed the action", replay, acquired, err)
	}
	for _, change := range []string{"input", "attempt", "rule", "location", "native-invocation"} {
		t.Run(change, func(t *testing.T) {
			event := proto.Clone(payload).(*model.AgentHookPayload)
			def := proto.Clone(rule).(*model.AgentHookRule)
			location, invocation := "original-worker", ""
			switch change {
			case "input":
				event.ArgumentsJson = []byte(`{"command":"changed"}`)
			case "attempt":
				event.AttemptId = "replacement-attempt"
			case "rule":
				def.Definition.Actions[0].ToolName = "changed-method"
			case "location":
				location = "another-worker"
			case "native-invocation":
				invocation = "another-request"
			}
			if _, _, err := claimAgentHookActionTx(db, def, event, 0, location, invocation); err == nil {
				t.Fatal("changed delivery reused original action identity")
			}
		})
	}
	outcome := &model.AgentHookOutcome{Decision: "deny", Reason: "original denial"}
	terminal, err := settleAgentHookActionTx(db, first, "denied", "", outcome)
	if err != nil || terminal.Sequence != 2 || terminal.EndedAt == nil {
		t.Fatal(terminal, err)
	}
	if _, err := settleAgentHookActionTx(db, first, "denied", "", outcome); err != nil {
		t.Fatal("exact terminal replay was rejected", err)
	}
	if _, err := settleAgentHookActionTx(db, first, "completed", "",
		&model.AgentHookOutcome{Decision: "allow"}); err == nil {
		t.Fatal("committed denial was replaced by a completion")
	}
	replay, acquired, err = claimAgentHookActionTx(db, rule, payload, 0, "original-worker", "")
	if err != nil || acquired || replay.Status != "denied" || replay.Sequence != 2 {
		t.Fatal("terminal delivery dispatched again", replay, acquired, err)
	}
}

func TestAgentHookActionStatusesRetainObservedFailurePolicy(t *testing.T) {
	for _, event := range []string{"Stop", "PostToolUse", "SessionEnd"} {
		for _, status := range []string{"failed", "timed_out", "cancelled", "not_executed", "unknown"} {
			t.Run(event+"/"+status, func(t *testing.T) {
				db, agent := agentHookFixture(t)
				def := agentHookTestDefinition("action", event)
				if agentHookCanBlock(event) {
					def.FailurePolicy = "deny"
				}
				rule := putAgentHookFixture(t, db, agent.OwnerActorPTID, false, def)
				payload := &model.AgentHookPayload{ProtocolVersion: agentHookProtocol, Event: event,
					EventId: "event", Ptid: agent.OwnerActorPTID, AgentId: agent.ID,
					ConversationId: "conversation", SessionId: "session"}
				if event != "SessionEnd" {
					payload.TurnId, payload.AttemptId = "turn", "attempt"
				}
				claim, _, err := claimAgentHookActionTx(db, rule, payload, 0, "worker", "")
				if err != nil {
					t.Fatal(err)
				}
				failure, dispatched := errors.New("failed"), true
				switch status {
				case "timed_out":
					failure = context.DeadlineExceeded
				case "cancelled":
					failure = context.Canceled
				case "not_executed":
					dispatched = false
				}
				observed, code, outcome := agentHookFailureOutcome(def, failure, dispatched)
				if status == "unknown" {
					observed, code = "unknown", "hook_effect_unknown"
				}
				if observed != status || (outcome.Decision == "deny") != agentHookCanBlock(event) {
					t.Fatal(observed, outcome)
				}
				terminal, err := settleAgentHookActionTx(db, claim, observed, code, outcome)
				if err != nil || terminal.Status != status {
					t.Fatal("failure policy erased the observed action status", terminal, err)
				}
				if event == "SessionEnd" && (terminal.TurnID != "" || terminal.AttemptID != "") {
					t.Fatal("a session event acquired an invented Turn")
				}
				if _, acquired, err := claimAgentHookActionTx(db, rule, payload, 0, "worker", ""); err != nil || acquired {
					t.Fatal("a failed or unknown action was automatically retried", acquired, err)
				}
			})
		}
	}
}

func TestAgentHookOutcomeRejectsUnboundedAndInvalidDecision(t *testing.T) {
	for _, raw := range []string{
		"", `{"decision":"unknown"}`, `{"decision":"allow","tool_calls":[]}`,
		`{"decision":"allow","reason":"` + strings.Repeat("x", maxAgentHookOutputBytes) + `"}`,
	} {
		if _, err := decodeAgentHookOutcome([]byte(raw), "Stop"); err == nil {
			t.Fatal("invalid action judgement was accepted")
		}
	}
	if _, err := decodeAgentHookOutcome([]byte(`{"decision":"deny"}`), "PostToolUse"); err == nil {
		t.Fatal("observation action retroactively denied an executed tool")
	}
	if value, err := decodeAgentHookOutcome([]byte(`{"decision":"deny","reason":"blocked"}`), "Stop"); err != nil ||
		value.Reason != "blocked" {
		t.Fatal(value, err)
	}
}
