package service

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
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
	Kind       model.ExecutionSelectionKind
	RecordID   string
	TargetID   string
}

func (selection *TurnModelSelection) validate() error {
	if selection == nil ||
		(selection.Source != modelSelectionTopic && selection.Source != modelSelectionDefault &&
			selection.Source != modelSelectionExplicit) {
		return invalidModelSelection("turn admission has no verified model selection", nil)
	}
	if execution := selection.execution(); execution != nil {
		return ValidateExecutionSelection(execution)
	}
	if selection.ProviderID == "" || selection.ModelID == "" {
		return invalidModelSelection("turn admission has no verified model selection", nil)
	}
	return nil
}

func (selection *TurnModelSelection) execution() *model.ExecutionSelection {
	if selection == nil || selection.Kind == model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_UNSPECIFIED {
		return nil
	}
	return &model.ExecutionSelection{
		Kind: selection.Kind, RecordId: selection.RecordID, TargetId: selection.TargetID, ModelId: selection.ModelID,
	}
}

func (selection *TurnModelSelection) setExecution(execution *model.ExecutionSelection) {
	if execution == nil {
		return
	}
	selection.Kind, selection.RecordID, selection.TargetID = execution.Kind, execution.RecordId, execution.TargetId
	selection.ModelID = execution.ModelId
}

func selectionFromConfig(config *TurnConfig) *TurnModelSelection {
	selection := &TurnModelSelection{ProviderID: config.Provider, ModelID: config.Model, Source: config.modelSelectionSource}
	selection.setExecution(config.ExecutionSelection)
	return selection
}

func storedTurnSelection(providerID, modelID, source string, encoded []byte) (*TurnModelSelection, error) {
	execution, err := persistence.UnmarshalExecutionSelection(encoded)
	if err != nil {
		return nil, invalidModelSelection("stored execution selection is invalid", err)
	}
	selection := &TurnModelSelection{ProviderID: providerID, ModelID: modelID, Source: source}
	selection.setExecution(execution)
	return selection, selection.validate()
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
			if provider != "" || modelID != "" || len(topic.ExecutionSelection) != 0 {
				return storedTurnSelection(provider, modelID, modelSelectionTopic, topic.ExecutionSelection)
			}
		}
	}
	var row persistence.AgentRuntimeDefault
	if err := tx.Where("actor_ptid = ?", actorID).First(&row).Error; err != nil {
		return nil, invalidModelSelection("account default is unavailable; select a Provider and model in Settings", err)
	}
	providerID := strings.TrimSpace(row.DefaultProviderID)
	if len(row.ExecutionSelection) != 0 {
		providerID = ""
	}
	return storedTurnSelection(providerID, strings.TrimSpace(row.DefaultModelID),
		modelSelectionDefault, row.ExecutionSelection)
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
		// Native CLI may delegate model choice to its frozen Provider default.
		if provider == "" || (modelID == "" && !isNativeCLISnapshot(snapshot)) ||
			(config.Provider != "" && config.Provider != provider) ||
			(config.Model != "" && config.Model != modelID) {
			return invalidModelSelection("retry model identity differs from its original attempt", nil)
		}
		config.Provider, config.Model = provider, modelID
		if config.ExecutionSelection != nil && !proto.Equal(config.ExecutionSelection, snapshot.GetExecutionSelection()) {
			return invalidModelSelection("retry execution identity differs from its original attempt", nil)
		}
		config.ExecutionSelection = cloneExecutionSelection(snapshot.GetExecutionSelection())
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
		if turn.AdmittedSelectionSource != "" || turn.AdmittedProviderID != "" || turn.AdmittedModelID != "" ||
			len(turn.AdmittedExecutionSelection) != 0 {
			selection, err := storedTurnSelection(turn.AdmittedProviderID, turn.AdmittedModelID,
				turn.AdmittedSelectionSource, turn.AdmittedExecutionSelection)
			if err != nil {
				return err
			}
			if config.ExecutionSelection != nil && !proto.Equal(config.ExecutionSelection, selection.execution()) {
				return invalidModelSelection("execution selection differs from its admitted Turn", nil)
			}
			config.Provider, config.Model, config.modelSelectionSource = selection.ProviderID, selection.ModelID, selection.Source
			config.ExecutionSelection = selection.execution()
			return nil
		}
		// Legacy Turns retain strict runtime binding reconciliation.
	}
	provider, modelID := strings.TrimSpace(config.Provider), strings.TrimSpace(config.Model)
	if config.ExecutionSelection == nil && (provider == "") != (modelID == "") {
		return invalidModelSelection("Provider and model must be selected together", nil)
	}
	current, err := currentTurnModelSelectionTx(db.WithContext(ctx), config.ActorID, config.AgentID, config.ConversationID)
	if config.ExecutionSelection != nil {
		if err := ValidateExecutionSelection(config.ExecutionSelection); err != nil {
			return err
		}
		config.modelSelectionSource = modelSelectionExplicit
		if err == nil && proto.Equal(current.execution(), config.ExecutionSelection) {
			config.modelSelectionSource = current.Source
		}
		return nil
	}
	if provider == "" {
		if err != nil {
			return err
		}
		config.Provider, config.Model, config.modelSelectionSource = current.ProviderID, current.ModelID, current.Source
		config.ExecutionSelection = current.execution()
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
	if selection.Source != modelSelectionExplicit {
		current, err := currentTurnModelSelectionTx(tx, actorID, request.GetAgentId(), request.GetConversationId())
		if err != nil {
			return err
		}
		matches := current.Source == selection.Source &&
			current.ProviderID == selection.ProviderID && current.ModelID == selection.ModelID
		if current.execution() != nil {
			matches = current.Source == selection.Source && proto.Equal(current.execution(), selection.execution())
		}
		if !matches {
			return invalidModelSelection("Topic or account model selection changed before admission; submit again", nil)
		}
	}
	if execution := selection.execution(); execution != nil {
		// Reuse Provider authority with this transaction's DB. A name, grant
		// or owner change after preflight cannot substitute another record.
		providers := &ProviderConfigService{db: tx}
		provider, err := providers.ResolveExecutionSelection(tx.Statement.Context, actorID, execution)
		if err != nil {
			return err
		}
		if provider.Name != selection.ProviderID {
			return invalidModelSelection("execution record differs from its admitted Provider projection", nil)
		}
	}
	return nil
}

func verifyQueuedModelSelectionTx(tx *gorm.DB, actorID string, entry *persistence.TurnQueueEntry, request *model.ExecuteTurnRequest) error {
	if request.GetExecutionSelection() != nil {
		if err := ValidateExecutionSelection(request.GetExecutionSelection()); err != nil {
			return err
		}
	}
	if request.GetProvider() == "" || (request.GetModel() == "" && request.GetExecutionSelection() == nil) {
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
	execution, err := persistence.UnmarshalExecutionSelection(turn.AdmittedExecutionSelection)
	if err != nil || !proto.Equal(execution, request.GetExecutionSelection()) {
		return invalidModelSelection("queued execution identity does not match its admitted Turn", err)
	}
	return nil
}
