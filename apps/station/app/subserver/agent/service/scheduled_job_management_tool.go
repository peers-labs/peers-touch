package service

import (
	"context"
	"encoding/json"
	"strings"
	"unicode/utf8"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
)

func (r *ToolRegistryService) RegisterScheduledJobManagementTools(svc *ScheduledJobService) {
	for _, name := range []string{"scheduled_job_list", "scheduled_job_get", "scheduled_job_runs",
		"scheduled_job_create", "scheduled_job_update", "scheduled_job_pause", "scheduled_job_resume", "scheduled_job_cancel", "scheduled_job_trigger"} {
		r.Register(&domain.ToolDefinition{
			Name: name, Description: builtinDescription(name), JSONSchema: builtinSchema(name),
			Handler: func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
				if svc == nil {
					return nil, invalidToolState("original scheduled job owner is unavailable")
				}
				return svc.executeScheduledJobManagementTool(ctx, meta, name, raw)
			},
		})
	}
}

type scheduledJobFields struct {
	Name         *string `json:"name"`
	Description  *string `json:"description"`
	Prompt       *string `json:"prompt"`
	ScheduleKind *string `json:"schedule_kind"`
	CronExpr     *string `json:"cron_expr"`
	IntervalSec  *int64  `json:"interval_sec"`
	RunAt        *string `json:"run_at"`
	Timezone     *string `json:"timezone"`
}

func (f scheduledJobFields) validate() error {
	for _, field := range []struct {
		value *string
		max   int
	}{
		{f.Name, 200}, {f.Description, 2000}, {f.Prompt, scheduledPromptMaxBytes},
		{f.CronExpr, 120}, {f.RunAt, 40}, {f.Timezone, 64},
	} {
		if field.value != nil && (!utf8.ValidString(*field.value) || len([]rune(*field.value)) > field.max) {
			return capabilityInvalid("schedule field exceeds its original text bound")
		}
	}
	if f.Prompt != nil && len(*f.Prompt) > scheduledPromptMaxBytes {
		return capabilityInvalid("scheduled prompt exceeds 64 KiB")
	}
	if f.Timezone != nil && strings.TrimSpace(*f.Timezone) == "" {
		return capabilityInvalid("schedule timezone must be explicit")
	}
	if f.ScheduleKind != nil && scheduledKindModelFromText(*f.ScheduleKind) ==
		model.ScheduledJobScheduleKind_SCHEDULED_JOB_SCHEDULE_KIND_UNSPECIFIED {
		return capabilityInvalid("schedule kind must be cron, interval or once")
	}
	return nil
}

