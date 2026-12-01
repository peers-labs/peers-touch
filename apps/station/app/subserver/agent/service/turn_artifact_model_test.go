package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	ossservice "github.com/peers-labs/peers-touch/station/app/subserver/oss/service"
	"google.golang.org/protobuf/encoding/protojson"
	"gorm.io/gorm"
)

func toolModelFixture(t *testing.T, mime string, body []byte) (*gorm.DB, *TurnService, *TurnConfig, *persistence.ToolBatch, []domain.Message, *attachmentMetadataReaderStub) {
	t.Helper()
	db, _, _ := browserScreenshotReceiptFixture(t)
	if err := db.AutoMigrate(&persistence.ToolCall{}, &persistence.ToolResult{}, &persistence.ToolDispatchOutbox{}); err != nil {
		t.Fatal(err)
	}
	call, receipt := toolArtifactReceiptFixture(t)
	call.ID, call.Status, call.ResultID, call.ResultPersisted = "model-call-row", persistence.ToolCallStatusSucceeded, "model-receipt", true
	call.BoundedArguments, call.ResourceRefs = []byte("{}"), []byte("[]")
	call.ToolName, call.CapabilityID = "mcp_fixture_read", "mcp.tool.fixture"
	artifact := receipt.Artifacts[0]
	if isToolImageMIME(mime) {
		artifact.Kind = model.TurnArtifactKind_TURN_ARTIFACT_KIND_IMAGE
	}
	artifact.ToolSource.Role = model.ToolArtifactRole_TOOL_ARTIFACT_ROLE_MCP_RESOURCE
	artifact.MimeType, artifact.Size, artifact.Sha256 = mime, uint64(len(body)), fmt.Sprintf("%x", sha256.Sum256(body))
	if err := persistTurnArtifactsTx(db, call, receipt, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&persistence.TurnArtifact{}).Where("id = ?", artifact.ArtifactId).Update("station_object_ref", "cas/model-original").Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(call).Error; err != nil {
		t.Fatal(err)
	}
	contents, err := protojson.Marshal(&model.ToolResultContents{Items: []*model.ToolResultContent{{Content: &model.ToolResultContent_Resource{
		Resource: &model.ToolResultResource{ArtifactId: artifact.ArtifactId, Name: artifact.Name, MimeType: mime, Size: artifact.Size, Sha256: artifact.Sha256},
	}}}})
	if err != nil {
		t.Fatal(err)
	}
	output, _ := json.Marshal(map[string]any{"toolName": call.ToolName, "callId": call.ToolCallID,
		"output": map[string]any{"contents": json.RawMessage(contents)}})
	result := persistence.ToolResult{ID: call.ResultID, ToolCallID: call.ToolCallID, ToolBatchID: call.ToolBatchID,
		TurnID: call.TurnID, AttemptID: call.AttemptID, MessageID: "tool-model-message", Status: persistence.ToolReceiptStatusApplied, BoundedResult: output}
	if err := db.Create(&result).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.ToolDispatchOutbox{RequestID: artifact.ToolSource.RequestId,
		ActorID: call.ActorID, ToolCallID: call.ToolCallID, TargetDeviceID: call.TargetDeviceID,
		CapabilitySessionID: call.CapabilitySessionID, FencingToken: call.FencingToken, DispatchSequence: 1, Envelope: []byte("{}")}).Error; err != nil {
		t.Fatal(err)
	}
	metadata, _ := json.Marshal(map[string]string{"tool_call_id": call.ToolCallID})
	toolCalls, _ := json.Marshal([]openAIToolCall{{ID: call.ToolCallID, Type: "function",
		Function: openAIFunctionCall{Name: call.ToolName, Arguments: "{}"}}})
	messages := []domain.Message{
		{MessageID: "user-model-message", Role: domain.MessageRoleUser, Content: "Read the original"},
		{MessageID: "assistant-model-message", Role: domain.MessageRoleAssistant, ToolCallsJSON: toolCalls},
		{MessageID: result.MessageID, ConversationID: call.ConversationID, TurnID: call.TurnID,
			Role: domain.MessageRoleTool, MetadataJSON: metadata, Content: fmt.Sprintf("[%s] %s", call.ToolName, output)},
	}
	reader := &attachmentMetadataReaderStub{body: body, meta: &ossmodel.FileMeta{
		Key: "cas/model-original", OwnerPTID: call.ActorID, Visibility: ossmodel.VisibilityPrivate, Size: int64(len(body)), Mime: mime, Sha256: artifact.Sha256,
	}}
	caps := attachmentCapabilities(true, true, 8, 32<<20)
	caps.Input.Audio = true
	caps.Resolution = []*model.RuntimeCapability{{CapabilityId: "protocol", ReasonCode: "openai-compatible"}}
	config := &TurnConfig{ActorID: call.ActorID, ConversationID: call.ConversationID, TurnID: call.TurnID,
		RuntimeCapabilities: caps, RuntimeBudget: &model.RuntimeBudget{MaxAttachmentBytes: 32 << 20, MaxInputTokens: 4096}}
	var batch persistence.ToolBatch
	if err := db.First(&batch, "id = ?", call.ToolBatchID).Error; err != nil {
		t.Fatal(err)
	}
	return db, &TurnService{attachmentAdmission: NewAttachmentAdmissionService(reader)}, config, &batch, messages, reader
}

