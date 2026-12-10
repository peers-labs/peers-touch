package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"mime/multipart"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	ossservice "github.com/peers-labs/peers-touch/station/app/subserver/oss/service"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// The existing OSS upload/read owner supplies both operations. Native capture
// has no object store or upload implementation of its own.
type NativeArtifactStorage interface {
	SaveFile(context.Context, ossservice.UploadAttribution, multipart.File, *multipart.FileHeader) (*ossmodel.FileMeta, error)
	ReadOwnedFile(context.Context, string, string, uint64) (*ossmodel.FileMeta, []byte, error)
}

func (s *TurnService) SetNativeArtifactStorageResolver(resolve func() NativeArtifactStorage) {
	s.artifactStorage = resolve
}

type nativeArtifactFile struct{ *bytes.Reader }

func (*nativeArtifactFile) Close() error { return nil }

func nativeTurnArtifactID(attempt, reference string) string {
	return "native_artifact_" + hashString(attempt + "\x00" + reference)[:32]
}

func nativeArtifactActivity(activity *externalruntime.Activity) (*externalruntime.Activity, error) {
	body, err := json.Marshal(activity)
	if err != nil {
		return nil, err
	}
	var retained externalruntime.Activity
	if err := json.Unmarshal(body, &retained); err != nil {
		return nil, err
	}
	// Durable activity carries exact item parameters and captured metadata.
	// Full file bodies live only in the original OSS owner.
	for _, output := range retained.NativeItem.Outputs {
		output.Body = nil
		for _, resource := range output.Resources {
			resource.Body = nil
		}
	}
	return &retained, nil
}

func (s *TurnService) nativeArtifactAuthorityTx(ctx context.Context, tx *gorm.DB, config *TurnConfig,
	item *cli.NativeItemObservation,
) (*model.NativeExecutionLocation, error) {
	var turn persistence.AgentTurn
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ? AND conversation_id = ? AND agent_id = ?", config.TurnID, config.ConversationID, config.AgentID).
		First(&turn).Error; err != nil || domain.TurnStatus(turn.Status) != domain.TurnStatusRunning {
		return nil, toolObservationError("native capture requires its original running Turn")
	}
	var attempt persistence.TurnAttempt
	if err := tx.Where("id = ? AND turn_id = ? AND ended_at IS NULL AND attempt_index = "+
		"(SELECT MAX(active.attempt_index) FROM agent_turn_attempts AS active WHERE active.turn_id = ?)",
		config.AttemptID, config.TurnID, config.TurnID).First(&attempt).Error; err != nil {
		return nil, toolObservationError("native capture attempt is no longer active")
	}
	current := *config
	if err := s.validatePinnedRuntimeAuthorityWithDB(ctx, tx, &current, providerRuntimeAuthorityCurrent); err != nil {
		return nil, err
	}
	var conversation persistence.Conversation
	if err := tx.Clauses(clause.Locking{Strength: "SHARE"}).
		Where("id = ? AND actor_ptid = ? AND agent_id = ? AND status <> ?",
			config.ConversationID, config.ActorID, config.AgentID, "deleted").First(&conversation).Error; err != nil {
		return nil, toolObservationError("native capture Topic custody is unavailable")
	}
	binding, err := persistence.UnmarshalConversationRuntimeBinding(conversation.RuntimeBinding)
	if err != nil || binding.GetExternalSessionId() != item.ThreadID {
		return nil, toolObservationError("native output belongs to another original session")
	}
	location, err := checkedNativeExecutionLocation(&attempt)
	slot := nativeBindingSlot(binding, binding.GetActiveNativeBindingKey())
	if err != nil || !proto.Equal(location, slot.GetExecutionLocation()) {
		return nil, toolObservationError("native capture location differs from its original attempt")
	}
	return location, nil
}

// Original activity and successful capture references commit together.
// Unreadable candidates remain in that activity for retry and create no empty
// TurnArtifact. No approval, ToolCall, dispatch or Runner continuation is added.
func (s *TurnService) persistNativeArtifacts(ctx context.Context, config *TurnConfig,
	activity *externalruntime.Activity,
) error {
	if activity != nil && activity.CaptureSourceSeq != 0 {
		return toolObservationError("native process cannot supply a capture retry link")
	}
	return s.persistNativeArtifactCapture(ctx, config, activity, nil)
}

