package service

import (
	"bytes"
	"encoding/json"
	"errors"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/sandbox"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

type scheduledBinding struct {
	ID            string
	Revision      uint64
	Kind          string
	Version       string
	SandboxRef    string `json:",omitempty"`
	WorkspaceRoot string `json:",omitempty"`
	VolumeRef     string `json:",omitempty"`
}

func scheduledBindings(tx *gorm.DB, actorID, agentID string) ([]scheduledBinding, error) {
	var rows []persistence.AgentCapabilityBinding
	if err := tx.Where("ptid = ? AND agent_id = ? AND enabled = ? AND tombstoned_at IS NULL",
		actorID, agentID, true).Order("binding_id ASC").Find(&rows).Error; err != nil {
		return nil, admissionInternal("read original scheduled capability bindings", err)
	}
	result := make([]scheduledBinding, 0, len(rows))
	for _, row := range rows {
		binding := scheduledBinding{ID: row.BindingID, Revision: row.Revision,
			Kind: row.CapabilityID, Version: row.CapabilityVersion}
		if sandbox.IsSandboxFamily(row.CapabilityID) {
			var allocation persistence.AgentWorkspaceSandbox
			// Read the same latest allocation as the original workspace owner.
			// Scheduling cannot allocate or substitute a workspace.
			err := tx.Where("actor_ptid = ? AND agent_id = ? AND workspace_root = ? AND state <> ?",
				actorID, agentID, sandbox.SandboxWorkspaceRoot, string(sandbox.StateReleased)).
				Order("created_at DESC").First(&allocation).Error
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil, invalidToolState("scheduled sandbox requires its original workspace")
			}
			if err != nil {
				return nil, admissionInternal("read original scheduled sandbox", err)
			}
			if allocation.ReleasedAt != nil ||
				(allocation.State != string(sandbox.StateAllocated) && allocation.State != string(sandbox.StateDormant)) {
				return nil, invalidToolState("original scheduled sandbox is unavailable")
			}
			binding.SandboxRef, binding.WorkspaceRoot, binding.VolumeRef =
				allocation.SandboxRef, allocation.WorkspaceRoot, allocation.VolumeRef
		}
		result = append(result, binding)
	}
	return result, nil
}

func validateScheduledBindings(tx *gorm.DB, actorID, agentID string, expected []byte) error {
	if len(expected) == 0 {
		return nil // Original interactive or legacy queue.
	}
	bindings, err := scheduledBindings(tx, actorID, agentID)
	if err != nil {
		return err
	}
	actual, err := json.Marshal(bindings)
	if err != nil {
		return err
	}
	if !bytes.Equal(actual, expected) {
		return invalidToolState("scheduled Agent capability bindings changed; confirm a new task")
	}
	return nil
}

func validateScheduledTurnScope(tx *gorm.DB, actorID, agentID, turnID string) error {
	var entry persistence.TurnQueueEntry
	err := tx.Where("ptid = ? AND agent_id = ? AND admitted_turn_id = ?", actorID, agentID, turnID).
		First(&entry).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil
	}
	if err != nil {
		return admissionInternal("read scheduled Turn scope", err)
	}
	return validateScheduledBindings(tx, actorID, agentID, entry.ScheduledBindingAuthority)
}

func (s *ScheduledJobService) captureScheduledScope(tx *gorm.DB, job *persistence.ScheduledJob, sessionID string) error {
	bindings, err := scheduledBindings(tx, job.ActorPTID, job.AgentID)
	if err != nil {
		return err
	}
	job.BindingAuthority, err = json.Marshal(bindings)
	if err != nil {
		return err
	}
	local, remote, workspace := false, false, false
	for _, binding := range bindings {
		local = local || sandbox.IsLocalDeviceFamily(binding.Kind)
		remote = remote || sandbox.IsSandboxFamily(binding.Kind)
		workspace = workspace || sandbox.IsLocalDeviceFamily(binding.Kind)
		if !sandbox.IsLocalDeviceFamily(binding.Kind) && !sandbox.IsSandboxFamily(binding.Kind) {
			var manifest persistence.CapabilityManifest
			err := tx.Where("capability_id = ? AND version = ? AND retired_at IS NULL",
				binding.Kind, binding.Version).First(&manifest).Error
			if err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return invalidToolState("scheduled capability manifest is unavailable")
				}
				return admissionInternal("load original scheduled capability owner", err)
			}
			// Browser, Computer Use, clipboard and client MCP use their
			// original signed device owner, even without filesystem bindings.
			local = local || manifest.ExecutionOwner == int32(model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY)
		}
	}
	if local && remote {
		return invalidToolState("scheduled task mixes device and Station workspaces")
	}
	location := &model.NativeExecutionLocation{Kind: model.NativeExecutionLocationKind_NATIVE_EXECUTION_LOCATION_KIND_STATION_PRIVATE}
	if remote {
		location.Kind = model.NativeExecutionLocationKind_NATIVE_EXECUTION_LOCATION_KIND_WORKSPACE_SANDBOX
		for _, binding := range bindings {
			if binding.SandboxRef != "" {
				location.SandboxRef = binding.SandboxRef
				break
			}
		}
	}
	if local {
		if sessionID == "" || s.admission.queueCapabilityAuthority == nil {
			return invalidToolState("scheduled device task requires its original signed client session")
		}
		captured, err := s.admission.queueCapabilityAuthority.CaptureQueuedCapabilityAuthority(tx, job.ActorPTID, sessionID)
		if err != nil {
			return err
		}
		var scope queuedCapabilityAuthority
		if err := json.Unmarshal(captured, &scope); err != nil {
			return err
		}
		if workspace && len(scope.Grants) == 0 {
			return invalidToolState("scheduled device task has no original workspace grant")
		}
		location.Kind = model.NativeExecutionLocationKind_NATIVE_EXECUTION_LOCATION_KIND_DESKTOP_DEVICE
		location.DeviceId = scope.DeviceID
		for _, grant := range scope.Grants {
			if location.ResourceIntegrityHash != "" && location.ResourceIntegrityHash != grant.IntegrityHash {
				return invalidToolState("scheduled device grants name different workspace roots")
			}
			location.ResourceIntegrityHash = grant.IntegrityHash
		}
		job.CapabilitySessionID, job.CapabilityAuthority = sessionID, captured
	}
	job.ExecutionLocation, err = proto.MarshalOptions{Deterministic: true}.Marshal(location)
	return err
}
