package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"image"
	_ "image/jpeg"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	_ "golang.org/x/image/webp"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

func validateToolObservationCapabilities(config *TurnConfig, observations []ToolMediaObservation) error {
	if len(observations) == 0 {
		return nil
	}
	for _, observation := range observations {
		mime := observation.Media.Ref.GetMimeType()
		if isToolImageMIME(mime) && !config.RuntimeCapabilities.GetInput().GetImage() {
			return toolObservationError("the selected model has no declared image input; select an image-capable model")
		}
		if mime == "audio/wav" && !config.RuntimeCapabilities.GetInput().GetAudio() {
			return toolObservationError("the selected model has no declared audio input; select an audio-capable model")
		}
	}
	protocol := ""
	for _, capability := range config.RuntimeCapabilities.GetResolution() {
		if capability.GetCapabilityId() == "protocol" {
			protocol = capability.GetReasonCode()
		}
	}
	if !providerSupportsReceiptMedia(protocol) {
		return toolObservationError("the selected adapter does not support receipt-bound media; select an OpenAI-compatible model")
	}
	return nil
}

func validateToolObservationSourceTx(tx *gorm.DB, config *TurnConfig, observation ToolMediaObservation) error {
	if observation.Source != nil {
		if observation.ToolSource != nil || observation.ToolName != "browser_screenshot" {
			return toolObservationError("browser and generic original sources conflict")
		}
		return validateBrowserObservationSourceTx(tx, config, observation)
	}
	if config.toolContinuation == nil || observation.ToolSource == nil ||
		observation.ToolSource.GetTurnId() != config.TurnID ||
		observation.ToolSource.GetAttemptId() != config.toolContinuation.AttemptID {
		return toolObservationError("the observation no longer belongs to the original continuation")
	}
	var row persistence.TurnArtifact
	if err := tx.Where("id = ? AND actor_ptid = ? AND conversation_id = ?", observation.ArtifactID,
		config.ActorID, config.ConversationID).First(&row).Error; err != nil {
		return toolObservationError("the original changed before dispatch")
	}
	artifact := turnArtifactToProto(&row)
	call, result, err := resolveToolArtifactReceipt(tx, config.ActorID, config.ConversationID, artifact)
	if err != nil {
		return err
	}
	batchIDs, err := browserHandoffBatchIDs(tx, config, config.toolContinuation.ToolBatchID)
	if err != nil {
		return err
	}
	if call.Status != persistence.ToolCallStatusSucceeded || !containsStr(batchIDs, call.ToolBatchID) ||
		call.ToolName != observation.ToolName || result.MessageID != observation.MessageID ||
		row.StationObjectRef == "" || !proto.Equal(artifact.GetToolSource(), observation.ToolSource) ||
		row.MIMEType != observation.Media.Ref.GetMimeType() || row.Size != uint64(len(observation.Media.Body)) ||
		row.SHA256 != normalizedSHA256(observation.Media.Ref.GetChecksum()) {
		return toolObservationError("the receipt, source or original bytes changed before dispatch")
	}
	return nil
}

