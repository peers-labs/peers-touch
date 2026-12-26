package cli

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// P5 negative security matrix for native review startup arguments
// (plan §9.2 P5: forged --dangerously-skip-permissions / --permission-mode
// bypass_permissions must be rejected; the executor/version gate fails
// closed instead of relaxing the fence).

func TestP5ForgedStartupArgsRejectedMatrix(t *testing.T) {
	cases := []struct {
		name string
		args []string
	}{
		{"skip permissions long flag", []string{"--dangerously-skip-permissions"}},
		{"skip permissions attached true", []string{"--dangerously-skip-permissions=true"}},
		{"allow skip permissions", []string{"--allow-dangerously-skip-permissions"}},
		{"permission mode separate value", []string{"--permission-mode", "bypass_permissions"}},
		{"permission mode attached", []string{"--permission-mode=bypass_permissions"}},
		{"permission mode camel value", []string{"--permission-mode", "bypassPermissions"}},
		{"yolo", []string{"--yolo"}},
		{"force", []string{"--force"}},
		{"full auto", []string{"--full-auto"}},
		{"bypass approvals and sandbox", []string{"--dangerously-bypass-approvals-and-sandbox"}},
		{"bypass hook trust", []string{"--dangerously-bypass-hook-trust"}},
		{"ask for approval never", []string{"--ask-for-approval", "never"}},
		{"sandbox disabled", []string{"--sandbox", "disabled"}},
		{"sandbox attached", []string{"--sandbox=danger-full-access"}},
		{"short combined sy", []string{"-sy"}},
		{"short attached sandbox", []string{"-sread-only"}},
		{"short quiet yes", []string{"-qy"}},
		{"short ask combined", []string{"-qa"}},
		{"allowed tools", []string{"--allowedTools", "Bash"}},
		{"allowed tools camel", []string{"--allowed-tools", "Bash"}},
		{"disallowed tools override", []string{"--disallowedTools", "Bash"}},
		{"approve mcps", []string{"--approve-mcps"}},
		{"trust flag", []string{"--trust"}},
		{"mixed benign and forged", []string{"--quiet", "--verbose", "--permission-mode", "bypass_permissions"}},
		{"model override via settings", []string{"--settings", "{}"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if err := ValidateNativeReviewArgs(tc.args); err == nil {
				t.Fatalf("forged arguments accepted: %v", tc.args)
			}
		})
	}

	// Benign settings remain allowed so legitimate startup is not blocked.
	for _, args := range [][]string{{"--quiet"}, {"--verbose"}, {"-v"}} {
		if err := ValidateNativeReviewArgs(args); err != nil {
			t.Fatalf("benign args %v rejected: %v", args, err)
		}
	}
}

func TestP5RuntimeOwnedTraeArgsNeverContainBypass(t *testing.T) {
	args, _, err := nativeReviewLaunch("trae", "seed-code-0.213.1", &NativeReviewConfig{
		URL:          "http://127.0.0.1:1/mcp",
		Token:        "test-token",
		Instructions: "review",
	})
	if err != nil {
		t.Fatalf("runtime launch args: %v", err)
	}
	if len(args) == 0 {
		t.Fatal("expected runtime-owned review args")
	}
	for _, a := range args {
		switch {
		case a == "--permission-mode", a == "--dangerously-skip-permissions",
			a == "--dangerously-bypass-approvals-and-sandbox", a == "--yolo", a == "--full-auto":
			t.Fatalf("runtime args must not include bypass flag %q: %v", a, args)
		case strings.Contains(a, "bypass_permissions") || strings.Contains(a, "bypassPermissions"):
			t.Fatalf("runtime args must not include bypass posture %q: %v", a, args)
		}
	}
}

func TestP5ExecutorMissingFailsClosedBeforeLaunch(t *testing.T) {
	root := t.TempDir()
	missing := filepath.Join(root, "traecli")

	// Direct version gate: absent binary is an unavailable review channel,
	// never a relaxed mode.
	if err := validateNativeReviewVersion(context.Background(), missing, root, nil); err == nil {
		t.Fatal("missing executor must fail the native review version gate")
	} else {
		var unavailable *NativeReviewUnavailableError
		if !errors.As(err, &unavailable) {
			t.Fatalf("want NativeReviewUnavailableError, got %T: %v", err, err)
		}
	}

	// PrepareNativeTask refuses at binary resolution and never launches.
	marker := filepath.Join(root, "launched")
	executor := NewExecutor()
	_, _, err := executor.PrepareNativeTask(context.Background(), &NativeTaskRequest{
		ActorPTID: "actor", RecordID: "record", Model: "native-model",
		Command: []string{missing}, Workspace: root,
		Environment: map[string]string{"PEERS_TEST_LAUNCH": marker},
		Review:      &NativeReviewConfig{URL: "http://127.0.0.1:1/mcp", Token: "test-token"},
		Prompt:      "review evidence",
	}, root)
	if err == nil {
		t.Fatal("missing binary must reject PrepareNativeTask")
	}
	var execErr *ExecutionError
	if !errors.As(err, &execErr) || execErr.Kind != FailureBinaryMissing {
		t.Fatalf("want FailureBinaryMissing, got %T: %v", err, err)
	}
	if _, statErr := os.Stat(marker); !errors.Is(statErr, os.ErrNotExist) {
		t.Fatalf("executor must not launch when binary is missing, statErr=%v", statErr)
	}
}
