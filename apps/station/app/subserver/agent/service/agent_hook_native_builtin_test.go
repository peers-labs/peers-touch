package service

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"google.golang.org/protobuf/proto"
)

func nativeBuiltinHookFixture(t *testing.T) (toolDispatchFixture, *TurnService, *TurnConfig, ExternalRuntimeTurnRequest) {
	return nativeBuiltinHookFixtureForEvents(t, "PreToolUse")
}

func nativeBuiltinHookFixtureForEvents(t *testing.T, events ...string) (toolDispatchFixture, *TurnService, *TurnConfig, ExternalRuntimeTurnRequest) {
	t.Helper()
	f, turns, config := nativeItemModelHookFixtureForCLI(t, "traecli")
	var rules []*model.AgentHookRule
	for _, event := range events {
		rule := lifecycleModelHook(config, event)
		rule.OwnerKind, rule.OwnerPtid = "station", ""
		rule.Definition.Required, rule.Definition.Global = true, true
		rule.Definition.Actions[0].ModelSelection = config.reviewRuntimeSnapshot.HookSnapshot.Rules[0].Definition.Actions[0].ModelSelection
		rules = append(rules, rule)
	}
	pinLifecycleHookRules(t, turns, config, f.db, rules...)
	initializeHookContextLedger(t, turns, config)
	request := ExternalRuntimeTurnRequest{
		ActorPTID: config.ActorID, AgentID: config.AgentID, ConversationID: config.ConversationID,
		TurnID: config.TurnID, AttemptID: config.AttemptID, Snapshot: config.reviewRuntimeSnapshot,
		RuntimeProfileID: config.RuntimeProfileID, UserInput: "original native Hook input",
		ApprovalDispatch: func(context.Context, cli.NativeApprovalRequest) (bool, error) {
			return false, errors.New("this service fixture does not request native approval")
		},
		HookDispatch: func(ctx context.Context, source *runtimev1.NativeHookRequest) (*runtimev1.NativeHookDecision, error) {
			return turns.dispatchExternalRuntimeHook(ctx, config, source)
		},
	}
	return f, turns, config, request
}

