package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	ossservice "github.com/peers-labs/peers-touch/station/app/subserver/oss/service"
	"gorm.io/gorm"
)

func toolObservationError(reason string) error {
	return errcode.New(errcode.AgentInvalidSourceState, http.StatusConflict,
		"Tool original cannot be read: "+reason+
			". The original and task context are retained; upload the original from its device or run the tool again in this task.", nil)
}

// resolveToolArtifactReceipt uses the persisted dispatch and receipt, never a
// model-supplied path, device/session pin, or object key.
func resolveToolArtifactReceipt(tx *gorm.DB, actor, conversation string, artifact *model.TurnArtifact) (*persistence.ToolCall, *persistence.ToolResult, error) {
	if artifact == nil || artifact.GetConversationId() != conversation || artifact.GetToolSource() == nil {
		return nil, nil, toolObservationError("the original source belongs to a different task")
	}
	var call persistence.ToolCall
	if err := tx.Where("actor_id = ? AND conversation_id = ? AND tool_call_id = ?",
		actor, conversation, artifact.GetToolCallId()).First(&call).Error; err != nil ||
		!call.ResultPersisted || call.ResultID == "" ||
		(call.Status != persistence.ToolCallStatusSucceeded && call.Status != persistence.ToolCallStatusFailed &&
			call.Status != persistence.ToolCallStatusCancelled && call.Status != persistence.ToolCallStatusExpired) {
		return nil, nil, toolObservationError("the original applied or failed receipt is unavailable")
	}
	var batch persistence.ToolBatch
	var dispatch persistence.ToolDispatchOutbox
	if err := tx.Where("id = ?", call.ToolBatchID).First(&batch).Error; err != nil {
		return nil, nil, err
	}
	if batch.ActorID != actor || batch.ConversationID != conversation || batch.TurnID != call.TurnID || batch.AttemptID != call.AttemptID {
		return nil, nil, toolObservationError("the original batch belongs to another task or attempt")
	}
	if err := tx.Where("tool_call_id = ? AND fencing_token = ? AND actor_id = ? AND capability_session_id = ? AND target_device_id = ?",
		call.ToolCallID, call.FencingToken, actor, call.CapabilitySessionID, call.TargetDeviceID).First(&dispatch).Error; err != nil {
		return nil, nil, toolObservationError("the original dispatch identity is unavailable")
	}
	if _, err := validateToolArtifactSource(&call, &batch, dispatch.RequestID, artifact); err != nil {
		return nil, nil, err
	}
	var result persistence.ToolResult
	if err := tx.Where("id = ? AND tool_call_id = ? AND tool_batch_id = ? AND turn_id = ? AND attempt_id = ?",
		call.ResultID, call.ToolCallID, call.ToolBatchID, call.TurnID, call.AttemptID).First(&result).Error; err != nil ||
		(result.Status != persistence.ToolReceiptStatusApplied && result.Status != persistence.ToolReceiptStatusFailed) ||
		(call.Status == persistence.ToolCallStatusSucceeded) != (result.Status == persistence.ToolReceiptStatusApplied) {
		return nil, nil, toolObservationError("the original receipt has changed")
	}
	return &call, &result, nil
}

func toolArtifactObjectMatches(meta *ossmodel.FileMeta, actor string, artifact *model.TurnArtifact) bool {
	return meta != nil && meta.OwnerPTID == actor && meta.Visibility == ossmodel.VisibilityPrivate &&
		meta.DeletedAt == nil && (meta.ExpiresAt == nil || meta.ExpiresAt.After(time.Now().UTC())) &&
		meta.Size >= 0 && uint64(meta.Size) == artifact.GetSize() &&
		attachmentMimeEssence(meta.Mime) == artifact.GetMimeType() &&
		normalizedSHA256(meta.Sha256) == artifact.GetSha256()
}

