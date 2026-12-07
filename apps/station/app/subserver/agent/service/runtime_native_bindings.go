package service

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const nativeLegacySourceUnavailable = "NATIVE_LEGACY_SOURCE_UNAVAILABLE"

// MigrateNativeRuntimeBindings extends the original Conversation binding only.
// An unverifiable singleton keeps its tuple and files, with an explicit refusal.
// It never rewrites historical attempts or resolves a same-named Provider.
func MigrateNativeRuntimeBindings(db *gorm.DB) error {
	if db == nil {
		return errors.New("native binding migration requires a database")
	}
	if !db.Migrator().HasTable(&persistence.Conversation{}) ||
		!db.Migrator().HasTable(&persistence.TurnAttempt{}) {
		return nil
	}
	lastID := ""
	for {
		var rows []persistence.Conversation
		if err := db.Select("id").Where("id > ? AND runtime_binding IS NOT NULL AND status <> ?", lastID, "deleted").
			Order("id ASC").Limit(128).Find(&rows).Error; err != nil {
			return err
		}
		if len(rows) == 0 {
			return nil
		}
		for _, row := range rows {
			if err := db.Transaction(func(tx *gorm.DB) error {
				var current persistence.Conversation
				if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&current, "id = ?", row.ID).Error; err != nil {
					return err
				}
				if current.Status == "deleted" {
					return nil
				}
				binding, err := persistence.UnmarshalConversationRuntimeBinding(current.RuntimeBinding)
				if err != nil {
					return err
				}
				if !isNativeCLISelection(binding.GetExecutionSelection()) || len(binding.GetNativeBindings()) != 0 ||
					binding.GetLastErrorCode() == nativeLegacySourceUnavailable {
					return nil
				}
				if binding.State == model.ExternalRuntimeBindingState_EXTERNAL_RUNTIME_BINDING_STATE_RESET_PREPARED ||
					binding.State == model.ExternalRuntimeBindingState_EXTERNAL_RUNTIME_BINDING_STATE_CLEANUP_FAILED {
					return nil // Its existing durable reset/deletion owns the fence.
				}
				original := proto.Clone(binding).(*model.ConversationRuntimeBinding)
				attempt, snapshot, sourceErr := loadBoundRuntimeSnapshotTx(tx, current.ID, binding)
				if sourceErr == nil {
					sourceErr = installNativeBindingSnapshot(binding, snapshot, attempt.ID)
				}
				if sourceErr == nil {
					sourceErr = verifyNativeBindingSourceTx(tx, &TurnConfig{
						ActorID: current.ActorPTID, AgentID: current.AgentID, ConversationID: current.ID,
					}, binding.NativeBindings[0])
				}
				if sourceErr != nil {
					var business *errcode.BizError
					if errors.As(sourceErr, &business) && business.Code == errcode.AgentInternal {
						return sourceErr
					}
					binding = original
					binding.State = model.ExternalRuntimeBindingState_EXTERNAL_RUNTIME_BINDING_STATE_RESUME_UNAVAILABLE
					binding.LastErrorCode = nativeLegacySourceUnavailable
					binding.UpdatedAt = timestamppb.Now()
				}
				encoded, err := persistence.MarshalConversationRuntimeBinding(binding)
				if err != nil {
					return err
				}
				result := tx.Model(&current).Where("runtime_binding = ?", current.RuntimeBinding).
					Updates(map[string]any{"runtime_binding": encoded})
				if result.Error != nil {
					return result.Error
				}
				if result.RowsAffected != 1 {
					return fmt.Errorf("native binding changed during migration")
				}
				return nil
			}); err != nil {
				return err
			}
		}
		lastID = rows[len(rows)-1].ID
	}
}

func nativeBindingKey(snapshot *model.RuntimeSnapshot) (string, error) {
	selection := snapshot.GetExecutionSelection()
	if !isNativeCLISnapshot(snapshot) || ValidateExecutionSelection(selection) != nil ||
		selection.GetRecordId() != snapshot.GetProviderRecordId() ||
		snapshot.GetProviderConfigVersion() == "" {
		return "", invalidModelSelection("native binding requires its original record, target and configuration", nil)
	}
	return canonicalJSONHash(map[string]string{
		"record": selection.GetRecordId(), "target": selection.GetTargetId(),
		"configuration": snapshot.GetProviderConfigVersion(),
	})
}

