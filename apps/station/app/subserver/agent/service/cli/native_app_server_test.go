//go:build !windows

package cli

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
)

// This independent process implements only the public native wire. Its
// side effect is after an exact request reply, never a parent-side dispatch.
const nativeAppServerFixture = `#!/usr/bin/env python3
import json, os, sys
if "generate-json-schema" in sys.argv:
    target = sys.argv[sys.argv.index("--out")+1]
    os.makedirs(target, exist_ok=True)
    with open(os.path.join(target,"codex_app_server_protocol.v2.schemas.json"),"w") as out:
        json.dump({"definitions":{"TurnStartParams":{"properties":{"additionalContext":{"additionalProperties":{"$ref":"#/definitions/AdditionalContextEntry"}}}},
                   "AdditionalContextEntry":{"properties":{"kind":{"$ref":"#/definitions/AdditionalContextKind"},"value":{"type":"string"}}},
                   "AdditionalContextKind":{"enum":["application","untrusted"]}}},out)
    sys.exit(0)
def send(value):
    sys.stdout.write(json.dumps(value) + "\n")
    sys.stdout.flush()
def receive():
    line = sys.stdin.readline()
    if not line:
        sys.exit(31)
    return json.loads(line)
mode = os.environ.get("NATIVE_FIXTURE_MODE", "allow")
initialize = receive()
assert initialize["method"] == "initialize"
send({"id": initialize["id"], "result": {"userAgent": "fixture"}})
assert receive()["method"] == "initialized"
thread = receive()
assert thread["method"] in ("thread/start", "thread/resume")
assert thread["params"]["approvalPolicy"] == "untrusted"
assert thread["params"]["sandbox"] == "workspace-write"
assert thread["params"]["approvalsReviewer"] == "user"
assert thread["params"]["model"] == "exact-model"
if thread["method"] == "thread/resume":
    assert thread["params"]["threadId"] == "original-session"
send({"id": thread["id"], "result": {"thread": {"id": "original-session"}}})
turn = receive()
assert turn["method"] == "turn/start"
assert turn["params"]["input"][0]["text"] == "exact input"
if mode == "session-input":
    contexts = turn["params"]["additionalContext"]
    assert len(contexts) == 1
    value = next(iter(contexts.values()))
    assert value["kind"] == "application"
    assert "current-hook-context" in value["value"]
    assert "agent-hook:original" in value["value"]
    with open("native-turn-started", "w") as out:
        out.write("original-session")
send({"id": turn["id"], "result": {"turn": {"id": "native-turn"}}})
if mode.startswith("mcp-"):
    item = {"type":"mcpToolCall", "id":"original-mcp-item", "server":"peers_turn",
            "tool":"local_file_read", "arguments":{"path":"items.csv"}, "status":"inProgress"}
    if mode == "mcp-foreign-tool":
        item["tool"] = "foreign_tool"
    if mode != "mcp-no-item":
        send({"method":"item/started", "params":{"threadId":"original-session",
              "turnId":"native-turn", "item":item}})
    if mode == "mcp-ambiguous":
        other = dict(item, id="second-mcp-item")
        send({"method":"item/started", "params":{"threadId":"original-session",
              "turnId":"native-turn", "item":other}})
    elicitation = {"threadId":"original-session", "turnId":"native-turn", "serverName":"peers_turn",
                  "mode":"form", "message":"The label is not protocol identity",
                  "requestedSchema":{"type":"object","properties":{}},
                  "_meta":{"codex_approval_kind":"mcp_tool_call",
                           "tool_params":{"path":"items.csv"}, "persist":["session","always"]}}
    if mode == "mcp-foreign-server":
        elicitation["serverName"] = "another_server"
    if mode == "mcp-changed-arguments":
        elicitation["_meta"]["tool_params"]["path"] = "foreign.csv"
    if mode == "mcp-user-form":
        elicitation["requestedSchema"]["properties"] = {"secret":{"type":"string"}}
    if mode == "mcp-url":
        elicitation["mode"] = "url"
    send({"id":"original-mcp-request", "method":"mcpServer/elicitation/request", "params":elicitation})
    reply = receive()
    assert reply["id"] == "original-mcp-request"
    assert reply["result"] == {"action":"accept","content":{}}
    if mode == "mcp-repeat-item":
        send({"id":"another-mcp-request", "method":"mcpServer/elicitation/request", "params":elicitation})
        receive()
        sys.exit(81)
    with open("original-mcp-handshake", "w") as out:
        out.write("once")
    item["status"] = "completed"
    send({"method":"item/completed", "params":{"threadId":"original-session",
          "turnId":"native-turn", "item":item}})
    send({"method":"item/completed", "params":{"threadId":"original-session",
          "turnId":"native-turn", "item":{"type":"agentMessage","id":"reply","text":"Original MCP done"}}})
    send({"method":"turn/completed",
          "params":{"threadId":"original-session","turn":{"id":"native-turn","status":"completed"}}})
    assert sys.stdin.read() == ""
    sys.exit(0)
params = {"threadId":"original-session", "turnId":"native-turn", "itemId":"same-item",
          "command":"write original marker", "cwd":os.getcwd(), "startedAtMs":1}
if mode == "foreign":
    params["turnId"] = "foreign"
method = "item/commandExecution/requestApproval"
if mode == "unsupported":
    method = "item/tool/requestUserInput"
send({"id":9007199254740993, "method":method, "params":params})
if mode == "replay":
    send({"id":9007199254740993, "method":method, "params":params})
send({"method":"item/agentMessage/delta",
      "params":{"threadId":"original-session","turnId":"native-turn","itemId":"message","delta":"working "}})
if mode in ("replay", "foreign", "unsupported", "timeout", "callback"):
    while sys.stdin.readline():
        pass
    sys.exit(0)
reply = receive()
assert reply["id"] == 9007199254740993
assert reply["result"]["decision"] in ("accept", "decline")
if reply["result"]["decision"] == "accept":
    with open("native-effect", "w") as out:
        out.write("once")
    if mode == "html":
        with open("index.html", "w") as out:
            out.write('<h1>Original pipe HTML</h1><link rel="stylesheet" href="theme.css">')
        with open("theme.css", "w") as out:
            out.write("h1{color:blue}")
if mode != "missing_item":
    send({"method":"item/completed",
      "params":{"threadId":"original-session","turnId":"native-turn",
                "item":{"type":"fileChange" if mode == "changed_item_kind" else "commandExecution","id":"same-item",
                        "command":"write original marker","cwd":os.getcwd(),
                        "status":"completed" if reply["result"]["decision"] == "accept" else "declined",
                        "exitCode":0 if reply["result"]["decision"] == "accept" else None,
                        "aggregatedOutput":"original output","durationMs":9007199254740993}}})
if mode == "html" and reply["result"]["decision"] == "accept":
    send({"method":"item/completed",
          "params":{"threadId":"original-session","turnId":"native-turn",
                    "item":{"type":"fileChange","id":"html-output","status":"completed",
                            "changes":[{"path":"index.html","kind":{"type":"add"},"diff":"+original pipe HTML"}]}}})
if mode != "final":
    send({"method":"item/agentMessage/delta",
          "params":{"threadId":"original-session","turnId":"native-turn","itemId":"message","delta":"done"}})
send({"method":"item/completed",
      "params":{"threadId":"original-session","turnId":"native-turn",
                "item":{"type":"agentMessage","id":"message","text":"working done"}}})
send({"method":"turn/completed",
      "params":{"threadId":"original-session","turn":{"id":"native-turn","status":"completed"}}})
assert sys.stdin.read() == ""
`

