package cli

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
)

const nativeHookOriginalWire = `{"jsonrpc":"2.0","id":"original-hook","method":"tools/call","params":{"_meta":{"threadId":"original-session"},"name":"peers_agent_hook","arguments":{"event":"PreToolUse","session_id":"original-session","turn_id":"original-turn","tool_name":"Bash","tool_input": { "command": "printf original", "number": 9007199254740993 }, "tool_use_id":"original-tool"}}}`

func nativeHookTestConfig() *NativeHookConfig {
	return &NativeHookConfig{InvocationID: "original-attempt", Events: []string{"PreToolUse"}}
}

func nativeHookResult(t *testing.T, raw []byte) map[string]json.RawMessage {
	t.Helper()
	var response struct {
		Result struct {
			Content []struct {
				Text string `json:"text"`
			} `json:"content"`
		} `json:"result"`
	}
	if json.Unmarshal(raw, &response) != nil || len(response.Result.Content) != 1 {
		t.Fatalf("native MCP reply is missing: %s", raw)
	}
	var output struct {
		Specific map[string]json.RawMessage `json:"hookSpecificOutput"`
	}
	if json.Unmarshal([]byte(response.Result.Content[0].Text), &output) != nil || output.Specific == nil {
		t.Fatalf("native Hook reply is missing: %s", raw)
	}
	return output.Specific
}

func TestNativeHookChannelRetainsOriginalBytesAndWaitsForDecision(t *testing.T) {
	for _, decision := range []string{"allow", "deny"} {
		t.Run(decision, func(t *testing.T) {
			entered, release := make(chan struct{}), make(chan struct{})
			channel, err := StartNativeTaskToolsWithHooks(context.Background(), nil, 0, nil, &NativeHookChannel{
				Config: nativeHookTestConfig(),
				Handler: func(ctx context.Context, source *runtimev1.NativeHookRequest) (*runtimev1.NativeHookDecision, error) {
					if source.ExecutionRequestId != "original-attempt" ||
						string(source.Id) != `"original-hook"` || source.ThreadId != "original-session" ||
						source.TurnId != "original-turn" || source.ItemId != "original-tool" ||
						!bytes.Equal(source.NativeParams, []byte(nativeHookOriginalWire)) ||
						string(source.ArgumentsJson) != `{ "command": "printf original", "number": 9007199254740993 }` {
						return nil, errors.New("native Hook lost original request bytes or authority")
					}
					close(entered)
					select {
					case <-release:
						return &runtimev1.NativeHookDecision{Id: source.Id, Decision: decision,
							Reason: "original reason", AdditionalContext: "original next-step context"}, nil
					case <-ctx.Done():
						return nil, ctx.Err()
					}
				},
			})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if err := channel.Close(context.Background()); err != nil {
					t.Error(err)
				}
			})
			status, catalog, err := nativeTestPost(context.Background(), channel,
				`{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}`)
			if err != nil || status != http.StatusOK ||
				!strings.Contains(string(catalog), `"visibility":[]`) {
				t.Fatalf("native callback is not declared as model-hidden: %d %s %v", status, catalog, err)
			}
			type result struct {
				status int
				body   []byte
				err    error
			}
			done := make(chan result, 1)
			go func() {
				status, body, err := nativeTestPost(context.Background(), channel, nativeHookOriginalWire)
				done <- result{status, body, err}
			}()
			select {
			case <-entered:
			case <-time.After(2 * time.Second):
				t.Fatal("original Hook owner did not receive the native request")
			}
			select {
			case reply := <-done:
				t.Fatalf("native request returned before the decision: %+v", reply)
			default:
			}
			close(release)
			reply := <-done
			if reply.err != nil || reply.status != http.StatusOK {
				t.Fatalf("native Hook failed: %d %s %v", reply.status, reply.body, reply.err)
			}
			output := nativeHookResult(t, reply.body)
			if string(output["additionalContext"]) != `"original next-step context"` {
				t.Fatal("same native wait lost the original context")
			}
			if decision == "deny" && string(output["permissionDecision"]) != `"deny"` {
				t.Fatal("native refusal was lost")
			}
			if decision == "allow" && len(output["permissionDecision"]) != 0 {
				t.Fatal("Hook continuation replaced the original native approval owner")
			}
		})
	}
}