// Generic media joins the original Browser observation owner. Only the current
// batch's successful, qualified typed result can supply model media.
func (s *TurnService) admitToolMediaObservations(ctx context.Context, config *TurnConfig, batch *persistence.ToolBatch, messages []domain.Message) ([]ToolMediaObservation, error) {
	observations, err := s.admitBrowserImageObservations(ctx, config, batch, messages)
	if err != nil {
		return nil, err
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	batchIDs, err := browserHandoffBatchIDs(db, config, batch.ID)
	if err != nil {
		return nil, err
	}
	var rows []persistence.TurnArtifact
	if err := db.Where("actor_ptid = ? AND conversation_id = ? AND turn_id = ? AND tool_source_json <> '' AND mime_type IN ?",
		config.ActorID, config.ConversationID, config.TurnID, []string{"image/png", "image/jpeg", "image/webp", "audio/wav"}).
		Order("created_at ASC, id ASC").Find(&rows).Error; err != nil {
		return nil, err
	}
	for i := range rows {
		row := &rows[i]
		artifact := turnArtifactToProto(row)
		// Other batches, failed/unknown receipts and historical images are never
		// injected automatically. Explicit text reads keep their own contract.
		var candidate persistence.ToolCall
		if err := db.Where("actor_id = ? AND tool_call_id = ? AND tool_batch_id IN ? AND status = ?",
			config.ActorID, row.ToolCallID, batchIDs, persistence.ToolCallStatusSucceeded).First(&candidate).Error; err != nil {
			if err == gorm.ErrRecordNotFound {
				continue
			}
			return nil, err
		}
		call, result, err := resolveToolArtifactReceipt(db, config.ActorID, config.ConversationID, artifact)
		if err != nil {
			return nil, err
		}
		if call.TurnID != config.TurnID || call.AttemptID != batch.AttemptID {
			return nil, toolObservationError("the original receipt belongs to another attempt")
		}
		if err := matchToolMediaResult(call, result, artifact, messages); err != nil {
			return nil, err
		}
		if row.StationObjectRef == "" {
			return nil, errToolMediaUploadPending
		}
		observations = append(observations, ToolMediaObservation{
			ArtifactID: row.ID, MessageID: result.MessageID, ToolName: call.ToolName, ToolSource: artifact.GetToolSource(),
			Media: AdmittedAttachment{Ref: &model.AgentAttachmentRef{
				AttachmentId: row.ID, Filename: row.Name, MimeType: row.MIMEType, SizeBytes: row.Size, Checksum: "sha256:" + row.SHA256,
			}},
		})
	}
	if err := validateToolObservationCapabilities(config, observations); err != nil {
		return nil, err
	}
	if len(observations) == 0 {
		return nil, nil
	}
	if uint32(len(config.AdmittedAttachments)+len(observations)) > config.RuntimeCapabilities.GetLimits().GetAttachmentCount() {
		return nil, toolObservationError("media count exceeds the model limit")
	}
	maxBytes := config.RuntimeCapabilities.GetLimits().GetAttachmentBytes()
	if limit := config.RuntimeBudget.GetMaxAttachmentBytes(); limit > 0 && (maxBytes == 0 || limit < maxBytes) {
		maxBytes = limit
	}
	var total uint64
	for _, attachment := range config.AdmittedAttachments {
		if attachment.Ref.GetSizeBytes() > maxBytes-total {
			return nil, toolObservationError("attachments exceed the model byte budget")
		}
		total += attachment.Ref.GetSizeBytes()
	}
	for i := range observations {
		observation := &observations[i]
		if observation.Media.Ref.GetSizeBytes() > maxBytes-total {
			return nil, toolObservationError("tool media exceeds the model byte budget")
		}
		total += observation.Media.Ref.GetSizeBytes()
		if observation.Source != nil {
			continue // Browser owner has already verified its exact private PNG.
		}
		if observation.Media.Ref.GetSizeBytes() > 20<<20 || s.attachmentAdmission == nil || s.attachmentAdmission.objects == nil {
			return nil, toolObservationError("media exceeds the bounded decoder limit or private storage is unavailable")
		}
		var row persistence.TurnArtifact
		if err := db.Where("id = ? AND actor_ptid = ?", observation.ArtifactID, config.ActorID).First(&row).Error; err != nil {
			return nil, err
		}
		meta, body, err := s.attachmentAdmission.objects.ReadOwnedFile(ctx, config.ActorID, row.StationObjectRef, row.Size)
		sum := sha256.Sum256(body)
		if err != nil || !toolArtifactObjectMatches(meta, config.ActorID, turnArtifactToProto(&row)) ||
			(meta.ExpiresAt != nil && !meta.ExpiresAt.After(s.attachmentAdmission.now())) ||
			uint64(len(body)) != row.Size || hex.EncodeToString(sum[:]) != row.SHA256 {
			return nil, toolObservationError("private original bytes do not match the receipt")
		}
		if err := validateToolMediaBytes(row.MIMEType, body); err != nil {
			return nil, err
		}
		observation.Media.Body = body
	}
	return observations, nil
}

func matchToolMediaResult(call *persistence.ToolCall, result *persistence.ToolResult, artifact *model.TurnArtifact, messages []domain.Message) error {
	matches := 0
	for _, message := range messages {
		if message.MessageID != result.MessageID {
			continue
		}
		var metadata struct {
			ToolCallID string `json:"tool_call_id"`
		}
		if message.Role != domain.MessageRoleTool || message.ConversationID != call.ConversationID ||
			message.TurnID != call.TurnID || json.Unmarshal(message.MetadataJSON, &metadata) != nil ||
			metadata.ToolCallID != call.ToolCallID || message.Content != fmt.Sprintf("[%s] %s", call.ToolName, result.BoundedResult) {
			return toolObservationError("the original tool message does not match its receipt")
		}
		matches++
	}
	if matches != 1 {
		return toolObservationError("the selected input has no unique original tool receipt")
	}
	var envelope struct {
		ToolName string `json:"toolName"`
		CallID   string `json:"callId"`
		Output   struct {
			Contents json.RawMessage `json:"contents"`
		} `json:"output"`
	}
	if json.Unmarshal(result.BoundedResult, &envelope) != nil || envelope.ToolName != call.ToolName ||
		envelope.CallID != call.ToolCallID || len(envelope.Output.Contents) == 0 {
		return toolObservationError("the original typed content is unavailable")
	}
	var contents model.ToolResultContents
	if protojson.Unmarshal(envelope.Output.Contents, &contents) != nil || len(contents.GetItems()) > 128 {
		return toolObservationError("the original typed content is invalid")
	}
	seen, found := map[string]bool{}, false
	for _, item := range contents.GetItems() {
		if text, ok := item.GetContent().(*model.ToolResultContent_Text); ok {
			if len(text.Text) > 8<<10 {
				return toolObservationError("typed text exceeds its original bound")
			}
			continue
		}
		resource := item.GetResource()
		if resource == nil || resource.GetArtifactId() == "" || seen[resource.GetArtifactId()] {
			return toolObservationError("typed resources are invalid or duplicated")
		}
		seen[resource.GetArtifactId()] = true
		if resource.GetArtifactId() == artifact.GetArtifactId() {
			if resource.GetName() != artifact.GetName() || resource.GetMimeType() != artifact.GetMimeType() ||
				resource.GetSize() != artifact.GetSize() || resource.GetSha256() != artifact.GetSha256() {
				return toolObservationError("typed media differs from its original artifact")
			}
			found = true
		}
	}
	if !found {
		return toolObservationError("the media is not in the original typed result")
	}
	return nil
}

func validateToolMediaBytes(mime string, body []byte) error {
	if isToolImageMIME(mime) {
		config, format, err := image.DecodeConfig(bytes.NewReader(body))
		expected := map[string]string{"image/png": "png", "image/jpeg": "jpeg", "image/webp": "webp"}[mime]
		if err != nil || format != expected || config.Width <= 0 || config.Height <= 0 ||
			uint64(config.Width)*uint64(config.Height) > 20_000_000 {
			return toolObservationError("the image format or dimensions are invalid")
		}
		if _, _, err := image.Decode(bytes.NewReader(body)); err != nil {
			return toolObservationError("the original image cannot be decoded")
		}
		return nil
	}
	if mime != "audio/wav" || len(body) < 44 || string(body[:4]) != "RIFF" || string(body[8:12]) != "WAVE" ||
		uint64(binary.LittleEndian.Uint32(body[4:8]))+8 != uint64(len(body)) {
		return toolObservationError("the original is not a complete PCM WAV")
	}
	var alignment uint16
	var dataBytes uint32
	offset := 12
	for offset+8 <= len(body) {
		size := uint64(binary.LittleEndian.Uint32(body[offset+4 : offset+8]))
		end := uint64(offset) + 8 + size
		if end > uint64(len(body)) {
			return toolObservationError("WAV chunk exceeds the original length")
		}
		chunk := body[offset+8 : end]
		switch string(body[offset : offset+4]) {
		case "fmt ":
			if alignment != 0 || len(chunk) < 16 || binary.LittleEndian.Uint16(chunk[:2]) != 1 {
				return toolObservationError("WAV must contain one PCM format")
			}
			channels, bits := binary.LittleEndian.Uint16(chunk[2:4]), binary.LittleEndian.Uint16(chunk[14:16])
			rate := binary.LittleEndian.Uint32(chunk[4:8])
			alignment = binary.LittleEndian.Uint16(chunk[12:14])
			if channels == 0 || channels > 8 || bits == 0 || bits > 32 || bits%8 != 0 ||
				alignment != channels*(bits/8) || rate == 0 ||
				uint64(binary.LittleEndian.Uint32(chunk[8:12])) != uint64(rate)*uint64(alignment) {
				return toolObservationError("WAV PCM rates or alignment are invalid")
			}
		case "data":
			if dataBytes != 0 || size == 0 {
				return toolObservationError("WAV data is empty or duplicated")
			}
			dataBytes = uint32(size)
		}
		offset = int(end + size%2)
		if offset > len(body) {
			return toolObservationError("WAV padding is incomplete")
		}
	}
	if offset != len(body) || alignment == 0 || dataBytes == 0 || dataBytes%uint32(alignment) != 0 {
		return toolObservationError("WAV PCM data is missing or misaligned")
	}
	return nil
}
