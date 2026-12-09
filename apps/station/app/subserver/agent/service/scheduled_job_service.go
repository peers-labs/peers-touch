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
	"gorm.io/gorm/clause"
)

const (
	scheduledRunStatusPending = "pending"
	scheduledRunStatusRunning = "running"
	scheduledRunStatusSuccess = "success"
	scheduledRunStatusFailed  = "failed"
	scheduledTriggerSchedule  = "schedule"
	scheduledTriggerManual    = "manual"
	scheduledSweepInterval    = 2 * time.Second
	scheduledSweepBatchSize   = 32
	scheduledRunsMaxLimit     = 100
	scheduledPromptMaxBytes   = 64 * 1024
)

// ScheduledJobService owns scheduling and delegates execution to the original
// Turn FIFO. Tool writes commit with their original Station approval receipt.
type ScheduledJobService struct {
	admission                                                    *TurnAdmissionService
	db                                                           *gorm.DB
	notifyRun                                                    func(context.Context, *persistence.ScheduledJob, *persistence.ScheduledJobRun) error
	notifyWake                                                   func(context.Context, *persistence.ScheduledJob, *persistence.ScheduledJobRun) error
	nowMu                                                        sync.RWMutex
	nowFn                                                        func() time.Time
	workerOnce                                                   sync.Once
	scanMu                                                       sync.Mutex
	dueCursor, pendingCursor, finishedCursor, notificationCursor scheduledScanCursor
}

func NewScheduledJobService(admission *TurnAdmissionService) *ScheduledJobService {
	return &ScheduledJobService{admission: admission}
}

func NewScheduledJobServiceWithDB(admission *TurnAdmissionService, db *gorm.DB) *ScheduledJobService {
	return &ScheduledJobService{admission: admission, db: db}
}

func (s *ScheduledJobService) SetRunNotifier(notify func(context.Context, *persistence.ScheduledJob, *persistence.ScheduledJobRun) error) {
	s.notifyRun = notify
}

func (s *ScheduledJobService) SetWakeNotifier(notify func(context.Context, *persistence.ScheduledJob, *persistence.ScheduledJobRun) error) {
	s.notifyWake = notify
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

type validatedSchedule struct {
	kind, cronExpr, timezone, runAt string
	interval                        int64
	nextDue                         *time.Time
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

func validateSchedule(kind model.ScheduledJobScheduleKind, cronExpr string, intervalSec int64,
	runAt, timezone string, reference time.Time) (validatedSchedule, error) {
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
	return validatedSchedule{kind: kindText, cronExpr: strings.TrimSpace(cronExpr),
		timezone: zone, runAt: strings.TrimSpace(runAt), interval: intervalSec, nextDue: &next}, nil
}

func scheduledJobInvalid(message string) error {
	return errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, message, nil)
}

func scheduledJobNotFound(message string) error {
	return errcode.New(errcode.AgentNotFound, http.StatusNotFound, message, nil)
}

func (s *ScheduledJobService) assertOwnedAgent(ctx context.Context, tx *gorm.DB, actorPTID, agentID string) error {
	var agent persistence.Agent
	if err := tx.WithContext(ctx).Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ? AND owner_actor_ptid = ?", agentID, actorPTID).First(&agent).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return scheduledJobInvalid("agent is not available for this actor")
		}
		return admissionInternal("failed to load agent", err)
	}
	return nil
}

func (s *ScheduledJobService) CreateScheduledJob(ctx context.Context, actorPTID string,
	req *model.CreateScheduledJobRequest) (*model.ScheduledJob, string, error) {
	return s.createScheduledJob(ctx, actorPTID, req, nil, "manual")
}

