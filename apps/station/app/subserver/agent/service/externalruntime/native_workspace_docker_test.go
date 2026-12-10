//go:build linux

package externalruntime

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/internal/sandboxprov"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/sandbox"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

// This explicitly enabled check uses real Docker, the original HTTP duplex,
// persistent Allocator and native Manager. Only the vendor executable is a
// fixture; it is not a live-model or client Acceptance.
type nativeDockerClient struct {
	*sandbox.HTTPClient
	backend    *sandboxprov.OCICLIBBackend
	allocation sandboxprov.AllocRequest
}

func (client nativeDockerClient) Probe(context.Context) (bool, string, string, error) {
	available, reason := client.backend.Probe()
	return available, client.backend.Kind(), reason, nil
}
func (client nativeDockerClient) EnsureAllocated(_ context.Context, ref, image, volume string) (string, error) {
	request := client.allocation
	if request.SandboxRef != ref || request.ImageRef != image {
		return "", fmt.Errorf("fixture allocation identity changed")
	}
	request.VolumeRef = volume
	handle, err := client.backend.Allocate(request)
	if err != nil {
		return "", err
	}
	return handle.VolumeRef, nil
}

type nativeDockerWorkspace struct {
	*sandbox.ToolRunner
}

func (owner nativeDockerWorkspace) RunWorkspaceStream(ctx context.Context, actor, agent string,
	placement *model.ExecutionPlacement, call sandbox.ExecCall, input sandbox.StreamInput, sink sandbox.StreamSink,
) (*sandbox.ExecOutcome, error) {
	call.Env = []string{"PATH=/workspace/test-bin:/usr/local/bin:/usr/bin:/bin"}
	return owner.ToolRunner.RunWorkspaceStream(ctx, actor, agent, placement, call, input, sink)
}

func TestNativeWorkspaceDockerOriginalManagerRunsAndCleansActualLocation(t *testing.T) {
	nativeWorkspaceDockerOriginalManager(t, false, false)
}

func TestNativeWorkspaceDockerOriginalToolsAndReview(t *testing.T) {
	if os.Getenv("PT_NATIVE_LOCATION_DOCKER_TOOL_FIXTURE") == "" {
		t.Skip("explicit standalone native tool fixture is required")
	}
	nativeWorkspaceDockerOriginalManager(t, true, false)
}

func TestNativeWorkspaceDockerRecoversKilledOriginalHelper(t *testing.T) {
	nativeWorkspaceDockerOriginalManager(t, false, true)
}