func toolModelMediaBody(t *testing.T, mime string) []byte {
	t.Helper()
	var out bytes.Buffer
	switch mime {
	case "image/png":
		if err := png.Encode(&out, image.NewRGBA(image.Rect(0, 0, 3, 2))); err != nil {
			t.Fatal(err)
		}
	case "image/jpeg":
		if err := jpeg.Encode(&out, image.NewRGBA(image.Rect(0, 0, 3, 2)), nil); err != nil {
			t.Fatal(err)
		}
	case "audio/wav":
		body := make([]byte, 48)
		copy(body, "RIFF")
		copy(body[8:], "WAVEfmt ")
		copy(body[36:], "data")
		binary.LittleEndian.PutUint32(body[4:], 40)
		binary.LittleEndian.PutUint32(body[16:], 16)
		binary.LittleEndian.PutUint16(body[20:], 1)
		binary.LittleEndian.PutUint16(body[22:], 1)
		binary.LittleEndian.PutUint32(body[24:], 8000)
		binary.LittleEndian.PutUint32(body[28:], 16000)
		binary.LittleEndian.PutUint16(body[32:], 2)
		binary.LittleEndian.PutUint16(body[34:], 16)
		binary.LittleEndian.PutUint32(body[40:], 4)
		return body
	}
	return out.Bytes()
}

func TestToolMediaActualProviderBytesAndReceiptOrder(t *testing.T) {
	for _, mime := range []string{"image/png", "image/jpeg", "audio/wav"} {
		t.Run(mime, func(t *testing.T) {
			body := toolModelMediaBody(t, mime)
			db, service, config, batch, messages, _ := toolModelFixture(t, mime, body)
			observations, err := service.admitToolMediaObservations(context.Background(), config, batch, messages)
			if err != nil || len(observations) != 1 {
				t.Fatalf("admit media: %v, %d", err, len(observations))
			}
			config.toolContinuation = &persistence.ToolContinuation{ToolBatchID: batch.ID, AttemptID: batch.AttemptID}
			if err := validateToolObservationSourceTx(db, config, observations[0]); err != nil {
				t.Fatal(err)
			}
			var wire struct {
				Messages []struct {
					Role       string          `json:"role"`
					Content    json.RawMessage `json:"content"`
					ToolCallID string          `json:"tool_call_id"`
				} `json:"messages"`
			}
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
				if err := json.NewDecoder(req.Body).Decode(&wire); err != nil {
					t.Error(err)
				}
				w.Header().Set("Content-Type", "application/json")
				w.Write([]byte(`{"choices":[{"message":{"content":"read"},"finish_reason":"stop"}]}`))
			}))
			defer server.Close()
			_, err = NewProviderService(nil).callOpenAI(context.Background(), server.URL, "", "model", "", messages, nil,
				"", domain.ThinkingModeAuto, 64, nil, nil, observations)
			if err != nil {
				t.Fatal(err)
			}
			if len(wire.Messages) != 4 || wire.Messages[1].Role != "assistant" ||
				wire.Messages[2].ToolCallID != "call-log" || wire.Messages[3].Role != "user" {
				t.Fatalf("lost tool pair: %+v", wire)
			}
			var blocks []struct {
				Type     string `json:"type"`
				ImageURL struct {
					URL string `json:"url"`
				} `json:"image_url"`
				Audio struct {
					Data   string `json:"data"`
					Format string `json:"format"`
				} `json:"input_audio"`
			}
			if err := json.Unmarshal(wire.Messages[3].Content, &blocks); err != nil || len(blocks) != 2 {
				t.Fatalf("media blocks: %v", err)
			}
			data := strings.TrimPrefix(blocks[1].ImageURL.URL, "data:"+mime+";base64,")
			if mime == "audio/wav" {
				if blocks[1].Type != "input_audio" || blocks[1].Audio.Format != "wav" {
					t.Fatal("wrong audio input")
				}
				data = blocks[1].Audio.Data
			}
			decoded, err := base64.StdEncoding.DecodeString(data)
			if err != nil || !bytes.Equal(decoded, body) {
				t.Fatal("Provider received different original bytes")
			}
			persisted, _ := json.Marshal(config)
			if bytes.Contains(persisted, []byte(data)) {
				t.Fatal("media bytes leaked into durable Turn config")
			}
		})
	}
}

