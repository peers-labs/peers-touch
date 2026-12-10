package cli

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
)

func TestNativeToolsPreservesWireIdentityAndRefusesReplay(t *testing.T) {
	for _, test := range []struct {
		name, second, failure string
		maxCalls              int
	}{
		{name: "duplicate", second: `{"jsonrpc":"2.0","id":"original-call","method":"tools/call","params":{"name":"memory","arguments":{"action":"add"}}}`, failure: "duplicate", maxCalls: 2},
		{name: "disallowed", second: `{"jsonrpc":"2.0","id":"foreign","method":"tools/call","params":{"name":"shell","arguments":{}}}`, failure: "disallowed", maxCalls: 2},
		{name: "batch", second: `[{"jsonrpc":"2.0","id":"a","method":"tools/call","params":{"name":"memory","arguments":{}}},{"jsonrpc":"2.0","id":"b","method":"tools/call","params":{"name":"shell","arguments":{}}}]`, failure: "malformed", maxCalls: 2},
		{name: "null-id", second: `{"jsonrpc":"2.0","id":null,"method":"tools/call","params":{"name":"memory","arguments":{}}}`, failure: "ID is invalid", maxCalls: 2},
		{name: "limit", second: `{"jsonrpc":"2.0","id":"second","method":"tools/call","params":{"name":"memory","arguments":{}}}`, failure: "limit", maxCalls: 1},
	} {
		t.Run(test.name, func(t *testing.T) {
			calls := 0
			native, err := StartNativeTools(context.Background(), []*domain.ToolDefinition{{
				Name: "memory", JSONSchema: json.RawMessage(`{"type":"object"}`),
				Handler: func(context.Context, *domain.ToolCallMeta, json.RawMessage) (*domain.ToolResult, error) {
					t.Fatal("transport substituted its own handler")
					return nil, nil
				},
			}}, test.maxCalls, func(_ context.Context, id, name string, args json.RawMessage) (*domain.ToolResult, error) {
				calls++
				if id != "string:original-call" || name != "memory" || string(args) != `{"action":"add"}` {
					t.Errorf("wire identity or input changed: %q %q %s", id, name, args)
				}
				return &domain.ToolResult{Content: "original-owner-result"}, nil
			})
			if err != nil {
				t.Fatal(err)
			}
			post := func(body, token string) (int, []byte) {
				t.Helper()
				request, err := http.NewRequest(http.MethodPost, native.URL, bytes.NewBufferString(body))
				if err != nil {
					t.Fatal(err)
				}
				request.Header.Set("Content-Type", "application/json")
				request.Header.Set("Accept", "application/json, text/event-stream")
				request.Header.Set("Authorization", "Bearer "+token)
				response, err := http.DefaultClient.Do(request)
				if err != nil {
					t.Fatal(err)
				}
				defer response.Body.Close()
				output, err := io.ReadAll(response.Body)
				if err != nil {
					t.Fatal(err)
				}
				return response.StatusCode, output
			}
			if status, _ := post(`{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}`, "foreign-token"); status != http.StatusUnauthorized {
				t.Fatal("foreign token reached native tools")
			}
			if status, _ := post(`{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}`, native.Token); status != http.StatusOK {
				t.Fatal("native tool definitions unavailable")
			}
			status, output := post(`{"jsonrpc":"2.0","id":"original-call","method":"tools/call","params":{"name":"memory","arguments":{"action":"add"}}}`, native.Token)
			var response struct {
				ID     string `json:"id"`
				Result struct {
					Content []struct {
						Text string `json:"text"`
					} `json:"content"`
				} `json:"result"`
			}
			if status != http.StatusOK || json.Unmarshal(output, &response) != nil ||
				response.ID != "original-call" || len(response.Result.Content) != 1 ||
				response.Result.Content[0].Text != "original-owner-result" {
				t.Fatalf("MCP did not correlate the original result: %d %s", status, output)
			}
			if status, _ := post(test.second, native.Token); status != http.StatusBadRequest || calls != 1 {
				t.Fatalf("invalid native request repeated its side effect: status=%d calls=%d", status, calls)
			}
			if status, _ := post(`{"jsonrpc":"2.0","id":"after-failure","method":"tools/call","params":{"name":"memory","arguments":{"action":"add"}}}`, native.Token); status != http.StatusGone || calls != 1 {
				t.Fatalf("failed native channel accepted another write: status=%d calls=%d", status, calls)
			}
			if err := native.Close(context.Background()); err == nil || !strings.Contains(err.Error(), test.failure) {
				t.Fatalf("native refusal was hidden: %v", err)
			}
		})
	}
}

