//go:build !windows

package cli

import (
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

type locationTestInstaller struct {
	bin string
}

func (manager locationTestInstaller) BinDir() string                            { return manager.bin }
func (manager locationTestInstaller) EnsureReady(context.Context, string) error { return nil }
func (manager locationTestInstaller) Stop(context.Context) error                { return nil }

func locationTestTransport(project string, manager NativeLocationInstaller) NativeLocationTransport {
	return func(ctx context.Context, input func(context.Context, io.Writer) error,
		sink func(context.Context, []byte) error) (int, error) {
		toHost, fromClient := io.Pipe()
		fromHost, toClient := io.Pipe()
		inputDone := make(chan error, 1)
		go func() { inputDone <- input(ctx, fromClient); _ = fromClient.Close() }()
		hostDone := make(chan error, 1)
		go func() {
			hostDone <- ServeNativeLocation(ctx, project, toHost, toClient, manager, nil)
			_ = toClient.Close()
		}()
		buffer := make([]byte, 37) // exercise arbitrary JSON and native line boundaries.
		var sinkErr error
		for {
			n, err := fromHost.Read(buffer)
			if n > 0 {
				if sinkErr = sink(ctx, buffer[:n]); sinkErr != nil {
					_ = fromHost.Close()
					_ = toHost.Close()
					break
				}
			}
			if err != nil {
				break
			}
		}
		hostErr := <-hostDone
		_ = fromClient.Close()
		inputErr := <-inputDone
		return 0, errors.Join(hostErr, inputErr, sinkErr)
	}
}

func TestNativeLocationIndependentHelperBinary(t *testing.T) {
	helper := os.Getenv("PT_NATIVE_LOCATION_HELPER")
	if helper == "" {
		t.Skip("explicit current-source helper binary is required")
	}
	project, bin := t.TempDir(), t.TempDir()
	if err := os.WriteFile(filepath.Join(project, "AGENTS.md"), []byte("actual binary project rule"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(bin, "codex"), []byte(`#!/bin/sh
cat > input
cat AGENTS.md
`), 0700); err != nil {
		t.Fatal(err)
	}
	request := nativeLocationTestRequest()
	transport := nativeLocationHelperTransport(helper, project, bin)
	var actual strings.Builder
	if err := RunNativeLocation(context.Background(), request, transport,
		func(_ context.Context, reader io.Reader) error { _, err := io.Copy(&actual, reader); return err }, nil); err != nil {
		t.Fatal("current-source helper failed", err)
	}
	if actual.String() != "actual binary project rule" {
		t.Fatal("independent helper did not run in the original project", actual.String())
	}
}

func nativeLocationHelperTransport(helper, project, bin string) NativeLocationTransport {
	return func(ctx context.Context, input func(context.Context, io.Writer) error,
		sink func(context.Context, []byte) error) (int, error) {
		_, err := RunProcess(ctx, ProcessRequest{
			Command: []string{helper}, Workspace: project, InputStream: input,
			Environment: []string{"PATH=" + bin + string(os.PathListSeparator) + os.Getenv("PATH")},
		}, func(outputCtx context.Context, stdout io.Reader) error {
			buffer := make([]byte, 31)
			for {
				n, readErr := stdout.Read(buffer)
				if n > 0 {
					if err := sink(outputCtx, buffer[:n]); err != nil {
						return err
					}
				}
				if readErr == io.EOF {
					return nil
				}
				if readErr != nil {
					return readErr
				}
			}
		})
		return 0, err
	}
}

func nativeLocationTestRequest() NativeLocationRequest {
	return NativeLocationRequest{Version: NativeLocationProtocolVersion, Action: "run",
		HomeRef: "runtime-home-0123456789abcdef0123456789abcdef",
		Task: &NativeTaskRequest{ActorPTID: "actor", AgentID: "agent", ConversationID: "conversation",
			RecordID: "record", Command: []string{"codex"}, Prompt: "actual task", Timeout: 3 * time.Second}}
}

func TestNativeLocationRunsInProjectWithPrivateInputsAndRetainsExactState(t *testing.T) {
	project, bin := t.TempDir(), t.TempDir()
	if err := os.WriteFile(filepath.Join(project, "AGENTS.md"), []byte("original project rule\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(bin, "codex"), []byte(`#!/bin/sh
set -eu
cat > received
cat AGENTS.md > actual-rule
cat "$CODEX_HOME/auth.json" > actual-account
cat "$PEERS_TOUCH_NATIVE_INPUT_MANIFEST" > actual-inputs
cat "$CODEX_HOME"/skills/peers-touch/*/references/api.md > actual-skill
printf '%s' "$HOME" > actual-home
printf '%s\n' '{"type":"thread.started","thread_id":"native-original"}'
printf '%s\n' '{"type":"text.delta","content":"actual project"}' '{"type":"turn.completed"}'
`), 0700); err != nil {
		t.Fatal(err)
	}
	request := nativeLocationTestRequest()
	request.Task.ContextInputs, request.Task.InputFiles = nativeCapturedInputs()
	request.Task.InputsPrepared = true
	request.Task.Skills = []*runtimev1.SkillPackage{nativeSkillFixture(t, "selected", "1")}
	request.Task.AccountPaths = NativeAccountPaths("codex-cli")
	request.Task.AccountFiles = []NativeAccountFile{{Path: "codex/auth.json", Content: []byte(`{"token":"original"}`)}}
	delivered := 0
	request.Task.InputDelivered = func(context.Context, *runtimev1.InputReceipt) error { delivered++; return nil }
	request.Task.SkillDelivered = func(context.Context, *runtimev1.SkillReceipt) error { delivered++; return nil }
	consume := func(_ context.Context, output io.Reader) error { _, err := io.Copy(io.Discard, output); return err }
	transport := locationTestTransport(project, locationTestInstaller{bin: bin})
	if err := RunNativeLocation(context.Background(), request, transport, consume, nil); err != nil {
		t.Fatal(err)
	}
	if delivered != 3 {
		t.Fatal("complete original input/package receipts were not returned", delivered)
	}
	for name, expected := range map[string]string{
		"actual-rule": "original project rule\n", "actual-account": `{"token":"original"}`,
		"actual-skill": "original reference 1",
	} {
		body, err := os.ReadFile(filepath.Join(project, name))
		if err != nil || string(body) != expected {
			t.Fatal("native child read a different source", name, err, string(body))
		}
	}
	state, _ := NativeLocationHome(project, request.HomeRef)
	body, _ := os.ReadFile(filepath.Join(project, "actual-home"))
	if !strings.HasPrefix(string(body), state) || string(body) == project || string(body) == os.Getenv("HOME") {
		t.Fatal("project cwd was used as account HOME")
	}
	manifest, _ := os.ReadFile(filepath.Join(project, "actual-inputs"))
	if !strings.Contains(string(manifest), "captured-original") {
		t.Fatal("original attachment metadata did not reach the real child")
	}
	cleanup := NativeLocationRequest{Version: NativeLocationProtocolVersion, Action: "cleanup", HomeRef: request.HomeRef}
	if err := RunNativeLocation(context.Background(), cleanup, transport, nil, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(state, "state", "codex")); !os.IsNotExist(err) {
		t.Fatal("reset did not remove exact native account/session state", err)
	}
	if _, err := os.Stat(filepath.Join(state, "state", "native-inputs", "skills", "selected")); err != nil {
		t.Fatal("reset removed a Conversation's immutable Skill dependency", err)
	}
	if _, err := os.Stat(filepath.Join(project, "actual-rule")); err != nil {
		t.Fatal("native reset removed a project file")
	}
	cleanup.Ephemeral = true
	if err := RunNativeLocation(context.Background(), cleanup, transport, nil, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(state); !os.IsNotExist(err) {
		t.Fatal("Conversation deletion retained its native state", err)
	}
}

func TestNativeLocationLaunchBarrierRechecksAuthorityAndNeverRunsAfterRefusal(t *testing.T) {
	project, bin := t.TempDir(), t.TempDir()
	if err := os.WriteFile(filepath.Join(bin, "codex"), []byte("#!/bin/sh\ntouch forbidden-start\n"), 0700); err != nil {
		t.Fatal(err)
	}
	request := nativeLocationTestRequest()
	refused := errors.New("original authority revoked after preparation")
	request.Task.BeforeLaunch = func(context.Context) error { return refused }
	err := RunNativeLocation(context.Background(), request, locationTestTransport(project, locationTestInstaller{bin: bin}),
		func(_ context.Context, reader io.Reader) error { _, err := io.Copy(io.Discard, reader); return err }, nil)
	if !errors.Is(err, refused) {
		t.Fatal("original launch authority was not enforced", err)
	}
	if _, err := os.Stat(filepath.Join(project, "forbidden-start")); !os.IsNotExist(err) {
		t.Fatal("native task launched after original authority refusal")
	}
}

func TestNativeLocationCancellationJoinsExactTraeDaemonBeforeAccountRefresh(t *testing.T) {
	for _, cleanupFailure := range []bool{false, true} {
		t.Run(map[bool]string{false: "stopped", true: "cleanup-failed"}[cleanupFailure], func(t *testing.T) {
			project, bin := t.TempDir(), t.TempDir()
			stop := "exit 0"
			if cleanupFailure {
				stop = "exit 9"
			}
			script := `#!/bin/sh
if [ "$1" = "app-server" ]; then
  printf '%s' "$TRAECLI_HOME" > daemon-stopped-home
  ` + stop + `
fi
cat >/dev/null
printf '%s' '{"token":"refreshed"}' > "$TRAECLI_HOME/auth.json"
printf '%s\n' '{"type":"thread.started","thread_id":"original-session"}' '{"type":"text.delta","content":"ready"}'
sleep 20
`
			if err := os.WriteFile(filepath.Join(bin, "traecli"), []byte(script), 0700); err != nil {
				t.Fatal(err)
			}
			request := nativeLocationTestRequest()
			request.Task.Command = []string{"traecli"}
			request.Task.AccountPaths = NativeAccountPaths("trae-cli")
			request.Task.AccountFiles = []NativeAccountFile{{Path: "trae/cli/auth.json", Content: []byte(`{"token":"original"}`)}}
			var refreshed atomic.Bool
			request.Task.AccountUpdated = func(_ context.Context, files []NativeAccountFile) error {
				body, err := os.ReadFile(filepath.Join(project, ".peers-touch-runtime", "native-runtimes", request.HomeRef, "daemon-stopped-home"))
				if err != nil || !strings.Contains(string(body), request.HomeRef) {
					return errors.New("refresh preceded the exact daemon stop")
				}
				refreshed.Store(true)
				return nil
			}
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			err := RunNativeLocation(ctx, request, locationTestTransport(project, locationTestInstaller{bin: bin}),
				func(_ context.Context, output io.Reader) error {
					scanner := nativeLocationScanner(output)
					for scanner.Scan() {
						var event struct {
							Type, Content string
						}
						if json.Unmarshal(scanner.Bytes(), &event) != nil {
							return errors.New("native cancellation fixture emitted invalid protocol")
						}
						if event.Type == "text.delta" && event.Content == "ready" {
							cancel()
							_, err := io.Copy(io.Discard, output)
							return err
						}
					}
					return errors.New("native cancellation fixture omitted readiness")
				}, nil)
			if cleanupFailure {
				if !IsFailureKind(err, FailureCleanup) || refreshed.Load() {
					t.Fatal("unconfirmed cleanup published account", err)
				}
			} else if !errors.Is(err, context.Canceled) || !refreshed.Load() {
				t.Fatal("cancellation lost its confirmed refreshed account", err)
			}
		})
	}
}

func TestNativeLocationRejectsForgedOrLostCleanupReceiptBeforeAccountPublication(t *testing.T) {
	for _, failure := range []string{"missing", "failed", "after-complete", "forged-input"} {
		t.Run(failure, func(t *testing.T) {
			request := nativeLocationTestRequest()
			request.Task.AccountPaths = NativeAccountPaths("codex-cli")
			var published bool
			request.Task.AccountUpdated = func(context.Context, []NativeAccountFile) error { published = true; return nil }
			transport := func(ctx context.Context, input func(context.Context, io.Writer) error, sink func(context.Context, []byte) error) (int, error) {
				send := func(frame NativeLocationFrame) error {
					body, _ := json.Marshal(frame)
					return sink(ctx, append(body, '\n'))
				}
				if err := send(NativeLocationFrame{Type: "prepared"}); err != nil {
					return 0, err
				}
				if failure == "forged-input" {
					return 0, send(NativeLocationFrame{Type: "input", Input: &runtimev1.InputReceipt{Sha256: "foreign", State: "delivered"}})
				}
				if err := send(NativeLocationFrame{Type: "started"}); err != nil {
					return 0, err
				}
				if err := send(NativeLocationFrame{Type: "account", Account: []NativeAccountFile{{Path: "codex/auth.json", Content: []byte("refreshed")}}}); err != nil {
					return 0, err
				}
				switch failure {
				case "failed":
					return 0, send(NativeLocationFrame{Type: "complete", Failure: FailureCleanup})
				case "after-complete":
					_ = send(NativeLocationFrame{Type: "complete"})
					return 0, send(NativeLocationFrame{Type: "stdout", Data: []byte("late")})
				}
				return 0, nil
			}
			err := RunNativeLocation(context.Background(), request, transport,
				func(_ context.Context, r io.Reader) error { _, err := io.Copy(io.Discard, r); return err }, nil)
			if !IsFailureKind(err, FailureCleanup) || published {
				t.Fatal("foreign/unproven shutdown published account", err)
			}
		})
	}
}

func TestNativeLocationCleanupConfinesDeletionAndDoesNotCreateMissingState(t *testing.T) {
	project, foreign := t.TempDir(), t.TempDir()
	request := nativeLocationTestRequest()
	if err := removeNativeLocation(project, request.HomeRef, true); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(project, ".peers-touch-runtime")); !os.IsNotExist(err) {
		t.Fatal("missing-state cleanup created a native root")
	}
	if err := os.WriteFile(filepath.Join(foreign, "keep"), []byte("foreign bytes"), 0600); err != nil {
		t.Fatal(err)
	}
	home, err := NativeLocationHome(project, request.HomeRef)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(home, "state"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(foreign, filepath.Join(home, "state", "loader-link")); err != nil {
		t.Fatal(err)
	}
	if err := removeNativeLocation(project, request.HomeRef, true); err != nil {
		t.Fatal(err)
	}
	if body, err := os.ReadFile(filepath.Join(foreign, "keep")); err != nil || string(body) != "foreign bytes" {
		t.Fatal("native cleanup followed a loader link", err)
	}
	if err := os.Remove(filepath.Join(project, ".peers-touch-runtime", "native-runtimes")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(foreign, filepath.Join(project, ".peers-touch-runtime", "native-runtimes")); err != nil {
		t.Fatal(err)
	}
	if err := removeNativeLocation(project, request.HomeRef, true); err == nil {
		t.Fatal("replaced native allocation root was admitted for cleanup")
	}
}
