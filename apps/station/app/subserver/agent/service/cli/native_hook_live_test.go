//go:build !windows

package cli

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
)

// The installed CLI owns the loop and the native tool. Only its model is a
// local fixture: this proves native interception/consumption, not an account,
// Station integration or a client Journey.
func TestNativeHookInstalledWaitingDecisionAndContextConsumption(t *testing.T) {
	binary := os.Getenv("PT_NATIVE_HOOK_LIVE_BINARY")
	if binary == "" {
		t.Skip("requires an explicitly selected installed traecli 0.213.1")
	}
	if !filepath.IsAbs(binary) || filepath.Base(binary) != "traecli" {
		t.Fatal("native callback proof requires the selected installed binary")
	}
	for _, scenario := range []struct{ event, decision string }{
		{"PreToolUse", "allow"}, {"PreToolUse", "deny"},
		{"PostToolUse", "allow"}, {"PostToolUseFailure", "allow"}, {"Stop", "deny"},
		{"combined-success", "allow"}, {"combined-failure", "allow"},
	} {
		t.Run(scenario.event+"-"+scenario.decision, func(t *testing.T) {
			event, decision := scenario.event, scenario.decision
			project, home := t.TempDir(), t.TempDir()
			marker := filepath.Join(project, "native-effect")
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()
			var hooks, approvals, backgroundModels atomic.Int32
			var stops atomic.Int32
			var mu sync.Mutex
			var models []json.RawMessage
			model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 4<<20))
				if err != nil {
					http.Error(w, "invalid fixture model input", 400)
					return
				}
				step := 0
				if strings.Contains(string(body), "Complete the local native Hook proof.") {
					mu.Lock()
					models = append(models, append([]byte(nil), body...))
					step = len(models)
					mu.Unlock()
				} else {
					backgroundModels.Add(1)
				}
				delta := map[string]any{"role": "assistant", "content": "Native Hook proof complete."}
				finish := "stop"
				if step == 1 {
					command := "printf native > " + strconv.Quote(marker) + "; printf native-post-output"
					if event == "PostToolUseFailure" || event == "combined-failure" {
						command += "; exit 7"
					}
					arguments, _ := json.Marshal(map[string]string{"command": command})
					delta = map[string]any{"tool_calls": []any{map[string]any{
						"index": 0, "id": "native-hook-tool", "type": "function",
						"function": map[string]any{"name": "Bash", "arguments": string(arguments)},
					}}}
					finish = "tool_calls"
				}
				w.Header().Set("Content-Type", "text/event-stream")
				reply, _ := json.Marshal(map[string]any{"id": fmt.Sprintf("native-hook-model-%d", step), "object": "chat.completion.chunk",
					"created": 1, "model": "native-hook-model", "choices": []any{map[string]any{
						"index": 0, "delta": delta, "finish_reason": finish,
					}}})
				fmt.Fprintf(w, "data: %s\n\ndata: [DONE]\n\n", reply)
			}))
			defer model.Close()
			config := &NativeHookConfig{InvocationID: "original-attempt", Events: []string{event}}
			if strings.HasPrefix(event, "combined-") {
				config.Events = []string{"PreToolUse", "PostToolUse", "PostToolUseFailure", "Stop"}
			}
			channel, err := StartNativeTaskToolsWithHooks(ctx, nil, 0, nil, &NativeHookChannel{
				Config: config,
				Handler: func(_ context.Context, source *runtimev1.NativeHookRequest) (*runtimev1.NativeHookDecision, error) {
					hooks.Add(1)
					_, markerErr := os.Stat(marker)
					if source.Event == "PreToolUse" && !os.IsNotExist(markerErr) {
						t.Error("native effect preceded its waiting judgement", markerErr)
					} else if source.Event != "PreToolUse" && markerErr != nil {
						t.Error("native terminal callback preceded the actual tool effect", markerErr)
					}
					t.Logf("original native callback: %s", source.NativeParams)
					if source.Event != event && !strings.HasPrefix(event, "combined-") {
						return nil, fmt.Errorf("native event changed: %s", source.Event)
					}
					if source.Event == "PostToolUse" && !strings.Contains(string(source.ResultJson), "native-post-output") {
						return nil, fmt.Errorf("native post callback lost its actual output: %s", source.ResultJson)
					}
					if source.Event == "PostToolUseFailure" && source.ErrorCode == "" {
						return nil, fmt.Errorf("native failed tool callback lost its original error")
					}
					replyDecision := decision
					if source.Event == "Stop" {
						if stops.Add(1) > 1 {
							if !strings.Contains(string(source.NativeParams), `"stop_hook_active":true`) {
								return nil, fmt.Errorf("native Stop did not retain its continuation state")
							}
							return &runtimev1.NativeHookDecision{Id: source.Id, Decision: "allow"}, nil
						}
						replyDecision = "deny"
					}
					return &runtimev1.NativeHookDecision{Id: source.Id, Decision: replyDecision,
						Reason: "original native refusal", AdditionalContext: "native-hook-context-" + source.Event + "-" + replyDecision}, nil
				},
			})
			if err != nil {
				t.Fatal(err)
			}
			request := &NativeTaskRequest{
				ActorPTID: "native-hook-private-proof", RecordID: "native-hook-original-record",
				Command: []string{binary}, Workspace: project, Interactive: true, Timeout: 30 * time.Second,
				Model: "native-hook-model", Prompt: "Complete the local native Hook proof.",
				Approval: func(context.Context, NativeApprovalRequest) (bool, error) {
					approvals.Add(1)
					return true, nil
				},
				Tools: &NativeToolConfig{URL: channel.URL, Token: channel.Token, Hooks: config},
			}
			launch, _, err := NewExecutor().PrepareNativeTask(channel.Context(), request, home)
			if err != nil {
				_ = channel.Close(context.Background())
				t.Fatal(err)
			}
			// Fixture-only configuration is added after production preparation.
			// It does not relax startup-argument or provider admission rules.
			launch.Command = append(launch.Command,
				"-c", `model_provider="native_hook_fixture"`,
				"-c", "model_context_window=128000",
				"-c", `model_providers.native_hook_fixture.name="Local Native Hook Fixture"`,
				"-c", "model_providers.native_hook_fixture.base_url="+strconv.Quote(model.URL+"/v1"),
				"-c", `model_providers.native_hook_fixture.wire_api="chat_completions"`,
				"-c", `model_providers.native_hook_fixture.requires_openai_auth=false`,
				"-c", "model_providers.native_hook_fixture.request_max_retries=0",
				"-c", "model_providers.native_hook_fixture.stream_max_retries=0",
				"-c", `model_tool_modes.native-hook-model="direct"`)
			var output strings.Builder
			result, runErr := RunProcess(channel.Context(), launch, func(ctx context.Context, stdout io.Reader) error {
				return ConsumeNativeTaskOutput(ctx, request, stdout, func(_ context.Context, events io.Reader) error {
					_, err := io.Copy(&output, events)
					return err
				})
			})
			closeErr := channel.Close(context.Background())
			mu.Lock()
			defer mu.Unlock()
			wantHooks, wantModels := int32(1), 2
			if event == "Stop" {
				wantHooks, wantModels = 2, 3
			} else if strings.HasPrefix(event, "combined-") {
				wantHooks, wantModels = 4, 3
			}
			if runErr != nil || closeErr != nil || hooks.Load() != wantHooks || len(models) != wantModels {
				for index, body := range models {
					t.Logf("fixture model request %d: %s", index+1, body)
				}
				t.Fatalf("native callback/loop/cleanup not proven: hooks=%d models=%d approvals=%d result=%+v run=%v close=%v events=%s",
					hooks.Load(), len(models), approvals.Load(), result, runErr, closeErr, output.String())
			}
			var first struct {
				Tools []struct {
					Function struct {
						Name string `json:"name"`
					} `json:"function"`
				} `json:"tools"`
			}
			if json.Unmarshal(models[0], &first) != nil {
				t.Fatal("native model catalog is unavailable")
			}
			for _, tool := range first.Tools {
				if strings.Contains(tool.Function.Name, nativeHookToolName) {
					t.Error("native callback was exposed as a model tool", tool.Function.Name)
				}
			}
			_, markerErr := os.Stat(marker)
			if (event == "PreToolUse" && decision == "deny") != os.IsNotExist(markerErr) {
				t.Fatal("native tool did not consume its original judgement", markerErr)
			}
			contextEvent, contextDecision := event, decision
			if strings.HasPrefix(event, "combined-") {
				contextEvent, contextDecision = "Stop", "deny"
			}
			if !strings.Contains(string(models[wantModels-1]), "native-hook-context-"+contextEvent+"-"+contextDecision) {
				t.Fatal("original native loop did not consume Hook additional context")
			}
			if strings.HasPrefix(event, "combined-") {
				post := "PostToolUse"
				if event == "combined-failure" {
					post = "PostToolUseFailure"
				}
				if !strings.Contains(string(models[1]), "native-hook-context-PreToolUse-allow") ||
					!strings.Contains(string(models[1]), "native-hook-context-"+post+"-allow") {
					t.Fatal("combined native hooks lost a pre or post context in the same loop")
				}
			}
			t.Logf("installed native %s %s: original event/effect order and same-loop reply consumption proven; foreground models=%d native background models=%d approvals=%d cleanup joined",
				event, decision, len(models), backgroundModels.Load(), approvals.Load())
		})
	}
}
