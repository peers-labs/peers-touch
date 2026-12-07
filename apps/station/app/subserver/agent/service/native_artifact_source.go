package service

import (
	"encoding/json"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

// Saved native bytes remain readable after the original process ends or its
// configuration is revoked. Custody and original source integrity still apply;
// reading never authorizes another native execution.
func resolveNativeArtifactSourceTx(tx *gorm.DB, actor, conversation string,
	artifact *model.TurnArtifact,
) (*cli.NativeItemObservation, error) {
	source := artifact.GetNativeSource()
	if source == nil || artifact.GetToolSource() != nil || artifact.GetBrowserSource() != nil ||
		artifact.GetToolCallId() != "" || artifact.GetConversationId() != conversation ||
		source.GetConversationId() != conversation || source.GetTurnId() != artifact.GetTurnId() ||
		source.GetAttemptId() == "" || source.GetOriginalEventSeq() == 0 ||
		source.GetOutputReference() == "" || artifact.GetArtifactId() != nativeTurnArtifactID(source.GetAttemptId(), source.GetOutputReference()) ||
		artifact.GetLocator().GetClientLocalRef() != "" || artifact.GetLocator().GetClientDeviceId() != "" {
		return nil, toolObservationError("the native original has no unique task-bound source")
	}
	var attempt persistence.TurnAttempt
	if err := tx.Table("agent_turn_attempts AS attempts").Select("attempts.*").
		Joins("JOIN agent_turns AS turns ON turns.id = attempts.turn_id").
		Joins("JOIN agent_conversations AS topics ON topics.id = turns.conversation_id").
		Where("attempts.id = ? AND turns.id = ? AND topics.id = ? AND topics.actor_ptid = ? AND topics.agent_id = ? AND turns.agent_id = topics.agent_id AND topics.status <> ?",
			source.AttemptId, artifact.TurnId, conversation, actor, artifact.AgentId, "deleted").
		First(&attempt).Error; err != nil {
		return nil, toolObservationError("the native original attempt is unavailable to this actor")
	}
	snapshot, err := checkedAttemptRuntimeSnapshot(&attempt)
	if err != nil || !isNativeCLISnapshot(snapshot) {
		return nil, toolObservationError("the native original executor source changed")
	}
	location, err := checkedNativeExecutionLocation(&attempt)
	if err != nil || !proto.Equal(location, source.ExecutionLocation) {
		return nil, toolObservationError("the native original execution location changed")
	}
	var row persistence.TurnEvent
	if err := tx.Where("conversation_id = ? AND turn_id = ? AND attempt_id = ? AND event_seq = ? AND event_type = ?",
		conversation, artifact.TurnId, source.AttemptId, source.OriginalEventSeq, "external_activity").First(&row).Error; err != nil {
		return nil, toolObservationError("the native original item event is unavailable")
	}
	var event TurnEvent
	var activity externalruntime.Activity
	if json.Unmarshal([]byte(row.Payload), &event) != nil || event.TurnID != artifact.TurnId ||
		event.AttemptID != source.AttemptId || event.ConversationID != conversation || event.AgentID != artifact.AgentId ||
		json.Unmarshal([]byte(event.Result), &activity) != nil || activity.NativeItem == nil ||
		hashBytes(activity.NativeItem.Params) != source.OriginalItemSha256 {
		return nil, toolObservationError("the native original item evidence changed")
	}
	item, err := cli.DecodeNativeItem(activity.NativeItem)
	if err != nil || !item.Complete || item.ThreadID != source.NativeThreadId ||
		item.TurnID != source.NativeTurnId || item.ItemID != source.NativeItemId ||
		activity.ID != item.ItemID || activity.Status != item.Status || activity.Kind != item.Kind {
		return nil, toolObservationError("the native original item identity changed")
	}
	if activity.CaptureSourceSeq != source.GetProducingEventSeq() {
		return nil, toolObservationError("the native capture retry source changed")
	}
	if source.ProducingEventSeq != 0 {
		if source.ProducingEventSeq >= source.OriginalEventSeq {
			return nil, toolObservationError("native recapture must follow its producing event")
		}
		var parent persistence.TurnEvent
		if err := tx.First(&parent,
			"conversation_id = ? AND turn_id = ? AND attempt_id = ? AND event_seq = ? AND event_type = ?",
			conversation, artifact.TurnId, source.AttemptId, source.ProducingEventSeq, "external_activity").Error; err != nil {
			return nil, toolObservationError("native recapture producing event disappeared")
		}
		var original TurnEvent
		var originalActivity externalruntime.Activity
		if json.Unmarshal([]byte(parent.Payload), &original) != nil ||
			original.TurnID != artifact.TurnId || original.AttemptID != source.AttemptId ||
			original.ConversationID != conversation || original.AgentID != artifact.AgentId ||
			json.Unmarshal([]byte(original.Result), &originalActivity) != nil ||
			originalActivity.ID != activity.ID || originalActivity.Kind != activity.Kind ||
			originalActivity.Status != activity.Status ||
			cli.ValidateNativeRecaptureMetadata(originalActivity.NativeItem, activity.NativeItem) != nil {
			return nil, toolObservationError("native recapture producing evidence changed")
		}
	}
	matches := 0
	for _, output := range activity.NativeItem.Outputs {
		if output == nil || output.Reference != source.OutputReference {
			continue
		}
		if output.Error != "" || len(output.Body) != 0 ||
			output.BundleError != "" ||
			output.Name != artifact.Name || output.MIMEType != artifact.MimeType ||
			output.Size != artifact.Size || output.SHA256 != artifact.Sha256 ||
			output.ChangeType != artifact.ChangeType || output.UnifiedDiff != artifact.UnifiedDiff ||
			nativeOutputRole(output.Role) != source.Role {
			return nil, toolObservationError("the captured native original metadata changed")
		}
		expected := nativeCapturedBundle(output)
		bundle := artifact.GetResourceBundle()
		if (output.EntryPath != "" && expected == nil) ||
			expected.GetSha256() != bundle.GetSha256() || expected.GetEntryPath() != bundle.GetEntryPath() ||
			len(expected.GetResources()) != len(bundle.GetResources()) ||
			(bundle != nil && bundle.Sha256 != artifactBundleDigest(artifact.Sha256, bundle)) {
			return nil, toolObservationError("the captured native resource bundle changed")
		}
		for index, resource := range bundle.GetResources() {
			original := output.Resources[index]
			if resource == nil || resource.Path != original.Path || resource.Name != original.Name ||
				resource.MimeType != original.MIMEType || resource.Size != original.Size ||
				resource.Sha256 != original.SHA256 || resource.StationObjectRef == "" ||
				len(original.Body) != 0 || original.Error != "" {
				return nil, toolObservationError("the captured native dependency metadata changed")
			}
		}
		matches++
	}
	if matches != 1 {
		return nil, toolObservationError("the native original has no unique captured output")
	}
	return item, nil
}

func nativeOutputRole(role string) model.ToolArtifactRole {
	switch role {
	case "after":
		return model.ToolArtifactRole_TOOL_ARTIFACT_ROLE_AFTER
	case "output":
		return model.ToolArtifactRole_TOOL_ARTIFACT_ROLE_OUTPUT
	}
	return model.ToolArtifactRole_TOOL_ARTIFACT_ROLE_UNSPECIFIED
}