func nativeTestDefinitions() []*domain.ToolDefinition {
	return []*domain.ToolDefinition{{
		Name: "memory", JSONSchema: json.RawMessage(`{"type":"object","properties":{"action":{"type":"string"}}}`),
		Handler: func(context.Context, *domain.ToolCallMeta, json.RawMessage) (*domain.ToolResult, error) {
			return nil, errors.New("original dispatcher is required")
		},
	}}
}

func nativeTestPost(ctx context.Context, native *NativeTools, body string) (int, []byte, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, native.URL, bytes.NewBufferString(body))
	if err != nil {
		return 0, nil, err
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Accept", "application/json, text/event-stream")
	request.Header.Set("Authorization", "Bearer "+native.Token)
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		return 0, nil, err
	}
	defer response.Body.Close()
	output, err := io.ReadAll(response.Body)
	return response.StatusCode, output, err
}

func TestNativeToolsDrainsCancelledCallbacksBeforeOutcome(t *testing.T) {
	for _, cause := range []string{"close", "review-cancel", "deadline", "request-cancel", "mcp-cancel", "busy-request", "malformed-request"} {
		t.Run(cause, func(t *testing.T) {
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			if cause == "deadline" {
				ctx, cancel = context.WithTimeout(ctx, 500*time.Millisecond)
				defer cancel()
			}
			started, cancelled, release, finished := make(chan struct{}), make(chan struct{}), make(chan struct{}), make(chan struct{})
			var writes atomic.Int32
			native, err := StartNativeTools(ctx, nativeTestDefinitions(), 2,
				func(callCtx context.Context, _, _ string, _ json.RawMessage) (*domain.ToolResult, error) {
					if cause == "deadline" {
						if _, ok := callCtx.Deadline(); !ok {
							t.Error("SDK dispatch lost Review deadline")
						}
					}
					close(started)
					<-callCtx.Done()
					close(cancelled)
					<-release
					defer close(finished)
					if err := callCtx.Err(); err != nil {
						return nil, err
					}
					writes.Add(1)
					return &domain.ToolResult{Content: "late-write"}, nil
				})
			if err != nil {
				t.Fatal(err)
			}
			if status, _, err := nativeTestPost(context.Background(), native, `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}`); err != nil || status != 200 {
				t.Fatalf("discovery: %d %v", status, err)
			}
			requestCtx, stopRequest := context.WithCancel(context.Background())
			defer stopRequest()
			postDone := make(chan struct{})
			go func() {
				_, _, _ = nativeTestPost(requestCtx, native, `{"jsonrpc":"2.0","id":"blocked","method":"tools/call","params":{"name":"memory","arguments":{}}}`)
				close(postDone)
			}()
			select {
			case <-started:
			case <-time.After(time.Second):
				t.Fatal("callback was not admitted")
			}
			closeDone := make(chan error, 1)
			if cause == "close" {
				go func() { closeDone <- native.Close(context.Background()) }()
			} else {
				switch cause {
				case "review-cancel":
					cancel()
				case "request-cancel":
					stopRequest()
				case "mcp-cancel":
					if status, _, err := nativeTestPost(context.Background(), native, `{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":"blocked"}}`); err != nil || status != 202 {
						t.Errorf("cancellation POST was not admitted: %d %v", status, err)
					}
				case "busy-request", "malformed-request":
					body := `{"jsonrpc":"2.0","id":"overlap","method":"tools/call","params":{"name":"memory","arguments":{}}}`
					want := http.StatusTooManyRequests
					if cause == "malformed-request" {
						body, want = `{`, http.StatusBadRequest
					}
					if status, _, err := nativeTestPost(context.Background(), native, body); err != nil || status != want {
						t.Errorf("overlapping failure was not retained: %d %v", status, err)
					}
					if status, _, err := nativeTestPost(context.Background(), native, `{"jsonrpc":"2.0","id":"late","method":"tools/call","params":{"name":"memory","arguments":{}}}`); err != nil || status != http.StatusGone {
						t.Errorf("failed invocation still admits requests: %d %v", status, err)
					}
				}
			}
			select {
			case <-cancelled:
			case <-time.After(time.Second):
				close(release)
				t.Fatal("admitted callback did not observe cancellation")
			}
			if cause != "close" {
				go func() { closeDone <- native.Close(context.Background()) }()
			}
			select {
			case err := <-closeDone:
				t.Errorf("cleanup returned before dispatch drained: %v", err)
			case <-time.After(30 * time.Millisecond):
			}
			close(release)
			select {
			case err := <-closeDone:
				if err == nil {
					t.Error("cancelled dispatch became success")
				}
			case <-time.After(3 * time.Second):
				t.Fatal("cleanup did not join cancelled dispatch")
			}
			<-finished
			<-postDone
			if writes.Load() != 0 {
				t.Fatal("late side effect escaped Review cancellation")
			}
		})
	}
}

