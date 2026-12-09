package service

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/frame/core/logger"
	"github.com/peers-labs/peers-touch/station/frame/core/store"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/gorm"
)

const (
	scheduledRunStatusPending = "pending"
	scheduledRunStatusRunning = "running"
	scheduledRunStatusSuccess = "success"
	scheduledRunStatusFailed  = "failed"

	scheduledTriggerSchedule = "schedule"
	scheduledTriggerManual   = "manual"

	scheduledSweepInterval    = 2 * time.Second
	scheduledSweepBatchSize   = 32
	scheduledRunsDefaultLimit = 20
	scheduledRunsMaxLimit     = 100
	scheduledPromptMaxBytes   = 64 * 1024
)

// ScheduledJobService owns CRUD and due-time execution of user-visible
// persistent scheduled jobs. Triggered turns go through the same
// TurnAdmissionService as interactive turns, so budgets and capability
// policy are never bypassed.
type ScheduledJobService struct {
	admission  *TurnAdmissionService
	db         *gorm.DB
	notifyRun  func(context.Context, *persistence.ScheduledJob, *persistence.ScheduledJobRun) error
	notifyWake func(context.Context, *persistence.ScheduledJob, *persistence.ScheduledJobRun) error

	nowMu sync.RWMutex
	nowFn func() time.Time

	workerOnce sync.Once
}

func (s *ScheduledJobService) SetRunNotifier(notify func(context.Context, *persistence.ScheduledJob, *persistence.ScheduledJobRun) error) {
	s.notifyRun = notify
}

func (s *ScheduledJobService) SetWakeNotifier(notify func(context.Context, *persistence.ScheduledJob, *persistence.ScheduledJobRun) error) {
	s.notifyWake = notify
}

func NewScheduledJobService(admission *TurnAdmissionService) *ScheduledJobService {
	return &ScheduledJobService{admission: admission}
}

// NewScheduledJobServiceWithDB wires an explicit database handle. It exists
// so deterministic in-memory tests exercise the same service path without
// requiring the production RDS resolver.
func NewScheduledJobServiceWithDB(admission *TurnAdmissionService, db *gorm.DB) *ScheduledJobService {
	return &ScheduledJobService{admission: admission, db: db}
}

func (s *ScheduledJobService) SetClockForTest(now func() time.Time) {
	s.nowMu.Lock()
	defer s.nowMu.Unlock()
	s.nowFn = now
}

func (s *ScheduledJobService) now() time.Time {
	s.nowMu.RLock()
	fn := s.nowFn
	s.nowMu.RUnlock()
	if fn != nil {
		return fn().UTC()
	}
	return time.Now().UTC()
}

func (s *ScheduledJobService) getDB(ctx context.Context) (*gorm.DB, error) {
	if s.db != nil {
		return s.db.WithContext(ctx), nil
	}
	db, err := store.GetRDS(ctx, store.WithRDSDBName("agent"))
	if err != nil {
		logger.Warnf(ctx, "scheduled job database unavailable: %v", err)
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "database unavailable", err)
	}
	return db, nil
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

type validatedSchedule struct {
	kind     string
	cronExpr string
	timezone string
	runAt    string
	interval int64
	nextDue  *time.Time
}

func validateScheduledFields(name, prompt string) error {
	if strings.TrimSpace(name) == "" {
		return scheduledJobInvalid("job name is required")
	}
	if len([]rune(name)) > 200 {
		return scheduledJobInvalid("job name must be at most 200 characters")
	}
	if strings.TrimSpace(prompt) == "" {
		return scheduledJobInvalid("prompt is required")
	}
	if len(prompt) > scheduledPromptMaxBytes {
		return scheduledJobInvalid("prompt must be at most 64 KiB")
	}
	return nil
}

func validateSchedule(
	kind model.ScheduledJobScheduleKind,
	cronExpr string,
	intervalSec int64,
	runAt, timezone string,
	reference time.Time,
) (validatedSchedule, error) {
	kindText := map[model.ScheduledJobScheduleKind]string{
		model.ScheduledJobScheduleKind_SCHEDULED_JOB_SCHEDULE_KIND_CRON:     scheduledKindCron,
		model.ScheduledJobScheduleKind_SCHEDULED_JOB_SCHEDULE_KIND_INTERVAL: scheduledKindInterval,
		model.ScheduledJobScheduleKind_SCHEDULED_JOB_SCHEDULE_KIND_ONCE:     scheduledKindOnce,
	}[kind]
	if kindText == "" {
		return validatedSchedule{}, scheduledJobInvalid("schedule_kind is required")
	}
	zone := strings.TrimSpace(timezone)
	if zone == "" {
		zone = "UTC"
	}
	schedule, err := parseJobSchedule(kindText, cronExpr, intervalSec, runAt, zone)
	if err != nil {
		return validatedSchedule{}, scheduledJobInvalid(err.Error())
	}
	next, ok, err := schedule.nextAfter(reference)
	if err != nil {
		return validatedSchedule{}, scheduledJobInvalid(err.Error())
	}
	if !ok {
		return validatedSchedule{}, scheduledJobInvalid("schedule has no future occurrence")
	}
	return validatedSchedule{
		kind:     kindText,
		cronExpr: strings.TrimSpace(cronExpr),
		timezone: zone,
		runAt:    strings.TrimSpace(runAt),
		interval: intervalSec,
		nextDue:  &next,
	}, nil
}

func scheduledJobInvalid(message string) error {
	return errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, message, nil)
}

func scheduledJobNotFound(message string) error {
	return errcode.New(errcode.AgentNotFound, http.StatusNotFound, message, nil)
}

func (s *ScheduledJobService) assertOwnedAgent(ctx context.Context, tx *gorm.DB, actorPTID, agentID string) error {
	var agent persistence.Agent
	if err := tx.WithContext(ctx).Where(
		"id = ? AND owner_actor_ptid = ?", agentID, actorPTID,
	).First(&agent).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return scheduledJobInvalid("agent is not available for this actor")
		}
		return errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "failed to load agent", err)
	}
	return nil
}

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

