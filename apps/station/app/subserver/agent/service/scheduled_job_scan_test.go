package service

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"gorm.io/gorm"
)

func TestScheduledDueScanRotatesPastUnavailableOwner(t *testing.T) {
	db, svc := newScheduledJobDB(t, "sched_due_fair")
	target := dueScheduledJob(t, db, svc)
	at := target.NextDueAt.Add(-time.Hour)
	for i := 0; i < scheduledSweepBatchSize; i++ {
		row := target
		row.ID, row.AgentID, row.NextDueAt = fmt.Sprintf("blocked-%02d", i), "agent-unavailable", &at
		if err := db.Create(&row).Error; err != nil {
			t.Fatal(err)
		}
	}
	svc.sweepDueJobs(context.Background())
	if scheduledTurnCount(t, db) != 0 {
		t.Fatal("unavailable original Agent was executed")
	}
	// Deleting the exact boundary must not reset or shift the next window.
	if err := db.Where("id = ?", fmt.Sprintf("blocked-%02d", scheduledSweepBatchSize-1)).
		Delete(&persistence.ScheduledJob{}).Error; err != nil {
		t.Fatal(err)
	}
	svc.sweepDueJobs(context.Background())
	if scheduledTurnCount(t, db) != 1 {
		t.Fatal("unavailable owner window starved the later valid reminder")
	}
	// The cursor wraps, so a previously blocked reminder remains retryable.
	if err := db.Model(&persistence.ScheduledJob{}).Where("id = ?", "blocked-00").
		UpdateColumn("agent_id", target.AgentID).Error; err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 3; i++ {
		svc.sweepDueJobs(context.Background())
	}
	if scheduledTurnCount(t, db) != 2 {
		t.Fatal("rotated scan lost a repaired earlier reminder or duplicated an occurrence")
	}
}

func TestScheduledDueScanRotatesPastUnfinishedOccurrences(t *testing.T) {
	db, svc := newScheduledJobDB(t, "sched_due_unfinished_fair")
	target := dueScheduledJob(t, db, svc)
	at := target.NextDueAt.Add(-time.Hour)
	for i := 0; i < scheduledSweepBatchSize; i++ {
		row := target
		row.ID, row.NextDueAt = fmt.Sprintf("blocked-%02d", i), &at
		if err := db.Create(&row).Error; err != nil {
			t.Fatal(err)
		}
		run, err := newScheduledRun(&row, scheduledTriggerSchedule, row.ID, &at, at)
		if err != nil {
			t.Fatal(err)
		}
		if err := db.Create(run).Error; err != nil {
			t.Fatal(err)
		}
	}
	svc.sweepDueJobs(context.Background())
	svc.sweepDueJobs(context.Background())
	if scheduledTurnCount(t, db) != 1 {
		t.Fatal("unfinished occurrence window starved another reminder")
	}
	var pending int64
	db.Model(&persistence.ScheduledJobRun{}).Where("status = ? AND turn_id = ''", scheduledRunStatusPending).Count(&pending)
	if pending != scheduledSweepBatchSize {
		t.Fatal("due scan altered the original pending requests")
	}
}

