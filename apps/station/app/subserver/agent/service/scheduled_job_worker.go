package service

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/frame/core/logger"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func (s *ScheduledJobService) StartScheduledJobWorker(ctx context.Context) bool {
	started := false
	s.workerOnce.Do(func() {
		started = true
		go s.runSweepLoop(ctx)
	})
	return started
}

// One bounded scan owns both fresh occurrences and restart recovery. It does
// not spawn a polling goroutine for every historical run.
func (s *ScheduledJobService) runSweepLoop(ctx context.Context) {
	ticker := time.NewTicker(scheduledSweepInterval)
	defer ticker.Stop()
	for {
		if ctx.Err() != nil {
			return
		}
		s.recoverScheduledRuns(ctx)
		s.sweepDueJobs(ctx)
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (s *ScheduledJobService) sweepDueJobs(ctx context.Context) {
	s.scanMu.Lock()
	defer s.scanMu.Unlock()
	db, err := s.getDB(ctx)
	if err != nil {
		return
	}
	var jobs []persistence.ScheduledJob
	query := db.Where("enabled = ? AND deleted_at IS NULL AND next_due_at IS NOT NULL AND next_due_at <= ?", true, s.now())
	if err := s.dueCursor.window(query, "next_due_at", "id", s.now()).
		Order("next_due_at ASC, id ASC").Limit(scheduledSweepBatchSize).Find(&jobs).Error; err != nil {
		logger.Warnf(ctx, "scheduled job sweep query failed: %v", err)
		return
	}
	if len(jobs) == 0 {
		s.dueCursor = scheduledScanCursor{}
	}
	for i := range jobs {
		if ctx.Err() != nil {
			return
		}
		s.claimDueJob(ctx, db, &jobs[i])
		s.dueCursor.advance(*jobs[i].NextDueAt, jobs[i].ID)
	}
}

func (s *ScheduledJobService) claimDueJob(ctx context.Context, db *gorm.DB, observed *persistence.ScheduledJob) {
	run, err := s.prepareDueRun(ctx, db, observed)
	if err == nil && run != nil {
		err = s.admitScheduledRun(ctx, db, run)
	}
	if err != nil && ctx.Err() == nil {
		logger.Warnf(ctx, "scheduled job claim %s failed: %v", observed.ID, err)
	}
}

// The advanced due time and the immutable occurrence request commit together.
// A crash after this transaction leaves recoverable work, never a lost trigger.
func (s *ScheduledJobService) prepareDueRun(
	ctx context.Context, db *gorm.DB, observed *persistence.ScheduledJob,
) (*persistence.ScheduledJobRun, error) {
	var run *persistence.ScheduledJobRun
	err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		job, err := s.loadOwnedScheduledJob(tx, observed.ActorPTID, observed.ID)
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		now := s.now()
		if !job.Enabled || job.DeletedAt != nil || job.Revision != observed.Revision || job.NextDueAt == nil ||
			observed.NextDueAt == nil || !job.NextDueAt.Equal(*observed.NextDueAt) || job.NextDueAt.After(now) {
			return nil
		}
		var unfinished int64
		if err := tx.Model(&persistence.ScheduledJobRun{}).Where(
			"job_id = ? AND (status = ? OR (status = ? AND turn_id = ''))",
			job.ID, scheduledRunStatusPending, scheduledRunStatusRunning,
		).Count(&unfinished).Error; err != nil {
			return err
		}
		if unfinished != 0 {
			return nil
		}
		schedule, scheduleErr := parseJobSchedule(job.ScheduleKind, job.CronExpr, job.IntervalSec, job.RunAt, job.Timezone)
		var nextDue *time.Time
		if scheduleErr == nil && job.ScheduleKind != scheduledKindOnce {
			next, ok, err := schedule.nextAfter(now)
			// Intervals retain their original phase without iterating every
			// missed occurrence during a long Station outage.
			if job.ScheduleKind == scheduledKindInterval {
				remainder := now.Sub(*job.NextDueAt) % schedule.interval
				next = now.Add(schedule.interval - remainder)
			}
			scheduleErr = err
			if ok {
				nextDue = &next
			}
		}
		revision := job.Revision
		job.Revision++
		job.UpdatedAt = now
		if scheduleErr != nil {
			job.Enabled, job.NextDueAt = false, nil
			job.LastStatus, job.LastError = "invalid", scheduleErr.Error()
			return saveScheduledJobRevision(tx, job, revision)
		}
		due := *job.NextDueAt
		job.NextDueAt, job.LastRunAt = nextDue, &now
		job.LastStatus, job.LastError = scheduledRunStatusPending, ""
		if job.ScheduleKind == scheduledKindOnce {
			job.Enabled = false
		}
		if err := saveScheduledJobRevision(tx, job, revision); err != nil {
			return err
		}
		key := fmt.Sprintf("schedule:%s:%d", job.ID, due.UnixNano())
		run, err = newScheduledRun(job, scheduledTriggerSchedule, key, &due, now)
		if err != nil {
			return err
		}
		return tx.Create(run).Error
	})
	return run, err
}

