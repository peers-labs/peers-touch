package service

import (
	"context"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/gorm"
)

// This is the Dashboard caller's Station policy contract. It shares the Agent
// resource owner; it does not expose Actor impersonation or database access.
type StationAgentHookManagement interface {
	ListStationAgentHooks(context.Context) (*model.ListAgentHooksResponse, error)
	PutStationAgentHook(context.Context, *model.PutAgentHookRequest) (*model.PutAgentHookResponse, error)
	DeleteStationAgentHook(context.Context, *model.DeleteAgentHookRequest) (*model.DeleteAgentHookResponse, error)
	ListStationAgentHookRuns(context.Context, *model.ListAgentHookRunsRequest) (*model.ListAgentHookRunsResponse, error)
}

func (s *AgentService) ListAgentHookRuns(ctx context.Context, ptid string, request *model.ListAgentHookRunsRequest) (*model.ListAgentHookRunsResponse, error) {
	if strings.TrimSpace(ptid) == "" {
		return nil, hookRequestError("authenticated Actor is required")
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	return listAgentHookRunsTx(db.WithContext(ctx), ptid, false, request)
}

func (s *AgentService) ListStationAgentHookRuns(ctx context.Context, request *model.ListAgentHookRunsRequest) (*model.ListAgentHookRunsResponse, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	return listAgentHookRunsTx(db.WithContext(ctx), "", true, request)
}

func listAgentHookRunsTx(tx *gorm.DB, ptid string, station bool, request *model.ListAgentHookRunsRequest) (*model.ListAgentHookRunsResponse, error) {
	if request == nil || request.Limit > 100 {
		return nil, hookRequestError("Hook run query requires a limit of at most 100")
	}
	limit := int(request.Limit)
	if limit == 0 {
		limit = 50
	}
	query := tx.Model(&persistence.AgentHookRun{})
	if station {
		// Tombstones retain ownership of already recorded Station policy runs.
		query = query.Where("hook_id IN (SELECT id FROM agent_hooks WHERE owner_kind = ? AND owner_ptid = ?)", "station", "")
	} else {
		query = query.Where("actor_ptid = ?", ptid)
	}
	if request.AgentId != "" {
		query = query.Where("agent_id = ?", request.AgentId)
	}
	if request.ConversationId != "" {
		query = query.Where("conversation_id = ?", request.ConversationId)
	}
	if request.HookId != "" {
		query = query.Where("hook_id = ?", request.HookId)
	}
	var rows []persistence.AgentHookRun
	if err := query.Order("started_at DESC, id DESC").Limit(limit).Find(&rows).Error; err != nil {
		return nil, err
	}
	toolCalls := map[string]*model.AgentHookToolCall{}
	if !station && len(rows) != 0 {
		// Only the requesting Actor may obtain a decision identity. Dashboard
		// policy-run access never grants authority over another Actor's tools.
		ids := make([]string, len(rows))
		for i := range rows {
			ids[i] = rows[i].ID
		}
		var calls []struct {
			persistence.ToolCall
			HookRunID string
		}
		if err := tx.Table("agent_tool_calls AS calls").Select("calls.*, batches.hook_run_id").
			Joins("JOIN agent_tool_batches AS batches ON batches.id = calls.tool_batch_id AND batches.actor_id = calls.actor_id AND batches.result_consumer = ?", persistence.ToolResultConsumerHook).
			Joins("JOIN agent_hook_runs AS runs ON runs.id = batches.hook_run_id AND runs.actor_ptid = calls.actor_id AND runs.agent_id = batches.agent_id AND runs.conversation_id = calls.conversation_id AND runs.conversation_id = batches.conversation_id AND runs.turn_id = calls.turn_id AND runs.turn_id = batches.turn_id AND runs.attempt_id = calls.attempt_id AND runs.attempt_id = batches.attempt_id").
			Where("runs.id IN ? AND calls.actor_id = ?", ids, ptid).Find(&calls).Error; err != nil {
			return nil, err
		}
		for i := range calls {
			call := &calls[i].ToolCall
			input, err := decodeAgentHookToolInput(call.HookInput)
			if err != nil || input == nil || input.HookRunId != calls[i].HookRunID ||
				call.ToolBatchID != "hook_tool_"+hashString(input.HookRunId)[:48] ||
				call.ToolCallID != call.ToolBatchID {
				continue
			}
			projected := &model.AgentHookToolCall{
				ToolCallId: call.ToolCallID, ToolName: call.ToolName,
				RedactedArguments: call.RedactedArguments, Status: call.Status,
				ApprovalId: call.ApprovalID, DecisionId: call.DecisionID,
				DecisionRevision: call.DecisionRevision, ExecutionOwner: call.ExecutionOwner,
				ErrorCode: call.ErrorCode,
			}
			if call.ExecutionDeadline != nil {
				projected.ExpiresAt = timestamppb.New(*call.ExecutionDeadline)
			}
			toolCalls[input.HookRunId] = projected
		}
	}
	response := &model.ListAgentHookRunsResponse{}
	for i := range rows {
		run, err := agentHookRunProjection(&rows[i])
		if err != nil {
			return nil, err
		}
		run.ToolCall = toolCalls[run.RunId]
		response.Runs = append(response.Runs, run)
	}
	return response, nil
}

func agentHookRunProjection(row *persistence.AgentHookRun) (*model.AgentHookRun, error) {
	outcome, err := agentHookStoredOutcome(row)
	if err != nil {
		return nil, err
	}
	outcome.AdditionalContext = ""
	// Judgement output may echo private event input. Public records expose the
	// decision and a safe category; private text stays with the original caller.
	outcome.Reason = row.ErrorCode
	if outcome.Reason == "" && outcome.Decision == "deny" {
		outcome.Reason = "Hook rejected " + row.Event
	}
	run := &model.AgentHookRun{
		RunId: row.ID, HookId: row.HookID, HookVersion: row.HookVersion,
		ActionIndex: row.ActionIndex, ConversationId: row.ConversationID, SessionId: row.SessionID,
		TurnId: row.TurnID, AttemptId: row.AttemptID, EventId: row.EventID, Event: row.Event,
		ExecutionLocation: row.ExecutionLocation, NativeInvocationId: row.NativeInvocationID,
		Status: row.Status, Outcome: outcome, ErrorCode: row.ErrorCode,
		Sequence: row.Sequence, StartedAt: timestamppb.New(row.StartedAt),
	}
	if row.EndedAt != nil {
		run.EndedAt = timestamppb.New(*row.EndedAt)
	}
	return run, nil
}