func (s *ScheduledJobService) CreateScheduledJob(
	ctx context.Context,
	actorPTID string,
	req *model.CreateScheduledJobRequest,
) (*model.ScheduledJob, string, error) {
	return s.createScheduledJob(ctx, actorPTID, req, "manual")
}

func (s *ScheduledJobService) createScheduledJob(
	ctx context.Context, actorPTID string, req *model.CreateScheduledJobRequest, origin string,
) (*model.ScheduledJob, string, error) {
	actorPTID = strings.TrimSpace(actorPTID)
	if actorPTID == "" || req == nil {
		return nil, "", scheduledJobInvalid("actor and request are required")
	}
	agentID := strings.TrimSpace(req.GetAgentId())
	if agentID == "" {
		return nil, "", scheduledJobInvalid("agent_id is required")
	}
	name := strings.TrimSpace(req.GetName())
	prompt := strings.TrimSpace(req.GetPrompt())
	if err := validateScheduledFields(name, prompt); err != nil {
		return nil, "", err
	}
	payload, err := proto.MarshalOptions{Deterministic: true}.Marshal(req)
	if err != nil {
		return nil, "", admissionInternal("encode scheduled create command", err)
	}
	payloadHash := sha256BytesHex(payload)
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, "", err
	}
	if key := strings.TrimSpace(req.GetIdempotencyKey()); key != "" {
		if replay, ok, replayErr := s.findReplay(ctx, db, actorPTID, key, payloadHash); ok || replayErr != nil {
			if replayErr != nil {
				return nil, "", replayErr
			}
			return replay, replay.GetConversationId(), nil
		}
	}
	now := s.now()
	validated, err := validateSchedule(
		req.GetScheduleKind(), req.GetCronExpr(), req.GetIntervalSec(),
		req.GetRunAt(), req.GetTimezone(), now,
	)
	if err != nil {
		return nil, "", err
	}
	var override *model.ScheduledRuntimeOverride
	if req.GetRuntimeOverride() != nil {
		override = req.GetRuntimeOverride()
	}

	row := persistence.ScheduledJob{}
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := s.assertOwnedAgent(ctx, tx, actorPTID, agentID); err != nil {
			return err
		}
		if key := strings.TrimSpace(req.GetIdempotencyKey()); key != "" {
			var duplicate int64
			if err := tx.Model(&persistence.ScheduledJob{}).
				Where("create_idempotency_key = ?", key).
				Count(&duplicate).Error; err != nil {
				return err
			}
			if duplicate > 0 {
				return scheduledJobInvalid("idempotency key is already in use")
			}
		}
		conversationID := strings.TrimSpace(req.GetTargetConversationId())
		mode := req.GetConversationMode()
		if mode == model.ScheduledJobConversationMode_SCHEDULED_JOB_CONVERSATION_MODE_ATTACH_EXISTING {
			if conversationID == "" {
				return scheduledJobInvalid("target_conversation_id is required")
			}
			var target persistence.Conversation
			if err := tx.Where("id = ? AND actor_ptid = ? AND agent_id = ?",
				conversationID, actorPTID, agentID).First(&target).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return errcode.New(errcode.AgentInvalidSourceState, http.StatusConflict,
						"SCHEDULED_JOB_CONVERSATION_NOT_OWNED", nil)
				}
				return admissionInternal("load scheduled target conversation", err)
			}
			if target.Status != string(domain.ConversationStatusActive) {
				return scheduledJobInvalid("target conversation is not active")
			}
		} else {
			if mode != model.ScheduledJobConversationMode_SCHEDULED_JOB_CONVERSATION_MODE_UNSPECIFIED &&
				mode != model.ScheduledJobConversationMode_SCHEDULED_JOB_CONVERSATION_MODE_DEDICATED {
				return scheduledJobInvalid("unknown conversation_mode")
			}
			if conversationID != "" {
				return scheduledJobInvalid("dedicated mode cannot specify target_conversation_id")
			}
			conversationID = generateID("conv")
			conversation := persistence.Conversation{
				ID:        conversationID,
				AgentID:   agentID,
				ActorPTID: actorPTID,
				Title:     name,
				Status:    string(domain.ConversationStatusActive),
				Version:   2,
				CreatedAt: now,
				UpdatedAt: now,
			}
			if override != nil {
				if provider := strings.TrimSpace(override.GetProvider()); provider != "" {
					conversation.ProviderID = provider
				}
				if modelName := strings.TrimSpace(override.GetModel()); modelName != "" {
					conversation.ModelName = stringPointerValue(modelName)
				}
			}
			if err := tx.Create(&conversation).Error; err != nil {
				return errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "create scheduled job conversation", err)
			}
		}
		row = persistence.ScheduledJob{
			ID:                generateID("schedjob"),
			AgentID:           agentID,
			ActorPTID:         actorPTID,
			Name:              name,
			Description:       strings.TrimSpace(req.GetDescription()),
			ScheduleKind:      validated.kind,
			CronExpr:          validated.cronExpr,
			IntervalSec:       validated.interval,
			RunAt:             validated.runAt,
			Timezone:          validated.timezone,
			Prompt:            prompt,
			TimeoutSec:        timeoutSecFromOverride(override),
			DeleteAfterRun:    req.GetDeleteAfterRun(),
			Enabled:           req.GetEnabled(),
			ConversationID:    conversationID,
			Origin:            origin,
			CreatePayloadHash: payloadHash,
			NextDueAt:         validated.nextDue,
			LastStatus:        "",
			Revision:          1,
			CreatedAt:         now,
			UpdatedAt:         now,
		}
		applyOverrideToRow(&row, override)
		if err := s.captureScheduledScope(tx, &row, req.GetClientCapabilitySessionId()); err != nil {
			return err
		}
		if !row.Enabled {
			row.NextDueAt = nil
		}
		if key := strings.TrimSpace(req.GetIdempotencyKey()); key != "" {
			row.CreateIdempotencyKey = stringPointerValue(key)
		}
		if err := tx.Create(&row).Error; err != nil {
			return errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "create scheduled job", err)
		}
		return nil
	})
	if err != nil {
		if key := strings.TrimSpace(req.GetIdempotencyKey()); key != "" {
			if replay, ok, replayErr := s.findReplay(ctx, db, actorPTID, key, payloadHash); replayErr != nil {
				return nil, "", replayErr
			} else if ok {
				return replay, replay.GetConversationId(), nil
			}
		}
		return nil, "", err
	}
	return scheduledJobModel(&row), row.ConversationID, nil
}

