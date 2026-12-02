package service

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func directProviderConnectionFingerprint(
	provider *persistence.AgentProvider,
	catalogModel *catalog.CatalogModel,
	databaseModel *persistence.AgentModel,
	capabilities *model.RuntimeCapabilitySnapshot,
) (string, error) {
	if provider == nil || provider.ID == "" ||
		provider.RuntimeKind != "http" || provider.BackendProviderID != "" {
		return "", nil
	}
	if err := providerOwner(provider).Validate(); err != nil {
		return "", err
	}
	facts := portableRuntimeCapabilities(capabilities, false)
	delete(facts, "provenance")
	// Only the effective HTTP endpoint enters the fingerprint. Raw Config
	// and KeyVaults may contain secrets and are never serialized here.
	payload := map[string]interface{}{
		"provider": map[string]interface{}{
			"recordId": provider.ID, "owner": providerOwner(provider),
			"id": provider.Name, "baseUrl": effectiveHTTPProviderBaseURL(provider),
			"protocol": provider.Protocol, "runtimeKind": provider.RuntimeKind,
		},
		"capabilities": facts,
	}
	if catalogModel != nil {
		payload["catalogModel"] = catalogModel
	}
	if databaseModel != nil {
		payload["databaseModel"] = map[string]interface{}{
			"recordId": databaseModel.ID, "scope": databaseModel.Scope,
			"ownerPtid": databaseModel.ActorPTID, "providerId": databaseModel.ProviderID,
			"modelId": databaseModel.ModelID, "version": databaseModel.Version,
			"enabled": databaseModel.Enabled, "capabilities": databaseModel.CapabilitiesJSON,
			"contextWindow": databaseModel.ContextWindow,
		}
	}
	return canonicalJSONHash(payload)
}

func runtimeTupleResolutionExists(err error) (bool, error) {
	if err == nil {
		return true, nil
	}
	var rejection *errcode.BizError
	if errors.As(err, &rejection) && (rejection.HTTPStatus == http.StatusForbidden ||
		rejection.HTTPStatus == http.StatusNotFound ||
		rejection.Code == errcode.AgentInvalidRequest) {
		return false, nil
	}
	// Credentials, adapter availability, and internal lookup failures do
	// not prove that the bound identity was retired.
	return false, err
}

func checkedAttemptRuntimeSnapshot(attempt *persistence.TurnAttempt) (*model.RuntimeSnapshot, error) {
	snapshot, err := persistence.UnmarshalRuntimeSnapshot(attempt.RuntimeSnapshot)
	if err == nil {
		var hash string
		hash, err = runtimeSnapshotHash(snapshot)
		if err == nil && attempt.RuntimeSnapshotHash != "" && attempt.RuntimeSnapshotHash == hash {
			return snapshot, nil
		}
	}
	return nil, errcode.New(errcode.AgentInvalidSourceState, http.StatusConflict,
		"persisted runtime attempt failed integrity validation", err)
}

func runtimeSnapshotMatchesBinding(snapshot *model.RuntimeSnapshot, binding *model.ConversationRuntimeBinding) (bool, error) {
	configHash, err := canonicalJSONHash(map[string]interface{}{
		"agentConfigVersion":    snapshot.GetAgentConfigVersion(),
		"providerConfigVersion": snapshot.GetProviderConfigVersion(),
	})
	if err != nil {
		return false, err
	}
	capabilityHash, err := runtimeCapabilitySnapshotHash(snapshot.GetCapabilities())
	if err != nil {
		return false, err
	}
	return binding.GetRuntimeKind() == snapshot.GetRuntimeKind() &&
		binding.GetProviderId() == snapshot.GetProviderId() &&
		binding.GetModelId() == snapshot.GetModelId() &&
		binding.GetRuntimeProfileId() == snapshot.GetRuntimeProfileId() &&
		binding.GetExternalSessionId() == snapshot.GetExternalSessionId() &&
		binding.GetExternalSessionEpoch() == snapshot.GetExternalSessionEpoch() &&
		binding.GetConfigSnapshotHash() == configHash &&
		binding.GetCapabilitySnapshotHash() == capabilityHash, nil
}