func TestNativeHookChannelDoesNotConsumeForegroundToolBudget(t *testing.T) {
	var hooks, tools atomic.Int32
	channel, err := StartNativeTaskToolsWithHooks(context.Background(), nativeTestDefinitions(), 1,
		func(context.Context, string, string, json.RawMessage) (*domain.ToolResult, error) {
			tools.Add(1)
			return &domain.ToolResult{Content: "original tool result"}, nil
		}, &NativeHookChannel{Config: nativeHookTestConfig(),
			Handler: func(_ context.Context, source *runtimev1.NativeHookRequest) (*runtimev1.NativeHookDecision, error) {
				hooks.Add(1)
				return &runtimev1.NativeHookDecision{Id: source.Id, Decision: "allow"}, nil
			}})
	if err != nil {
		t.Fatal(err)
	}
	nativeTestPost(context.Background(), channel, `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}`)
	for _, body := range []string{nativeHookOriginalWire,
		`{"jsonrpc":"2.0","id":"original-tool","method":"tools/call","params":{"name":"memory","arguments":{"action":"add"}}}`} {
		status, _, err := nativeTestPost(context.Background(), channel, body)
		if err != nil || status != http.StatusOK {
			t.Fatalf("native original dispatch failed: %d %v", status, err)
		}
	}
	if hooks.Load() != 1 || tools.Load() != 1 {
		t.Fatal("native Hook substituted or consumed a foreground tool")
	}
	if err := channel.Close(context.Background()); err != nil {
		t.Fatal(err)
	}
}

func TestNativeHookChannelRefusesChangedSourceAndDecision(t *testing.T) {
	for _, cause := range []string{"turn", "session", "event", "replay", "response-id", "response-effect", "response-bound", "callback"} {
		t.Run(cause, func(t *testing.T) {
			var called atomic.Int32
			channel, err := StartNativeTaskToolsWithHooks(context.Background(), nil, 0, nil,
				&NativeHookChannel{Config: nativeHookTestConfig(),
					Handler: func(_ context.Context, source *runtimev1.NativeHookRequest) (*runtimev1.NativeHookDecision, error) {
						called.Add(1)
						result := &runtimev1.NativeHookDecision{Id: source.Id, Decision: "allow"}
						switch cause {
						case "response-id":
							result.Id = []byte(`"foreign"`)
						case "response-effect":
							result.Decision = "ask"
						case "response-bound":
							result.AdditionalContext = strings.Repeat("x", 32<<10+1)
						case "callback":
							return nil, errors.New("original callback failed")
						}
						return result, nil
					}})
			if err != nil {
				t.Fatal(err)
			}
			nativeTestPost(context.Background(), channel, `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}`)
			body := nativeHookOriginalWire
			if cause == "turn" || cause == "session" || cause == "replay" {
				status, _, err := nativeTestPost(context.Background(), channel, body)
				if err != nil || status != http.StatusOK {
					t.Fatalf("original callback was refused: %d %v", status, err)
				}
				if cause != "replay" {
					body = strings.Replace(body, `"original-hook"`, `"next-hook"`, 1)
					body = strings.Replace(body, `"original-`+cause+`"`, `"foreign"`, 1)
				}
			} else if cause == "event" {
				body = strings.Replace(body, "PreToolUse", "PostToolUse", 1)
			}
			_, _, _ = nativeTestPost(context.Background(), channel, body)
			if err := channel.Close(context.Background()); err == nil {
				t.Fatal("invalid callback became successful native completion")
			}
			if (cause == "turn" || cause == "session" || cause == "replay") && called.Load() != 1 {
				t.Fatal("changed native source reached the original callback")
			}
			if cause == "event" && called.Load() != 0 {
				t.Fatal("undeclared native event reached the original callback")
			}
		})
	}
}

