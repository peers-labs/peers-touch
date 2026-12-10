//go:build !windows

package cli

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
)

const nativeHookTrustFixture = `
hooks = receive()
assert hooks["method"] == "hooks/list"
assert hooks["params"] == {"cwds":[os.getcwd()]}
hash_value = "sha256:" + "a" * 64
key = "/<session-flags>/config.toml:pre_tool_use:0:0"
hook = {"key":key, "eventName":"preToolUse", "handlerType":"mcpTool",
        "server":"peers_turn", "tool":"peers_agent_hook",
        "sourcePath":"/<session-flags>/config.toml", "source":"sessionFlags",
        "currentHash":hash_value, "trustStatus":"untrusted", "enabled":True,
        "isManaged":False, "timeoutSec":120, "displayOrder":0}
def inventory():
    return {"data":[{"cwd":os.getcwd(), "hooks":[hook], "errors":[]}]}
send({"id":hooks["id"], "result":inventory()})
trust = receive()
assert trust["method"] == "config/batchWrite"
assert trust["params"] == {"edits":[{"keyPath":"hooks.state", "mergeStrategy":"upsert",
                                     "value":{key:{"trusted_hash":hash_value}}}],
                          "reloadUserConfig":True}
if mode == "trust_write_failure":
    send({"id":trust["id"], "error":{"code":-32602,"message":"refused"}})
else:
    send({"id":trust["id"], "result":{"version":"original-version"}})
verified = receive()
assert verified["method"] == "hooks/list"
hook["trustStatus"] = "trusted"
if mode == "trust_hash_changed":
    hook["currentHash"] = "sha256:" + "b" * 64
elif mode == "trust_not_confirmed":
    hook["trustStatus"] = "untrusted"
elif mode == "trust_source_changed":
    hook["source"] = "project"
send({"id":verified["id"], "result":inventory()})
`

func TestNativeHookAppServerTrustPrecedesOriginalThread(t *testing.T) {
	for _, mode := range []string{"allow", "trust_write_failure", "trust_hash_changed",
		"trust_not_confirmed", "trust_source_changed"} {
		t.Run(mode, func(t *testing.T) {
			project := t.TempDir()
			request, launch := nativeAppServerTestLaunch(t, project, mode, false)
			request.Tools = &NativeToolConfig{URL: "http://127.0.0.1:1/mcp", Token: "fixture",
				Hooks: nativeHookTestConfig()}
			body := strings.Replace(nativeAppServerFixture,
				`assert receive()["method"] == "initialized"`,
				`assert receive()["method"] == "initialized"`+"\n"+nativeHookTrustFixture, 1)
			if err := os.WriteFile(launch.Command[0], []byte(body), 0700); err != nil {
				t.Fatal(err)
			}
			var calls atomic.Int32
			request.Approval = func(context.Context, NativeApprovalRequest) (bool, error) {
				calls.Add(1)
				return true, nil
			}
			_, err := RunProcess(context.Background(), launch, func(ctx context.Context, stdout io.Reader) error {
				return ConsumeNativeTaskOutput(ctx, request, stdout, func(_ context.Context, events io.Reader) error {
					_, err := io.Copy(io.Discard, events)
					return err
				})
			})
			_, effect := os.Stat(filepath.Join(project, "native-effect"))
			if mode == "allow" {
				if err != nil || calls.Load() != 1 || effect != nil {
					t.Fatal("confirmed native trust did not reach the original thread/approval", err, effect)
				}
			} else if err == nil || calls.Load() != 0 || !os.IsNotExist(effect) {
				t.Fatal("unconfirmed native trust reached original execution", err, effect, calls.Load())
			}
		})
	}
}

var nativeHookPreflightReached = errors.New("native Hook exact trust verified before thread creation")

type nativeHookPreflightWriter struct {
	writer  io.Writer
	reached *atomic.Bool
}

func (w *nativeHookPreflightWriter) Write(body []byte) (int, error) {
	var message nativeRPCMessage
	if json.Unmarshal(body, &message) == nil && message.Method == "thread/start" {
		w.reached.Store(true)
		// Stop at the proving boundary. No thread, prompt, credentials or
		// model request is sent; the original process owner joins cleanup.
		return 0, nativeHookPreflightReached
	}
	return w.writer.Write(body)
}

