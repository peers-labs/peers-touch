package providerplugin

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	model "github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

// coordinatedCloseHandle models a production Handle.Close that signals the
// exit channel (the process is reaped) and then blocks until the test
// releases it, holding the Manager per-plugin mutation critical section in
// the meantime. That is the window in which the exit watcher used to run
// concurrently and misclassify a planned close as a crash.
type coordinatedCloseHandle struct {
	id           string
	version      string
	exited       chan struct{}
	closeStarted chan struct{}
	releaseClose chan struct{}

	exitOnce  sync.Once
	closeOnce sync.Once
}

func newCoordinatedCloseHandle(id, version string) *coordinatedCloseHandle {
	return &coordinatedCloseHandle{
		id:           id,
		version:      version,
		exited:       make(chan struct{}),
		closeStarted: make(chan struct{}),
		releaseClose: make(chan struct{}),
	}
}

func (h *coordinatedCloseHandle) PluginID() string         { return h.id }
func (h *coordinatedCloseHandle) PluginVersion() string    { return h.version }
func (h *coordinatedCloseHandle) PluginKind() string       { return "model" }
func (h *coordinatedCloseHandle) Exited() <-chan struct{}  { return h.exited }
func (h *coordinatedCloseHandle) DetachProjections()       {}
func (h *coordinatedCloseHandle) AttachProjections() error { return nil }

func (h *coordinatedCloseHandle) Close(context.Context) error {
	h.closeOnce.Do(func() {
		close(h.closeStarted)
		h.exitOnce.Do(func() { close(h.exited) })
		select {
		case <-h.releaseClose:
		case <-time.After(5 * time.Second):
		}
	})
	return nil
}

type coordinatedActivator struct {
	mu     sync.Mutex
	starts int
	h      *coordinatedCloseHandle
}

func (a *coordinatedActivator) Start(_ context.Context, spec ActivationSpec) (Handle, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.starts++
	a.h = newCoordinatedCloseHandle(spec.PluginID, spec.Version)
	return a.h, nil
}

func (a *coordinatedActivator) startCount() int {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.starts
}

// TestManagerDeactivateFencesPlannedExit reproduces the Profile two browser
// Journey race (UI Restart followed immediately by Deactivate): the exit
// watcher must be serialized behind the Deactivate critical section, must
// not CAS the row to DEGRADED while the planned close is in flight, and the
// durable terminal state must be DISABLED with no competing restart.
func TestManagerDeactivateFencesPlannedExit(t *testing.T) {
	mgr, repo, _, _ := newTestManager(t, TopologyGate{})
	coord := &coordinatedActivator{}
	mgr.activator = coord
	ctx := context.Background()

	if _, _, err := mgr.installArchive(ctx, buildPluginZip(t, "llmbox", "0.1.0", modelCaps), true, ""); err != nil {
		t.Fatalf("install: %v", err)
	}
	if got := coord.startCount(); got != 1 {
		t.Fatalf("initial activator starts = %d want 1", got)
	}
	h := coord.h

	done := make(chan error, 1)
	go func() {
		_, err := mgr.Deactivate(ctx, &model.DeactivateProviderPluginRequest{PluginId: "llmbox"})
		done <- err
	}()

	select {
	case <-h.closeStarted:
	case <-time.After(5 * time.Second):
		t.Fatal("Deactivate did not invoke Handle.Close")
	}

	// Let the exit watcher become runnable. With the serialization fix it is
	// blocked on the per-id mutex held by Deactivate; before the fix it ran
	// the crash CAS and flipped the row to DEGRADED inside this window.
	time.Sleep(300 * time.Millisecond)
	row, err := repo.Get(ctx, "llmbox", "0.1.0")
	if err != nil {
		t.Fatalf("get row during close: %v", err)
	}
	if row.Status != persistence.ProviderPluginStatusActive {
		t.Fatalf("during planned Close status = %s want ACTIVE (exit supervision must wait for the mutation lock)", row.Status)
	}

	close(h.releaseClose)
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("Deactivate returned error: %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("Deactivate did not return after Close was released")
	}

	row, err = repo.Get(ctx, "llmbox", "0.1.0")
	if err != nil {
		t.Fatalf("get row after deactivate: %v", err)
	}
	if row.Status != persistence.ProviderPluginStatusDisabled {
		t.Fatalf("after Deactivate status = %s want DISABLED", row.Status)
	}
	if mgr.getHandle("llmbox") != nil {
		t.Fatal("handle map should not retain the deactivated handle")
	}

	// Outlive the first crash backoff (1s): a misclassified planned exit
	// would schedule a supervisor restart that starts another handle.
	time.Sleep(1300 * time.Millisecond)
	if got := coord.startCount(); got != 1 {
		t.Fatalf("activator starts after backoff window = %d want exactly 1 (no planned-exit restart)", got)
	}
	row, err = repo.Get(ctx, "llmbox", "0.1.0")
	if err != nil {
		t.Fatalf("get row after backoff: %v", err)
	}
	if row.Status != persistence.ProviderPluginStatusDisabled {
		t.Fatalf("terminal status drifted to %s; want DISABLED", row.Status)
	}
}