func TestNativeHookChannelCancellationJoinsOriginalCallback(t *testing.T) {
	for _, cause := range []string{"close", "cancel-wire", "caller", "owner"} {
		t.Run(cause, func(t *testing.T) {
			ownerCtx, cancelOwner := context.WithCancel(context.Background())
			defer cancelOwner()
			entered, joined := make(chan struct{}), make(chan struct{})
			channel, err := StartNativeTaskToolsWithHooks(ownerCtx, nil, 0, nil,
				&NativeHookChannel{Config: nativeHookTestConfig(),
					Handler: func(ctx context.Context, _ *runtimev1.NativeHookRequest) (*runtimev1.NativeHookDecision, error) {
						close(entered)
						defer close(joined)
						<-ctx.Done()
						return nil, ctx.Err()
					}})
			if err != nil {
				t.Fatal(err)
			}
			nativeTestPost(context.Background(), channel, `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}`)
			requestCtx, cancelRequest := context.WithCancel(context.Background())
			defer cancelRequest()
			done := make(chan struct{})
			go func() {
				defer close(done)
				nativeTestPost(requestCtx, channel, nativeHookOriginalWire)
			}()
			select {
			case <-entered:
			case <-time.After(2 * time.Second):
				t.Fatal("native Hook did not start")
			}
			switch cause {
			case "close":
				_ = channel.Close(context.Background())
			case "cancel-wire":
				nativeTestPost(context.Background(), channel,
					`{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":"original-hook"}}`)
			case "caller":
				cancelRequest()
			case "owner":
				cancelOwner()
			}
			select {
			case <-joined:
			case <-time.After(2 * time.Second):
				t.Fatal("cancelled native Hook callback was not joined")
			}
			<-done
			_ = channel.Close(context.Background())
			if channel.Context().Err() == nil {
				t.Fatal("original Execute context did not receive native cancellation")
			}
		})
	}
}

func TestNativeHookTrustRefusesForeignOrChangedDeclarations(t *testing.T) {
	original := map[string]any{
		"key": nativeHookSource + ":pre_tool_use:0:0", "eventName": "preToolUse",
		"handlerType": "mcpTool", "server": "peers_turn", "tool": nativeHookToolName,
		"sourcePath": nativeHookSource, "source": "sessionFlags", "currentHash": "sha256:" + strings.Repeat("a", 64),
		"trustStatus": "untrusted", "enabled": true, "isManaged": false, "timeoutSec": 120, "displayOrder": 0,
	}
	for _, field := range []string{"key", "eventName", "handlerType", "sourcePath", "source",
		"currentHash", "trustStatus", "enabled", "isManaged", "timeoutSec", "displayOrder"} {
		t.Run(field, func(t *testing.T) {
			hook := make(map[string]any)
			for key, value := range original {
				hook[key] = value
			}
			hook[field] = "foreign"
			raw, _ := json.Marshal(map[string]any{"data": []any{map[string]any{
				"cwd": "/original", "hooks": []any{hook}, "errors": []any{},
			}}})
			if _, err := nativeHookTrustInventory(raw, "/original", nativeHookTestConfig()); err == nil {
				t.Fatalf("changed %s obtained native trust", field)
			}
		})
	}
	for _, change := range []string{"cwd", "errors", "duplicate"} {
		t.Run(change, func(t *testing.T) {
			entry := map[string]any{"cwd": "/original", "hooks": []any{original}, "errors": []any{}}
			switch change {
			case "cwd":
				entry["cwd"] = "/foreign"
			case "errors":
				entry["errors"] = []any{map[string]string{"message": "unavailable"}}
			case "duplicate":
				entry["hooks"] = []any{original, original}
			}
			raw, _ := json.Marshal(map[string]any{"data": []any{entry}})
			if _, err := nativeHookTrustInventory(raw, "/original", nativeHookTestConfig()); err == nil {
				t.Fatal("foreign or ambiguous inventory obtained native trust", change)
			}
		})
	}
	raw, _ := json.Marshal(map[string]any{"data": []any{map[string]any{
		"cwd": "/original", "hooks": []any{original}, "errors": []any{},
	}}})
	hook, err := nativeHookTrustInventory(raw, "/original", nativeHookTestConfig())
	if err != nil {
		t.Fatal(err)
	}
	write, _ := json.Marshal(nativeHookTrustWrite(hook))
	if strings.Contains(string(write), "bypass") || !strings.Contains(string(write), fmt.Sprintf(`"trusted_hash":"%s"`, hook[0].Hash)) {
		t.Fatal("native trust did not retain the original hash")
	}
}