func nativeBindingSlot(binding *model.ConversationRuntimeBinding, key string) *model.ConversationNativeRuntimeBinding {
	for _, slot := range binding.GetNativeBindings() {
		if slot.GetBindingKey() == key {
			return slot
		}
	}
	return nil
}

func projectNativeBinding(slot *model.ConversationNativeRuntimeBinding) (*model.ConversationRuntimeBinding, error) {
	snapshot := slot.GetRuntimeSnapshot()
	binding, err := runtimeBindingProjection(snapshot, time.Now().UTC())
	if err != nil {
		return nil, err
	}
	binding.ExternalSessionId = snapshot.GetExternalSessionId()
	binding.RuntimeHomeRef = slot.GetRuntimeHomeRef()
	binding.State = slot.GetState()
	binding.LastErrorCode = slot.GetLastErrorCode()
	binding.BoundAt, binding.UpdatedAt = slot.GetBoundAt(), slot.GetUpdatedAt()
	return binding, nil
}

func validateNativeBindingProjection(binding *model.ConversationRuntimeBinding) error {
	if binding.GetActiveNativeBindingKey() == "" {
		if len(binding.GetNativeBindings()) > 0 && isNativeCLISelection(binding.GetExecutionSelection()) {
			return invalidModelSelection("current native runtime has no activated slot", nil)
		}
		return nil
	}
	slot := nativeBindingSlot(binding, binding.GetActiveNativeBindingKey())
	key, err := nativeBindingKey(slot.GetRuntimeSnapshot())
	if err != nil || key != binding.GetActiveNativeBindingKey() {
		return invalidModelSelection("native slot does not match its original configuration key", err)
	}
	projected, err := projectNativeBinding(slot)
	if err != nil {
		return err
	}
	if binding.GetRuntimeKind() != projected.GetRuntimeKind() ||
		binding.GetProviderId() != projected.GetProviderId() ||
		binding.GetModelId() != projected.GetModelId() ||
		binding.GetCapabilitySnapshotHash() != projected.GetCapabilitySnapshotHash() ||
		binding.GetConfigSnapshotHash() != projected.GetConfigSnapshotHash() ||
		binding.GetState() != projected.GetState() ||
		validateExternalBindingTuple(binding, bindingTuple(projected)) != nil {
		return invalidModelSelection("current native runtime projection differs from its owned slot", nil)
	}
	return nil
}

// The current scalar tuple is a projection. Every write to an activated
// native tuple updates its original slot in the same Conversation transaction.
func syncActiveNativeBinding(binding *model.ConversationRuntimeBinding) error {
	key := binding.GetActiveNativeBindingKey()
	if key == "" {
		return nil
	}
	slot := nativeBindingSlot(binding, key)
	if slot == nil || slot.GetRuntimeSnapshot() == nil {
		return invalidModelSelection("current native binding has no owned slot", nil)
	}
	snapshot := slot.RuntimeSnapshot
	if !proto.Equal(binding.GetExecutionSelection(), snapshot.GetExecutionSelection()) ||
		binding.GetRuntimeProfileId() != snapshot.GetRuntimeProfileId() {
		return invalidModelSelection("current native projection differs from its slot", nil)
	}
	snapshot.ExternalSessionId = binding.GetExternalSessionId()
	snapshot.ExternalSessionEpoch = binding.GetExternalSessionEpoch()
	slot.RuntimeHomeRef, slot.State = binding.GetRuntimeHomeRef(), binding.GetState()
	slot.LastErrorCode = binding.GetLastErrorCode()
	slot.BoundAt, slot.UpdatedAt = binding.GetBoundAt(), binding.GetUpdatedAt()
	if binding.ActivationEpoch < binding.ExternalSessionEpoch {
		binding.ActivationEpoch = binding.ExternalSessionEpoch
	}
	return nil
}

