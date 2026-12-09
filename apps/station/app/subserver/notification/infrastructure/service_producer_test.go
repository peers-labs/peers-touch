package infrastructure

import (
	"context"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/notification/domain"
)

func TestServiceProducerRecoversSameNotificationWithoutDoubleUnread(t *testing.T) {
	repo := newTxProducerTestDB(t)
	ctx := context.Background()
	input := domain.Notification{RecipientPTID: "ptid:owner", ActorPTID: "",
		Category: domain.CategoryTask, Type: 401, TargetType: "agent-conversation", TargetID: "conv-1",
		IdempotencyKey: "scheduled-run:run-1", Title: "Daily review"}
	first, err := repo.CreateOnce(ctx, input)
	if err != nil || first == nil {
		t.Fatal(first, err)
	}
	second, err := repo.CreateOnce(ctx, input)
	if err != nil || second == nil || first.ID != second.ID {
		t.Fatal(first, second, err)
	}
	counts, err := repo.GetUnreadCounts("ptid:owner")
	if err != nil || counts.Total != 1 {
		t.Fatal(counts, err)
	}
	if _, err := repo.MarkRead("ptid:owner", []string{first.ID}); err != nil {
		t.Fatal(err)
	}
	third, err := repo.CreateOnce(ctx, input)
	if err != nil || third == nil || third.Status != domain.StatusRead {
		t.Fatal(third, err)
	}
	counts, _ = repo.GetUnreadCounts("ptid:owner")
	if counts.Total != 0 {
		t.Fatal("recovery made a read notification unread", counts)
	}
}

func TestServiceProducerHonorsOriginalMute(t *testing.T) {
	repo := newTxProducerTestDB(t)
	if err := repo.db.Create(&PreferenceModel{ActorPTID: "ptid:owner", Category: domain.CategoryTask,
		Enabled: false, PushEnabled: false, SoundEnabled: false}).Error; err != nil {
		t.Fatal(err)
	}
	// GORM's true default must be explicitly replaced for this exact mute.
	if err := repo.db.Model(&PreferenceModel{}).Where("actor_ptid = ?", "ptid:owner").
		Update("enabled", false).Error; err != nil {
		t.Fatal(err)
	}
	row, err := repo.CreateOnce(context.Background(), domain.Notification{RecipientPTID: "ptid:owner",
		Category: domain.CategoryTask, TargetID: "conv-1", IdempotencyKey: "scheduled-run:muted"})
	if err != nil || row != nil {
		t.Fatal(row, err)
	}
	counts, _ := repo.GetUnreadCounts("ptid:owner")
	if counts.Total != 0 {
		t.Fatal(counts)
	}
}

func TestScheduledNotificationMixedReadTargetsKeepExactUnreadCount(t *testing.T) {
	repo := newTxProducerTestDB(t)
	ctx := context.Background()
	ids := []string{}
	for _, key := range []string{"old", "current", "unopened"} {
		row, err := repo.CreateOnce(ctx, domain.Notification{RecipientPTID: "ptid:owner",
			Category: domain.CategoryTask, TargetID: "conv-1", IdempotencyKey: "scheduled-run:" + key})
		if err != nil || row == nil {
			t.Fatal(row, err)
		}
		ids = append(ids, row.ID)
	}
	if count, err := repo.MarkRead("ptid:owner", ids[:1]); err != nil || count != 1 {
		t.Fatal(count, err)
	}
	if count, err := repo.MarkRead("ptid:owner", ids[:2]); err != nil || count != 1 {
		t.Fatal(count, err)
	}
	counts, err := repo.GetUnreadCounts("ptid:owner")
	if err != nil || counts.Total != 1 {
		t.Fatal("already-read target decremented another run", counts, err)
	}
	if count, err := repo.Delete("ptid:owner", ids); err != nil || count != 3 {
		t.Fatal(count, err)
	}
	counts, err = repo.GetUnreadCounts("ptid:owner")
	if err != nil || counts.Total != 0 {
		t.Fatal(counts, err)
	}
}