func (s *ScheduledJobService) createScheduledJob(ctx context.Context, actorPTID string,
	req *model.CreateScheduledJobRequest, mutation *scheduledJobToolMutation, origin string) (*model.ScheduledJob, string, error) {
	actorPTID = strings.TrimSpace(actorPTID)
	if actorPTID == "" || req == nil {
		return nil, "", scheduledJobInvalid("actor and request are required")
	}
	agentID := strings.TrimSpace(req.GetAgentId())
	if agentID == "" {
		return nil, "", scheduledJobInvalid("agent_id is required")
	}
	name, prompt := strings.TrimSpace(req.GetName()), strings.TrimSpace(req.GetPrompt())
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
	if mutation != nil {
		if replayed, err := mutation.preflight(ctx, db); err != nil || replayed {
			return nil, "", err
		}
	}
	// Replay precedes time validation: a committed once task remains replayable
	// after its due time. A changed command with the same key is rejected.
	if key := strings.TrimSpace(req.GetIdempotencyKey()); mutation == nil && key != "" {
		if replay, ok, err := s.findReplay(ctx, db, actorPTID, key, payloadHash); ok || err != nil {
			if err != nil {
				return nil, "", err
			}
			return replay, replay.GetConversationId(), nil
		}
	}
	now := s.now()
	validated, err := validateSchedule(req.GetScheduleKind(), req.GetCronExpr(), req.GetIntervalSec(),
		req.GetRunAt(), req.GetTimezone(), now)
	if err != nil {
		return nil, "", err
	}
	override := req.GetRuntimeOverride()
	row := persistence.ScheduledJob{}
	_, err = s.writeScheduledJob(ctx, mutation, false, func(tx *gorm.DB) (*persistence.ScheduledJob, error) {
		if err := s.assertOwnedAgent(ctx, tx, actorPTID, agentID); err != nil {
			return nil, err
		}
		if key := strings.TrimSpace(req.GetIdempotencyKey()); key != "" {
			var duplicate int64
			if err := tx.Model(&persistence.ScheduledJob{}).Where("create_idempotency_key = ?", key).
				Count(&duplicate).Error; err != nil {
				return nil, err
			}
			if duplicate > 0 {
				return nil, scheduledJobInvalid("idempotency key is already in use")
			}
		}
		conversationID := strings.TrimSpace(req.GetTargetConversationId())
		mode := req.GetConversationMode()
		if mode == model.ScheduledJobConversationMode_SCHEDULED_JOB_CONVERSATION_MODE_ATTACH_EXISTING {
			if conversationID == "" {
				return nil, scheduledJobInvalid("target_conversation_id is required")
			}
			var target persistence.Conversation
			if err := tx.Where("id = ? AND actor_ptid = ? AND agent_id = ?",
				conversationID, actorPTID, agentID).First(&target).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return nil, errcode.New(errcode.AgentInvalidSourceState, http.StatusConflict,
						"SCHEDULED_JOB_CONVERSATION_NOT_OWNED", nil)
				}
				return nil, admissionInternal("load scheduled target conversation", err)
			}
			if target.Status != string(domain.ConversationStatusActive) {
				return nil, scheduledJobInvalid("target conversation is not active")
			}
		} else {
			if mode != model.ScheduledJobConversationMode_SCHEDULED_JOB_CONVERSATION_MODE_UNSPECIFIED &&
				mode != model.ScheduledJobConversationMode_SCHEDULED_JOB_CONVERSATION_MODE_DEDICATED {
				return nil, scheduledJobInvalid("unknown conversation_mode")
			}
			if conversationID != "" {
				return nil, scheduledJobInvalid("dedicated mode cannot specify target_conversation_id")
			}
			conversationID = generateID("conv")
			conversation := persistence.Conversation{
				ID: conversationID, AgentID: agentID, ActorPTID: actorPTID, Title: name,
				Status: string(domain.ConversationStatusActive), Version: 2, CreatedAt: now, UpdatedAt: now,
			}
			if override != nil {
				conversation.ProviderID = strings.TrimSpace(override.GetProvider())
				if modelName := strings.TrimSpace(override.GetModel()); modelName != "" {
					conversation.ModelName = stringPointerValue(modelName)
				}
			}
			if err := tx.Create(&conversation).Error; err != nil {
				return nil, admissionInternal("create scheduled job conversation", err)
			}
		}
		row = persistence.ScheduledJob{
			ID: generateID("schedjob"), AgentID: agentID, ActorPTID: actorPTID,
			Name: name, Description: strings.TrimSpace(req.GetDescription()), Prompt: prompt,
			ScheduleKind: validated.kind, CronExpr: validated.cronExpr, IntervalSec: validated.interval,
			RunAt: validated.runAt, Timezone: validated.timezone, DeleteAfterRun: req.GetDeleteAfterRun(),
			Enabled: req.GetEnabled(), ConversationID: conversationID, Origin: origin,
			CreatePayloadHash: payloadHash, NextDueAt: validated.nextDue,
			Revision: 1, CreatedAt: now, UpdatedAt: now,
		}
		applyOverrideToRow(&row, override)
		if err := s.captureScheduledScope(tx, &row, req.GetClientCapabilitySessionId()); err != nil {
			return nil, err
		}
		if !row.Enabled {
			row.NextDueAt = nil
		}
		if key := strings.TrimSpace(req.GetIdempotencyKey()); key != "" {
			row.CreateIdempotencyKey = stringPointerValue(key)
		}
		if err := tx.Create(&row).Error; err != nil {
			return nil, admissionInternal("create scheduled job", err)
		}
		return &row, nil
	})
	if err != nil {
		if key := strings.TrimSpace(req.GetIdempotencyKey()); mutation == nil && key != "" {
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

func (s *ScheduledJobService) findReplay(ctx context.Context, db *gorm.DB, actorPTID, key, hash string) (*model.ScheduledJob, bool, error) {
	var row persistence.ScheduledJob
	if err := db.WithContext(ctx).Where("actor_ptid = ? AND create_idempotency_key = ?", actorPTID, key).
		First(&row).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, false, nil
		}
		return nil, false, admissionInternal("read scheduled create replay", err)
	}
	if row.CreatePayloadHash != hash {
		return nil, false, scheduledJobInvalid("idempotency key has different scheduled task arguments")
	}
	return scheduledJobModel(&row), true, nil
}

