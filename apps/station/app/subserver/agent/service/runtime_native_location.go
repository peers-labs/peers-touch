package service

import (
	"context"
	"errors"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// The configured target identifies an executor configuration. This identity
// separately pins the actual owner of its private state and project files.
// Renewing a lease on the same device/root does not relocate a native session.
func nativeExecutionLocation(workspace *externalruntime.WorkspaceExecution) (*model.NativeExecutionLocation, error) {
	if workspace == nil {
		return &model.NativeExecutionLocation{Kind: model.NativeExecutionLocationKind_NATIVE_EXECUTION_LOCATION_KIND_STATION_PRIVATE}, nil
	}
	switch workspace.Placement.GetTarget() {
	case model.ExecutionTarget_EXECUTION_TARGET_WORKSPACE_SANDBOX:
		if workspace.Placement.GetSandboxRef() == "" || workspace.Placement.GetWorkspaceRoot() != "/workspace" {
			return nil, capabilityStateError("native sandbox location has no original allocation", nil)
		}
		return &model.NativeExecutionLocation{
			Kind:       model.NativeExecutionLocationKind_NATIVE_EXECUTION_LOCATION_KIND_WORKSPACE_SANDBOX,
			SandboxRef: workspace.Placement.SandboxRef,
		}, nil
	case model.ExecutionTarget_EXECUTION_TARGET_DESKTOP_DEVICE:
		if workspace.Lease.GetDeviceId() == "" || len(workspace.Resources) == 0 ||
			workspace.Placement.GetWorkspaceRoot() != "" || workspace.Placement.GetSandboxRef() != "" {
			return nil, capabilityStateError("native device location requires original opaque resources", nil)
		}
		digest := workspace.Resources[0].GetIntegrityHash()
		if strings.TrimSpace(digest) == "" {
			return nil, capabilityStateError("native device workspace has no root identity", nil)
		}
		for _, resource := range workspace.Resources {
			if resource.GetDeviceId() != workspace.Lease.GetDeviceId() || resource.GetIntegrityHash() != digest {
				return nil, capabilityStateError("native device resources name different locations", nil)
			}
		}
		return &model.NativeExecutionLocation{
			Kind:     model.NativeExecutionLocationKind_NATIVE_EXECUTION_LOCATION_KIND_DESKTOP_DEVICE,
			DeviceId: workspace.Lease.DeviceId, ResourceIntegrityHash: digest,
		}, nil
	default:
		return nil, capabilityStateError("native execution location is unavailable", nil)
	}
}

func nativeExecutionLocationHash(location *model.NativeExecutionLocation) (string, error) {
	if location == nil {
		return "", errors.New("native execution location is missing")
	}
	return canonicalJSONHash(map[string]any{
		"kind": int32(location.Kind), "sandbox_ref": location.SandboxRef,
		"device_id": location.DeviceId, "resource_integrity_hash": location.ResourceIntegrityHash,
	})
}

func checkedNativeExecutionLocation(attempt *persistence.TurnAttempt) (*model.NativeExecutionLocation, error) {
	location := &model.NativeExecutionLocation{}
	if len(attempt.NativeExecutionLocation) == 0 || attempt.NativeExecutionLocationHash == "" ||
		protojson.Unmarshal(attempt.NativeExecutionLocation, location) != nil ||
		location.Kind == model.NativeExecutionLocationKind_NATIVE_EXECUTION_LOCATION_KIND_UNSPECIFIED {
		return nil, invalidModelSelection("native attempt has no original execution location", nil)
	}
	hash, err := nativeExecutionLocationHash(location)
	if err != nil || hash != attempt.NativeExecutionLocationHash {
		return nil, invalidModelSelection("native execution location integrity check failed", err)
	}
	return location, nil
}

// Pin after original workspace resolution and before dispatch. The slot and
// original attempt are updated together; no location database or new lifecycle
// is introduced. A session without a location receipt cannot be relocated.
func (s *TurnService) pinNativeExecutionLocation(ctx context.Context, config *TurnConfig,
	workspace *externalruntime.WorkspaceExecution,
) error {
	location, err := nativeExecutionLocation(workspace)
	if err != nil {
		return err
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	return db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		conversation, binding, err := loadExternalBindingForUpdate(tx, config.ActorID, config.ConversationID)
		if err != nil {
			return err
		}
		if conversation.AgentID != config.AgentID || conversation.Status == "deleted" {
			return invalidModelSelection("native location does not belong to this Agent Conversation", nil)
		}
		if err := rejectNativeBindingDeletionFenceTx(tx, config.ConversationID); err != nil {
			return err
		}
		var turn persistence.AgentTurn
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			First(&turn, "id = ? AND conversation_id = ? AND agent_id = ? AND status = ?",
				config.TurnID, config.ConversationID, config.AgentID, "running").Error; err != nil {
			return invalidModelSelection("native location requires the original running Turn", err)
		}
		var attempt persistence.TurnAttempt
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			First(&attempt, "id = ? AND turn_id = ? AND status = ?", config.AttemptID, turn.ID, "running").Error; err != nil {
			return invalidModelSelection("native location requires the original running attempt", err)
		}
		snapshot, err := checkedAttemptRuntimeSnapshot(&attempt)
		if err != nil {
			return err
		}
		key, err := nativeBindingKey(snapshot)
		if err != nil || key != binding.GetActiveNativeBindingKey() ||
			!proto.Equal(snapshot.GetExecutionSelection(), config.ExecutionSelection) {
			return invalidModelSelection("native location differs from the activated executor", err)
		}
		if matches, err := runtimeSnapshotMatchesBinding(snapshot, binding); err != nil || !matches {
			return invalidModelSelection("native location differs from the frozen binding", err)
		}
		slot := nativeBindingSlot(binding, key)
		if err := verifyNativeBindingSourceTx(tx, config, slot); err != nil {
			return err
		}
		if slot.ExecutionLocation == nil && snapshot.GetExternalSessionId() != "" {
			return invalidModelSelection("native session has no provable execution location; create a new native session", nil)
		}
		if slot.ExecutionLocation != nil && !proto.Equal(slot.ExecutionLocation, location) {
			return invalidModelSelection("native session belongs to another device or sandbox; use its original location or a new Conversation", nil)
		}
		if len(attempt.NativeExecutionLocation) != 0 || attempt.NativeExecutionLocationHash != "" {
			current, err := checkedNativeExecutionLocation(&attempt)
			if err != nil || !proto.Equal(current, location) {
				return invalidModelSelection("native attempt execution location changed", err)
			}
			return nil
		}
		body, err := protojson.Marshal(location)
		if err != nil {
			return err
		}
		hash, err := nativeExecutionLocationHash(location)
		if err != nil {
			return err
		}
		if slot.ExecutionLocation == nil {
			slot.ExecutionLocation = proto.Clone(location).(*model.NativeExecutionLocation)
			slot.LocationSourceAttemptId = attempt.ID
		}
		encoded, err := persistence.MarshalConversationRuntimeBinding(binding)
		if err != nil {
			return err
		}
		if err := tx.Model(&attempt).Updates(map[string]any{
			"native_execution_location": body, "native_execution_location_hash": hash,
		}).Error; err != nil {
			return err
		}
		result := tx.Model(&conversation).Where("runtime_binding = ?", conversation.RuntimeBinding).
			Update("runtime_binding", encoded)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return invalidModelSelection("native slot changed during location binding", nil)
		}
		return nil
	})
}

