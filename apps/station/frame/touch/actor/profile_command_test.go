package actor

import (
	"context"
	"fmt"
	"testing"
	"time"

	modelpb "github.com/peers-labs/peers-touch/station/frame/touch/model"
	"github.com/peers-labs/peers-touch/station/frame/touch/model/db"
	"google.golang.org/protobuf/proto"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func profileCommandFixture(t *testing.T) (*gorm.DB, *ProfileOwner, db.Actor) {
	t.Helper()
	rds, err := gorm.Open(sqlite.Open(fmt.Sprintf("file:%s?mode=memory&cache=shared", t.Name())), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := rds.AutoMigrate(&db.Actor{}, &db.ActorTouchMeta{}, &db.ActorProfileMutationReceipt{}); err != nil {
		t.Fatal(err)
	}
	record := db.Actor{
		PTID: "ptid:alice", Namespace: "peers", PreferredUsername: "alice", Name: "Alice", Kind: "p",
		Origin: OriginLocal, FederatedHandle: "alice@station.test", Url: "https://station.test/users/alice",
	}
	if err := rds.Create(&record).Error; err != nil {
		t.Fatal(err)
	}
	if err := rds.Create(&db.ActorTouchMeta{ActorID: record.ID, ProfileRevision: 1}).Error; err != nil {
		t.Fatal(err)
	}
	return rds, NewProfileOwner(rds), record
}

func TestProfileCommandOriginalCASAndImmutableReplay(t *testing.T) {
	rds, owner, record := profileCommandFixture(t)
	name := "New name"
	request := &modelpb.UpdateProfileRequest{ObservedRevision: 1, DisplayName: &name}
	first, err := owner.UpdateProfile(context.Background(), record.PTID, "command", request)
	if err != nil || first.Outcome != modelpb.ProfileUpdateOutcome_PROFILE_UPDATE_OUTCOME_APPLIED ||
		first.Profile.ProfileRevision != 2 || first.Profile.Ref.GetPtid() != record.PTID ||
		first.Profile.Ref.GetAcct() != "alice@station.test" || first.Profile.Id != record.Url {
		t.Fatal("original profile was not updated", first, err)
	}
	laterName := "Later ordinary edit"
	later, err := updateProfileInternal(context.Background(), rds, record.ID, "https://station.test",
		UpdateProfileRequest{ObservedRevision: 2, DisplayName: &laterName})
	if err != nil || later.Profile.ProfileRevision != 3 {
		t.Fatal(err)
	}
	replayed, err := owner.UpdateProfile(context.Background(), record.PTID, "command", request)
	if err != nil || !proto.Equal(first, replayed) {
		t.Fatal("replay changed the original result", err)
	}
	current, err := owner.GetProfile(context.Background(), record.PTID)
	if err != nil || current.DisplayName != laterName || current.ProfileRevision != 3 {
		t.Fatal("old receipt rewrote the current profile", current, err)
	}
	stale, err := owner.UpdateProfile(context.Background(), record.PTID, "conflict", request)
	if err != nil || stale.Outcome != modelpb.ProfileUpdateOutcome_PROFILE_UPDATE_OUTCOME_CONFLICT ||
		stale.Profile.ProfileRevision != 3 {
		t.Fatal("stale revision was not preserved", stale, err)
	}
	finalName := "Final edit"
	if _, err := updateProfileInternal(context.Background(), rds, record.ID, "https://station.test",
		UpdateProfileRequest{ObservedRevision: 3, DisplayName: &finalName}); err != nil {
		t.Fatal(err)
	}
	conflictReplay, err := owner.UpdateProfile(context.Background(), record.PTID, "conflict", request)
	if err != nil || !proto.Equal(stale, conflictReplay) {
		t.Fatal("later edits altered the original conflict receipt", err)
	}
	var receipts int64
	rds.Model(&db.ActorProfileMutationReceipt{}).Count(&receipts)
	if receipts != 2 {
		t.Fatal("ordinary writes acquired a command receipt or replay created another", receipts)
	}
}

func TestProfileCommandUnchangedReceiptAndReadFailure(t *testing.T) {
	rds, owner, record := profileCommandFixture(t)
	name := "Alice"
	request := &modelpb.UpdateProfileRequest{ObservedRevision: 1, DisplayName: &name}
	first, err := owner.UpdateProfile(context.Background(), record.PTID, "unchanged", request)
	if err != nil || first.Outcome != modelpb.ProfileUpdateOutcome_PROFILE_UPDATE_OUTCOME_UNCHANGED ||
		first.Profile.ProfileRevision != 1 {
		t.Fatal("equal-value mutation changed original revision", first, err)
	}
	laterName := "New name"
	if _, err := updateProfileInternal(context.Background(), rds, record.ID, "https://station.test",
		UpdateProfileRequest{ObservedRevision: 1, DisplayName: &laterName}); err != nil {
		t.Fatal(err)
	}
	replayed, err := owner.UpdateProfile(context.Background(), record.PTID, "unchanged", request)
	if err != nil || !proto.Equal(first, replayed) {
		t.Fatal("replay of unchanged operation changed the original profile", err)
	}
	if err := rds.Migrator().DropTable(&db.ActorTouchMeta{}); err != nil {
		t.Fatal(err)
	}
	if _, err := owner.GetProfile(context.Background(), record.PTID); err == nil {
		t.Fatal("metadata failure became a successful default-looking profile")
	}
}

func TestProfileCommandRefusesChangedExpiredCorruptOrForeignIdentity(t *testing.T) {
	for _, change := range []string{"input", "expiry", "corrupt", "remote", "bot", "foreign"} {
		t.Run(change, func(t *testing.T) {
			rds, owner, record := profileCommandFixture(t)
			name := "New name"
			req := &modelpb.UpdateProfileRequest{ObservedRevision: 1, DisplayName: &name}
			if _, err := owner.UpdateProfile(context.Background(), record.PTID, "command", req); err != nil {
				t.Fatal(err)
			}
			switch change {
			case "input":
				name = "Changed input"
			case "expiry":
				rds.Model(&db.ActorProfileMutationReceipt{}).Where("actor_ptid = ?", record.PTID).
					Update("expires_at", time.Now().Add(-time.Minute))
			case "corrupt":
				rds.Model(&db.ActorProfileMutationReceipt{}).Where("actor_ptid = ?", record.PTID).
					Update("response_bytes", []byte(`{}`))
			case "remote":
				rds.Model(&record).Update("origin", OriginRemoteCached)
			case "bot":
				rds.Model(&record).Update("kind", "a")
			case "foreign":
				record.PTID = "ptid:other"
			}
			if _, err := owner.UpdateProfile(context.Background(), record.PTID, "command", req); err == nil {
				t.Fatal("invalid command replay succeeded")
			}
		})
	}
}

func TestProfileCommandReceiptFailureRollsBackOriginalEffect(t *testing.T) {
	rds, owner, record := profileCommandFixture(t)
	if err := rds.Exec(`CREATE TRIGGER fail_profile_receipt BEFORE INSERT ON actor_profile_mutation_receipts
		BEGIN SELECT RAISE(ABORT, 'receipt interrupted'); END`).Error; err != nil {
		t.Fatal(err)
	}
	name := "Must roll back"
	req := &modelpb.UpdateProfileRequest{ObservedRevision: 1, DisplayName: &name}
	if _, err := owner.UpdateProfile(context.Background(), record.PTID, "command", req); err == nil {
		t.Fatal("receipt failure was hidden")
	}
	current, err := owner.GetProfile(context.Background(), record.PTID)
	if err != nil || current.DisplayName != "Alice" || current.ProfileRevision != 1 {
		t.Fatal("failed receipt left a profile effect", current, err)
	}
	if err := rds.Exec("DROP TRIGGER fail_profile_receipt").Error; err != nil {
		t.Fatal(err)
	}
	result, err := owner.UpdateProfile(context.Background(), record.PTID, "command", req)
	if err != nil || result.Profile.ProfileRevision != 2 {
		t.Fatal("valid retry failed", result, err)
	}
}
