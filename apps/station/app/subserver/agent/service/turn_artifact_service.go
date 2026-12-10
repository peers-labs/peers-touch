package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/gorm"
)

// ToolMediaObservation is ephemeral Provider input from an original receipt,
// never a history row or a user attachment. Exactly one source is present.
type ToolMediaObservation struct {
	ArtifactID string
	MessageID  string
	ToolName   string
	Source     *model.BrowserArtifactSource
	ToolSource *model.ToolArtifactSource
	Media      AdmittedAttachment
}

var errToolMediaUploadPending = errors.New("tool media original is still uploading")

func validateBrowserObservationSourceTx(tx *gorm.DB, config *TurnConfig, observation ToolMediaObservation) error {
	source := observation.Source
	if source == nil || source.GetConversationId() != config.ConversationID || source.GetTurnId() != config.TurnID ||
		config.toolContinuation == nil || source.GetAttemptId() != config.toolContinuation.AttemptID {
		return browserObservationError("observation no longer belongs to the original continuation")
	}
	var row persistence.TurnArtifact
	if err := tx.Where("id = ? AND actor_ptid = ? AND conversation_id = ? AND turn_id = ? AND tool_call_id = ?",
		observation.ArtifactID, config.ActorID, config.ConversationID, config.TurnID, source.GetToolCallId()).First(&row).Error; err != nil {
		return browserObservationError("original image changed before dispatch")
	}
	artifact := turnArtifactToProto(&row)
	if row.Kind != "image" || !proto.Equal(artifact.GetBrowserSource(), source) || row.StationObjectRef == "" ||
		row.SHA256 != normalizedSHA256(observation.Media.Ref.GetChecksum()) || row.Size != uint64(len(observation.Media.Body)) {
		return browserObservationError("original image source changed before dispatch")
	}
	var call persistence.ToolCall
	batchIDs, err := browserHandoffBatchIDs(tx, config, config.toolContinuation.ToolBatchID)
	if err != nil {
		return err
	}
	if err := tx.Where("actor_id = ? AND tool_call_id = ? AND tool_batch_id IN ? AND status = ?",
		config.ActorID, source.GetToolCallId(), batchIDs, persistence.ToolCallStatusSucceeded).
		First(&call).Error; err != nil {
		return browserObservationError("original screenshot receipt changed before dispatch")
	}
	var batch persistence.ToolBatch
	if err := tx.Where("id = ?", call.ToolBatchID).First(&batch).Error; err != nil {
		return err
	}
	artifact.Locator.StationObjectRef = ""
	receipt := &model.ClientCapabilityReceipt{
		Status:              model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_APPLIED,
		CapabilitySessionId: call.CapabilitySessionID, TargetDeviceId: call.TargetDeviceID,
	}
	if call.ToolBatchID != config.toolContinuation.ToolBatchID {
		_, err = validateBrowserArtifactCapture(&call, &batch, receipt, artifact)
	} else {
		_, err = validateBrowserArtifactSourceTx(tx, &call, &batch, receipt, artifact)
	}
	if err != nil {
		return browserObservationError("current browser source changed before dispatch")
	}
	return nil
}

func browserObservationError(reason string) error {
	return errcode.New(errcode.AgentInvalidSourceState, http.StatusConflict,
		"Browser screenshot cannot be used for this continuation: "+reason+
			". The original and task context are retained; reconnect the original device or take a new screenshot in this task.", nil)
}