func (s *ScheduledJobService) UpdateScheduledJob(ctx context.Context, actor string, req *model.UpdateScheduledJobRequest) (*model.ScheduledJob, error) {
	return s.updateScheduledJob(ctx, actor, req, nil)
}

func (s *ScheduledJobService) updateScheduledJob(ctx context.Context, actor string,
	req *model.UpdateScheduledJobRequest, mutation *scheduledJobToolMutation) (*model.ScheduledJob, error) {
	actor = strings.TrimSpace(actor)
	jobID := strings.TrimSpace(req.GetJobId())
	if actor == "" || jobID == "" || req == nil {
		return nil, scheduledJobInvalid("actor and job_id are required")
	}
	var updated persistence.ScheduledJob
	_, err := s.writeScheduledJob(ctx, mutation, false, func(tx *gorm.DB) (*persistence.ScheduledJob, error) {
		row, err := s.loadOwnedScheduledJob(tx, actor, jobID)
		if err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil, scheduledJobNotFound("scheduled job not found")
			}
			return nil, err
		}
		if row.DeletedAt != nil {
			return nil, scheduledJobNotFound("scheduled job not found")
		}
		revision, wasEnabled := row.Revision, row.Enabled
		if err := mutation.observed(row); err != nil {
			return nil, err
		}
		if req.GetExpectedRevision() != 0 && revision != req.GetExpectedRevision() {
			return nil, errcode.New(errcode.AgentVersionConflict, http.StatusConflict, "scheduled job revision conflict", nil)
		}
		if req.Name != nil {
			row.Name = strings.TrimSpace(req.GetName())
		}
		if req.Description != nil {
			row.Description = strings.TrimSpace(req.GetDescription())
		}
		if req.Prompt != nil {
			row.Prompt = strings.TrimSpace(req.GetPrompt())
		}
		if req.DeleteAfterRun != nil {
			row.DeleteAfterRun = req.GetDeleteAfterRun()
		}
		if req.Enabled != nil {
			row.Enabled = req.GetEnabled()
		}
		if req.RuntimeOverride != nil {
			applyOverrideToRow(row, req.GetRuntimeOverride())
		}
		scheduleChanged := req.ScheduleKind != nil || req.CronExpr != nil ||
			req.IntervalSec != nil || req.RunAt != nil || req.Timezone != nil
		if scheduleChanged || (!wasEnabled && row.Enabled) {
			kind, cronExpr, interval, runAt, timezone := scheduledKindModelFromText(row.ScheduleKind),
				row.CronExpr, row.IntervalSec, row.RunAt, row.Timezone
			if req.ScheduleKind != nil {
				kind = req.GetScheduleKind()
			}
			if req.CronExpr != nil {
				cronExpr = req.GetCronExpr()
			}
			if req.IntervalSec != nil {
				interval = req.GetIntervalSec()
			}
			if req.RunAt != nil {
				runAt = req.GetRunAt()
			}
			if req.Timezone != nil {
				timezone = req.GetTimezone()
			}
			validated, err := validateSchedule(kind, cronExpr, interval, runAt, timezone, s.now())
			if err != nil {
				return nil, err
			}
			row.ScheduleKind, row.CronExpr, row.IntervalSec = validated.kind, validated.cronExpr, validated.interval
			row.RunAt, row.Timezone = validated.runAt, validated.timezone
			if row.Enabled {
				row.NextDueAt = validated.nextDue
			}
		}
		if !row.Enabled {
			row.NextDueAt = nil
		}
		if err := validateScheduledFields(row.Name, row.Prompt); err != nil {
			return nil, err
		}
		row.Revision++
		row.UpdatedAt = s.now()
		if err := saveScheduledJobRevision(tx, row, revision); err != nil {
			return nil, err
		}
		updated = *row
		return row, nil
	})
	if err != nil {
		return nil, err
	}
	return scheduledJobModel(&updated), nil
}

