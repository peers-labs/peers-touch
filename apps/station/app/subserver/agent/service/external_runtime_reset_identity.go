package service

import (
	"context"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	providercli "github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

func runtimeBindingHomeRef(actor, conversation string, epoch uint64, selection *model.ExecutionSelection, configHash string) (string, error) {
	if selection.GetKind() == model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI {
		hash, err := canonicalJSONHash(map[string]any{"conversation": conversation,
			"selection": selection, "config": configHash})
		if err != nil {
			return "", err
		}
		conversation = "native:" + hash
	}
	return externalruntime.RuntimeHomeRef(actor, conversation, epoch)
}

func validateResetBindingTuple(binding *model.ConversationRuntimeBinding, command *persistence.ExternalRuntimeResetCommand) error {
	selection, err := persistence.UnmarshalExecutionSelection(command.OldExecutionSelection)
	if err != nil {
		return err
	}
	return validateExternalBindingTuple(binding, externalRuntimeBindingTuple{
		SessionID: command.OldSessionID, SessionEpoch: command.OldSessionEpoch,
		RuntimeHomeRef: command.OldRuntimeHomeRef, Selection: selection,
	})
}

func resetBindingProjection(container *model.ConversationRuntimeBinding, key string) (*model.ConversationRuntimeBinding, error) {
	if key == "" {
		return container, nil
	}
	slot := nativeBindingSlot(container, key)
	if slot == nil {
		return nil, invalidModelSelection("reset's original native slot is unavailable", nil)
	}
	return projectNativeBinding(slot)
}

func mergeResetBinding(container, binding *model.ConversationRuntimeBinding, key string) (*model.ConversationRuntimeBinding, error) {
	if key == "" {
		return binding, nil
	}
	slot := nativeBindingSlot(container, key)
	if slot == nil {
		return nil, invalidModelSelection("reset's native slot disappeared", nil)
	}
	slot.RuntimeSnapshot.ExternalSessionId = binding.GetExternalSessionId()
	slot.RuntimeSnapshot.ExternalSessionEpoch = binding.GetExternalSessionEpoch()
	slot.RuntimeHomeRef, slot.State = binding.GetRuntimeHomeRef(), binding.GetState()
	slot.LastErrorCode = binding.GetLastErrorCode()
	slot.BoundAt, slot.UpdatedAt = binding.GetBoundAt(), binding.GetUpdatedAt()
	if container.GetActiveNativeBindingKey() == key {
		next := proto.Clone(binding).(*model.ConversationRuntimeBinding)
		retainNativeBindingSlots(next, container)
		next.ActiveNativeBindingKey = key
		container = next
	}
	if container.ActivationEpoch < binding.GetExternalSessionEpoch() {
		container.ActivationEpoch = binding.GetExternalSessionEpoch()
	}
	return container, nil
}

func loadResetBindingForUpdate(tx *gorm.DB, command *persistence.ExternalRuntimeResetCommand) (
	*persistence.Conversation, *model.ConversationRuntimeBinding, *model.ConversationRuntimeBinding, error,
) {
	conversation, container, err := loadExternalBindingForUpdate(tx, command.Ptid, command.ConversationID)
	if err != nil {
		return nil, nil, nil, err
	}
	binding, err := resetBindingProjection(container, command.NativeBindingKey)
	if err == nil && command.NativeBindingKey != "" {
		location, locationErr := resetCommandNativeLocation(command)
		if locationErr != nil || (location != nil && conversation.AgentID != command.AgentID) ||
			!proto.Equal(location, nativeBindingSlot(container, command.NativeBindingKey).GetExecutionLocation()) {
			return nil, nil, nil, invalidModelSelection("reset's original native location changed", locationErr)
		}
	}
	return conversation, container, binding, err
}

func resetCommandNativeLocation(command *persistence.ExternalRuntimeResetCommand) (*model.NativeExecutionLocation, error) {
	if len(command.NativeExecutionLocation) == 0 {
		if command.NativeExecutionLocationHash != "" {
			return nil, invalidModelSelection("reset's native location is missing", nil)
		}
		return nil, nil
	}
	location := &model.NativeExecutionLocation{}
	if protojson.Unmarshal(command.NativeExecutionLocation, location) != nil {
		return nil, invalidModelSelection("reset's native location is invalid", nil)
	}
	hash, err := nativeExecutionLocationHash(location)
	if err != nil || hash != command.NativeExecutionLocationHash {
		return nil, invalidModelSelection("reset's native location integrity check failed", err)
	}
	return location, nil
}

func (s *ExternalRuntimeService) cleanupResetCommand(ctx context.Context, command *persistence.ExternalRuntimeResetCommand) error {
	selection, err := persistence.UnmarshalExecutionSelection(command.OldExecutionSelection)
	if err != nil {
		return err
	}
	location, err := resetCommandNativeLocation(command)
	if err != nil {
		return err
	}
	var recoveries []*providercli.NativeRecoveryTicket
	if err := decodeNativeRecoveries(command.NativeRecoveries, command.NativeRecoveriesHash, &recoveries); err != nil {
		return err
	}
	if err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		return validateResetNativeRecoveriesTx(tx, command, recoveries, location)
	}); err != nil {
		return err
	}
	workspace, sourceAttempt, err := s.nativeDeviceCleanupWorkspace(ctx, command, location)
	if err != nil {
		return err
	}
	err = s.manager.Cleanup(ctx, externalruntime.CleanupRequest{
		RuntimeHomeRef: command.OldRuntimeHomeRef, SessionID: command.OldSessionID,
		Native:    selection.GetKind() == model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI,
		Ephemeral: strings.HasPrefix(command.IdempotencyKey, "conversation-delete:"),
		ActorPTID: command.Ptid, AgentID: command.AgentID, Location: location,
		ConversationID: command.ConversationID, SourceAttemptID: sourceAttempt, Workspace: workspace,
		Recoveries: recoveries,
		RecoveryConfirmed: func(receiptCtx context.Context, id string) error {
			return s.confirmResetNativeRecovery(receiptCtx, command, id)
		},
	})
	if err != nil {
		return err
	}
	for _, ticket := range recoveries {
		if err := s.completeNativeRecovery(ctx, ticket); err != nil {
			return err
		}
	}
	return nil
}
