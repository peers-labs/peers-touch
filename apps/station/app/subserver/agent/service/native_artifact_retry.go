package service

import (
	"context"
	"encoding/json"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/sandbox"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type nativeCaptureRetry struct {
	row      persistence.TurnEvent
	activity externalruntime.Activity
	attempt  persistence.TurnAttempt
	config   *TurnConfig
	location *model.NativeExecutionLocation
	home     string
}

func (s *TurnService) loadNativeCaptureRetryTx(ctx context.Context, tx *gorm.DB, actor string,
	req *model.RetryNativeArtifactCaptureRequest,
) (*nativeCaptureRetry, error) {
	if actor == "" || req.GetConversationId() == "" || req.GetTurnId() == "" ||
		req.GetAttemptId() == "" || req.GetOriginalEventSeq() == 0 || s.externalRuntime == nil {
		return nil, toolObservationError("native recapture requires its original event")
	}
	// Same Turn-before-Conversation order as original capture and settlement.
	var turn persistence.AgentTurn
	if err := tx.Table("agent_turns AS turns").Select("turns.*").
		Joins("JOIN agent_conversations AS topics ON topics.id = turns.conversation_id AND topics.agent_id = turns.agent_id").
		Clauses(clause.Locking{Strength: "UPDATE", Table: clause.Table{Name: "turns"}}).
		Where("turns.id = ? AND topics.id = ? AND topics.actor_ptid = ?", req.TurnId, req.ConversationId, actor).
		First(&turn).Error; err != nil {
		return nil, toolObservationError("native recapture original Turn is unavailable")
	}
	conversation, binding, err := loadExternalBindingForUpdate(tx, actor, req.ConversationId)
	if err != nil || conversation == nil || conversation.Status == "deleted" || conversation.AgentID != turn.AgentID {
		return nil, toolObservationError("native recapture Topic custody is unavailable")
	}
	if err := rejectNativeBindingDeletionFenceTx(tx, req.ConversationId); err != nil {
		return nil, err
	}
	var active int64
	if err := tx.Model(&persistence.AgentTurn{}).Where("conversation_id = ? AND status = ?",
		conversation.ID, "running").Count(&active).Error; err != nil || active != 0 {
		return nil, toolObservationError("native recapture waits for the Conversation's active Turn to end")
	}
	result := &nativeCaptureRetry{config: &TurnConfig{ActorID: actor, AgentID: conversation.AgentID,
		ConversationID: conversation.ID, TurnID: turn.ID, AttemptID: req.AttemptId}}
	if err := tx.First(&result.attempt, "id = ? AND turn_id = ?", req.AttemptId, turn.ID).Error; err != nil {
		return nil, toolObservationError("native recapture original attempt is unavailable")
	}
	snapshot, err := checkedAttemptRuntimeSnapshot(&result.attempt)
	if err != nil || !isNativeCLISnapshot(snapshot) {
		return nil, toolObservationError("native recapture original executor is invalid")
	}
	result.location, err = checkedNativeExecutionLocation(&result.attempt)
	if err != nil {
		return nil, err
	}
	key, err := nativeBindingKey(snapshot)
	slot := nativeBindingSlot(binding, key)
	if err != nil || slot == nil || !proto.Equal(slot.ExecutionLocation, result.location) ||
		slot.GetState() == model.ExternalRuntimeBindingState_EXTERNAL_RUNTIME_BINDING_STATE_RESET_PREPARED ||
		slot.GetState() == model.ExternalRuntimeBindingState_EXTERNAL_RUNTIME_BINDING_STATE_CLEANUP_FAILED {
		return nil, toolObservationError("native recapture original binding was reset, moved or fenced")
	}
	if err := verifyNativeBindingSourceTx(tx, result.config, slot); err != nil {
		return nil, err
	}
	if s.externalRuntime.cliAdmission == nil {
		return nil, toolObservationError("native recapture original admission owner is unavailable")
	}
	if _, err := s.externalRuntime.resolveNativeSnapshotWithResolver(ctx, actor, snapshot,
		s.externalRuntime.cliAdmission.withDB(tx)); err != nil {
		return nil, err
	}
	result.home = slot.RuntimeHomeRef
	result.config.Provider, result.config.Model = snapshot.ProviderId, snapshot.ModelId
	result.config.ExecutionSelection, result.config.RuntimeBudget = snapshot.ExecutionSelection, snapshot.Budget
	if err := tx.First(&result.row, "conversation_id = ? AND turn_id = ? AND attempt_id = ? AND event_seq = ? AND event_type = ?",
		conversation.ID, turn.ID, req.AttemptId, req.OriginalEventSeq, "external_activity").Error; err != nil {
		return nil, toolObservationError("native recapture original event is unavailable")
	}
	var event TurnEvent
	if json.Unmarshal([]byte(result.row.Payload), &event) != nil || event.TurnID != turn.ID ||
		event.AttemptID != req.AttemptId || event.ConversationID != conversation.ID || event.AgentID != conversation.AgentID ||
		json.Unmarshal([]byte(event.Result), &result.activity) != nil {
		return nil, toolObservationError("native recapture original evidence is invalid")
	}
	item, err := cli.DecodeNativeItem(result.activity.NativeItem)
	if err != nil || !item.Complete || item.Status == "declined" || len(result.activity.NativeItem.Outputs) == 0 ||
		result.activity.ID != item.ItemID || result.activity.Kind != item.Kind || result.activity.Status != item.Status ||
		item.ThreadID != slot.GetRuntimeSnapshot().GetExternalSessionId() ||
		event.Source != "native-output-"+hashString(req.AttemptId + "\x00" + hashBytes(result.activity.NativeItem.Params))[:32] {
		return nil, toolObservationError("native recapture original item or session differs")
	}
	return result, nil
}

