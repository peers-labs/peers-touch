package service

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
)

const (
	modelSelectionTopic    = "topic"
	modelSelectionDefault  = "account-default"
	modelSelectionExplicit = "explicit"
)

// TurnModelSelection is internal admission evidence. Requests cannot supply
// its source. The original Turn owns the exact selection after admission.
type TurnModelSelection struct {
	ProviderID string
	ModelID    string
	Source     string
}

func (selection *TurnModelSelection) validate() error {
	if selection == nil || selection.ProviderID == "" || selection.ModelID == "" ||
		(selection.Source != modelSelectionTopic && selection.Source != modelSelectionDefault &&
			selection.Source != modelSelectionExplicit) {
		return invalidModelSelection("turn admission has no verified model selection", nil)
	}
	return nil
}

func invalidModelSelection(message string, cause error) error {
	return errcode.New(errcode.AgentInvalidSourceState, http.StatusConflict, message, cause)
}

// Read the existing Topic/default owners without replacing a partial override
// or an unavailable selected tuple with an arbitrary catalog model.
func currentTurnModelSelectionTx(tx *gorm.DB, actorID, agentID, conversationID string) (*TurnModelSelection, error) {
	if conversationID != "" {
		var topic persistence.Conversation
		err := tx.Where("id = ? AND actor_ptid = ? AND agent_id = ?",
			conversationID, actorID, agentID).First(&topic).Error
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, admissionInternal("read Topic model selection", err)
		}
		if err == nil {
			provider, modelID := strings.TrimSpace(topic.ProviderID), ""
			if topic.ModelName != nil {
				modelID = strings.TrimSpace(*topic.ModelName)
			}
			if provider != "" || modelID != "" {
				selection := &TurnModelSelection{provider, modelID, modelSelectionTopic}
				return selection, selection.validate()
			}
		}
	}
	var row persistence.AgentRuntimeDefault
	if err := tx.Where("actor_ptid = ?", actorID).First(&row).Error; err != nil {
		return nil, invalidModelSelection("account default is unavailable; select a Provider and model in Settings", err)
	}
	selection := &TurnModelSelection{
		ProviderID: strings.TrimSpace(row.DefaultProviderID), ModelID: strings.TrimSpace(row.DefaultModelID),
		Source: modelSelectionDefault,
	}
	return selection, selection.validate()
}

