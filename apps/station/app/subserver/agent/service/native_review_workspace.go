package service

import (
	"context"
	"errors"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/sandbox"
	"google.golang.org/protobuf/proto"
)

// The existing Turn owner supplies current workspace authority. Review never
// allocates a project or resolves a configured target label into a location.
func (s *ExternalRuntimeService) SetReviewWorkspaceOwner(owner *TurnService) {
	s.reviewWorkspaceOwner = owner
}

func (s *ExternalRuntimeService) nativeReviewWorkspace(ctx context.Context, req ExternalRuntimeReviewRequest,
) (*externalruntime.WorkspaceExecution, *model.NativeExecutionLocation, string, error) {
	if s.db == nil {
		return nil, nil, "", errors.New("native Review original Turn source is unavailable")
	}
	var attempt persistence.TurnAttempt
	err := s.db.WithContext(ctx).Table("agent_turn_attempts AS attempts").Select("attempts.*").
		Joins("JOIN agent_turns AS turns ON turns.id = attempts.turn_id").
		Joins("JOIN agent_conversations AS topics ON topics.id = turns.conversation_id").
		Where("turns.id = ? AND turns.conversation_id = ? AND turns.agent_id = ? "+
			"AND topics.agent_id = ? AND topics.actor_ptid = ? AND turns.status = ?",
			req.TurnID, req.ConversationID, req.AgentID, req.AgentID, req.ActorPTID, "completed").
		Order("attempts.attempt_index DESC").First(&attempt).Error
	if err != nil {
		return nil, nil, "", errors.New("native Review original completed Turn is unavailable")
	}
	snapshot, err := checkedAttemptRuntimeSnapshot(&attempt)
	if err != nil || !proto.Equal(snapshot, req.Snapshot) {
		return nil, nil, "", errors.New("native Review selection differs from its original Turn")
	}
	location, err := checkedNativeExecutionLocation(&attempt)
	if err != nil {
		return nil, nil, "", err
	}
	if location.Kind == model.NativeExecutionLocationKind_NATIVE_EXECUTION_LOCATION_KIND_STATION_PRIVATE {
		return nil, location, attempt.ID, nil
	}
	if s.reviewWorkspaceOwner == nil {
		return nil, nil, "", errors.New("native Review original workspace owner is unavailable")
	}
	config := &TurnConfig{ActorID: req.ActorPTID, AgentID: req.AgentID, ConversationID: req.ConversationID,
		TurnID: req.TurnID, AttemptID: attempt.ID}
	// The authorized-capability reader validates the payload, hash, identity,
	// expiry and current bindings. This only supplies its original session key.
	var readiness persistence.CapabilityReadinessSnapshot
	if err := s.db.WithContext(ctx).First(&readiness, "snapshot_id = ?", attempt.ReadinessSnapshotID).Error; err != nil {
		return nil, nil, "", capabilityStateError("native Review original readiness is unavailable", err)
	}
	var frozen model.CapabilityReadinessSnapshot
	if err := proto.Unmarshal(readiness.Payload, &frozen); err != nil {
		return nil, nil, "", err
	}
	config.ClientCapabilitySessionID = frozen.GetSelectedClientSessionId()
	workspace, err := s.reviewWorkspaceOwner.loadNativeWorkspaceAuthority(ctx, config)
	if err != nil || workspace == nil {
		return nil, nil, "", capabilityStateError("native Review original workspace authority is unavailable", err)
	}
	switch location.Kind {
	case model.NativeExecutionLocationKind_NATIVE_EXECUTION_LOCATION_KIND_WORKSPACE_SANDBOX:
		if workspace.Placement.Target != model.ExecutionTarget_EXECUTION_TARGET_WORKSPACE_SANDBOX ||
			location.SandboxRef == "" {
			return nil, nil, "", capabilityStateError("native Review workspace location changed", nil)
		}
		workspace.Placement.SandboxRef = location.SandboxRef
		workspace.Placement.WorkspaceRoot = sandbox.SandboxWorkspaceRoot
	case model.NativeExecutionLocationKind_NATIVE_EXECUTION_LOCATION_KIND_DESKTOP_DEVICE:
		current, err := nativeExecutionLocation(workspace)
		if err != nil || !proto.Equal(current, location) {
			return nil, nil, "", capabilityStateError("native Review device location changed", err)
		}
	default:
		return nil, nil, "", capabilityStateError("native Review location is invalid", nil)
	}
	if err := s.reviewWorkspaceOwner.validateExternalRuntimeWorkspace(ctx, config, workspace); err != nil {
		return nil, nil, "", err
	}
	return workspace, location, attempt.ID, nil
}
