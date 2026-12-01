package handler

import (
	"context"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	coreauth "github.com/peers-labs/peers-touch/station/frame/core/auth"
)

func TestRuntimeDefaultClearPreservesCASAndAccountOwnership(t *testing.T) {
	handlers, _, ctx := newControlPlaneHandlers(t)
	// The former Provider may already be deleted or unavailable. Clearing its
	// selection requires the original account CAS, not current model authority.
	initial, err := handlers.runtimeDefaults.SetRuntimeDefault(
		ctx, "ptid:person:consumer", "deleted-provider", "old-model", 0,
	)
	if err != nil {
		t.Fatal(err)
	}
	for _, req := range []*model.SetRuntimeDefaultRequest{
		{ProviderId: "deleted-provider", ExpectedRevision: initial.Revision},
		{ModelId: "old-model", ExpectedRevision: initial.Revision},
	} {
		if _, err := handlers.HandleSetRuntimeDefault(ctx, req); err == nil {
			t.Fatal("partial default selection was accepted")
		}
	}
	cleared, err := handlers.HandleSetRuntimeDefault(ctx, &model.SetRuntimeDefaultRequest{
		ExpectedRevision: initial.Revision,
	})
	if err != nil || cleared.GetRuntimeDefault().GetProviderId() != "" ||
		cleared.GetRuntimeDefault().GetModelId() != "" ||
		cleared.GetRuntimeDefault().GetRevision() != initial.Revision+1 {
		t.Fatalf("clear default = %v, %v", cleared, err)
	}
	if _, err := handlers.HandleSetRuntimeDefault(ctx, &model.SetRuntimeDefaultRequest{
		ExpectedRevision: initial.Revision,
	}); err == nil {
		t.Fatal("stale default clear bypassed CAS")
	}
	other := coreauth.WithSubject(context.Background(), &coreauth.Subject{ID: "ptid:person:other"})
	if _, err := handlers.HandleSetRuntimeDefault(other, &model.SetRuntimeDefaultRequest{
		ExpectedRevision: cleared.GetRuntimeDefault().GetRevision(),
	}); err == nil {
		t.Fatal("another account used the original account's revision")
	}
	after, err := handlers.HandleGetRuntimeDefault(ctx, &model.GetRuntimeDefaultRequest{})
	if err != nil || after.GetRuntimeDefault().GetRevision() != cleared.GetRuntimeDefault().GetRevision() {
		t.Fatalf("rejected requests changed the original default: %v, %v", after, err)
	}
}