func newScheduledRun(job *persistence.ScheduledJob, trigger, key string, due *time.Time, now time.Time) (*persistence.ScheduledJobRun, error) {
	request := &model.ExecuteTurnRequest{
		ConversationId: job.ConversationID, AgentId: job.AgentID, UserInput: job.Prompt,
		ClientIdempotencyKey: key, AdmissionIntent: model.TurnAdmissionIntent_TURN_ADMISSION_INTENT_QUEUE_ONLY,
		Model: job.OverrideModel, Provider: job.OverrideProvider, Effort: job.OverrideEffort,
	}
	if job.TimeoutSec > 0 {
		request.RequestedBudget = &model.RuntimeBudget{WallTimeMs: uint64(job.TimeoutSec) * 1000}
	}
	if job.CapabilitySessionID != "" {
		request.ClientCapabilitySessionId = &job.CapabilitySessionID
	}
	payload, err := proto.MarshalOptions{Deterministic: true}.Marshal(request)
	if err != nil {
		return nil, err
	}
	return &persistence.ScheduledJobRun{
		ID: generateID("schedrun"), JobID: job.ID, AgentID: job.AgentID, ConversationID: job.ConversationID,
		Status: scheduledRunStatusPending, Trigger: trigger, OccurrenceKey: key, ScheduledFor: due, CreatedAt: now,
		JobRevision: job.Revision, RequestPayload: payload, RequestHash: sha256BytesHex(payload),
	}, nil
}

func (s *ScheduledJobService) prepareManualRun(
	ctx context.Context, db *gorm.DB, observed *persistence.ScheduledJob, key string, now time.Time,
) (*persistence.ScheduledJobRun, error) {
	return s.prepareManualRunWithMutation(ctx, db, observed, key, now, nil)
}

func (s *ScheduledJobService) prepareManualRunWithMutation(
	ctx context.Context, db *gorm.DB, observed *persistence.ScheduledJob, key string, now time.Time, mutation *scheduledJobToolMutation,
) (*persistence.ScheduledJobRun, error) {
	var run *persistence.ScheduledJobRun
	err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if mutation != nil {
			if replayed, err := mutation.begin(tx); replayed || err != nil {
				return err
			}
		}
		job, err := s.loadOwnedScheduledJob(tx, observed.ActorPTID, observed.ID)
		if err != nil {
			return err
		}
		if job.DeletedAt != nil {
			return scheduledJobNotFound("scheduled job not found")
		}
		var existing persistence.ScheduledJobRun
		err = tx.Where("occurrence_key = ?", key).First(&existing).Error
		if err == nil {
			if existing.JobID != job.ID || existing.AgentID != job.AgentID || existing.ConversationID != job.ConversationID {
				return scheduledJobInvalid("idempotency key belongs to another scheduled job")
			}
			run = &existing
			return nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		run, err = newScheduledRun(job, scheduledTriggerManual, key, &now, now)
		if err != nil {
			return err
		}
		job.LastRunAt, job.LastStatus, job.LastError, job.UpdatedAt = &now, scheduledRunStatusPending, "", now
		if err := saveScheduledJobRevision(tx, job, job.Revision); err != nil {
			return err
		}
		if err := tx.Create(run).Error; err != nil {
			return err
		}
		if mutation != nil {
			result, err := managementToolPageResult(&model.TriggerScheduledJobResponse{Run: scheduledJobRunModel(run)}, 0, false)
			if err != nil {
				return err
			}
			return mutation.commitResult(tx, result)
		}
		return nil
	})
	return run, err
}