// Only this batch's successful screenshot receipts can supply observations.
// Historical artifacts and model-supplied object references are never inputs.
func (s *TurnService) admitBrowserImageObservations(
	ctx context.Context, config *TurnConfig, batch *persistence.ToolBatch, messages []domain.Message,
) ([]ToolMediaObservation, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var calls []persistence.ToolCall
	batchIDs, err := browserHandoffBatchIDs(db, config, batch.ID)
	if err != nil {
		return nil, err
	}
	if err := db.Where("tool_batch_id IN ? AND tool_name = ? AND status = ?",
		batchIDs, "browser_screenshot", persistence.ToolCallStatusSucceeded).
		Order("dispatch_sequence ASC, id ASC").Find(&calls).Error; err != nil {
		return nil, err
	}
	if len(calls) == 0 {
		return nil, nil
	}
	caps := config.RuntimeCapabilities
	if !caps.GetInput().GetImage() {
		return nil, browserObservationError("the selected model has no declared image-input capability; select an image-capable model")
	}
	protocol := ""
	for _, capability := range caps.GetResolution() {
		if capability.GetCapabilityId() == "protocol" {
			protocol = capability.GetReasonCode()
		}
	}
	if !providerSupportsReceiptMedia(protocol) {
		return nil, browserObservationError("the selected adapter does not support receipt-bound images; select an OpenAI-compatible image model")
	}
	maxBytes := caps.GetLimits().GetAttachmentBytes()
	if limit := config.RuntimeBudget.GetMaxAttachmentBytes(); limit > 0 && (maxBytes == 0 || limit < maxBytes) {
		maxBytes = limit
	}
	count, total := len(config.AdmittedAttachments), uint64(0)
	for _, attachment := range config.AdmittedAttachments {
		total += attachment.Ref.GetSizeBytes()
	}
	if uint32(count+len(calls)) > caps.GetLimits().GetAttachmentCount() {
		return nil, browserObservationError("image count exceeds the model limit")
	}
	if s.attachmentAdmission == nil || s.attachmentAdmission.objects == nil {
		return nil, browserObservationError("private original storage is unavailable")
	}
	observations := make([]ToolMediaObservation, 0, len(calls))
	for _, call := range calls {
		actualBatch := *batch
		if call.ToolBatchID != batch.ID {
			if err := db.First(&actualBatch, "id = ?", call.ToolBatchID).Error; err != nil {
				return nil, err
			}
		}
		if call.ActorID != config.ActorID || call.ConversationID != config.ConversationID ||
			call.TurnID != config.TurnID || call.AttemptID != batch.AttemptID ||
			call.CapabilityID != "browser.observe" || !call.ResultPersisted || call.ResultID == "" {
			return nil, browserObservationError("receipt belongs to a different task or attempt")
		}
		var result persistence.ToolResult
		if err := db.Where("id = ? AND tool_call_id = ? AND tool_batch_id = ? AND turn_id = ? AND attempt_id = ?",
			call.ResultID, call.ToolCallID, actualBatch.ID, call.TurnID, call.AttemptID).First(&result).Error; err != nil ||
			result.Status != persistence.ToolReceiptStatusApplied {
			return nil, browserObservationError("matching successful tool receipt is unavailable")
		}
		matched := false
		for _, message := range messages {
			if message.MessageID != result.MessageID {
				continue
			}
			var metadata struct {
				ToolCallID string `json:"tool_call_id"`
			}
			matched = message.Role == domain.MessageRoleTool && message.TurnID == call.TurnID &&
				message.ConversationID == call.ConversationID &&
				json.Unmarshal(message.MetadataJSON, &metadata) == nil && metadata.ToolCallID == call.ToolCallID &&
				message.Content == fmt.Sprintf("[%s] %s", call.ToolName, result.BoundedResult)
		}
		if !matched {
			return nil, browserObservationError("original tool result is absent from the selected input")
		}
		var rows []persistence.TurnArtifact
		if err := db.Where("tool_call_id = ? AND turn_id = ? AND kind = ?", call.ToolCallID, call.TurnID, "image").Find(&rows).Error; err != nil {
			return nil, err
		}
		if len(rows) != 1 || rows[0].ActorPTID != call.ActorID || rows[0].ConversationID != call.ConversationID {
			return nil, browserObservationError("original image is missing or belongs to another actor")
		}
		row := &rows[0]
		artifact := turnArtifactToProto(row)
		// Reuse the original signed-source validator. The Station locator is
		// deliberately excluded from that immutable capture-source check.
		artifact.Locator.StationObjectRef = ""
		receipt := &model.ClientCapabilityReceipt{
			Status:              model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_APPLIED,
			CapabilitySessionId: call.CapabilitySessionID, TargetDeviceId: call.TargetDeviceID,
		}
		if call.ToolBatchID != batch.ID {
			_, err = validateBrowserArtifactCapture(&call, &actualBatch, receipt, artifact)
		} else {
			_, err = validateBrowserArtifactSourceTx(db, &call, &actualBatch, receipt, artifact)
		}
		if err != nil {
			return nil, browserObservationError("image source or current tab generation is stale")
		}
		if row.StationObjectRef == "" {
			return nil, errToolMediaUploadPending
		}
		if maxBytes == 0 || total > maxBytes || row.Size > maxBytes-total {
			return nil, browserObservationError("image bytes exceed the model or turn budget")
		}
		meta, body, err := s.attachmentAdmission.objects.ReadOwnedFile(ctx, config.ActorID, row.StationObjectRef, row.Size)
		if err != nil || meta == nil {
			return nil, browserObservationError("the Station original is unavailable")
		}
		sum := sha256.Sum256(body)
		if meta.OwnerPTID != config.ActorID || meta.Visibility != ossmodel.VisibilityPrivate ||
			meta.DeletedAt != nil || (meta.ExpiresAt != nil && !meta.ExpiresAt.After(s.attachmentAdmission.now())) ||
			attachmentMimeEssence(meta.Mime) != "image/png" || meta.Size != int64(row.Size) ||
			uint64(len(body)) != row.Size || normalizedSHA256(meta.Sha256) != row.SHA256 ||
			hex.EncodeToString(sum[:]) != row.SHA256 {
			return nil, browserObservationError("private original MIME, size or checksum does not match the receipt")
		}
		if err := validateToolMediaBytes("image/png", body); err != nil {
			return nil, browserObservationError("original PNG format or dimensions are invalid")
		}
		total += row.Size
		observations = append(observations, ToolMediaObservation{
			ArtifactID: row.ID, MessageID: result.MessageID, ToolName: call.ToolName, Source: artifact.BrowserSource,
			Media: AdmittedAttachment{Ref: &model.AgentAttachmentRef{
				AttachmentId: row.ID, Filename: row.Name, MimeType: "image/png",
				SizeBytes: row.Size, Checksum: "sha256:" + row.SHA256,
			}, Body: body},
		})
	}
	return observations, nil
}

