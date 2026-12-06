//go:build !windows

package cli

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestRunProcessDrainsOutputWhileWritingInput(t *testing.T) {
	workspace := t.TempDir()
	input := strings.Repeat("input\n", 40000)
	var output strings.Builder
	result, err := RunProcess(context.Background(), ProcessRequest{
		Command:   []string{"sh", "-c", "head -c 262144 /dev/zero; cat >/dev/null; printf finished"},
		Workspace: workspace, Input: &input, Timeout: 3 * time.Second,
	}, func(_ context.Context, stdout io.Reader) error {
		_, err := io.Copy(&output, stdout)
		return err
	})
	if err != nil || result == nil || output.Len() != 262144+len("finished") ||
		!strings.HasSuffix(output.String(), "finished") {
		t.Fatalf("duplex process result=%+v, error=%v, bytes=%d", result, err, output.Len())
	}
}

func TestRunProcessRejectsBeforeLaunchWithoutSideEffects(t *testing.T) {
	workspace := t.TempDir()
	denied := errors.New("authority revoked")
	started, cleaned := false, false
	_, err := RunProcess(context.Background(), ProcessRequest{
		Command: []string{"sh", "-c", "touch launched"}, Workspace: workspace,
		BeforeLaunch: func(context.Context) error { return denied },
		Started:      func() { started = true }, AfterExit: func() error { cleaned = true; return nil },
	}, func(_ context.Context, stdout io.Reader) error {
		_, err := io.Copy(io.Discard, stdout)
		return err
	})
	_, statErr := os.Stat(filepath.Join(workspace, "launched"))
	if !errors.Is(err, denied) || started || cleaned || !os.IsNotExist(statErr) {
		t.Fatalf("denied launch error=%v, started=%v, cleanup=%v, file=%v", err, started, cleaned, statErr)
	}
}

func TestRunProcessJoinsCleanupOnAllStartedExits(t *testing.T) {
	for _, test := range []struct {
		name    string
		command string
		consume OutputConsumer
		kind    FailureKind
	}{
		{"success", "printf complete", discardProcessOutput, ""},
		{"exit", "printf secret-diagnostic >&2; exit 7", discardProcessOutput, FailureExit},
		{"timeout", "sleep 5", discardProcessOutput, FailureTimeout},
		{"consumer", "printf output; sleep 5", func(_ context.Context, stdout io.Reader) error {
			var one [1]byte
			_, _ = stdout.Read(one[:])
			return &ExecutionError{Kind: FailureOutput, Cause: errors.New("consumer failed")}
		}, FailureOutput},
	} {
		t.Run(test.name, func(t *testing.T) {
			cleaned := false
			start := time.Now()
			result, err := RunProcess(context.Background(), ProcessRequest{
				Command: []string{"sh", "-c", test.command}, Workspace: t.TempDir(),
				Timeout: 100 * time.Millisecond, TerminationGrace: 10 * time.Millisecond,
				AfterExit: func() error { cleaned = true; return nil },
			}, test.consume)
			if !cleaned || result == nil || time.Since(start) > time.Second {
				t.Fatalf("process was not joined: result=%+v, error=%v, cleanup=%v", result, err, cleaned)
			}
			if test.kind == "" {
				if err != nil {
					t.Fatal(err)
				}
			} else if !IsFailureKind(err, test.kind) {
				t.Fatalf("error=%v, want %s", err, test.kind)
			}
			if err != nil && strings.Contains(err.Error(), "secret-diagnostic") {
				t.Fatal("process diagnostic escaped the error boundary")
			}
		})
	}
}

func discardProcessOutput(_ context.Context, stdout io.Reader) error {
	_, err := io.Copy(io.Discard, stdout)
	return err
}
