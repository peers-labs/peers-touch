package service

import (
	"context"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/frame/core/logger"
)

func (s *ConversationService) SetEventBus(bus domain.EventBus) {
	s.eventBus = bus
}

// Publish only after the original mutation and its receipt have committed.
// Lost notifications are recovered by the existing directory reconciliation.
func (s *ConversationService) publishConversationChange(ctx context.Context, actor string, conversation *model.Conversation) {
	if s.eventBus == nil || conversation == nil || strings.TrimSpace(actor) == "" ||
		conversation.GetActorPtid() != strings.TrimSpace(actor) {
		return
	}
	if err := s.eventBus.Publish(context.WithoutCancel(ctx), domain.DomainEvent{
		EventID: generateID("event"), EventType: string(domain.EventTypeConversationInvalidated),
		OccurredAt: time.Now().UTC(), ActorPTID: strings.TrimSpace(actor), AgentID: conversation.AgentId,
		Payload:  map[string]any{"conversation_id": conversation.ConversationId, "version": conversation.Version},
		Metadata: map[string]string{"agent_id": conversation.AgentId, "conversation_id": conversation.ConversationId},
	}); err != nil {
		logger.Warnf(ctx, "conversation invalidation publication failed: %v", err)
	}
}