func (s *TurnService) ListTurnArtifacts(
	ctx context.Context,
	actorPTID string,
	req *model.ListTurnArtifactsRequest,
) ([]*model.TurnArtifact, error) {
	actorPTID = strings.TrimSpace(actorPTID)
	if actorPTID == "" || req == nil || strings.TrimSpace(req.GetConversationId()) == "" {
		return nil, errcode.New(
			errcode.AgentInvalidRequest,
			http.StatusBadRequest,
			"actor and conversation_id are required",
			nil,
		)
	}
	if len(req.GetTurnIds()) > 100 {
		return nil, errcode.New(
			errcode.AgentInvalidRequest,
			http.StatusBadRequest,
			"turn_ids cannot exceed 100",
			nil,
		)
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	query := db.WithContext(ctx).
		Where("actor_ptid = ? AND conversation_id = ?", actorPTID, strings.TrimSpace(req.GetConversationId())).
		Order("created_at ASC, id ASC")
	if len(req.GetTurnIds()) > 0 {
		query = query.Where("turn_id IN ?", req.GetTurnIds())
	}
	var rows []persistence.TurnArtifact
	if err := query.Find(&rows).Error; err != nil {
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "failed to list turn artifacts", err)
	}
	artifacts := make([]*model.TurnArtifact, 0, len(rows))
	for i := range rows {
		artifacts = append(artifacts, turnArtifactToProto(&rows[i]))
	}
	return artifacts, nil
}