// The original admission owner runs on this transaction. Turn creation/queue
// admission and run association either both commit or both roll back. The
// original Agent -> job -> run lock order fences pause, update and deletion.
func (s *ScheduledJobService) admitScheduledRun(ctx context.Context, db *gorm.DB, observed *persistence.ScheduledJobRun) error {
	if observed.TurnID != "" {
		return nil
	}
	var request model.ExecuteTurnRequest
	var selection *TurnModelSelection
	var preflightErr error
	if len(observed.RequestPayload) == 0 || len(observed.RequestPayload) > scheduledPromptMaxBytes+4096 ||
		sha256BytesHex(observed.RequestPayload) != observed.RequestHash {
		preflightErr = scheduledJobInvalid("original scheduled request is unavailable or corrupt")
	} else if proto.Unmarshal(observed.RequestPayload, &request) != nil ||
		request.GetAgentId() != observed.AgentID || request.GetConversationId() != observed.ConversationID ||
		request.GetClientIdempotencyKey() != observed.OccurrenceKey || request.GetProcessSource() != nil ||
		request.GetAdmissionIntent() != model.TurnAdmissionIntent_TURN_ADMISSION_INTENT_QUEUE_ONLY {
		preflightErr = scheduledJobInvalid("original scheduled request is invalid")
	} else {
		var identity persistence.ScheduledJob
		if err := db.Where("id = ?", observed.JobID).First(&identity).Error; err != nil {
			return err
		}
		// Runtime preflight may read another store connection. It cannot run
		// while the Agent/job/run transaction holds that connection.
		if s.admission.requestPreflight == nil {
			preflightErr = invalidModelSelection("turn admission preflight is unavailable", nil)
		} else {
			selection, preflightErr = s.admission.requestPreflight(ctx, identity.ActorPTID, &request)
		}
	}
	var committedJob *persistence.ScheduledJob
	err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var identity persistence.ScheduledJob
		if err := tx.Where("id = ?", observed.JobID).First(&identity).Error; err != nil {
			return err
		}
		job, err := s.loadOwnedScheduledJob(tx, identity.ActorPTID, identity.ID)
		if err != nil {
			return err
		}
		var run persistence.ScheduledJobRun
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ? AND job_id = ?", observed.ID, job.ID).
			First(&run).Error; err != nil {
			return err
		}
		if run.TurnID != "" || (run.Status != scheduledRunStatusPending && run.Status != scheduledRunStatusRunning) {
			*observed = run
			return nil
		}
		owner := *s.admission
		owner.db = tx
		admitted, replayErr := owner.ResolveAdmission(ctx, job.ActorPTID, run.ConversationID, run.OccurrenceKey)
		if replayErr != nil && !errors.Is(replayErr, gorm.ErrRecordNotFound) {
			return replayErr
		}
		var refusal error
		switch {
		case run.AgentID != job.AgentID || run.ConversationID != job.ConversationID:
			refusal = scheduledJobInvalid("scheduled run identity changed")
		case admitted != nil:
			// An earlier admitted occurrence survives later pause/update.
		case job.DeletedAt != nil:
			refusal = scheduledJobNotFound("scheduled job was canceled before occurrence admission")
		case run.JobRevision != job.Revision:
			refusal = scheduledJobInvalid("scheduled job changed before occurrence admission")
		case run.RequestHash != observed.RequestHash || string(run.RequestPayload) != string(observed.RequestPayload):
			refusal = scheduledJobInvalid("original scheduled request changed")
		case preflightErr != nil:
			refusal = preflightErr
		default:
			admitted, refusal = owner.enqueueScheduledInTransaction(tx, job.ActorPTID, &request, selection,
				job.CapabilityAuthority, job.BindingAuthority)
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		now := s.now()
		if refusal != nil {
			run.Status, run.ErrorMessage, run.FinishedAt = scheduledRunStatusFailed, refusal.Error(), &now
		} else if admitted == nil || admitted.GetTurnId() == "" {
			return scheduledJobInvalid("scheduled admission did not return an original Turn")
		} else {
			run.Status, run.TurnID = scheduledRunStatusPending, admitted.GetTurnId()
			run.PendingReason = s.scheduledPendingReason(tx, job, &run)
		}
		result := tx.Model(&persistence.ScheduledJobRun{}).
			Where("id = ? AND status IN ?", run.ID, []string{scheduledRunStatusPending, scheduledRunStatusRunning}).
			Select("*").UpdateColumns(&run)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return capabilityConflict("scheduled run changed before admission")
		}
		if err := s.updateScheduledRunSummary(tx, job, &run); err != nil {
			return err
		}
		committedJob = job
		*observed = run
		return nil
	})
	if err == nil && committedJob != nil {
		s.notifyScheduledWake(ctx, db, committedJob, observed)
		s.notifyScheduledRun(ctx, db, observed)
	}
	return err
}

