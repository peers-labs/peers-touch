//go:build windows

package cli

import (
	"bufio"
	"context"
	"encoding/json"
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
	"unsafe"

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
	if mode == "admission-parent" {
		_, _ = os.Stdout.WriteString("parent-ready\n")
		if _, err := io.ReadFull(os.Stdin, make([]byte, 1)); err != nil {
			os.Exit(83)
		}
		child := windowsJobCommand("descendant", ready)
		if err := child.Start(); !errors.Is(err, windows.ERROR_NOT_ENOUGH_QUOTA) {
			if err == nil {
				_ = child.Process.Kill()
				_ = child.Wait()
			}
			os.Exit(84)
		}
		_, _ = os.Stdout.WriteString("late-refused\n")
		time.Sleep(30 * time.Second)
		os.Exit(0)
	}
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
		// Publish complete PID bytes before either readiness observation.
		// Creating the final file first lets another process read it empty.
		if err := os.WriteFile(ready+".writing", []byte(strconv.Itoa(os.Getpid())), 0600); err != nil {
			os.Exit(71)
		}
		if err := os.Rename(ready+".writing", ready); err != nil {
			os.Exit(71)
		}
		_, _ = os.Stdout.WriteString("descendant-ready\n")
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
				t.Fatalf("%v (cause: %v)", err, errors.Unwrap(err))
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

func suspendedWindowsJobMembers(t *testing.T) (windows.Handle, []*exec.Cmd, []windows.Handle) {
	t.Helper()
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	limits := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{}
	limits.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if _, err := windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation,
		uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits))); err != nil {
		_ = windows.CloseHandle(job)
		t.Fatal(err)
	}
	var commands []*exec.Cmd
	var handles []windows.Handle
	t.Cleanup(func() {
		_ = windows.TerminateJobObject(job, 1)
		for _, command := range commands {
			_ = command.Wait()
		}
		for _, handle := range handles {
			if handle != 0 {
				_ = windows.CloseHandle(handle)
			}
		}
		_ = windows.CloseHandle(job)
	})
	for range 2 {
		command := windowsJobCommand("descendant", filepath.Join(t.TempDir(), "ready"))
		command.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.CREATE_SUSPENDED}
		if err := command.Start(); err != nil {
			t.Fatal(err)
		}
		commands = append(commands, command)
		handle, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE|
			windows.PROCESS_QUERY_LIMITED_INFORMATION|windows.SYNCHRONIZE, false, uint32(command.Process.Pid))
		if err != nil {
			_ = command.Process.Kill()
			t.Fatal(err)
		}
		handles = append(handles, handle)
		if err := windows.AssignProcessToJobObject(job, handle); err != nil {
			_ = command.Process.Kill()
			t.Fatal(err)
		}
	}
	return job, commands, handles
}

func TestWindowsJobShutdownClosesAdmissionBeforeMemberCapture(t *testing.T) {
	ready := filepath.Join(t.TempDir(), "late-ready")
	command := windowsJobCommand("admission-parent", ready)
	stdin, err := command.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	defer stdin.Close()
	stdout, err := command.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	defer stdout.Close()
	prepared, err := prepareRunProcessGroup(command)
	if err != nil {
		t.Fatal(err)
	}
	group := prepared.(*windowsRunProcessGroup)
	group.setTerminationGrace(time.Second)
	defer group.close()
	if err := command.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = command.Process.Kill(); _ = command.Wait() })
	if err := group.attach(command.Process); err != nil {
		t.Fatal(err)
	}
	if err := group.resume(); err != nil {
		t.Fatal(err)
	}
	reader := bufio.NewReader(stdout)
	if line, err := reader.ReadString('\n'); err != nil || line != "parent-ready\n" {
		t.Fatal("original member did not start", line, err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := sealNativeWindowsJob(ctx, group.job); err != nil {
		t.Fatal(err)
	}
	members, err := nativeWindowsJobMembers(ctx, group.job)
	if err != nil || len(members) != 1 {
		t.Fatal("original membership was not retained", len(members), err)
	}
	defer func() {
		for _, member := range members {
			_ = windows.CloseHandle(member)
		}
	}()
	// The late launch comes from an actual existing Job member, exercising
	// automatic child association rather than a foreign suspended Start.
	if _, err := stdin.Write([]byte("s")); err != nil {
		t.Fatal(err)
	}
	if line, err := reader.ReadString('\n'); err != nil || line != "late-refused\n" {
		t.Fatal("late child creation was not refused", line, err)
	}
	if _, err := os.Stat(ready); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("late descendant executed user code", err)
	}
	if state, err := windows.WaitForSingleObject(members[0], 0); err != nil || state != uint32(windows.WAIT_TIMEOUT) {
		t.Fatal("admission seal discarded an original member", state, err)
	}
	if err := group.shutdown(time.Second); err != nil {
		t.Fatal(err)
	}
	if err := waitNativeWindowsJob(ctx, group.job, members); err != nil {
		t.Fatal(err)
	}
	if state, err := windows.WaitForSingleObject(members[0], 0); err != nil || state != windows.WAIT_OBJECT_0 {
		t.Fatal("shutdown returned before an original member signalled", state, err)
	}
}