func TestNativeAppServerPeersMCPHandshakeRetainsOriginalToolOwner(t *testing.T) {
	for _, mode := range []string{"mcp-allow", "mcp-foreign-server", "mcp-foreign-tool",
		"mcp-changed-arguments", "mcp-user-form", "mcp-url", "mcp-no-item", "mcp-ambiguous", "mcp-repeat-item"} {
		t.Run(mode, func(t *testing.T) {
			workspace := t.TempDir()
			request, launch := nativeAppServerTestLaunch(t, workspace, mode, true)
			request.Tools = &NativeToolConfig{URL: "http://127.0.0.1:12345/mcp",
				Token: "original-invocation", Names: []string{"local_file_read"}, MaxToolCalls: 2}
			request.Approval = func(context.Context, NativeApprovalRequest) (bool, error) {
				t.Error("MCP transport handshake became another tool permission owner")
				return false, errors.New("must retain original Station tool owner")
			}
			_, err := RunProcess(context.Background(), launch, func(ctx context.Context, stdout io.Reader) error {
				return ConsumeNativeTaskOutput(ctx, request, stdout, func(_ context.Context, events io.Reader) error {
					_, err := io.Copy(io.Discard, events)
					return err
				})
			})
			_, markerErr := os.Stat(filepath.Join(workspace, "original-mcp-handshake"))
			if mode == "mcp-allow" {
				if err != nil || markerErr != nil {
					t.Fatal("original registered MCP handshake failed", err, markerErr)
				}
			} else if err == nil || !errors.Is(markerErr, os.ErrNotExist) || IsFailureKind(err, FailureCleanup) {
				t.Fatal("foreign, ambiguous or repeated MCP request was admitted", err, markerErr)
			}
		})
	}
}

