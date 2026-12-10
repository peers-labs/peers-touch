package application_test

import (
	"context"
	"errors"
	"reflect"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/notification/application"
	"github.com/peers-labs/peers-touch/station/app/subserver/notification/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/notification/infrastructure"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func preferenceCommandFixture(t *testing.T) (*application.Service, *gorm.DB) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	repo := infrastructure.NewGormRepo(db)
	if err := repo.AutoMigrate(); err != nil {
		t.Fatal(err)
	}
	return application.NewService(repo, nil), db
}

func TestPreferenceCommandRetainsAppliedUnchangedAndConflict(t *testing.T) {
	svc, _ := preferenceCommandFixture(t)
	ctx := context.Background()
	patch := []domain.NotificationPreferencePatch{{Category: domain.CategoryChat, Enabled: true}}
	applied, err := svc.UpdatePreferencesCommand(ctx, "ptid:alice", "first", 1, patch)
	if err != nil || applied.Outcome != domain.NotificationPreferencesUpdateOutcomeApplied || applied.Snapshot.Revision != 2 {
		t.Fatal("original CAS failed", err)
	}
	unchanged, err := svc.UpdatePreferencesCommand(ctx, "ptid:alice", "unchanged", 2, patch)
	if err != nil || unchanged.Outcome != domain.NotificationPreferencesUpdateOutcomeUnchanged {
		t.Fatal("unchanged was misreported", err)
	}
	conflict, err := svc.UpdatePreferencesCommand(ctx, "ptid:alice", "stale", 1, patch)
	if err != nil || conflict.Outcome != domain.NotificationPreferencesUpdateOutcomeConflict {
		t.Fatal("stale revision did not preserve original snapshot", err)
	}
	laterPatch := []domain.NotificationPreferencePatch{{Category: domain.CategoryChat}}
	if _, err := svc.UpdatePreferences("ptid:alice", 2, laterPatch); err != nil {
		t.Fatal(err)
	}
	for _, replay := range []struct {
		key      string
		revision uint64
		original domain.NotificationPreferencesUpdateResult
	}{{"first", 1, applied}, {"unchanged", 2, unchanged}, {"stale", 1, conflict}} {
		result, err := svc.UpdatePreferencesCommand(ctx, "ptid:alice", replay.key, replay.revision, patch)
		if err != nil || !reflect.DeepEqual(result, replay.original) {
			t.Fatal("old command reapplied or replaced its receipt", err)
		}
	}
	current, err := svc.GetPreferences("ptid:alice")
	if err != nil || current.Revision != 3 || current.Preferences[1].Enabled {
		t.Fatal("recovery rewrote later settings", err)
	}
	if _, err := svc.UpdatePreferencesCommand(ctx, "ptid:alice", "first", 1, laterPatch); !errors.Is(err, domain.ErrPreferenceIdempotencyConflict) {
		t.Fatal("changed input reused a command identity")
	}
	other, err := svc.UpdatePreferencesCommand(ctx, "ptid:bob", "first", 1, patch)
	if err != nil || other.Snapshot.Revision != 2 || other.Snapshot.Preferences[1].ActorPTID != "ptid:bob" {
		t.Fatal("command identity was shared across accounts", err)
	}
}

func TestPreferenceCommandReceiptFailureRollsBackOriginalCAS(t *testing.T) {
	svc, db := preferenceCommandFixture(t)
	if err := db.Exec(`CREATE TRIGGER reject_preference_receipt BEFORE INSERT ON notification_preference_mutation_receipts
		BEGIN SELECT RAISE(ABORT, 'receipt interrupted'); END`).Error; err != nil {
		t.Fatal(err)
	}
	_, err := svc.UpdatePreferencesCommand(context.Background(), "ptid:alice", "fail", 1,
		[]domain.NotificationPreferencePatch{{Category: domain.CategoryChat}})
	if err == nil {
		t.Fatal("receipt error was hidden")
	}
	snapshot, err := svc.GetPreferences("ptid:alice")
	if err != nil || snapshot.Revision != 1 || !snapshot.Preferences[1].Enabled {
		t.Fatal("failed receipt retained partial settings", err)
	}
}

func TestPreferenceCommandCancellationAndInvalidInputsHaveNoEffect(t *testing.T) {
	svc, db := preferenceCommandFixture(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	patch := []domain.NotificationPreferencePatch{{Category: domain.CategoryChat}}
	if _, err := svc.UpdatePreferencesCommand(ctx, "ptid:alice", "cancel", 1, patch); !errors.Is(err, context.Canceled) {
		t.Fatal("cancelled request entered original writer")
	}
	for _, updates := range [][]domain.NotificationPreferencePatch{
		nil, {{Category: 0}}, {{Category: domain.CategoryChat}, {Category: domain.CategoryChat}},
	} {
		if _, err := svc.UpdatePreferencesCommand(context.Background(), "ptid:alice", "invalid", 1, updates); err == nil {
			t.Fatal("invalid batch entered original writer")
		}
	}
	var count int64
	if err := db.Model(&infrastructure.PreferenceMutationReceiptModel{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatal("invalid requests created receipts", err)
	}
}