func (s *ScheduledJobService) findReplay(ctx context.Context, db *gorm.DB, actorPTID, key, payloadHash string) (*model.ScheduledJob, bool, error) {
	var row persistence.ScheduledJob
	if err := db.WithContext(ctx).Where(
		"actor_ptid = ? AND create_idempotency_key = ?", actorPTID, key,
	).First(&row).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, false, nil
		}
		return nil, false, admissionInternal("read scheduled create replay", err)
	}
	if row.CreatePayloadHash != payloadHash {
		return nil, false, scheduledJobInvalid("idempotency key has different scheduled task arguments")
	}
	return scheduledJobModel(&row), true, nil
}

func (s *ScheduledJobService) UpdateScheduledJob(
	ctx context.Context,
	actorPTID string,
	req *model.UpdateScheduledJobRequest,
) (*model.ScheduledJob, error) {
	actorPTID = strings.TrimSpace(actorPTID)
	jobID := strings.TrimSpace(req.GetJobId())
	if actorPTID == "" || jobID == "" {
		return nil, scheduledJobInvalid("actor and job_id are required")
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}

	var updated persistence.ScheduledJob
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var row persistence.ScheduledJob
		if err := tx.Where(
			"id = ? AND actor_ptid = ? AND deleted_at IS NULL", jobID, actorPTID,
		).First(&row).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return scheduledJobNotFound("scheduled job not found")
			}
			return errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "load scheduled job", err)
		}
		if req.GetExpectedRevision() != 0 && row.Revision != req.GetExpectedRevision() {
			return errcode.New(errcode.AgentVersionConflict, http.StatusConflict, "scheduled job revision conflict", nil)
		}
		originalRevision := row.Revision
		wasEnabled := row.Enabled

		if req.Name != nil {
			name := strings.TrimSpace(req.GetName())
			if name == "" {
				return scheduledJobInvalid("job name is required")
			}
			row.Name = name
		}
		if req.Description != nil {
			row.Description = strings.TrimSpace(req.GetDescription())
		}
		if req.Prompt != nil {
			prompt := strings.TrimSpace(req.GetPrompt())
			if prompt == "" {
				return scheduledJobInvalid("prompt is required")
			}
			if len(prompt) > scheduledPromptMaxBytes {
				return scheduledJobInvalid("prompt must be at most 64 KiB")
			}
			row.Prompt = prompt
		}
		if req.DeleteAfterRun != nil {
			row.DeleteAfterRun = req.GetDeleteAfterRun()
		}
		if req.Enabled != nil {
			row.Enabled = req.GetEnabled()
		}
		if req.RuntimeOverride != nil {
			applyOverrideToRow(&row, req.GetRuntimeOverride())
			row.TimeoutSec = timeoutSecFromOverride(req.GetRuntimeOverride())
		}

		scheduleChanged := req.ScheduleKind != nil || req.CronExpr != nil ||
			req.IntervalSec != nil || req.RunAt != nil || req.Timezone != nil
		if scheduleChanged || (row.Enabled && !wasEnabled) {
			kind := req.GetScheduleKind()
			if req.ScheduleKind == nil {
				kind = scheduledKindModelFromText(row.ScheduleKind)
			}
			cronExpr := row.CronExpr
			if req.CronExpr != nil {
				cronExpr = req.GetCronExpr()
			}
			interval := row.IntervalSec
			if req.IntervalSec != nil {
				interval = req.GetIntervalSec()
			}
			runAt := row.RunAt
			if req.RunAt != nil {
				runAt = req.GetRunAt()
			}
			timezone := row.Timezone
			if req.Timezone != nil {
				timezone = req.GetTimezone()
			}
			validated, err := validateSchedule(kind, cronExpr, interval, runAt, timezone, s.now())
			if err != nil {
				return err
			}
			row.ScheduleKind = validated.kind
			row.CronExpr = validated.cronExpr
			row.IntervalSec = validated.interval
			row.RunAt = validated.runAt
			row.Timezone = validated.timezone
			if row.Enabled {
				row.NextDueAt = validated.nextDue
			}
		}
		if !row.Enabled {
			row.NextDueAt = nil
		}
		if err := validateScheduledFields(row.Name, row.Prompt); err != nil {
			return err
		}
		row.Revision++
		row.UpdatedAt = s.now()
		result := tx.Model(&persistence.ScheduledJob{}).
			Where("id = ? AND actor_ptid = ? AND revision = ?", jobID, actorPTID, originalRevision).
			Select("*").Omit("created_at", "create_idempotency_key", "create_payload_hash").
			Updates(&row)
		if result.Error != nil {
			return admissionInternal("update scheduled job", result.Error)
		}
		if result.RowsAffected != 1 {
			return errcode.New(errcode.AgentVersionConflict, http.StatusConflict, "scheduled job revision conflict", nil)
		}
		updated = row
		return nil
	})
	if err != nil {
		return nil, err
	}
	return scheduledJobModel(&updated), nil
}

func (s *ScheduledJobService) DeleteScheduledJob(
	ctx context.Context,
	actorPTID, jobID string,
) (bool, error) {
	return s.deleteScheduledJob(ctx, actorPTID, jobID, 0)
}