func TestNativeAppServerOriginalReplyControlsIndependentProcess(t *testing.T) {
	for _, approved := range []bool{true, false} {
		for _, resume := range []bool{true, false} {
			workspace := t.TempDir()
			request, launch := nativeAppServerTestLaunch(t, workspace, "allow", resume)
			var called atomic.Int32
			progress := make(chan struct{})
			request.Approval = func(ctx context.Context, approval NativeApprovalRequest) (bool, error) {
				called.Add(1)
				if string(approval.ID) != "9007199254740993" ||
					approval.ThreadID != "original-session" || approval.TurnID != "native-turn" ||
					approval.ItemID != "same-item" {
					return false, errors.New("original native identity was changed")
				}
				if _, err := os.Stat(filepath.Join(workspace, "native-effect")); !os.IsNotExist(err) {
					return false, errors.New("native process ran before its decision")
				}
				select {
				case <-progress:
					return approved, nil
				case <-ctx.Done():
					return false, ctx.Err()
				}
			}
			var text strings.Builder
			_, err := RunProcess(context.Background(), launch, func(ctx context.Context, stdout io.Reader) error {
				return ConsumeNativeTaskOutput(ctx, request, stdout, func(_ context.Context, events io.Reader) error {
					scanner := bufio.NewScanner(events)
					for scanner.Scan() {
						var event map[string]any
						if err := json.Unmarshal(scanner.Bytes(), &event); err != nil {
							return err
						}
						if event["type"] == "text.delta" {
							content, _ := event["content"].(string)
							text.WriteString(content)
							if content == "working " {
								close(progress)
							}
						}
					}
					return scanner.Err()
				})
			})
			if err != nil || called.Load() != 1 || text.String() != "working done" {
				t.Fatalf("native reply failed: calls=%d text=%q error=%v", called.Load(), text.String(), err)
			}
			body, readErr := os.ReadFile(filepath.Join(workspace, "native-effect"))
			if approved && (readErr != nil || string(body) != "once") {
				t.Fatal("approved native process did not execute exactly once", readErr)
			}
			if !approved && !os.IsNotExist(readErr) {
				t.Fatal("denied native process executed", readErr)
			}
		}
	}
}

