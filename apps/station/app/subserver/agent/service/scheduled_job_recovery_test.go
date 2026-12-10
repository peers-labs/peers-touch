package service

import (
	"bytes"
	"context"
	"errors"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

func TestScheduledJobReplayAfterOnceDueRejectsChangedArguments(t *testing.T) {
	_, s := newScheduledJobDB(t, t.Name())
	now := time.Now().UTC()
	s.SetClockForTest(func() time.Time { return now })
	req := &model.CreateScheduledJobRequest{AgentId: "agent-1", Name: "Once", Prompt: "original",
		ScheduleKind: model.ScheduledJobScheduleKind_SCHEDULED_JOB_SCHEDULE_KIND_ONCE,
		RunAt:        now.Add(time.Minute).Format(time.RFC3339), Enabled: true, IdempotencyKey: "original-once"}
	job, _, err := s.CreateScheduledJob(context.Background(), "ptid:person:test", req)
	if err != nil {
		t.Fatal(err)
	}
	now = now.Add(time.Hour)
	replay, _, err := s.CreateScheduledJob(context.Background(), "ptid:person:test", req)
	if err != nil || replay.JobId != job.JobId {
		t.Fatal("past once replay lost original task", replay, err)
	}
	changed := proto.Clone(req).(*model.CreateScheduledJobRequest)
	changed.Prompt = "another action"
	if _, _, err := s.CreateScheduledJob(context.Background(), "ptid:person:test", changed); err == nil {
		t.Fatal("same key accepted different scheduling arguments")
	}
}

func TestScheduledJobUpdateResumesPausedScheduleAndFencesOldRevision(t *testing.T) {
	_, s := newScheduledJobDB(t, t.Name())
	ctx := context.Background()
	job, _, err := s.CreateScheduledJob(ctx, "ptid:person:test", &model.CreateScheduledJobRequest{
		AgentId: "agent-1", Name: "Paused", Prompt: "work", IntervalSec: 60,
		ScheduleKind: model.ScheduledJobScheduleKind_SCHEDULED_JOB_SCHEDULE_KIND_INTERVAL})
	if err != nil || job.Enabled || job.NextDueAt != nil {
		t.Fatal(job, err)
	}
	enabled := true
	update := &model.UpdateScheduledJobRequest{JobId: job.JobId, ExpectedRevision: job.Revision, Enabled: &enabled}
	resumed, err := s.UpdateScheduledJob(ctx, "ptid:person:test", update)
	if err != nil || !resumed.Enabled || resumed.NextDueAt == nil {
		t.Fatal("update enabled a task without another due time", resumed, err)
	}
	if _, err := s.UpdateScheduledJob(ctx, "ptid:person:test", update); err == nil {
		t.Fatal("stale revision overwrote resumed schedule")
	}
}

func TestScheduledJobOccurrenceAndDueAdvanceRollbackTogether(t *testing.T) {
	db, s := newScheduledJobDB(t, t.Name())
	ctx := context.Background()
	job, _, err := s.CreateScheduledJob(ctx, "ptid:person:test", &model.CreateScheduledJobRequest{
		AgentId: "agent-1", Name: "Durable", Prompt: "work", IntervalSec: 60, Enabled: true,
		ScheduleKind: model.ScheduledJobScheduleKind_SCHEDULED_JOB_SCHEDULE_KIND_INTERVAL})
	if err != nil {
		t.Fatal(err)
	}
	due := time.Now().UTC().Add(-time.Minute)
	if err := db.Model(&persistence.ScheduledJob{}).Where("id = ?", job.JobId).Update("next_due_at", due).Error; err != nil {
		t.Fatal(err)
	}
	callback := "test-reject-occurrence"
	if err := db.Callback().Create().Before("gorm:create").Register(callback, func(tx *gorm.DB) {
		if tx.Statement.Table == "agent_scheduled_job_runs" {
			tx.AddError(errors.New("occurrence storage unavailable"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	s.sweepDueJobs(ctx)
	if err := db.Callback().Create().Remove(callback); err != nil {
		t.Fatal(err)
	}
	var row persistence.ScheduledJob
	if err := db.First(&row, "id = ?", job.JobId).Error; err != nil || row.NextDueAt == nil ||
		!row.NextDueAt.Equal(due) || row.Revision != 1 {
		t.Fatal("failed occurrence persistence consumed the due time", row, err)
	}
	s.sweepDueJobs(ctx)
	s.sweepDueJobs(ctx)
	var runs []persistence.ScheduledJobRun
	if err := db.Find(&runs, "job_id = ?", job.JobId).Error; err != nil || len(runs) != 1 || runs[0].TurnID == "" {
		t.Fatal("successful retry did not retain exactly one original occurrence", runs, err)
	}
}

func TestScheduledJobRestartRecoversUnlinkedTurnAndOriginalPrompt(t *testing.T) {
	db, s := newScheduledJobDB(t, t.Name())
	ctx := context.Background()
	job, _, err := s.CreateScheduledJob(ctx, "ptid:person:test", &model.CreateScheduledJobRequest{
		AgentId: "agent-1", Name: "Recover", Prompt: "original prompt", IntervalSec: 60, Enabled: true,
		ScheduleKind: model.ScheduledJobScheduleKind_SCHEDULED_JOB_SCHEDULE_KIND_INTERVAL})
	if err != nil {
		t.Fatal(err)
	}
	var row persistence.ScheduledJob
	if err := db.First(&row, "id = ?", job.JobId).Error; err != nil {
		t.Fatal(err)
	}
	run, err := newScheduledRun(&row, scheduledTriggerSchedule, "original-occurrence", &row.CreatedAt, s.now())
	if err != nil || db.Create(run).Error != nil {
		t.Fatal(err)
	}
	request := &model.ExecuteTurnRequest{}
	if proto.Unmarshal(run.RequestPayload, request) != nil {
		t.Fatal("invalid original request")
	}
	// Crash after admission commit, before run -> Turn acknowledgement.
	admitted, err := s.admission.EnqueueScheduled(ctx, row.ActorPTID, request, row.CapabilityAuthority, row.BindingAuthority)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&row).Update("prompt", "later edited prompt").Error; err != nil {
		t.Fatal(err)
	}
	restarted := NewScheduledJobServiceWithDB(s.admission, db)
	restarted.recoverScheduledRuns(ctx)
	restarted.recoverScheduledRuns(ctx)
	var recovered persistence.ScheduledJobRun
	if err := db.First(&recovered, "id = ?", run.ID).Error; err != nil || recovered.TurnID != admitted.TurnId {
		t.Fatal("restart minted another Turn or lost the acknowledgement", recovered, err)
	}
	var turn persistence.AgentTurn
	if err := db.First(&turn, "id = ?", recovered.TurnID).Error; err != nil ||
		turn.UserInput == nil || *turn.UserInput != "original prompt" {
		t.Fatal("later job edit changed original fired input", turn, err)
	}
	var count int64
	if err := db.Model(&persistence.AgentTurn{}).Count(&count).Error; err != nil || count != 1 {
		t.Fatal("recovery duplicated the original Turn", count, err)
	}
}

func TestScheduledJobDeviceWaitRetainsScopeAndResumesOriginalQueue(t *testing.T) {
	for _, scenario := range []string{"reopen", "changed-workspace", "revoked", "changed-bindings"} {
		t.Run(scenario, func(t *testing.T) {
			f := newToolDispatchFixture(t)
			db, ctx := f.db, context.Background()
			if err := db.AutoMigrate(persistence.AllModels()...); err != nil {
				t.Fatal(err)
			}
			if err := db.Create(&persistence.Agent{ID: "agent-1", Name: "Device", OwnerActorPTID: f.actorID, Version: 1}).Error; err != nil {
				t.Fatal(err)
			}
			binding := persistence.AgentCapabilityBinding{BindingID: "original-binding", Ptid: f.actorID,
				AgentID: "agent-1", CapabilityID: "filesystem.read", CapabilityVersion: "1", Enabled: true, Revision: 1}
			if err := db.Create(&binding).Error; err != nil {
				t.Fatal(err)
			}
			oldID := f.session.GetCapabilitySessionId()
			seedQueueWorkspaceGrant(t, f, oldID)
			admission := newTurnAdmissionServiceWithDB(db)
			admission.SetQueueCapabilityAuthority(f.service)
			admission.now = func() time.Time { return f.now }
			s := NewScheduledJobServiceWithDB(admission, db)
			s.SetClockForTest(func() time.Time { return f.now })
			job, _, err := s.CreateScheduledJob(ctx, f.actorID, &model.CreateScheduledJobRequest{
				AgentId: "agent-1", Name: "Device work", Prompt: "read the original project",
				ScheduleKind: model.ScheduledJobScheduleKind_SCHEDULED_JOB_SCHEDULE_KIND_INTERVAL,
				IntervalSec:  60, Enabled: true, ClientCapabilitySessionId: &oldID})
			if err != nil || job.GetExecutionLocation().GetDeviceId() != f.deviceID {
				t.Fatal("creation lost original device projection", job, err)
			}
			closedAt := f.now
			if err := db.Model(&persistence.ClientCapabilityLease{}).Where("session_id = ?", oldID).
				Updates(map[string]interface{}{"revoked_at": closedAt, "revoke_reason": 3}).Error; err != nil {
				t.Fatal(err)
			}
			f.setNow(f.now.Add(25 * time.Hour))
			run, err := s.TriggerScheduledJob(ctx, f.actorID, &model.TriggerScheduledJobRequest{JobId: job.JobId, IdempotencyKey: "original-key"})
			if err != nil || run.Status != model.ScheduledJobRunStatus_SCHEDULED_JOB_RUN_STATUS_PENDING ||
				run.PendingReason != model.ScheduledJobPendingReason_SCHEDULED_JOB_PENDING_REASON_DEVICE_OFFLINE {
				t.Fatal("offline task was failed or running", run, err)
			}
			var before persistence.TurnQueueEntry
			if err := db.First(&before, "admitted_turn_id = ?", run.TurnId).Error; err != nil {
				t.Fatal(err)
			}
			for i := 0; i < 2; i++ {
				next, err := admission.AdmitNext(ctx, f.actorID, job.ConversationId)
				if err != nil || next != nil {
					t.Fatal("offline queue was cancelled or promoted", next, err)
				}
			}
			f.setNow(f.now.Add(25 * time.Hour))
			s.recoverScheduledRuns(ctx)
			newID := registerQueueReplacement(t, &f)
			switch scenario {
			case "changed-workspace":
				if err := db.Model(&persistence.ClientCapabilityResourceGrant{}).Where("session_id = ?", newID).
					Update("resource_ref", "another-project").Error; err != nil {
					t.Fatal(err)
				}
			case "revoked":
				if err := db.Model(&persistence.ClientCapabilityLease{}).Where("session_id = ?", newID).
					Updates(map[string]interface{}{"revoked_at": f.now, "revoke_reason": 5}).Error; err != nil {
					t.Fatal(err)
				}
			case "changed-bindings":
				if err := db.Model(&binding).Update("revision", 2).Error; err != nil {
					t.Fatal(err)
				}
			}
			next, err := admission.AdmitNext(ctx, f.actorID, job.ConversationId)
			if scenario == "reopen" {
				if err != nil || next == nil || next.Admission.TurnId != run.TurnId ||
					next.Request.GetClientCapabilitySessionId() != newID {
					t.Fatal("reopen did not promote the same original Turn", next, err)
				}
			} else if err == nil || next != nil {
				t.Fatal("changed authority did not reject original queued task", next, err)
			}
			var after persistence.TurnQueueEntry
			if err := db.First(&after, "id = ?", before.ID).Error; err != nil ||
				after.AdmittedTurnID != before.AdmittedTurnID || after.QueueSequence != before.QueueSequence ||
				!bytes.Equal(after.RequestPayload, before.RequestPayload) || !bytes.Equal(after.CapabilityAuthority, before.CapabilityAuthority) {
				t.Fatal("device wait replaced original queue authority", after, err)
			}
			var attempts int64
			if err := db.Model(&persistence.TurnAttempt{}).Count(&attempts).Error; err != nil || attempts != 0 {
				t.Fatal("queue authority check dispatched an execution", attempts, err)
			}
		})
	}
}
