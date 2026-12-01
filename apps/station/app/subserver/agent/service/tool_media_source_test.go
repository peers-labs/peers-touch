package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

func TestToolMediaRetainsOriginalDispatchWithoutBrowserAuthority(t *testing.T) {
	for _, mime := range []string{"image/png", "image/jpeg", "image/webp", "audio/wav"} {
		t.Run(mime, func(t *testing.T) {
			db, _, _ := browserScreenshotReceiptFixture(t)
			call, receipt := toolArtifactReceiptFixture(t)
			call.ToolName, call.CapabilityID = "mcp_fixture", "mcp.tool.fixture"
			artifact := receipt.Artifacts[0]
			artifact.MimeType = mime
			artifact.ToolSource.Role = model.ToolArtifactRole_TOOL_ARTIFACT_ROLE_MCP_RESOURCE
			if isToolImageMIME(mime) {
				artifact.Kind = model.TurnArtifactKind_TURN_ARTIFACT_KIND_IMAGE
			}
			if err := persistTurnArtifactsTx(db, call, receipt, time.Now().UTC()); err != nil {
				t.Fatal(err)
			}
			var row persistence.TurnArtifact
			if err := db.First(&row, "id = ?", artifact.ArtifactId).Error; err != nil {
				t.Fatal(err)
			}
			restored := turnArtifactToProto(&row)
			if restored.GetKind() != artifact.Kind || restored.GetBrowserSource() != nil ||
				!proto.Equal(restored.GetToolSource(), artifact.ToolSource) || restored.GetMimeType() != mime {
				t.Fatal("media resource changed its source or kind")
			}
			artifact.ToolSource.RequestId = "other-dispatch"
			if err := persistTurnArtifactsTx(db, call, receipt, time.Now().UTC()); err == nil {
				t.Fatal("media MIME accepted a foreign dispatch")
			}
		})
	}
}