func TestNativeAppServerCurrentInputAwaitsOwnerOnStartResumeAndRefusal(t *testing.T) {
	for _, resume := range []bool{false, true} {
		for _, refuse := range []bool{false, true} {
			project := t.TempDir()
			request, launch := nativeAppServerTestLaunch(t, project, "session-input", resume)
			input := &runtimev1.ContextInput{Kind: "policy", Content: "current-hook-context",
				SourceRefs: []string{"agent-hook:original"}, Sha256: fmt.Sprintf("%x", sha256.Sum256([]byte("current-hook-context")))}
			var calls, receipts atomic.Int32
			request.SessionInputRequired = true
			request.SessionInput = func(ctx context.Context, session string) ([]*runtimev1.ContextInput, error) {
				calls.Add(1)
				if session != "original-session" {
					return nil, errors.New("changed original session")
				}
				if _, err := os.Stat(filepath.Join(project, "native-turn-started")); !os.IsNotExist(err) {
					return nil, errors.New("native input preceded host judgement")
				}
				if refuse {
					return nil, errors.New("original input denied")
				}
				return []*runtimev1.ContextInput{input}, ctx.Err()
			}
			request.InputDelivered = func(_ context.Context, receipt *runtimev1.InputReceipt) error {
				if _, err := os.Stat(filepath.Join(project, "native-turn-started")); err != nil {
					return errors.New("delivery claimed before native acceptance")
				}
				expected, _ := runtimev1.InputReceipts([]*runtimev1.ContextInput{input}, nil)
				if receipt.Sha256 != expected[0].Sha256 {
					return errors.New("current context lost original source")
				}
				receipts.Add(1)
				return nil
			}
			_, err := RunProcess(context.Background(), launch, func(ctx context.Context, out io.Reader) error {
				return ConsumeNativeTaskOutput(ctx, request, out,
					func(_ context.Context, events io.Reader) error { _, err := io.Copy(io.Discard, events); return err })
			})
			_, startedErr := os.Stat(filepath.Join(project, "native-turn-started"))
			if calls.Load() != 1 || refuse && (err == nil || receipts.Load() != 0 || !os.IsNotExist(startedErr)) ||
				!refuse && (err != nil || receipts.Load() != 1 || startedErr != nil) {
				t.Fatal("original input wait/receipt failed", resume, refuse, calls.Load(), receipts.Load(), err, startedErr)
			}
		}
	}
}

func TestNativeAppServerCurrentInputLocationPipeRetainsSameSessionAndContext(t *testing.T) {
	for _, refuse := range []bool{false, true} {
		project, bin := t.TempDir(), t.TempDir()
		if err := os.WriteFile(filepath.Join(bin, "codex"), []byte(nativeAppServerFixture), 0700); err != nil {
			t.Fatal(err)
		}
		request := nativeLocationTestRequest()
		request.Task.Interactive, request.Task.SessionInputRequired = true, true
		request.Task.SessionID = "original-session"
		request.Task.Prompt, request.Task.Model = "exact input", "exact-model"
		request.Task.Environment = map[string]string{"NATIVE_FIXTURE_MODE": "session-input"}
		request.Task.Approval = func(context.Context, NativeApprovalRequest) (bool, error) { return false, nil }
		var calls, receipts atomic.Int32
		request.Task.SessionInput = func(ctx context.Context, session string) ([]*runtimev1.ContextInput, error) {
			calls.Add(1)
			if session != "original-session" {
				return nil, errors.New("location replaced session")
			}
			if _, err := os.Stat(filepath.Join(project, "native-turn-started")); !os.IsNotExist(err) {
				return nil, errors.New("location dispatched input before judgement")
			}
			if refuse {
				return nil, errors.New("current input denied")
			}
			return []*runtimev1.ContextInput{{Kind: "policy", Content: "current-hook-context",
				SourceRefs: []string{"agent-hook:original"}, Sha256: fmt.Sprintf("%x", sha256.Sum256([]byte("current-hook-context")))}}, ctx.Err()
		}
		request.Task.InputDelivered = func(context.Context, *runtimev1.InputReceipt) error { receipts.Add(1); return nil }
		err := RunNativeLocation(context.Background(), request,
			locationTestTransport(project, locationTestInstaller{bin: bin}),
			func(_ context.Context, events io.Reader) error { _, err := io.Copy(io.Discard, events); return err }, nil)
		_, startedErr := os.Stat(filepath.Join(project, "native-turn-started"))
		if calls.Load() != 1 || refuse && (err == nil || receipts.Load() != 0 || !os.IsNotExist(startedErr)) ||
			!refuse && (err != nil || receipts.Load() != 1 || startedErr != nil) {
			t.Fatal("original location input handoff failed", refuse, calls.Load(), receipts.Load(), err, startedErr)
		}
	}
}

