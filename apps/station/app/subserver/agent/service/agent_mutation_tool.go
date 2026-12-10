package service

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var personalAssistantAgentTools = []string{
	"local_message_conversations", "local_message_read", "local_message_send", "local_message_status",
	"local_social_public_head", "local_social_public_publish", "local_social_public_status",
	"personal_profile_get", "personal_profile_update",
	"notification_preferences_get", "notification_preferences_update",
	"platform_file_list", "platform_file_get", "platform_file_read",
	"platform_file_rename", "platform_file_visibility", "platform_file_delete", "platform_file_restore",
	"applet_note_get", "applet_note_list", "applet_note_search",
	"applet_note_create", "applet_note_update", "applet_note_delete", "applet_note_restore",
	"agent_list", "agent_get", "agent_create", "agent_update", "agent_delete_preview", "agent_delete",
	"capability_inventory", "capability_bindings", "capability_bind", "capability_unbind",
	"knowledge_list", "knowledge_read", "knowledge_create", "knowledge_update", "knowledge_delete",
	"mcp_list", "mcp_get", "mcp_create", "mcp_update", "mcp_refresh", "mcp_delete",
	"skill_library_list", "skill_library_get", "skill_create", "skill_update", "skill_delete",
	"memory_list", "memory_get", "memory_create", "memory_update", "memory_delete", "memory_review", "memory_freeze",
	"scheduled_job_list", "scheduled_job_get", "scheduled_job_runs", "scheduled_job_create",
	"scheduled_job_update", "scheduled_job_pause", "scheduled_job_resume", "scheduled_job_cancel",
}

// Bind the existing Agent owner, including its external deletion dependency.
func (r *ToolRegistryService) RegisterAgentManagementTools(svc *AgentService) {
	r.registerAgentCreationTool(svc)
	register := func(name string, handler domain.ToolHandler) {
		r.Register(&domain.ToolDefinition{Name: name, Description: builtinDescription(name),
			JSONSchema: builtinSchema(name), Handler: handler})
	}
	register("agent_list", func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
		var input struct {
			Page     int `json:"page"`
			PageSize int `json:"page_size"`
		}
		if err := decodeAgentTool(meta, raw, &input); err != nil {
			return nil, err
		}
		if input.Page < 0 || input.Page > 100000 || input.PageSize < 0 || input.PageSize > 100 {
			return nil, invalidAgentTool("Agent directory page is out of bounds")
		}
		agents, total, err := svc.ListAgents(ctx, domain.AgentListOptions{
			ActorPTID: meta.ActorID, Page: input.Page, PageSize: input.PageSize,
		})
		if err != nil {
			return nil, err
		}
		result := &model.ListAgentsResponse{Total: int32(total)}
		for i := range agents {
			result.Agents = append(result.Agents, AgentToProto(&agents[i]))
		}
		return agentToolResult(result)
	})
	for _, name := range []string{"agent_get", "agent_delete_preview"} {
		register(name, func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
			var input struct {
				AgentID string `json:"agent_id"`
			}
			if err := decodeAgentTool(meta, raw, &input); err != nil {
				return nil, err
			}
			if strings.TrimSpace(input.AgentID) == "" || len(input.AgentID) > 160 {
				return nil, invalidAgentTool("original Agent identity is required")
			}
			if name == "agent_delete_preview" {
				preview, err := svc.PreviewAgentDeletion(ctx, meta.ActorID, input.AgentID)
				if err != nil {
					return nil, err
				}
				return agentToolResult(preview)
			}
			agent, err := svc.GetAgent(ctx, meta.ActorID, input.AgentID)
			if err != nil {
				return nil, err
			}
			return agentToolResult(&model.GetAgentResponse{Agent: AgentToProto(agent)})
		})
	}
	register("agent_update", func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
		var input struct {
			AgentID      string  `json:"agent_id"`
			Version      int64   `json:"expected_version"`
			Name         *string `json:"name"`
			Description  *string `json:"description"`
			Instructions *string `json:"agent_config_prompt"`
		}
		if err := decodeAgentTool(meta, raw, &input); err != nil {
			return nil, err
		}
		if input.Version <= 0 || input.Version > 9007199254740991 ||
			(input.Name == nil && input.Description == nil && input.Instructions == nil) ||
			(input.Name != nil && (strings.TrimSpace(*input.Name) == "" || len([]rune(*input.Name)) > 120)) ||
			(input.Description != nil && len([]rune(*input.Description)) > 2000) ||
			(input.Instructions != nil && len([]rune(*input.Instructions)) > 16000) {
			return nil, invalidAgentTool("exact version and bounded changed Agent fields are required")
		}
		receipt, err := svc.mutateAgentCommand(ctx, meta.ActorID, &model.AgentMutationCommand{
			IdempotencyKey: "tool:" + meta.ToolCallID,
			Request: &model.AgentMutationCommand_Details{Details: &model.AgentDetailsPatch{
				AgentId: input.AgentID, ExpectedVersion: input.Version,
				Name: input.Name, Description: input.Description, AgentConfigPrompt: input.Instructions,
			}},
		}, approvedAgentToolGuard(meta, "agent_update", raw))
		if err != nil {
			return nil, err
		}
		return agentToolResult(receipt)
	})
	register("agent_delete", func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
		var input struct {
			AgentID   string `json:"agent_id"`
			ScopeHash string `json:"expected_scope_hash"`
		}
		if err := decodeAgentTool(meta, raw, &input); err != nil {
			return nil, err
		}
		receipt, err := svc.mutateAgentCommand(ctx, meta.ActorID, &model.AgentMutationCommand{
			IdempotencyKey: "tool:" + meta.ToolCallID,
			Request: &model.AgentMutationCommand_Delete{Delete: &model.DeleteAgentRequest{
				AgentId: input.AgentID, ExpectedScopeHash: input.ScopeHash,
			}},
		}, approvedAgentToolGuard(meta, "agent_delete", raw))
		if err != nil {
			return nil, err
		}
		return agentToolResult(receipt)
	})
}