// A rebind leaves history intact. Find the newest verified source of the
// current binding instead of anchoring every admission to the oldest attempt.
func loadBoundRuntimeSnapshotTx(tx *gorm.DB, conversationID string, binding *model.ConversationRuntimeBinding) (
	*persistence.TurnAttempt, *model.RuntimeSnapshot, error,
) {
	var attempts []persistence.TurnAttempt
	if err := tx.Table("agent_turn_attempts AS attempts").Select("attempts.*").
		Joins("JOIN agent_turns AS turns ON turns.id = attempts.turn_id").
		Where("turns.conversation_id = ? AND attempts.runtime_snapshot IS NOT NULL", conversationID).
		Order("attempts.started_at DESC, attempts.attempt_index DESC, attempts.id DESC").
		Find(&attempts).Error; err != nil {
		return nil, nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
			"load bound runtime snapshot sources", err)
	}
	for index := range attempts {
		snapshot, err := checkedAttemptRuntimeSnapshot(&attempts[index])
		if err != nil {
			return nil, nil, err
		}
		matches, err := runtimeSnapshotMatchesBinding(snapshot, binding)
		if err != nil {
			return nil, nil, err
		}
		if matches {
			return &attempts[index], snapshot, nil
		}
		matches, err = runtimeSnapshotPrecedesCommittedResetTx(tx, conversationID, snapshot, binding)
		if err != nil {
			return nil, nil, err
		}
		if matches {
			return &attempts[index], snapshot, nil
		}
	}
	return nil, nil, errcode.New(errcode.AgentInvalidSourceState, http.StatusConflict,
		"conversation runtime binding has no matching persisted source snapshot", nil)
}

// The external-runtime owner advances epochs through a committed reset before
// the first attempt in the new epoch exists. Accept that source only through
// its original durable reset fence; a changed epoch alone is insufficient.
func runtimeSnapshotPrecedesCommittedResetTx(tx *gorm.DB, conversationID string,
	snapshot *model.RuntimeSnapshot, binding *model.ConversationRuntimeBinding) (bool, error) {
	if binding.GetRuntimeKind() != model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT ||
		binding.GetState() != model.ExternalRuntimeBindingState_EXTERNAL_RUNTIME_BINDING_STATE_READY ||
		binding.GetExternalSessionId() != "" ||
		binding.GetExternalSessionEpoch() <= snapshot.GetExternalSessionEpoch() ||
		!tx.Migrator().HasTable(&persistence.ExternalRuntimeResetCommand{}) {
		return false, nil
	}
	priorBinding := proto.Clone(binding).(*model.ConversationRuntimeBinding)
	priorBinding.ExternalSessionId = snapshot.GetExternalSessionId()
	priorBinding.ExternalSessionEpoch = snapshot.GetExternalSessionEpoch()
	matches, err := runtimeSnapshotMatchesBinding(snapshot, priorBinding)
	if err != nil || !matches {
		return false, err
	}
	var commands []persistence.ExternalRuntimeResetCommand
	if err := tx.Where("conversation_id = ? AND old_session_epoch >= ? AND old_session_epoch < ? AND state = ?",
		conversationID, snapshot.GetExternalSessionEpoch(), binding.GetExternalSessionEpoch(),
		persistence.ExternalRuntimeResetCommitted).Order("old_session_epoch ASC").
		Find(&commands).Error; err != nil {
		return false, err
	}
	epoch, sessionID, owner := snapshot.GetExternalSessionEpoch(), snapshot.GetExternalSessionId(), ""
	for _, command := range commands {
		if command.OldSessionEpoch != epoch || command.OldSessionID != sessionID ||
			(owner != "" && command.Ptid != owner) {
			return false, nil
		}
		epoch, sessionID, owner = epoch+1, "", command.Ptid
	}
	if epoch != binding.GetExternalSessionEpoch() || owner == "" {
		return false, nil
	}
	home, err := externalruntime.RuntimeHomeRef(owner, conversationID, binding.GetExternalSessionEpoch())
	return err == nil && home == binding.GetRuntimeHomeRef(), err
}