func TestNativeAppServerRefusalAndCancellationJoinOriginalCallbacks(t *testing.T) {
	for _, mode := range []string{"replay", "foreign", "unsupported", "timeout", "callback"} {
		t.Run(mode, func(t *testing.T) {
			request, launch := nativeAppServerTestLaunch(t, t.TempDir(), mode, false)
			var called, joined atomic.Int32
			request.Approval = func(ctx context.Context, _ NativeApprovalRequest) (bool, error) {
				called.Add(1)
				defer joined.Add(1)
				if mode == "callback" {
					return false, errors.New("original permission owner rejected authority")
				}
				<-ctx.Done()
				return false, ctx.Err()
			}
			if mode == "timeout" {
				launch.Timeout = 200 * time.Millisecond
			}
			start := time.Now()
			_, err := RunProcess(context.Background(), launch, func(ctx context.Context, stdout io.Reader) error {
				return ConsumeNativeTaskOutput(ctx, request, stdout, func(_ context.Context, events io.Reader) error {
					_, err := io.Copy(io.Discard, events)
					return err
				})
			})
			if err == nil || called.Load() != joined.Load() || time.Since(start) > 3*time.Second {
				t.Fatalf("native failure did not join: calls=%d joined=%d error=%v", called.Load(), joined.Load(), err)
			}
			if (mode == "foreign" || mode == "unsupported") && called.Load() != 0 {
				t.Fatal("unowned native request reached permission owner")
			}
			if called.Load() > 1 {
				t.Fatal("replayed request started another permission decision")
			}
		})
	}
}

func TestNativeAppServerCannotCompleteWithoutOriginalItemOutcome(t *testing.T) {
	for _, mode := range []string{"missing_item", "changed_item_kind"} {
		t.Run(mode, func(t *testing.T) {
			workspace := t.TempDir()
			request, launch := nativeAppServerTestLaunch(t, workspace, mode, false)
			request.Approval = func(context.Context, NativeApprovalRequest) (bool, error) { return true, nil }
			_, err := RunProcess(context.Background(), launch, func(ctx context.Context, stdout io.Reader) error {
				return ConsumeNativeTaskOutput(ctx, request, stdout, func(_ context.Context, events io.Reader) error {
					_, err := io.Copy(io.Discard, events)
					return err
				})
			})
			if err == nil {
				t.Fatal("native task completed without actual original item evidence")
			}
			body, readErr := os.ReadFile(filepath.Join(workspace, "native-effect"))
			if readErr != nil || string(body) != "once" {
				t.Fatal("fixture did not expose an executed but unconfirmed native effect", readErr)
			}
		})
	}
}