func genericToolMediaFixture(t *testing.T) (*gorm.DB, *TurnService, *TurnConfig, *persistence.ToolBatch, []domain.Message, *attachmentMetadataReaderStub) {
	t.Helper()
	db, _, _ := browserScreenshotReceiptFixture(t)
	if err := db.AutoMigrate(&persistence.ToolCall{}, &persistence.ToolResult{}, &persistence.ToolDispatchOutbox{}); err != nil {
		t.Fatal(err)
	}
	call, receipt := toolArtifactReceiptFixture(t)
	call.ID, call.ToolName, call.CapabilityID = "generic-call", "mcp_fixture", "mcp.tool.fixture"
	call.Status, call.ResultPersisted, call.ResultID = persistence.ToolCallStatusSucceeded, true, "generic-receipt"
	call.BoundedArguments, call.ResourceRefs = []byte("{}"), []byte("[]")
	var encoded bytes.Buffer
	if err := png.Encode(&encoded, image.NewRGBA(image.Rect(0, 0, 3, 2))); err != nil {
		t.Fatal(err)
	}
	body := encoded.Bytes()
	artifact := receipt.Artifacts[0]
	artifact.Kind, artifact.Name, artifact.MimeType = model.TurnArtifactKind_TURN_ARTIFACT_KIND_IMAGE, "sample.png", "image/png"
	artifact.Size, artifact.Sha256 = uint64(len(body)), fmt.Sprintf("%x", sha256.Sum256(body))
	artifact.ToolSource.Role = model.ToolArtifactRole_TOOL_ARTIFACT_ROLE_MCP_RESOURCE
	receipt.Status = model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_APPLIED
	if err := persistTurnArtifactsTx(db, call, receipt, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&persistence.TurnArtifact{}).Where("id = ?", artifact.ArtifactId).
		Update("station_object_ref", "cas/generic-image").Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(call).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.ToolDispatchOutbox{
		RequestID: receipt.RequestId, ActorID: call.ActorID, ToolCallID: call.ToolCallID,
		CapabilitySessionID: call.CapabilitySessionID, TargetDeviceID: call.TargetDeviceID,
		FencingToken: call.FencingToken, Envelope: []byte("{}"),
	}).Error; err != nil {
		t.Fatal(err)
	}
	contents, err := protojson.Marshal(&model.ToolResultContents{Items: []*model.ToolResultContent{{
		Content: &model.ToolResultContent_Resource{Resource: &model.ToolResultResource{
			ArtifactId: artifact.ArtifactId, Name: artifact.Name, MimeType: artifact.MimeType,
			Size: artifact.Size, Sha256: artifact.Sha256,
		}},
	}}})
	if err != nil {
		t.Fatal(err)
	}
	bounded, err := json.Marshal(map[string]any{
		"toolName": call.ToolName, "callId": call.ToolCallID,
		"output": map[string]any{"contents": json.RawMessage(contents)},
	})
	if err != nil {
		t.Fatal(err)
	}
	result := &persistence.ToolResult{
		ID: call.ResultID, ToolCallID: call.ToolCallID, ToolBatchID: call.ToolBatchID,
		TurnID: call.TurnID, AttemptID: call.AttemptID, MessageID: "generic-message",
		Status: persistence.ToolReceiptStatusApplied, BoundedResult: bounded,
	}
	if err := db.Create(result).Error; err != nil {
		t.Fatal(err)
	}
	metadata, _ := json.Marshal(map[string]string{"tool_call_id": call.ToolCallID})
	messages := []domain.Message{{
		MessageID: result.MessageID, ConversationID: call.ConversationID, TurnID: call.TurnID,
		Role: domain.MessageRoleTool, MetadataJSON: metadata,
		Content: fmt.Sprintf("[%s] %s", call.ToolName, bounded),
	}}
	reader := &attachmentMetadataReaderStub{body: body, meta: &ossmodel.FileMeta{
		OwnerPTID: call.ActorID, Visibility: ossmodel.VisibilityPrivate,
		Size: int64(len(body)), Mime: artifact.MimeType, Sha256: artifact.Sha256,
	}}
	capabilities := attachmentCapabilities(true, true, 4, 1024)
	capabilities.Resolution = []*model.RuntimeCapability{{CapabilityId: "protocol", ReasonCode: "openai-compatible"}}
	config := &TurnConfig{
		ActorID: call.ActorID, ConversationID: call.ConversationID, TurnID: call.TurnID,
		RuntimeCapabilities: capabilities, RuntimeBudget: &model.RuntimeBudget{MaxAttachmentBytes: 1024},
	}
	var batch persistence.ToolBatch
	if err := db.First(&batch, "id = ?", call.ToolBatchID).Error; err != nil {
		t.Fatal(err)
	}
	return db, &TurnService{attachmentAdmission: NewAttachmentAdmissionService(reader)}, config, &batch, messages, reader
}

func TestGenericToolMediaAdmissionPreservesOriginalOnTextOnlyModel(t *testing.T) {
	for _, imageInput := range []bool{true, false} {
		t.Run(fmt.Sprint(imageInput), func(t *testing.T) {
			db, service, config, batch, messages, reader := genericToolMediaFixture(t)
			config.RuntimeCapabilities.Input.Image = imageInput
			var before persistence.TurnArtifact
			if err := db.First(&before, "id = ?", "artifact-log").Error; err != nil {
				t.Fatal(err)
			}
			observations, err := service.admitToolMediaObservations(context.Background(), config, batch, messages)
			if imageInput {
				if err != nil || len(observations) != 1 ||
					observations[0].Source != nil || observations[0].ToolSource == nil ||
					!bytes.Equal(observations[0].Media.Body, reader.body) || reader.calls != 1 {
					t.Fatalf("generic original did not reach the media owner: count=%d err=%v", len(observations), err)
				}
			} else if err == nil || !strings.Contains(err.Error(), "select an image-capable model") ||
				len(observations) != 0 || reader.calls != 0 {
				t.Fatalf("text-only model accepted media or lost recovery guidance: count=%d err=%v", len(observations), err)
			}
			var after persistence.TurnArtifact
			if err := db.First(&after, "id = ?", before.ID).Error; err != nil ||
				!proto.Equal(turnArtifactToProto(&before), turnArtifactToProto(&after)) ||
				before.StationObjectRef != after.StationObjectRef {
				t.Fatalf("model qualification changed the original: %v", err)
			}
			if _, _, err := resolveToolArtifactReceipt(db, config.ActorID, config.ConversationID, turnArtifactToProto(&after)); err != nil {
				t.Fatalf("model qualification destroyed the original read identity: %v", err)
			}
		})
	}
}
