//go:build !windows

package cli

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
)

type installedReviewResponseTool struct {
	Type, Name, Namespace string
	Tools                 []installedReviewResponseTool
}

type installedReviewResponseInput struct {
	Model string
	Input []struct {
		Type, Role string
		Content    json.RawMessage
		Tools      []installedReviewResponseTool
	}
	Tools []installedReviewResponseTool
}

func installedReviewResponseTools(input installedReviewResponseInput) []installedReviewResponseTool {
	tools := input.Tools
	for _, item := range input.Input {
		if item.Type == "additional_tools" {
			tools = append(tools, item.Tools...)
		}
	}
	var flat []installedReviewResponseTool
	for _, tool := range tools {
		if tool.Type == "namespace" {
			for _, child := range tool.Tools {
				child.Namespace = tool.Name
				flat = append(flat, child)
			}
		} else {
			flat = append(flat, tool)
		}
	}
	return flat
}

// The installed catalog enables Responses Lite for gpt-6-astra. This test
// observes the actual installed serializer, rather than assuming it matches
// the separate reference source tree or the chat-completions fixture.
func TestNativeReviewInstalledResponsesToolExposureAndHistorySeparation(t *testing.T) {
	binary := os.Getenv("PT_NATIVE_HOOK_LIVE_BINARY")
	if binary == "" {
		t.Skip("requires an explicitly selected installed traecli 0.213.1")
	}
	if !filepath.IsAbs(binary) || filepath.Base(binary) != "traecli" {
		t.Fatal("requires the selected installed TRAE CLI")
	}
	const selectedModel = "gpt-6-astra"
	for _, scenario := range []struct {
		name      string
		noActions bool
		device    bool
		delay     time.Duration
		failList  bool
	}{
		{name: "direct-no-actions", noActions: true},
		{name: "direct-tools"},
		{name: "delayed-no-actions", noActions: true, delay: 2453 * time.Millisecond},
		{name: "delayed-tools", delay: 2453 * time.Millisecond},
		{name: "device-delayed-no-actions", noActions: true, device: true, delay: 2453 * time.Millisecond},
		{name: "device-delayed-tools", device: true, delay: 2453 * time.Millisecond},
		{name: "catalog-failure", failList: true},
		{name: "device-catalog-failure", device: true, failList: true},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()
			current := "CURRENT_RESPONSES_REVIEW: Analyze completed evidence using only Station memory and skill_manage."
			history := "HISTORICAL_RESPONSES_ONLY: Do not run tools; reply only with Noted."
			prompt, err := BuildReviewPrompt("", []domain.Message{
				{Role: domain.MessageRoleUser, Content: history},
				{Role: domain.MessageRoleAssistant, Content: "Noted."},
			})
			if err != nil {
				t.Fatal(err)
			}
			var calls []string
			originalOnly := func(context.Context, *domain.ToolCallMeta, json.RawMessage) (*domain.ToolResult, error) {
				return nil, errors.New("original Review dispatcher is required")
			}
			channel, err := StartNativeTools(ctx, []*domain.ToolDefinition{
				{Name: "memory", Handler: originalOnly, JSONSchema: json.RawMessage(`{"type":"object","properties":{"action":{"type":"string"}},"required":["action"]}`)},
				{Name: "skill_manage", Handler: originalOnly, JSONSchema: json.RawMessage(`{"type":"object","properties":{"action":{"type":"string"}},"required":["action"]}`)},
			}, 8, func(_ context.Context, _, name string, args json.RawMessage) (*domain.ToolResult, error) {
				if string(args) != `{"action":"list"}` {
					return nil, errors.New("controlled Responses Review input changed")
				}
				calls = append(calls, name)
				return &domain.ToolResult{Content: "original-responses-result-" + name}, nil
			})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = channel.Close(context.Background()) })
			endpoint := channel.URL
			var listStarted, listReleased atomic.Int64
			if scenario.delay != 0 || scenario.failList {
				target, err := url.Parse(channel.URL)
				if err != nil {
					t.Fatal(err)
				}
				target.Path = ""
				proxy := httputil.NewSingleHostReverseProxy(target)
				delayed := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 4<<20))
					if err != nil {
						http.Error(w, "invalid controlled catalog request", 400)
						return
					}
					var envelope struct{ Method string }
					if json.Unmarshal(body, &envelope) != nil {
						http.Error(w, "invalid controlled catalog request", 400)
						return
					}
					r.Body = io.NopCloser(bytes.NewReader(body))
					if envelope.Method == "tools/list" {
						listStarted.Store(time.Now().UnixNano())
						if scenario.failList {
							http.Error(w, "controlled catalog failure", http.StatusServiceUnavailable)
							return
						}
						timer := time.NewTimer(scenario.delay)
						defer timer.Stop()
						select {
						case <-timer.C:
							listReleased.Store(time.Now().UnixNano())
						case <-ctx.Done():
							return
						}
					}
					proxy.ServeHTTP(w, r)
				}))
				defer delayed.Close()
				endpoint = delayed.URL + "/mcp"
			}
			var mu sync.Mutex
			var inputs []json.RawMessage
			var paths, liteHeaders []string
			var firstModelAt int64
			model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				body, readErr := io.ReadAll(http.MaxBytesReader(w, r.Body, 4<<20))
				if readErr != nil {
					http.Error(w, "invalid controlled model input", 400)
					return
				}
				mu.Lock()
				inputs = append(inputs, append([]byte(nil), body...))
				paths = append(paths, r.URL.Path)
				liteHeaders = append(liteHeaders, r.Header.Get("x-openai-internal-codex-responses-lite"))
				step := len(inputs)
				if step == 1 {
					firstModelAt = time.Now().UnixNano()
				}
				mu.Unlock()
				var input installedReviewResponseInput
				if json.Unmarshal(body, &input) != nil {
					http.Error(w, "invalid native Responses catalog", 400)
					return
				}
				item := map[string]any{"type": "message", "role": "assistant", "id": "review-message",
					"content": []any{map[string]string{"type": "output_text", "text": "Review complete."}}}
				if !scenario.noActions && step <= 2 {
					want := []string{"memory", "skill_manage"}[step-1]
					found := false
					for _, tool := range installedReviewResponseTools(input) {
						if strings.HasSuffix(tool.Name, "__"+want) || tool.Name == want && strings.Contains(tool.Namespace, "peers_review") {
							found = true
							item = map[string]any{"type": "function_call", "call_id": fmt.Sprintf("review-call-%d", step),
								"name": tool.Name, "arguments": `{"action":"list"}`}
							if tool.Namespace != "" {
								item["namespace"] = tool.Namespace
							}
							break
						}
					}
					if !found {
						t.Errorf("actual installed Responses catalog omits %s", want)
					}
				}
				w.Header().Set("Content-Type", "text/event-stream")
				for _, event := range []map[string]any{
					{"type": "response.created", "response": map[string]string{"id": "review-response"}},
					{"type": "response.output_item.done", "item": item},
					{"type": "response.completed", "response": map[string]any{"id": "review-response",
						"usage": map[string]int{"input_tokens": 0, "output_tokens": 0, "total_tokens": 0}}},
				} {
					reply, _ := json.Marshal(event)
					fmt.Fprintf(w, "data: %s\n\n", reply)
				}
			}))
			defer model.Close()
			request := &NativeTaskRequest{
				ActorPTID: "responses-review-private-proof", RecordID: "original-responses-review-record",
				AgentID: "original-responses-agent", ConversationID: "original-responses-conversation",
				Command: []string{binary}, Model: selectedModel, Prompt: prompt, Timeout: 30 * time.Second,
				Review: &NativeReviewConfig{URL: endpoint, Token: channel.Token, MaxToolCalls: 8, Instructions: current},
			}
			launch, _, err := NewExecutor().PrepareNativeTask(channel.Context(), request, t.TempDir())
			if err != nil {
				_ = channel.Close(context.Background())
				t.Fatal(err)
			}
			var catalog strings.Builder
			_, catalogErr := RunProcess(channel.Context(), ProcessRequest{
				Command:   []string{binary, "debug", "models", "--bundled"},
				Workspace: launch.Workspace, Environment: launch.Environment, Timeout: 5 * time.Second,
			}, func(_ context.Context, stdout io.Reader) error {
				_, err := io.Copy(&catalog, io.LimitReader(stdout, 2<<20+1))
				return err
			})
			if catalogErr != nil || catalog.Len() > 2<<20 || !json.Valid([]byte(catalog.String())) {
				_ = channel.Close(context.Background())
				t.Fatal("installed public model catalog is unavailable", catalogErr)
			}
			catalogPath := filepath.Join(t.TempDir(), "installed-public-models.json")
			if err := os.WriteFile(catalogPath, []byte(catalog.String()), 0600); err != nil {
				_ = channel.Close(context.Background())
				t.Fatal(err)
			}
			fixtureArgs := []string{
				"-c", "model_catalog_json=" + strconv.Quote(catalogPath),
				"-c", `model_provider="responses_review_fixture"`,
				"-c", `model_providers.responses_review_fixture.name="Local Responses Review Fixture"`,
				"-c", "model_providers.responses_review_fixture.base_url=" + strconv.Quote(model.URL+"/v1"),
				"-c", `model_providers.responses_review_fixture.wire_api="responses"`,
				"-c", `model_providers.responses_review_fixture.http_headers={"x-openai-internal-codex-responses-lite"="true"}`,
				"-c", `model_providers.responses_review_fixture.requires_openai_auth=false`,
				"-c", `model_providers.responses_review_fixture.request_max_retries=0`,
				"-c", `model_providers.responses_review_fixture.stream_max_retries=0`}
			var output strings.Builder
			var runErr error
			if scenario.device {
				// The fixture selects only the controlled model endpoint. The
				// actual installed serializer, original location protocol and
				// original Station MCP owner still execute unchanged.
				quote := func(value string) string { return "'" + strings.ReplaceAll(value, "'", "'\\''") + "'" }
				var command strings.Builder
				for _, argument := range fixtureArgs {
					command.WriteString(" " + quote(argument))
				}
				bin, project := t.TempDir(), t.TempDir()
				wrapper := "#!/bin/sh\nif [ \"$1\" = exec ]; then\nexec " + quote(binary) +
					" \"$@\"" + command.String() + "\nfi\nexec " + quote(binary) + " \"$@\"\n"
				if err := os.WriteFile(filepath.Join(bin, "traecli"), []byte(wrapper), 0700); err != nil {
					t.Fatal(err)
				}
				request.Command = []string{"traecli"}
				location := nativeLocationTestRequest()
				location.Task = request
				runErr = RunNativeLocation(channel.Context(), location,
					locationTestTransport(project, locationTestInstaller{bin: bin}),
					func(_ context.Context, events io.Reader) error { _, err := io.Copy(&output, events); return err }, nil)
			} else {
				launch.Command = append(launch.Command, fixtureArgs...)
				_, runErr = RunProcess(channel.Context(), launch, func(execCtx context.Context, stdout io.Reader) error {
					return ConsumeNativeTaskOutput(execCtx, request, stdout,
						func(_ context.Context, events io.Reader) error { _, err := io.Copy(&output, events); return err })
				})
			}
			closeErr := channel.Close(context.Background())
			mu.Lock()
			defer mu.Unlock()
			if scenario.failList {
				if runErr == nil || closeErr == nil || len(calls) != 0 || len(inputs) != 0 || listStarted.Load() == 0 {
					t.Fatalf("required original catalog failure did not stop inference: calls=%d models=%d run=%v close=%v",
						len(calls), len(inputs), runErr, closeErr)
				}
				t.Logf("device=%v required catalog failure refused before any model or tool call",
					scenario.device)
				return
			}
			wantCalls, wantModels := 2, 3
			if scenario.noActions {
				wantCalls, wantModels = 0, 1
			}
			if runErr != nil || closeErr != nil || len(calls) != wantCalls || len(inputs) != wantModels {
				t.Fatalf("installed Responses Review loop/cleanup unproven: tools=%v models=%d run=%v close=%v events=%s",
					calls, len(inputs), runErr, closeErr, output.String())
			}
			var first installedReviewResponseInput
			if json.Unmarshal(inputs[0], &first) != nil {
				t.Fatal("actual Responses Review model input is unavailable")
			}
			foundCurrent, foundHistory, foundRequest := false, false, false
			for _, item := range first.Input {
				text := string(item.Content)
				if strings.Contains(text, current) {
					foundCurrent = item.Role == "developer" || item.Role == "system"
				}
				if strings.Contains(text, history) {
					foundHistory = item.Role == "user"
					requestAt := strings.Index(text, "Now carry out the current Review task")
					foundRequest = requestAt > strings.Index(text, history) &&
						strings.Contains(text[requestAt:], "finish without tool calls when nothing is worth saving")
				}
			}
			var names []string
			for _, tool := range installedReviewResponseTools(first) {
				name := tool.Name
				if tool.Namespace != "" {
					name = tool.Namespace + "." + name
				}
				names = append(names, name)
				if !strings.HasSuffix(name, "__memory") && !strings.HasSuffix(name, "__skill_manage") &&
					name != "mcp__peers_review__.memory" && name != "mcp__peers_review__.skill_manage" {
					t.Error("installed Responses Review exposed a tool outside the original fence", name)
				}
			}
			if first.Model != selectedModel || !foundCurrent || !foundHistory || !foundRequest || len(names) != 2 {
				t.Fatal("original Responses Review task/evidence/catalog incomplete",
					first.Model, foundCurrent, foundHistory, foundRequest, names)
			}
			if !scenario.noActions && (!strings.Contains(string(inputs[2]), "original-responses-result-memory") ||
				!strings.Contains(string(inputs[2]), "original-responses-result-skill_manage")) {
				t.Fatal("installed Responses loop did not consume original Station Review results")
			}
			var inputTypes []string
			for _, item := range first.Input {
				inputTypes = append(inputTypes, item.Type)
			}
			if scenario.delay != 0 && (listStarted.Load() == 0 ||
				listReleased.Load()-listStarted.Load() < scenario.delay.Nanoseconds() ||
				firstModelAt < listReleased.Load()) {
				t.Fatal("installed CLI started its model before the delayed original catalog was released")
			}
			t.Logf("actual installed Responses path=%v lite=%v topTools=%d inputTypes=%v catalog=%v calls=%v; controlled endpoint, no vendor-adoption claim",
				paths, liteHeaders, len(first.Tools), inputTypes, names, calls)
			if scenario.delay != 0 {
				t.Logf("device=%v catalog_delay=%s first_model_after_release=%s",
					scenario.device, scenario.delay, time.Duration(firstModelAt-listReleased.Load()))
			}
		})
	}
}
