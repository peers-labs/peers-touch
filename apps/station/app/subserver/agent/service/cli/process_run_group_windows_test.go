//go:build windows

package cli

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli/environment"
	"golang.org/x/sys/windows"
)

const windowsJobFixtureMode = "PT_NATIVE_WINDOWS_JOB_FIXTURE"

type windowsRecoveryFixtureRequest struct {
	Home   string
	Ticket *NativeRecoveryTicket
}

func windowsJobCommand(mode, ready string) *exec.Cmd {
	command := exec.Command(os.Args[0], "-test.run=^TestRunProcessWindowsJobFixture$")
	command.Env = append(os.Environ(), windowsJobFixtureMode+"="+mode, "PT_NATIVE_WINDOWS_JOB_READY="+ready)
	return command
}

func TestRunProcessWindowsJobFixture(t *testing.T) {
	mode := os.Getenv(windowsJobFixtureMode)
	if mode == "" {
		return
	}
	ready := os.Getenv("PT_NATIVE_WINDOWS_JOB_READY")
	if mode == "custody-recover" {
		var original windowsRecoveryFixtureRequest
		if json.NewDecoder(os.Stdin).Decode(&original) != nil {
			os.Exit(81)
		}
		if err := RecoverNativeInvocation(context.Background(), original.Home, original.Ticket); err != nil {
			os.Exit(82)
		}
		os.Exit(0)
	}
	if mode == "descendant" {
		_, _ = os.Stdout.WriteString("descendant-ready\n")
		if err := os.WriteFile(ready, []byte(strconv.Itoa(os.Getpid())), 0600); err != nil {
			os.Exit(71)
		}
		time.Sleep(30 * time.Second)
		os.Exit(0)
	}
	if mode == "owner" || mode == "recovery-owner" || mode == "custody-owner" {
		command := windowsJobCommand("running", ready)
		request := ProcessRequest{
			Command: command.Args, Workspace: filepath.Dir(ready), Environment: command.Env,
			Timeout: 30 * time.Second,
		}
		var owner *NativeRecoveryOwner
		if mode == "recovery-owner" || mode == "custody-owner" {
			var original windowsRecoveryFixtureRequest
			if json.NewDecoder(os.Stdin).Decode(&original) != nil {
				os.Exit(76)
			}
			if mode == "custody-owner" {
				if _, err := environment.Build(original.Home, nil, nil); err != nil {
					os.Exit(80)
				}
			}
			var err error
			owner, err = AcquireNativeRecovery(context.Background(), original.Home, original.Ticket, "")
			if err != nil {
				os.Exit(77)
			}
			defer owner.Close()
			if mode == "custody-owner" {
				owner.custody = os.Stderr
			}
			request, err = owner.Bind(request, "codex")
			if err != nil {
				os.Exit(78)
			}
		}
		_, err := RunProcess(context.Background(), request, func(_ context.Context, output io.Reader) error {
			_, err := io.Copy(os.Stdout, output)
			return err
		})
		if finishErr := owner.Finish(err); finishErr != nil {
			os.Exit(79)
		}
		if err != nil {
			os.Exit(74)
		}
		os.Exit(0)
	}
	child := windowsJobCommand("descendant", ready)
	child.Stdout, child.Stderr = os.Stdout, os.Stderr
	if err := child.Start(); err != nil {
		os.Exit(72)
	}
	deadline := time.Now().Add(3 * time.Second)
	for {
		if _, err := os.Stat(ready); err == nil {
			break
		}
		if time.Now().After(deadline) {
			os.Exit(73)
		}
		time.Sleep(10 * time.Millisecond)
	}
	if mode == "running" {
		_ = child.Wait()
	} else if mode == "exits" {
		// Let the observer retain the descendant's real handle before this
		// leader exits and its original Job stops the descendant.
		for {
			if _, err := os.Stat(ready + ".observed"); err == nil {
				break
			}
			if time.Now().After(deadline) {
				os.Exit(75)
			}
			time.Sleep(10 * time.Millisecond)
		}
	}
	os.Exit(0)
}

func windowsJobDescendant(t *testing.T, ready string) windows.Handle {
	t.Helper()
	raw, err := os.ReadFile(ready)
	if err != nil {
		t.Fatal(err)
	}
	pid, err := strconv.ParseUint(string(raw), 10, 32)
	if err != nil {
		t.Fatal(err)
	}
	handle, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION|windows.SYNCHRONIZE, false, uint32(pid))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = windows.CloseHandle(handle) })
	return handle
}

