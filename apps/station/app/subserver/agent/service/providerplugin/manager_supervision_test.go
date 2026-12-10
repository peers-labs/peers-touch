package providerplugin

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	model "github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

// Positive fixtures carry an entry for the real test host as well as their
// original Linux entry. Production HostPlatform and all negative lint cases
// remain unchanged; fake activation tests do not execute these fixture bytes.
func testEntryJSON(path string) string {
	entries := map[string]Entrypoint{
		"linux/amd64":  {Path: path},
		HostPlatform(): {Path: path},
	}
	raw, err := json.Marshal(entries)
	if err != nil {
		panic(err)
	}
	return string(raw)
}

func TestManagerRepeatedSuccessfulRecoveryExhaustsOriginalBudget(t *testing.T) {
	mgr, repo, _, _ := newTestManager(t, TopologyGate{})
	ctx := context.Background()
	if _, _, err := mgr.installArchive(ctx, buildPluginZip(t, "budget", "1.0.0", modelCaps), true, ""); err != nil {
		t.Fatal(err)
	}
	budget := mgr.budgetFor("budget")
	// Keep timer delivery outside this deterministic sequence; exercise the
	// same original exit/restart owners directly without changing the budget.
	budget.backoffs = []time.Duration{time.Hour}
	for i := 0; i < 5; i++ {
		old := mgr.getHandle("budget")
		mgr.handleExited(ctx, "budget", old)
		mgr.clearTimer("budget")
		mgr.restartCurrent(ctx, "budget")
		if current := mgr.getHandle("budget"); current == nil || current == old {
			t.Fatalf("recovery %d did not publish a new generation", i+1)
		}
		if mgr.budgetFor("budget") != budget {
			t.Fatalf("recovery %d erased the rolling budget", i+1)
		}
		mgr.globalMu.Lock()
		attempt := mgr.restartAttempt["budget"]
		mgr.globalMu.Unlock()
		if attempt != i+1 {
			t.Fatalf("recovery %d reset backoff attempt to %d", i+1, attempt)
		}
	}
	last := mgr.getHandle("budget")
	mgr.handleExited(ctx, "budget", last)
	// This direct exit observation stands in for the unit fake's Exited event.
	// Release that exact fake so its original watcher can finish at cleanup.
	if err := last.Close(ctx); err != nil {
		t.Fatal(err)
	}
	row, err := repo.Get(ctx, "budget", "1.0.0")
	if err != nil {
		t.Fatal(err)
	}
	if row.Status != persistence.ProviderPluginStatusFailed ||
		row.LastError != persistence.ProviderPluginErrorCrashBudgetExhausted || row.RestartCount != 5 {
		t.Fatalf("rolling crash policy not durably enforced: %+v", row)
	}
	if mgr.getHandle("budget") != nil {
		t.Fatal("exhausted generation still serves")
	}
	if _, err := mgr.Restart(ctx, &model.RestartProviderPluginRequest{PluginId: "budget", Version: "1.0.0"}); err != nil {
		t.Fatal(err)
	}
	if mgr.budgetFor("budget") == budget {
		t.Fatal("explicit admin restart did not reset its crash policy")
	}
}

func TestManagerCloseFencesExitTimersAndPreservesDurableActivation(t *testing.T) {
	mgr, repo, _, act := newTestManager(t, TopologyGate{})
	ctx := context.Background()
	if _, _, err := mgr.installArchive(ctx, buildPluginZip(t, "closing", "1.0.0", modelCaps), true, ""); err != nil {
		t.Fatal(err)
	}
	h := mgr.getHandle("closing")
	if err := mgr.Close(); err != nil {
		t.Fatal(err)
	}
	// Already-delivered timer/exit callbacks must remain inert after Close.
	mgr.handleExited(ctx, "closing", h)
	mgr.restartCurrent(ctx, "closing")
	mgr.globalMu.Lock()
	handles, timers := len(mgr.handles), len(mgr.timers)
	mgr.globalMu.Unlock()
	act.mu.Lock()
	starts := len(act.starts)
	act.mu.Unlock()
	if handles != 0 || timers != 0 || starts != 1 {
		t.Fatalf("shutdown revived resources: handles=%d timers=%d starts=%d", handles, timers, starts)
	}
	row, err := repo.Get(ctx, "closing", "1.0.0")
	if err != nil || row.Status != persistence.ProviderPluginStatusActive || row.RestartCount != 0 {
		t.Fatalf("planned shutdown changed durable startup intent: row=%+v err=%v", row, err)
	}
	if _, err = mgr.Activate(ctx, &model.ActivateProviderPluginRequest{PluginId: "closing", Version: "1.0.0"}); !errors.Is(err, errManagerClosed) {
		t.Fatalf("post-close activation accepted: %v", err)
	}
	if _, err = mgr.StartInstallJob(ctx, "x.zip", []byte("x"), true, ""); !errors.Is(err, errManagerClosed) {
		t.Fatalf("post-close install job accepted: %v", err)
	}
}

type blockedProbeActivator struct {
	*fakeActivator
	entered chan struct{}
	release chan struct{}
}

func (a *blockedProbeActivator) Start(ctx context.Context, spec ActivationSpec) (Handle, error) {
	close(a.entered)
	<-a.release
	return a.fakeActivator.Start(ctx, spec)
}

func TestManagerCloseJoinsAlreadyAdmittedProbeAndItsWatcher(t *testing.T) {
	mgr, _, _, act := newTestManager(t, TopologyGate{})
	ctx := context.Background()
	if _, _, err := mgr.installArchive(ctx, buildPluginZip(t, "probe", "1.0.0", modelCaps), false, ""); err != nil {
		t.Fatal(err)
	}
	blocked := &blockedProbeActivator{fakeActivator: act, entered: make(chan struct{}), release: make(chan struct{})}
	mgr.activator = blocked
	activated, closed := make(chan error, 1), make(chan error, 1)
	go func() {
		_, err := mgr.Activate(ctx, &model.ActivateProviderPluginRequest{PluginId: "probe", Version: "1.0.0"})
		activated <- err
	}()
	<-blocked.entered
	go func() { closed <- mgr.Close() }()
	<-mgr.shutdown
	select {
	case err := <-closed:
		t.Fatalf("Close returned before its in-flight probe: %v", err)
	default:
	}
	close(blocked.release)
	for label, result := range map[string]<-chan error{"activation": activated, "close": closed} {
		select {
		case err := <-result:
			if err != nil {
				t.Fatalf("%s: %v", label, err)
			}
		case <-time.After(3 * time.Second):
			t.Fatalf("%s did not finish owned shutdown", label)
		}
	}
	h := act.handles["probe@1.0.0"]
	h.mu.Lock()
	isClosed := h.closed
	h.mu.Unlock()
	if !isClosed || mgr.getHandle("probe") != nil {
		t.Fatal("admitted probe escaped Close")
	}
}