func TestNativeHookInstalledExactTrustThroughOriginalProcess(t *testing.T) {
	binary := os.Getenv("PT_NATIVE_HOOK_TRUST_BINARY")
	if binary == "" {
		t.Skip("requires an explicitly selected installed traecli 0.213.1; no model or account")
	}
	if !filepath.IsAbs(binary) || filepath.Base(binary) != "traecli" {
		t.Fatal("native trust proof requires an exact installed binary")
	}
	project := t.TempDir()
	home, err := NativeLocationHome(project, "runtime-home-0123456789abcdef0123456789abcdef")
	if err != nil {
		t.Fatal(err)
	}
	request := &NativeTaskRequest{
		ActorPTID: "native-hook-private-proof", RecordID: "native-hook-original-record",
		AgentID: "native-hook-agent", ConversationID: "native-hook-conversation",
		Command: []string{binary}, Workspace: project, Interactive: true, Timeout: 20 * time.Second,
		InputsPrepared: true, SessionInputRequired: true,
		SessionInput: func(context.Context, string) ([]*runtimev1.ContextInput, error) {
			return nil, errors.New("trust proof cannot create a native session")
		},
		Approval: func(context.Context, NativeApprovalRequest) (bool, error) {
			return false, errors.New("account-free trust proof cannot reach native approval")
		},
		Tools: &NativeToolConfig{URL: "http://127.0.0.1:1/mcp", Token: "private-proof",
			Hooks: nativeHookTestConfig()},
	}
	request.Recovery, err = NewNativeRecoveryTicket(request.ActorPTID, request.AgentID,
		request.ConversationID, "native-hook-attempt", filepath.Base(home), "native-hook-location")
	if err != nil {
		t.Fatal(err)
	}
	recovery, err := AcquireNativeRecovery(context.Background(), home, request.Recovery, "")
	if err != nil {
		t.Fatal(err)
	}
	defer recovery.Close()
	launch, adapter, err := NewExecutor().PrepareNativeTask(context.Background(), request, home)
	if err != nil {
		t.Fatal("native private launch preparation failed", err)
	}
	launch, err = recovery.Bind(launch, adapter)
	if err != nil {
		t.Fatal("native original recovery binding failed", err)
	}
	var reached atomic.Bool
	produce := launch.InputStream
	launch.InputStream = func(ctx context.Context, writer io.Writer) error {
		return produce(ctx, &nativeHookPreflightWriter{writer: writer, reached: &reached})
	}
	_, err = RunProcess(context.Background(), launch, func(ctx context.Context, stdout io.Reader) error {
		return ConsumeNativeTaskOutput(ctx, request, stdout, func(_ context.Context, events io.Reader) error {
			_, err := io.Copy(io.Discard, events)
			return err
		})
	})
	if !reached.Load() || err == nil || IsFailureKind(err, FailureCleanup) {
		t.Fatal("installed native exact trust or process cleanup was not proven", reached.Load(), err)
	}
	if err := recovery.Finish(err); err != nil {
		t.Fatal("native original recovery completion failed", err)
	}
	t.Log("installed CLI exact hash trusted and read back through original PrepareNativeTask/recovery/RunProcess; no thread/model sent; original daemon cleanup joined")
}