func TestToolMediaRejectsUnboundAndChangedOriginal(t *testing.T) {
	for _, test := range []string{"foreign_actor", "foreign_request", "wrong_message", "wrong_typed_resource", "public", "digest", "format", "audio_capability", "count", "budget", "pending", "failed", "old_batch"} {
		t.Run(test, func(t *testing.T) {
			body := toolModelMediaBody(t, "audio/wav")
			if test == "format" {
				body = []byte("not wav")
			}
			db, service, config, batch, messages, reader := toolModelFixture(t, "audio/wav", body)
			switch test {
			case "foreign_actor":
				config.ActorID = "other"
			case "foreign_request":
				db.Model(&persistence.ToolDispatchOutbox{}).Where("request_id = ?", "request-log").Update("request_id", "other")
			case "wrong_message":
				messages[2].Content = "other"
			case "wrong_typed_resource":
				db.Model(&persistence.ToolResult{}).Where("id = ?", "model-receipt").Update("bounded_result", []byte(`{"toolName":"other"}`))
			case "public":
				reader.meta.Visibility = ossmodel.VisibilityPublic
			case "digest":
				reader.body[44] = 9
			case "audio_capability":
				config.RuntimeCapabilities.Input.Audio = false
			case "count":
				config.RuntimeCapabilities.Limits.AttachmentCount = 0
			case "budget":
				config.RuntimeBudget.MaxAttachmentBytes = 1
			case "pending":
				db.Model(&persistence.TurnArtifact{}).Where("id = ?", "artifact-log").Update("station_object_ref", "")
			case "failed":
				db.Model(&persistence.ToolCall{}).Where("id = ?", "model-call-row").Update("status", persistence.ToolCallStatusFailed)
			case "old_batch":
				batch.ID = "later"
			}
			observations, err := service.admitToolMediaObservations(context.Background(), config, batch, messages)
			if test == "foreign_actor" || test == "failed" || test == "old_batch" {
				if err != nil || len(observations) != 0 || reader.calls != 0 {
					t.Fatalf("historical or foreign media reused: %v", err)
				}
			} else if err == nil || len(observations) != 0 {
				t.Fatal("invalid media reached model input")
			}
			var count int64
			db.Model(&persistence.TurnArtifact{}).Count(&count)
			if count != 1 {
				t.Fatal("rejection discarded the original")
			}
		})
	}
}

func TestToolArtifactModelReadRetainsLateLogBytesAndUTF8Cursor(t *testing.T) {
	body := []byte(strings.Repeat("a", 65535) + "界\r\n" + strings.Repeat("tail\n", 20000))
	db, service, config, _, _, reader := toolModelFixture(t, "text/plain", body)
	db.Model(&persistence.ToolCall{}).Where("id = ?", "model-call-row").Update("status", persistence.ToolCallStatusFailed)
	db.Model(&persistence.ToolResult{}).Where("id = ?", "model-receipt").Update("status", persistence.ToolReceiptStatusFailed)
	registry := NewToolRegistryService(nil, nil)
	RegisterTurnArtifactReadTool(registry, service, func() ossservice.AttachmentReader { return reader })
	meta := &domain.ToolCallMeta{ActorID: config.ActorID, ConversationID: config.ConversationID}
	for _, offset := range []int{0, 65532, len(body) - 20} {
		result := registry.Dispatch(context.Background(), meta, "tool_artifact_read", fmt.Sprintf(`{"artifact_id":"artifact-log","offset":%d,"max_bytes":4}`, offset))
		if result.IsError {
			t.Fatal(result.Content)
		}
		var page struct {
			Content string `json:"content"`
			Next    string `json:"next_offset"`
			Offset  string `json:"offset"`
		}
		if err := json.Unmarshal([]byte(result.Content), &page); err != nil {
			t.Fatal(err)
		}
		if page.Offset != fmt.Sprint(offset) || page.Content != string(body[offset:offset+len([]byte(page.Content))]) || page.Next != fmt.Sprint(offset+len([]byte(page.Content))) {
			t.Fatalf("wrong original page: %s", result.Content)
		}
	}
	before := reader.calls
	meta.ConversationID = "other"
	result := registry.Dispatch(context.Background(), meta, "tool_artifact_read", `{"artifact_id":"artifact-log"}`)
	if !result.IsError || reader.calls != before {
		t.Fatal("foreign task read opened original bytes")
	}
	meta.ConversationID = config.ConversationID
	db.Model(&persistence.ToolCall{}).Where("id = ?", "model-call-row").Update("status", persistence.ToolCallStatusUnknownSideEffect)
	result = registry.Dispatch(context.Background(), meta, "tool_artifact_read", `{"artifact_id":"artifact-log"}`)
	if !result.IsError || reader.calls != before {
		t.Fatal("unknown receipt became model input")
	}
}

func TestToolMediaCodecRejectsDeclaredTypeAndInvalidWAV(t *testing.T) {
	if err := validateToolMediaBytes("image/jpeg", toolModelMediaBody(t, "image/png")); err == nil {
		t.Fatal("declared JPEG accepted PNG bytes")
	}
	body := toolModelMediaBody(t, "audio/wav")
	for _, offset := range []int{4, 20, 28, 32, 40} {
		mutated := append([]byte(nil), body...)
		mutated[offset]++
		if err := validateToolMediaBytes("audio/wav", mutated); err == nil {
			t.Fatalf("invalid WAV field %d accepted", offset)
		}
	}
}