func TestNativeToolsRetainsSDKRejectionsAndFailedDiscovery(t *testing.T) {
	for _, test := range []struct {
		name, body string
		discover   bool
	}{
		{name: "bad-version", discover: true, body: `{"jsonrpc":"1.0","id":"bad","method":"tools/call","params":{"name":"memory","arguments":{}}}`},
		{name: "bad-sdk-params", discover: true, body: `{"jsonrpc":"2.0","id":"bad","method":"tools/call","params":{"_meta":42,"name":"memory","arguments":{}}}`},
		{name: "bad-discovery", body: `{"jsonrpc":"1.0","id":"bad","method":"tools/list","params":{}}`},
		{name: "bad-discovery-params", body: `{"jsonrpc":"2.0","id":"bad","method":"tools/list","params":{"cursor":42}}`},
	} {
		t.Run(test.name, func(t *testing.T) {
			var writes atomic.Int32
			native, err := StartNativeTools(context.Background(), nativeTestDefinitions(), 2,
				func(context.Context, string, string, json.RawMessage) (*domain.ToolResult, error) {
					writes.Add(1)
					return &domain.ToolResult{Content: "unexpected-write"}, nil
				})
			if err != nil {
				t.Fatal(err)
			}
			if test.discover {
				if status, _, err := nativeTestPost(context.Background(), native, `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}`); err != nil || status != 200 {
					t.Fatalf("discovery: %d %v", status, err)
				}
			}
			_, _, _ = nativeTestPost(context.Background(), native, test.body)
			native.mu.Lock()
			connected := native.connected
			native.mu.Unlock()
			if !test.discover && connected {
				t.Error("failed SDK discovery was marked connected")
			}
			if status, _, err := nativeTestPost(context.Background(), native, `{"jsonrpc":"2.0","id":"late","method":"tools/call","params":{"name":"memory","arguments":{}}}`); err != nil || status != http.StatusGone {
				t.Errorf("SDK rejection did not latch failure: %d %v", status, err)
			}
			if err := native.Close(context.Background()); err == nil || !strings.Contains(err.Error(), "protocol") || writes.Load() != 0 {
				t.Fatalf("ignored SDK rejection produced success or writes: %v %d", err, writes.Load())
			}
		})
	}
}

func TestNativeToolsNoncooperativeCallbackIsBoundedFailure(t *testing.T) {
	started, release, finished := make(chan struct{}), make(chan struct{}), make(chan struct{})
	native, err := StartNativeTools(context.Background(), nativeTestDefinitions(), 1,
		func(context.Context, string, string, json.RawMessage) (*domain.ToolResult, error) {
			close(started)
			<-release
			defer close(finished)
			return &domain.ToolResult{Content: "ignored-cancellation"}, nil
		})
	if err != nil {
		t.Fatal(err)
	}
	_, _, _ = nativeTestPost(context.Background(), native, `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}`)
	postDone := make(chan struct{})
	go func() {
		_, _, _ = nativeTestPost(context.Background(), native, `{"jsonrpc":"2.0","id":"blocked","method":"tools/call","params":{"name":"memory","arguments":{}}}`)
		close(postDone)
	}()
	<-started
	begin := time.Now()
	err = native.Close(context.Background())
	if err == nil || !strings.Contains(err.Error(), "callbacks did not stop") ||
		time.Since(begin) > defaultTerminationGrace+time.Second {
		t.Error("noncooperative callback became success or unbounded cleanup", err)
	}
	close(release)
	<-finished
	<-postDone
	if repeated := native.Close(context.Background()); repeated != err {
		t.Fatal("repeated close lost its original failed outcome")
	}
}

