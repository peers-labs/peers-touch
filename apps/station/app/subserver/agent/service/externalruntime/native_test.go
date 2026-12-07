//go:build !windows

package externalruntime

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
)

func TestNativeManagerTimeoutRetainsDeadlineAfterTranslatedPipeCloses(t *testing.T) {
	root := t.TempDir()
	binary := writeExecutable(t, root, "codex", "#!/bin/sh\nsleep 5\n")
	executor := cli.NewExecutor()
	executor.RuntimeBaseDir = root
	executor.TerminationGrace = 10 * time.Millisecond
	manager := NewNativeManager(executor)
	ref, err := RuntimeHomeRef("actor", "conversation", 1)
	if err != nil {
		t.Fatal(err)
	}
	result, err := manager.Execute(context.Background(), ExecuteRequest{
		ActorPTID: "actor", AgentID: "agent", ConversationID: "conversation",
		RuntimeProfileID: "profile", RuntimeHomeRef: ref, SessionEpoch: 1, Prompt: "input",
		Native: &cli.NativeTaskRequest{ActorPTID: "actor", RecordID: "original",
			Command: []string{binary}, Timeout: 20 * time.Millisecond},
	}, nil, nil, nil)
	if result != nil || !IsFailureKind(err, FailureTimeout) ||
		!errors.Is(err, context.DeadlineExceeded) {
		t.Fatal("native timeout became a translated output failure", result, err)
	}
	if strings.Contains(err.Error(), root) {
		t.Fatal("native timeout exposed its private host path")
	}
}

