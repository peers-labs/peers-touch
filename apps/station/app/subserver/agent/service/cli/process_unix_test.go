//go:build !windows

package cli

import (
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

func TestRunProcessCancellationTerminatesProcessGroup(t *testing.T) {
	root := t.TempDir()
	childPIDPath := filepath.Join(root, "child.pid")
	commandPath := writeExecutable(t, root, "provider", `#!/bin/sh
trap '' TERM
sleep 30 &
child_pid=$!
printf '%s\n' "$child_pid" > "$1"
wait "$child_pid"
`)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	result := make(chan error, 1)
	go func() {
		_, err := RunProcess(ctx, ProcessRequest{
			Command: []string{commandPath, childPIDPath}, Workspace: root,
			Environment: os.Environ(), Timeout: 5 * time.Second, TerminationGrace: 20 * time.Millisecond,
		}, func(_ context.Context, stdout io.Reader) error { _, err := io.Copy(io.Discard, stdout); return err })
		result <- err
	}()

	deadline := time.Now().Add(2 * time.Second)
	for {
		if _, err := os.Stat(childPIDPath); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("child process did not start")
		}
		time.Sleep(10 * time.Millisecond)
	}
	cancel()
	select {
	case err := <-result:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("Execute() error = %v, want cancellation", err)
		}
	case <-time.After(time.Second):
		t.Fatal("Execute() did not return after cancellation")
	}

	rawPID, err := os.ReadFile(childPIDPath)
	if err != nil {
		t.Fatalf("read child pid: %v", err)
	}
	childPID, err := strconv.Atoi(strings.TrimSpace(string(rawPID)))
	if err != nil {
		t.Fatalf("parse child pid: %v", err)
	}
	deadline = time.Now().Add(time.Second)
	for {
		err = syscall.Kill(childPID, 0)
		if errors.Is(err, syscall.ESRCH) {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("child process %d survived timeout", childPID)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestAuxiliaryCommandCancellationTerminatesPipeHoldingChild(t *testing.T) {
	root := t.TempDir()
	childPIDPath := filepath.Join(root, "auxiliary-child.pid")
	commandPath := writeExecutable(t, root, "installer", `#!/bin/sh
sleep 30 &
printf '%s\n' "$!" > "$1"
wait
`)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	result := make(chan error, 1)
	go func() {
		_, err := RunProcess(ctx, ProcessRequest{
			Command: []string{commandPath, childPIDPath}, Workspace: root,
			Environment: os.Environ(), TerminationGrace: 20 * time.Millisecond,
		}, func(_ context.Context, stdout io.Reader) error {
			_, err := io.Copy(io.Discard, stdout)
			return err
		})
		result <- err
	}()
	deadline := time.Now().Add(time.Second)
	for {
		if _, err := os.Stat(childPIDPath); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("installer child did not start")
		}
		time.Sleep(5 * time.Millisecond)
	}
	childPID := readProcessID(t, childPIDPath)
	cancel()
	select {
	case err := <-result:
		if err == nil {
			t.Fatal("cancelled auxiliary command succeeded")
		}
	case <-time.After(time.Second):
		t.Fatal("child kept installation output pipes open after cancellation")
	}
	waitForProcessExit(t, childPID, time.Second)
}

func TestRunProcessNormalExitTerminatesRemainingProcessGroup(t *testing.T) {
	root := t.TempDir()
	childPIDPath := filepath.Join(root, "child.pid")
	commandPath := writeExecutable(t, root, "provider", `#!/bin/sh
sh -c 'trap "" TERM; exec sleep 30' </dev/null >/dev/null 2>&1 &
child_pid=$!
printf '%s\n' "$child_pid" > "$1"
printf '%s\n' '{"type":"done","content":"complete"}'
`)
	var output strings.Builder
	_, err := RunProcess(context.Background(), ProcessRequest{
		Command: []string{commandPath, childPIDPath}, Workspace: root,
		Environment: os.Environ(), TerminationGrace: 20 * time.Millisecond,
	}, func(_ context.Context, stdout io.Reader) error { _, err := io.Copy(&output, stdout); return err })
	if err != nil {
		t.Fatalf("Execute() error = %v", err)
	}
	if !strings.Contains(output.String(), "complete") {
		t.Fatalf("RunProcess() output = %q", output.String())
	}

	childPID := readProcessID(t, childPIDPath)
	t.Cleanup(func() {
		_ = syscall.Kill(childPID, syscall.SIGKILL)
	})
	waitForProcessExit(t, childPID, time.Second)
}

func TestSuperviseProcessStopsGraceWaitWhenProcessCompletes(t *testing.T) {
	command := exec.Command("sh", "-c", "trap '' TERM; sleep 30")
	group, err := prepareRunProcessGroup(command)
	if err != nil {
		t.Fatal(err)
	}
	defer group.close()
	if err := command.Start(); err != nil {
		t.Fatalf("start process: %v", err)
	}
	if err := group.attach(command.Process); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = killProcessGroup(command.Process)
		_ = command.Wait()
	})

	ctx, cancel := context.WithCancel(context.Background())
	processDone := make(chan struct{})
	supervisorDone := superviseRunProcessGroup(
		ctx,
		group,
		processDone,
		2*time.Second,
	)
	cancel()
	close(processDone)

	select {
	case <-supervisorDone:
	case <-time.After(200 * time.Millisecond):
		t.Fatal("supervisor did not stop when process completed during grace wait")
	}
	if err := syscall.Kill(command.Process.Pid, 0); err != nil {
		t.Fatalf("process received a post-completion kill: %v", err)
	}
}

func readProcessID(t *testing.T, path string) int {
	t.Helper()
	rawPID, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read child pid: %v", err)
	}
	processID, err := strconv.Atoi(strings.TrimSpace(string(rawPID)))
	if err != nil {
		t.Fatalf("parse child pid: %v", err)
	}

	return processID
}

func waitForProcessExit(t *testing.T, processID int, timeout time.Duration) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for {
		err := syscall.Kill(processID, 0)
		if errors.Is(err, syscall.ESRCH) {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("child process %d survived process-group teardown", processID)
		}
		time.Sleep(10 * time.Millisecond)
	}
}