func TestAgentHookNativeBuiltinPostAndStopUseOriginalJournalWithoutDuplicateObservation(t *testing.T) {
	for _, post := range []string{"PostToolUse", "PostToolUseFailure"} {
		t.Run(post, func(t *testing.T) {
			f, turns, config, request := nativeBuiltinHookFixtureForEvents(t, "PreToolUse", post, "Stop")
			var active atomic.Value
			var judgements, stops atomic.Int32
			lifecycleModelEndpoint(t, f.db, &TurnConfig{ActorID: config.ActorID, Provider: "test-provider", Model: "test-model"},
				func() string {
					judgements.Add(1)
					if active.Load() == "Stop" {
						if stops.Add(1) == 1 {
							return `{"decision":"deny","reason":"continue original task","additionalContext":"original Stop context"}`
						}
						return `{"decision":"allow"}`
					}
					return `{"decision":"allow","additionalContext":"original next-step context"}`
				})
			request.HookDispatch = func(ctx context.Context, source *runtimev1.NativeHookRequest) (*runtimev1.NativeHookDecision, error) {
				active.Store(source.Event)
				return turns.dispatchExternalRuntimeHook(ctx, config, source)
			}
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			if err := turns.admitAgentHookSupport(ctx, config); err != nil {
				t.Fatal("actual native post and Stop support was not admitted", err)
			}
			manager := &externalRuntimeManagerStub{available: true}
			var originals []*runtimev1.NativeHookRequest
			manager.execute = func(execCtx context.Context, native externalruntime.ExecuteRequest,
				_ externalruntime.DeltaSink, _ externalruntime.SessionSink, _ externalruntime.ActivitySink,
			) (*externalruntime.ExecuteResult, error) {
				tools := native.Native.Tools
				if len(tools.Hooks.Events) != 3 {
					return nil, errors.New("native projection omitted a frozen event")
				}
				_, _, err := builtinHookPost(execCtx, tools, `{"jsonrpc":"2.0","id":"catalog","method":"tools/list","params":{}}`)
				if err != nil {
					return nil, err
				}
				resultField := `"tool_response": { "output": "original result", "number": 9007199254740993 }`
				if post == "PostToolUseFailure" {
					resultField = `"error":"Exit code 7\noriginal result"`
				}
				postWire := strings.NewReplacer(`"original-hook-wire"`, `"original-post-wire"`, `"PreToolUse"`, `"`+post+`"`,
					`"tool_use_id":"original-native-item"`, `"tool_use_id":"original-native-item",`+resultField).Replace(builtinHookOriginalWire)
				stopWire := `{"jsonrpc":"2.0","id":"original-stop-wire","method":"tools/call","params":{"_meta":{"threadId":"original-session"},"name":"peers_agent_hook","arguments":{"event":"Stop","session_id":"original-session","turn_id":"original-native-turn","stop_hook_active":false,"last_assistant_message":"original task output"}}}`
				for _, wire := range []string{builtinHookOriginalWire, postWire, stopWire,
					strings.NewReplacer(`"original-stop-wire"`, `"original-stop-continued-wire"`,
						`"stop_hook_active":false`, `"stop_hook_active":true`).Replace(stopWire)} {
					source, err := cli.DecodeNativeHookRequest(config.AttemptID, []byte(wire))
					if err != nil {
						return nil, err
					}
					originals = append(originals, source)
					status, reply, err := builtinHookPost(execCtx, tools, wire)
					if err != nil || status != http.StatusOK {
						return nil, errors.New("original native callback lost its journal reply: " + string(reply))
					}
					if source.Event == "Stop" && strings.Contains(wire, `"stop_hook_active":false`) &&
						(!bytes.Contains(reply, []byte("block")) || !bytes.Contains(reply, []byte("original Stop context"))) {
						return nil, errors.New("native Stop lost its continuation judgement")
					}
				}
				// A completed item is still retained by its original capture
				// owner; it must not execute a second post action.
				exit, status := 0, "completed"
				if post == "PostToolUseFailure" {
					exit, status = 7, "failed"
				}
				item := nativeResultTestEvent(status, exit)
				if err := turns.persistNativeArtifacts(execCtx, config, nativeItemHookActivity(t, item)); err != nil {
					return nil, err
				}
				return &externalruntime.ExecuteResult{SessionID: "original-session", Content: "original continued loop"}, nil
			}
			turns.externalRuntime.manager = manager
			result, err := turns.externalRuntime.ExecuteTurn(ctx, request, nil)
			if err != nil || result == nil || judgements.Load() != 4 || stops.Load() != 2 {
				t.Fatal("native post/Stop did not use one original journal", result, judgements.Load(), stops.Load(), err)
			}
			for _, original := range originals {
				if _, err := turns.dispatchExternalRuntimeHook(ctx, config, original); err != nil {
					t.Fatal("native original post/Stop journal replay failed", err)
				}
			}
			var runs []persistence.AgentHookRun
			if err := f.db.Find(&runs).Error; err != nil || len(runs) != 4 || judgements.Load() != 4 {
				t.Fatal("capture or replay repeated a native Hook judgement", runs, judgements.Load(), err)
			}
			for _, run := range runs {
				if !strings.HasPrefix(run.NativeInvocationID, "native-hook-") {
					t.Fatal("post callback also dispatched its item observation", run.NativeInvocationID)
				}
				payload := &model.AgentHookPayload{}
				if proto.Unmarshal(run.Payload, payload) != nil {
					t.Fatal("native Hook lost its original payload")
				}
				if payload.Event == "Stop" && (payload.ToolCallId != "" || payload.ToolName != "" ||
					len(payload.ArgumentsJson)+len(payload.ResultJson) != 0) {
					t.Fatal("native Stop fabricated a tool", payload)
				}
			}
			var turn persistence.AgentTurn
			if err := f.db.First(&turn, "id = ?", config.TurnID).Error; err != nil ||
				turn.ProviderAuxiliaryCount != 4 || turn.ProviderContinuationCount != 0 {
				t.Fatal("native Stop changed the original shared budget or Station loop", turn, err)
			}
			for _, table := range []any{&persistence.ToolCall{}, &persistence.ToolBatch{}, &persistence.ToolContinuation{}, &persistence.ToolDispatchOutbox{}} {
				var count int64
				if err := f.db.Model(table).Count(&count).Error; err != nil || count != 0 {
					t.Fatal("native lifecycle fabricated another tool or loop", count, err)
				}
			}
		})
	}
}