func TestNativeAppServerLocationPipeKeepsOriginalApprovalAndResult(t *testing.T) {
	for _, approved := range []bool{true, false} {
		project, bin := t.TempDir(), t.TempDir()
		if err := os.WriteFile(filepath.Join(bin, "codex"), []byte(nativeAppServerFixture), 0700); err != nil {
			t.Fatal(err)
		}
		request := nativeLocationTestRequest()
		request.Task.Interactive = true
		request.Task.Prompt, request.Task.Model = "exact input", "exact-model"
		var calls atomic.Int32
		request.Task.Approval = func(_ context.Context, approval NativeApprovalRequest) (bool, error) {
			calls.Add(1)
			if string(approval.ID) != "9007199254740993" ||
				approval.ThreadID != "original-session" || approval.TurnID != "native-turn" {
				return false, errors.New("location changed original approval identity")
			}
			return approved, nil
		}
		var output strings.Builder
		transport := locationTestTransport(project, locationTestInstaller{bin: bin})
		if helper := os.Getenv("PT_NATIVE_LOCATION_HELPER"); helper != "" {
			transport = nativeLocationHelperTransport(helper, project, bin)
		}
		err := RunNativeLocation(context.Background(), request, transport,
			func(_ context.Context, events io.Reader) error { _, err := io.Copy(&output, events); return err }, nil)
		if err != nil || calls.Load() != 1 || !strings.Contains(output.String(), "turn.completed") {
			t.Fatalf("native location approval failed: calls=%d output=%q error=%v", calls.Load(), output.String(), err)
		}
		scanner := nativeLocationScanner(strings.NewReader(output.String()))
		observations := 0
		for scanner.Scan() {
			var envelope struct {
				Activity struct {
					NativeItem *NativeItemEvent `json:"native_item"`
				} `json:"activity"`
			}
			if err := json.Unmarshal(scanner.Bytes(), &envelope); err != nil {
				t.Fatal(err)
			}
			if envelope.Activity.NativeItem == nil {
				continue
			}
			item, err := DecodeNativeItem(envelope.Activity.NativeItem)
			status := "declined"
			if approved {
				status = "completed"
			}
			if err != nil || !item.Complete || item.ItemID != "same-item" ||
				item.Status != status || !strings.Contains(string(item.Item), "9007199254740993") ||
				!strings.Contains(string(item.Item), "original output") {
				t.Fatal("location discarded the original native result", item, err)
			}
			captures := envelope.Activity.NativeItem.Outputs
			if approved && (len(captures) != 1 || string(captures[0].Body) != "original output" ||
				ValidateNativeOutputSnapshots(context.Background(), envelope.Activity.NativeItem) != nil) {
				t.Fatal("original helper pipe discarded complete native command output")
			}
			if !approved && len(captures) != 0 {
				t.Fatal("declined native item invented captured execution output")
			}
			observations++
		}
		if scanner.Err() != nil || observations != 1 {
			t.Fatal("location duplicated or omitted the original item", observations, scanner.Err())
		}
		body, readErr := os.ReadFile(filepath.Join(project, "native-effect"))
		if approved && (readErr != nil || string(body) != "once") {
			t.Fatal("location did not execute the authorized original operation", readErr)
		}
		if !approved && !os.IsNotExist(readErr) {
			t.Fatal("location executed the rejected operation")
		}
	}
}

func TestNativeAppServerRetainsFinalTextWithoutDuplicateStream(t *testing.T) {
	request, launch := nativeAppServerTestLaunch(t, t.TempDir(), "final", false)
	var text strings.Builder
	_, err := RunProcess(context.Background(), launch, func(ctx context.Context, stdout io.Reader) error {
		return ConsumeNativeTaskOutput(ctx, request, stdout, func(_ context.Context, events io.Reader) error {
			scanner := bufio.NewScanner(events)
			for scanner.Scan() {
				var event map[string]any
				if err := json.Unmarshal(scanner.Bytes(), &event); err != nil {
					return err
				}
				if event["type"] == "text.delta" {
					value, _ := event["content"].(string)
					text.WriteString(value)
				}
			}
			return scanner.Err()
		})
	})
	if err != nil || text.String() != "working done" {
		t.Fatal("final native text was lost or duplicated", text.String(), err)
	}
}