func (s *ScheduledJobService) DeleteScheduledJob(ctx context.Context, actor, id string) (bool, error) {
	return s.deleteScheduledJob(ctx, actor, id, nil)
}

func (s *ScheduledJobService) deleteScheduledJob(ctx context.Context, actor, id string, mutation *scheduledJobToolMutation) (bool, error) {
	actor, id = strings.TrimSpace(actor), strings.TrimSpace(id)
	if actor == "" || id == "" {
		return false, scheduledJobInvalid("actor and job_id are required")
	}
	_, err := s.writeScheduledJob(ctx, mutation, true, func(tx *gorm.DB) (*persistence.ScheduledJob, error) {
		row, err := s.loadOwnedScheduledJob(tx, actor, id)
		if err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil, scheduledJobNotFound("scheduled job not found")
			}
			return nil, err
		}
		if row.DeletedAt != nil {
			return nil, scheduledJobNotFound("scheduled job not found")
		}
		if err := mutation.observed(row); err != nil {
			return nil, err
		}
		revision, now := row.Revision, s.now()
		row.DeletedAt, row.NextDueAt, row.Enabled, row.UpdatedAt = &now, nil, false, now
		row.Revision++
		// Cancel future admissions; already admitted Turns retain their owner.
		if err := saveScheduledJobRevision(tx, row, revision); err != nil {
			return nil, err
		}
		return row, nil
	})
	return err == nil, err
}

func (s *ScheduledJobService) ToggleScheduledJob(ctx context.Context, actor, id string, enabled bool) (*model.ScheduledJob, error) {
	return s.UpdateScheduledJob(ctx, actor, &model.UpdateScheduledJobRequest{JobId: id, Enabled: &enabled})
}