func (s *ScheduledJobService) deleteScheduledJob(
	ctx context.Context, actorPTID, jobID string, expectedRevision uint64,
) (bool, error) {
	actorPTID = strings.TrimSpace(actorPTID)
	jobID = strings.TrimSpace(jobID)
	if actorPTID == "" || jobID == "" {
		return false, scheduledJobInvalid("actor and job_id are required")
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return false, err
	}
	resultErr := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var row persistence.ScheduledJob
		if err := tx.Where(
			"id = ? AND actor_ptid = ?", jobID, actorPTID,
		).First(&row).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return scheduledJobNotFound("scheduled job not found")
			}
			return errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "load scheduled job", err)
		}
		if expectedRevision != 0 && row.Revision != expectedRevision {
			return errcode.New(errcode.AgentVersionConflict, http.StatusConflict, "scheduled job revision conflict", nil)
		}
		deleted := tx.Model(&persistence.ScheduledJob{}).Where("id = ? AND revision = ?", jobID, row.Revision).
			Updates(map[string]interface{}{"deleted_at": s.now(), "enabled": false, "next_due_at": nil,
				"revision": gorm.Expr("revision + 1"), "updated_at": s.now()})
		if deleted.Error != nil {
			return errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "delete scheduled job", deleted.Error)
		}
		if deleted.RowsAffected != 1 {
			return errcode.New(errcode.AgentVersionConflict, http.StatusConflict, "scheduled job revision conflict", nil)
		}
		return nil
	})
	if resultErr != nil {
		return false, resultErr
	}
	return true, nil
}

func (s *ScheduledJobService) ToggleScheduledJob(
	ctx context.Context,
	actorPTID, jobID string,
	enabled bool,
) (*model.ScheduledJob, error) {
	return s.UpdateScheduledJob(ctx, actorPTID, &model.UpdateScheduledJobRequest{
		JobId: jobID, Enabled: &enabled,
	})
}

func (s *ScheduledJobService) ListScheduledJobs(
	ctx context.Context,
	actorPTID, agentID string,
	includePaused bool,
) ([]*model.ScheduledJob, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	query := db.WithContext(ctx).Where("actor_ptid = ? AND deleted_at IS NULL", strings.TrimSpace(actorPTID))
	if strings.TrimSpace(agentID) != "" {
		query = query.Where("agent_id = ?", strings.TrimSpace(agentID))
	}
	if !includePaused {
		query = query.Where("enabled = ?", true)
	}
	var rows []persistence.ScheduledJob
	if err := query.Order("next_due_at ASC NULLS LAST, created_at DESC").
		Find(&rows).Error; err != nil {
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "list scheduled jobs", err)
	}
	result := make([]*model.ScheduledJob, 0, len(rows))
	for i := range rows {
		result = append(result, scheduledJobModel(&rows[i]))
	}
	return result, nil
}

func (s *ScheduledJobService) ListScheduledJobRuns(
	ctx context.Context,
	actorPTID, jobID string,
	limit int,
) ([]*model.ScheduledJobRun, error) {
	jobID = strings.TrimSpace(jobID)
	if jobID == "" {
		return nil, scheduledJobInvalid("job_id is required")
	}
	if limit <= 0 {
		limit = scheduledRunsDefaultLimit
	}
	if limit > scheduledRunsMaxLimit {
		limit = scheduledRunsMaxLimit
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var job persistence.ScheduledJob
	if err := db.WithContext(ctx).Where(
		"id = ? AND actor_ptid = ?", jobID, strings.TrimSpace(actorPTID),
	).First(&job).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, scheduledJobNotFound("scheduled job not found")
		}
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "load scheduled job", err)
	}
	var rows []persistence.ScheduledJobRun
	if err := db.WithContext(ctx).Where("job_id = ?", jobID).
		Order("created_at DESC").Limit(limit).Find(&rows).Error; err != nil {
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "list scheduled job runs", err)
	}
	result := make([]*model.ScheduledJobRun, 0, len(rows))
	for i := range rows {
		result = append(result, scheduledJobRunModel(&rows[i]))
	}
	return result, nil
}

// TriggerScheduledJob admits one turn immediately without changing the
// recurring schedule.
func (s *ScheduledJobService) TriggerScheduledJob(
	ctx context.Context,
	actorPTID string,
	req *model.TriggerScheduledJobRequest,
) (*model.ScheduledJobRun, error) {
	actorPTID = strings.TrimSpace(actorPTID)
	jobID := strings.TrimSpace(req.GetJobId())
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var row persistence.ScheduledJob
	if err := db.WithContext(ctx).Where(
		"id = ? AND actor_ptid = ? AND deleted_at IS NULL", jobID, actorPTID,
	).First(&row).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, scheduledJobNotFound("scheduled job not found")
		}
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "load scheduled job", err)
	}
	now := s.now()
	occurrenceKey := strings.TrimSpace(req.GetIdempotencyKey())
	if occurrenceKey == "" {
		occurrenceKey = fmt.Sprintf("manual:%s:%d", row.ID, now.UnixNano())
	}
	occurrenceKey = "manual:" + sha256BytesHex([]byte(actorPTID+"\x00"+row.ID+"\x00"+occurrenceKey))
	run := s.startJobRun(ctx, db, &row, scheduledTriggerManual, occurrenceKey, &now)
	if run == nil {
		return nil, admissionInternal("persist scheduled trigger", errors.New("run persistence failed"))
	}
	return scheduledJobRunModel(run), nil
}

// ---------------------------------------------------------------------------
// Sweep worker
// ---------------------------------------------------------------------------

// StartScheduledJobWorker runs the due sweep until ctx is cancelled. It is
// registered in the agent worker group alongside the turn queue workers.
func (s *ScheduledJobService) StartScheduledJobWorker(workerCtx context.Context) bool {
	started := false
	s.workerOnce.Do(func() {
		started = true
		go s.runSweepLoop(workerCtx)
		go s.runRecoveryLoop(workerCtx)
	})
	return started
}

func (s *ScheduledJobService) runSweepLoop(ctx context.Context) {
	ticker := time.NewTicker(scheduledSweepInterval)
	defer ticker.Stop()
	s.sweepDueJobs(ctx)
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.sweepDueJobs(ctx)
		}
	}
}

func (s *ScheduledJobService) sweepDueJobs(ctx context.Context) {
	db, err := s.getDB(ctx)
	if err != nil {
		return
	}
	var jobs []persistence.ScheduledJob
	if err := db.WithContext(ctx).
		Where("enabled = ? AND deleted_at IS NULL AND next_due_at IS NOT NULL AND next_due_at <= ?", true, s.now()).
		Order("next_due_at ASC").Limit(scheduledSweepBatchSize).
		Find(&jobs).Error; err != nil {
		logger.Warnf(ctx, "scheduled job sweep query failed: %v", err)
		return
	}
	for i := range jobs {
		s.claimDueJob(ctx, db, &jobs[i])
	}
}

