package service

import (
	"context"
	"errors"
	"fmt"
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

func TestScheduledNotificationsRotatePastDeviceWaitsAndRetryBothACKs(t *testing.T) {
	db, service := newScheduledJobDB(t, t.Name())
	ctx := context.Background()
	at := time.Now().UTC().Add(-time.Minute)
	service.SetClockForTest(func() time.Time { return at.Add(time.Minute) })
	job := persistence.ScheduledJob{ID: "rotation-job", AgentID: "agent-1", ActorPTID: "ptid:person:test",
		ConversationID: "rotation-conversation", CreatedAt: at, UpdatedAt: at}
	if err := db.Create(&job).Error; err != nil {
		t.Fatal(err)
	}
	for i := 0; i < scheduledSweepBatchSize; i++ {
		id := fmt.Sprintf("wait-%02d", i)
		run := persistence.ScheduledJobRun{ID: id, JobID: job.ID, AgentID: job.AgentID,
			ConversationID: job.ConversationID, TurnID: id, Status: scheduledRunStatusPending,
			Trigger: scheduledTriggerSchedule, OccurrenceKey: id, CreatedAt: at, WakeNotifiedAt: &at}
		turn := persistence.AgentTurn{ID: id, ConversationID: job.ConversationID, AgentID: job.AgentID,
			Status: "QUEUED", StartedAt: at}
		for _, row := range []interface{}{&run, &turn} {
			if err := db.Create(row).Error; err != nil {
				t.Fatal(err)
			}
		}
	}
	terminal := persistence.ScheduledJobRun{ID: "terminal", JobID: job.ID, AgentID: job.AgentID,
		ConversationID: job.ConversationID, TurnID: "completed-turn", Status: scheduledRunStatusSuccess,
		Trigger: scheduledTriggerSchedule, OccurrenceKey: "terminal", CreatedAt: at.Add(time.Second)}
	running := terminal
	running.ID, running.OccurrenceKey, running.TurnID = "running", "running", "running-turn"
	running.Status, running.CreatedAt = scheduledRunStatusRunning, at.Add(2*time.Second)
	turn := persistence.AgentTurn{ID: running.TurnID, ConversationID: job.ConversationID,
		AgentID: job.AgentID, Status: "RUNNING", StartedAt: at}
	future := terminal
	future.ID, future.OccurrenceKey, future.CreatedAt = "future", "future", at.Add(time.Hour)
	for _, row := range []interface{}{&terminal, &running, &turn, &future} {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	wakeAttempts, resultAttempts := 0, 0
	service.SetWakeNotifier(func(_ context.Context, _ *persistence.ScheduledJob, run *persistence.ScheduledJobRun) error {
		if run.ID != running.ID {
			t.Fatal("rotation retried an acknowledged wait")
		}
		wakeAttempts++
		if wakeAttempts == 1 {
			return errors.New("wake ACK temporarily unavailable")
		}
		return nil
	})
	service.SetRunNotifier(func(_ context.Context, _ *persistence.ScheduledJob, run *persistence.ScheduledJobRun) error {
		if run.ID != terminal.ID {
			t.Fatal("rotation escaped its fixed horizon")
		}
		resultAttempts++
		if resultAttempts == 1 {
			return errors.New("result ACK temporarily unavailable")
		}
		return nil
	})
	for i := 0; i < 8; i++ {
		service.recoverScheduledNotifications(ctx, db)
	}
	if err := db.First(&running, "id = ?", running.ID).Error; err != nil || running.WakeNotifiedAt == nil {
		t.Fatal("running wake was starved behind device waits", err)
	}
	if err := db.First(&terminal, "id = ?", terminal.ID).Error; err != nil || terminal.NotificationSettledAt == nil {
		t.Fatal("terminal notification was starved behind device waits", err)
	}
	var turns int64
	if err := db.Model(&persistence.AgentTurn{}).Count(&turns).Error; err != nil ||
		turns != scheduledSweepBatchSize+1 || wakeAttempts != 2 || resultAttempts != 2 {
		t.Fatal("notification retry changed execution or repeated acknowledged delivery", turns, wakeAttempts, resultAttempts, err)
	}
}
