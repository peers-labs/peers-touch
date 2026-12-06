//go:build windows

package cli

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unsafe"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli/environment"
	"golang.org/x/sys/windows"
)

func TestNativeRecoveryWindowsKilledOriginalOwner(t *testing.T) {
	for _, variant := range []string{"held-job", "tampered-receipt"} {
		t.Run(variant, func(t *testing.T) {
			home := filepath.Join(t.TempDir(), "runtime-home-0123456789abcdef0123456789abcdef")
			if _, err := environment.Build(home, nil, nil); err != nil {
				t.Fatal(err)
			}
			ticket, err := NewNativeRecoveryTicket("ptid:recovery", "agent", "conversation",
				"attempt", filepath.Base(home), "original-device-location")
			if err != nil {
				t.Fatal(err)
			}
			ready := filepath.Join(home, "ready")
			body, err := json.Marshal(windowsRecoveryFixtureRequest{Home: home, Ticket: ticket})
			if err != nil {
				t.Fatal(err)
			}
			helper := windowsJobCommand("recovery-owner", ready)
			helper.Stdin = bytes.NewReader(body)
			output, err := helper.StdoutPipe()
			if err != nil {
				t.Fatal(err)
			}
			if err := helper.Start(); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = helper.Process.Kill(); _ = helper.Wait() })
			scanner := bufio.NewScanner(output)
			if !scanner.Scan() || scanner.Text() != "descendant-ready" {
				t.Fatal("original helper did not run its native descendant")
			}
			descendant := windowsJobDescendant(t, ready)
			root, err := os.OpenRoot(filepath.Join(home, ".native-recovery"))
			if err != nil {
				t.Fatal(err)
			}
			defer root.Close()
			record, err := readNativeRecovery(root, ticket)
			if err != nil || record.State != "running" || record.Process == nil ||
				record.Process.JobName == "" || record.Process.BootID == "" {
				t.Fatal("actual original Job/boot was not sealed before native work", err)
			}
			for _, entry := range record.Environment {
				if strings.Contains(entry, record.Process.JobName) {
					t.Fatal("secret recovery Job name entered the native environment")
				}
			}
			name, _ := windows.UTF16PtrFromString(record.Process.JobName)
			handle, _, _ := nativeOpenJob.Call(0x0004|0x0008, 0, uintptr(unsafe.Pointer(name)))
			if handle == 0 {
				t.Fatal("original location observer could not retain the exact Job")
			}
			held := windows.Handle(handle)
			defer func() {
				_ = windows.TerminateJobObject(held, 1)
				_, _ = windows.WaitForSingleObject(descendant, 3000)
				_ = windows.CloseHandle(held)
			}()
			// A separate native process is not part of this original Job.
			foreign := windowsJobCommand("descendant", filepath.Join(t.TempDir(), "foreign"))
			foreign.Stdout, foreign.Stderr = io.Discard, io.Discard
			if err := foreign.Start(); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = foreign.Process.Kill(); _ = foreign.Wait() })
			foreignHandle, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(foreign.Process.Pid))
			if err != nil {
				t.Fatal(err)
			}
			defer windows.CloseHandle(foreignHandle)
			if err := helper.Process.Kill(); err != nil {
				t.Fatal(err)
			}
			if helper.Wait() == nil {
				t.Fatal("independent helper interruption was not observed")
			}
			if variant == "tampered-receipt" {
				sealed, err := root.ReadFile(ticket.ID)
				if err != nil {
					t.Fatal(err)
				}
				sealed[len(sealed)-1] ^= 1
				file, err := root.OpenFile(ticket.ID, os.O_WRONLY|os.O_TRUNC, 0600)
				if err != nil {
					t.Fatal(err)
				}
				_, writeErr := file.Write(sealed)
				closeErr := file.Close()
				if writeErr != nil || closeErr != nil {
					t.Fatal("could not exercise actual receipt corruption")
				}
			}
			stopCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			err = RecoverNativeInvocation(stopCtx, home, ticket)
			if variant == "held-job" {
				if err != nil {
					t.Fatal("original held Job did not recover after helper loss", err)
				}
				state, waitErr := windows.WaitForSingleObject(descendant, 0)
				if waitErr != nil || state != windows.WAIT_OBJECT_0 {
					t.Fatal("recovery returned before the original descendant stopped")
				}
				final, err := readNativeRecovery(root, ticket)
				if err != nil || final.State != "finished" {
					t.Fatal("confirmed Job cleanup did not seal the final receipt", err)
				}
			} else {
				if err == nil {
					t.Fatal("tampered receipt became confirmed cleanup")
				}
				if variant == "tampered-receipt" {
					state, waitErr := windows.WaitForSingleObject(descendant, 0)
					if waitErr != nil || state != uint32(windows.WAIT_TIMEOUT) {
						t.Fatal("unverified recovery acted on a native process")
					}
				}
				if _, err := root.Stat(ticket.ID); err != nil {
					t.Fatal("failed recovery discarded its original capsule")
				}
			}
			if state, err := windows.WaitForSingleObject(foreignHandle, 0); err != nil ||
				state != uint32(windows.WAIT_TIMEOUT) {
				t.Fatal("recovery affected a foreign process")
			}
		})
	}
}

func TestNativeRecoveryWindowsMissingJobCannotBecomeShutdownReceipt(t *testing.T) {
	boot, err := nativeWindowsBootID()
	if err != nil {
		t.Fatal(err)
	}
	var session uint32
	if err := windows.ProcessIdToSessionId(windows.GetCurrentProcessId(), &session); err != nil {
		t.Fatal(err)
	}
	// Use the test's own live PID: recovery must never use it as a signal
	// target when the authenticated kernel Job handle is unavailable.
	pid := os.Getpid()
	original := &nativeProcessIdentity{PID: pid, Group: pid, Start: 1,
		BootID: boot, WindowsSession: session, JobName: nativeWindowsJobPrefix + strings.Repeat("0", 64)}
	if err := recoverNativeProcesses(context.Background(), original, "original"); err == nil {
		t.Fatal("missing original Job became a completed shutdown observation")
	}
}
