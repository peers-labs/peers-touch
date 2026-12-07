package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/sandbox"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

func TestAgentHookInputRemainsInOriginalToolCallAndRefusesReplacement(t *testing.T) {
	f := newToolDispatchFixture(t)
	p := hookCapabilityProposal(t, f, model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO)
	if _, err := f.service.ProposeAuthorizedBatch(context.Background(), p); err != nil {
		t.Fatal(err)
	}
	claim, err := f.service.ClaimReadyStationTool(context.Background())
	if err != nil || claim == nil {
		t.Fatal(claim, err)
	}
	var batch persistence.ToolBatch
	if err := f.db.First(&batch, "id = ?", p.ToolBatchID).Error; err != nil {
		t.Fatal(err)
	}
	input, err := f.service.validateOriginalHookToolExecution(context.Background(), f.db, &batch, claim)
	if err != nil || !proto.Equal(input, p.Calls[0].hookInput) || input.HookRunId != p.HookRunID ||
		!bytes.Equal(claim.BoundedArguments, p.Calls[0].Arguments) ||
		claim.PayloadHash != stationToolExecutionPayloadHash(claim, claim.FencingToken) {
		t.Fatal("original worker lost the private event or changed tool arguments", input, err)
	}
	payload := &model.AgentHookPayload{}
	if err := protojson.Unmarshal(input.PayloadJson, payload); err != nil ||
		payload.EventId != "original-event" || payload.TurnId != p.TurnID || payload.AttemptId != p.AttemptID {
		t.Fatal(payload, err)
	}
	changed := proto.Clone(input).(*model.AgentHookToolInput)
	changed.PayloadJson = append([]byte(nil), bytes.Replace(input.PayloadJson, []byte("original-event"), []byte("changed-event"), 1)...)
	replaced := p
	replaced.Calls = append([]AuthorizedToolProposal(nil), p.Calls...)
	replaced.Calls[0].hookInput = changed
	if _, err := f.service.ProposeAuthorizedBatch(context.Background(), replaced); err == nil {
		t.Fatal("replay substituted private event data")
	}
	claim.HookInput = marshalAgentHookToolInput(changed)
	if _, err := f.service.validateOriginalHookToolExecution(context.Background(), f.db, &batch, claim); err == nil {
		t.Fatal("changed persisted input reached original execution")
	}
	if claim.PayloadHash == stationToolExecutionPayloadHash(claim, claim.FencingToken) {
		t.Fatal("Station execution hash omitted Hook input")
	}
}