func installNativeBindingSnapshot(binding *model.ConversationRuntimeBinding, snapshot *model.RuntimeSnapshot, attemptID string) error {
	if !isNativeCLISnapshot(snapshot) {
		return nil
	}
	key, err := nativeBindingKey(snapshot)
	if err != nil {
		return err
	}
	slot := nativeBindingSlot(binding, key)
	if slot == nil {
		slot = &model.ConversationNativeRuntimeBinding{BindingKey: key}
		binding.NativeBindings = append(binding.NativeBindings, slot)
	}
	slot.RuntimeSnapshot = proto.Clone(snapshot).(*model.RuntimeSnapshot)
	slot.SourceAttemptId = attemptID
	binding.ActiveNativeBindingKey = key
	return syncActiveNativeBinding(binding)
}

func retainNativeBindingSlots(next, previous *model.ConversationRuntimeBinding) {
	retained := proto.Clone(previous).(*model.ConversationRuntimeBinding)
	next.NativeBindings = retained.NativeBindings
	next.ActivationEpoch = previous.GetActivationEpoch()
	if next.ActivationEpoch < previous.GetExternalSessionEpoch() {
		next.ActivationEpoch = previous.GetExternalSessionEpoch()
	}
}

func nextBindingActivationEpoch(binding *model.ConversationRuntimeBinding) (uint64, error) {
	epoch := binding.GetActivationEpoch()
	if epoch < binding.GetExternalSessionEpoch() {
		epoch = binding.GetExternalSessionEpoch()
	}
	for _, slot := range binding.GetNativeBindings() {
		if epoch < slot.GetRuntimeSnapshot().GetExternalSessionEpoch() {
			epoch = slot.GetRuntimeSnapshot().GetExternalSessionEpoch()
		}
	}
	if epoch == ^uint64(0) {
		return 0, invalidModelSelection("runtime activation epoch is exhausted", nil)
	}
	return epoch + 1, nil
}

func verifyNativeBindingSourceTx(tx *gorm.DB, config *TurnConfig, slot *model.ConversationNativeRuntimeBinding) error {
	key, err := nativeBindingKey(slot.GetRuntimeSnapshot())
	if err != nil || key != slot.GetBindingKey() {
		return invalidModelSelection("native slot key differs from its original executor", err)
	}
	if slot.GetSourceAttemptId() == "" {
		return invalidModelSelection("native slot has no original attempt source", nil)
	}
	var attempt persistence.TurnAttempt
	query := tx.Table("agent_turn_attempts AS attempts").Select("attempts.*").
		Joins("JOIN agent_turns AS turns ON turns.id = attempts.turn_id").
		Joins("JOIN agent_conversations AS topics ON topics.id = turns.conversation_id AND topics.agent_id = turns.agent_id").
		Where("attempts.id = ? AND topics.id = ? AND topics.actor_ptid = ?",
			slot.SourceAttemptId, config.ConversationID, config.ActorID)
	if config.AgentID != "" {
		query = query.Where("turns.agent_id = ?", config.AgentID)
	}
	if err := query.First(&attempt).Error; err != nil {
		return invalidModelSelection("native slot source is unavailable", err)
	}
	source, err := checkedAttemptRuntimeSnapshot(&attempt)
	if err != nil {
		return err
	}
	if err := verifyNativeBindingHomeTx(tx, config, slot); err != nil {
		return err
	}
	if err := verifyNativeExecutionLocationSourceTx(tx, config, slot); err != nil {
		return err
	}
	if proto.Equal(source, slot.GetRuntimeSnapshot()) {
		return nil
	}
	// A completed reset can replace the native ID before its next Turn exists.
	// Only its original durable command can authorize that source transition.
	if !tx.Migrator().HasTable(&persistence.ExternalRuntimeResetCommand{}) {
		return invalidModelSelection("native slot differs from its original attempt", nil)
	}
	var commands []persistence.ExternalRuntimeResetCommand
	if err := tx.Where("conversation_id = ? AND ptid = ? AND native_binding_key = ? AND state = ?",
		config.ConversationID, config.ActorID, slot.BindingKey, persistence.ExternalRuntimeResetCommitted).
		Order("updated_at ASC, id ASC").Find(&commands).Error; err != nil {
		return err
	}
	for _, command := range commands {
		if command.OldSessionEpoch != source.GetExternalSessionEpoch() ||
			command.OldSessionID != source.GetExternalSessionId() {
			continue
		}
		response, err := decodeExternalRuntimeResetResult(command.ResponseJSON)
		if err != nil {
			return err
		}
		committed := nativeBindingSlot(response.Conversation.RuntimeBinding, slot.BindingKey)
		if committed == nil || committed.GetSourceAttemptId() != slot.GetSourceAttemptId() ||
			committed.GetRuntimeHomeRef() != command.OldRuntimeHomeRef {
			continue
		}
		prior := proto.Clone(committed.GetRuntimeSnapshot()).(*model.RuntimeSnapshot)
		prior.ExternalSessionId, prior.ExternalSessionEpoch = source.GetExternalSessionId(), source.GetExternalSessionEpoch()
		selection, err := persistence.UnmarshalExecutionSelection(command.OldExecutionSelection)
		if err != nil {
			return err
		}
		if !proto.Equal(source, prior) || !proto.Equal(selection, source.GetExecutionSelection()) {
			continue
		}
		source = committed.GetRuntimeSnapshot()
		if proto.Equal(source, slot.GetRuntimeSnapshot()) && committed.GetRuntimeHomeRef() == slot.GetRuntimeHomeRef() {
			return nil
		}
	}
	return invalidModelSelection("native slot differs from its original attempt and reset", nil)
}