func RegisterTurnArtifactReadTool(registry *ToolRegistryService, turns *TurnService, resolveReader func() ossservice.AttachmentReader) {
	registry.Register(&domain.ToolDefinition{
		Name: "tool_artifact_read",
		Description: "Read the next UTF-8 byte page of an original tool output, stdout/stderr log or file snapshot in this task. " +
			"Use the artifact_id returned by the original tool; offset starts at zero, then use next_offset. " +
			"Never supply a path or object key. The original must have its private Station copy; an unavailable copy is retained for retry.",
		JSONSchema: json.RawMessage(`{"type":"object","additionalProperties":false,"properties":{"artifact_id":{"type":"string"},"offset":{"type":"integer","minimum":0},"max_bytes":{"type":"integer","minimum":4,"maximum":2048}},"required":["artifact_id"]}`),
		Handler: func(ctx context.Context, meta *domain.ToolCallMeta, args json.RawMessage) (*domain.ToolResult, error) {
			var input struct {
				ArtifactID string `json:"artifact_id"`
				Offset     uint64 `json:"offset"`
				MaxBytes   uint64 `json:"max_bytes"`
			}
			if err := json.Unmarshal(args, &input); err != nil {
				return nil, err
			}
			if input.MaxBytes == 0 {
				input.MaxBytes = 2048
			}
			if input.MaxBytes < 4 || input.MaxBytes > 2048 || meta == nil || meta.ConversationID == "" {
				return nil, toolObservationError("a task-bound read of at most 2048 bytes is required")
			}
			artifact, err := turns.GetTurnArtifact(ctx, meta.ActorID, input.ArtifactID)
			if err != nil {
				return nil, err
			}
			db, err := turns.getDB(ctx)
			if err != nil {
				return nil, err
			}
			if artifact.GetNativeSource() != nil {
				if _, err := resolveNativeArtifactSourceTx(db, meta.ActorID, meta.ConversationID, artifact); err != nil {
					return nil, err
				}
			} else {
				if _, _, err := resolveToolArtifactReceipt(db, meta.ActorID, meta.ConversationID, artifact); err != nil {
					return nil, err
				}
			}
			if !isToolTextMIME(artifact.GetMimeType()) || input.Offset > artifact.GetSize() {
				return nil, toolObservationError("this original is not UTF-8 text or the offset exceeds its length")
			}
			if artifact.GetLocator().GetStationObjectRef() == "" {
				return nil, toolObservationError("the private Station copy is still uploading")
			}
			if resolveReader == nil {
				return nil, toolObservationError("private original storage is unavailable")
			}
			reader := resolveReader()
			if reader == nil {
				return nil, toolObservationError("private original storage is unavailable")
			}
			object, body, err := reader.ReadOwnedFileRange(ctx, meta.ActorID, artifact.GetLocator().GetStationObjectRef(), input.Offset, input.MaxBytes+3)
			if err != nil || !toolArtifactObjectMatches(object, meta.ActorID, artifact) {
				return nil, toolObservationError("private original metadata does not match the receipt")
			}
			body = body[:min(uint64(len(body)), input.MaxBytes)]
			for trimmed := 0; !utf8.Valid(body) && len(body) > 0 && trimmed < 3 &&
				input.Offset+uint64(len(body)) < artifact.GetSize(); trimmed++ {
				body = body[:len(body)-1]
			}
			if !utf8.Valid(body) || (len(body) == 0 && input.Offset < artifact.GetSize()) {
				return nil, toolObservationError("use a returned next_offset on a valid UTF-8 original")
			}
			sum := sha256.Sum256(body)
			encoded, err := json.Marshal(map[string]any{
				"artifact_id": artifact.GetArtifactId(), "mime_type": artifact.GetMimeType(),
				"size": fmt.Sprint(artifact.GetSize()), "sha256": artifact.GetSha256(),
				"offset": fmt.Sprint(input.Offset), "next_offset": fmt.Sprint(input.Offset + uint64(len(body))),
				"range_sha256": hex.EncodeToString(sum[:]), "content": string(body),
				"complete": input.Offset+uint64(len(body)) == artifact.GetSize(),
			})
			return &domain.ToolResult{Content: string(encoded)}, err
		},
	})
}

func isToolTextMIME(mime string) bool {
	return strings.HasPrefix(mime, "text/") || mime == "application/json" || mime == "application/x-ndjson" ||
		mime == "application/yaml" || mime == "application/toml" || mime == "application/xml"
}
