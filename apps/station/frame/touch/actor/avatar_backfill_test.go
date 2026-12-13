package actor

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/frame/touch/actor/avatarmirror"
	"github.com/peers-labs/peers-touch/station/frame/touch/model/db"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

type fakeAvatarMirror struct {
	calls []string
	url   string
	err   error
}

func (f *fakeAvatarMirror) Mirror(_ context.Context, ptid, externalURL string) (avatarmirror.Result, error) {
	f.calls = append(f.calls, externalURL)
	if f.err != nil {
		return avatarmirror.Result{}, f.err
	}
	return avatarmirror.Result{URL: f.url, Mirrored: true, Key: "avatar/ab/x.png"}, nil
}

func newBackfillDB(t *testing.T, name string) *gorm.DB {
	t.Helper()
	rds, err := gorm.Open(sqlite.Open("file:"+name+"?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := rds.AutoMigrate(&db.Actor{}, &db.ActorTouchMeta{}); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	return rds
}

func seedBackfillActor(t *testing.T, rds *gorm.DB, ptid, icon string) db.Actor {
	t.Helper()
	actor := db.Actor{
		PTID:              ptid,
		Namespace:         "peers",
		PreferredUsername: ptid,
		Name:              ptid,
		Email:             ptid + "@example.test",
		PasswordHash:      "hash",
		Origin:            OriginLocal,
		FederatedHandle:   ptid + "@station.test",
		Icon:              icon,
	}
	if err := rds.Create(&actor).Error; err != nil {
		t.Fatalf("create actor: %v", err)
	}
	if err := rds.Create(&db.ActorTouchMeta{ActorID: actor.ID, ProfileRevision: 1}).Error; err != nil {
		t.Fatalf("create meta: %v", err)
	}
	return actor
}

// registerIconHook captures post-commit notifications and reads the committed
// icon inside the hook to prove the event is published only after commit.
func registerIconHook(t *testing.T, rds *gorm.DB) chan string {
	t.Helper()
	events := make(chan string, 8)
	RegisterProfileChangedHook(func(actorPtid string, _ int64) {
		var row db.Actor
		if err := rds.Where("ptid = ?", actorPtid).First(&row).Error; err != nil {
			events <- "ERR:" + err.Error()
			return
		}
		events <- row.Icon
	})
	return events
}

func TestMirrorActorAvatarPersistsAndNotifiesAfterCommit(t *testing.T) {
	rds := newBackfillDB(t, "avatar-backfill-ok")
	actor := seedBackfillActor(t, rds, "ptid:alice", "https://avatars.githubusercontent.com/u/1?v=4")
	events := registerIconHook(t, rds)
	mirror := &fakeAvatarMirror{url: "/sub-oss/file?key=avatar/ab/x.png"}

	item, err := mirrorActorAvatarWith(context.Background(), rds, actor.ID, mirror)
	if err != nil {
		t.Fatalf("mirrorActorAvatarWith: %v", err)
	}
	if item.Status != AvatarBackfillMirrored || item.To != mirror.url {
		t.Fatalf("item = %+v", item)
	}
	if len(mirror.calls) != 1 || mirror.calls[0] != actor.Icon {
		t.Fatalf("mirror calls = %#v", mirror.calls)
	}
	var saved db.Actor
	if err := rds.First(&saved, actor.ID).Error; err != nil {
		t.Fatal(err)
	}
	if saved.Icon != mirror.url {
		t.Fatalf("persisted icon = %q", saved.Icon)
	}
	select {
	case icon := <-events:
		if icon != mirror.url {
			t.Fatalf("post-commit hook observed icon %q, want %q", icon, mirror.url)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("profile changed hook was not invoked")
	}
}

func TestMirrorActorAvatarSkipsLocalAndEmpty(t *testing.T) {
	rds := newBackfillDB(t, "avatar-backfill-skip")
	local := seedBackfillActor(t, rds, "ptid:local", "/sub-oss/file?key=avatar/ab/y.png")
	empty := seedBackfillActor(t, rds, "ptid:empty", "")
	mirror := &fakeAvatarMirror{url: "/sub-oss/file?key=avatar/ab/z.png"}

	for _, id := range []uint64{local.ID, empty.ID} {
		item, err := mirrorActorAvatarWith(context.Background(), rds, id, mirror)
		if err != nil {
			t.Fatalf("id=%d: %v", id, err)
		}
		if item.Status != AvatarBackfillSkipped {
			t.Fatalf("id=%d status = %s, want skipped", id, item.Status)
		}
	}
	if len(mirror.calls) != 0 {
		t.Fatalf("mirror must not run for local/empty icons, calls=%v", mirror.calls)
	}
}

func TestMirrorActorAvatarFailureLeavesIconAndNoEvent(t *testing.T) {
	rds := newBackfillDB(t, "avatar-backfill-fail")
	actor := seedBackfillActor(t, rds, "ptid:bob", "https://example.test/bob.png")
	events := registerIconHook(t, rds)
	mirror := &fakeAvatarMirror{err: errors.New("ssrf blocked")}

	item, err := mirrorActorAvatarWith(context.Background(), rds, actor.ID, mirror)
	if err != nil {
		t.Fatalf("mirror failure must be reported as item, not error: %v", err)
	}
	if item.Status != AvatarBackfillFailed {
		t.Fatalf("status = %s, want failed", item.Status)
	}
	var saved db.Actor
	if err := rds.First(&saved, actor.ID).Error; err != nil {
		t.Fatal(err)
	}
	if saved.Icon != actor.Icon {
		t.Fatalf("icon changed after mirror failure: %q", saved.Icon)
	}
	select {
	case ev := <-events:
		t.Fatalf("unexpected profile event after failed mirror: %s", ev)
	case <-time.After(100 * time.Millisecond):
	}
}

func TestBackfillExternalAvatarsBatchCounts(t *testing.T) {
	rds := newBackfillDB(t, "avatar-backfill-batch")
	seedBackfillActor(t, rds, "ptid:a", "https://example.test/a.png")
	seedBackfillActor(t, rds, "ptid:b", "https://example.test/b.png")
	seedBackfillActor(t, rds, "ptid:c", "/sub-oss/file?key=avatar/c.png")
	seedBackfillActor(t, rds, "ptid:d", "https://example.test/d.png")
	mirror := &fakeAvatarMirror{url: "/sub-oss/file?key=avatar/ab/x.png"}

	report, err := backfillExternalActorAvatars(context.Background(), rds, 10, mirror)
	if err != nil {
		t.Fatal(err)
	}
	if report.Scanned != 3 {
		t.Fatalf("scanned = %d, want 3 external", report.Scanned)
	}
	if report.Mirrored != 3 || report.Skipped != 0 || report.Failed != 0 {
		t.Fatalf("report = %+v", report)
	}
	if len(mirror.calls) != 3 {
		t.Fatalf("mirror calls = %d, want 3", len(mirror.calls))
	}

	// Second pass: every icon is now local, so nothing is mirrored.
	report2, err := backfillExternalActorAvatars(context.Background(), rds, 10, mirror)
	if err != nil {
		t.Fatal(err)
	}
	if report2.Scanned != 0 || report2.Mirrored != 0 {
		t.Fatalf("second pass report = %+v", report2)
	}
}

func TestBackfillNilMirrorMarksFailed(t *testing.T) {
	rds := newBackfillDB(t, "avatar-backfill-nil")
	actor := seedBackfillActor(t, rds, "ptid:nil", "https://example.test/n.png")
	item, err := mirrorActorAvatarWith(context.Background(), rds, actor.ID, nil)
	if err != nil {
		t.Fatal(err)
	}
	if item.Status != AvatarBackfillFailed {
		t.Fatalf("status = %s, want failed", item.Status)
	}
}
