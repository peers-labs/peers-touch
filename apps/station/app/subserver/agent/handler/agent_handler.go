package handler

import (
	"context"
	"encoding/json"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service"
	coreauth "github.com/peers-labs/peers-touch/station/frame/core/auth"
	"github.com/peers-labs/peers-touch/station/frame/core/server"
)

type AgentHandlers struct {
	agentService *service.AgentService
}

func NewAgentHandlers(agentService *service.AgentService, eventBus domain.EventBus) *AgentHandlers {
	agentService.SetEventBus(eventBus)
	return &AgentHandlers{agentService: agentService}
}

func (h *AgentHandlers) HandleListAgents(ctx context.Context, req *model.ListAgentsRequest) (*model.ListAgentsResponse, error) {
	agents, total, err := h.agentService.ListAgents(ctx, domain.AgentListOptions{
		ActorPTID:  subjectActorPTID(ctx),
		Visibility: protoAgentVisibilityToDomain(req.GetVisibility()),
		Page:       int(req.GetPage()),
		PageSize:   int(req.GetPageSize()),
	})
	if err != nil {
		return nil, toHandlerError(err)
	}
	resp := &model.ListAgentsResponse{
		Agents: make([]*model.Agent, 0, len(agents)),
		Total:  int32(total),
	}
	for i := range agents {
		resp.Agents = append(resp.Agents, service.AgentToProto(&agents[i]))
	}
	return resp, nil
}

func (h *AgentHandlers) HandleGetAgent(ctx context.Context, req *model.GetAgentRequest) (*model.GetAgentResponse, error) {
	agent, err := h.agentService.GetAgent(ctx, subjectActorPTID(ctx), req.GetAgentId())
	if err != nil {
		return nil, toHandlerError(err)
	}
	return &model.GetAgentResponse{Agent: service.AgentToProto(agent)}, nil
}

func (h *AgentHandlers) HandleEnsurePersonalAssistant(ctx context.Context, _ *model.EnsurePersonalAssistantRequest) (*model.EnsurePersonalAssistantResponse, error) {
	agent, created, err := h.agentService.EnsurePersonalAssistant(ctx, subjectActorPTID(ctx))
	if err != nil {
		return nil, toHandlerError(err)
	}
	if created {
		h.agentService.PublishAgentObjectEvent(ctx, domain.EventTypeAgentCreated, agent)
	}
	return &model.EnsurePersonalAssistantResponse{Agent: service.AgentToProto(agent), Created: created}, nil
}

func (h *AgentHandlers) HandleCreateAgent(ctx context.Context, req *model.CreateAgentRequest) (*model.CreateAgentResponse, error) {
	agent, err := h.agentService.CreateAgent(ctx, domain.AgentUpsertOptions{
		ActorPTID:         subjectActorID(ctx),
		Name:              req.GetName(),
		Title:             req.GetTitle(),
		Description:       req.GetDescription(),
		ProviderID:        req.GetProviderId(),
		ModelName:         req.GetModelName(),
		Effort:            req.GetEffort(),
		ThinkingMode:      domain.ThinkingMode(req.GetThinkingMode()),
		Visibility:        protoAgentVisibilityToDomain(req.GetVisibility()),
		IdentityPrompt:    req.GetIdentityPrompt(),
		AgentConfigPrompt: req.GetAgentConfigPrompt(),
		ConfigJSON:        req.GetConfigJson(),
	})
	if err != nil {
		return nil, toHandlerError(err)
	}
	return &model.CreateAgentResponse{Agent: service.AgentToProto(agent)}, nil
}

func (h *AgentHandlers) HandleCreateAgentCommand(ctx context.Context, req *model.AgentCreationCommand) (*model.CreateAgentResponse, error) {
	result, err := h.agentService.CreateAgentCommand(ctx, subjectActorPTID(ctx), req)
	if err != nil {
		return nil, toHandlerError(err)
	}
	return result, nil
}

func (h *AgentHandlers) HandleMutateAgentCommand(ctx context.Context, req *model.AgentMutationCommand) (*model.AgentMutationReceipt, error) {
	result, err := h.agentService.MutateAgentCommand(ctx, subjectActorPTID(ctx), req)
	if err != nil {
		return nil, toHandlerError(err)
	}
	return result, nil
}