func (s *ScheduledJobService) claimDueJob(ctx context.Context, db *gorm.DB, job *persistence.ScheduledJob) {
	scheduledFor := job.NextDueAt
	if scheduledFor == nil {
		return
	}
	schedule, err := parseJobSchedule(
		job.ScheduleKind, job.CronExpr, job.IntervalSec, job.RunAt, job.Timezone,
	)
	if err != nil {
		s.markJobScheduleInvalid(ctx, db, job, err)
		return
	}
	now := s.now()
	var nextDue *time.Time
	if job.ScheduleKind != scheduledKindOnce {
		next, ok, nextErr := schedule.nextAfter(now)
		if job.ScheduleKind == scheduledKindInterval {
			step := time.Duration(job.IntervalSec) * time.Second
			next = scheduledFor.Add((now.Sub(*scheduledFor)/step + 1) * step)
			ok = true
		}
		if nextErr != nil {
			s.markJobScheduleInvalid(ctx, db, job, nextErr)
			return
		}
		if ok {
			nextDue = &next
		}
	}
	occurrenceKey := fmt.Sprintf("schedule:%s:%d", job.ID, scheduledFor.Unix())
	run, err := s.newScheduledRun(job, scheduledTriggerSchedule, occurrenceKey, scheduledFor)
	if err != nil {
		logger.Warnf(ctx, "prepare scheduled run failed: %v", err)
		return
	}
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		result := tx.Model(&persistence.ScheduledJob{}).
			Where("id = ? AND revision = ? AND enabled = ? AND deleted_at IS NULL AND next_due_at = ?",
				job.ID, job.Revision, true, scheduledFor).
			Updates(map[string]interface{}{
				"next_due_at": nextDue,
				"enabled":     job.ScheduleKind != scheduledKindOnce,
				"last_run_at": now,
				"last_status": scheduledRunStatusPending,
				"last_error":  "",
				"updated_at":  now,
				"revision":    gorm.Expr("revision + 1"),
			})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return gorm.ErrRecordNotFound
		}
		// Advancing next_due_at and retaining the occurrence are one commit.
		return tx.Create(run).Error
	})
	if err != nil {
		return
	}
	s.admitScheduledRun(ctx, db, job, run)
}

func (s *ScheduledJobService) markJobScheduleInvalid(ctx context.Context, db *gorm.DB, job *persistence.ScheduledJob, cause error) {
	_ = db.WithContext(ctx).Model(&persistence.ScheduledJob{}).
		Where("id = ? AND revision = ?", job.ID, job.Revision).
		Updates(map[string]interface{}{
			"enabled":     false,
			"next_due_at": nil,
			"last_status": "invalid",
			"last_error":  cause.Error(),
			"updated_at":  s.now(),
		})
}

// startJobRun persists a pending run, admits the scheduled turn, and settles
// the run asynchronously against the turn's terminal status.
func (s *ScheduledJobService) newScheduledRun(job *persistence.ScheduledJob, trigger, occurrenceKey string,
	scheduledFor *time.Time) (*persistence.ScheduledJobRun, error) {
	now := s.now()
	run := &persistence.ScheduledJobRun{
		ID:             generateID("schedrun"),
		JobID:          job.ID,
		AgentID:        job.AgentID,
		ConversationID: job.ConversationID,
		Status:         scheduledRunStatusPending,
		Trigger:        trigger,
		OccurrenceKey:  occurrenceKey,
		ScheduledFor:   scheduledFor,
		CreatedAt:      now,
	}
	request := &model.ExecuteTurnRequest{
		ConversationId:       job.ConversationID,
		AgentId:              job.AgentID,
		UserInput:            job.Prompt,
		Stream:               false,
		ClientIdempotencyKey: occurrenceKey,
		// Scheduled work always owns a new Turn; it cannot amend the user's
		// current work or jump an earlier pending input.
		AdmissionIntent: model.TurnAdmissionIntent_TURN_ADMISSION_INTENT_QUEUE_ONLY,
	}
	if job.OverrideModel != nil && strings.TrimSpace(*job.OverrideModel) != "" {
		request.Model = job.OverrideModel
	}
	if job.OverrideProvider != nil && strings.TrimSpace(*job.OverrideProvider) != "" {
		request.Provider = job.OverrideProvider
	}
	if job.OverrideEffort != nil && strings.TrimSpace(*job.OverrideEffort) != "" {
		request.Effort = job.OverrideEffort
	}
	if job.TimeoutSec > 0 {
		request.RequestedBudget = &model.RuntimeBudget{WallTimeMs: uint64(job.TimeoutSec) * 1000}
	}
	if job.CapabilitySessionID != "" {
		request.ClientCapabilitySessionId = &job.CapabilitySessionID
	}
	payload, err := proto.MarshalOptions{Deterministic: true}.Marshal(request)
	run.RequestPayload = payload
	return run, err
}

func (s *ScheduledJobService) startJobRun(ctx context.Context, db *gorm.DB, job *persistence.ScheduledJob,
	trigger, occurrenceKey string, scheduledFor *time.Time) *persistence.ScheduledJobRun {
	run, err := s.newScheduledRun(job, trigger, occurrenceKey, scheduledFor)
	if err != nil {
		return nil
	}
	if err := db.WithContext(ctx).Create(run).Error; err != nil {
		var existing persistence.ScheduledJobRun
		if loadErr := db.WithContext(ctx).Where("job_id = ? AND occurrence_key = ?", job.ID, occurrenceKey).
			First(&existing).Error; loadErr == nil {
			if existing.TurnID == "" && existing.Status == scheduledRunStatusPending {
				s.admitScheduledRun(ctx, db, job, &existing)
			}
			return &existing
		}
		logger.Warnf(ctx, "persist scheduled job run %s failed: %v", occurrenceKey, err)
		return nil
	}
	s.admitScheduledRun(ctx, db, job, run)
	return run
}