func (s *ScheduledJobService) scheduledPendingReason(tx *gorm.DB, job *persistence.ScheduledJob, run *persistence.ScheduledJobRun) string {
	if job.CapabilitySessionID != "" && s.admission.queueCapabilityAuthority != nil {
		_, err := s.admission.queueCapabilityAuthority.ResolveQueuedCapabilityAuthority(
			tx, job.ActorPTID, job.CapabilitySessionID, job.CapabilityAuthority)
		if errors.Is(err, errQueuedDeviceOffline) {
			return "waiting_for_device"
		}
	}
	return "conversation_busy"
}

func (s *ScheduledJobService) updateScheduledRunSummary(tx *gorm.DB, job *persistence.ScheduledJob, run *persistence.ScheduledJobRun) error {
	if job.LastRunAt == nil || !job.LastRunAt.Equal(run.CreatedAt) {
		return nil
	}
	job.LastStatus, job.LastError, job.UpdatedAt = run.Status, run.ErrorMessage, s.now()
	return saveScheduledJobRevision(tx, job, job.Revision)
}

func (s *ScheduledJobService) completeRun(ctx context.Context, jobID, runID, _, _ string) {
	db, err := s.getDB(ctx)
	if err != nil {
		return
	}
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var identity persistence.ScheduledJob
		if err := tx.Where("id = ?", jobID).First(&identity).Error; err != nil {
			return err
		}
		job, err := s.loadOwnedScheduledJob(tx, identity.ActorPTID, jobID)
		if err != nil {
			return err
		}
		var run persistence.ScheduledJobRun
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND job_id = ? AND status IN ?", runID, jobID,
				[]string{scheduledRunStatusPending, scheduledRunStatusRunning}).First(&run).Error; err != nil {
			return err
		}
		status, reason, endedAt, settled := scheduledTurnTerminalStatus(tx, run.TurnID)
		if !settled {
			return nil
		}
		run.Status, run.ErrorMessage, run.FinishedAt, run.PendingReason = status, reason, &endedAt, ""
		if run.StartedAt != nil {
			run.DurationMs = max(int64(0), endedAt.Sub(*run.StartedAt).Milliseconds())
		}
		if err := tx.Model(&persistence.ScheduledJobRun{}).Where("id = ? AND status IN ?", runID,
			[]string{scheduledRunStatusPending, scheduledRunStatusRunning}).
			Select("*").UpdateColumns(&run).Error; err != nil {
			return err
		}
		if err := s.updateScheduledRunSummary(tx, job, &run); err != nil {
			return err
		}
		if run.Trigger == scheduledTriggerSchedule && job.ScheduleKind == scheduledKindOnce && job.DeleteAfterRun &&
			job.Revision == run.JobRevision && job.DeletedAt == nil {
			now, revision := s.now(), job.Revision
			job.DeletedAt, job.Enabled, job.NextDueAt = &now, false, nil
			job.Revision++
			if err := saveScheduledJobRevision(tx, job, revision); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		logger.Warnf(ctx, "settle scheduled job run %s failed: %v", runID, err)
	}
	if err == nil {
		var run persistence.ScheduledJobRun
		if db.First(&run, "id = ?", runID).Error == nil {
			s.notifyScheduledRun(ctx, db, &run)
		}
	}
}