func TestScheduledPendingScanRotatesPastStorageFailures(t *testing.T) {
	db, svc := newScheduledJobDB(t, "sched_pending_fair")
	job := dueScheduledJob(t, db, svc)
	var conversation persistence.Conversation
	if err := db.Where("id = ?", job.ConversationID).First(&conversation).Error; err != nil {
		t.Fatal(err)
	}
	at := time.Now().UTC()
	clock := at
	svc.SetClockForTest(func() time.Time { return clock })
	var targetID string
	for i := 0; i <= scheduledSweepBatchSize; i++ {
		// Separate conversations keep this recovery test independent of the
		// original per-conversation queue capacity and promotion lifecycle.
		owned := job
		owned.ID, owned.ConversationID = fmt.Sprintf("job-%02d", i), fmt.Sprintf("conv-%02d", i)
		origin := conversation
		origin.ID = owned.ConversationID
		if err := db.Create(&origin).Error; err != nil {
			t.Fatal(err)
		}
		if err := db.Create(&owned).Error; err != nil {
			t.Fatal(err)
		}
		run, err := newScheduledRun(&owned, scheduledTriggerManual, fmt.Sprintf("manual-%02d", i), &at, at)
		if err != nil {
			t.Fatal(err)
		}
		run.ID = fmt.Sprintf("pending-%02d", i)
		targetID = run.ID
		if err := db.Create(run).Error; err != nil {
			t.Fatal(err)
		}
	}
	callback := "test:pending-association-unavailable"
	if err := db.Callback().Update().Before("gorm:update").Register(callback, func(tx *gorm.DB) {
		if run, ok := tx.Statement.Dest.(*persistence.ScheduledJobRun); ok && run.ID != targetID {
			tx.AddError(errors.New("association storage unavailable"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Callback().Update().Remove(callback) })
	svc.recoverScheduledRuns(context.Background())
	if scheduledTurnCount(t, db) != 0 {
		t.Fatal("failed association left unrecorded Turns")
	}
	svc.recoverScheduledRuns(context.Background())
	if scheduledTurnCount(t, db) != 1 || readScheduledRun(t, db, targetID).TurnID == "" {
		t.Fatal("failed pending window starved the later original request")
	}
	db.Callback().Update().Remove(callback)
	for i := 0; i < 2; i++ {
		// Continuous new arrivals must not keep the scan from wrapping to
		// repaired old failures.
		clock = clock.Add(time.Second)
		for n := 0; n < scheduledSweepBatchSize; n++ {
			key := fmt.Sprintf("new-%d-%02d", i, n)
			run, err := newScheduledRun(&job, scheduledTriggerManual, key, &clock, clock)
			if err != nil {
				t.Fatal(err)
			}
			if err := db.Create(run).Error; err != nil {
				t.Fatal(err)
			}
		}
		svc.recoverScheduledRuns(context.Background())
	}
	if scheduledTurnCount(t, db) != scheduledSweepBatchSize+1 {
		t.Fatal("repaired pending requests were lost or admitted twice")
	}
}

func TestScheduledTerminalScanRotatesPastUnavailableOwner(t *testing.T) {
	db, svc := newScheduledJobDB(t, "sched_terminal_owner_fair")
	job := dueScheduledJob(t, db, svc)
	at := time.Now().UTC()
	for i := 0; i <= scheduledSweepBatchSize; i++ {
		row := job
		row.ID = fmt.Sprintf("job-%02d", i)
		if i < scheduledSweepBatchSize {
			row.AgentID = "agent-unavailable"
		}
		if err := db.Create(&row).Error; err != nil {
			t.Fatal(err)
		}
		turnID := fmt.Sprintf("turn-%02d", i)
		if err := db.Create(&persistence.AgentTurn{
			ID: turnID, AgentID: row.AgentID, ConversationID: row.ConversationID,
			Status: string(domain.TurnStatusCompleted), StartedAt: at, EndedAt: &at,
		}).Error; err != nil {
			t.Fatal(err)
		}
		run, err := newScheduledRun(&row, scheduledTriggerManual, turnID, &at, at)
		if err != nil {
			t.Fatal(err)
		}
		run.ID, run.TurnID, run.Status = "run-"+turnID, turnID, scheduledRunStatusRunning
		if err := db.Create(run).Error; err != nil {
			t.Fatal(err)
		}
	}
	svc.recoverScheduledRuns(context.Background())
	svc.recoverScheduledRuns(context.Background())
	var rows []persistence.ScheduledJobRun
	if err := db.Find(&rows).Error; err != nil {
		t.Fatal(err)
	}
	for _, row := range rows {
		want := scheduledRunStatusRunning
		if strings.HasSuffix(row.ID, fmt.Sprintf("%02d", scheduledSweepBatchSize)) {
			want = scheduledRunStatusSuccess
		}
		if row.Status != want {
			t.Fatalf("run %s: got %s, want %s", row.ID, row.Status, want)
		}
	}
}
