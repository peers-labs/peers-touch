package service

import (
	"context"
	"sort"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/sandbox"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

type nativeSandboxWorkspaceOwner interface {
	ResolveWorkspace(context.Context, string, string, []sandbox.ResolvedCapability) (*model.ExecutionPlacement, error)
	ValidateWorkspace(context.Context, string, string, *model.ExecutionPlacement) error
}

// Read the original attempt's readiness and current capability bindings.
// WorkspaceRoot/WorkspaceReference in prompt assembly are descriptions, not
// filesystem authority. Neither is used as a local path or execution target.
func (s *TurnService) resolveExternalRuntimeWorkspace(
	ctx context.Context, config *TurnConfig,
) (*externalruntime.WorkspaceExecution, error) {
	workspace, err := s.loadNativeWorkspaceAuthority(ctx, config)
	if err != nil || workspace == nil {
		return workspace, err
	}
	if workspace.Placement.Target == model.ExecutionTarget_EXECUTION_TARGET_DESKTOP_DEVICE {
		return workspace, nil
	}
	owner, ok := s.sandboxLocalTools.(nativeSandboxWorkspaceOwner)
	if !ok {
		return nil, capabilityStateError("native workspace allocation owner is unavailable", nil)
	}
	workspace.Placement, err = owner.ResolveWorkspace(ctx, config.ActorID, config.AgentID, workspace.Bindings)
	if err != nil {
		return nil, err
	}
	return workspace, nil
}

func (s *TurnService) loadNativeWorkspaceAuthority(
	ctx context.Context, config *TurnConfig,
) (*externalruntime.WorkspaceExecution, error) {
	if config == nil {
		return nil, capabilityStateError("native workspace requires an original Turn", nil)
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var workspace *externalruntime.WorkspaceExecution
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Do not mutate the running config or trust its cached capability set.
		frozen := *config
		set, err := LoadAuthorizedCapabilitySet(ctx, tx, &frozen)
		if err != nil {
			return err
		}
		workspace = &externalruntime.WorkspaceExecution{}
		versions := make(map[string]string)
		var local, remote bool
		for _, capability := range set.byCapability {
			id := capability.Manifest.GetCapabilityId()
			isLocal, isSandbox := sandbox.IsLocalDeviceFamily(id), sandbox.IsSandboxFamily(id)
			if !isLocal && !isSandbox {
				continue
			}
			expectedOwner := model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION
			if isLocal {
				expectedOwner = model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY
			}
			if capability.Manifest.GetExecutionOwner() != expectedOwner {
				return capabilityStateError("native workspace capability has a different execution owner", nil)
			}
			local, remote = local || isLocal, remote || isSandbox
			versions[id] = capability.Manifest.GetVersion()
			workspace.Bindings = append(workspace.Bindings, sandbox.ResolvedCapability{
				CapabilityID: id, BindingID: capability.Binding.GetBindingId(),
				Revision: capability.Binding.GetRevision(), Ready: true,
			})
		}
		if local && remote {
			return capabilityStateError("native Turn mixes device and sandbox workspace capabilities", nil)
		}
		if len(workspace.Bindings) == 0 {
			workspace = nil
			return nil
		}
		sort.Slice(workspace.Bindings, func(i, j int) bool {
			return workspace.Bindings[i].CapabilityID < workspace.Bindings[j].CapabilityID
		})
		for i := 1; i < len(workspace.Bindings); i++ {
			if workspace.Bindings[i-1].CapabilityID == workspace.Bindings[i].CapabilityID {
				return capabilityStateError("native workspace has ambiguous capability versions", nil)
			}
		}
		workspace.Placement = &model.ExecutionPlacement{
			Target:       model.ExecutionTarget_EXECUTION_TARGET_WORKSPACE_SANDBOX,
			CapabilityId: workspace.Bindings[0].CapabilityID,
			BindingId:    workspace.Bindings[0].BindingID, BindingRevision: workspace.Bindings[0].Revision,
		}
		if remote {
			return nil // only the allocation owner may fill the root and ref.
		}
		now := time.Now().UTC()
		lease, err := loadActiveCapabilityLeaseTx(tx, config.ActorID, set.ClientCapabilitySessionID, now)
		if err != nil {
			return err
		}
		if lease.GetPtid() != config.ActorID || lease.GetCapabilitySessionId() != set.ClientCapabilitySessionID ||
			strings.TrimSpace(lease.GetDeviceId()) == "" || lease.GetExpiresAt() == nil ||
			lease.GetExpiresAt().CheckValid() != nil || !lease.GetExpiresAt().AsTime().After(now) {
			return capabilityStateError("native workspace lease authority is invalid", nil)
		}
		workspace.Placement.Target = model.ExecutionTarget_EXECUTION_TARGET_DESKTOP_DEVICE
		workspace.Lease = proto.Clone(lease).(*model.ClientCapabilityLease)
		for _, binding := range workspace.Bindings {
			if !leasedCapabilityDeclaresWorkspaceGrant(lease, binding.CapabilityID) {
				return capabilityStateError("native workspace capability has no active resource permission", nil)
			}
			schemaMatches, declarations := false, 0
			for _, capability := range lease.GetCapabilities() {
				if capability.GetCapabilityId() != binding.CapabilityID {
					continue
				}
				declarations++
				if capability.GetSchemaVersion() == versions[binding.CapabilityID] &&
					capability.GetPermission() == model.CapabilityPermissionState_CAPABILITY_PERMISSION_STATE_GRANTED {
					schemaMatches = true
				}
			}
			if !schemaMatches || declarations != 1 {
				return capabilityStateError("native workspace lease schema differs from its original binding", nil)
			}
			resource, err := activeResourceGrantTx(tx, lease, binding.CapabilityID, now)
			if err != nil {
				return err
			}
			if err := validateResourceGrant(resource, lease, set.ClientCapabilitySessionID,
				config.ActorID, lease.GetDeviceId(), now); err != nil {
				return err
			}
			// The same per-device grant/digest names the same local root. A
			// native process cannot use read and write roots from different
			// workspace activations as if they were one project.
			if len(workspace.Resources) != 0 {
				first := workspace.Resources[0]
				if resource.GetPermissionGrantId() != first.GetPermissionGrantId() ||
					resource.GetIntegrityHash() != first.GetIntegrityHash() {
					return capabilityStateError("native workspace resources name different roots", nil)
				}
			}
			workspace.Resources = append(workspace.Resources, resource)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return workspace, nil
}

// Renewed expiry may extend the same authority. A changed binding, device,
// resource identity, root digest or original lease cannot replace this launch.
func (s *TurnService) validateExternalRuntimeWorkspace(
	ctx context.Context, config *TurnConfig, expected *externalruntime.WorkspaceExecution,
) error {
	current, err := s.loadNativeWorkspaceAuthority(ctx, config)
	if err != nil {
		return err
	}
	if !sameNativeWorkspaceAuthority(expected, current) {
		return capabilityStateError("native workspace authority changed before launch", nil)
	}
	if expected == nil || expected.Placement.Target != model.ExecutionTarget_EXECUTION_TARGET_WORKSPACE_SANDBOX {
		return nil
	}
	owner, ok := s.sandboxLocalTools.(nativeSandboxWorkspaceOwner)
	if !ok {
		return capabilityStateError("native workspace allocation owner is unavailable", nil)
	}
	return owner.ValidateWorkspace(ctx, config.ActorID, config.AgentID, expected.Placement)
}

func sameNativeWorkspaceAuthority(left, right *externalruntime.WorkspaceExecution) bool {
	if left == nil || right == nil {
		return left == right
	}
	if left.Placement.GetTarget() != right.Placement.GetTarget() ||
		left.Placement.GetCapabilityId() != right.Placement.GetCapabilityId() ||
		left.Placement.GetBindingId() != right.Placement.GetBindingId() ||
		left.Placement.GetBindingRevision() != right.Placement.GetBindingRevision() ||
		len(left.Bindings) != len(right.Bindings) || len(left.Resources) != len(right.Resources) ||
		left.Lease.GetDeviceId() != right.Lease.GetDeviceId() ||
		left.Lease.GetPlatform() != right.Lease.GetPlatform() ||
		left.Lease.GetCapabilitySessionId() != right.Lease.GetCapabilitySessionId() ||
		left.Lease.GetLeaseId() != right.Lease.GetLeaseId() {
		return false
	}
	for i := range left.Bindings {
		if left.Bindings[i] != right.Bindings[i] {
			return false
		}
	}
	for i := range left.Resources {
		a, b := left.Resources[i], right.Resources[i]
		if a.GetResourceRef() != b.GetResourceRef() || a.GetPtid() != b.GetPtid() ||
			a.GetDeviceId() != b.GetDeviceId() || a.GetCapabilitySessionId() != b.GetCapabilitySessionId() ||
			a.GetCapabilityId() != b.GetCapabilityId() || a.GetPermissionGrantId() != b.GetPermissionGrantId() ||
			a.GetIntegrityHash() != b.GetIntegrityHash() {
			return false
		}
	}
	return true
}