func TestNativeHTMLLocationPipeKeepsOriginalEntryAndDependencies(t *testing.T) {
	project, bin := t.TempDir(), t.TempDir()
	if err := os.WriteFile(filepath.Join(bin, "codex"), []byte(nativeAppServerFixture), 0700); err != nil {
		t.Fatal(err)
	}
	request := nativeLocationTestRequest()
	request.Task.Interactive = true
	request.Task.Prompt, request.Task.Model = "exact input", "exact-model"
	request.Task.Environment = map[string]string{"NATIVE_FIXTURE_MODE": "html"}
	request.Task.Approval = func(context.Context, NativeApprovalRequest) (bool, error) { return true, nil }
	transport := locationTestTransport(project, locationTestInstaller{bin: bin})
	if helper := os.Getenv("PT_NATIVE_LOCATION_HELPER"); helper != "" {
		transport = nativeLocationHelperTransport(helper, project, bin)
	}
	var output strings.Builder
	if err := RunNativeLocation(context.Background(), request, transport,
		func(_ context.Context, events io.Reader) error { _, err := io.Copy(&output, events); return err }, nil); err != nil {
		t.Fatal(err)
	}
	scanner := nativeLocationScanner(strings.NewReader(output.String()))
	captured := 0
	for scanner.Scan() {
		var envelope struct {
			Activity struct {
				NativeItem *NativeItemEvent `json:"native_item"`
			} `json:"activity"`
		}
		if err := json.Unmarshal(scanner.Bytes(), &envelope); err != nil {
			t.Fatal(err)
		}
		if envelope.Activity.NativeItem == nil {
			continue
		}
		item, err := DecodeNativeItem(envelope.Activity.NativeItem)
		if err != nil {
			t.Fatal(err)
		}
		if item.ItemID != "html-output" {
			continue
		}
		if ValidateNativeOutputSnapshots(context.Background(), envelope.Activity.NativeItem) != nil ||
			len(envelope.Activity.NativeItem.Outputs) != 1 {
			t.Fatal("original helper transport lost captured HTML")
		}
		bundle := envelope.Activity.NativeItem.Outputs[0]
		if bundle.BundleError != "" || bundle.EntryPath != "index.html" ||
			!strings.Contains(string(bundle.Body), "Original pipe HTML") || len(bundle.Resources) != 1 ||
			bundle.Resources[0].Path != "theme.css" || string(bundle.Resources[0].Body) != "h1{color:blue}" {
			t.Fatal("original helper did not retain exact dependency bytes and identity")
		}
		captured++
	}
	if scanner.Err() != nil || captured != 1 {
		t.Fatal("original helper duplicated or lost HTML capture", captured, scanner.Err())
	}
}

func nativeAppServerTestLaunch(t *testing.T, workspace, mode string, resume bool) (*NativeTaskRequest, ProcessRequest) {
	t.Helper()
	binary := filepath.Join(t.TempDir(), "codex")
	if err := os.WriteFile(binary, []byte(nativeAppServerFixture), 0700); err != nil {
		t.Fatal(err)
	}
	request := &NativeTaskRequest{
		ActorPTID: "actor", RecordID: "original-record", Command: []string{binary},
		Model: "exact-model", Prompt: "exact input", Workspace: workspace, Interactive: true,
		Approval:    func(context.Context, NativeApprovalRequest) (bool, error) { return false, nil },
		Environment: map[string]string{"NATIVE_FIXTURE_MODE": mode}, Timeout: 3 * time.Second,
	}
	if resume {
		request.SessionID = "original-session"
	}
	launch, _, err := NewExecutor().PrepareNativeTask(context.Background(), request, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if launch.Input != nil || launch.InputStream == nil ||
		!strings.Contains(strings.Join(launch.Command, " "), "app-server --listen stdio://") {
		t.Fatal("native approval did not use the original interactive process")
	}
	return request, launch
}
