//go:build !windows

package cli

import (
	"bufio"
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestRunProcessStderrProgressFailureJoinsPipeHoldingDescendants(t *testing.T) {
	root := t.TempDir()
	pidPath := filepath.Join(root, "child.pid")
	program := writeExecutable(t, root, "installer", `#!/bin/sh
sleep 30 &
printf '%s\n' "$!" > "$1"
printf 'progress\n' >&2
wait
`)
	rejected := errors.New("progress observer failed")
	_, err := RunProcess(context.Background(), ProcessRequest{
		Command: []string{program, pidPath}, Workspace: root, Environment: os.Environ(),
		Timeout: time.Second, TerminationGrace: 20 * time.Millisecond,
		StderrConsumer: func(_ context.Context, stderr io.Reader) error {
			scanner := bufio.NewScanner(stderr)
			if !scanner.Scan() || scanner.Text() != "progress" {
				return errors.New("original stderr progress was missing")
			}
			return rejected
		},
	}, func(_ context.Context, output io.Reader) error {
		_, err := io.Copy(io.Discard, output)
		return err
	})
	if !errors.Is(err, rejected) || !IsFailureKind(err, FailureOutput) {
		t.Fatal("progress failure was lost or became successful completion", err)
	}
	waitForProcessExit(t, readProcessID(t, pidPath), time.Second)
}

func TestRunProcessStderrProgressRetainsOriginalBoundedDiagnostics(t *testing.T) {
	root := t.TempDir()
	program := writeExecutable(t, root, "installer", "#!/bin/sh\nprintf 'one\\ntwo\\n' >&2\nprintf 'ready\\n'\n")
	var progress []string
	result, err := RunProcess(context.Background(), ProcessRequest{
		Command: []string{program}, Workspace: root, Environment: os.Environ(),
		StderrConsumer: func(_ context.Context, stderr io.Reader) error {
			scanner := bufio.NewScanner(stderr)
			for scanner.Scan() {
				progress = append(progress, scanner.Text())
			}
			return scanner.Err()
		},
	}, func(_ context.Context, output io.Reader) error {
		_, err := io.Copy(io.Discard, output)
		return err
	})
	if err != nil || result == nil || result.Stderr != "one\ntwo\n" || strings.Join(progress, ",") != "one,two" {
		t.Fatal("original stderr diagnostics/progress were not preserved", result, progress, err)
	}
}