func verifyNativeBindingHomeTx(tx *gorm.DB, config *TurnConfig, slot *model.ConversationNativeRuntimeBinding) error {
	var attempts []persistence.TurnAttempt
	if err := tx.Table("agent_turn_attempts AS attempts").Select("attempts.*").
		Joins("JOIN agent_turns AS turns ON turns.id = attempts.turn_id").
		Joins("JOIN agent_conversations AS topics ON topics.id = turns.conversation_id AND topics.agent_id = turns.agent_id").
		Where("topics.id = ? AND topics.actor_ptid = ? AND turns.agent_id = ? AND attempts.runtime_snapshot IS NOT NULL",
			config.ConversationID, config.ActorID, config.AgentID).
		Order("attempts.attempt_index ASC, attempts.id ASC").Find(&attempts).Error; err != nil {
		return errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "load original native HOME sources", err)
	}
	for _, attempt := range attempts {
		snapshot, err := checkedAttemptRuntimeSnapshot(&attempt)
		if err != nil {
			continue
		}
		key, err := nativeBindingKey(snapshot)
		if err != nil || key != slot.GetBindingKey() {
			continue
		}
		original, err := newConversationRuntimeBinding(snapshot, config.ActorID, config.ConversationID, time.Now().UTC())
		if err == nil && original.GetRuntimeHomeRef() == slot.GetRuntimeHomeRef() {
			return nil
		}
	}
	return invalidModelSelection("native HOME has no original owned attempt source", nil)
}

func verifyAdmittedRuntimeSelectionTx(tx *gorm.DB, config *TurnConfig, candidate *model.RuntimeSnapshot) error {
	if config.PrecreatedTurnID == "" || config.PrecreatedTurnID != config.TurnID {
		return invalidModelSelection("runtime activation requires the owned admitted Turn", nil)
	}
	var turn persistence.AgentTurn
	if err := tx.Table("agent_turns AS turns").Select("turns.*").
		Joins("JOIN agent_conversations AS topics ON topics.id = turns.conversation_id").
		Where("turns.id = ? AND topics.id = ? AND turns.agent_id = ? AND topics.actor_ptid = ?",
			config.TurnID, config.ConversationID, config.AgentID, config.ActorID).First(&turn).Error; err != nil {
		return invalidModelSelection("runtime activation has no owned Turn", err)
	}
	selection, err := persistence.UnmarshalExecutionSelection(turn.AdmittedExecutionSelection)
	if err != nil || turn.AdmissionPayloadHash == "" ||
		!proto.Equal(selection, candidate.GetExecutionSelection()) ||
		turn.AdmittedProviderID != candidate.GetProviderId() || turn.AdmittedModelID != candidate.GetModelId() {
		return invalidModelSelection("runtime activation differs from the admitted selection", err)
	}
	return nil
}