func nativeWorkspaceDockerOriginalManager(t *testing.T, withTools, withRecovery bool) {
	t.Helper()
	image := os.Getenv("PT_NATIVE_LOCATION_DOCKER_IMAGE")
	if image == "" {
		t.Skip("explicit current-source sandbox image digest is required")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 40*time.Second)
	defer cancel()
	ref := fmt.Sprintf("native-location-%d", time.Now().UnixNano())
	backend := sandboxprov.NewOCICLIBBackend(sandboxprov.Policy{AllowedImageIDs: []string{image}})
	allocation := sandboxprov.AllocRequest{SandboxRef: ref, ActorPTID: "actor", ImageRef: image,
		Security: sandboxprov.SecuritySpec{NonRoot: true, NoNewPrivileges: true, ReadOnlyRootfs: true,
			DropCapabilities: []string{"ALL"}, RunUID: 10001, RunGID: 10001, WorkspaceMountTarget: "/workspace",
			Quota: sandboxprov.Quota{MemoryBytes: 256 * 1024 * 1024, PidsLimit: 128}}}
	handle, err := backend.Allocate(allocation)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := backend.Release(ref, handle.VolumeRef, false); err != nil {
			t.Error(err)
		}
	}()
	script := `#!/bin/sh
set -eu
cat > /workspace/received
cat /workspace/AGENTS.md > /workspace/read-rule
cat "$CODEX_HOME/auth.json" > /workspace/read-account
printf '%s' "$PWD" > /workspace/read-cwd
printf '%s' "$HOME" > /workspace/read-home
printf '%s\n' '{"type":"thread.started","thread_id":"actual-container-session"}'
printf '%s\n' '{"type":"text.delta","content":"actual container project"}' '{"type":"turn.completed"}'
`
	if withRecovery {
		script = `#!/bin/sh
set -eu
if [ "${1:-}" = app-server ]; then
  printf '%s' "$TRAECLI_HOME" > original-daemon-stopped
  exit 0
fi
cat >/dev/null
setsid sleep 60 >/dev/null 2>&1 &
printf '%s %s' "$$" "$!" > /workspace/original-native-pids
printf '%s\n' '{"type":"thread.started","thread_id":"interrupted-original-session"}'
kill -KILL "$PPID"
exec sleep 60
`
	}
	out, err := backend.Exec(ctx, sandboxprov.ExecRequest{SandboxRef: ref, Command: "sh", Cwd: "/workspace",
		Args:  []string{"-c", `mkdir -p test-bin; cat > test-bin/codex; chmod 700 test-bin/codex; printf 'original project rules' > AGENTS.md`},
		Stdin: []byte(script), MaxOutputBytes: 4096})
	if err != nil || out.ExitCode != 0 {
		t.Fatalf("fixture preparation failed: %+v %v", out, err)
	}
	if withTools {
		body, err := os.ReadFile(os.Getenv("PT_NATIVE_LOCATION_DOCKER_TOOL_FIXTURE"))
		if err != nil {
			t.Fatal(err)
		}
		out, err = backend.Exec(ctx, sandboxprov.ExecRequest{SandboxRef: ref, Command: "sh", Cwd: "/workspace",
			Args: []string{"-c", "cat > test-bin/traecli; chmod 700 test-bin/traecli"}, Stdin: body, MaxOutputBytes: 4096})
		if err != nil || out.ExitCode != 0 {
			t.Fatalf("standalone tool fixture could not be installed: %+v %v", out, err)
		}
	}
	if withRecovery {
		out, err = backend.Exec(ctx, sandboxprov.ExecRequest{SandboxRef: ref, Command: "sh", Cwd: "/workspace",
			Args: []string{"-c", "cp test-bin/codex test-bin/traecli"}, MaxOutputBytes: 4096})
		if err != nil || out.ExitCode != 0 {
			t.Fatal("native recovery fixture installation failed", err)
		}
	}
	srv := httptest.NewServer(sandboxprov.ExecStreamHandler(backend))
	defer srv.Close()
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "allocation.db")), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&persistence.AgentWorkspaceSandbox{}); err != nil {
		t.Fatal(err)
	}
	store := sandbox.NewGormStore(db)
	allocator := sandbox.NewAllocator(store, sandbox.Quota{MaxActivePerActor: 1}, func() string { return ref }, nil)
	if _, err := allocator.Allocate(ctx, sandbox.AllocateInput{ActorPTID: "actor", AgentID: "agent",
		WorkspaceRoot: "/workspace", ImageRef: image, BackendKind: "oci_linux"}); err != nil {
		t.Fatal(err)
	}
	if _, err := allocator.MarkAllocated(ctx, ref, handle.VolumeRef); err != nil {
		t.Fatal(err)
	}
	client := nativeDockerClient{HTTPClient: sandbox.NewHTTPClient(srv.URL, time.Minute), backend: backend, allocation: allocation}
	runner := sandbox.NewToolRunner(sandbox.NewExecutor(sandbox.ExecutorConfig{Allocator: allocator, Client: client, DefaultImage: image}))
	executor := cli.NewExecutor()
	executor.RuntimeBaseDir = t.TempDir() // must remain unused for sandbox work.
	manager := NewNativeManager(executor)
	manager.SetWorkspaceStream(nativeDockerWorkspace{ToolRunner: runner})
	homeRef, _ := RuntimeHomeRef("actor", "conversation", 1)
	request := ExecuteRequest{ActorPTID: "actor", AgentID: "agent", ConversationID: "conversation", RuntimeProfileID: "profile",
		RuntimeHomeRef: homeRef, SessionEpoch: 1, Prompt: "actual original task",
		Native: &cli.NativeTaskRequest{ActorPTID: "actor", AgentID: "agent", ConversationID: "conversation", RecordID: "record",
			Command: []string{"codex"}, Timeout: 10 * time.Second, AccountPaths: cli.NativeAccountPaths("codex-cli"),
			AccountFiles: []cli.NativeAccountFile{{Path: "codex/auth.json", Content: []byte(`{"token":"original"}`)}},
			BeforeLaunch: func(checkCtx context.Context) error {
				return runner.ValidateWorkspace(checkCtx, "actor", "agent",
					&model.ExecutionPlacement{Target: model.ExecutionTarget_EXECUTION_TARGET_WORKSPACE_SANDBOX,
						SandboxRef: ref, WorkspaceRoot: "/workspace", BindingId: "original-binding", BindingRevision: 1})
			}},
		Workspace: &WorkspaceExecution{Placement: &model.ExecutionPlacement{
			Target: model.ExecutionTarget_EXECUTION_TARGET_WORKSPACE_SANDBOX, SandboxRef: ref,
			WorkspaceRoot: "/workspace", BindingId: "original-binding", BindingRevision: 1}}}
	var tools *cli.NativeTools
	if withRecovery {
		request.Native.Command = []string{"traecli"}
		request.Native.AccountPaths = cli.NativeAccountPaths("trae-cli")
		request.Native.AccountFiles = []cli.NativeAccountFile{{Path: "trae/cli/auth.json", Content: []byte(`{"token":"original"}`)}}
		request.Native.Recovery, err = cli.NewNativeRecoveryTicket("actor", "agent", "conversation",
			"original-attempt", homeRef, "original-location-hash")
		if err != nil {
			t.Fatal(err)
		}
	}
	if withTools {
		tools, err = cli.StartNativeTaskTools(ctx, []*domain.ToolDefinition{{
			Name: "memory", JSONSchema: json.RawMessage(`{"type":"object"}`),
			Handler: func(context.Context, *domain.ToolCallMeta, json.RawMessage) (*domain.ToolResult, error) {
				t.Fatal("proxy copied the original handler")
				return nil, nil
			},
		}}, 1, func(_ context.Context, id, name string, arguments json.RawMessage) (*domain.ToolResult, error) {
			if id != "string:container-original" || name != "memory" || string(arguments) != `{"action":"add"}` {
				t.Error("container request changed original identity")
			}
			return &domain.ToolResult{Content: "container-original-result"}, nil
		})
		if err != nil {
			t.Fatal(err)
		}
		defer tools.Close(context.Background())
		request.Native.Command = []string{"traecli"}
		request.Native.Model = "selected-native-model"
		request.Native.Tools = &cli.NativeToolConfig{URL: tools.URL, Token: tools.Token, Names: []string{"memory"}, MaxToolCalls: 1}
		request.Native.AccountPaths = cli.NativeAccountPaths("trae-cli")
		request.Native.AccountFiles = []cli.NativeAccountFile{{Path: "trae/cli/auth.json", Content: []byte(`{"token":"original"}`)}}
	}
	session := ""
	result, err := manager.Execute(ctx, request, nil, func(_ context.Context, id string) error { session = id; return nil }, nil)
	if withRecovery {
		if !IsFailureKind(err, FailureCleanup) || result != nil {
			t.Fatal("lost helper became successful native completion", err)
		}
		out, err := backend.Exec(ctx, sandboxprov.ExecRequest{SandboxRef: ref, Command: "sh", Cwd: "/workspace",
			Args: []string{"-c", `read child daemon < original-native-pids; kill -0 "$child"; kill -0 "$daemon"`}, MaxOutputBytes: 4096})
		if err != nil || out.ExitCode != 0 {
			t.Fatal("interrupted helper did not leave the independent native child/daemon for recovery", err)
		}
		confirmed := false
		err = manager.Cleanup(ctx, CleanupRequest{RuntimeHomeRef: homeRef, Native: true,
			ActorPTID: "actor", AgentID: "agent",
			Location: &model.NativeExecutionLocation{Kind: model.NativeExecutionLocationKind_NATIVE_EXECUTION_LOCATION_KIND_WORKSPACE_SANDBOX,
				SandboxRef: ref},
			Recoveries: []*cli.NativeRecoveryTicket{request.Native.Recovery},
			RecoveryConfirmed: func(receiptCtx context.Context, id string) error {
				if id != request.Native.Recovery.ID {
					return fmt.Errorf("recovery returned a foreign original invocation")
				}
				out, err := backend.Exec(receiptCtx, sandboxprov.ExecRequest{SandboxRef: ref, Command: "sh", Cwd: "/workspace",
					Args: []string{"-c", `test -f .peers-touch-runtime/native-runtimes/` + homeRef +
						`/original-daemon-stopped; read child daemon < original-native-pids; ! kill -0 "$child" 2>/dev/null; ! kill -0 "$daemon" 2>/dev/null`},
					MaxOutputBytes: 4096})
				if err != nil || out.ExitCode != 0 {
					return fmt.Errorf("recovery receipt preceded actual process/daemon shutdown")
				}
				confirmed = true
				return nil
			}})
		if err != nil || !confirmed {
			cause := err
			for errors.Unwrap(cause) != nil {
				cause = errors.Unwrap(cause)
			}
			t.Fatal("original allocation recovery did not join and acknowledge actual cleanup", cause, "confirmed", confirmed)
		}
		out, err = backend.Exec(ctx, sandboxprov.ExecRequest{SandboxRef: ref, Command: "sh", Cwd: "/workspace",
			Args: []string{"-c", `test -f AGENTS.md && test ! -e "$1"`, "native-recovery-proof",
				"/workspace/.peers-touch-runtime/native-runtimes/" + homeRef + "/state"}, MaxOutputBytes: 4096})
		if err != nil || out == nil || out.ExitCode != 0 {
			t.Fatal("recovery completion did not prove state removal and retained project", err)
		}
		if _, err := os.Stat(filepath.Join(executor.RuntimeBaseDir, "native-runtimes")); !os.IsNotExist(err) {
			t.Fatal("native recovery allocated a Station fallback HOME", err)
		}
		return
	}
	if err != nil || result == nil || result.Content != "actual container project" || (!withTools && session != "actual-container-session") {
		t.Fatalf("original native Manager failed actual sandbox execution: %+v %v", result, err)
	}
	out, err = backend.Exec(ctx, sandboxprov.ExecRequest{SandboxRef: ref, Command: "sh", Cwd: "/workspace",
		Args:           []string{"-c", `cat read-cwd; printf '\n'; cat read-rule; printf '\n'; cat read-account; printf '\n'; cat read-home`},
		MaxOutputBytes: 4096})
	if err != nil || !strings.Contains(string(out.Stdout), "/workspace\noriginal project rules\n"+
		`{"token":"original"}`+"\n/workspace/.peers-touch-runtime/native-runtimes/"+homeRef) {
		t.Fatalf("actual child did not read the original project/private account: %+v %v", out, err)
	}
	if _, err := os.Stat(filepath.Join(executor.RuntimeBaseDir, "native-runtimes")); !os.IsNotExist(err) {
		t.Fatal("actual sandbox run also created a Station HOME", err)
	}
	location := &model.NativeExecutionLocation{Kind: model.NativeExecutionLocationKind_NATIVE_EXECUTION_LOCATION_KIND_WORKSPACE_SANDBOX, SandboxRef: ref}
	if withTools {
		if err := tools.Close(context.Background()); err != nil {
			t.Fatal("original container tool callback did not join", err)
		}
		reviewTools, err := cli.StartNativeTools(ctx, []*domain.ToolDefinition{{
			Name: "memory", JSONSchema: json.RawMessage(`{"type":"object"}`),
			Handler: func(context.Context, *domain.ToolCallMeta, json.RawMessage) (*domain.ToolResult, error) {
				return nil, nil
			},
		}}, 1, func(_ context.Context, id, name string, _ json.RawMessage) (*domain.ToolResult, error) {
			if id != "string:container-original" || name != "memory" {
				t.Error("Review replaced the original request")
			}
			return &domain.ToolResult{Content: "container-original-result"}, nil
		})
		if err != nil {
			t.Fatal(err)
		}
		defer reviewTools.Close(context.Background())
		review := request
		review.RuntimeHomeRef, _ = RuntimeHomeRef("actor", "review:actual-container", 1)
		native := *request.Native
		native.Tools = nil
		native.Review = &cli.NativeReviewConfig{URL: reviewTools.URL, Token: reviewTools.Token, MaxToolCalls: 1}
		review.Native = &native
		if _, err := manager.Execute(ctx, review, nil, func(context.Context, string) error { return nil }, nil); err != nil {
			t.Fatal("actual container Review failed", err)
		}
		if err := reviewTools.Close(context.Background()); err != nil {
			t.Fatal("actual Review channel did not join", err)
		}
		if err := manager.Cleanup(ctx, CleanupRequest{RuntimeHomeRef: review.RuntimeHomeRef, Native: true, Ephemeral: true,
			ActorPTID: "actor", AgentID: "agent", Location: location}); err != nil {
			t.Fatal(err)
		}
	}
	if err := manager.Cleanup(ctx, CleanupRequest{RuntimeHomeRef: homeRef, Native: true, Ephemeral: true,
		ActorPTID: "actor", AgentID: "agent", Location: location}); err != nil {
		t.Fatal(err)
	}
	out, err = backend.Exec(ctx, sandboxprov.ExecRequest{SandboxRef: ref, Command: "sh", Cwd: "/workspace",
		Args: []string{"-c", `test -f AGENTS.md && test -f read-rule && test ! -e "$1"`, "native-proof",
			"/workspace/.peers-touch-runtime/native-runtimes/" + homeRef}, MaxOutputBytes: 4096})
	if err != nil || out.ExitCode != 0 {
		t.Fatalf("actual native cleanup removed project/retained private state: %+v %v", out, err)
	}
}
