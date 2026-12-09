package service

import (
	"context"
	"errors"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"gorm.io/gorm"
)

func (s *ScheduledJobService) recoverScheduledRun(ctx context.Context, db *gorm.DB, run *persistence.ScheduledJobRun) {
	if run.Status == scheduledRunStatusSuccess || run.Status == scheduledRunStatusFailed {
		s.notifyScheduledRun(ctx, db, run)
		return
	}
	if run.TurnID == "" {
		_ = s.admitScheduledRun(ctx, db, run)
		return
	}
	if _, _, _, settled := scheduledTurnTerminalStatus(db, run.TurnID); settled {
		s.completeRun(ctx, run.JobID, run.ID, "", "")
		return
	}
	var job persistence.ScheduledJob
	if db.First(&job, "id = ?", run.JobID).Error != nil {
		return
	}
	s.notifyScheduledWake(ctx, db, &job, run)
	if run.Status != scheduledRunStatusPending {
		return
	}
	var turn persistence.AgentTurn
	if db.First(&turn, "id = ?", run.TurnID).Error != nil {
		return
	}
	if turn.Status == string(domain.TurnStatusRunning) || turn.Status == string(domain.TurnStatusWaitingLocalTool) {
		result := db.Model(&persistence.ScheduledJobRun{}).
			Where("id = ? AND status = ?", run.ID, scheduledRunStatusPending).
			Updates(map[string]interface{}{"status": scheduledRunStatusRunning, "started_at": turn.StartedAt, "pending_reason": ""})
		if result.Error == nil && result.RowsAffected == 1 {
			_ = db.Model(&persistence.ScheduledJob{}).Where("id = ? AND last_run_at = ?", job.ID, run.CreatedAt).
				Update("last_status", scheduledRunStatusRunning).Error
		}
	} else if turn.Status == string(domain.TurnStatusQueued) {
		_ = db.Model(&persistence.ScheduledJobRun{}).Where("id = ? AND status = ?", run.ID, scheduledRunStatusPending).
			Update("pending_reason", s.scheduledPendingReason(db, &job, run)).Error
	}
}

// One rotating bounded scan retries ACKs and refreshes device waits. It never
// dispatches another Turn for an already linked occurrence.
func (s *ScheduledJobService) recoverScheduledNotifications(ctx context.Context, db *gorm.DB) {
	var runs []persistence.ScheduledJobRun
	eligible := db.Where("turn_id <> '' AND status = ?", scheduledRunStatusPending)
	if s.notifyWake != nil {
		eligible = eligible.Or("trigger = ? AND turn_id <> '' AND wake_notified_at IS NULL AND status = ?",
			scheduledTriggerSchedule, scheduledRunStatusRunning)
	}
	if s.notifyRun != nil {
		eligible = eligible.Or("notification_settled_at IS NULL AND status IN ?", []string{scheduledRunStatusSuccess, scheduledRunStatusFailed})
	}
	query := db.Where(eligible)
	if err := s.notificationCursor.window(query, "created_at", "id", s.now()).
		Order("created_at ASC, id ASC").Limit(scheduledSweepBatchSize).Find(&runs).Error; err != nil {
		return
	}
	if len(runs) == 0 {
		s.notificationCursor = scheduledScanCursor{}
	}
	for i := range runs {
		if ctx.Err() != nil {
			return
		}
		s.recoverScheduledRun(ctx, db, &runs[i])
		s.notificationCursor.advance(runs[i].CreatedAt, runs[i].ID)
	}
}

func (s *ScheduledJobService) notifyScheduledWake(ctx context.Context, db *gorm.DB, job *persistence.ScheduledJob, run *persistence.ScheduledJobRun) {
	if s.notifyWake == nil || run.WakeNotifiedAt != nil || run.Trigger != scheduledTriggerSchedule ||
		run.TurnID == "" || (run.Status != scheduledRunStatusPending && run.Status != scheduledRunStatusRunning) {
		return
	}
	if err := s.notifyWake(ctx, job, run); err != nil {
		return
	}
	_ = db.WithContext(ctx).Model(&persistence.ScheduledJobRun{}).Where("id = ? AND wake_notified_at IS NULL", run.ID).
		Update("wake_notified_at", s.now()).Error
}

func (s *ScheduledJobService) notifyScheduledRun(ctx context.Context, db *gorm.DB, run *persistence.ScheduledJobRun) {
	if s.notifyRun == nil || run.NotificationSettledAt != nil ||
		(run.Status != scheduledRunStatusSuccess && run.Status != scheduledRunStatusFailed) {
		return
	}
	var job persistence.ScheduledJob
	if err := db.First(&job, "id = ?", run.JobID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return
		}
		return
	}
	if err := s.notifyRun(ctx, &job, run); err != nil {
		return
	}
	_ = db.WithContext(ctx).Model(&persistence.ScheduledJobRun{}).Where("id = ? AND notification_settled_at IS NULL", run.ID).
		Update("notification_settled_at", s.now()).Error
}
