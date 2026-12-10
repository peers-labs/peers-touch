//go:build windows

package cli

import (
	"context"
	"encoding/json"
	"errors"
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

type windowsCustodyWriter func([]byte) (int, error)

func (write windowsCustodyWriter) Write(body []byte) (int, error) { return write(body) }

func TestNativeProcessCustodyWindowsRecordAndAckPrecedeResume(t *testing.T) {
	for _, variant := range []string{"acknowledged", "cancelled", "deadline"} {
		t.Run(variant, func(t *testing.T) {
			home := filepath.Join(t.TempDir(), "runtime-home-0123456789abcdef0123456789abcdef")
			if _, err := environment.Build(home, nil, nil); err != nil {
				t.Fatal(err)
			}
			ticket, err := NewNativeRecoveryTicket("actor", "agent", "conversation", "attempt",
				filepath.Base(home), "original-location")
			if err != nil {
				t.Fatal(err)
			}
			owner, err := AcquireNativeRecovery(context.Background(), home, ticket, "")
			if err != nil {
				t.Fatal(err)
			}
			defer owner.Close()
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			ready := filepath.Join(home, "ready")
			command := windowsJobCommand("running", ready)
			var held windows.Handle
			var observed bool
			owner.custody = windowsCustodyWriter(func(body []byte) (int, error) {
				var receipt nativeWindowsCustodyReceipt
				if json.Unmarshal(body, &receipt) != nil || receipt.Version != 1 {
					t.Fatal("original custody receipt was not bounded JSON")
				}
				record, err := readNativeRecovery(owner.root, ticket)
				if err != nil || record.State != "running" || record.Process == nil ||
					record.Process.JobName != receipt.Name || uint32(record.Process.PID) != receipt.PID ||
					record.Process.Start != receipt.Start {
					t.Fatal("custody preceded its encrypted original Start record", err)
				}
				if _, err := os.Stat(ready); !errors.Is(err, os.ErrNotExist) {
					t.Fatal("native user code ran before custody acknowledgement")
				}
				name, _ := windows.UTF16PtrFromString(receipt.Name)
				handle, _, _ := nativeOpenJob.Call(0x0004|0x0008, 0, uintptr(unsafe.Pointer(name)))
				if handle == 0 {
					t.Fatal("observer could not retain the original kernel Job")
				}
				held, observed = windows.Handle(handle), true
				if variant == "acknowledged" {
					name, _ := windows.UTF16PtrFromString(nativeWindowsAckPrefix +
						strings.TrimPrefix(receipt.Name, nativeWindowsJobPrefix))
					ack, err := windows.OpenEvent(windows.EVENT_MODIFY_STATE, false, name)
					if err != nil {
						t.Fatal(err)
					}
					defer windows.CloseHandle(ack)
					if err := windows.SetEvent(ack); err != nil {
						t.Fatal(err)
					}
				} else if variant == "cancelled" {
					cancel()
				}
				return len(body), nil
			})
			launch, err := owner.Bind(ProcessRequest{
				Command: command.Args, Workspace: home, Environment: command.Env,
				Timeout: time.Second, TerminationGrace: time.Second,
			}, "codex")
			if err != nil {
				t.Fatal(err)
			}
			began := time.Now()
			_, err = RunProcess(ctx, launch, func(_ context.Context, output io.Reader) error {
				_, err := io.Copy(io.Discard, output)
				return err
			})
			if held != 0 {
				defer windows.CloseHandle(held)
			}
			if !observed || err == nil || IsFailureKind(err, FailureCleanup) || time.Since(began) > 4*time.Second {
				t.Fatalf("custody/stop did not join with the original deadline: %v", err)
			}
			if active, queryErr := nativeWindowsJobActiveProcesses(held); queryErr != nil || active != 0 {
				t.Fatal("original native Job was not empty before completion", queryErr)
			}
			_, readyErr := os.Stat(ready)
			if variant == "acknowledged" && readyErr != nil {
				t.Fatal("acknowledgement did not permit real native execution", readyErr)
			}
			if variant != "acknowledged" && !errors.Is(readyErr, os.ErrNotExist) {
				t.Fatal("cancelled custody resumed native code")
			}
			if err := owner.Finish(err); err != nil {
				t.Fatal(err)
			}
			record, err := readNativeRecovery(owner.root, ticket)
			if err != nil || record.State != "finished" {
				t.Fatal("confirmed Start refusal became an unconfirmed cleanup", err)
			}
		})
	}
}

func TestNativeProcessCustodyWindowsCannotUseExistingAck(t *testing.T) {
	nonce := strings.Repeat("e", 64)
	name, _ := windows.UTF16PtrFromString(nativeWindowsAckPrefix + nonce)
	ack, err := windows.CreateEvent(nil, 1, 1, name)
	if err != nil {
		t.Fatal(err)
	}
	defer windows.CloseHandle(ack)
	wrote := false
	err = handoffNativeProcess(context.Background(), &nativeProcessIdentity{
		PID: os.Getpid(), Start: 1, JobName: nativeWindowsJobPrefix + nonce,
	}, windowsCustodyWriter(func(body []byte) (int, error) { wrote = true; return len(body), nil }), nil)
	if err == nil || wrote {
		t.Fatal("pre-existing acknowledgement authorized another invocation")
	}
}