func TestNativeReviewSavedArgumentsCannotRelaxToolRestrictions(t *testing.T) {
	for _, flag := range []string{
		"--force", "--yolo", "--sandbox", "--sandbox=disabled", "-s", "-sread-only",
		"-y", "-qy", "-qsread-only", "-y=true", "-a", "-qa",
		"--ask-for-approval", "--search", "--disabled-tool",
		"--dangerously-bypass-approvals-and-sandbox", "--dangerously-bypass-hook-trust", "--full-auto",
		"--dangerously-skip-permissions", "--allow-dangerously-skip-permissions",
		"--permission-mode", "--tools", "--allowedTools", "--allowed-tool",
		"--disallowedTools", "--disallowed-tool", "--approve-mcps", "--trust",
		"--enable", "--disable", "--mcp-config",
	} {
		t.Run(flag, func(t *testing.T) {
			if err := ValidateNativeReviewArgs([]string{flag}); err == nil {
				t.Fatal("saved argument could override Runtime Review permissions")
			}
		})
	}
	if err := ValidateNativeReviewArgs([]string{"--quiet"}); err != nil {
		t.Fatal("non-permission startup setting was rejected", err)
	}
}

func TestNativeReviewUnverifiedCLICannotLaunch(t *testing.T) {
	for _, program := range []string{"codex", "claude", "cursor-agent", "opencode", "traecli"} {
		t.Run(program, func(t *testing.T) {
			root := t.TempDir()
			marker := filepath.Join(root, "unexpected-launch")
			binary := writeExecutable(t, root, program, `#!/bin/sh
if [ "$1" = "--version" ]; then printf '%s\n' 'traecli 0.213.2'; exit 0; fi
printf '%s' launched > "$PEERS_TEST_LAUNCH"
`)
			executor := NewExecutor()
			admissions := 0
			_, _, err := executor.PrepareNativeTask(context.Background(), &NativeTaskRequest{
				ActorPTID: "actor", RecordID: "record", Model: "native-model", Command: []string{binary},
				Environment:  map[string]string{"PEERS_TEST_LAUNCH": marker},
				Review:       &NativeReviewConfig{URL: "http://127.0.0.1:1/mcp", Token: "test-token"},
				BeforeLaunch: func(context.Context) error { admissions++; return nil },
				Prompt:       "review evidence",
			}, root)
			if err == nil || !strings.Contains(err.Error(), "verified") || admissions != 0 {
				t.Fatalf("unverified native Review launched or charged budget: %v admissions=%d", err, admissions)
			}
			if _, err := os.Stat(marker); !errors.Is(err, os.ErrNotExist) {
				t.Fatal("unverified native Review executed the task")
			}
		})
	}
}