func runtimeRetryBehaviorHash(snapshot *model.RuntimeSnapshot) (string, error) {
	payload := portableRuntimeSnapshot(snapshot)
	facts := portableRuntimeCapabilities(snapshot.GetCapabilities(), false)
	delete(facts, "provenance")
	payload["capabilities"] = facts
	delete(payload, "providerConfigVersion")
	return canonicalJSONHash(payload)
}

func safeOriginalCredentialRenewalTx(
	tx *gorm.DB, config *TurnConfig, source *persistence.TurnAttempt,
	original, candidate *model.RuntimeSnapshot, fingerprint string,
) (bool, error) {
	if config.ExistingTurnID == "" || config.TurnID != config.ExistingTurnID ||
		source.TurnID != config.ExistingTurnID || source.Status != "failed" ||
		source.ID == config.AttemptID || fingerprint == "" ||
		fingerprint != source.ProviderConnectionFingerprint ||
		original.GetRuntimeKind() != model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL ||
		original.GetProviderConfigVersion() == candidate.GetProviderConfigVersion() {
		return false, nil
	}
	before, err := runtimeRetryBehaviorHash(original)
	if err != nil {
		return false, err
	}
	after, err := runtimeRetryBehaviorHash(candidate)
	if err != nil || before != after {
		return false, err
	}
	var toolCount int64
	if err := tx.Model(&persistence.ToolCall{}).
		Where("turn_id = ?", config.ExistingTurnID).Count(&toolCount).Error; err != nil {
		return false, err
	}
	return toolCount == 0, nil
}

func (s *TurnService) reconcileRuntimeAdmissionTx(
	ctx context.Context, tx *gorm.DB, config *TurnConfig,
	binding *model.ConversationRuntimeBinding, candidate *model.RuntimeSnapshot, fingerprint string,
) (*model.RuntimeSnapshot, *model.ConversationRuntimeBinding, error) {
	boundAttempt, bound, err := loadBoundRuntimeSnapshotTx(tx, config.ConversationID, binding)
	if err != nil {
		return nil, nil, err
	}
	safeRenewal := false
	if config.ExistingTurnID != "" {
		var source persistence.TurnAttempt
		err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("turn_id = ? AND id <> ? AND runtime_snapshot IS NOT NULL", config.ExistingTurnID, config.AttemptID).
			Order("attempt_index DESC").First(&source).Error
		if err != nil || config.TurnID != config.ExistingTurnID {
			return nil, nil, errcode.New(errcode.AgentInvalidSourceState, http.StatusConflict,
				"original retry source attempt is unavailable", err)
		}
		original, err := checkedAttemptRuntimeSnapshot(&source)
		if err != nil {
			return nil, nil, err
		}
		if original.GetRuntimeKind() == model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL {
			before, beforeErr := runtimeRetryBehaviorHash(original)
			after, afterErr := runtimeRetryBehaviorHash(candidate)
			if beforeErr != nil || afterErr != nil {
				return nil, nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
					"compare original retry runtime behavior", errors.Join(beforeErr, afterErr))
			}
			if before != after || (source.ProviderConnectionFingerprint != "" &&
				source.ProviderConnectionFingerprint != fingerprint) {
				return nil, nil, errcode.New(errcode.AgentVersionConflict, http.StatusConflict,
					"original retry runtime behavior changed", nil)
			}
		}
		if original.GetProviderConfigVersion() != candidate.GetProviderConfigVersion() {
			safeRenewal, err = safeOriginalCredentialRenewalTx(tx, config, &source, original, candidate, fingerprint)
			if err != nil {
				return nil, nil, err
			}
			if !safeRenewal {
				return nil, nil, errcode.New(errcode.AgentVersionConflict, http.StatusConflict,
					"original turn cannot retry across changed provider authority", nil)
			}
		}
	}
	if safeRenewal {
		before, err := runtimeRetryBehaviorHash(bound)
		if err != nil {
			return nil, nil, err
		}
		after, err := runtimeRetryBehaviorHash(candidate)
		if err != nil {
			return nil, nil, err
		}
		if before != after || boundAttempt.ProviderConnectionFingerprint != fingerprint {
			return nil, nil, errcode.New(errcode.AgentVersionConflict, http.StatusConflict,
				"credential repair conflicts with the current conversation binding", nil)
		}
		// Keep current resolver provenance so the next strict dispatch
		// validates against the new credential revision.
		renewed, err := newConversationRuntimeBinding(candidate, config.ActorID, config.ConversationID, time.Now().UTC())
		return candidate, renewed, err
	}
	advance, err := directSelectionAdvancesBindingTx(tx, config, bound, candidate)
	if err != nil {
		return nil, nil, err
	}
	if advance {
		next, err := newConversationRuntimeBinding(candidate, config.ActorID, config.ConversationID, time.Now().UTC())
		return candidate, next, err
	}
	snapshot, err := s.reconcileBoundRuntimeSnapshot(
		ctx, config.ActorID, binding, bound, candidate,
	)
	return snapshot, nil, err
}

