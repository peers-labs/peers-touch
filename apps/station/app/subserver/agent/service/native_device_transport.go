package service

import (
	"context"
	"errors"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

// The existing device proof/lease owner validates the pull before entering
// here. This facade only joins that authenticated pull to current Manager
// pipes; it does not persist, schedule or recreate native tasks.
func (s *ExternalRuntimeService) pollNativeDevicePipes(ctx context.Context, actor, device string,
	request *model.PullClientCapabilityRequestsRequest,
) ([]*model.NativeRuntimePipeFrame, error) {
	manager, ok := s.manager.(*externalruntime.Manager)
	if !ok || manager == nil {
		return nil, nil
	}
	if s.db == nil || request == nil {
		return nil, errors.New("native device original lease owner is unavailable")
	}
	if len(request.NativeRuntimePipes) == 0 &&
		!manager.HasNativeDevicePipes(actor, device, request.CapabilitySessionId) {
		return nil, nil
	}
	var lease *model.ClientCapabilityLease
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var err error
		lease, err = loadActiveCapabilityLeaseTx(tx, actor, request.CapabilitySessionId, time.Now().UTC())
		return err
	})
	if err != nil {
		return nil, err
	}
	if lease.GetCapabilitySessionId() != request.CapabilitySessionId ||
		lease.GetExpiresAt() == nil || lease.ExpiresAt.CheckValid() != nil ||
		!lease.ExpiresAt.AsTime().After(time.Now().UTC()) {
		return nil, errors.New("native device poll differs from its original lease")
	}
	return manager.PollNativeDevicePipes(actor, device, lease, request.NativeRuntimePipes)
}

// Reset/deletion may clean an invalid executor configuration, but must still
// use the original device/root and the active device's resource owner. The
// frozen reset fence and original location attempt authenticate the source.
// This never reauthorizes execution or falls back to another project.
func (s *ExternalRuntimeService) nativeDeviceCleanupWorkspace(ctx context.Context,
	command *persistence.ExternalRuntimeResetCommand, location *model.NativeExecutionLocation,
) (*externalruntime.WorkspaceExecution, string, error) {
	if location.GetKind() != model.NativeExecutionLocationKind_NATIVE_EXECUTION_LOCATION_KIND_DESKTOP_DEVICE {
		return nil, "", nil
	}
	var workspace *externalruntime.WorkspaceExecution
	var source string
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		conversation, container, binding, err := loadResetBindingForUpdate(tx, command)
		if err != nil {
			return err
		}
		if conversation.AgentID != command.AgentID ||
			(command.State != persistence.ExternalRuntimeResetPrepared &&
				command.State != persistence.ExternalRuntimeResetCleanupFailed) {
			return errors.New("native device cleanup has no current original reset fence")
		}
		if err := validateResetBindingTuple(binding, command); err != nil {
			return err
		}
		slot := nativeBindingSlot(container, command.NativeBindingKey)
		source = slot.GetLocationSourceAttemptId()
		if source == "" {
			return errors.New("native device cleanup has no original location attempt")
		}
		config := &TurnConfig{ActorID: command.Ptid, AgentID: command.AgentID, ConversationID: command.ConversationID}
		if err := verifyNativeBindingHomeTx(tx, config, slot); err != nil {
			return err
		}
		if err := verifyNativeExecutionLocationSourceTx(tx, config, slot); err != nil {
			return err
		}
		now := time.Now().UTC()
		var rows []persistence.ClientCapabilityResourceGrant
		if err := tx.Where("actor_id = ? AND device_id = ? AND integrity_hash = ? AND expires_at > ?",
			command.Ptid, location.DeviceId, location.ResourceIntegrityHash, now).Find(&rows).Error; err != nil {
			return err
		}
		// One current lease must own the exact retained root. A different
		// session may recover it only through that device's original grants.
		var selected *model.ClientCapabilityLease
		for _, row := range rows {
			lease, err := loadActiveCapabilityLeaseTx(tx, command.Ptid, row.SessionID, now)
			if err != nil || lease.GetDeviceId() != location.DeviceId {
				continue
			}
			if selected != nil && selected.CapabilitySessionId != lease.CapabilitySessionId {
				return errors.New("native device cleanup root has ambiguous active owners")
			}
			selected = lease
		}
		if selected == nil {
			return errors.New("native device cleanup original root owner is unavailable")
		}
		workspace = &externalruntime.WorkspaceExecution{
			Placement: &model.ExecutionPlacement{Target: model.ExecutionTarget_EXECUTION_TARGET_DESKTOP_DEVICE},
			Lease:     proto.Clone(selected).(*model.ClientCapabilityLease),
		}
		for _, row := range rows {
			if row.SessionID != selected.CapabilitySessionId {
				continue
			}
			resource, err := activeResourceGrantTx(tx, selected, row.CapabilityID, now)
			if err != nil || validateResourceGrant(resource, selected, row.SessionID, command.Ptid, location.DeviceId, now) != nil {
				return errors.New("native device cleanup original resource grant is invalid")
			}
			workspace.Resources = append(workspace.Resources, resource)
		}
		return nil
	})
	if err != nil {
		return nil, "", err
	}
	return workspace, source, nil
}
