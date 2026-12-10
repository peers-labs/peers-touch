package service

import (
	"context"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/types/known/timestamppb"
)

// CRUD handlers and original command/tool owners publish the same projection.
func (s *AgentService) PublishAgentObjectEvent(ctx context.Context, eventType domain.EventType, agent *domain.Agent) {
	if s.eventBus == nil || agent == nil {
		return
	}
	_ = s.eventBus.Publish(ctx, domain.DomainEvent{
		EventID: generateID("event"), EventType: string(eventType), OccurredAt: time.Now().UTC(),
		ActorPTID: agent.OwnerActorPTID, AgentID: agent.AgentID, Payload: AgentToProto(agent),
		Metadata: map[string]string{"agent_id": agent.AgentID},
	})
}

// AgentToProto is the original resource projection shared by HTTP and tools.
func AgentToProto(agent *domain.Agent) *model.Agent {
	if agent == nil {
		return nil
	}
	visibility := model.AgentVisibility_AGENT_VISIBILITY_PRIVATE
	if agent.Visibility == domain.AgentVisibilityWorkspace {
		visibility = model.AgentVisibility_AGENT_VISIBILITY_WORKSPACE
	}
	return &model.Agent{
		AgentId: agent.AgentID, Name: agent.Name, Title: agent.Title,
		Description: agent.Description, ProviderId: agent.ProviderID,
		ModelName: agent.ModelName, Effort: agent.Effort, ThinkingMode: string(agent.ThinkingMode),
		Visibility: visibility, OwnerActorPtid: agent.OwnerActorPTID,
		IdentityPrompt: agent.IdentityPrompt, AgentConfigPrompt: agent.AgentConfigPrompt,
		BuiltinKey: agent.BuiltinKey, CoreRevision: agent.CoreRevision,
		ConfigJson: agent.ConfigJSON, Version: agent.Version,
		CreatedAt: timestamppb.New(agent.CreatedAt), UpdatedAt: timestamppb.New(agent.UpdatedAt),
	}
}