func (s *TurnService) persistNativeArtifactCapture(ctx context.Context, config *TurnConfig,
	activity *externalruntime.Activity, retrySource *persistence.TurnEvent,
) error {
	if config == nil || activity == nil || activity.NativeItem == nil || s.convService == nil {
		return toolObservationError("native capture has no original event owner")
	}
	original := activity.NativeItem
	item, err := cli.DecodeNativeItem(original)
	if err != nil || !item.Complete || cli.ValidateNativeOutputSnapshots(ctx, original) != nil {
		return toolObservationError("native captured item or bytes are invalid")
	}
	retained, err := nativeArtifactActivity(activity)
	if err != nil {
		return err
	}
	retainedBody, err := json.Marshal(retained)
	if err != nil {
		return err
	}
	event := TurnEvent{Type: "external_activity", Stage: "external_runtime_activity",
		TurnID: config.TurnID, AttemptID: config.AttemptID, ConversationID: config.ConversationID, AgentID: config.AgentID,
		Source: "native-output-" + hashString(config.AttemptID + "\x00" + hashBytes(original.Params))[:32],
		Result: string(retainedBody)}
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	authority := func(tx *gorm.DB) (*model.NativeExecutionLocation, error) {
		if retrySource == nil {
			return s.nativeArtifactAuthorityTx(ctx, tx, config, item)
		}
		retry, err := s.loadNativeCaptureRetryTx(ctx, tx, config.ActorID,
			&model.RetryNativeArtifactCaptureRequest{ConversationId: config.ConversationID, TurnId: config.TurnID,
				AttemptId: config.AttemptID, OriginalEventSeq: uint64(retrySource.EventSeq)})
		if err != nil {
			return nil, err
		}
		if retry.row.Payload != retrySource.Payload || activity.CaptureSourceSeq != uint64(retry.row.EventSeq) ||
			cli.ValidateNativeRecaptureMetadata(retry.activity.NativeItem, activity.NativeItem) != nil {
			return nil, toolObservationError("native recapture changed its original event")
		}
		return retry.location, nil
	}
	type stagedArtifact struct {
		row      persistence.TurnArtifact
		source   *model.NativeArtifactSource
		output   *cli.NativeOutputSnapshot
		bundle   *model.ArtifactResourceBundle
		existing bool
		stored   bool
	}
	var staged []*stagedArtifact
	var location *model.NativeExecutionLocation
	published := false
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		location, err = authority(tx)
		if err != nil {
			return err
		}
		if err := validateNativeArtifactReplayTx(tx, config, item, original); err != nil {
			return err
		}
		for _, output := range original.Outputs {
			if output.Error != "" || output.BundleError != "" {
				event.Error = "native_output_capture_pending"
				continue
			}
			bundle := nativeCapturedBundle(output)
			source := &model.NativeArtifactSource{
				ConversationId: config.ConversationID, TurnId: config.TurnID, AttemptId: config.AttemptID,
				ExecutionLocation: location, NativeThreadId: item.ThreadID, NativeTurnId: item.TurnID, NativeItemId: item.ItemID,
				OriginalEventSeq: uint64(event.Seq), OriginalItemSha256: hashBytes(original.Params),
				OutputReference: output.Reference, Role: nativeOutputRole(output.Role),
				ProducingEventSeq: activity.CaptureSourceSeq,
			}
			id := nativeTurnArtifactID(config.AttemptID, output.Reference)
			existing, err := existingNativeArtifactTx(tx, config, id, output, bundle, source)
			if err != nil {
				return err
			}
			row := persistence.TurnArtifact{ID: id, ActorPTID: config.ActorID, ConversationID: config.ConversationID,
				TurnID: config.TurnID, AgentID: config.AgentID, Kind: "file", MIMEType: output.MIMEType,
				Name: output.Name, Size: output.Size, SHA256: output.SHA256,
				ChangeType: output.ChangeType, UnifiedDiff: output.UnifiedDiff,
				CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC()}
			staged = append(staged, &stagedArtifact{row: row, source: source, output: output,
				bundle: bundle, existing: existing})
		}
		return nil
	})
	if err != nil {
		return err
	}
	// OSS owns its own database operations and byte storage. Do not hold an
	// Agent transaction while it acquires the same single-connection pool.
	var storage NativeArtifactStorage
	for _, artifact := range staged {
		if artifact.existing {
			continue
		}
		if storage == nil && s.artifactStorage != nil {
			storage = s.artifactStorage()
		}
		if storage == nil {
			event.Error = "native_output_store_pending"
			continue
		}
		output := artifact.output
		meta, err := storeNativeOriginal(ctx, storage, config.ActorID, output.Name, output.MIMEType,
			output.Body, output.Size, output.SHA256)
		if errors.Is(err, errNativeOutputStorePending) {
			event.Error = "native_output_store_pending"
			continue
		}
		if err != nil {
			return err
		}
		bundlePending := false
		for index, resource := range output.Resources {
			stored, err := storeNativeOriginal(ctx, storage, config.ActorID, resource.Name, resource.MIMEType,
				resource.Body, resource.Size, resource.SHA256)
			if errors.Is(err, errNativeOutputStorePending) {
				event.Error = "native_output_store_pending"
				bundlePending = true
				break
			}
			if err != nil {
				return err
			}
			artifact.bundle.Resources[index].StationObjectRef = stored.Key
		}
		if bundlePending {
			continue
		}
		bundleJSON, err := encodeArtifactBundle(artifact.bundle)
		if err != nil {
			return err
		}
		artifact.row.StationObjectRef = meta.Key
		artifact.row.ResourceBundleJSON = bundleJSON
		artifact.stored = true
	}
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		currentLocation, err := authority(tx)
		if err != nil {
			return err
		}
		if !proto.Equal(location, currentLocation) {
			return toolObservationError("native capture location changed during original storage")
		}
		if err := validateNativeArtifactReplayTx(tx, config, item, original); err != nil {
			return err
		}
		var pending []*stagedArtifact
		for _, artifact := range staged {
			existing, err := existingNativeArtifactTx(tx, config, artifact.row.ID,
				artifact.output, artifact.bundle, artifact.source)
			if err != nil {
				return err
			}
			if existing {
				continue
			}
			if artifact.existing {
				return toolObservationError("native captured original disappeared during storage")
			}
			if artifact.stored {
				pending = append(pending, artifact)
			}
		}
		var existingEvents []persistence.TurnEvent
		if err := tx.Where("turn_id = ? AND attempt_id = ? AND event_type = ?",
			config.TurnID, config.AttemptID, event.Type).Find(&existingEvents).Error; err != nil {
			return err
		}
		for _, row := range existingEvents {
			var existing TurnEvent
			if json.Unmarshal([]byte(row.Payload), &existing) != nil {
				return toolObservationError("native captured event is invalid")
			}
			if existing.Source == event.Source && existing.Result == event.Result && existing.Error == event.Error {
				event.Seq = row.EventSeq
				break
			}
		}
		if event.Seq == 0 {
			payload, _ := json.Marshal(event)
			event.Seq, err = s.convService.persistTurnEventTx(tx, config.ConversationID, config.TurnID,
				config.AttemptID, event.Type, payload, time.Now().UTC())
			if err != nil {
				return err
			}
			published = true
		}
		for _, artifact := range pending {
			artifact.source.OriginalEventSeq = uint64(event.Seq)
			sourceBody, err := protojson.Marshal(artifact.source)
			if err != nil {
				return err
			}
			artifact.row.NativeSourceJSON = string(sourceBody)
			if err := tx.Create(&artifact.row).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	if published {
		s.convService.notifyTurnEvent(config.ConversationID, config.TurnID)
		emitLiveTurnEvent(ctx, config, config.TurnID, event)
	}
	if retrySource == nil {
		return s.observeAgentHookNativeItem(ctx, config, original)
	}
	return nil
}

