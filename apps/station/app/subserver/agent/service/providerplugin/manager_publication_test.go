package providerplugin

import (
	"context"
	"errors"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	model "github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

type publicationFailureHandle struct {
	*fakeHandle
	failure error
	cancel  context.CancelFunc
}

func (h *publicationFailureHandle) AttachProjections() error {
	if h.cancel != nil {
		h.cancel()
	}
	return h.failure
}

type publicationFailureActivator struct {
	*fakeActivator
	failure error
	cancel  context.CancelFunc
}

func (a *publicationFailureActivator) Start(ctx context.Context, spec ActivationSpec) (Handle, error) {
	handle, err := a.fakeActivator.Start(ctx, spec)
	if err != nil || spec.Version != "2.0.0" {
		return handle, err
	}
	return &publicationFailureHandle{
		fakeHandle: handle.(*fakeHandle), failure: a.failure, cancel: a.cancel,
	}, nil
}

func TestManagerPublicationFailureRestoresLedgerAndOldAttachment(t *testing.T) {
	for _, cancelled := range []bool{false, true} {
		t.Run(map[bool]string{false: "active-request", true: "cancelled-request"}[cancelled], func(t *testing.T) {
			manager, repo, _, activator := newTestManager(t, TopologyGate{})
			ctx := context.Background()
			if _, _, err := manager.installArchive(ctx, buildPluginZip(t, "publish", "1.0.0", modelCaps), true, ""); err != nil {
				t.Fatal(err)
			}
			old := manager.getHandle("publish").(*fakeHandle)
			if _, _, err := manager.installArchive(ctx, buildPluginZip(t, "publish", "2.0.0", modelCaps), false, ""); err != nil {
				t.Fatal(err)
			}
			activationCtx, cancel := context.WithCancel(ctx)
			defer cancel()
			failure := errors.New("fixture publication failure")
			failed := &publicationFailureActivator{fakeActivator: activator, failure: failure}
			if cancelled {
				failed.cancel = cancel
			}
			manager.activator = failed
			_, err := manager.Activate(activationCtx, &model.ActivateProviderPluginRequest{
				PluginId: "publish", Version: "2.0.0",
			})
			if !errors.Is(err, failure) {
				t.Fatalf("publication error lost: %v", err)
			}
			if manager.getHandle("publish") != old {
				t.Fatal("failed candidate replaced the original handle")
			}
			if detached, attached := old.counts(); detached != 1 || attached != 2 {
				t.Fatalf("original handle was not restored once: detach=%d attach=%d", detached, attached)
			}
			active, err := repo.Get(ctx, "publish", "1.0.0")
			if err != nil || active.Status != persistence.ProviderPluginStatusActive {
				t.Fatalf("original durable generation not restored: %+v %v", active, err)
			}
			candidate, err := repo.Get(ctx, "publish", "2.0.0")
			if err != nil || candidate.Status != persistence.ProviderPluginStatusFailed {
				t.Fatalf("failed publication not persisted: %+v %v", candidate, err)
			}
			handle := activator.handles["publish@2.0.0"]
			handle.mu.Lock()
			closed := handle.closed
			handle.mu.Unlock()
			if !closed {
				t.Fatal("failed candidate was not closed")
			}
		})
	}
}