func (s *ScheduledJobService) executeScheduledJobManagementTool(
	ctx context.Context, meta *domain.ToolCallMeta, name string, raw json.RawMessage,
) (*domain.ToolResult, error) {
	if name == "scheduled_job_list" || name == "scheduled_job_get" || name == "scheduled_job_runs" {
		return s.readScheduledJobManagementTool(ctx, meta, name, raw)
	}
	mutation := &scheduledJobToolMutation{meta: meta, name: name, raw: raw}
	var err error
	switch name {
	case "scheduled_job_create":
		var input struct {
			scheduledJobFields
			AgentID              string                          `json:"agent_id"`
			Enabled              *bool                           `json:"enabled"`
			ConversationMode     *string                         `json:"conversation_mode"`
			TargetConversationID *string                         `json:"target_conversation_id"`
			RuntimeOverride      *model.ScheduledRuntimeOverride `json:"runtime_override"`
			DeleteAfterRun       bool                            `json:"delete_after_run"`
		}
		if err := decodeAgentTool(meta, raw, &input); err != nil {
			return nil, err
		}
		if !boundedCapabilityIdentity(input.AgentID) || input.Name == nil || input.Prompt == nil ||
			input.ScheduleKind == nil || input.Timezone == nil || input.Enabled == nil {
			return nil, capabilityInvalid("new reminder requires its Agent, name, prompt, schedule, timezone and enabled choice")
		}
		if err := input.validate(); err != nil {
			return nil, err
		}
		request := &model.CreateScheduledJobRequest{
			AgentId: input.AgentID, Name: *input.Name, Prompt: *input.Prompt,
			ScheduleKind: scheduledKindModelFromText(*input.ScheduleKind),
			Timezone:     *input.Timezone, Enabled: *input.Enabled,
		}
		if input.Description != nil {
			request.Description = *input.Description
		}
		if input.CronExpr != nil {
			request.CronExpr = *input.CronExpr
		}
		if input.IntervalSec != nil {
			request.IntervalSec = *input.IntervalSec
		}
		if input.RunAt != nil {
			request.RunAt = *input.RunAt
		}
		request.RuntimeOverride, request.DeleteAfterRun = input.RuntimeOverride, input.DeleteAfterRun
		if input.ConversationMode != nil {
			switch *input.ConversationMode {
			case "attach_existing":
				mode := model.ScheduledJobConversationMode_SCHEDULED_JOB_CONVERSATION_MODE_ATTACH_EXISTING
				request.ConversationMode = &mode
			case "dedicated":
				mode := model.ScheduledJobConversationMode_SCHEDULED_JOB_CONVERSATION_MODE_DEDICATED
				request.ConversationMode = &mode
			default:
				return nil, capabilityInvalid("unknown conversation mode")
			}
		} else if request.AgentId == meta.AgentID {
			mode := model.ScheduledJobConversationMode_SCHEDULED_JOB_CONVERSATION_MODE_ATTACH_EXISTING
			request.ConversationMode = &mode
		}
		request.TargetConversationId = input.TargetConversationID
		if request.GetConversationMode() == model.ScheduledJobConversationMode_SCHEDULED_JOB_CONVERSATION_MODE_ATTACH_EXISTING &&
			request.GetTargetConversationId() == "" {
			request.TargetConversationId = &meta.ConversationID
		}
		db, dbErr := s.getDB(ctx)
		if dbErr != nil {
			return nil, dbErr
		}
		var call persistence.ToolCall
		var batch persistence.ToolBatch
		if db.Where("actor_id = ? AND tool_call_id = ?", meta.ActorID, meta.ToolCallID).First(&call).Error != nil {
			return nil, invalidToolState("original scheduled tool invocation is unavailable")
		}
		if call.ToolBatchID != "" {
			if db.Where("id = ? AND actor_id = ? AND turn_id = ?", call.ToolBatchID, meta.ActorID, meta.TurnID).First(&batch).Error != nil {
				return nil, invalidToolState("original scheduled tool batch is unavailable")
			}
			request.ClientCapabilitySessionId = &batch.CapabilitySessionID
		}
		_, _, err = s.createScheduledJob(ctx, meta.ActorID, request, mutation, "agent")
	case "scheduled_job_update":
		var input struct {
			scheduledJobFields
			JobID            string                          `json:"job_id"`
			ExpectedRevision uint64                          `json:"expected_revision"`
			Enabled          *bool                           `json:"enabled"`
			DeleteAfterRun   *bool                           `json:"delete_after_run"`
			RuntimeOverride  *model.ScheduledRuntimeOverride `json:"runtime_override"`
		}
		if err := decodeAgentTool(meta, raw, &input); err != nil {
			return nil, err
		}
		if !boundedCapabilityIdentity(input.JobID) || input.ExpectedRevision == 0 {
			return nil, capabilityInvalid("reminder update requires the exact job identity and observed revision")
		}
		if input.scheduledJobFields == (scheduledJobFields{}) && input.Enabled == nil && input.DeleteAfterRun == nil && input.RuntimeOverride == nil {
			return nil, capabilityInvalid("reminder update requires an explicit change")
		}
		if err := input.validate(); err != nil {
			return nil, err
		}
		request := &model.UpdateScheduledJobRequest{
			JobId: input.JobID, ExpectedRevision: input.ExpectedRevision,
			Name: input.Name, Description: input.Description, Prompt: input.Prompt,
			CronExpr: input.CronExpr, IntervalSec: input.IntervalSec, RunAt: input.RunAt, Timezone: input.Timezone,
			Enabled: input.Enabled, DeleteAfterRun: input.DeleteAfterRun, RuntimeOverride: input.RuntimeOverride,
		}
		if input.ScheduleKind != nil {
			kind := scheduledKindModelFromText(*input.ScheduleKind)
			request.ScheduleKind = &kind
		}
		mutation.expectedRevision = input.ExpectedRevision
		_, err = s.updateScheduledJob(ctx, meta.ActorID, request, mutation)
	case "scheduled_job_trigger":
		var input struct {
			JobID string `json:"job_id"`
		}
		if err := decodeAgentTool(meta, raw, &input); err != nil {
			return nil, err
		}
		if !boundedCapabilityIdentity(input.JobID) {
			return nil, capabilityInvalid("original job identity is required")
		}
		_, err = s.triggerScheduledJob(ctx, meta.ActorID, &model.TriggerScheduledJobRequest{
			JobId: input.JobID, IdempotencyKey: "scheduled-tool:" + sha256BytesHex([]byte(meta.ActorID + "\x00" + meta.ToolCallID))[:48],
		}, mutation)
	case "scheduled_job_pause", "scheduled_job_resume", "scheduled_job_cancel":
		var input struct {
			JobID            string `json:"job_id"`
			ExpectedRevision uint64 `json:"expected_revision"`
		}
		if err := decodeAgentTool(meta, raw, &input); err != nil {
			return nil, err
		}
		if !boundedCapabilityIdentity(input.JobID) || input.ExpectedRevision == 0 {
			return nil, capabilityInvalid("reminder control requires the exact job identity and observed revision")
		}
		mutation.expectedRevision = input.ExpectedRevision
		if name == "scheduled_job_cancel" {
			_, err = s.deleteScheduledJob(ctx, meta.ActorID, input.JobID, mutation)
		} else {
			enabled := name == "scheduled_job_resume"
			_, err = s.updateScheduledJob(ctx, meta.ActorID, &model.UpdateScheduledJobRequest{
				JobId: input.JobID, ExpectedRevision: input.ExpectedRevision, Enabled: &enabled,
			}, mutation)
		}
	default:
		return nil, capabilityInvalid("unknown scheduled job management operation")
	}
	if err != nil {
		return nil, err
	}
	if mutation.result == nil {
		return nil, invalidToolState("original scheduled job mutation did not commit a readback receipt")
	}
	return mutation.result, nil
}