func (s *TurnService) resolveTurnModelSelection(ctx context.Context, db *gorm.DB, config *TurnConfig) error {
	if config.ExistingTurnID != "" {
		// Revision admission supplies a Turn and new attempt, not a caller
		// model tuple. Restore identity from the original verified attempt;
		// normal runtime admission still revalidates current authority.
		var source persistence.TurnAttempt
		if config.TurnID != config.ExistingTurnID {
			return invalidModelSelection("retry does not identify its original Turn", nil)
		}
		if err := db.WithContext(ctx).Table("agent_turn_attempts AS attempts").Select("attempts.*").
			Joins("JOIN agent_turns AS turns ON turns.id = attempts.turn_id").
			Joins("JOIN agent_conversations AS topics ON topics.id = turns.conversation_id").
			Where("attempts.turn_id = ? AND attempts.id <> ? AND attempts.runtime_snapshot IS NOT NULL AND turns.conversation_id = ? AND turns.agent_id = ? AND topics.actor_ptid = ? AND topics.agent_id = ?",
				config.ExistingTurnID, config.AttemptID, config.ConversationID, config.AgentID, config.ActorID, config.AgentID).
			Order("attempts.attempt_index DESC").First(&source).Error; err != nil {
			return invalidModelSelection("owned original retry attempt is unavailable", err)
		}
		snapshot, err := checkedAttemptRuntimeSnapshot(&source)
		if err != nil {
			return err
		}
		provider, modelID := snapshot.GetProviderId(), snapshot.GetModelId()
		if provider == "" || modelID == "" ||
			(config.Provider != "" && config.Provider != provider) ||
			(config.Model != "" && config.Model != modelID) {
			return invalidModelSelection("retry model identity differs from its original attempt", nil)
		}
		config.Provider, config.Model = provider, modelID
		return nil
	}
	// Evaluation carries its pinned runtime authority.
	if config.PinnedRuntimeSnapshot != nil {
		return nil
	}
	if config.PrecreatedTurnID != "" {
		var turn persistence.AgentTurn
		if err := db.WithContext(ctx).Table("agent_turns AS turns").Select("turns.*").
			Joins("JOIN agent_conversations AS topics ON topics.id = turns.conversation_id").
			Where("turns.id = ? AND turns.conversation_id = ? AND turns.agent_id = ? AND topics.actor_ptid = ?",
				config.PrecreatedTurnID, config.ConversationID, config.AgentID, config.ActorID).
			First(&turn).Error; err != nil {
			return invalidModelSelection("owned admitted Turn is unavailable", err)
		}
		if turn.AdmittedSelectionSource != "" || turn.AdmittedProviderID != "" || turn.AdmittedModelID != "" {
			selection := &TurnModelSelection{turn.AdmittedProviderID, turn.AdmittedModelID, turn.AdmittedSelectionSource}
			if err := selection.validate(); err != nil {
				return err
			}
			config.Provider, config.Model, config.modelSelectionSource = selection.ProviderID, selection.ModelID, selection.Source
			return nil
		}
		// Legacy Turns retain strict runtime binding reconciliation.
	}
	provider, modelID := strings.TrimSpace(config.Provider), strings.TrimSpace(config.Model)
	if (provider == "") != (modelID == "") {
		return invalidModelSelection("Provider and model must be selected together", nil)
	}
	current, err := currentTurnModelSelectionTx(db.WithContext(ctx), config.ActorID, config.AgentID, config.ConversationID)
	if provider == "" {
		if err != nil {
			return err
		}
		config.Provider, config.Model, config.modelSelectionSource = current.ProviderID, current.ModelID, current.Source
		return nil
	}
	config.Provider, config.Model, config.modelSelectionSource = provider, modelID, modelSelectionExplicit
	if err == nil && current.ProviderID == provider && current.ModelID == modelID {
		config.modelSelectionSource = current.Source
	}
	return nil
}

func validateSelectionAtAdmissionTx(tx *gorm.DB, actorID string, request *model.ExecuteTurnRequest, selection *TurnModelSelection) error {
	if err := selection.validate(); err != nil {
		return err
	}
	if selection.Source == modelSelectionExplicit {
		return nil
	}
	current, err := currentTurnModelSelectionTx(tx, actorID, request.GetAgentId(), request.GetConversationId())
	if err != nil {
		return err
	}
	if *current != *selection {
		return invalidModelSelection("Topic or account model selection changed before admission; submit again", nil)
	}
	return nil
}

func verifyQueuedModelSelectionTx(tx *gorm.DB, actorID string, entry *persistence.TurnQueueEntry, request *model.ExecuteTurnRequest) error {
	if request.GetProvider() == "" || request.GetModel() == "" {
		return invalidModelSelection("queued request has no frozen model selection; preserve it and submit a new request", nil)
	}
	if entry.AdmittedTurnID == "" {
		// The exact tuple in an original legacy queue payload remains evidence.
		return nil
	}
	var turn persistence.AgentTurn
	if err := tx.Table("agent_turns AS turns").Select("turns.*").
		Joins("JOIN agent_conversations AS topics ON topics.id = turns.conversation_id").
		Where("turns.id = ? AND turns.conversation_id = ? AND turns.agent_id = ? AND topics.actor_ptid = ?",
			entry.AdmittedTurnID, entry.ConversationID, entry.AgentID, actorID).First(&turn).Error; err != nil {
		return invalidModelSelection("queued request has no owned Turn", err)
	}
	if turn.AdmissionPayloadHash != entry.AdmissionPayloadHash ||
		(turn.AdmittedSelectionSource != "" &&
			(turn.AdmittedProviderID != request.GetProvider() || turn.AdmittedModelID != request.GetModel())) {
		return invalidModelSelection("queued model selection does not match its admitted Turn", nil)
	}
	return nil
}