func (s *ScheduledJobService) TriggerScheduledJob(ctx context.Context, actor string, req *model.TriggerScheduledJobRequest) (*model.ScheduledJobRun, error) {
	return s.triggerScheduledJob(ctx, actor, req, nil)
}

func (s *ScheduledJobService) triggerScheduledJob(ctx context.Context, actor string, req *model.TriggerScheduledJobRequest, mutation *scheduledJobToolMutation) (*model.ScheduledJobRun, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	if mutation != nil {
		if replayed, err := mutation.preflight(ctx, db); replayed || err != nil {
			return nil, err
		}
	}
	row, err := s.readOwnedScheduledJob(ctx, db, actor, req.GetJobId())
	if err != nil {
		return nil, err
	}
	now := s.now()
	key := strings.TrimSpace(req.GetIdempotencyKey())
	if key == "" {
		key = fmt.Sprintf("manual:%s:%d", row.ID, now.UnixNano())
	}
	key = "manual:" + sha256BytesHex([]byte(actor+"\x00"+row.ID+"\x00"+key))
	run, err := s.prepareManualRunWithMutation(ctx, db, row, key, now, mutation)
	if err != nil {
		return nil, err
	}
	if mutation != nil && run == nil {
		return nil, nil
	}
	if err := s.admitScheduledRun(ctx, db, run); err != nil {
		return nil, err
	}
	return scheduledJobRunModel(run), nil
}

func timeoutSecFromOverride(override *model.ScheduledRuntimeOverride) uint32 {
	return override.GetTimeoutSec()
}

func applyOverrideToRow(row *persistence.ScheduledJob, override *model.ScheduledRuntimeOverride) {
	row.OverrideModel, row.OverrideProvider, row.OverrideEffort, row.TimeoutSec = nil, nil, nil, 0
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
		JobId: row.ID, AgentId: row.AgentID, Name: row.Name, Description: row.Description,
		ScheduleKind: scheduledKindModelFromText(row.ScheduleKind), CronExpr: row.CronExpr,
		IntervalSec: row.IntervalSec, Timezone: row.Timezone, RunAt: row.RunAt, Prompt: row.Prompt,
		DeleteAfterRun: row.DeleteAfterRun, Enabled: row.Enabled, ConversationId: row.ConversationID,
		LastStatus: row.LastStatus, LastError: row.LastError, Revision: row.Revision,
		CreatedAt: timestamppb.New(row.CreatedAt), UpdatedAt: timestamppb.New(row.UpdatedAt), Origin: scheduledJobOriginModel(row.Origin),
	}
	if row.NextDueAt != nil {
		job.NextDueAt = timestamppb.New(*row.NextDueAt)
	}
	if row.LastRunAt != nil {
		job.LastRunAt = timestamppb.New(*row.LastRunAt)
	}
	if row.OverrideModel != nil || row.OverrideProvider != nil || row.OverrideEffort != nil || row.TimeoutSec > 0 {
		job.RuntimeOverride = &model.ScheduledRuntimeOverride{Model: row.OverrideModel, Provider: row.OverrideProvider,
			Effort: row.OverrideEffort, TimeoutSec: &row.TimeoutSec}
	}
	if len(row.ExecutionLocation) > 0 {
		job.ExecutionLocation = &model.NativeExecutionLocation{}
		if proto.Unmarshal(row.ExecutionLocation, job.ExecutionLocation) != nil {
			job.ExecutionLocation = nil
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
	run := &model.ScheduledJobRun{RunId: row.ID, JobId: row.JobID, AgentId: row.AgentID,
		ConversationId: row.ConversationID, TurnId: row.TurnID, Status: scheduledRunStatusModel(row.Status),
		Trigger: row.Trigger, ErrorMessage: row.ErrorMessage, DurationMs: row.DurationMs, CreatedAt: timestamppb.New(row.CreatedAt)}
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
