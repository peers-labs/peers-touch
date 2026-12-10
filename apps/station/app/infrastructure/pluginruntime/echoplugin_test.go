package pluginruntime_test

// echo plugin test harness is built at test time from testdata/echo/main.go.

import (
	"context"
	"errors"
	"os/exec"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/infrastructure/pluginruntime"
)

// buildEchoPlugin compiles the echo plugin once per test binary.
func buildEchoPlugin(t *testing.T) string {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("subprocess plugin tests run on linux/darwin")
	}
	_, thisFile, _, _ := runtime.Caller(0)
	src := filepath.Join(filepath.Dir(thisFile), "testdata", "echo", "main.go")
	out := filepath.Join(t.TempDir(), "echo-plugin")
	cmd := exec.Command("go", "build", "-o", out, src)
	if b, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("build echo plugin: %v\n%s", err, b)
	}
	return out
}

func TestStartHandshakeAndHealth(t *testing.T) {
	bin := buildEchoPlugin(t)
	ctx := context.Background()

	state, err := pluginruntime.Start(ctx, pluginruntime.ProcessConfig{
		ExecPath:         bin,
		HandshakeTimeout: 5 * time.Second,
		StopGrace:        2 * time.Second,
	})
	if err != nil {
		t.Fatalf("Start: %v", err)
	}
	info := state.Info()
	if info.Provider != "echo" || info.Name != "echo-plugin" {
		t.Fatalf("unexpected handshake identity: %+v", info)
	}

	hctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	health, err := state.Health(hctx)
	if err != nil {
		t.Fatalf("Health: %v", err)
	}
	if !health.OK {
		t.Fatalf("health not ok: %+v", health)
	}
	if err := state.Stop(context.Background()); err != nil {
		t.Fatalf("Stop: %v", err)
	}
}

func TestHandshakeFailsForIncompatibleProtocol(t *testing.T) {
	bin := buildEchoPlugin(t)
	state, err := pluginruntime.Start(context.Background(), pluginruntime.ProcessConfig{
		ExecPath:         bin,
		Args:             []string{"--invalid-protocol"},
		HandshakeTimeout: 2 * time.Second,
	})
	if !errors.Is(err, pluginruntime.ErrHandshake) || state != nil {
		t.Fatalf("incompatible handshake returned state=%v error=%v", state, err)
	}
}

func TestCrashMarkedObservable(t *testing.T) {
	bin := buildEchoPlugin(t)
	state, err := pluginruntime.Start(context.Background(), pluginruntime.ProcessConfig{
		ExecPath:         bin,
		HandshakeTimeout: 5 * time.Second,
	})
	if err != nil {
		t.Fatalf("Start: %v", err)
	}
	t.Cleanup(func() { _ = state.Stop(context.Background()) })
	select {
	case <-state.Exited():
		t.Fatal("plugin should be running")
	default:
	}
	if err := state.KillForTest(); err != nil {
		t.Fatalf("crash: %v", err)
	}
	select {
	case <-state.Exited():
	case <-time.After(3 * time.Second):
		t.Fatal("Exited channel did not close after crash")
	}
	if state.ExitError() == nil {
		t.Fatal("crash exit was not observable")
	}
}
