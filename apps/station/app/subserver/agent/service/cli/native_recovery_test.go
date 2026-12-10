//go:build linux

package cli

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"golang.org/x/sys/unix"
)

type nativeRecoveryChildRequest struct {
	Ticket  *NativeRecoveryTicket
	Home    string
	Program string
}

func TestNativeRecoveryProgramHashIncludesLargeInstalledExecutableTail(t *testing.T) {
	// Match the observed installed TRAE 0.213.1 executable. A sparse file
	// exercises the full byte boundary without retaining a second binary.
	const size int64 = 621697280
	program := filepath.Join(t.TempDir(), "traecli")
	file, err := os.OpenFile(program, os.O_CREATE|os.O_RDWR|os.O_EXCL, 0700)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	if err := file.Truncate(size); err != nil {
		t.Fatal(err)
	}
	tail := []byte("original installed executable tail")
	if _, err := file.WriteAt(tail, size-int64(len(tail))); err != nil {
		t.Fatal(err)
	}
	expected := sha256.New()
	if _, err := io.Copy(expected, file); err != nil {
		t.Fatal(err)
	}
	original, err := nativeRecoveryProgramHash(program)
	if err != nil || original != hex.EncodeToString(expected.Sum(nil)) {
		t.Fatal("recovery rejected or truncated the installed executable", err)
	}
	if _, err := file.WriteAt([]byte("changed"), size-7); err != nil {
		t.Fatal(err)
	}
	changed, err := nativeRecoveryProgramHash(program)
	if err != nil || changed == original {
		t.Fatal("recovery did not authenticate bytes beyond the old 512 MiB boundary", err)
	}
}

