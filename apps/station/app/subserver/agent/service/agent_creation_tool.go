package service

import (
	"context"
	"encoding/json"
	"net/http"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
)

func (r *ToolRegistryService) registerAgentCreationTool(svc *AgentService) {
	r.Register(&domain.ToolDefinition{
		Name: "agent_create", Description: builtinDescription("agent_create"),
		JSONSchema: builtinSchema("agent_create"),
		Handler: func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
			if meta == nil || meta.ActorID == "" || meta.ToolCallID == "" {
				return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusForbidden,
					"Agent creation requires the original approved ToolCall", nil)
			}
			request := &model.CreateAgentRequest{}
			var fields map[string]json.RawMessage
			if err := json.Unmarshal(raw, &fields); err != nil {
				return nil, err
			}
			for key := range fields {
				if key != "name" && key != "description" && key != "agent_config_prompt" {
					return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest,
						"Agent creation contains an unapproved field", nil)
				}
			}
			if err := protojson.Unmarshal(raw, request); err != nil {
				return nil, err
			}
			// The authored schema is intentionally narrower than ordinary CRUD.
			if request.GetProviderId() != "" || request.GetModelName() != "" ||
				request.GetConfigJson() != "" || request.GetIdentityPrompt() != "" ||
				request.GetVisibility() != model.AgentVisibility_AGENT_VISIBILITY_UNSPECIFIED ||
				len([]rune(request.GetName())) > 120 || len([]rune(request.GetDescription())) > 2000 ||
				len([]rune(request.GetAgentConfigPrompt())) > 16000 {
				return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest,
					"Agent creation arguments exceed the approved schema", nil)
			}
			request.Title = request.Name
			result, err := svc.createAgentCommand(ctx, meta.ActorID, &model.AgentCreationCommand{
				IdempotencyKey: "tool:" + meta.ToolCallID, Request: request,
			}, approvedAgentToolGuard(meta, "agent_create", raw))
			if err != nil {
				return nil, err
			}
			payload, err := protojson.Marshal(result)
			if err != nil {
				return nil, err
			}
			return &domain.ToolResult{Content: string(payload)}, nil
		},
	})
}