func (s *TurnService) GetTurnArtifact(
	ctx context.Context,
	actorPTID string,
	artifactID string,
) (*model.TurnArtifact, error) {
	row, err := s.getTurnArtifactRow(ctx, actorPTID, artifactID)
	if err != nil {
		return nil, err
	}
	artifact := turnArtifactToProto(row)
	if row.NativeSourceJSON != "" {
		db, err := s.getDB(ctx)
		if err != nil {
			return nil, err
		}
		if _, err := resolveNativeArtifactSourceTx(db, actorPTID, row.ConversationID, artifact); err != nil {
			return nil, err
		}
	}
	return artifact, nil
}

func (s *TurnService) getTurnArtifactRow(
	ctx context.Context,
	actorPTID string,
	artifactID string,
) (*persistence.TurnArtifact, error) {
	actorPTID = strings.TrimSpace(actorPTID)
	artifactID = strings.TrimSpace(artifactID)
	if actorPTID == "" || artifactID == "" {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "actor and artifact_id are required", nil)
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var row persistence.TurnArtifact
	if err := db.WithContext(ctx).
		Where("id = ? AND actor_ptid = ?", artifactID, actorPTID).
		First(&row).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return nil, errcode.New(errcode.AgentNotFound, http.StatusNotFound, "turn artifact not found", err)
		}
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "failed to get turn artifact", err)
	}
	return &row, nil
}

func turnArtifactToProto(row *persistence.TurnArtifact) *model.TurnArtifact {
	if row == nil {
		return nil
	}
	kind := model.TurnArtifactKind_TURN_ARTIFACT_KIND_FILE
	var source *model.BrowserArtifactSource
	var toolSource *model.ToolArtifactSource
	var nativeSource *model.NativeArtifactSource
	if row.NativeSourceJSON != "" {
		nativeSource = &model.NativeArtifactSource{}
		if err := protojson.Unmarshal([]byte(row.NativeSourceJSON), nativeSource); err != nil {
			nativeSource = nil
		}
	}
	if row.ToolSourceJSON != "" {
		toolSource = &model.ToolArtifactSource{}
		if err := protojson.Unmarshal([]byte(row.ToolSourceJSON), toolSource); err != nil {
			toolSource = nil
		}
	}
	if row.Kind == "image" {
		kind = model.TurnArtifactKind_TURN_ARTIFACT_KIND_IMAGE
		if row.BrowserSourceJSON != "" {
			source = &model.BrowserArtifactSource{}
			if err := protojson.Unmarshal([]byte(row.BrowserSourceJSON), source); err != nil {
				source = nil
			}
		}
	}
	return &model.TurnArtifact{
		ArtifactId:     row.ID,
		TurnId:         row.TurnID,
		AgentId:        row.AgentID,
		ToolCallId:     row.ToolCallID,
		Kind:           kind,
		ConversationId: row.ConversationID,
		MimeType:       row.MIMEType,
		BrowserSource:  source,
		ToolSource:     toolSource,
		NativeSource:   nativeSource,
		ResourceBundle: decodeArtifactBundle(row.ResourceBundleJSON),
		Name:           row.Name,
		Size:           row.Size,
		Sha256:         row.SHA256,
		Locator: &model.TurnArtifactLocator{
			ClientLocalRef:   row.ClientLocalRef,
			ClientDeviceId:   row.ClientDeviceID,
			StationObjectRef: row.StationObjectRef,
		},
		ChangeType:    row.ChangeType,
		BeforeSha256:  row.BeforeSHA256,
		BeforeSize:    row.BeforeSize,
		UnifiedDiff:   row.UnifiedDiff,
		DiffTruncated: row.DiffTruncated,
		CreatedAt:     timestamppb.New(row.CreatedAt),
	}
}

func isToolImageMIME(mime string) bool {
	return mime == "image/png" || mime == "image/jpeg" || mime == "image/webp"
}