func (s *TurnService) nativeCaptureRetryWorkspace(ctx context.Context, retry *nativeCaptureRetry) (*externalruntime.WorkspaceExecution, error) {
	if retry.location.Kind == model.NativeExecutionLocationKind_NATIVE_EXECUTION_LOCATION_KIND_STATION_PRIVATE {
		return nil, nil
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var readiness persistence.CapabilityReadinessSnapshot
	if err := db.WithContext(ctx).First(&readiness, "snapshot_id = ?", retry.attempt.ReadinessSnapshotID).Error; err != nil {
		return nil, capabilityStateError("native recapture original resource permission is unavailable", err)
	}
	var frozen model.CapabilityReadinessSnapshot
	if proto.Unmarshal(readiness.Payload, &frozen) != nil {
		return nil, capabilityStateError("native recapture original readiness is invalid", nil)
	}
	retry.config.ClientCapabilitySessionID = frozen.GetSelectedClientSessionId()
	workspace, err := s.loadNativeWorkspaceAuthority(ctx, retry.config)
	if err != nil || workspace == nil {
		return nil, capabilityStateError("native recapture original workspace authority is unavailable", err)
	}
	if retry.location.Kind == model.NativeExecutionLocationKind_NATIVE_EXECUTION_LOCATION_KIND_WORKSPACE_SANDBOX {
		if workspace.Placement.GetTarget() != model.ExecutionTarget_EXECUTION_TARGET_WORKSPACE_SANDBOX {
			return nil, capabilityStateError("native recapture workspace target changed", nil)
		}
		workspace.Placement.SandboxRef, workspace.Placement.WorkspaceRoot = retry.location.SandboxRef, sandbox.SandboxWorkspaceRoot
	}
	location, err := nativeExecutionLocation(workspace)
	if err != nil || !proto.Equal(location, retry.location) {
		return nil, capabilityStateError("native recapture original workspace changed", err)
	}
	if err := s.validateExternalRuntimeWorkspace(ctx, retry.config, workspace); err != nil {
		return nil, err
	}
	return workspace, nil
}

func (s *TurnService) RetryNativeArtifactCapture(ctx context.Context, actor string,
	req *model.RetryNativeArtifactCaptureRequest,
) (*model.RetryNativeArtifactCaptureResponse, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var retry *nativeCaptureRetry
	if err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var err error
		retry, err = s.loadNativeCaptureRetryTx(ctx, tx, actor, req)
		return err
	}); err != nil {
		return nil, err
	}
	workspace, err := s.nativeCaptureRetryWorkspace(ctx, retry)
	if err != nil {
		return nil, err
	}
	reader, ok := s.externalRuntime.manager.(interface {
		CaptureNativeOutputs(context.Context, externalruntime.NativeCaptureRequest) (*cli.NativeItemEvent, error)
	})
	if !ok {
		return nil, toolObservationError("original native output reader is unavailable")
	}
	snapshot, err := checkedAttemptRuntimeSnapshot(&retry.attempt)
	if err != nil {
		return nil, err
	}
	plugin, err := s.externalRuntime.pluginTaskForSnapshot(ctx, actor, retry.config.AgentID, req.ConversationId,
		req.TurnId, req.AttemptId, snapshot.GetExternalSessionEpoch(), snapshot,
		&cli.NativeTaskRequest{Model: snapshot.ModelId})
	if err != nil {
		return nil, err
	}
	captured, err := reader.CaptureNativeOutputs(ctx, externalruntime.NativeCaptureRequest{
		ActorPTID: actor, AgentID: retry.config.AgentID, ConversationID: retry.config.ConversationID,
		AttemptID: req.AttemptId, RuntimeHomeRef: retry.home, Location: retry.location,
		Workspace: workspace, Item: retry.activity.NativeItem, Plugin: plugin,
		BeforeRead: func(readCtx context.Context) error {
			if err := db.WithContext(readCtx).Transaction(func(tx *gorm.DB) error {
				current, err := s.loadNativeCaptureRetryTx(readCtx, tx, actor, req)
				if err != nil {
					return err
				}
				if current.row.Payload != retry.row.Payload || current.home != retry.home ||
					!proto.Equal(current.location, retry.location) {
					return toolObservationError("native recapture source changed before original read")
				}
				return nil
			}); err != nil {
				return err
			}
			if workspace != nil {
				return s.validateExternalRuntimeWorkspace(readCtx, retry.config, workspace)
			}
			return nil
		},
	})
	if err != nil {
		return nil, err
	}
	if cli.ValidateNativeOutputSnapshots(ctx, captured) != nil ||
		cli.ValidateNativeRecaptureMetadata(retry.activity.NativeItem, captured) != nil {
		return nil, toolObservationError("original native recapture bytes or source changed")
	}
	if workspace != nil {
		if err := s.validateExternalRuntimeWorkspace(ctx, retry.config, workspace); err != nil {
			return nil, err
		}
	}
	retry.activity.NativeItem, retry.activity.CaptureSourceSeq = captured, req.OriginalEventSeq
	if err := s.persistNativeArtifactCapture(ctx, retry.config, &retry.activity, &retry.row); err != nil {
		return nil, err
	}
	artifacts, err := s.ListTurnArtifacts(ctx, actor, &model.ListTurnArtifactsRequest{
		ConversationId: req.ConversationId, TurnIds: []string{req.TurnId},
	})
	if err != nil {
		return nil, err
	}
	result := &model.RetryNativeArtifactCaptureResponse{Artifacts: artifacts}
	for _, output := range captured.Outputs {
		found := false
		for _, artifact := range artifacts {
			found = found || artifact.GetArtifactId() == nativeTurnArtifactID(req.AttemptId, output.Reference)
		}
		result.Pending = result.Pending || !found
	}
	return result, nil
}
