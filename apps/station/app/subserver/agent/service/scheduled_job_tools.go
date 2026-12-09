package service

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

func isScheduledJobWriteTool(name string) bool {
	switch name {
	case "scheduled_job.create", "scheduled_job.update", "scheduled_job.cancel", "scheduled_job.trigger":
		return true
	default:
		return false
	}
}

// Registration is present during capability discovery too. A nil service can
// describe the schema but cannot execute; the live registry is bound at Init.
func (r *ToolRegistryService) RegisterScheduledJobTools(s *ScheduledJobService) {
	for _, toolName := range []string{
		"scheduled_job.create", "scheduled_job.list", "scheduled_job.update",
		"scheduled_job.cancel", "scheduled_job.trigger",
	} {
		r.Register(&domain.ToolDefinition{
			Name: toolName, Description: builtinDescription(toolName), JSONSchema: builtinSchema(toolName),
			Handler: func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
				if s == nil {
					return nil, invalidToolState("scheduled job service is unavailable")
				}
				return s.executeScheduledJobTool(ctx, meta, toolName, raw)
			},
		})
	}
}

func scheduledToolResult(message proto.Message, err error) (*domain.ToolResult, error) {
	if err != nil {
		return nil, err
	}
	encoded, err := protojson.MarshalOptions{UseProtoNames: true}.Marshal(message)
	if err != nil {
		return nil, err
	}
	return &domain.ToolResult{Content: string(encoded)}, nil
}

// Convert the catalog's human-readable enums to their canonical proto values.
// Unknown fields and enum values still fail through the generated contract.
func decodeScheduledTool(raw []byte, message proto.Message) error {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil || fields == nil {
		return scheduledJobInvalid("scheduled tool arguments must be an object")
	}
	for key, prefix := range map[string]string{
		"schedule_kind":     "SCHEDULED_JOB_SCHEDULE_KIND_",
		"conversation_mode": "SCHEDULED_JOB_CONVERSATION_MODE_",
	} {
		if value, ok := fields[key]; ok {
			var text string
			if json.Unmarshal(value, &text) != nil {
				return scheduledJobInvalid(key + " must be a string")
			}
			fields[key], _ = json.Marshal(prefix + strings.ToUpper(text))
		}
	}
	encoded, err := json.Marshal(fields)
	if err != nil {
		return err
	}
	if err := protojson.Unmarshal(encoded, message); err != nil {
		return scheduledJobInvalid("invalid scheduled tool arguments: " + err.Error())
	}
	return nil
}

