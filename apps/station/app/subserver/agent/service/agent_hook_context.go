package service

import (
	"context"
	"fmt"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

// Read the original journal against the admitted rule, event and attempt.
// A run ID or a context string alone is not a recoverable source.
func agentHookContextSource(run *persistence.AgentHookRun, config *TurnConfig) error {
	if run.TurnID == "" {
		_, payload, err := checkedAgentSessionHookRun(run)
		if err != nil {
			return err
		}
		if run.ActorPTID != config.ActorID || run.AgentID != config.AgentID ||
			run.ConversationID != config.ConversationID || payload.Event != "SessionStart" ||
			run.EndedAt == nil || run.Sequence != 2 || run.Status != "completed" {
			return hookConflict("session context is outside the original Conversation")
		}
		return nil
	}
	payload := &model.AgentHookPayload{}
	if proto.Unmarshal(run.Payload, payload) != nil ||
		payload.ProtocolVersion != agentHookProtocol ||
		payload.Ptid != config.ActorID || payload.AgentId != config.AgentID ||
		payload.ConversationId != config.ConversationID || payload.SessionId != config.ConversationID ||
		payload.TurnId != config.TurnID || payload.AttemptId != config.AttemptID ||
		payload.Event != run.Event || payload.EventId != run.EventID ||
		!proto.Equal(payload.ExecutionSelection, config.reviewRuntimeSnapshot.GetExecutionSelection()) ||
		run.ActorPTID != payload.Ptid || run.AgentID != payload.AgentId ||
		run.ConversationID != payload.ConversationId || run.SessionID != payload.SessionId ||
		run.TurnID != payload.TurnId || run.AttemptID != payload.AttemptId ||
		run.EndedAt == nil || run.Sequence != 2 {
		return hookConflict("Hook context has no valid original event source")
	}
	for _, rule := range config.reviewRuntimeSnapshot.GetHookSnapshot().GetRules() {
		if rule.HookId != run.HookID || rule.Version != run.HookVersion {
			continue
		}
		body, err := proto.MarshalOptions{Deterministic: true}.Marshal(rule)
		if err != nil || int(run.ActionIndex) >= len(rule.GetDefinition().GetActions()) ||
			run.PayloadHash != hashBytes(append(append(body, 0), run.Payload...)) ||
			run.ID != agentHookActionID(rule, payload, run.ActionIndex) ||
			(!agentHookMatches(rule, payload) && !(run.Status == "not_executed" &&
				run.ErrorCode == "hook_event_unsupported" && strings.HasPrefix(payload.EventId, "unsupported:"))) {
			return hookConflict("Hook context differs from its original rule or payload")
		}
		switch run.Status {
		case "completed", "denied", "failed", "timed_out", "cancelled", "not_executed", "unknown":
			return nil
		}
		break
	}
	return hookConflict("Hook context is outside the admitted rule snapshot")
}

func (s *TurnService) agentHookContextSegments(ctx context.Context, config *TurnConfig) ([]ContextSegment, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	if len(config.reviewRuntimeSnapshot.GetHookSnapshot().GetRules()) == 0 &&
		!db.Migrator().HasTable(&persistence.AgentHookRun{}) {
		return nil, nil
	}
	var runs []persistence.AgentHookRun
	if err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockAgentHookEventTurnTx(tx, config); err != nil {
			return err
		}
		if err := requireSettledAgentSessionStartTx(tx, config); err != nil {
			return err
		}
		if err := tx.Where("actor_ptid = ? AND agent_id = ? AND conversation_id = ? AND "+
			"((turn_id = ? AND attempt_id = ? AND status <> ?) OR "+
			"(turn_id = '' AND attempt_id = '' AND event = ? AND status = ?))",
			config.ActorID, config.AgentID, config.ConversationID, config.TurnID, config.AttemptID,
			"started", "SessionStart", "completed").
			Order("started_at ASC, id ASC").Find(&runs).Error; err != nil {
			return err
		}
		var conversation persistence.Conversation
		if err := tx.Where("id = ? AND actor_ptid = ? AND agent_id = ? AND status <> ?",
			config.ConversationID, config.ActorID, config.AgentID, "deleted").
			First(&conversation).Error; err != nil {
			return hookConflict("closed or unowned Conversation cannot supply Hook context")
		}
		for _, run := range runs {
			if run.NativeInvocationID != "" {
				payload := &model.AgentHookPayload{}
				if proto.Unmarshal(run.Payload, payload) != nil {
					return hookConflict("native Hook context payload is invalid")
				}
				if err := s.verifyNativeHookPayloadTx(tx, config, payload, run.NativeInvocationID); err != nil {
					return err
				}
				continue
			}
			if run.Event != "PostToolUse" && run.Event != "PostToolUseFailure" ||
				run.ErrorCode == "hook_event_unsupported" {
				continue
			}
			payload := &model.AgentHookPayload{}
			if proto.Unmarshal(run.Payload, payload) != nil {
				return hookConflict("post-tool context payload is invalid")
			}
			if err := verifyAgentHookToolResultPayloadTx(tx, config, payload); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		return nil, err
	}
	var segments []ContextSegment
	total := 0
	for index := range runs {
		run := &runs[index]
		if err := agentHookContextSource(run, config); err != nil {
			return nil, err
		}
		outcome, err := agentHookStoredOutcome(run)
		if err != nil {
			return nil, err
		}
		if len(outcome.Reason)+len(outcome.AdditionalContext) > maxAgentHookOutputBytes ||
			(outcome.Decision != "allow" && outcome.Decision != "deny") ||
			(outcome.Decision == "deny" && !agentHookCanBlock(run.Event)) {
			return nil, hookConflict("Hook context contains an invalid original outcome")
		}
		if outcome.AdditionalContext == "" {
			continue
		}
		total += len(outcome.AdditionalContext) + 2
		if total > maxAgentHookOutputBytes {
			return nil, hookConflict("Turn Hook context exceeds its limit")
		}
		segments = append(segments, ContextSegment{
			Type:    model.ContextSegmentType_CONTEXT_SEGMENT_TYPE_POLICY,
			Content: outcome.AdditionalContext, ContentHash: sha256Hex(outcome.AdditionalContext),
			SourceRefs:      []string{fmt.Sprintf("agent-hook:%s:version=%d:run=%s", run.HookID, run.HookVersion, run.ID)},
			EstimatedTokens: estimateTokens(outcome.AdditionalContext),
			Decision:        model.ContextSegmentDecision_CONTEXT_SEGMENT_DECISION_INCLUDED,
			DecisionReason:  "agent_hook_context",
			// Peers projects one request-local system input at the shared
			// Provider boundary. Native initial input consumes the same segments.
			IncludeInSystemPrompt: isNativeCLISnapshot(config.reviewRuntimeSnapshot),
		})
	}
	return segments, nil
}

func (s *TurnService) appendAgentHookContext(ctx context.Context, config *TurnConfig, assembly *PromptAssemblyResult) error {
	segments, err := s.agentHookContextSegments(ctx, config)
	if err != nil {
		return err
	}
	var suffix strings.Builder
	removedTokens := 0
	var retained []ContextSegment
	for _, segment := range assembly.Segments {
		if segment.DecisionReason != "agent_hook_context" {
			retained = append(retained, segment)
			continue
		}
		removedTokens += segment.EstimatedTokens
		if segment.IncludeInSystemPrompt {
			suffix.WriteString("\n\n" + segment.Content)
		}
	}
	systemPrompt := assembly.SystemPrompt
	if suffix.Len() != 0 {
		if !strings.HasSuffix(systemPrompt, suffix.String()) {
			return hookConflict("assembled Hook context no longer matches its original source")
		}
		systemPrompt = strings.TrimSuffix(systemPrompt, suffix.String())
	}
	tokens := assembly.InjectedTokens - removedTokens
	for _, segment := range segments {
		tokens += segment.EstimatedTokens
		if segment.IncludeInSystemPrompt {
			systemPrompt += "\n\n" + segment.Content
		}
	}
	assembly.SystemPrompt = systemPrompt
	assembly.InjectedTokens = tokens
	assembly.Segments = append(retained, segments...)
	return nil
}

// Each new foreground request gets current observations once. Committed
// continuation retries retain the exact already-emitted request instead.
func (s *TurnService) projectAgentHookInput(ctx context.Context, config *TurnConfig, request *ProviderCallRequest) error {
	if config.toolContinuation != nil && config.toolContinuation.ProviderRequestEmitted {
		return nil
	}
	segments, err := s.agentHookContextSegments(ctx, config)
	if err != nil {
		return err
	}
	id := "agent-hook-context:" + config.TurnID + ":" + config.AttemptID
	var content []string
	for _, segment := range segments {
		content = append(content, segment.Content)
		if err := s.upsertContextLedgerSegment(ctx, config.AttemptID, segment); err != nil {
			return err
		}
	}
	messages := make([]domain.Message, 0, len(request.Messages)+1)
	for _, message := range request.Messages {
		if message.MessageID != id {
			messages = append(messages, message)
		}
	}
	if len(content) != 0 {
		// Observations follow the results which produced them. An observation
		// is neither a durable user message nor a second tool result.
		messages = append(messages, domain.Message{MessageID: id, TurnID: config.TurnID,
			Role: domain.MessageRoleSystem, Content: strings.Join(content, "\n\n")})
	}
	request.Messages = messages
	return nil
}
