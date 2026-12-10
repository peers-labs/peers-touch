package application_test

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/peers-labs/peers-touch/apps/applets/note/service/application"
	"github.com/peers-labs/peers-touch/apps/applets/note/service/domain"
	"github.com/peers-labs/peers-touch/apps/applets/note/service/infrastructure"
	"github.com/peers-labs/peers-touch/apps/applets/note/service/model"
	"google.golang.org/protobuf/proto"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func commandFixture(t *testing.T) (*gorm.DB, *application.Service) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(fmt.Sprintf("file:%s?mode=memory&cache=shared", t.Name())), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	repo := infrastructure.NewGormRepository(db)
	if err := repo.AutoMigrate(context.Background()); err != nil {
		t.Fatal(err)
	}
	return db, application.NewService(repo)
}

func revision(value uint64) *uint64 { return &value }

func TestNoteCommandImmutableRecoveryAndOriginalVersion(t *testing.T) {
	db, svc := commandFixture(t)
	ctx := context.Background()
	input := &model.CreateNoteRequest{Title: "original", Content: "body", IdempotencyKey: "create"}
	created, err := svc.Create(ctx, "ptid:alice", input)
	if err != nil || created.GetItem().GetRevision() != 1 {
		t.Fatal(created, err)
	}
	id := created.Item.NoteId
	title := "edited"
	updated, err := svc.Update(ctx, "ptid:alice", &model.UpdateNoteRequest{NoteId: id, Title: &title,
		ObservedRevision: revision(1), IdempotencyKey: "update"})
	if err != nil || updated.GetItem().GetRevision() != 2 {
		t.Fatal(updated, err)
	}
	replayed, err := svc.Create(ctx, "ptid:alice", input)
	if err != nil || !proto.Equal(created, replayed) {
		t.Fatal("replay did not return original creation", replayed, err)
	}
	current, err := svc.Get(ctx, "ptid:alice", &model.GetNoteRequest{NoteId: id})
	if err != nil || !proto.Equal(current.Item, updated.Item) {
		t.Fatal("replay altered the current original note", current, err)
	}
	var count int64
	db.Model(&infrastructure.NoteRecord{}).Count(&count)
	if count != 1 {
		t.Fatal("replay duplicated note", count)
	}
	if _, err := svc.Create(ctx, "ptid:alice", &model.CreateNoteRequest{
		Title: "different", IdempotencyKey: "create"}); !errors.Is(err, domain.ErrCommandConflict) {
		t.Fatal("changed input accepted reused key", err)
	}
	if _, err := svc.Update(ctx, "ptid:alice", &model.UpdateNoteRequest{NoteId: id, Title: &title,
		ObservedRevision: revision(1), IdempotencyKey: "stale"}); !errors.Is(err, domain.ErrRevisionConflict) {
		t.Fatal("stale update changed note", err)
	}
	deleted, err := svc.Delete(ctx, "ptid:alice", &model.DeleteNoteRequest{NoteId: id,
		ObservedRevision: revision(2), IdempotencyKey: "delete"})
	if err != nil || !deleted.Deleted || deleted.Item.Revision != 3 || deleted.Item.DeletedAt == nil {
		t.Fatal(deleted, err)
	}
	restored, err := svc.Restore(ctx, "ptid:alice", &model.RestoreNoteRequest{NoteId: id,
		ObservedRevision: revision(3), IdempotencyKey: "restore"})
	if err != nil || restored.Item.Revision != 4 || restored.Item.DeletedAt != nil {
		t.Fatal(restored, err)
	}
	oldDeletion, err := svc.Delete(ctx, "ptid:alice", &model.DeleteNoteRequest{NoteId: id,
		ObservedRevision: revision(2), IdempotencyKey: "delete"})
	if err != nil || !proto.Equal(deleted, oldDeletion) {
		t.Fatal("old deletion receipt changed after restore", oldDeletion, err)
	}
	live, err := svc.Get(ctx, "ptid:alice", &model.GetNoteRequest{NoteId: id})
	if err != nil || !proto.Equal(live.Item, restored.Item) {
		t.Fatal("replaying deletion deleted the restored note", live, err)
	}
	if _, err := svc.Get(ctx, "ptid:bob", &model.GetNoteRequest{NoteId: id, IncludeDeleted: true}); !errors.Is(err, domain.ErrNoteNotFound) {
		t.Fatal("foreign account read note", err)
	}
	if _, err := svc.Delete(ctx, "ptid:bob", &model.DeleteNoteRequest{NoteId: id, ObservedRevision: revision(4),
		IdempotencyKey: "foreign"}); !errors.Is(err, domain.ErrNoteNotFound) {
		t.Fatal("foreign account deleted note", err)
	}
}

func TestNoteCommandReceiptFailureRollsBackOriginalMutation(t *testing.T) {
	db, svc := commandFixture(t)
	if err := db.Exec(`CREATE TRIGGER fail_note_receipt BEFORE UPDATE ON official_applet_note_commands
		BEGIN SELECT RAISE(ABORT, 'receipt interrupted'); END`).Error; err != nil {
		t.Fatal(err)
	}
	input := &model.CreateNoteRequest{Title: "one", IdempotencyKey: "create"}
	if _, err := svc.Create(context.Background(), "ptid:alice", input); err == nil {
		t.Fatal("receipt error hidden")
	}
	var notes, receipts int64
	db.Model(&infrastructure.NoteRecord{}).Count(&notes)
	db.Model(&infrastructure.NoteCommandReceipt{}).Count(&receipts)
	if notes != 0 || receipts != 0 {
		t.Fatal("effect or pending receipt escaped failed transaction", notes, receipts)
	}
	if err := db.Exec("DROP TRIGGER fail_note_receipt").Error; err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Create(context.Background(), "ptid:alice", input); err != nil {
		t.Fatal(err)
	}
}

func TestNoteCommandCorruptionAndBoundsFailClosed(t *testing.T) {
	db, svc := commandFixture(t)
	ctx := context.Background()
	input := &model.CreateNoteRequest{Title: "one", IdempotencyKey: "create"}
	if _, err := svc.Create(ctx, "ptid:alice", input); err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&infrastructure.NoteCommandReceipt{}).Where("command_key = ?", "create").
		Update("result", []byte("invalid")).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Create(ctx, "ptid:alice", input); !errors.Is(err, domain.ErrCommandInvalid) {
		t.Fatal("corrupted receipt replayed", err)
	}
	for _, input := range []*model.CreateNoteRequest{
		{Title: "one", IdempotencyKey: " "}, {Title: strings.Repeat("a", 513)},
		{Content: strings.Repeat("a", (64<<10)+1)}, {Title: "one", IdempotencyKey: strings.Repeat("k", 161)},
	} {
		if _, err := svc.Create(ctx, "ptid:alice", input); err == nil {
			t.Fatal("invalid command executed", input.GetIdempotencyKey())
		}
	}
	var count int64
	db.Model(&infrastructure.NoteRecord{}).Count(&count)
	if count != 1 {
		t.Fatal("invalid commands created extra notes", count)
	}
}