func TestNativeRecoveryKilledOriginalOwner(t *testing.T) {
	if os.Getenv("PT_NATIVE_RECOVERY_CHILD") == "1" {
		var input nativeRecoveryChildRequest
		if err := json.NewDecoder(os.Stdin).Decode(&input); err != nil {
			os.Exit(71)
		}
		owner, err := AcquireNativeRecovery(context.Background(), input.Home, input.Ticket, "")
		if err != nil {
			os.Exit(72)
		}
		defer owner.Close()
		env := []string{"PATH=/usr/bin:/bin", "TRAECLI_HOME=" + input.Home,
			"SECRET_VALUE=private-recovery-test-credential"}
		launch, err := owner.Bind(ProcessRequest{Command: []string{input.Program},
			Workspace: input.Home, Environment: env,
			AfterExit: func() error { return stopTraeDaemon(context.Background(), input.Program, input.Home, env) }}, "trae")
		if err != nil {
			os.Exit(73)
		}
		_, err = RunProcess(context.Background(), launch, func(_ context.Context, output io.Reader) error {
			_, err := io.Copy(os.Stdout, output)
			return err
		})
		if err != nil {
			os.Exit(74)
		}
		os.Exit(0)
	}
	for _, corrupt := range []bool{false, true} {
		t.Run(map[bool]string{false: "actual-orphans", true: "tampered-receipt"}[corrupt], func(t *testing.T) {
			home := filepath.Join(t.TempDir(), "runtime-home-0123456789abcdef0123456789abcdef")
			if err := os.Mkdir(home, 0700); err != nil {
				t.Fatal(err)
			}
			ticket, err := NewNativeRecoveryTicket("actor", "agent", "conversation", "original-attempt", filepath.Base(home), "location-hash")
			if err != nil {
				t.Fatal(err)
			}
			program := filepath.Join(t.TempDir(), "traecli")
			script := `#!/bin/sh
set -eu
if [ "${1:-}" = app-server ]; then
  printf '%s' "$TRAECLI_HOME" > original-daemon-stopped
  test "$SECRET_VALUE" = private-recovery-test-credential
  exit 0
fi
setsid /bin/sh -c 'exec sleep 60' >/dev/null 2>&1 &
printf 'ready\n'
exec sleep 60
`
			if err := os.WriteFile(program, []byte(script), 0700); err != nil {
				t.Fatal(err)
			}
			foreign := exec.Command("/bin/sleep", "60")
			configureProcessGroup(foreign)
			if err := foreign.Start(); err != nil {
				t.Fatal(err)
			}
			defer func() { _ = foreign.Process.Kill(); _ = foreign.Wait() }()
			child := exec.Command(os.Args[0], "-test.run=^TestNativeRecoveryKilledOriginalOwner$")
			configureProcessGroup(child)
			child.Env = append(os.Environ(), "PT_NATIVE_RECOVERY_CHILD=1")
			body, _ := json.Marshal(nativeRecoveryChildRequest{Ticket: ticket, Home: home, Program: program})
			child.Stdin = bytes.NewReader(append(body, '\n'))
			stdout, err := child.StdoutPipe()
			if err != nil {
				t.Fatal(err)
			}
			if err := child.Start(); err != nil {
				t.Fatal(err)
			}
			deadline := time.AfterFunc(10*time.Second, func() { _ = child.Process.Kill() })
			defer deadline.Stop()
			line, err := bufio.NewReader(stdout).ReadString('\n')
			if err != nil || line != "ready\n" {
				_ = child.Process.Kill()
				_ = child.Wait()
				t.Fatal("independent original process did not start", err)
			}
			if err := child.Process.Kill(); err != nil {
				t.Fatal(err)
			}
			_ = child.Wait() // helper is dead; its separate child/daemon remain.
			root, lock, err := openNativeRecovery(context.Background(), home, ticket.ID, false)
			if err != nil {
				t.Fatal(err)
			}
			record, err := readNativeRecovery(root, ticket)
			root.Close()
			lock.Close()
			if err != nil || record.State != "running" || record.Process == nil {
				t.Fatal("actual Start did not leave an authenticated receipt", err)
			}
			defer recoverNativeProcesses(context.Background(), record.Process, ticket.ID)
			handles, err := nativeRecoveryHandles(record.Process, ticket.ID)
			for _, handle := range handles {
				unix.Close(handle)
			}
			if err != nil || len(handles) < 2 {
				t.Fatal("test did not retain the real native child and detached daemon", err)
			}
			capsule := filepath.Join(home, ".native-recovery", ticket.ID)
			sealed, err := os.ReadFile(capsule)
			if err != nil || bytes.Contains(sealed, []byte("private-recovery-test-credential")) {
				t.Fatal("private launch credentials were not encrypted", err)
			}
			if corrupt {
				modified := append([]byte{}, sealed...)
				modified[len(modified)-1] ^= 1
				if err := os.WriteFile(capsule, modified, 0600); err != nil {
					t.Fatal(err)
				}
				if err := RecoverNativeInvocation(context.Background(), home, ticket); err == nil {
					t.Fatal("tampered launch receipt authorized process cleanup")
				}
				handles, err := nativeRecoveryHandles(record.Process, ticket.ID)
				for _, handle := range handles {
					unix.Close(handle)
				}
				if err != nil || len(handles) < 2 {
					t.Fatal("rejected receipt changed the live invocation")
				}
				if err := os.WriteFile(capsule, sealed, 0600); err != nil {
					t.Fatal(err)
				}
			}
			if err := RecoverNativeInvocation(context.Background(), home, ticket); err != nil {
				t.Fatal("original recovery did not join the child and daemon", err)
			}
			handles, err = nativeRecoveryHandles(record.Process, ticket.ID)
			for _, handle := range handles {
				unix.Close(handle)
			}
			if err != nil || len(handles) != 0 {
				t.Fatal("recovery left native execution alive", err)
			}
			stopped, err := os.ReadFile(filepath.Join(home, "original-daemon-stopped"))
			if err != nil || string(stopped) != home {
				t.Fatal("recovery did not use the original daemon environment", err)
			}
			if err := foreign.Process.Signal(unix.Signal(0)); err != nil {
				t.Fatal("recovery affected an unrelated process", err)
			}
			if err := RecoverNativeInvocation(context.Background(), home, ticket); err != nil {
				t.Fatal("confirmed recovery was not safely replayable", err)
			}
		})
	}
}