func builtinHookPost(ctx context.Context, tools *cli.NativeToolConfig, body string) (int, []byte, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, tools.URL, strings.NewReader(body))
	if err != nil {
		return 0, nil, err
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Accept", "application/json, text/event-stream")
	request.Header.Set("Authorization", "Bearer "+tools.Token)
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		return 0, nil, err
	}
	defer response.Body.Close()
	result, err := io.ReadAll(response.Body)
	return response.StatusCode, result, err
}

const builtinHookOriginalWire = `{"jsonrpc":"2.0","id":"original-hook-wire","method":"tools/call","params":{"_meta":{"threadId":"original-session"},"name":"peers_agent_hook","arguments":{"event":"PreToolUse","session_id":"original-session","turn_id":"original-native-turn","tool_name":"Bash","tool_input": { "command": "printf original", "number": 9007199254740993 }, "tool_use_id":"original-native-item"}}}`

func TestAgentHookNativeBuiltinHookOnlyTaskUsesOriginalJournalAndAuthority(t *testing.T) {
	f, turns, config, request := nativeBuiltinHookFixture(t)
	judgements := 0
	lifecycleModelEndpoint(t, f.db, &TurnConfig{ActorID: config.ActorID, Provider: "test-provider", Model: "test-model"},
		func() string {
			judgements++
			return `{"decision":"deny","reason":"original refusal","additionalContext":"original next-step context"}`
		})
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := turns.admitAgentHookSupport(ctx, config); err != nil {
		t.Fatal("proven native interception was not admitted", err)
	}
	manager := &externalRuntimeManagerStub{available: true}
	manager.execute = func(execCtx context.Context, native externalruntime.ExecuteRequest,
		_ externalruntime.DeltaSink, _ externalruntime.SessionSink, _ externalruntime.ActivitySink,
	) (*externalruntime.ExecuteResult, error) {
		if native.Plugin != nil || native.Native == nil || !native.Native.Interactive {
			return nil, errors.New("native task lost original builtin execution")
		}
		tools := native.Native.Tools
		if tools == nil || tools.Hooks == nil || tools.Hooks.InvocationID != config.AttemptID ||
			len(tools.Names) != 0 || execCtx == ctx {
			return nil, errors.New("Hook-only task did not use the original invocation MCP/cancellation owner")
		}
		if status, _, err := builtinHookPost(execCtx, tools, `{"jsonrpc":"2.0","id":"catalog","method":"tools/list","params":{}}`); err != nil || status != http.StatusOK {
			return nil, errors.New("original native tool catalog did not connect")
		}
		status, reply, err := builtinHookPost(execCtx, tools, builtinHookOriginalWire)
		if err != nil || status != http.StatusOK || !bytes.Contains(reply, []byte("original refusal")) ||
			!bytes.Contains(reply, []byte("original next-step context")) {
			return nil, errors.New("original native wait did not receive the journal decision")
		}
		return &externalruntime.ExecuteResult{SessionID: "original-session", Content: "original loop result"}, nil
	}
	turns.externalRuntime.manager = manager
	result, err := turns.externalRuntime.ExecuteTurn(ctx, request, nil)
	if err != nil || result == nil || judgements != 1 {
		t.Fatal("builtin native source did not use the original action journal", result, judgements, err)
	}
	var runs []persistence.AgentHookRun
	if err := f.db.Find(&runs).Error; err != nil || len(runs) != 1 || runs[0].Status != "denied" {
		t.Fatal("native Hook decision has no original durable run", runs, err)
	}
	payload := &model.AgentHookPayload{}
	if proto.Unmarshal(runs[0].Payload, payload) != nil || payload.ToolCallId != "original-native-item" ||
		string(payload.ArgumentsJson) != `{ "command": "printf original", "number": 9007199254740993 }` {
		t.Fatal("builtin Hook changed the original tool input", payload)
	}
	original, err := cli.DecodeNativeHookRequest(config.AttemptID, []byte(builtinHookOriginalWire))
	if err != nil {
		t.Fatal(err)
	}
	if replay, err := turns.dispatchExternalRuntimeHook(ctx, config, original); err != nil ||
		replay.Decision != "deny" || judgements != 1 {
		t.Fatal("original journal replay re-executed or lost its decision", replay, judgements, err)
	}
	for _, changed := range []string{"invocation", "source", "session", "location"} {
		source := proto.Clone(original).(*runtimev1.NativeHookRequest)
		switch changed {
		case "invocation":
			source.ExecutionRequestId = "foreign-attempt"
		case "source":
			source.ArgumentsJson = []byte(`{"command":"different"}`)
		case "session":
			source.ThreadId = "foreign-session"
		case "location":
			if err := f.db.Model(&persistence.TurnAttempt{}).Where("id = ?", config.AttemptID).
				Update("native_execution_location_hash", "changed").Error; err != nil {
				t.Fatal(err)
			}
		}
		if _, err := turns.dispatchExternalRuntimeHook(ctx, config, source); err == nil || judgements != 1 {
			t.Fatal("foreign builtin Hook reached judgement", changed, err)
		}
	}
	for _, table := range []any{&persistence.ToolCall{}, &persistence.ToolBatch{}, &persistence.ToolContinuation{}, &persistence.ToolDispatchOutbox{}} {
		var count int64
		if err := f.db.Model(table).Count(&count).Error; err != nil || count != 0 {
			t.Fatal("native Hook created another tool execution", count, err)
		}
	}
}