func TestWindowsJobCaptureRetainsVerifiedHandlesOnDeniedMember(t *testing.T) {
	job, _, _ := suspendedWindowsJobMembers(t)
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if err := sealNativeWindowsJob(ctx, job); err != nil {
		t.Fatal(err)
	}
	calls := 0
	members, err := captureNativeWindowsJobMembers(ctx, job, func(access uint32, inherit bool, pid uint32) (windows.Handle, error) {
		calls++
		if calls == 2 {
			return 0, windows.ERROR_ACCESS_DENIED
		}
		return windows.OpenProcess(access, inherit, pid)
	})
	if !errors.Is(err, windows.ERROR_ACCESS_DENIED) || len(members) != 1 {
		t.Fatal("partial capture lost its original handle or denied error", len(members), err)
	}
	defer windows.CloseHandle(members[0])
	if err := windows.TerminateJobObject(job, 1); err != nil {
		t.Fatal(err)
	}
	if err := waitNativeWindowsJob(ctx, job, members); err != nil {
		t.Fatal("verified handle was not joined on capture failure", err)
	}
	if state, err := windows.WaitForSingleObject(members[0], 0); err != nil || state != windows.WAIT_OBJECT_0 {
		t.Fatal("partial capture's original member remained live", state, err)
	}
}

func TestWindowsJobCaptureRevalidatesNaturallyDestroyedMember(t *testing.T) {
	job, commands, handles := suspendedWindowsJobMembers(t)
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if err := sealNativeWindowsJob(ctx, job); err != nil {
		t.Fatal(err)
	}
	calls := 0
	members, err := captureNativeWindowsJobMembers(ctx, job, func(access uint32, inherit bool, pid uint32) (windows.Handle, error) {
		calls++
		if calls == 2 {
			for index, command := range commands {
				if uint32(command.Process.Pid) == pid {
					if err := command.Process.Kill(); err != nil {
						return 0, err
					}
					_ = command.Wait() // releases the original Start handle
					_ = windows.CloseHandle(handles[index])
					handles[index] = 0
				}
			}
		}
		return windows.OpenProcess(access, inherit, pid)
	})
	defer func() {
		for _, member := range members {
			_ = windows.CloseHandle(member)
		}
	}()
	if err != nil || len(members) < 1 {
		t.Fatal("natural member exit became an unconfirmed capture", len(members), err)
	}
	if err := windows.TerminateJobObject(job, 1); err != nil {
		t.Fatal(err)
	}
	if err := waitNativeWindowsJob(ctx, job, members); err != nil {
		t.Fatal(err)
	}
}

func TestWindowsJobStopDeadlineIncludesContentionAndEmptyInventory(t *testing.T) {
	job, _, _ := suspendedWindowsJobMembers(t)
	group := &windowsRunProcessGroup{job: job}
	group.setTerminationGrace(20 * time.Millisecond)
	group.stopMu.Lock()
	began := time.Now()
	err := group.kill()
	group.stopMu.Unlock()
	defer group.stopCancel()
	if err == nil || time.Since(began) > 200*time.Millisecond {
		t.Fatal("stop-owner contention was outside the original budget", err, time.Since(began))
	}
	ctx := group.stopContext()
	if err := ctx.Err(); err == nil {
		t.Fatal("original stop context did not expire")
	}
	if err := group.shutdown(time.Second); err == nil || group.stopContext() != ctx {
		t.Fatal("shutdown renewed the exhausted stop budget", err)
	}
	if err := waitNativeWindowsJob(ctx, job, nil); err == nil {
		t.Fatal("expired empty-inventory cleanup became success")
	}
}