func directSelectionAdvancesBindingTx(tx *gorm.DB, config *TurnConfig, bound, candidate *model.RuntimeSnapshot) (bool, error) {
	if config.ExistingTurnID != "" || config.PrecreatedTurnID == "" ||
		config.PrecreatedTurnID != config.TurnID ||
		bound.GetRuntimeKind() != model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL ||
		candidate.GetRuntimeKind() != model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL ||
		bound.GetAgentConfigVersion() != candidate.GetAgentConfigVersion() ||
		bound.GetThinkingMode() != candidate.GetThinkingMode() ||
		bound.GetRuntimeProfileId() != candidate.GetRuntimeProfileId() ||
		(bound.GetProviderId() == candidate.GetProviderId() &&
			bound.GetProviderConfigVersion() != candidate.GetProviderConfigVersion()) ||
		candidate.GetExternalSessionId() != "" || candidate.GetExternalSessionEpoch() != 0 ||
		(bound.GetProviderId() == candidate.GetProviderId() && bound.GetModelId() == candidate.GetModelId()) {
		return false, nil
	}
	var turn persistence.AgentTurn
	if err := tx.Table("agent_turns AS turns").Select("turns.*").
		Joins("JOIN agent_conversations AS topics ON topics.id = turns.conversation_id").
		Where("turns.id = ? AND turns.conversation_id = ? AND turns.agent_id = ? AND topics.actor_ptid = ?",
			config.TurnID, config.ConversationID, config.AgentID, config.ActorID).First(&turn).Error; err != nil {
		return false, invalidModelSelection("model switch has no owned admitted Turn", err)
	}
	if turn.AdmissionPayloadHash == "" || turn.AdmittedProviderID != candidate.GetProviderId() ||
		turn.AdmittedModelID != candidate.GetModelId() {
		return false, nil
	}
	if turn.AdmittedSelectionSource == modelSelectionTopic || turn.AdmittedSelectionSource == modelSelectionDefault {
		return true, nil
	}
	// A queued request keeps its own exact admitted tuple even if the Topic or
	// default changed before promotion. Caller tuple hints alone are insufficient.
	var entry persistence.TurnQueueEntry
	err := tx.Where("admitted_turn_id = ? AND conversation_id = ? AND ptid = ? AND status = ?",
		turn.ID, config.ConversationID, config.ActorID, queueStatusAdmitted).First(&entry).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	var request model.ExecuteTurnRequest
	if err := proto.Unmarshal(entry.RequestPayload, &request); err != nil {
		return false, invalidModelSelection("model switch queue payload is invalid", err)
	}
	if err := verifyQueuedModelSelectionTx(tx, config.ActorID, &entry, &request); err != nil {
		return false, err
	}
	return request.GetProvider() == candidate.GetProviderId() && request.GetModel() == candidate.GetModelId(), nil
}