func TestNativeManagerUsesSelectedProcessAndRetainsSessionState(t *testing.T) {
	root := t.TempDir()
	binary := writeExecutable(t, root, "codex", `#!/bin/sh
printf '%s\n' "$@" > argv
printf '%s' "$HOME" > child-home
cat > received
printf '%s\n' '{"type":"text.delta","content":"  native\n"}'
if [ "$2" = "resume" ]; then
  printf '%s\n' "{\"type\":\"thread.started\",\"thread_id\":\"$3\"}"
else
  printf '%s\n' '{"type":"thread.started","thread_id":"native-session-1"}'
fi
printf '%s\n' '{"type":"turn.completed"}'
`)
	executor := cli.NewExecutor()
	executor.RuntimeBaseDir = root
	manager := NewNativeManager(executor)
	if !manager.Available() || manager.LegacyAvailable() {
		t.Fatal("native availability was confused with the legacy global adapter")
	}
	ref, _ := RuntimeHomeRef("actor", "conversation", 1)
	req := ExecuteRequest{
		ActorPTID: "actor", AgentID: "agent", ConversationID: "conversation",
		RuntimeProfileID: "profile", RuntimeHomeRef: ref, SessionEpoch: 1, Prompt: "original prompt",
		Native: &cli.NativeTaskRequest{ActorPTID: "actor", RecordID: "record-1",
			Command: []string{binary}, Timeout: time.Second},
	}
	persisted := ""
	first, err := manager.Execute(context.Background(), req, nil,
		func(_ context.Context, id string) error { persisted = id; return nil }, nil)
	if err != nil || first.Content != "  native\n" || persisted != "native-session-1" {
		t.Fatalf("native result=%+v, session=%q, error=%v", first, persisted, err)
	}
	home, _ := manager.nativeHome(ref)
	childHome, _ := os.ReadFile(filepath.Join(home, "child-home"))
	if string(childHome) == os.Getenv("HOME") || !strings.HasPrefix(string(childHome), home) {
		t.Fatal("native process inherited the Station account")
	}
	if err := os.WriteFile(filepath.Join(string(childHome), "native-session"), []byte("owned"), 0o600); err != nil {
		t.Fatal(err)
	}
	req.SessionID, req.Prompt = first.SessionID, "follow up"
	// A restarted Manager consumes the same execution home and exact session.
	second, err := NewNativeManager(executor).Execute(context.Background(), req, nil, nil, nil)
	if err != nil || second.SessionID != first.SessionID {
		t.Fatalf("native resume=%+v, error=%v", second, err)
	}
	args, _ := os.ReadFile(filepath.Join(home, "argv"))
	if !strings.Contains(string(args), "resume\nnative-session-1\n") ||
		strings.Contains(string(args), "--last") {
		t.Fatal("native runtime did not resume the selected identity", string(args))
	}
	if _, err := os.Stat(filepath.Join(string(childHome), "native-session")); err != nil {
		t.Fatal("normal completion removed resumable state")
	}
	if err := manager.Cleanup(context.Background(), CleanupRequest{RuntimeHomeRef: ref, Native: true}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(home, "received")); err != nil {
		t.Fatal("reset removed task files")
	}
	if err := manager.Cleanup(context.Background(), CleanupRequest{RuntimeHomeRef: ref, Native: true, Ephemeral: true}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(home); !os.IsNotExist(err) {
		t.Fatal("explicit owned deletion retained native state")
	}
}

func TestNativeManagerExecCapturesAtOriginalProcessLocation(t *testing.T) {
	root := t.TempDir()
	binary := writeExecutable(t, root, "codex", `#!/bin/sh
cat >/dev/null
printf '%s' '<p>actual output</p>' > index.html
printf '%s\n' '{"type":"thread.started","thread_id":"original-session"}'
printf '%s\n' '{"type":"item.completed","item":{"id":"original-file","type":"file_change","status":"completed","changes":[{"path":"index.html","kind":"add"}]}}'
printf '%s\n' '{"type":"item.completed","item":{"id":"message","type":"agent_message","text":"created"}}' '{"type":"turn.completed"}'
`)
	executor := cli.NewExecutor()
	executor.RuntimeBaseDir = root
	manager := NewNativeManager(executor)
	ref, _ := RuntimeHomeRef("actor", "conversation", 1)
	var captured *cli.NativeItemEvent
	session := ""
	result, err := manager.Execute(context.Background(), ExecuteRequest{
		ActorPTID: "actor", AgentID: "agent", ConversationID: "conversation",
		RuntimeProfileID: "profile", RuntimeHomeRef: ref, SessionEpoch: 1, Prompt: "write",
		Native: &cli.NativeTaskRequest{ActorPTID: "actor", RecordID: "record", Command: []string{binary}},
	}, func(_ context.Context, delta Delta) error {
		if delta.Activity != nil {
			if session != "original-session" {
				t.Error("exec capture preceded original session persistence")
			}
			captured = delta.Activity.NativeItem
		}
		return nil
	}, func(_ context.Context, id string) error { session = id; return nil }, nil)
	if err != nil || result.Content != "created" || captured == nil || len(captured.Outputs) != 1 ||
		string(captured.Outputs[0].Body) != "<p>actual output</p>" {
		t.Fatal("original process capture failed", result, captured, err)
	}
	item, err := cli.DecodeNativeItem(captured)
	if err != nil || item.ThreadID != session || item.TurnID != "" || item.ItemID != "original-file" {
		t.Fatal("exec capture changed original provenance", item, err)
	}
}

func TestNativeManagerAllowsSessionlessCompletionAndRejectsIncompleteOutput(t *testing.T) {
	for _, test := range []struct {
		name, output string
		want         FailureKind
	}{
		{"sessionless", `{"type":"text.delta","content":"ok"}
{"type":"turn.completed"}`, ""},
		{"incomplete", `{"type":"text.delta","content":"partial"}`, FailureOutput},
		{"failure", `{"type":"turn.failed","error":{"message":"private vendor diagnostic"}}`, FailureExit},
		{"late", `{"type":"text.delta","content":"ok"}
{"type":"turn.completed"}
{"type":"text.delta","content":"late"}`, FailureOutput},
	} {
		t.Run(test.name, func(t *testing.T) {
			root := t.TempDir()
			script := "#!/bin/sh\ncat >/dev/null\ncat <<'EVENTS'\n" + test.output + "\nEVENTS\n"
			binary := writeExecutable(t, root, "codex", script)
			ref, _ := RuntimeHomeRef("actor", "conversation", 1)
			executor := cli.NewExecutor()
			executor.RuntimeBaseDir = root
			manager := NewNativeManager(executor)
			result, err := manager.Execute(context.Background(), ExecuteRequest{
				ActorPTID: "actor", AgentID: "agent", ConversationID: "conversation",
				RuntimeProfileID: "profile", RuntimeHomeRef: ref, SessionEpoch: 1, Prompt: "prompt",
				Native: &cli.NativeTaskRequest{ActorPTID: "actor", RecordID: "record", Command: []string{binary}},
			}, nil, nil, nil)
			if test.want == "" {
				if err != nil || result.SessionID != "" || result.Content != "ok" {
					t.Fatalf("sessionless result=%+v error=%v", result, err)
				}
			} else if !IsFailureKind(err, test.want) || strings.Contains(err.Error(), "private vendor") {
				t.Fatalf("native error=%v want=%s", err, test.want)
			}
		})
	}
}

func TestNativeManagerTraeCleanupJoinsEveryExitAndCannotBecomeSuccess(t *testing.T) {
	for _, scenario := range []string{"completed", "failed", "cancelled", "cleanup-failed"} {
		t.Run(scenario, func(t *testing.T) {
			root := t.TempDir()
			binary := writeExecutable(t, root, "traecli", `#!/bin/sh
if [ "$1" = "app-server" ]; then
  printf '%s\n' "$TRAE_HOME" "$TRAECLI_HOME" > cleaned
  if [ "$(cat "$TRAECLI_HOME/auth.json")" = "cleanup-failed" ]; then exit 3; fi
  exit 0
fi
cat >/dev/null
case "$(cat "$TRAECLI_HOME/auth.json")" in
  failed) printf '%s\n' '{"type":"turn.failed"}';;
  cancelled) printf '%s\n' '{"type":"text.delta","content":"running"}'; sleep 30;;
  *) printf '%s\n' '{"type":"text.delta","content":"done"}' '{"type":"turn.completed"}';;
esac
`)
			executor := cli.NewExecutor()
			executor.RuntimeBaseDir = root
			executor.TerminationGrace = 20 * time.Millisecond
			manager := NewNativeManager(executor)
			ref, _ := RuntimeHomeRef("actor", "conversation", 1)
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			result, err := manager.Execute(ctx, ExecuteRequest{
				ActorPTID: "actor", AgentID: "agent", ConversationID: "conversation",
				RuntimeProfileID: "profile", RuntimeHomeRef: ref, SessionEpoch: 1, Prompt: "input",
				Native: &cli.NativeTaskRequest{ActorPTID: "actor", RecordID: "original",
					Command: []string{binary}, AccountPaths: cli.NativeAccountPaths("trae-cli"),
					AccountFiles: []cli.NativeAccountFile{{Path: "trae/cli/auth.json", Content: []byte(scenario)}}},
			}, func(context.Context, Delta) error {
				if scenario == "cancelled" {
					cancel()
				}
				return nil
			}, nil, nil)
			home, _ := manager.nativeHome(ref)
			receipt, readErr := os.ReadFile(filepath.Join(home, "cleaned"))
			want := filepath.Join(home, "state", "trae") + "\n" + filepath.Join(home, "state", "trae", "cli") + "\n"
			if readErr != nil || string(receipt) != want {
				t.Fatal("native daemon cleanup did not join the exact invocation HOME", readErr)
			}
			if scenario == "completed" {
				if err != nil || result.Content != "done" {
					t.Fatal("successful native completion failed", err)
				}
			} else if err == nil || result != nil {
				t.Fatal("failure, cancellation or daemon cleanup failure became completion")
			}
			if scenario == "cleanup-failed" && !IsFailureKind(err, FailureCleanup) {
				t.Fatal("daemon shutdown failure lost its resource-release classification", err)
			}
			if _, readErr := os.Stat(filepath.Join(home, "state", "trae", "cli", "auth.json")); readErr != nil {
				t.Fatal("invocation completion removed retained native state")
			}
		})
	}
}

func TestNativeManagerPersistsRefreshOnlyAfterConfirmedProcessCleanup(t *testing.T) {
	for _, scenario := range []string{"completed", "failed", "cancelled", "cleanup-failed"} {
		t.Run(scenario, func(t *testing.T) {
			root := t.TempDir()
			binary := writeExecutable(t, root, "traecli", `#!/bin/sh
if [ "$1" = "app-server" ]; then
  printf '%s' joined > cleanup-marker
  if [ -f fail-cleanup ]; then exit 3; fi
  exit 0
fi
cat >/dev/null
scenario="$(cat "$TRAECLI_HOME/auth.json")"
printf '%s' refreshed > "$TRAECLI_HOME/auth.json"
case "$scenario" in
  failed) printf '%s\n' '{"type":"turn.failed"}';;
  cancelled) printf '%s\n' '{"type":"text.delta","content":"running"}'; sleep 30;;
  cleanup-failed) touch fail-cleanup; printf '%s\n' '{"type":"text.delta","content":"done"}' '{"type":"turn.completed"}';;
  *) printf '%s\n' '{"type":"text.delta","content":"done"}' '{"type":"turn.completed"}';;
esac
`)
			executor := cli.NewExecutor()
			executor.RuntimeBaseDir = root
			executor.TerminationGrace = 20 * time.Millisecond
			manager := NewNativeManager(executor)
			ref, _ := RuntimeHomeRef("actor", "conversation", 1)
			home, _ := manager.nativeHome(ref)
			published := 0
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			_, err := manager.Execute(ctx, ExecuteRequest{
				ActorPTID: "actor", AgentID: "agent", ConversationID: "conversation",
				RuntimeProfileID: "profile", RuntimeHomeRef: ref, SessionEpoch: 1, Prompt: "input",
				Native: &cli.NativeTaskRequest{ActorPTID: "actor", RecordID: "original", Command: []string{binary},
					AccountPaths: cli.NativeAccountPaths("trae-cli"),
					AccountFiles: []cli.NativeAccountFile{{Path: "trae/cli/auth.json", Content: []byte(scenario)}},
					AccountUpdated: func(saveCtx context.Context, files []cli.NativeAccountFile) error {
						if saveCtx.Err() != nil || len(files) != 1 || string(files[0].Content) != "refreshed" {
							t.Fatal("refresh did not preserve the task's new credential")
						}
						if body, err := os.ReadFile(filepath.Join(home, "cleanup-marker")); err != nil || string(body) != "joined" {
							t.Fatal("refresh ran before daemon cleanup joined")
						}
						published++
						return nil
					}},
			}, func(context.Context, Delta) error {
				if scenario == "cancelled" {
					cancel()
				}
				return nil
			}, nil, nil)
			want := 1
			if scenario == "cleanup-failed" {
				want = 0
			}
			if published != want {
				t.Fatalf("refresh writes=%d want=%d, error=%v", published, want, err)
			}
			if scenario == "completed" && err != nil {
				t.Fatal(err)
			}
		})
	}
}