func TestAgentHookHTTPInputUsesOriginalTransportAndActionIdempotency(t *testing.T) {
	payload := &model.AgentHookPayload{ProtocolVersion: agentHookProtocol, Event: "PreToolUse",
		EventId: "original-http-event", Ptid: "ptid:owner", AgentId: "agent", ConversationId: "conversation",
		SessionId: "session", TurnId: "turn", AttemptId: "attempt",
		ArgumentsJson: []byte("{ \"nativeValue\": 9007199254740993 }")}
	raw, err := protojson.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	input := &model.AgentHookToolInput{HookRunId: "hook_run_original", ActionKind: "http", PayloadJson: raw}
	calls := &atomic.Int32{}
	endpoint := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
		var body struct {
			Method string `json:"method"`
			Params struct {
				Name      string          `json:"name"`
				Arguments json.RawMessage `json:"arguments"`
				Meta      struct {
					Hook struct {
						RunID   string          `json:"hookRunId"`
						Payload json.RawMessage `json:"payload"`
					} `json:"peersTouchHook"`
				} `json:"_meta"`
			} `json:"params"`
		}
		if err := json.NewDecoder(request.Body).Decode(&body); err != nil {
			t.Error(err)
			return
		}
		if body.Method != "tools/call" {
			if request.Header.Get("Idempotency-Key") != "" {
				t.Error("initialization borrowed the action's side-effect idempotency key")
			}
		} else {
			calls.Add(1)
			observed := &model.AgentHookPayload{}
			if request.Header.Get("Idempotency-Key") != input.HookRunId ||
				body.Params.Meta.Hook.RunID != input.HookRunId ||
				protojson.Unmarshal(body.Params.Meta.Hook.Payload, observed) != nil || !proto.Equal(payload, observed) ||
				!bytes.Equal(body.Params.Arguments, []byte(`{"target":"original"}`)) {
				t.Error("HTTP transport changed original event, parameters or action identity", body)
			}
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"{\"decision\":\"allow\"}"}],"isError":false}}`))
	}))
	defer endpoint.Close()
	result, err := executeMcpRuntimeTool(context.Background(),
		mcpRuntimeConfig{Transport: model.McpTransport_MCP_TRANSPORT_HTTP, URL: endpoint.URL},
		"observe", json.RawMessage(`{"target":"original"}`), input)
	if err != nil || calls.Load() != 1 {
		t.Fatal("original HTTP transport did not execute exactly once", result, calls.Load(), err)
	}
	decision, err := agentHookHTTPDecisionBytes([]byte(result))
	if err != nil || string(decision) != `{"decision":"allow"}` {
		t.Fatal("HTTP receipt lost its original textual judgement", string(decision), err)
	}
}

func TestAgentHookHTTPCallerCancellationJoinsOriginalRequest(t *testing.T) {
	dispatch := newToolDispatchFixture(t).service
	callerCtx, cancelCaller := context.WithCancel(context.Background())
	join, err := dispatch.registerHookToolCaller(callerCtx, "hook_run_original")
	if err != nil {
		t.Fatal(err)
	}
	started, ended := make(chan struct{}), make(chan struct{})
	endpoint := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
		var body struct {
			Method string `json:"method"`
		}
		_ = json.NewDecoder(request.Body).Decode(&body)
		if body.Method != "tools/call" {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":1,"result":{}}`))
			return
		}
		close(started)
		<-request.Context().Done()
		close(ended)
	}))
	defer endpoint.Close()
	executionCtx, release, err := dispatch.acquireHookToolExecution(context.Background(), "hook_run_original")
	if err != nil {
		t.Fatal(err)
	}
	finished := make(chan error, 1)
	go func() {
		defer release()
		raw, _ := protojson.Marshal(&model.AgentHookPayload{ProtocolVersion: agentHookProtocol, Event: "PreToolUse", EventId: "original"})
		_, err := executeMcpRuntimeTool(executionCtx,
			mcpRuntimeConfig{Transport: model.McpTransport_MCP_TRANSPORT_HTTP, URL: endpoint.URL},
			"observe", json.RawMessage(`{}`),
			&model.AgentHookToolInput{HookRunId: "hook_run_original", ActionKind: "http", PayloadJson: raw})
		finished <- err
	}()
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("actual HTTP request did not start")
	}
	cancelCaller()
	if err := join(); err != nil {
		t.Fatal("original capability caller did not join", err)
	}
	if err := <-finished; !errors.Is(err, context.Canceled) {
		t.Fatal("original request lost cancellation identity", err)
	}
	select {
	case <-ended:
	case <-time.After(time.Second):
		t.Fatal("original request remained alive after caller join")
	}
	if _, _, err := dispatch.acquireHookToolExecution(context.Background(), "hook_run_original"); err == nil {
		t.Fatal("late worker used a closed Hook caller")
	}
}

func TestAgentHookHTTPReceiptOnlyReturnsOneOriginalTextDecision(t *testing.T) {
	for _, raw := range []string{
		`{"content":[]}`, `{"content":[{"type":"resource","text":"{\"decision\":\"allow\"}"}]}`,
		`{"content":[{"type":"text","text":"a"},{"type":"text","text":"b"}]}`,
		`{"isError":true,"content":[{"type":"text","text":"{\"decision\":\"allow\"}"}]}`,
		`{"ok":false,"output":{"contents":{"items":[{"text":"{\"decision\":\"allow\"}"}]}}}`,
		`{"ok":true,"output":{"contents":{"items":[{"resource":{}}]}}}`,
	} {
		if _, err := agentHookHTTPDecisionBytes([]byte(raw)); err == nil {
			t.Fatal("invalid HTTP receipt supplied a judgement", raw)
		}
	}
	raw, err := agentHookHTTPDecisionBytes([]byte(`{"ok":true,"output":{"isError":false,"contents":{"items":[{"text":"{\"decision\":\"allow\"}"}]}}}`))
	if err != nil || string(raw) != `{"decision":"allow"}` {
		t.Fatal("original device receipt lost its judgement", string(raw), err)
	}
}