func (s *ScheduledJobService) admitScheduledRun(ctx context.Context, db *gorm.DB,
	job *persistence.ScheduledJob, run *persistence.ScheduledJobRun) {
	now := s.now()
	request := &model.ExecuteTurnRequest{}
	if err := proto.Unmarshal(run.RequestPayload, request); err != nil {
		logger.Warnf(ctx, "decode scheduled run %s failed: %v", run.ID, err)
		return
	}
	admission, admitErr := s.admission.EnqueueScheduled(ctx, job.ActorPTID, request, job.CapabilityAuthority, job.BindingAuthority)
	if admitErr != nil {
		finished := s.now()
		_ = db.WithContext(ctx).Model(&persistence.ScheduledJobRun{}).
			Where("id = ?", run.ID).
			Updates(map[string]interface{}{
				"status":        scheduledRunStatusFailed,
				"error_message": admitErr.Error(),
				"started_at":    now,
				"finished_at":   finished,
				"duration_ms":   finished.Sub(now).Milliseconds(),
			})
		_ = db.WithContext(ctx).Model(&persistence.ScheduledJob{}).
			Where("id = ?", job.ID).
			Updates(map[string]interface{}{
				"last_status": scheduledRunStatusFailed,
				"last_error":  admitErr.Error(),
				"updated_at":  finished,
			})
		run.Status = scheduledRunStatusFailed
		run.ErrorMessage = admitErr.Error()
		run.TurnID = ""
		run.FinishedAt = &finished
		s.notifyScheduledRun(ctx, db, run)
		return
	}

	turnID := admission.GetTurnId()
	runStatus := scheduledRunStatusPending
	pendingReason := "conversation_busy"
	if job.CapabilitySessionID != "" {
		_, err := s.admission.queueCapabilityAuthority.ResolveQueuedCapabilityAuthority(
			db.WithContext(ctx), job.ActorPTID, job.CapabilitySessionID, job.CapabilityAuthority)
		if errors.Is(err, errQueuedDeviceOffline) {
			pendingReason = "waiting_for_device"
		}
	}
	linked := db.WithContext(ctx).Model(&persistence.ScheduledJobRun{}).
		Where("id = ? AND status = ? AND turn_id = ''", run.ID, scheduledRunStatusPending).
		Updates(map[string]interface{}{
			"status":         runStatus,
			"turn_id":        turnID,
			"pending_reason": pendingReason,
		})
	if linked.Error != nil || linked.RowsAffected != 1 {
		return
	}
	_ = db.WithContext(ctx).Model(&persistence.ScheduledJob{}).
		Where("id = ? AND (last_run_at IS NULL OR last_run_at <= ?)", job.ID, run.CreatedAt).
		Updates(map[string]interface{}{
			"last_run_at": run.CreatedAt,
			"last_status": runStatus,
			"last_error":  "",
			"updated_at":  now,
		})
	run.Status = runStatus
	run.TurnID = turnID
	run.PendingReason = pendingReason
	s.notifyScheduledWake(ctx, db, job, run)
}

func (s *ScheduledJobService) completeRun(
	ctx context.Context,
	jobID, runID, status, reason string,
) {
	db, err := s.getDB(ctx)
	if err != nil {
		return
	}
	var run persistence.ScheduledJobRun
	if err := db.WithContext(ctx).Where("id = ?", runID).First(&run).Error; err != nil {
		return
	}
	_, _, endedAt, settled := s.turnTerminalStatus(ctx, run.TurnID)
	if !settled {
		return
	}
	finished := endedAt
	now := s.now()
	duration := int64(0)
	if run.StartedAt != nil {
		duration = finished.Sub(*run.StartedAt).Milliseconds()
		if duration < 0 {
			duration = 0
		}
	}
	if err := db.WithContext(ctx).Model(&persistence.ScheduledJobRun{}).
		Where("id = ? AND status IN ?", runID, []string{scheduledRunStatusPending, scheduledRunStatusRunning}).
		Updates(map[string]interface{}{
			"status":         status,
			"error_message":  reason,
			"finished_at":    finished,
			"duration_ms":    duration,
			"pending_reason": "",
		}).Error; err != nil {
		logger.Warnf(ctx, "settle scheduled job run %s failed: %v", runID, err)
	}
	_ = db.WithContext(ctx).Model(&persistence.ScheduledJob{}).
		Where("id = ? AND (last_run_at IS NULL OR last_run_at <= ?)", jobID, run.CreatedAt).
		Updates(map[string]interface{}{
			"last_status": status,
			"last_error":  reason,
			"updated_at":  now,
		})
	// Retire only after the original Turn settles. Keep occurrence and
	// conversation history so restart reconciliation cannot lose its identity.
	_ = db.WithContext(ctx).Model(&persistence.ScheduledJob{}).
		Where("id = ? AND schedule_kind = ? AND delete_after_run = ? AND next_due_at IS NULL AND last_run_at = ?",
			jobID, scheduledKindOnce, true, run.CreatedAt).
		Updates(map[string]interface{}{"deleted_at": now, "enabled": false})
	if db.WithContext(ctx).First(&run, "id = ?", runID).Error == nil {
		s.notifyScheduledRun(ctx, db, &run)
	}
}