func TestRunProcessWindowsJobStopsPipeHoldingDescendant(t *testing.T) {
	for _, mode := range []string{"exits", "running"} {
		t.Run(mode, func(t *testing.T) {
			workspace := t.TempDir()
			ready := filepath.Join(workspace, "ready")
			command := windowsJobCommand(mode, ready)
			var descendant windows.Handle
			cleaned := false
			began := time.Now()
			result, err := RunProcess(context.Background(), ProcessRequest{
				Command: command.Args, Workspace: workspace, Environment: command.Env,
				Timeout: 2 * time.Second, TerminationGrace: time.Second,
				AfterExit: func() error {
					cleaned = true
					if descendant == 0 {
						return errors.New("test did not observe its original descendant")
					}
					state, err := windows.WaitForSingleObject(descendant, 0)
					if err != nil || state != windows.WAIT_OBJECT_0 {
						return errors.New("descendant still alive at invocation cleanup")
					}
					return nil
				},
			}, func(_ context.Context, stdout io.Reader) error {
				// Keep a real OS handle while the original Job still owns the
				// process; the assertion cannot observe a recycled PID.
				deadline := time.Now().Add(3 * time.Second)
				for {
					if _, err := os.Stat(ready); err == nil {
						break
					}
					if time.Now().After(deadline) {
						return errors.New("descendant did not start")
					}
					time.Sleep(10 * time.Millisecond)
				}
				descendant = windowsJobDescendant(t, ready)
				if err := os.WriteFile(ready+".observed", nil, 0600); err != nil {
					return err
				}
				_, err := io.Copy(io.Discard, stdout)
				return err
			})
			if !cleaned || result == nil || time.Since(began) > 5*time.Second {
				t.Fatalf("original invocation did not join: result=%+v err=%v", result, err)
			}
			if mode == "exits" && err != nil {
				t.Fatal(err)
			}
			if mode == "running" && !IsFailureKind(err, FailureTimeout) {
				t.Fatalf("timeout was lost: %v", err)
			}
		})
	}
}

func TestRunProcessWindowsJobClosesOnOriginalOwnerLoss(t *testing.T) {
	ready := filepath.Join(t.TempDir(), "ready")
	foreignReady := filepath.Join(t.TempDir(), "foreign-ready")
	foreign := windowsJobCommand("descendant", foreignReady)
	if err := foreign.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = foreign.Process.Kill(); _ = foreign.Wait() })
	foreignHandle, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(foreign.Process.Pid))
	if err != nil {
		t.Fatal(err)
	}
	defer windows.CloseHandle(foreignHandle)
	command := windowsJobCommand("owner", ready)
	stdout, err := command.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	defer stdout.Close()
	if err := command.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = command.Process.Kill(); _ = command.Wait() })
	deadline := time.Now().Add(3 * time.Second)
	for {
		if _, err := os.Stat(ready); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("descendant did not start")
		}
		time.Sleep(10 * time.Millisecond)
	}
	descendant := windowsJobDescendant(t, ready)
	// Kill the actual original helper. Only the OS closes its non-inherited
	// Job handle; no descendant signal or ancestry lookup participates.
	if err := command.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	state, err := windows.WaitForSingleObject(descendant, 3000)
	if err != nil || state != windows.WAIT_OBJECT_0 {
		t.Fatalf("original Job closure left a live descendant: state=%d err=%v", state, err)
	}
	body, err := io.ReadAll(stdout)
	if err != nil || !strings.Contains(string(body), "descendant-ready") {
		t.Fatalf("original descendant pipe did not join: %v", err)
	}
	_ = command.Wait()
	state, err = windows.WaitForSingleObject(foreignHandle, 0)
	if err != nil || state != uint32(windows.WAIT_TIMEOUT) {
		t.Fatalf("owned Job cleanup stopped a foreign process: state=%d err=%v", state, err)
	}
}

func TestRunProcessWindowsJobStartReceiptPrecedesUserCode(t *testing.T) {
	workspace := t.TempDir()
	ready := filepath.Join(workspace, "ready")
	command := windowsJobCommand("running", ready)
	receiptDenied := errors.New("receipt denied")
	started := false
	_, err := RunProcess(context.Background(), ProcessRequest{
		Command: command.Args, Workspace: workspace, Environment: command.Env,
		Timeout: time.Second,
		ProcessStarted: func(*os.Process) error {
			if _, err := os.Stat(ready); !errors.Is(err, os.ErrNotExist) {
				t.Fatal("user code ran before its original Start receipt")
			}
			return receiptDenied
		},
		Started: func() { started = true },
	}, func(_ context.Context, output io.Reader) error {
		_, err := io.Copy(io.Discard, output)
		return err
	})
	if !errors.Is(err, receiptDenied) || started {
		t.Fatalf("failed receipt allowed native execution: started=%v err=%v", started, err)
	}
	if _, err := os.Stat(ready); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("failed receipt permitted a native child")
	}
}
