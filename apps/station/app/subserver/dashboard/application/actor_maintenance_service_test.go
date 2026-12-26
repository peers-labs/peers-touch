package application

import (
	"context"
	"errors"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/dashboard/domain"
)

type fakeMaintenanceStore struct {
	exists bool
	counts domain.ActorMaintenanceCounts
	gotPTID string
	gotPurgeKeys bool
}

func (f *fakeMaintenanceStore) ActorExists(_ context.Context, ptid string) (bool, error) {
	f.gotPTID = ptid
	return f.exists, nil
}

func (f *fakeMaintenanceStore) PurgeVerification(_ context.Context, ptid string, purgeKeys bool) (domain.ActorMaintenanceCounts, error) {
	f.gotPTID = ptid
	f.gotPurgeKeys = purgeKeys
	return f.counts, nil
}

func TestRepairVerificationKeepsIdentityAndDoesNotNeedConfirm(t *testing.T) {
	store := &fakeMaintenanceStore{exists: true, counts: domain.ActorMaintenanceCounts{Devices: 2, Sessions: 3}}
	svc := NewActorMaintenanceService(store)

	res, err := svc.Repair(context.Background(), "  ptid:bob  ", MaintenanceRepairVerification, "")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if res.PTID != "ptid:bob" {
		t.Fatalf("ptid not trimmed: %q", res.PTID)
	}
	if res.IdentityReset || store.gotPurgeKeys {
		t.Fatalf("verification repair must not purge keys: reset=%v purge=%v", res.IdentityReset, store.gotPurgeKeys)
	}
	if res.Counts.Devices != 2 || res.Counts.Sessions != 3 {
		t.Fatalf("counts not propagated: %+v", res.Counts)
	}
}

func TestResetIdentityRequiresConfirmToken(t *testing.T) {
	store := &fakeMaintenanceStore{exists: true}
	svc := NewActorMaintenanceService(store)

	if _, err := svc.Repair(context.Background(), "ptid:bob", MaintenanceResetIdentityKeys, "yes"); !errors.Is(err, ErrConfirmationRequired) {
		t.Fatalf("expected ErrConfirmationRequired, got %v", err)
	}
	if store.gotPurgeKeys {
		t.Fatal("store must not be called before confirmation")
	}
}

func TestResetIdentityWithConfirmPurgesKeys(t *testing.T) {
	store := &fakeMaintenanceStore{exists: true, counts: domain.ActorMaintenanceCounts{IdentityKeys: 1, SigningKeys: 1}}
	svc := NewActorMaintenanceService(store)

	res, err := svc.Repair(context.Background(), "ptid:bob", MaintenanceResetIdentityKeys, ResetIdentityConfirmToken)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !res.IdentityReset || !store.gotPurgeKeys {
		t.Fatalf("expected key purge, result=%+v purge=%v", res, store.gotPurgeKeys)
	}
}

func TestRepairRejectsMissingActorAndBadOp(t *testing.T) {
	svc := NewActorMaintenanceService(&fakeMaintenanceStore{exists: false})
	if _, err := svc.Repair(context.Background(), "ptid:x", MaintenanceRepairVerification, ""); !errors.Is(err, ErrActorNotFound) {
		t.Fatalf("expected ErrActorNotFound, got %v", err)
	}
	if _, err := svc.Repair(context.Background(), "  ", MaintenanceRepairVerification, ""); err == nil {
		t.Fatal("expected empty ptid error")
	}
	if _, err := svc.Repair(context.Background(), "ptid:x", MaintenanceOperation("nope"), ""); err == nil {
		t.Fatal("expected unsupported operation error")
	}
}