func validateNativeArtifactReplayTx(tx *gorm.DB, config *TurnConfig, item *cli.NativeItemObservation,
	original *cli.NativeItemEvent,
) error {
	var priorActivities []persistence.TurnEvent
	if err := tx.Where("turn_id = ? AND attempt_id = ? AND event_type = ?",
		config.TurnID, config.AttemptID, "external_activity").Find(&priorActivities).Error; err != nil {
		return err
	}
	for index := range priorActivities {
		var prior TurnEvent
		if json.Unmarshal([]byte(priorActivities[index].Payload), &prior) != nil {
			return toolObservationError("native original activity is invalid")
		}
		if prior.Source == "" {
			continue // Streaming observations do not establish an outcome.
		}
		source, observed, err := nativeItemFromTurnEvent(&priorActivities[index], config)
		if err != nil {
			return err
		}
		if observed.Complete && nativeItemHookInvocation(config, observed) == nativeItemHookInvocation(config, item) &&
			(source.Method != original.Method || !bytes.Equal(source.Params, original.Params)) {
			return toolObservationError("native completed item replay changed its original outcome")
		}
	}
	return nil
}

func existingNativeArtifactTx(tx *gorm.DB, config *TurnConfig, id string, output *cli.NativeOutputSnapshot,
	bundle *model.ArtifactResourceBundle, source *model.NativeArtifactSource,
) (bool, error) {
	var existing persistence.TurnArtifact
	if err := tx.Where("id = ?", id).First(&existing).Error; errors.Is(err, gorm.ErrRecordNotFound) {
		return false, nil
	} else if err != nil {
		return false, err
	}
	artifact := turnArtifactToProto(&existing)
	if existing.ActorPTID != config.ActorID || existing.Name != output.Name ||
		existing.MIMEType != output.MIMEType || existing.Size != output.Size || existing.SHA256 != output.SHA256 ||
		existing.ChangeType != output.ChangeType || existing.UnifiedDiff != output.UnifiedDiff {
		return false, toolObservationError("native captured output replay changed its immutable bytes")
	}
	if artifact.GetResourceBundle().GetSha256() != bundle.GetSha256() {
		return false, toolObservationError("native replay changed its immutable resource bundle")
	}
	if _, err := resolveNativeArtifactSourceTx(tx, config.ActorID, config.ConversationID, artifact); err != nil {
		return false, err
	}
	if artifact.GetNativeSource().GetOutputReference() != source.OutputReference ||
		artifact.GetNativeSource().GetOriginalItemSha256() != source.OriginalItemSha256 {
		return false, toolObservationError("native captured output replay changed its source")
	}
	return true, nil
}
