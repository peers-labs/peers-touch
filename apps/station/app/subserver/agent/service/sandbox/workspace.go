package sandbox

import (
	"context"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

// ResolveWorkspace uses the existing allocation owner to qualify current
// bindings with an actual container root. A caller cannot supply a sandbox
// ref, a host path, or a device fallback.
func (r *ToolRunner) ResolveWorkspace(
	ctx context.Context, actor, agent string, bindings []ResolvedCapability,
) (*model.ExecutionPlacement, error) {
	if r == nil || r.exec == nil || actor == "" || agent == "" || len(bindings) == 0 {
		return nil, newNotReady("workspace allocation owner or binding is unavailable")
	}
	for _, binding := range bindings {
		if !IsSandboxFamily(binding.CapabilityID) || !binding.Ready ||
			binding.BindingID == "" || binding.Revision == 0 ||
			binding.SandboxRef != "" || binding.WorkspaceRoot != "" {
			return nil, newTargetForbidden("workspace requires current sandbox bindings without caller-supplied paths")
		}
	}
	row, err := r.exec.EnsureSandbox(ctx, actor, agent, SandboxWorkspaceRoot)
	if err != nil {
		return nil, err
	}
	qualified := append([]ResolvedCapability(nil), bindings...)
	for i := range qualified {
		qualified[i].SandboxRef, qualified[i].WorkspaceRoot = row.Ref, row.WorkspaceRoot
	}
	return ResolvePlacement(qualified)
}

// ValidateWorkspace reads the original live allocation without allocating or
// replacing anything. A released or changed root cannot revive through resume.
func (r *ToolRunner) ValidateWorkspace(
	ctx context.Context, actor, agent string, placement *model.ExecutionPlacement,
) error {
	if r == nil || r.exec == nil || placement == nil ||
		placement.Target != model.ExecutionTarget_EXECUTION_TARGET_WORKSPACE_SANDBOX ||
		placement.SandboxRef == "" || placement.BindingId == "" ||
		placement.BindingRevision == 0 || placement.WorkspaceRoot != SandboxWorkspaceRoot {
		return newTargetForbidden("workspace placement is incomplete")
	}
	row, err := r.exec.alloc.store.GetActiveForActor(ctx, actor, placement.SandboxRef)
	if err != nil {
		return err
	}
	if row == nil || row.AgentID != agent || row.WorkspaceRoot != placement.WorkspaceRoot {
		return newTargetForbidden("workspace no longer belongs to this actor, agent and root")
	}
	return nil
}

func (r *ToolRunner) RunWorkspaceStream(ctx context.Context, actor, agent string,
	placement *model.ExecutionPlacement, call ExecCall, input StreamInput, sink StreamSink,
) (*ExecOutcome, error) {
	if r == nil || r.exec == nil {
		return nil, newUnavailable("native sandbox execution owner is unavailable")
	}
	return r.exec.RunStream(ctx, actor, agent, placement, call, input, sink)
}

func (r *ToolRunner) RunOwnedCleanupStream(ctx context.Context, actor, agent, ref string,
	call ExecCall, input StreamInput, sink StreamSink,
) (*ExecOutcome, error) {
	if r == nil || r.exec == nil {
		return nil, newUnavailable("native sandbox cleanup owner is unavailable")
	}
	// Cleanup consumes the frozen original allocation. Revoked execution
	// configuration does not revoke the actor's right to release its state.
	return r.exec.runOwnedStream(ctx, actor, agent, ref, SandboxWorkspaceRoot, call, input, sink)
}
