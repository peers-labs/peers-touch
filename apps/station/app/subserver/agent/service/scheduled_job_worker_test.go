package service

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
)

func dueScheduledJob(t *testing.T, db *gorm.DB, svc *ScheduledJobService) persistence.ScheduledJob {
	t.Helper()
	job, _, err := svc.CreateScheduledJob(context.Background(), "ptid:person:test", &model.CreateScheduledJobRequest{
		AgentId: "agent-1", Name: "Recover reminder", Prompt: "original request",
		ScheduleKind: model.ScheduledJobScheduleKind_SCHEDULED_JOB_SCHEDULE_KIND_INTERVAL,
		IntervalSec:  60, Enabled: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	due := time.Now().UTC().Add(-2 * time.Minute)
	if err := db.Model(&persistence.ScheduledJob{}).Where("id = ?", job.JobId).UpdateColumn("next_due_at", due).Error; err != nil {
		t.Fatal(err)
	}
	var row persistence.ScheduledJob
	if err := db.Where("id = ?", job.JobId).First(&row).Error; err != nil {
		t.Fatal(err)
	}
	return row
}

func readScheduledRun(t *testing.T, db *gorm.DB, id string) persistence.ScheduledJobRun {
	t.Helper()
	var run persistence.ScheduledJobRun
	if err := db.Where("id = ?", id).First(&run).Error; err != nil {
		t.Fatal(err)
	}
	return run
}

func scheduledTurnCount(t *testing.T, db *gorm.DB) int64 {
	t.Helper()
	var count int64
	if err := db.Model(&persistence.AgentTurn{}).Count(&count).Error; err != nil {
		t.Fatal(err)
	}
	return count
}

func TestScheduledClaimRunInsertFailureRollsBackDue(t *testing.T) {
	db, svc := newScheduledJobDB(t, "sched_claim_atomic")
	job := dueScheduledJob(t, db, svc)
	if err := db.Callback().Create().Before("gorm:create").Register("fail_scheduled_run_insert", func(tx *gorm.DB) {
		if tx.Statement.Table == (persistence.ScheduledJobRun{}).TableName() {
			tx.AddError(errors.New("run storage unavailable"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.prepareDueRun(context.Background(), db, &job); err == nil {
		t.Fatal("run storage failure must fail the claim")
	}
	var unchanged persistence.ScheduledJob
	if err := db.Where("id = ?", job.ID).First(&unchanged).Error; err != nil {
		t.Fatal(err)
	}
	if unchanged.Revision != job.Revision || !unchanged.NextDueAt.Equal(*job.NextDueAt) {
		t.Fatal("failed occurrence insert advanced the due time")
	}
	db.Callback().Create().Remove("fail_scheduled_run_insert")
	svc.claimDueJob(context.Background(), db, &job)
	svc.claimDueJob(context.Background(), db, &job)
	if count := scheduledTurnCount(t, db); count != 1 {
		t.Fatalf("retry/stale claim created %d Turns", count)
	}
}

func TestScheduledPendingRestartAndAdmissionAssociationAtomic(t *testing.T) {
	db, svc := newScheduledJobDB(t, "sched_pending_restart")
	job := dueScheduledJob(t, db, svc)
	run, err := svc.prepareDueRun(context.Background(), db, &job)
	if err != nil || run == nil {
		t.Fatalf("prepare pending: %v", err)
	}
	if len(run.RequestPayload) == 0 || run.RequestHash == "" || scheduledTurnCount(t, db) != 0 {
		t.Fatal("claim must retain original request before admission")
	}
	db.Callback().Update().Before("gorm:update").Register("fail_scheduled_association", func(tx *gorm.DB) {
		if tx.Statement.Table == (persistence.ScheduledJobRun{}).TableName() {
			tx.AddError(errors.New("association write failed"))
		}
	})
	if err := svc.admitScheduledRun(context.Background(), db, run); err == nil {
		t.Fatal("association failure must roll back admission")
	}
	if scheduledTurnCount(t, db) != 0 || readScheduledRun(t, db, run.ID).Status != scheduledRunStatusPending {
		t.Fatal("failed association left an unrecorded Turn")
	}
	db.Callback().Update().Remove("fail_scheduled_association")
	restarted := NewScheduledJobServiceWithDB(svc.admission, db)
	for i := 0; i < 3; i++ {
		restarted.recoverScheduledRuns(context.Background())
	}
	stored := readScheduledRun(t, db, run.ID)
	var turn persistence.AgentTurn
	if err := db.Where("id = ?", stored.TurnID).First(&turn).Error; err != nil {
		t.Fatal(err)
	}
	if scheduledTurnCount(t, db) != 1 || stored.Status != scheduledRunStatusPending || stored.StartedAt != nil ||
		turn.UserInput == nil || *turn.UserInput != "original request" {
		t.Fatal("restart did not admit exactly the original occurrence")
	}
}

func TestScheduledPendingMutationFencesAndCancellation(t *testing.T) {
	for _, action := range []string{"pause", "update", "cancel"} {
		t.Run(action, func(t *testing.T) {
			db, svc := newScheduledJobDB(t, "sched_pending_"+action)
			job := dueScheduledJob(t, db, svc)
			run, err := svc.prepareDueRun(context.Background(), db, &job)
			if err != nil {
				t.Fatal(err)
			}
			switch action {
			case "pause":
				_, err = svc.ToggleScheduledJob(context.Background(), job.ActorPTID, job.ID, false)
			case "update":
				value := "new request"
				_, err = svc.UpdateScheduledJob(context.Background(), job.ActorPTID, &model.UpdateScheduledJobRequest{JobId: job.ID, Prompt: &value})
			case "cancel":
				_, err = svc.DeleteScheduledJob(context.Background(), job.ActorPTID, job.ID)
			}
			if err != nil {
				t.Fatal(err)
			}
			svc.recoverScheduledRuns(context.Background())
			svc.claimDueJob(context.Background(), db, &job)
			if scheduledTurnCount(t, db) != 0 {
				t.Fatal("changed/cancelled pending occurrence executed")
			}
			if action != "cancel" && readScheduledRun(t, db, run.ID).Status != scheduledRunStatusFailed {
				t.Fatal("superseded occurrence did not report its refusal")
			}
		})
	}
}

func TestScheduledPendingCancelContextAndCorruptSnapshot(t *testing.T) {
	db, svc := newScheduledJobDB(t, "sched_pending_context")
	job := dueScheduledJob(t, db, svc)
	run, err := svc.prepareDueRun(context.Background(), db, &job)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := svc.admitScheduledRun(ctx, db, run); !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled worker returned %v", err)
	}
	if readScheduledRun(t, db, run.ID).Status != scheduledRunStatusPending {
		t.Fatal("Station shutdown lost the pending occurrence")
	}
	if err := db.Model(&persistence.ScheduledJobRun{}).Where("id = ?", run.ID).
		UpdateColumn("request_payload", []byte("changed request")).Error; err != nil {
		t.Fatal(err)
	}
	svc.recoverScheduledRuns(context.Background())
	if scheduledTurnCount(t, db) != 0 || readScheduledRun(t, db, run.ID).Status != scheduledRunStatusFailed {
		t.Fatal("corrupt original snapshot was executed")
	}
}

func TestScheduledLegacyAdmissionRecoveryDoesNotResubmitChangedJob(t *testing.T) {
	for _, admittedBefore := range []bool{false, true} {
		t.Run(fmt.Sprint(admittedBefore), func(t *testing.T) {
			db, svc := newScheduledJobDB(t, fmt.Sprintf("sched_legacy_%t", admittedBefore))
			job := dueScheduledJob(t, db, svc)
			run, err := svc.prepareDueRun(context.Background(), db, &job)
			if err != nil {
				t.Fatal(err)
			}
			if admittedBefore {
				if err := svc.admitScheduledRun(context.Background(), db, run); err != nil {
					t.Fatal(err)
				}
			}
			if err := db.Model(&persistence.ScheduledJobRun{}).Where("id = ?", run.ID).Updates(map[string]interface{}{
				"status": scheduledRunStatusPending, "turn_id": "", "job_revision": 0,
				"request_payload": nil, "request_hash": "",
			}).Error; err != nil {
				t.Fatal(err)
			}
			newPrompt := "do not substitute this request"
			if _, err := svc.UpdateScheduledJob(context.Background(), job.ActorPTID,
				&model.UpdateScheduledJobRequest{JobId: job.ID, Prompt: &newPrompt}); err != nil {
				t.Fatal(err)
			}
			svc.recoverScheduledRuns(context.Background())
			stored := readScheduledRun(t, db, run.ID)
			wantCount := int64(0)
			if admittedBefore {
				wantCount = 1
				if stored.TurnID != run.TurnID || stored.Status != scheduledRunStatusPending || stored.StartedAt != nil {
					t.Fatal("legacy occurrence lost its original admission")
				}
			} else if stored.Status != scheduledRunStatusFailed {
				t.Fatal("missing original request did not produce an explicit failure")
			}
			if scheduledTurnCount(t, db) != wantCount {
				t.Fatal("legacy recovery submitted another request")
			}
		})
	}
}

func TestScheduledTerminalRecoveryNotStarvedByActiveHistory(t *testing.T) {
	db, svc := newScheduledJobDB(t, "sched_recovery_bound")
	job := dueScheduledJob(t, db, svc)
	endedAt := time.Now().UTC()
	// The ordered synthetic history below spans 32 seconds; settle after it
	// exists rather than placing the final occurrence in the worker's future.
	svc.SetClockForTest(func() time.Time { return endedAt.Add(time.Minute) })
	for i := 0; i <= scheduledSweepBatchSize; i++ {
		status := string(domain.TurnStatusRunning)
		if i == scheduledSweepBatchSize {
			status = string(domain.TurnStatusCompleted)
		}
		turnID := fmt.Sprintf("turn-bound-%d", i)
		if err := db.Create(&persistence.AgentTurn{
			ID: turnID, ConversationID: job.ConversationID, AgentID: job.AgentID,
			Status: status, StartedAt: endedAt.Add(-time.Hour), EndedAt: &endedAt,
		}).Error; err != nil {
			t.Fatal(err)
		}
		if err := db.Create(&persistence.ScheduledJobRun{
			ID: fmt.Sprintf("run-bound-%d", i), JobID: job.ID, AgentID: job.AgentID,
			ConversationID: job.ConversationID, TurnID: turnID, OccurrenceKey: turnID,
			Status: scheduledRunStatusRunning, Trigger: scheduledTriggerSchedule,
			CreatedAt: endedAt.Add(time.Duration(i) * time.Second),
		}).Error; err != nil {
			t.Fatal(err)
		}
	}
	svc.recoverScheduledRuns(context.Background())
	if readScheduledRun(t, db, fmt.Sprintf("run-bound-%d", scheduledSweepBatchSize)).Status != scheduledRunStatusSuccess {
		t.Fatal("active old occurrences starved completed history")
	}
}

func TestScheduledOlderSettlementCannotOverwriteNewRunSummary(t *testing.T) {
	db, svc := newScheduledJobDB(t, "sched_summary_order")
	job := dueScheduledJob(t, db, svc)
	first, err := svc.prepareDueRun(context.Background(), db, &job)
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.admitScheduledRun(context.Background(), db, first); err != nil {
		t.Fatal(err)
	}
	clock := time.Now().UTC().Add(5 * time.Minute)
	svc.SetClockForTest(func() time.Time { return clock })
	second, err := svc.TriggerScheduledJob(context.Background(), job.ActorPTID,
		&model.TriggerScheduledJobRequest{JobId: job.ID, IdempotencyKey: "new-manual"})
	if err != nil {
		t.Fatal(err)
	}
	if second.TurnId == first.TurnID {
		t.Fatal("separate occurrences amended one active Turn")
	}
	if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", first.TurnID).
		Updates(map[string]interface{}{"status": string(domain.TurnStatusFailed), "terminal_reason": "old failure", "ended_at": clock}).Error; err != nil {
		t.Fatal(err)
	}
	svc.recoverScheduledRuns(context.Background())
	var current persistence.ScheduledJob
	if err := db.Where("id = ?", job.ID).First(&current).Error; err != nil {
		t.Fatal(err)
	}
	if current.LastStatus != scheduledRunStatusPending || current.LastError != "" {
		t.Fatal("old settlement overwrote the latest occurrence")
	}
}