func TestNativeToolsNumericCancellationAndReplay(t *testing.T) {
	t.Run("negative-zero-cancellation", func(t *testing.T) {
		started, cancelled, release := make(chan struct{}), make(chan struct{}), make(chan struct{})
		var writes atomic.Int32
		native, err := StartNativeTools(context.Background(), nativeTestDefinitions(), 2,
			func(ctx context.Context, _ string, _ string, _ json.RawMessage) (*domain.ToolResult, error) {
				close(started)
				select {
				case <-ctx.Done():
					close(cancelled)
					<-release
					return nil, ctx.Err()
				case <-release:
					writes.Add(1)
					return &domain.ToolResult{Content: "late-write"}, nil
				}
			})
		if err != nil {
			t.Fatal(err)
		}
		_, _, _ = nativeTestPost(context.Background(), native, `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}`)
		done := make(chan struct{})
		go func() {
			_, _, _ = nativeTestPost(context.Background(), native, `{"jsonrpc":"2.0","id":-0,"method":"tools/call","params":{"name":"memory","arguments":{}}}`)
			close(done)
		}()
		<-started
		if status, _, err := nativeTestPost(context.Background(), native, `{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":0}}`); err != nil || status != 202 {
			t.Errorf("numeric cancellation acknowledgement: %d %v", status, err)
		}
		select {
		case <-cancelled:
		case <-time.After(100 * time.Millisecond):
			t.Error("SDK-equivalent numeric cancellation did not stop original request")
		}
		close(release)
		<-done
		if err := native.Close(context.Background()); err == nil || writes.Load() != 0 {
			t.Errorf("numeric cancellation allowed late writes or successful Review: %v writes=%d", err, writes.Load())
		}
	})
	for _, first := range []string{"-0", "0"} {
		t.Run("equivalent-replay-"+first, func(t *testing.T) {
			var writes atomic.Int32
			native, err := StartNativeTools(context.Background(), nativeTestDefinitions(), 2,
				func(context.Context, string, string, json.RawMessage) (*domain.ToolResult, error) {
					writes.Add(1)
					return &domain.ToolResult{Content: "original-result"}, nil
				})
			if err != nil {
				t.Fatal(err)
			}
			_, _, _ = nativeTestPost(context.Background(), native, `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}`)
			call := func(id string) (int, []byte, error) {
				return nativeTestPost(context.Background(), native, fmt.Sprintf(`{"jsonrpc":"2.0","id":%s,"method":"tools/call","params":{"name":"memory","arguments":{}}}`, id))
			}
			if status, output, err := call(first); status != 200 || err != nil {
				t.Errorf("initial numeric request: %d %s %v", status, output, err)
			}
			next := "-0"
			if first == "-0" {
				next = "0"
			}
			if status, _, err := call(next); status != 400 || err != nil {
				t.Errorf("SDK-equivalent numeric replay admitted: %d %v", status, err)
			}
			if err := native.Close(context.Background()); err == nil || writes.Load() != 1 {
				t.Errorf("numeric replay dispatched twice: %v writes=%d", err, writes.Load())
			}
		})
	}
	for _, id := range []string{"9007199254740993", "-9007199254740993", "9223372036854775807"} {
		t.Run("lossy-id-"+id, func(t *testing.T) {
			var writes atomic.Int32
			native, err := StartNativeTools(context.Background(), nativeTestDefinitions(), 1,
				func(context.Context, string, string, json.RawMessage) (*domain.ToolResult, error) {
					writes.Add(1)
					return &domain.ToolResult{Content: "unexpected-write"}, nil
				})
			if err != nil {
				t.Fatal(err)
			}
			_, _, _ = nativeTestPost(context.Background(), native, `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}`)
			status, _, err := nativeTestPost(context.Background(), native, fmt.Sprintf(`{"jsonrpc":"2.0","id":%s,"method":"tools/call","params":{"name":"memory","arguments":{}}}`, id))
			if status != 400 || err != nil {
				t.Errorf("lossy SDK numeric identity admitted: %d %v", status, err)
			}
			if err := native.Close(context.Background()); err == nil || writes.Load() != 0 {
				t.Errorf("lossy SDK numeric identity reached owner: %v writes=%d", err, writes.Load())
			}
		})
	}
}

func TestNativeReviewPromptRetainsEmptyAssistantToolEvidence(t *testing.T) {
	messages := []domain.Message{
		{Role: domain.MessageRoleAssistant, ToolCallsJSON: json.RawMessage(`[{"id":"completed-call","name":"shell","arguments":"{}"}]`)},
		{Role: domain.MessageRoleTool, Content: "completed-result", MetadataJSON: json.RawMessage(`{"tool_call_id":"completed-call"}`)},
	}
	prompt, err := BuildReviewPrompt("review", messages)
	if err != nil || !strings.Contains(prompt, "completed-call") || !strings.Contains(prompt, "completed-result") {
		t.Fatalf("native review lost original evidence: %s %v", prompt, err)
	}
}

func TestNativeReviewPromptRequestsCurrentTaskAfterCompletedHistory(t *testing.T) {
	history := "Do not run tools in this response; reply only with Noted."
	messages := []domain.Message{
		{Role: domain.MessageRoleUser, Content: history},
		{Role: domain.MessageRoleAssistant, Content: "Noted."},
	}
	for _, system := range []string{"", "Current Review task: save valuable information."} {
		prompt, err := BuildReviewPrompt(system, messages)
		body, marshalErr := json.Marshal(messages)
		if err != nil || marshalErr != nil {
			t.Fatal(err, marshalErr)
		}
		_, request, found := strings.Cut(prompt, string(body))
		if !found || !strings.Contains(request, "Now carry out the current Review task") ||
			!strings.Contains(request, "finish without tool calls when nothing is worth saving") ||
			!strings.Contains(request, "A written summary is not a saved Memory or Skill") {
			t.Fatal("completed history has no current Review request after its unchanged evidence")
		}
	}
}