func invalidAgentTool(message string) error {
	return errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, message, nil)
}

func decodeAgentTool(meta *domain.ToolCallMeta, raw json.RawMessage, target interface{}) error {
	if meta == nil || strings.TrimSpace(meta.ActorID) == "" || meta.ToolCallID == "" {
		return errcode.New(errcode.AgentInvalidRequest, http.StatusForbidden, "original actor-scoped ToolCall is required", nil)
	}
	if len(raw) == 0 || bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return invalidAgentTool("Agent tool arguments must be an object")
	}
	reader := json.NewDecoder(bytes.NewReader(raw))
	reader.DisallowUnknownFields()
	if err := reader.Decode(target); err != nil {
		return err
	}
	if err := reader.Decode(&struct{}{}); err != io.EOF {
		return invalidAgentTool("Agent tool arguments contain trailing data")
	}
	return nil
}

func agentToolResult(message proto.Message) (*domain.ToolResult, error) {
	payload, err := protojson.Marshal(message)
	if err != nil {
		return nil, err
	}
	return &domain.ToolResult{Content: string(payload)}, nil
}

func approvedAgentToolGuard(meta *domain.ToolCallMeta, name string, raw json.RawMessage) func(*gorm.DB) error {
	return func(tx *gorm.DB) error {
		var call persistence.ToolCall
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where(
			"actor_id = ? AND tool_call_id = ? AND conversation_id = ? AND turn_id = ?",
			meta.ActorID, meta.ToolCallID, meta.ConversationID, meta.TurnID).First(&call).Error; err != nil {
			return err
		}
		if call.ToolName != name || !call.Approved || call.ApprovalPolicy != "manual" ||
			call.ExecutionOwner != persistence.ToolOwnerStation || call.Status != persistence.ToolCallStatusPrepared ||
			!bytes.Equal(call.BoundedArguments, raw) ||
			call.ExecutionDeadline == nil || !call.ExecutionDeadline.After(time.Now()) {
			return errcode.New(errcode.AgentInvalidRequest, http.StatusForbidden,
				"Agent mutation ToolCall is not approved, current or exact", nil)
		}
		return nil
	}
}
