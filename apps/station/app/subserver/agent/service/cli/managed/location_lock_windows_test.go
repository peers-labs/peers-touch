//go:build windows

package managed

import (
	"bufio"
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli/environment"
	"golang.org/x/sys/windows"
)

func TestLocationInstallerWindowsHelper(t *testing.T) {
	base := os.Getenv("PT_TEST_WINDOWS_INSTALL_ROOT")
	if base == "" {
		return
	}
	if os.Getenv("PT_TEST_WINDOWS_INSTALL_MODE") == "hold" {
		release, err := NewManager(base).lockInstallRoot(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		defer release()
		if _, err := os.Stdout.WriteString("ready\n"); err != nil {
			t.Fatal(err)
		}
		_, _ = io.Copy(io.Discard, os.Stdin)
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	release, err := NewManager(base).lockInstallRoot(ctx)
	if !errors.Is(err, context.DeadlineExceeded) || release != nil {
		t.Fatal("independent helper entered an already held installation", err)
	}
}

func TestLocationInstallerWindowsReleasesAfterOriginalOwnerLoss(t *testing.T) {
	base := t.TempDir()
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	command := exec.CommandContext(ctx, executable, "-test.run=^TestLocationInstallerWindowsHelper$")
	command.Env = append(os.Environ(), "PT_TEST_WINDOWS_INSTALL_ROOT="+base,
		"PT_TEST_WINDOWS_INSTALL_MODE=hold")
	stdin, err := command.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	defer stdin.Close()
	stdout, err := command.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := command.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = command.Process.Kill(); _ = command.Wait() }()
	line, err := bufio.NewReader(stdout).ReadString('\n')
	if err != nil || line != "ready\n" {
		t.Fatal("original helper failed to acquire the real OS lock", err)
	}
	blocked, stop := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer stop()
	if release, err := NewManager(base).lockInstallRoot(blocked); release != nil ||
		!errors.Is(err, context.DeadlineExceeded) {
		t.Fatal("independent live owner did not retain its installation lock", err)
	}
	if err := command.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	_ = command.Wait()
	release, err := NewManager(base).lockInstallRoot(ctx)
	if err != nil {
		t.Fatal("lost helper retained an installation resource", err)
	}
	release()
}

func TestLocationInstallerWindowsRefusesBroadenedOriginalLock(t *testing.T) {
	manager := NewManager(t.TempDir())
	release, err := manager.lockInstallRoot(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	release()
	name := filepath.Join(manager.Root(), ".location-install.lock")
	descriptor, err := windows.SecurityDescriptorFromString("D:P(A;;FA;;;WD)")
	if err != nil {
		t.Fatal(err)
	}
	acl, _, err := descriptor.DACL()
	if err != nil {
		t.Fatal(err)
	}
	if err := windows.SetNamedSecurityInfo(name, windows.SE_FILE_OBJECT,
		windows.DACL_SECURITY_INFORMATION|windows.PROTECTED_DACL_SECURITY_INFORMATION,
		nil, nil, acl, nil); err != nil {
		t.Fatal(err)
	}
	runtime.KeepAlive(descriptor)
	// Cleanup restores only the test fixture's original owner.
	t.Cleanup(func() {
		file, err := os.OpenFile(name, os.O_RDWR, 0)
		if err == nil {
			_ = environment.SetPrivatePermissions(file, 0600)
			_ = file.Close()
		}
	})
	if release, err := manager.lockInstallRoot(context.Background()); err == nil || release != nil {
		t.Fatal("broadened lock permissions were silently repaired")
	}
}

func TestLocationInstallerWindowsSerializesProcessesAndPinsRoot(t *testing.T) {
	base := t.TempDir()
	manager := NewManager(base)
	release, err := manager.lockInstallRoot(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if release != nil {
			release()
		}
	})
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	command := exec.Command(executable, "-test.run=^TestLocationInstallerWindowsHelper$")
	command.Env = append(os.Environ(), "PT_TEST_WINDOWS_INSTALL_ROOT="+base)
	output, err := command.CombinedOutput()
	if err != nil {
		t.Fatalf("independent helper serialization: %v, %s", err, output)
	}
	if err := os.Rename(manager.Root(), manager.Root()+".moved"); err == nil {
		t.Fatal("held original installation root could be replaced")
	}
	if err := os.Rename(filepath.Join(manager.Root(), ".location-install.lock"),
		filepath.Join(manager.Root(), ".replaced-lock")); err == nil {
		t.Fatal("held original installation lock could be replaced")
	}
	release()
	release = nil
	if err := os.Rename(manager.Root(), manager.Root()+".moved"); err != nil {
		t.Fatal("released installation retained its root handle", err)
	}
	if err := os.Rename(manager.Root()+".moved", manager.Root()); err != nil {
		t.Fatal(err)
	}
	release, err = NewManager(base).lockInstallRoot(context.Background())
	if err != nil {
		t.Fatal("cancelled helper retained the installation lock", err)
	}
}

func TestLocationInstallerWindowsRecognizesActualExecutableExtension(t *testing.T) {
	root := t.TempDir()
	original, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	input, err := os.Open(original)
	if err != nil {
		t.Fatal(err)
	}
	defer input.Close()
	output, err := os.Create(filepath.Join(root, "codex.exe"))
	if err != nil {
		t.Fatal(err)
	}
	_, copyErr := io.Copy(output, input)
	closeErr := output.Close()
	if copyErr != nil || closeErr != nil {
		t.Fatal(errors.Join(copyErr, closeErr))
	}
	manager := newManagerForTest(t.TempDir(), root)
	if snapshot := manager.Snapshot("codex-cli", ""); snapshot.State != StateReady {
		t.Fatal("installed native executable was rejected by Unix mode bits", snapshot.State)
	}
	if err := manager.EnsureReady(context.Background(), "codex-cli"); err != nil {
		t.Fatal("existing machine installation attempted a download", err)
	}
	if _, err := os.Stat(manager.Root()); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("using an installed executable created installation state", err)
	}
}