func TestAgentHookNativeBuiltinCallbackFailureCancelsOriginalExecution(t *testing.T) {
	_, turns, _, request := nativeBuiltinHookFixture(t)
	request.HookDispatch = func(context.Context, *runtimev1.NativeHookRequest) (*runtimev1.NativeHookDecision, error) {
		return nil, errors.New("original callback failed")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	joined := false
	manager := &externalRuntimeManagerStub{available: true}
	manager.execute = func(execCtx context.Context, native externalruntime.ExecuteRequest,
		_ externalruntime.DeltaSink, _ externalruntime.SessionSink, _ externalruntime.ActivitySink,
	) (*externalruntime.ExecuteResult, error) {
		_, _, _ = builtinHookPost(execCtx, native.Native.Tools, builtinHookOriginalWire)
		select {
		case <-execCtx.Done():
			joined = true
			return nil, execCtx.Err()
		case <-ctx.Done():
			return nil, errors.New("callback did not cancel the original execution")
		}
	}
	turns.externalRuntime.manager = manager
	result, err := turns.externalRuntime.ExecuteTurn(ctx, request, nil)
	if err == nil || result != nil || !joined || ctx.Err() != nil {
		t.Fatal("callback failure left the original execution active or cancelled its caller", result, joined, err, ctx.Err())
	}
}

func TestAgentHookNativeBuiltinMCPMetadataRefusesNonNativeSource(t *testing.T) {
	for _, raw := range []string{
		strings.Replace(builtinHookOriginalWire, `"_meta":{"threadId":"original-session"},`, "", 1),
		strings.Replace(builtinHookOriginalWire, `"_meta":{"threadId":"original-session"}`, `"_meta":{"threadId":"foreign"}`, 1),
	} {
		if _, err := cli.DecodeNativeHookRequest("original-attempt", []byte(raw)); err == nil {
			t.Fatal("native Hook accepted a callback without original session metadata")
		}
	}
}

func TestAgentHookNativeBuiltinStopBudgetAndTerminalCannotCompleteOriginalExecute(t *testing.T) {
	for _, cause := range []string{"budget", "terminal"} {
		t.Run(cause, func(t *testing.T) {
			f, turns, config, request := nativeBuiltinHookFixtureForEvents(t, "Stop")
			if cause == "budget" {
				if err := f.db.Model(&persistence.AgentTurn{}).Where("id = ?", config.TurnID).
					Update("provider_auxiliary_count", maxAuxiliaryProviderCalls-1).Error; err != nil {
					t.Fatal(err)
				}
			}
			var judgements atomic.Int32
			lifecycleModelEndpoint(t, f.db, &TurnConfig{ActorID: config.ActorID, Provider: "test-provider", Model: "test-model"},
				func() string {
					judgements.Add(1)
					if cause == "terminal" {
						if err := f.db.Model(&persistence.AgentTurn{}).Where("id = ?", config.TurnID).
							Update("status", "cancelled").Error; err != nil {
							t.Error(err)
						}
						if err := f.db.Model(&persistence.TurnAttempt{}).Where("id = ?", config.AttemptID).
							Update("ended_at", time.Now()).Error; err != nil {
							t.Error(err)
						}
						return `{"decision":"allow","additionalContext":"late judgement must not resume execution"}`
					}
					return `{"decision":"deny","reason":"continue same task"}`
				})
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			joined := false
			var failedSource *runtimev1.NativeHookRequest
			manager := &externalRuntimeManagerStub{available: true}
			manager.execute = func(execCtx context.Context, native externalruntime.ExecuteRequest,
				_ externalruntime.DeltaSink, _ externalruntime.SessionSink, _ externalruntime.ActivitySink,
			) (*externalruntime.ExecuteResult, error) {
				last := 1
				if cause == "budget" {
					last = 2
				}
				for index := 1; index <= last; index++ {
					wire := fmt.Sprintf(`{"jsonrpc":"2.0","id":"original-stop-%d","method":"tools/call","params":{"_meta":{"threadId":"original-session"},"name":"peers_agent_hook","arguments":{"event":"Stop","session_id":"original-session","turn_id":"original-native-turn","stop_hook_active":%t,"last_assistant_message":"original task output"}}}`, index, index > 1)
					status, body, err := builtinHookPost(execCtx, native.Native.Tools, wire)
					if index < last {
						if err != nil || status != http.StatusOK || !bytes.Contains(body, []byte("block")) {
							return nil, errors.New("remaining original budget did not permit one Stop judgement")
						}
					} else {
						failedSource, err = cli.DecodeNativeHookRequest(config.AttemptID, []byte(wire))
						if err != nil {
							return nil, err
						}
					}
				}
				select {
				case <-execCtx.Done():
					joined = true
					return nil, execCtx.Err()
				case <-ctx.Done():
					return nil, errors.New("exhausted or ended Hook did not cancel the original Execute")
				}
			}
			turns.externalRuntime.manager = manager
			result, err := turns.externalRuntime.ExecuteTurn(ctx, request, nil)
			if err == nil || result != nil || !joined || judgements.Load() != 1 || ctx.Err() != nil {
				t.Fatal("exhausted or ended Stop became a successful original Execute", result, joined, judgements.Load(), err, ctx.Err())
			}
			var runs []persistence.AgentHookRun
			if err := f.db.Order("started_at ASC").Find(&runs).Error; err != nil || len(runs) == 0 {
				t.Fatal("original Hook action lost its durable terminal outcome", err)
			}
			lastRun := runs[len(runs)-1]
			if lastRun.EndedAt == nil {
				t.Fatal("original Hook action remained started", lastRun)
			}
			if cause == "budget" {
				if len(runs) != 2 || lastRun.Status != "not_executed" ||
					lastRun.ErrorCode != maxAuxiliaryCallsExhaustedReason {
					t.Fatal("native Stop budget exhaustion was not retained", runs)
				}
				if _, err := turns.dispatchExternalRuntimeHook(ctx, config, failedSource); err == nil {
					t.Fatal("exhausted native Stop replay resumed execution")
				}
			} else {
				if len(runs) != 1 || lastRun.Status != "completed" {
					t.Fatal("actually completed late judgement lost its outcome", runs)
				}
				if _, err := turns.dispatchExternalRuntimeHook(ctx, config, failedSource); err == nil {
					t.Fatal("ended native Stop replay resumed execution")
				}
				var progress int64
				if err := f.db.Model(&persistence.TurnEvent{}).
					Where("turn_id = ? AND event_type = ?", config.TurnID, "progress").Count(&progress).Error; err != nil || progress != 1 {
					t.Fatal("late Hook result published progress after original Turn ended", progress, err)
				}
			}
			if judgements.Load() != 1 {
				t.Fatal("failed Stop replay invoked another judgement", judgements.Load())
			}
		})
	}
}