func scheduledTurnTerminalStatus(db *gorm.DB, turnID string) (string, string, time.Time, bool) {
	var turn persistence.AgentTurn
	if err := db.Where("id = ?", turnID).First(&turn).Error; err != nil {
		return "", "", time.Time{}, false
	}
	endedAt := derefTimeOrNow(turn.EndedAt)
	switch turn.Status {
	case string(domain.TurnStatusCompleted):
		return scheduledRunStatusSuccess, "", endedAt, true
	case string(domain.TurnStatusFailed):
		return scheduledRunStatusFailed, turn.TerminalReason, endedAt, true
	case string(domain.TurnStatusInterrupted), string(domain.TurnStatusCancelled):
		return scheduledRunStatusFailed, "turn " + strings.ToLower(turn.Status), endedAt, true
	default:
		return "", "", time.Time{}, false
	}
}

func derefTimeOrNow(value *time.Time) time.Time {
	if value != nil {
		return value.UTC()
	}
	return time.Now().UTC()
}

func (s *ScheduledJobService) recoverScheduledRuns(ctx context.Context) {
	s.scanMu.Lock()
	defer s.scanMu.Unlock()
	db, err := s.getDB(ctx)
	if err != nil {
		return
	}
	var pending []persistence.ScheduledJobRun
	query := db.Where("turn_id = '' AND status IN ?", []string{scheduledRunStatusPending, scheduledRunStatusRunning})
	if err := s.pendingCursor.window(query, "created_at", "id", s.now()).
		Order("created_at ASC, id ASC").Limit(scheduledSweepBatchSize).Find(&pending).Error; err != nil {
		logger.Warnf(ctx, "scheduled pending recovery query failed: %v", err)
		return
	}
	if len(pending) == 0 {
		s.pendingCursor = scheduledScanCursor{}
	}
	for i := range pending {
		if ctx.Err() != nil {
			return
		}
		if err := s.admitScheduledRun(ctx, db, &pending[i]); err != nil && ctx.Err() == nil {
			logger.Warnf(ctx, "recover scheduled job run %s failed: %v", pending[i].ID, err)
		}
		s.pendingCursor.advance(pending[i].CreatedAt, pending[i].ID)
	}
	// Filter by actual Turn state before applying the bound; older queued
	// Turns cannot starve later running or completed occurrences.
	var finished []persistence.ScheduledJobRun
	query = db.Table("agent_scheduled_job_runs AS r").Select("r.*").
		Joins("JOIN agent_turns AS t ON t.id = r.turn_id").
		Where("(r.status = ? AND t.status IN ?) OR (r.status IN ? AND t.status IN ?)",
			scheduledRunStatusPending, []string{string(domain.TurnStatusRunning), string(domain.TurnStatusWaitingLocalTool)},
			[]string{scheduledRunStatusPending, scheduledRunStatusRunning}, []string{
				string(domain.TurnStatusCompleted), string(domain.TurnStatusFailed),
				string(domain.TurnStatusInterrupted), string(domain.TurnStatusCancelled),
			})
	if err := s.finishedCursor.window(query.Session(&gorm.Session{}), "r.created_at", "r.id", s.now()).
		Order("r.created_at ASC, r.id ASC").Limit(scheduledSweepBatchSize).Scan(&finished).Error; err != nil {
		logger.Warnf(ctx, "scheduled run recovery query failed: %v", err)
		return
	}
	if len(finished) == 0 {
		s.finishedCursor = scheduledScanCursor{}
		if err := s.finishedCursor.window(query.Session(&gorm.Session{}), "r.created_at", "r.id", s.now()).
			Order("r.created_at ASC, r.id ASC").Limit(scheduledSweepBatchSize).Scan(&finished).Error; err != nil {
			return
		}
	}
	for i := range finished {
		if ctx.Err() != nil {
			return
		}
		s.recoverScheduledRun(ctx, db, &finished[i])
		s.finishedCursor.advance(finished[i].CreatedAt, finished[i].ID)
	}
	s.recoverScheduledNotifications(ctx, db)
}