func TestNativeHookInstalledLocationRecoveryReachesOriginalSession(t *testing.T) {
	binary, helper := os.Getenv("PT_NATIVE_HOOK_TRUST_BINARY"), os.Getenv("PT_NATIVE_LOCATION_HELPER")
	if binary == "" || helper == "" {
		t.Skip("requires the selected installed TRAE and current-source native location helper")
	}
	if !filepath.IsAbs(binary) || filepath.Base(binary) != "traecli" || !filepath.IsAbs(helper) {
		t.Fatal("native location proof requires exact installed binary and helper paths")
	}
	model := os.Getenv("PT_NATIVE_HOOK_MODEL_ID")
	if model == "" || model != strings.TrimSpace(model) || len(model) > 256 || strings.ContainsAny(model, "\x00\r\n") {
		t.Fatal("installed session proof requires an explicitly selected current native model ID")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	accountRef := os.Getenv("PT_NATIVE_HOOK_ACCOUNT_FILES_FILE")
	if !filepath.IsAbs(accountRef) {
		t.Skip("requires the original native account file-reference fixture")
	}
	body, err := os.ReadFile(accountRef)
	if err != nil {
		t.Fatal("original account fixture is unavailable")
	}
	var references []struct {
		Path   string `json:"path"`
		Source string `json:"source"`
	}
	if json.Unmarshal(body, &references) != nil || len(references) == 0 || len(references) > 16 {
		t.Fatal("original account fixture is invalid")
	}
	var files []NativeAccountFile
	for _, reference := range references {
		if !filepath.IsAbs(reference.Source) {
			t.Fatal("original account source is not absolute")
		}
		file, err := os.Open(reference.Source)
		if err != nil {
			t.Fatal("original account source is unavailable")
		}
		content, readErr := io.ReadAll(io.LimitReader(file, 1<<20+1))
		closeErr := file.Close()
		if readErr != nil || closeErr != nil || len(content) > 1<<20 {
			t.Fatal("original account source exceeds its bound or is unreadable")
		}
		files = append(files, NativeAccountFile{Path: reference.Path, Content: content})
	}
	paths := NativeAccountPaths("trae-cli")
	if err := ValidateNativeAccountFiles(paths, files); err != nil {
		t.Fatal("original account source is outside the selected adapter")
	}
	config := nativeHookTestConfig()
	channel, err := StartNativeTaskToolsWithHooks(ctx, nil, 0, nil, &NativeHookChannel{
		Config: config,
		Handler: func(context.Context, *runtimev1.NativeHookRequest) (*runtimev1.NativeHookDecision, error) {
			return nil, errors.New("session-only proof cannot execute a native tool")
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer channel.Close(context.Background())
	project := t.TempDir()
	request := nativeLocationTestRequest()
	request.Task.Command = []string{filepath.Base(binary)}
	request.Task.Interactive, request.Task.InputsPrepared = true, true
	request.Task.SessionInputRequired = true
	request.Task.Timeout = 20 * time.Second
	request.Task.Model = model
	request.Task.AccountPaths, request.Task.AccountFiles = paths, files
	request.Task.AccountUpdated = func(_ context.Context, refreshed []NativeAccountFile) error {
		return ValidateNativeAccountFiles(paths, refreshed)
	}
	request.Task.Tools = &NativeToolConfig{URL: channel.URL, Token: channel.Token, Hooks: config}
	request.Task.Approval = func(context.Context, NativeApprovalRequest) (bool, error) {
		return false, errors.New("session-only proof cannot grant native tool permission")
	}
	var observed atomic.Int32
	request.Task.SessionInput = func(context.Context, string) ([]*runtimev1.ContextInput, error) {
		observed.Add(1)
		return nil, errors.New("original session input denied before any model or tool")
	}
	request.Task.Recovery, err = NewNativeRecoveryTicket(request.Task.ActorPTID, request.Task.AgentID,
		request.Task.ConversationID, "native-location-attempt", request.HomeRef, "native-location")
	if err != nil {
		t.Fatal(err)
	}
	t.Run("original-process", func(t *testing.T) {
		direct := *request.Task
		direct.Workspace = project
		var inputObserved atomic.Int32
		direct.SessionInput = func(context.Context, string) ([]*runtimev1.ContextInput, error) {
			inputObserved.Add(1)
			return nil, errors.New("original session input denied before any model or tool")
		}
		direct.Recovery, err = NewNativeRecoveryTicket(direct.ActorPTID, direct.AgentID,
			direct.ConversationID, "native-direct-attempt", request.HomeRef, "native-location")
		if err != nil {
			t.Fatal(err)
		}
		home, err := NativeLocationHome(project, request.HomeRef)
		if err != nil {
			t.Fatal(err)
		}
		recovery, err := AcquireNativeRecovery(ctx, home, direct.Recovery, "")
		if err != nil {
			t.Fatal(err)
		}
		defer recovery.Close()
		launch, adapter, err := NewExecutor().PrepareNativeTask(ctx, &direct, home)
		if err != nil {
			t.Fatal("original native preparation failed", err)
		}
		launch, err = recovery.Bind(launch, adapter)
		if err != nil {
			t.Fatal("original native recovery bind failed", err)
		}
		var wire bytes.Buffer
		_, err = RunProcess(ctx, launch, func(ctx context.Context, stdout io.Reader) error {
			return ConsumeNativeTaskOutput(ctx, &direct, io.TeeReader(stdout, &wire), func(_ context.Context, events io.Reader) error {
				_, err := io.Copy(io.Discard, events)
				return err
			})
		})
		if inputObserved.Load() != 1 || err == nil || IsFailureKind(err, FailureCleanup) {
			scanner := nativeLocationScanner(&wire)
			for scanner.Scan() {
				var message nativeRPCMessage
				var failure struct {
					Code    int    `json:"code"`
					Message string `json:"message"`
				}
				if json.Unmarshal(scanner.Bytes(), &message) != nil ||
					json.Unmarshal(message.Error, &failure) != nil {
					continue
				}
				var terms []string
				for _, term := range []string{"model", "provider", "auth", "sandbox", "directory", "mcp",
					"config", "login", "trust", "key", "unsupported", "account", "thread", "timeout",
					"session", "source", "vscode", "visible", "available", "allowed", "unknown", "invalid"} {
					if strings.Contains(strings.ToLower(failure.Message), term) {
						terms = append(terms, term)
					}
				}
				t.Logf("native initialization error code=%d categories=%v", failure.Code, terms)
			}
			t.Fatalf("original native session initialization failed: observed=%d error=%v cause=%v",
				inputObserved.Load(), err, errors.Unwrap(err))
		}
		if err := recovery.Finish(err); err != nil {
			t.Fatal("original native recovery completion failed", err)
		}
	})
	var started atomic.Int32
	err = RunNativeLocation(ctx, request, nativeLocationHelperTransport(helper, project, filepath.Dir(binary)),
		func(_ context.Context, output io.Reader) error {
			_, err := io.Copy(io.Discard, output)
			return err
		}, func() { started.Add(1) })
	if observed.Load() != 1 || err == nil || IsFailureKind(err, FailureCleanup) {
		t.Fatalf("installed location did not reach and retain the original session refusal: started=%d observed=%d error=%v cause=%v",
			started.Load(), observed.Load(), err, errors.Unwrap(err))
	}
	t.Log("installed CLI reached original session input through helper/recovery/MCP; no model or native tool admitted")
}