func TestAgentHookHTTPWorkerOriginalInputOutcomeAndCancellation(t *testing.T) {
	for _, cancelEffect := range []bool{false, true} {
		t.Run(map[bool]string{false: "completed", true: "cancelled-unknown"}[cancelEffect], func(t *testing.T) {
			f := newToolDispatchFixture(t)
			restore := setupTestCatalog()
			t.Cleanup(restore)
			p := f.authorizedProposalForOwner(t, "hook-http-worker",
				model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO,
				model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY, true,
				model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION)
			p.Provider, p.Model = "test-provider", "test-model"
			resolver := f.seedPinnedRuntimeAuthority(t, p, 0)
			if err := f.db.AutoMigrate(&persistence.AgentHook{}, &persistence.AgentHookRun{}); err != nil {
				t.Fatal(err)
			}
			def := agentHookTestDefinition("original-http", "PreToolUse")
			def.Actions[0].Kind, def.Actions[0].ToolName = "http", p.Calls[0].ToolName
			def.Actions[0].CapabilityId, def.Actions[0].ArgumentsJson = p.Calls[0].CapabilityID, p.Calls[0].Arguments
			rule := putAgentHookFixture(t, f.db, p.ActorID, false, def)
			var attempt persistence.TurnAttempt
			if err := f.db.First(&attempt, "id = ?", p.AttemptID).Error; err != nil {
				t.Fatal(err)
			}
			snapshot, err := checkedAttemptRuntimeSnapshot(&attempt)
			if err != nil {
				t.Fatal(err)
			}
			snapshot.HookSnapshot = &model.AgentHookSnapshot{AgentId: p.AgentID, AgentVersion: 1, Rules: []*model.AgentHookRule{rule}}
			encoded, _ := persistence.MarshalRuntimeSnapshot(snapshot)
			digest, _ := runtimeSnapshotHash(snapshot)
			if err := f.db.Model(&attempt).Updates(map[string]any{"runtime_snapshot": encoded, "runtime_snapshot_hash": digest}).Error; err != nil {
				t.Fatal(err)
			}
			payload := &model.AgentHookPayload{ProtocolVersion: agentHookProtocol, Event: def.Event,
				EventId: "original-http-worker", Ptid: p.ActorID, AgentId: p.AgentID,
				ConversationId: p.ConversationID, SessionId: p.ConversationID,
				TurnId: p.TurnID, AttemptId: p.AttemptID, ExecutionSelection: snapshot.ExecutionSelection}
			run, acquired, err := claimAgentHookActionTx(f.db, rule, payload, 0, "station", "")
			if err != nil || !acquired {
				t.Fatal(run, err)
			}
			p.ResultConsumer, p.HookRunID = persistence.ToolResultConsumerHook, run.ID
			p.ToolBatchID = "hook_tool_" + hashString(run.ID)[:48]
			p.Calls[0].ToolCallID = p.ToolBatchID
			p.Calls[0].hookInput, err = agentHookToolInputForRun(run)
			if err != nil {
				t.Fatal(err)
			}
			callerCtx, cancel := context.WithCancel(context.Background())
			defer cancel()
			join, err := f.service.registerHookToolCaller(callerCtx, run.ID)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := f.service.ProposeAuthorizedBatch(callerCtx, p); err != nil {
				t.Fatal(err)
			}
			started, ended := make(chan struct{}), make(chan struct{})
			endpoint := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
				var body struct {
					Method string `json:"method"`
				}
				_ = json.NewDecoder(request.Body).Decode(&body)
				if body.Method == "tools/call" {
					if request.Header.Get("Idempotency-Key") != run.ID {
						t.Error("original worker lost its HTTP effect identity")
					}
					close(started)
					if cancelEffect {
						<-request.Context().Done()
						close(ended)
						return
					}
				}
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"{\"decision\":\"allow\"}"}]}}`))
			}))
			defer endpoint.Close()
			registry := NewToolRegistryService(nil, nil)
			registry.Register(&domain.ToolDefinition{Name: p.Calls[0].ToolName, JSONSchema: []byte(`{"type":"object"}`),
				Handler: func(ctx context.Context, meta *domain.ToolCallMeta, arguments json.RawMessage) (*domain.ToolResult, error) {
					if !proto.Equal(meta.HookInput, p.Calls[0].hookInput) || !bytes.Equal(arguments, p.Calls[0].Arguments) {
						t.Error("original registered handler lost its input or authored arguments")
					}
					output, err := executeMcpRuntimeTool(ctx, mcpRuntimeConfig{
						Transport: model.McpTransport_MCP_TRANSPORT_HTTP, URL: endpoint.URL,
					}, "observe", arguments, meta.HookInput)
					return &domain.ToolResult{Content: output}, err
				}})
			turns := &TurnService{toolDispatch: f.service, toolRegistry: registry, admissionResolver: resolver}
			finished := make(chan error, 1)
			go func() { finished <- turns.executeReadyStationTools(context.Background()) }()
			select {
			case <-started:
			case <-time.After(5 * time.Second):
				select {
				case err := <-finished:
					t.Fatal("original worker refused before HTTP effect", err)
				default:
					t.Fatal("original worker did not reach its HTTP effect")
				}
			}
			if cancelEffect {
				cancel()
			}
			if err := <-finished; err != nil {
				t.Fatal("original worker did not retain its outcome", err)
			}
			if err := join(); err != nil {
				t.Fatal("original worker did not join", err)
			}
			var call persistence.ToolCall
			if err := f.db.First(&call, "tool_call_id = ?", p.Calls[0].ToolCallID).Error; err != nil ||
				call.ExecutionAttemptCount != 1 || call.StationEffectStartedAt == nil || call.StationReceiptCommittedAt == nil ||
				(!cancelEffect && !call.ResultPersisted) {
				t.Fatal("original tool receipt was lost or duplicated", call, err)
			}
			if cancelEffect {
				if call.Status != persistence.ToolCallStatusUnknownSideEffect ||
					call.StationReceiptStatus != persistence.ToolReceiptStatusReconciledUnknown || call.ResultPersisted {
					t.Fatal("lost external reply was reported as a known outcome", call.Status)
				}
				select {
				case <-ended:
				case <-time.After(time.Second):
					t.Fatal("HTTP effect request survived worker join")
				}
				if _, _, err := f.service.awaitCallerOwnedToolResult(context.Background(), p, time.Minute); !errors.Is(err, errAgentHookEffectUnknown) {
					t.Fatal("Hook did not consume the original unknown receipt", err)
				}
			} else if call.Status != persistence.ToolCallStatusSucceeded {
				t.Fatal("completed original HTTP effect lost success", call.Status)
			}
		})
	}
}

func TestAgentHookInputCountsAgainstOriginalDeviceRequestBound(t *testing.T) {
	f := newToolDispatchFixture(t)
	call := AuthorizedToolProposal{CapabilityID: "filesystem.read", SchemaVersion: "1", Arguments: []byte(`{}`)}
	if err := validateCapabilityCall(f.session, call); err != nil {
		t.Fatal("original small request was refused", err)
	}
	call.hookInput = &model.AgentHookToolInput{HookRunId: "hook_run_original", ActionKind: "http",
		PayloadJson: bytes.Repeat([]byte("x"), 4096)}
	if err := validateCapabilityCall(f.session, call); err == nil {
		t.Fatal("private Hook input bypassed the original device request limit")
	}
}

func TestAgentHookCommandReceiptUsesOriginalOwnerStdout(t *testing.T) {
	action := &model.AgentHookAction{Kind: "command", ToolName: "local_shell_exec"}
	decision := "{\"decision\":\"allow\"}\n"
	// Desktop's original execute_builtin_tool envelope, as observed in the
	// real signed Hook receipt. Sandbox publishes its current ModelOutput.
	desktop := `{"ok":true,"toolName":"local_shell_exec","output":{"stdout":"{\"decision\":\"allow\"}\n","exit_code":0,"input_complete":true,"cleanup_confirmed":true,"stdout_complete":true,"stdout_truncated":false,"cancelled":false,"timed_out":false}}`
	sandboxOutput := (&sandbox.ToolResult{ExitCode: 0, Stdout: []byte(decision)}).ModelOutput()
	for name, content := range map[string]string{"desktop": desktop, "sandbox": sandboxOutput} {
		t.Run(name, func(t *testing.T) {
			raw, err := agentHookCapabilityDecisionBytes(action, &domain.ToolResult{Content: content})
			if err != nil || string(raw) != decision {
				t.Fatalf("original command stdout was lost: %q, %v", raw, err)
			}
			outcome, err := decodeAgentHookOutcome(raw, "PreToolUse")
			if err != nil || outcome.Decision != "allow" {
				t.Fatal("successful original command was reported as a failed Hook", outcome, err)
			}
		})
	}
	for _, change := range []struct{ name, before, after string }{
		{"envelope-failed", `"ok":true`, `"ok":false`},
		{"envelope-owner", `"toolName":"local_shell_exec"`, `"toolName":"another_tool"`},
		{"exit-failed", `"exit_code":0`, `"exit_code":1`},
		{"exit-missing", `"exit_code":0`, `"exit_code":null`},
		{"input-incomplete", `"input_complete":true`, `"input_complete":false`},
		{"cleanup-unconfirmed", `"cleanup_confirmed":true`, `"cleanup_confirmed":false`},
		{"output-incomplete", `"stdout_complete":true`, `"stdout_complete":false`},
		{"output-truncated", `"stdout_truncated":false`, `"stdout_truncated":true`},
		{"cancelled", `"cancelled":false`, `"cancelled":true`},
		{"timed-out", `"timed_out":false`, `"timed_out":true`},
	} {
		t.Run(change.name, func(t *testing.T) {
			content := string(bytes.ReplaceAll([]byte(desktop), []byte(change.before), []byte(change.after)))
			if raw, err := agentHookCapabilityDecisionBytes(action, &domain.ToolResult{Content: content}); err == nil {
				t.Fatalf("incomplete or foreign command supplied a Hook decision: %q", raw)
			}
		})
	}
	t.Run("sandbox-truncated", func(t *testing.T) {
		content := (&sandbox.ToolResult{ExitCode: 0, Stdout: []byte(decision), Truncated: true}).ModelOutput()
		if raw, err := agentHookCapabilityDecisionBytes(action, &domain.ToolResult{Content: content}); err == nil {
			t.Fatalf("truncated sandbox output supplied a Hook decision: %q", raw)
		}
	})
}