// Activation consumes current resolver authority and the existing admitted
// Turn. A saved Topic preference alone never changes a running binding.
func (s *TurnService) activateNativeRuntimeTx(ctx context.Context, tx *gorm.DB, config *TurnConfig,
	binding *model.ConversationRuntimeBinding, candidate *model.RuntimeSnapshot,
) (*model.RuntimeSnapshot, *model.ConversationRuntimeBinding, bool, error) {
	if !isNativeCLISnapshot(candidate) && !isNativeCLISelection(binding.GetExecutionSelection()) &&
		len(binding.GetNativeBindings()) == 0 {
		return nil, nil, false, nil
	}
	if candidate.GetRuntimeKind() == model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL &&
		binding.GetRuntimeKind() == model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL {
		return nil, nil, false, nil
	}
	fail := func(err error) (*model.RuntimeSnapshot, *model.ConversationRuntimeBinding, bool, error) {
		return nil, nil, true, err
	}
	// Replaying installation of the same attempt is not another activation.
	var attempt persistence.TurnAttempt
	if err := tx.Where("id = ? AND turn_id = ?", config.AttemptID, config.TurnID).First(&attempt).Error; err != nil {
		return fail(err)
	}
	if len(attempt.RuntimeSnapshot) > 0 {
		pinned, err := checkedAttemptRuntimeSnapshot(&attempt)
		if err != nil {
			return fail(err)
		}
		before, err := runtimeCapabilitySemanticHash(pinned.GetCapabilities())
		if err != nil {
			return fail(err)
		}
		after, err := runtimeCapabilitySemanticHash(candidate.GetCapabilities())
		if err != nil || before != after || pinned.GetProviderConfigVersion() != candidate.GetProviderConfigVersion() ||
			pinned.GetAgentConfigVersion() != candidate.GetAgentConfigVersion() ||
			pinned.GetProviderAdapterVersion() != candidate.GetProviderAdapterVersion() ||
			pinned.GetThinkingMode() != candidate.GetThinkingMode() ||
			!proto.Equal(pinned.GetExecutionSelection(), candidate.GetExecutionSelection()) {
			return fail(invalidModelSelection("runtime replay changed its original authority", err))
		}
		return pinned, nil, true, nil
	}
	if err := verifyAdmittedRuntimeSelectionTx(tx, config, candidate); err != nil {
		return fail(err)
	}
	if config.ExistingTurnID != "" {
		var source persistence.TurnAttempt
		if err := tx.Where("turn_id = ? AND id <> ? AND runtime_snapshot IS NOT NULL",
			config.ExistingTurnID, config.AttemptID).Order("attempt_index DESC").First(&source).Error; err != nil {
			return fail(err)
		}
		original, err := checkedAttemptRuntimeSnapshot(&source)
		if err != nil || config.ExistingTurnID != config.TurnID ||
			original.GetProviderConfigVersion() != candidate.GetProviderConfigVersion() ||
			original.GetProviderAdapterVersion() != candidate.GetProviderAdapterVersion() ||
			!proto.Equal(original.GetExecutionSelection(), candidate.GetExecutionSelection()) {
			return fail(invalidModelSelection("native retry changed its original executor authority", err))
		}
	}
	previous := proto.Clone(binding).(*model.ConversationRuntimeBinding)
	if err := validateNativeBindingProjection(previous); err != nil {
		return fail(err)
	}
	if isNativeCLISelection(previous.GetExecutionSelection()) && len(previous.GetNativeBindings()) == 0 {
		sourceAttempt, source, err := loadBoundRuntimeSnapshotTx(tx, config.ConversationID, previous)
		if err != nil {
			return fail(err)
		}
		if err := installNativeBindingSnapshot(previous, source, sourceAttempt.ID); err != nil {
			return fail(err)
		}
	}
	if err := syncActiveNativeBinding(previous); err != nil {
		return fail(err)
	}
	epoch, err := nextBindingActivationEpoch(previous)
	if err != nil {
		return fail(err)
	}
	var slot *model.ConversationNativeRuntimeBinding
	if isNativeCLISnapshot(candidate) {
		key, err := nativeBindingKey(candidate)
		if err != nil {
			return fail(err)
		}
		slot = nativeBindingSlot(previous, key)
		if slot != nil {
			if err := verifyNativeBindingSourceTx(tx, config, slot); err != nil {
				return fail(err)
			}
			if slot.GetRuntimeSnapshot().GetProviderAdapterVersion() != candidate.GetProviderAdapterVersion() &&
				slot.GetRuntimeSnapshot().GetExternalSessionId() != "" {
				return fail(invalidModelSelection("native adapter version changed; reset is required", nil))
			}
			projected, err := projectNativeBinding(slot)
			if err != nil {
				return fail(err)
			}
			if err := externalBindingAdmissionError(projected); err != nil {
				return fail(err)
			}
			if slot.GetRuntimeSnapshot().GetExternalSessionId() != "" &&
				!candidate.GetCapabilities().GetRuntime().GetExternalResume() {
				return fail(errcode.NewRuntimeResumeUnavailable(candidate.GetRuntimeProfileId(), "native_resume_unsupported"))
			}
			candidate.ExternalSessionId = slot.GetRuntimeSnapshot().GetExternalSessionId()
		}
		candidate.ExternalSessionEpoch = epoch
		for _, retained := range previous.GetNativeBindings() {
			selected := retained.GetRuntimeSnapshot().GetExecutionSelection()
			if retained.GetBindingKey() != key &&
				selected.GetRecordId() == candidate.GetExecutionSelection().GetRecordId() &&
				selected.GetTargetId() == candidate.GetExecutionSelection().GetTargetId() {
				retained.State = model.ExternalRuntimeBindingState_EXTERNAL_RUNTIME_BINDING_STATE_RESUME_UNAVAILABLE
				retained.LastErrorCode = "NATIVE_CONFIGURATION_CHANGED"
			}
		}
	}
	next, err := newConversationRuntimeBinding(candidate, config.ActorID, config.ConversationID, time.Now().UTC())
	if err != nil {
		return fail(err)
	}
	retainNativeBindingSlots(next, previous)
	next.ActivationEpoch = epoch
	if slot != nil {
		next.ExternalSessionId = candidate.GetExternalSessionId()
		next.RuntimeHomeRef = slot.GetRuntimeHomeRef()
		next.BoundAt = slot.GetBoundAt()
	}
	if err := installNativeBindingSnapshot(next, candidate, config.AttemptID); err != nil {
		return fail(err)
	}
	return candidate, next, true, nil
}

func isNativeCLISelection(selection *model.ExecutionSelection) bool {
	return selection.GetKind() == model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI
}

func rejectNativeBindingDeletionFenceTx(tx *gorm.DB, conversationID string) error {
	if !tx.Migrator().HasTable(&persistence.ExternalRuntimeResetCommand{}) {
		return nil
	}
	var pending int64
	if err := tx.Model(&persistence.ExternalRuntimeResetCommand{}).
		Where("conversation_id = ? AND idempotency_key LIKE ? AND state IN ?", conversationID,
			"conversation-delete:%", []string{persistence.ExternalRuntimeResetPrepared, persistence.ExternalRuntimeResetCleanupFailed}).
		Count(&pending).Error; err != nil {
		return err
	}
	if pending != 0 {
		return errcode.New(errcode.AgentInvalidSourceState, http.StatusConflict, "conversation deletion cleanup is pending", nil)
	}
	return nil
}