func TestNativeHookPostAndStopProjectionRetainsOriginalOutcome(t *testing.T) {
	for _, event := range []string{"PostToolUse", "PostToolUseFailure", "Stop"} {
		t.Run(event, func(t *testing.T) {
			wire := strings.Replace(nativeHookOriginalWire, "PreToolUse", event, 1)
			switch event {
			case "PostToolUse":
				wire = strings.Replace(wire, `"tool_use_id":"original-tool"`,
					`"tool_use_id":"original-tool","tool_response": { "value": 9007199254740993, "output": "exact result" }`, 1)
			case "PostToolUseFailure":
				wire = strings.Replace(wire, `"tool_use_id":"original-tool"`,
					`"tool_use_id":"original-tool","error":"Exit code 7\nexact failure"`, 1)
			case "Stop":
				wire = `{"jsonrpc":"2.0","id":"original-hook","method":"tools/call","params":{"_meta":{"threadId":"original-session"},"name":"peers_agent_hook","arguments":{"event":"Stop","session_id":"original-session","turn_id":"original-turn","stop_hook_active":false,"last_assistant_message":"original result"}}}`
			}
			request, err := DecodeNativeHookRequest("original-attempt", []byte(wire))
			if err != nil || !bytes.Equal(request.NativeParams, []byte(wire)) ||
				runtimev1.ValidateNativeHookRequest(request, nativeHookDescriptor([]string{event})) != nil {
				t.Fatal("native post/Stop lost its exact original source", request, err)
			}
			if event == "PostToolUse" && string(request.ResultJson) != `{ "value": 9007199254740993, "output": "exact result" }` {
				t.Fatal("native result lost its original bytes", string(request.ResultJson))
			}
			if event == "PostToolUseFailure" && (string(request.ResultJson) != `"Exit code 7\nexact failure"` || request.ErrorCode == "") {
				t.Fatal("native failure lost its original bytes", string(request.ResultJson))
			}
			decision := &runtimev1.NativeHookDecision{Id: request.Id, Decision: "deny",
				Reason: "continue task", AdditionalContext: "original context"}
			reply, err := nativeHookReply(request, decision)
			if event != "Stop" {
				if err == nil {
					t.Fatal("observation retroactively denied the original effect", string(reply))
				}
			} else if err != nil || !bytes.Contains(reply, []byte(`"decision":"block"`)) ||
				!bytes.Contains(reply, []byte(`continue task\noriginal context`)) ||
				bytes.Contains(reply, []byte("permissionDecision")) {
				t.Fatal("native Stop used an approval decision instead of its original continuation", string(reply), err)
			}
		})
	}
	for _, input := range []string{
		strings.Replace(nativeHookOriginalWire, `"tool_use_id":"original-tool"`,
			`"tool_use_id":"original-tool","tool_response":"unexecuted"`, 1),
		strings.Replace(nativeHookOriginalWire, `"event":"PreToolUse"`, `"event":"PostToolUseFailure"`, 1),
		strings.Replace(nativeHookOriginalWire, `"event":"PreToolUse"`, `"event":"Stop"`, 1),
	} {
		if _, err := DecodeNativeHookRequest("original-attempt", []byte(input)); err == nil {
			t.Fatal("native callback accepted an invented or missing original outcome")
		}
	}
}
