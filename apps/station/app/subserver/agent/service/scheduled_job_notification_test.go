package service

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
)

func TestScheduledNotificationFailureRecoversWithoutReadmittingTurn(t *testing.T) {
	db, service := newScheduledJobDB(t, "scheduled_notification_recovery")
	at := time.Now().UTC()
	job := persistence.ScheduledJob{ID: "notification-job", AgentID: "agent-1", ActorPTID: "ptid:person:test",
		Name: "Wake", ScheduleKind: "once", Prompt: "original instruction", ConversationID: "existing-conversation",
		CreatedAt: at, UpdatedAt: at}
	run := persistence.ScheduledJobRun{ID: "notification-run", JobID: job.ID, AgentID: job.AgentID,
		ConversationID: job.ConversationID, TurnID: "original-completed-turn", Status: scheduledRunStatusSuccess,
		Trigger: scheduledTriggerSchedule, OccurrenceKey: "original-notification-occurrence", CreatedAt: at, FinishedAt: &at}
	if err := db.Create(&job).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&run).Error; err != nil {
		t.Fatal(err)
	}
	attempts := 0
	service.SetRunNotifier(func(_ context.Context, original *persistence.ScheduledJob, occurrence *persistence.ScheduledJobRun) error {
		attempts++
		if original.ID != job.ID || occurrence.TurnID != run.TurnID {
			t.Fatal(original, occurrence)
		}
		if attempts == 1 {
			return errors.New("original Notification owner temporarily unavailable")
		}
		return nil
	})
	service.recoverScheduledRuns(context.Background())
	if err := db.First(&run, "id = ?", run.ID).Error; err != nil || run.NotificationSettledAt != nil || run.Status != scheduledRunStatusSuccess {
		t.Fatal("notification failure changed original execution outcome", run, err)
	}
	service.recoverScheduledRuns(context.Background())
	service.recoverScheduledRuns(context.Background())
	if err := db.First(&run, "id = ?", run.ID).Error; err != nil || run.NotificationSettledAt == nil || attempts != 2 {
		t.Fatal("original delivery acknowledgement did not converge", run, attempts, err)
	}
	var turns int64
	db.Model(&persistence.AgentTurn{}).Count(&turns)
	if turns != 0 {
		t.Fatal("notification recovery readmitted execution", turns)
	}
}

func TestScheduledWakeNotificationRetriesSameQueuedTurnOnly(t *testing.T) {
	db, service := newScheduledJobDB(t, "scheduled_wake_notification")
	ctx := context.Background()
	at := time.Now().UTC()
	job := persistence.ScheduledJob{ID: "wake-job", AgentID: "agent-1", ActorPTID: "ptid:person:test",
		Name: "Wake", ConversationID: "existing-conversation", CreatedAt: at, UpdatedAt: at}
	run := persistence.ScheduledJobRun{ID: "wake-run", JobID: job.ID, AgentID: job.AgentID,
		ConversationID: job.ConversationID, TurnID: "original-queued-turn", Status: scheduledRunStatusPending,
		Trigger: scheduledTriggerSchedule, OccurrenceKey: "original-wake-occurrence", CreatedAt: at}
	turn := persistence.AgentTurn{ID: run.TurnID, ConversationID: run.ConversationID,
		AgentID: job.AgentID, Status: "QUEUED", StartedAt: at}
	for _, row := range []interface{}{&job, &run, &turn} {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	attempts := 0
	service.SetWakeNotifier(func(_ context.Context, original *persistence.ScheduledJob, occurrence *persistence.ScheduledJobRun) error {
		attempts++
		if occurrence.TurnID != turn.ID || original.ConversationID != run.ConversationID {
			t.Fatal("wake replaced original work", occurrence)
		}
		if attempts == 1 {
			return errors.New("notification transport unavailable")
		}
		return nil
	})
	service.recoverScheduledRuns(ctx)
	service.recoverScheduledRuns(ctx)
	service.recoverScheduledRuns(ctx)
	if err := db.First(&run, "id = ?", run.ID).Error; err != nil || run.WakeNotifiedAt == nil || attempts != 2 {
		t.Fatal("wake acknowledgement did not converge", attempts, run, err)
	}
	var count int64
	db.Model(&persistence.AgentTurn{}).Count(&count)
	if count != 1 || run.Status != scheduledRunStatusPending {
		t.Fatal("wake changed queued execution", count, run)
	}
}