func (s *ScheduledJobService) executeScheduledJobTool(
	ctx context.Context, meta *domain.ToolCallMeta, name string, raw json.RawMessage,
) (*domain.ToolResult, error) {
	if meta == nil || meta.ActorID == "" || meta.AgentID == "" || meta.ConversationID == "" {
		return nil, scheduledJobInvalid("original scheduled tool scope is required")
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var conversation persistence.Conversation
	if err := db.Where("id = ? AND actor_ptid = ? AND agent_id = ?",
		meta.ConversationID, meta.ActorID, meta.AgentID).First(&conversation).Error; err != nil {
		return nil, scheduledJobInvalid("scheduled tool conversation is not owned")
	}
	var originalCall persistence.ToolCall
	if isScheduledJobWriteTool(name) {
		// Only the original Station worker can consume approved arguments.
		// Direct Registry dispatch, Review and model-provided IDs cannot grant it.
		call := &originalCall
		if meta.ToolCallID == "" || db.Where(
			"actor_id = ? AND tool_call_id = ? AND conversation_id = ? AND turn_id = ?",
			meta.ActorID, meta.ToolCallID, meta.ConversationID, meta.TurnID,
		).First(call).Error != nil ||
			call.ToolName != name || call.ExecutionOwner != persistence.ToolOwnerStation ||
			call.Status != persistence.ToolCallStatusPrepared || !call.Approved ||
			call.DecisionID == "" || !bytes.Equal(call.BoundedArguments, raw) {
			return nil, invalidToolState("scheduled task requires its original committed user approval")
		}
	}
	key := "scheduled-job:" + sha256BytesHex([]byte(meta.ActorID + "\x00" + meta.ToolCallID))[:48]
	switch name {
	case "scheduled_job.create":
		request := &model.CreateScheduledJobRequest{}
		if err := decodeScheduledTool(raw, request); err != nil {
			return nil, err
		}
		request.AgentId, request.Enabled = meta.AgentID, true
		// The model cannot select an unrelated lease. Retain the original
		// authorized batch session, independently of this Station tool owner.
		var batch persistence.ToolBatch
		if err := db.Where("id = ? AND actor_id = ? AND turn_id = ?",
			originalCall.ToolBatchID, meta.ActorID, meta.TurnID).First(&batch).Error; err != nil {
			return nil, invalidToolState("original scheduled tool batch is unavailable")
		}
		request.ClientCapabilitySessionId = &batch.CapabilitySessionID
		if request.GetConversationMode() == model.ScheduledJobConversationMode_SCHEDULED_JOB_CONVERSATION_MODE_UNSPECIFIED {
			mode := model.ScheduledJobConversationMode_SCHEDULED_JOB_CONVERSATION_MODE_ATTACH_EXISTING
			request.ConversationMode = &mode
		}
		if request.GetConversationMode() == model.ScheduledJobConversationMode_SCHEDULED_JOB_CONVERSATION_MODE_ATTACH_EXISTING &&
			request.GetTargetConversationId() == "" {
			request.TargetConversationId = &meta.ConversationID
		}
		if request.IdempotencyKey == "" {
			request.IdempotencyKey = key
		} else {
			request.IdempotencyKey = "scheduled-job:" +
				sha256BytesHex([]byte(meta.ActorID + "\x00" + request.IdempotencyKey))[:48]
		}
		job, conversationID, err := s.createScheduledJob(ctx, meta.ActorID, request, "agent")
		return scheduledToolResult(&model.CreateScheduledJobResponse{Job: job, ConversationId: conversationID}, err)
	case "scheduled_job.list":
		request := &model.ListScheduledJobsRequest{}
		if err := decodeScheduledTool(raw, request); err != nil {
			return nil, err
		}
		jobs, err := s.ListScheduledJobs(ctx, meta.ActorID, meta.AgentID, request.IncludePaused)
		return scheduledToolResult(&model.ListScheduledJobsResponse{Jobs: jobs}, err)
	case "scheduled_job.update":
		request := &model.UpdateScheduledJobRequest{}
		if err := decodeScheduledTool(raw, request); err != nil {
			return nil, err
		}
		if request.ExpectedRevision == 0 {
			return nil, scheduledJobInvalid("expected_revision is required")
		}
		if err := s.assertScheduledToolJob(ctx, meta, request.JobId); err != nil {
			return nil, err
		}
		job, err := s.UpdateScheduledJob(ctx, meta.ActorID, request)
		return scheduledToolResult(&model.UpdateScheduledJobResponse{Job: job}, err)
	case "scheduled_job.cancel":
		var request struct {
			JobID            string `json:"job_id"`
			ExpectedRevision uint64 `json:"expected_revision"`
		}
		if err := json.Unmarshal(raw, &request); err != nil || request.ExpectedRevision == 0 {
			return nil, scheduledJobInvalid("job_id and expected_revision are required")
		}
		if err := s.assertScheduledToolJob(ctx, meta, request.JobID); err != nil {
			return nil, err
		}
		ok, err := s.deleteScheduledJob(ctx, meta.ActorID, request.JobID, request.ExpectedRevision)
		return scheduledToolResult(&model.DeleteScheduledJobResponse{Ok: ok, ConversationRetained: ok}, err)
	case "scheduled_job.trigger":
		request := &model.TriggerScheduledJobRequest{}
		if err := decodeScheduledTool(raw, request); err != nil {
			return nil, err
		}
		if err := s.assertScheduledToolJob(ctx, meta, request.JobId); err != nil {
			return nil, err
		}
		request.IdempotencyKey = key
		run, err := s.TriggerScheduledJob(ctx, meta.ActorID, request)
		return scheduledToolResult(&model.TriggerScheduledJobResponse{Run: run}, err)
	default:
		return nil, scheduledJobInvalid("unknown scheduled tool")
	}
}

func (s *ScheduledJobService) assertScheduledToolJob(ctx context.Context, meta *domain.ToolCallMeta, id string) error {
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	var job persistence.ScheduledJob
	if err := db.Where("id = ? AND actor_ptid = ? AND agent_id = ? AND deleted_at IS NULL",
		id, meta.ActorID, meta.AgentID).First(&job).Error; err != nil {
		return scheduledJobNotFound("scheduled job is not owned by this Agent")
	}
	return nil
}