func TestNativeRecoveryRefusesMissingActualStartAndReleasesReviewCwd(t *testing.T) {
	home := filepath.Join(t.TempDir(), "runtime-home-abcdef0123456789abcdef0123456789")
	if err := os.Mkdir(home, 0700); err != nil {
		t.Fatal(err)
	}
	ticket, err := NewNativeRecoveryTicket("actor", "agent", "conversation", "attempt", filepath.Base(home), "location")
	if err != nil {
		t.Fatal(err)
	}
	review, err := os.MkdirTemp("", "peers-touch-native-review-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(review)
	owner, err := AcquireNativeRecovery(context.Background(), home, ticket, review)
	if err != nil {
		t.Fatal(err)
	}
	owner.record.State = "launching"
	if err := owner.write(); err != nil {
		t.Fatal(err)
	}
	owner.Close()
	if err := RecoverNativeInvocation(context.Background(), home, ticket); err == nil {
		t.Fatal("missing actual Start was treated as recovery provenance")
	}
	root, lock, err := openNativeRecovery(context.Background(), home, ticket.ID, false)
	if err != nil {
		t.Fatal(err)
	}
	owner = &NativeRecoveryOwner{root: root, lock: lock, ticket: *ticket,
		record: nativeRecoveryRecord{Ticket: *ticket, State: "finished", Home: home, ReviewCwd: review}}
	if err := owner.write(); err != nil {
		t.Fatal(err)
	}
	owner.Close()
	if err := RecoverNativeInvocation(context.Background(), home, ticket); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(review); !os.IsNotExist(err) {
		t.Fatal("original Review cwd survived confirmed recovery", err)
	}
}

func TestNativeRecoveryLocationAcknowledgesBeforeRemoval(t *testing.T) {
	project := t.TempDir()
	ref := "runtime-home-0123456789abcdef0123456789abcdef"
	home, err := NativeLocationHome(project, ref)
	if err != nil {
		t.Fatal(err)
	}
	ticket, err := NewNativeRecoveryTicket("actor", "agent", "conversation", "attempt", ref, "original-location")
	if err != nil {
		t.Fatal(err)
	}
	owner, err := AcquireNativeRecovery(context.Background(), home, ticket, "")
	if err != nil {
		t.Fatal(err)
	}
	if err := owner.Finish(nil); err != nil {
		t.Fatal(err)
	}
	owner.Close()
	acknowledged := false
	transport := locationTestTransport(project, nil)
	if helper := os.Getenv("PT_NATIVE_LOCATION_HELPER"); helper != "" {
		transport = nativeLocationHelperTransport(helper, project, t.TempDir())
	}
	err = RunNativeLocation(context.Background(), NativeLocationRequest{
		Version: NativeLocationProtocolVersion, Action: "cleanup", HomeRef: ref, Ephemeral: true,
		Recoveries: []*NativeRecoveryTicket{ticket},
		RecoveryConfirmed: func(_ context.Context, id string) error {
			if id != ticket.ID {
				t.Fatal("foreign recovery acknowledgement")
			}
			if _, err := os.Stat(home); err != nil {
				t.Fatal("state was removed before the original durable acknowledgement")
			}
			acknowledged = true
			return nil
		},
	}, transport, nil, nil)
	if err != nil || !acknowledged {
		t.Fatal("cleanup did not retain its complete recovery receipt", err)
	}
	if _, err := os.Stat(home); !os.IsNotExist(err) {
		t.Fatal("confirmed cleanup retained the original HOME", err)
	}
}

func TestNativeRecoveryTaskRejectsForeignIdentityBeforeExecution(t *testing.T) {
	ref := "runtime-home-0123456789abcdef0123456789abcdef"
	for _, field := range []string{"actor", "agent", "conversation", "home", "confirmed"} {
		t.Run(field, func(t *testing.T) {
			request := nativeLocationTestRequest()
			request.HomeRef = ref
			ticket, err := NewNativeRecoveryTicket(request.Task.ActorPTID, request.Task.AgentID,
				request.Task.ConversationID, "attempt", ref, "original-location")
			if err != nil {
				t.Fatal(err)
			}
			switch field {
			case "actor":
				ticket.ActorPTID = "foreign"
			case "agent":
				ticket.AgentID = "foreign"
			case "conversation":
				ticket.ConversationID = "foreign"
			case "home":
				ticket.HomeRef = "runtime-home-abcdef0123456789abcdef0123456789"
			case "confirmed":
				ticket.ShutdownConfirmed = true
			}
			request.Task.Recovery = ticket
			transport := func(context.Context, func(context.Context, io.Writer) error,
				func(context.Context, []byte) error) (int, error) {
				t.Fatal("foreign recovery reached execution transport")
				return 0, nil
			}
			if err := RunNativeLocation(context.Background(), request, transport,
				func(context.Context, io.Reader) error { return nil }, nil); err == nil {
				t.Fatal("foreign original task was admitted")
			}
			body, err := json.Marshal(request)
			if err != nil {
				t.Fatal(err)
			}
			project := t.TempDir()
			if err := ServeNativeLocation(context.Background(), project,
				io.NopCloser(bytes.NewReader(append(body, '\n'))), io.Discard, nil, nil); err == nil {
				t.Fatal("location helper accepted a foreign recovery task")
			}
			home, err := NativeLocationHome(project, ref)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := os.Stat(filepath.Join(home, ".native-recovery")); !os.IsNotExist(err) {
				t.Fatal("foreign recovery created a launch receipt", err)
			}
		})
	}
}

func TestNativeRecoveryOrderlyHelperPreparationFailureCanBeRecovered(t *testing.T) {
	project := t.TempDir()
	request := nativeLocationTestRequest()
	ticket, err := NewNativeRecoveryTicket(request.Task.ActorPTID, request.Task.AgentID,
		request.Task.ConversationID, "attempt", request.HomeRef, "original-location")
	if err != nil {
		t.Fatal(err)
	}
	request.Task.Recovery = ticket
	request.Task.Tools = &NativeToolConfig{URL: "https://foreign.invalid", Token: "fixture",
		Names: []string{"memory"}, MaxToolCalls: 1}
	body, err := json.Marshal(request)
	if err != nil {
		t.Fatal(err)
	}
	if err := ServeNativeLocation(context.Background(), project,
		io.NopCloser(bytes.NewReader(append(body, '\n'))), io.Discard, nil, nil); err == nil {
		t.Fatal("invalid tool proxy preparation was accepted")
	}
	home, err := NativeLocationHome(project, request.HomeRef)
	if err != nil {
		t.Fatal(err)
	}
	if err := RecoverNativeInvocation(context.Background(), home, ticket); err != nil {
		t.Fatal("orderly failure before Start left unrecoverable state", err)
	}
}

func TestNativeRecoveryRefusesReplacedInvocationLock(t *testing.T) {
	project := t.TempDir()
	ref := "runtime-home-0123456789abcdef0123456789abcdef"
	home, err := NativeLocationHome(project, ref)
	if err != nil {
		t.Fatal(err)
	}
	ticket, err := NewNativeRecoveryTicket("actor", "agent", "conversation", "attempt", ref, "location")
	if err != nil {
		t.Fatal(err)
	}
	owner, err := AcquireNativeRecovery(context.Background(), home, ticket, "")
	if err != nil {
		t.Fatal(err)
	}
	if err := owner.Finish(nil); err != nil {
		t.Fatal(err)
	}
	owner.Close()
	lock := filepath.Join(home, ".native-recovery", ticket.ID+".lock")
	if err := os.Rename(lock, lock+".original"); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(lock, nil, 0600); err != nil {
		t.Fatal(err)
	}
	if err := RecoverNativeInvocation(context.Background(), home, ticket); err == nil {
		t.Fatal("replacement lock impersonated the original invocation")
	}
}