func (s *ScheduledJobService) turnTerminalStatus(ctx context.Context, turnID string) (string, string, time.Time, bool) {
	db, err := s.getDB(ctx)
	if err != nil {
		return "", "", time.Time{}, false
	}
	var turn persistence.AgentTurn
	if err := db.WithContext(ctx).Where("id = ?", turnID).First(&turn).Error; err != nil {
		return "", "", time.Time{}, false
	}
	switch turn.Status {
	case string(domain.TurnStatusCompleted):
		return scheduledRunStatusSuccess, "", derefTimeOrNow(turn.EndedAt), true
	case string(domain.TurnStatusFailed):
		return scheduledRunStatusFailed, turn.TerminalReason, derefTimeOrNow(turn.EndedAt), true
	case string(domain.TurnStatusInterrupted), string(domain.TurnStatusCancelled):
		return scheduledRunStatusFailed, "turn " + strings.ToLower(turn.Status), derefTimeOrNow(turn.EndedAt), true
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

// runRecoveryLoop settles runs left RUNNING by a previous Station process.
func (s *ScheduledJobService) runRecoveryLoop(ctx context.Context) {
	ticker := time.NewTicker(10 * time.Second)
	defer ticker.Stop()
	for {
		s.recoverScheduledRuns(ctx)
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (s *ScheduledJobService) recoverScheduledRuns(ctx context.Context) {
	db, err := s.getDB(ctx)
	if err != nil {
		return
	}
	lastID := ""
	for ctx.Err() == nil {
		var runs []persistence.ScheduledJobRun
		query := db.WithContext(ctx).Where("id > ?", lastID)
		if s.notifyRun != nil {
			query = query.Where("status IN ? OR notification_settled_at IS NULL", []string{scheduledRunStatusPending, scheduledRunStatusRunning})
		} else {
			query = query.Where("status IN ?", []string{scheduledRunStatusPending, scheduledRunStatusRunning})
		}
		if err := query.
			Order("id ASC").Limit(128).Find(&runs).Error; err != nil || len(runs) == 0 {
			return
		}
		for i := range runs {
			s.recoverScheduledRun(ctx, db, &runs[i])
		}
		lastID = runs[len(runs)-1].ID
	}
}

func (s *ScheduledJobService) recoverScheduledRun(ctx context.Context, db *gorm.DB, run *persistence.ScheduledJobRun) {
	if run.Status == scheduledRunStatusSuccess || run.Status == scheduledRunStatusFailed {
		s.notifyScheduledRun(ctx, db, run)
		return
	}
	if run.TurnID == "" {
		var job persistence.ScheduledJob
		if db.WithContext(ctx).Where("id = ?", run.JobID).First(&job).Error == nil {
			s.admitScheduledRun(ctx, db, &job, run)
		}
		return
	}
	status, reason, _, settled := s.turnTerminalStatus(ctx, run.TurnID)
	if settled {
		s.completeRun(ctx, run.JobID, run.ID, status, reason)
		return
	}
	var job persistence.ScheduledJob
	if db.WithContext(ctx).First(&job, "id = ?", run.JobID).Error == nil {
		s.notifyScheduledWake(ctx, db, &job, run)
	}
	if run.Status == scheduledRunStatusPending {
		var turn persistence.AgentTurn
		if db.WithContext(ctx).Where("id = ?", run.TurnID).First(&turn).Error == nil &&
			(turn.Status == string(domain.TurnStatusRunning) ||
				turn.Status == string(domain.TurnStatusWaitingLocalTool)) {
			_ = db.WithContext(ctx).Model(&persistence.ScheduledJobRun{}).
				Where("id = ? AND status = ?", run.ID, scheduledRunStatusPending).
				Updates(map[string]interface{}{"status": scheduledRunStatusRunning, "started_at": turn.StartedAt, "pending_reason": ""})
			_ = db.WithContext(ctx).Model(&persistence.ScheduledJob{}).
				Where("id = ? AND (last_run_at IS NULL OR last_run_at <= ?)", run.JobID, run.CreatedAt).
				Update("last_status", scheduledRunStatusRunning)
		} else if turn.Status == string(domain.TurnStatusQueued) && s.admission.queueCapabilityAuthority != nil {
			var entry persistence.TurnQueueEntry
			if db.WithContext(ctx).First(&entry, "admitted_turn_id = ?", turn.ID).Error == nil && entry.WaitForDevice {
				reason := "conversation_busy"
				_, err := s.admission.queueCapabilityAuthority.ResolveQueuedCapabilityAuthority(
					db.WithContext(ctx), entry.Ptid, entry.ClientCapabilitySessionID, entry.CapabilityAuthority)
				if errors.Is(err, errQueuedDeviceOffline) {
					reason = "waiting_for_device"
				}
				_ = db.WithContext(ctx).Model(&persistence.ScheduledJobRun{}).
					Where("id = ? AND status = ?", run.ID, scheduledRunStatusPending).Update("pending_reason", reason)
			}
		}
	}
}

func (s *ScheduledJobService) notifyScheduledWake(ctx context.Context, db *gorm.DB,
	job *persistence.ScheduledJob, run *persistence.ScheduledJobRun) {
	if s.notifyWake == nil || run.WakeNotifiedAt != nil || run.Trigger != scheduledTriggerSchedule ||
		run.TurnID == "" || (run.Status != scheduledRunStatusPending && run.Status != scheduledRunStatusRunning) {
		return
	}
	if err := s.notifyWake(ctx, job, run); err != nil {
		logger.Warnf(ctx, "scheduled wake notification %s pending: %v", run.ID, err)
		return
	}
	_ = db.WithContext(ctx).Model(&persistence.ScheduledJobRun{}).
		Where("id = ? AND wake_notified_at IS NULL", run.ID).Update("wake_notified_at", s.now())
}

func (s *ScheduledJobService) notifyScheduledRun(ctx context.Context, db *gorm.DB, run *persistence.ScheduledJobRun) {
	if s.notifyRun == nil || run.NotificationSettledAt != nil ||
		(run.Status != scheduledRunStatusSuccess && run.Status != scheduledRunStatusFailed) {
		return
	}
	var job persistence.ScheduledJob
	if err := db.WithContext(ctx).First(&job, "id = ?", run.JobID).Error; err != nil {
		return
	}
	// This call is outside the source transaction and uses the Notification
	// owner's stable run key. Recovery retries delivery without executing again.
	if err := s.notifyRun(ctx, &job, run); err != nil {
		logger.Warnf(ctx, "scheduled result notification %s pending: %v", run.ID, err)
		return
	}
	_ = db.WithContext(ctx).Model(&persistence.ScheduledJobRun{}).
		Where("id = ? AND notification_settled_at IS NULL", run.ID).Update("notification_settled_at", s.now())
}

// ---------------------------------------------------------------------------
// Model mapping
// ---------------------------------------------------------------------------

func timeoutSecFromOverride(override *model.ScheduledRuntimeOverride) uint32 {
	if override == nil {
		return 0
	}
	return override.GetTimeoutSec()
}

func applyOverrideToRow(row *persistence.ScheduledJob, override *model.ScheduledRuntimeOverride) {
	row.OverrideModel = nil
	row.OverrideProvider = nil
	row.OverrideEffort = nil
	row.TimeoutSec = 0
	if override == nil {
		return
	}
	if value := strings.TrimSpace(override.GetModel()); value != "" {
		row.OverrideModel = stringPointerValue(value)
	}
	if value := strings.TrimSpace(override.GetProvider()); value != "" {
		row.OverrideProvider = stringPointerValue(value)
	}
	if value := strings.TrimSpace(override.GetEffort()); value != "" {
		row.OverrideEffort = stringPointerValue(value)
	}
	row.TimeoutSec = override.GetTimeoutSec()
}

func scheduledJobModel(row *persistence.ScheduledJob) *model.ScheduledJob {
	job := &model.ScheduledJob{
		JobId:          row.ID,
		AgentId:        row.AgentID,
		Name:           row.Name,
		Description:    row.Description,
		ScheduleKind:   scheduledKindModelFromText(row.ScheduleKind),
		CronExpr:       row.CronExpr,
		IntervalSec:    row.IntervalSec,
		Timezone:       row.Timezone,
		RunAt:          row.RunAt,
		Prompt:         row.Prompt,
		DeleteAfterRun: row.DeleteAfterRun,
		Enabled:        row.Enabled,
		ConversationId: row.ConversationID,
		LastStatus:     row.LastStatus,
		LastError:      row.LastError,
		Origin:         scheduledJobOriginModel(row.Origin),
		Revision:       row.Revision,
		CreatedAt:      timestamppb.New(row.CreatedAt),
		UpdatedAt:      timestamppb.New(row.UpdatedAt),
	}
	if len(row.ExecutionLocation) != 0 {
		job.ExecutionLocation = &model.NativeExecutionLocation{}
		if err := proto.Unmarshal(row.ExecutionLocation, job.ExecutionLocation); err != nil {
			job.ExecutionLocation = nil
		}
	}
	if row.NextDueAt != nil {
		job.NextDueAt = timestamppb.New(*row.NextDueAt)
	}
	if row.LastRunAt != nil {
		job.LastRunAt = timestamppb.New(*row.LastRunAt)
	}
	if row.OverrideModel != nil || row.OverrideProvider != nil ||
		row.OverrideEffort != nil || row.TimeoutSec > 0 {
		timeoutSec := row.TimeoutSec
		job.RuntimeOverride = &model.ScheduledRuntimeOverride{
			Model:      row.OverrideModel,
			Provider:   row.OverrideProvider,
			Effort:     row.OverrideEffort,
			TimeoutSec: &timeoutSec,
		}
	}
	return job
}

func scheduledJobOriginModel(origin string) *model.ScheduledJobOrigin {
	value := model.ScheduledJobOrigin_SCHEDULED_JOB_ORIGIN_MANUAL
	if origin == "agent" {
		value = model.ScheduledJobOrigin_SCHEDULED_JOB_ORIGIN_AGENT
	}
	return &value
}

func scheduledKindModelFromText(value string) model.ScheduledJobScheduleKind {
	switch value {
	case scheduledKindCron:
		return model.ScheduledJobScheduleKind_SCHEDULED_JOB_SCHEDULE_KIND_CRON
	case scheduledKindInterval:
		return model.ScheduledJobScheduleKind_SCHEDULED_JOB_SCHEDULE_KIND_INTERVAL
	case scheduledKindOnce:
		return model.ScheduledJobScheduleKind_SCHEDULED_JOB_SCHEDULE_KIND_ONCE
	default:
		return model.ScheduledJobScheduleKind_SCHEDULED_JOB_SCHEDULE_KIND_UNSPECIFIED
	}
}

func scheduledRunStatusModel(value string) model.ScheduledJobRunStatus {
	switch value {
	case scheduledRunStatusPending:
		return model.ScheduledJobRunStatus_SCHEDULED_JOB_RUN_STATUS_PENDING
	case scheduledRunStatusRunning:
		return model.ScheduledJobRunStatus_SCHEDULED_JOB_RUN_STATUS_RUNNING
	case scheduledRunStatusSuccess:
		return model.ScheduledJobRunStatus_SCHEDULED_JOB_RUN_STATUS_SUCCESS
	case scheduledRunStatusFailed:
		return model.ScheduledJobRunStatus_SCHEDULED_JOB_RUN_STATUS_FAILED
	default:
		return model.ScheduledJobRunStatus_SCHEDULED_JOB_RUN_STATUS_UNSPECIFIED
	}
}

func scheduledJobRunModel(row *persistence.ScheduledJobRun) *model.ScheduledJobRun {
	run := &model.ScheduledJobRun{
		RunId:          row.ID,
		JobId:          row.JobID,
		AgentId:        row.AgentID,
		ConversationId: row.ConversationID,
		TurnId:         row.TurnID,
		Status:         scheduledRunStatusModel(row.Status),
		Trigger:        row.Trigger,
		ErrorMessage:   row.ErrorMessage,
		DurationMs:     row.DurationMs,
		CreatedAt:      timestamppb.New(row.CreatedAt),
	}
	switch row.PendingReason {
	case "conversation_busy":
		run.PendingReason = model.ScheduledJobPendingReason_SCHEDULED_JOB_PENDING_REASON_CONVERSATION_BUSY
	case "waiting_for_device":
		run.PendingReason = model.ScheduledJobPendingReason_SCHEDULED_JOB_PENDING_REASON_DEVICE_OFFLINE
	}
	if row.ScheduledFor != nil {
		run.ScheduledFor = timestamppb.New(*row.ScheduledFor)
	}
	if row.StartedAt != nil {
		run.StartedAt = timestamppb.New(*row.StartedAt)
	}
	if row.FinishedAt != nil {
		run.FinishedAt = timestamppb.New(*row.FinishedAt)
	}
	return run
}