func (s *ScheduledJobService) readScheduledJobManagementTool(
	ctx context.Context, meta *domain.ToolCallMeta, name string, raw json.RawMessage,
) (*domain.ToolResult, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var result *domain.ToolResult
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if name == "scheduled_job_list" {
			var input struct {
				AgentID       string `json:"agent_id"`
				IncludePaused bool   `json:"include_paused"`
				Page          int    `json:"page"`
				PageSize      int    `json:"page_size"`
			}
			if err := decodeAgentTool(meta, raw, &input); err != nil {
				return err
			}
			if !boundedCapabilityIdentity(meta.AgentID) {
				return capabilityInvalid("original invoking Agent is required")
			}
			if _, err := getOwnedAgentWithDB(ctx, tx, meta.ActorID, meta.AgentID); err != nil {
				return err
			}
			page, size, err := managementToolPage(input.Page, input.PageSize)
			if err != nil {
				return err
			}
			response, err := s.listScheduledJobsWithDB(ctx, tx, meta.ActorID, &model.ListScheduledJobsRequest{
				AgentId: input.AgentID, IncludePaused: input.IncludePaused, Page: int32(page), PageSize: int32(size),
			})
			if err != nil {
				return err
			}
			result, err = managementToolPageResult(response, int(response.NextPage)-1, response.NextPage != 0)
			return err
		}
		var input struct {
			JobID    string `json:"job_id"`
			Page     int    `json:"page"`
			PageSize int    `json:"page_size"`
		}
		if err := decodeAgentTool(meta, raw, &input); err != nil {
			return err
		}
		if !boundedCapabilityIdentity(input.JobID) || !boundedCapabilityIdentity(meta.AgentID) {
			return capabilityInvalid("original job and invoking Agent identities are required")
		}
		if _, err := getOwnedAgentWithDB(ctx, tx, meta.ActorID, meta.AgentID); err != nil {
			return err
		}
		row, err := s.readOwnedScheduledJob(ctx, tx, meta.ActorID, input.JobID)
		if err != nil {
			return err
		}
		if name == "scheduled_job_get" {
			if input.Page != 0 || input.PageSize != 0 {
				return capabilityInvalid("reminder read does not accept history pagination")
			}
			result, err = scheduledJobManagementResult(row, false)
			return err
		}
		page, size, err := managementToolPage(input.Page, input.PageSize)
		if err != nil {
			return err
		}
		response, err := s.listScheduledJobRunsWithDB(ctx, tx, meta.ActorID, &model.ListScheduledJobRunsRequest{
			JobId: row.ID, Page: int32(page), PageSize: int32(size),
		})
		if err != nil {
			return err
		}
		result, err = managementToolPageResult(response, int(response.NextPage)-1, response.NextPage != 0)
		return err
	})
	return result, err
}