func (h *AgentHandlers) HandleCreateAgentRaw(ctx context.Context, req server.Request, resp server.Response) error {
	resp.SetHeader("Content-Type", "application/json")
	var body struct {
		Name              string `json:"name"`
		Title             string `json:"title"`
		Description       string `json:"description"`
		Provider          string `json:"provider"`
		ProviderID        string `json:"provider_id"`
		Model             string `json:"model"`
		ModelName         string `json:"model_name"`
		Effort            string `json:"effort"`
		ThinkingMode      string `json:"thinking_mode"`
		Visibility        string `json:"visibility"`
		IdentityPrompt    string `json:"identity_prompt"`
		AgentConfigPrompt string `json:"agent_config_prompt"`
		ConfigJSON        string `json:"config_json"`
		ConfigJson        string `json:"configJson"`
		Enabled           bool   `json:"enabled"`
		PermissionMode    string `json:"permission_mode"`
	}
	if err := json.Unmarshal(req.Body(), &body); err != nil {
		resp.WriteHeader(400)
		_ = json.NewEncoder(resp).Encode(map[string]interface{}{"error": "invalid JSON"})
		return nil
	}
	provider := body.ProviderID
	if provider == "" {
		provider = body.Provider
	}
	modelName := body.ModelName
	if modelName == "" {
		modelName = body.Model
	}
	cfgJSON := body.ConfigJSON
	if cfgJSON == "" {
		cfgJSON = body.ConfigJson
	}

	visibility := domain.AgentVisibilityPrivate
	if body.Visibility == "workspace" || body.Visibility == "AGENT_VISIBILITY_WORKSPACE" {
		visibility = domain.AgentVisibilityWorkspace
	}
	agent, err := h.agentService.CreateAgent(ctx, domain.AgentUpsertOptions{
		ActorPTID:         subjectActorID(ctx),
		Name:              body.Name,
		Title:             body.Title,
		Description:       body.Description,
		ProviderID:        provider,
		ModelName:         modelName,
		Effort:            body.Effort,
		ThinkingMode:      domain.ThinkingMode(body.ThinkingMode),
		Visibility:        visibility,
		IdentityPrompt:    body.IdentityPrompt,
		AgentConfigPrompt: body.AgentConfigPrompt,
		ConfigJSON:        cfgJSON,
	})
	if err != nil {
		resp.WriteHeader(500)
		_ = json.NewEncoder(resp).Encode(map[string]interface{}{"error": err.Error()})
		return nil
	}
	_ = json.NewEncoder(resp).Encode(map[string]interface{}{"agent": domainAgentToMap(agent)})
	return nil
}

func domainAgentToMap(agent *domain.Agent) map[string]interface{} {
	if agent == nil {
		return nil
	}
	return map[string]interface{}{
		"agent_id":            agent.AgentID,
		"name":                agent.Name,
		"title":               agent.Title,
		"description":         agent.Description,
		"provider_id":         agent.ProviderID,
		"model_name":          agent.ModelName,
		"effort":              agent.Effort,
		"thinking_mode":       agent.ThinkingMode,
		"visibility":          agent.Visibility,
		"owner_actor_ptid":    agent.OwnerActorPTID,
		"identity_prompt":     agent.IdentityPrompt,
		"agent_config_prompt": agent.AgentConfigPrompt,
		"builtin_key":         agent.BuiltinKey,
		"core_revision":       agent.CoreRevision,
		"config_json":         agent.ConfigJSON,
		"version":             agent.Version,
		"created_at":          agent.CreatedAt,
		"updated_at":          agent.UpdatedAt,
	}
}

func (h *AgentHandlers) HandleUpdateAgent(ctx context.Context, req *model.UpdateAgentRequest) (*model.UpdateAgentResponse, error) {
	agent, err := h.agentService.UpdateAgent(ctx, domain.AgentUpsertOptions{
		ActorPTID:         subjectActorID(ctx),
		AgentID:           req.GetAgentId(),
		Name:              req.GetName(),
		Title:             req.GetTitle(),
		Description:       req.GetDescription(),
		ProviderID:        req.GetProviderId(),
		ModelName:         req.GetModelName(),
		Effort:            req.GetEffort(),
		ThinkingMode:      domain.ThinkingMode(req.GetThinkingMode()),
		Visibility:        protoAgentVisibilityToDomain(req.GetVisibility()),
		IdentityPrompt:    req.GetIdentityPrompt(),
		AgentConfigPrompt: req.GetAgentConfigPrompt(),
		ConfigJSON:        req.GetConfigJson(),
		Version:           req.GetVersion(),
	})
	if err != nil {
		return nil, toHandlerError(err)
	}
	h.agentService.PublishAgentObjectEvent(ctx, domain.EventTypeAgentUpdated, agent)
	return &model.UpdateAgentResponse{Agent: service.AgentToProto(agent)}, nil
}

func (h *AgentHandlers) HandlePreviewAgentDeletion(ctx context.Context, req *model.PreviewAgentDeletionRequest) (*model.PreviewAgentDeletionResponse, error) {
	preview, err := h.agentService.PreviewAgentDeletion(ctx, subjectActorPTID(ctx), req.GetAgentId())
	if err != nil {
		return nil, toHandlerError(err)
	}
	return preview, nil
}

func (h *AgentHandlers) HandleDeleteAgent(ctx context.Context, req *model.DeleteAgentRequest) (*model.DeleteAgentResponse, error) {
	if err := h.agentService.DeleteAgent(ctx, subjectActorPTID(ctx), req.GetAgentId(), req.GetExpectedScopeHash()); err != nil {
		return nil, toHandlerError(err)
	}
	return &model.DeleteAgentResponse{Success: true}, nil
}

func subjectActorPTID(ctx context.Context) string {
	subject := coreauth.GetSubject(ctx)
	if subject == nil {
		return ""
	}
	return subject.ID
}

// subjectActorID is an alias for subjectActorPTID, retained for V2 call sites.
func subjectActorID(ctx context.Context) string {
	return subjectActorPTID(ctx)
}

func protoAgentVisibilityToDomain(visibility model.AgentVisibility) domain.AgentVisibility {
	if visibility == model.AgentVisibility_AGENT_VISIBILITY_WORKSPACE {
		return domain.AgentVisibilityWorkspace
	}
	return domain.AgentVisibilityPrivate
}