func verifyNativeExecutionLocationSourceTx(tx *gorm.DB, config *TurnConfig,
	slot *model.ConversationNativeRuntimeBinding,
) error {
	if slot.GetExecutionLocation() == nil && slot.GetLocationSourceAttemptId() == "" {
		return nil // Unlaunched or historical slots do not invent a location.
	}
	var attempt persistence.TurnAttempt
	if slot.GetExecutionLocation() == nil || slot.GetLocationSourceAttemptId() == "" {
		return invalidModelSelection("native location has no owned attempt source", nil)
	}
	if err := tx.Table("agent_turn_attempts AS attempts").Select("attempts.*").
		Joins("JOIN agent_turns AS turns ON turns.id = attempts.turn_id").
		Joins("JOIN agent_conversations AS topics ON topics.id = turns.conversation_id").
		Where("attempts.id = ? AND topics.id = ? AND topics.actor_ptid = ? AND turns.agent_id = ?",
			slot.LocationSourceAttemptId, config.ConversationID, config.ActorID, config.AgentID).
		First(&attempt).Error; err != nil {
		return invalidModelSelection("native location source is unavailable", err)
	}
	snapshot, err := checkedAttemptRuntimeSnapshot(&attempt)
	if err != nil {
		return err
	}
	key, err := nativeBindingKey(snapshot)
	if err != nil || key != slot.BindingKey {
		return invalidModelSelection("native location source belongs to another executor", err)
	}
	location, err := checkedNativeExecutionLocation(&attempt)
	if err != nil || !proto.Equal(location, slot.ExecutionLocation) {
		return invalidModelSelection("native slot location differs from its original attempt", err)
	}
	return nil
}

func validateNativeAttemptLocation(binding *model.ConversationRuntimeBinding,
	attempt *persistence.TurnAttempt, workspace *externalruntime.WorkspaceExecution,
) error {
	location, err := checkedNativeExecutionLocation(attempt)
	if err != nil {
		return err
	}
	expected, err := nativeExecutionLocation(workspace)
	slot := nativeBindingSlot(binding, binding.GetActiveNativeBindingKey())
	if err != nil || !proto.Equal(location, expected) || slot.GetLocationSourceAttemptId() == "" ||
		!proto.Equal(location, slot.GetExecutionLocation()) {
		return invalidModelSelection("native launch or session receipt belongs to another execution location", err)
	}
	return nil
}
