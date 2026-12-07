//go:build darwin

package cli

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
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

	"golang.org/x/sys/unix"
)

func TestNativeDarwinSignalRejectsDifferentKernelVersion(t *testing.T) {
	if unsafe.Sizeof(nativeDarwinBSDInfo{}) != 136 || unsafe.Sizeof(nativeDarwinUniqueInfo{}) != 56 {
		t.Fatal("original Apple process ABI layout changed")
	}
	command := exec.Command("/bin/sleep", "60")
	configureProcessGroup(command)
	if err := command.Start(); err != nil {
		t.Fatal(err)
	}
	defer command.Process.Kill()
	observed, err := nativeDarwinStat(command.Process.Pid)
	if err != nil {
		t.Fatal(err)
	}
	wrong := *observed
	wrong.unique.Version ^= 1
	if err := nativeDarwinSignal(&wrong, unix.SIGTERM); !errors.Is(err, unix.ESRCH) {
		t.Fatalf("different kernel identity was not refused: %v", err)
	}
	if err := command.Process.Signal(syscall.Signal(0)); err != nil {
		t.Fatalf("unrelated version signal stopped the live original: %v", err)
	}
	if err := nativeDarwinSignal(observed, unix.SIGKILL); err != nil {
		t.Fatal(err)
	}
	if err := command.Wait(); err == nil {
		t.Fatal("original audit-token kill did not reach its exact process")
	}
}

type nativeDarwinRecoveryChildRequest struct {
	Ticket        *NativeRecoveryTicket
	Home, Program string
}

func TestNativeDarwinRecoveryKilledOriginalOwner(t *testing.T) {
	if os.Getenv("PT_NATIVE_DARWIN_RECOVERY_OWNER") == "1" {
		var input nativeDarwinRecoveryChildRequest
		if err := json.NewDecoder(os.Stdin).Decode(&input); err != nil {
			os.Exit(71)
		}
		owner, err := AcquireNativeRecovery(context.Background(), input.Home, input.Ticket, "")
		if err != nil {
			os.Exit(72)
		}
		defer owner.Close()
		launch, err := owner.Bind(ProcessRequest{
			Command:   []string{input.Program, "-test.run=^TestNativeDarwinRecoveryWorker$", "--", "foreground"},
			Workspace: input.Home, Environment: []string{"PATH=/usr/bin:/bin"}},
			"codex")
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
	home := filepath.Join(t.TempDir(), "runtime-home-0123456789abcdef0123456789abcdef")
	if err := os.Mkdir(home, 0700); err != nil {
		t.Fatal(err)
	}
	ticket, err := NewNativeRecoveryTicket("actor", "agent", "conversation", "original-attempt",
		filepath.Base(home), "location-hash")
	if err != nil {
		t.Fatal(err)
	}
	program, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	helper := exec.Command(program, "-test.run=^TestNativeDarwinRecoveryKilledOriginalOwner$")
	helper.Env = append(os.Environ(), "PT_NATIVE_DARWIN_RECOVERY_OWNER=1")
	request, err := json.Marshal(nativeDarwinRecoveryChildRequest{ticket, home, program})
	if err != nil {
		t.Fatal(err)
	}
	helper.Stdin = strings.NewReader(string(request))
	output, err := helper.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	helper.Stderr = os.Stderr
	if err := helper.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = helper.Process.Kill(); _ = helper.Wait() }()
	ready := make(chan string, 1)
	go func() {
		scanner := bufio.NewScanner(output)
		if scanner.Scan() {
			ready <- scanner.Text()
		}
	}()
	var line string
	select {
	case line = <-ready:
	case <-time.After(10 * time.Second):
		t.Fatal("original native process did not reach its ready event")
	}
	fields := strings.Fields(line)
	if len(fields) != 3 || fields[0] != "ready" {
		t.Fatalf("invalid original ready event: %q", line)
	}
	var originalPIDs []int
	for _, field := range fields[1:] {
		pid, err := strconv.Atoi(field)
		if err != nil || pid <= 0 {
			t.Fatal("invalid original worker identity")
		}
		originalPIDs = append(originalPIDs, pid)
	}
	for _, pid := range originalPIDs {
		original, err := nativeDarwinStat(pid)
		if err != nil {
			t.Fatal(err)
		}
		// Failure cleanup signals only these observed kernel versions.
		defer nativeDarwinSignal(original, unix.SIGKILL)
	}
	foreign := exec.Command("/bin/sleep", "60")
	configureProcessGroup(foreign)
	if err := foreign.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = foreign.Process.Kill(); _ = foreign.Wait() }()
	if err := helper.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	_ = helper.Wait()
	// This is a replacement owner reading the actual encrypted disk receipt
	// after abrupt owner loss, not an injected shutdown fact.
	if err := RecoverNativeInvocation(context.Background(), home, ticket); err != nil {
		t.Fatal(err)
	}
	for _, pid := range originalPIDs {
		observed, err := nativeDarwinStat(pid)
		if err == nil && observed.bsd.Status != 5 {
			t.Fatal("original group or detached descendant remains executable")
		}
		if err != nil && !errors.Is(err, unix.ESRCH) {
			t.Fatal(err)
		}
	}
	if err := foreign.Process.Signal(syscall.Signal(0)); err != nil {
		t.Fatalf("recovery stopped an unrelated process: %v", err)
	}
	// The original receipt is idempotent; completed cleanup is not rerun.
	if err := RecoverNativeInvocation(context.Background(), home, ticket); err != nil {
		t.Fatal(err)
	}
}

func TestNativeDarwinRecoveryWorker(t *testing.T) {
	marker := os.Getenv(nativeRecoveryMarker)
	if marker == "" {
		return
	}
	if os.Args[len(os.Args)-1] == "foreground" {
		program, err := os.Executable()
		if err != nil {
			os.Exit(81)
		}
		detached := exec.Command(program, "-test.run=^TestNativeDarwinRecoveryWorker$", "--", "detached")
		detached.Env = os.Environ()
		detached.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
		if err := detached.Start(); err != nil {
			os.Exit(82)
		}
		fmt.Printf("ready %d %d\n", os.Getpid(), detached.Process.Pid)
	}
	time.Sleep(60 * time.Second)
}
