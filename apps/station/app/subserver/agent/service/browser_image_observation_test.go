package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	"gorm.io/gorm"
)

func browserObservationFixture(t *testing.T) (*gorm.DB, *TurnService, *TurnConfig, *persistence.ToolBatch, []domain.Message, *attachmentMetadataReaderStub) {
	t.Helper()
	db, call, receipt := browserScreenshotReceiptFixture(t)
	if err := db.AutoMigrate(&persistence.ToolCall{}, &persistence.ToolResult{}); err != nil {
		t.Fatal(err)
	}
	pixels := image.NewRGBA(image.Rect(0, 0, 3, 2))
	pixels.Set(1, 1, color.RGBA{R: 130, G: 35, B: 69, A: 255})
	var encoded bytes.Buffer
	if err := png.Encode(&encoded, pixels); err != nil {
		t.Fatal(err)
	}
	body := encoded.Bytes()
	receipt.Artifacts[0].Size = uint64(len(body))
	receipt.Artifacts[0].Sha256 = fmt.Sprintf("%x", sha256.Sum256(body))
	if err := persistTurnArtifactsTx(db, call, receipt, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&persistence.TurnArtifact{}).Where("id = ?", "artifact-image").Update("station_object_ref", "cas/image").Error; err != nil {
		t.Fatal(err)
	}
	call.ID, call.Status, call.ResultID, call.ResultPersisted = "owned-call", persistence.ToolCallStatusSucceeded, "owned-receipt", true
	call.BoundedArguments, call.ResourceRefs = []byte("{}"), []byte("[]")
	if err := db.Create(call).Error; err != nil {
		t.Fatal(err)
	}
	result := persistence.ToolResult{ID: call.ResultID, ToolCallID: call.ToolCallID, MessageID: "receipt-message",
		ToolBatchID: call.ToolBatchID, TurnID: call.TurnID, AttemptID: call.AttemptID,
		Status: persistence.ToolReceiptStatusApplied, BoundedResult: []byte(`{"success":true}`)}
	if err := db.Create(&result).Error; err != nil {
		t.Fatal(err)
	}
	metadata, _ := json.Marshal(map[string]string{"tool_call_id": call.ToolCallID})
	toolCalls, _ := json.Marshal([]openAIToolCall{{ID: call.ToolCallID, Type: "function",
		Function: openAIFunctionCall{Name: call.ToolName, Arguments: "{}"}}})
	messages := []domain.Message{
		{MessageID: "original-user", ConversationID: call.ConversationID, TurnID: call.TurnID,
			Role: domain.MessageRoleUser, Content: "Inspect the page"},
		{MessageID: "original-assistant", ConversationID: call.ConversationID, TurnID: call.TurnID,
			Role: domain.MessageRoleAssistant, ToolCallsJSON: toolCalls},
		{MessageID: result.MessageID, ConversationID: call.ConversationID, TurnID: call.TurnID,
			Role: domain.MessageRoleTool, MetadataJSON: metadata, Content: "[browser_screenshot] " + string(result.BoundedResult)},
	}
	reader := &attachmentMetadataReaderStub{body: body, meta: &ossmodel.FileMeta{
		OwnerPTID: call.ActorID, Visibility: ossmodel.VisibilityPrivate, Name: "screenshot.png",
		Size: int64(len(body)), Mime: "image/png", Sha256: receipt.Artifacts[0].Sha256,
	}}
	service := &TurnService{attachmentAdmission: NewAttachmentAdmissionService(reader)}
	caps := attachmentCapabilities(true, true, 4, 1024)
	caps.Resolution = []*model.RuntimeCapability{{CapabilityId: "protocol", ReasonCode: "openai-compatible"}}
	config := &TurnConfig{ActorID: call.ActorID, ConversationID: call.ConversationID, TurnID: call.TurnID,
		RuntimeCapabilities: caps, RuntimeBudget: &model.RuntimeBudget{MaxAttachmentBytes: 1024, MaxInputTokens: 4096}}
	var batch persistence.ToolBatch
	if err := db.First(&batch, "id = ?", call.ToolBatchID).Error; err != nil {
		t.Fatal(err)
	}
	return db, service, config, &batch, messages, reader
}

func TestBrowserImageObservationAdmissionAndActualWireOrder(t *testing.T) {
	_, service, config, batch, messages, reader := browserObservationFixture(t)
	observations, err := service.admitBrowserImageObservations(context.Background(), config, batch, messages)
	if err != nil || len(observations) != 1 {
		t.Fatalf("admit: %v; count=%d", err, len(observations))
	}
	var wire struct {
		Messages []struct {
			Role       string           `json:"role"`
			Content    json.RawMessage  `json:"content"`
			ToolCallID string           `json:"tool_call_id"`
			ToolCalls  []openAIToolCall `json:"tool_calls"`
		} `json:"messages"`
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if err := json.NewDecoder(req.Body).Decode(&wire); err != nil {
			t.Error(err)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"transport only"},"finish_reason":"stop"}]}`))
	}))
	defer server.Close()
	_, err = NewProviderService(nil).callOpenAI(context.Background(), server.URL, "", "test-model", "", messages,
		nil, "", domain.ThinkingModeAuto, 64, nil, nil, observations)
	if err != nil {
		t.Fatal(err)
	}
	if len(wire.Messages) != 4 || wire.Messages[0].Role != "user" ||
		string(wire.Messages[0].Content) != `"Inspect the page"` ||
		len(wire.Messages[1].ToolCalls) != 1 || wire.Messages[1].ToolCalls[0].ID != "call-image" ||
		wire.Messages[2].Role != "tool" || wire.Messages[2].ToolCallID != "call-image" ||
		wire.Messages[3].Role != "user" {
		t.Fatalf("lost ordered call/receipt/observation: %+v", wire)
	}
	var blocks []struct {
		Type     string `json:"type"`
		ImageURL struct {
			URL string `json:"url"`
		} `json:"image_url"`
	}
	if err := json.Unmarshal(wire.Messages[3].Content, &blocks); err != nil || len(blocks) != 2 {
		t.Fatalf("image blocks: %v %s", err, wire.Messages[3].Content)
	}
	decoded, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(blocks[1].ImageURL.URL, "data:image/png;base64,"))
	if err != nil || !bytes.Equal(decoded, reader.body) {
		t.Fatal("wire image is not the exact private PNG")
	}
	persisted, _ := json.Marshal(config)
	if bytes.Contains(persisted, []byte(base64.StdEncoding.EncodeToString(reader.body))) {
		t.Fatal("image bytes leaked into durable config")
	}
}

func TestBrowserImageObservationRejectsBeforeDispatch(t *testing.T) {
	cases := []struct {
		name   string
		mutate func(*gorm.DB, *TurnConfig, []domain.Message, *attachmentMetadataReaderStub)
	}{
		{"unsupported_model", func(_ *gorm.DB, c *TurnConfig, _ []domain.Message, _ *attachmentMetadataReaderStub) {
			c.RuntimeCapabilities.Input.Image = false
		}},
		{"unsupported_adapter", func(_ *gorm.DB, c *TurnConfig, _ []domain.Message, _ *attachmentMetadataReaderStub) {
			c.RuntimeCapabilities.Resolution[0].ReasonCode = "anthropic"
		}},
		{"old_attempt", func(db *gorm.DB, _ *TurnConfig, _ []domain.Message, _ *attachmentMetadataReaderStub) {
			db.Model(&persistence.ToolCall{}).Where("id = ?", "owned-call").Update("attempt_id", "old")
		}},
		{"foreign_actor", func(_ *gorm.DB, c *TurnConfig, _ []domain.Message, _ *attachmentMetadataReaderStub) {
			c.ActorID = "ptid:person:other"
		}},
		{"foreign_session", func(db *gorm.DB, _ *TurnConfig, _ []domain.Message, _ *attachmentMetadataReaderStub) {
			db.Model(&persistence.BrowserSession{}).Where("id = ?", "brows-01J00000000000000000000000").Update("actor_ptid", "other")
		}},
		{"stale_generation", func(db *gorm.DB, _ *TurnConfig, _ []domain.Message, _ *attachmentMetadataReaderStub) {
			db.Model(&persistence.BrowserSession{}).Where("id = ?", "brows-01J00000000000000000000000").Update("tabs_json", `[{"tabId":"tab-image","generation":8}]`)
		}},
		{"receipt_mismatch", func(_ *gorm.DB, _ *TurnConfig, m []domain.Message, _ *attachmentMetadataReaderStub) {
			m[2].MetadataJSON = json.RawMessage(`{"tool_call_id":"foreign"}`)
		}},
		{"oversize", func(_ *gorm.DB, c *TurnConfig, _ []domain.Message, _ *attachmentMetadataReaderStub) {
			c.RuntimeBudget.MaxAttachmentBytes = 1
		}},
		{"unavailable", func(_ *gorm.DB, _ *TurnConfig, _ []domain.Message, r *attachmentMetadataReaderStub) {
			r.err = errors.New("missing")
		}},
		{"foreign_object", func(_ *gorm.DB, _ *TurnConfig, _ []domain.Message, r *attachmentMetadataReaderStub) {
			r.meta.OwnerPTID = "other"
		}},
		{"public_object", func(_ *gorm.DB, _ *TurnConfig, _ []domain.Message, r *attachmentMetadataReaderStub) {
			r.meta.Visibility = ossmodel.VisibilityPublic
		}},
		{"tampered_bytes", func(_ *gorm.DB, _ *TurnConfig, _ []domain.Message, r *attachmentMetadataReaderStub) {
			r.body = []byte("tampered")
		}},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			db, service, config, batch, messages, reader := browserObservationFixture(t)
			test.mutate(db, config, messages, reader)
			observations, err := service.admitBrowserImageObservations(context.Background(), config, batch, messages)
			if err == nil || len(observations) != 0 {
				t.Fatal("invalid image reached Provider admission")
			}
			var count int64
			db.Model(&persistence.TurnArtifact{}).Count(&count)
			if count != 1 {
				t.Fatal("rejection discarded the original")
			}
		})
	}
}

func TestBrowserImageObservationUploadPendingAndNoHistoricalReuse(t *testing.T) {
	db, service, config, batch, messages, reader := browserObservationFixture(t)
	db.Model(&persistence.TurnArtifact{}).Where("id = ?", "artifact-image").Update("station_object_ref", "")
	observations, err := service.admitBrowserImageObservations(context.Background(), config, batch, messages)
	if !errors.Is(err, errToolMediaUploadPending) || len(observations) != 0 || reader.calls != 0 {
		t.Fatalf("pending image must defer without reading bytes: %v", err)
	}
	batch.ID = "later-batch"
	observations, err = service.admitBrowserImageObservations(context.Background(), config, batch, messages)
	if err != nil || len(observations) != 0 || reader.calls != 0 {
		t.Fatal("a later batch reused a historical image")
	}
}

func TestBrowserImageObservationBoundsDecodedPixelsAndRetainsOriginal(t *testing.T) {
	for _, test := range []struct {
		name          string
		width, height int
		reject        bool
	}{
		{"pixel-limit", 5000, 4000, false},
		{"above-pixel-limit", 4096, 4883, true},
	} {
		t.Run(test.name, func(t *testing.T) {
			db, service, config, batch, messages, reader := browserObservationFixture(t)
			var encoded bytes.Buffer
			if err := png.Encode(&encoded, image.NewGray(image.Rect(0, 0, test.width, test.height))); err != nil {
				t.Fatal(err)
			}
			reader.body = encoded.Bytes()
			reader.meta.Size = int64(len(reader.body))
			reader.meta.Sha256 = fmt.Sprintf("%x", sha256.Sum256(reader.body))
			config.RuntimeBudget.MaxAttachmentBytes = uint64(len(reader.body))
			config.RuntimeCapabilities.Limits.AttachmentBytes = uint64(len(reader.body))
			if err := db.Model(&persistence.TurnArtifact{}).Where("id = ?", "artifact-image").
				Updates(map[string]interface{}{"size": reader.meta.Size, "sha256": reader.meta.Sha256}).Error; err != nil {
				t.Fatal(err)
			}
			var beforeArtifact persistence.TurnArtifact
			var beforeReceipt persistence.ToolResult
			if err := db.First(&beforeArtifact, "id = ?", "artifact-image").Error; err != nil {
				t.Fatal(err)
			}
			if err := db.First(&beforeReceipt, "id = ?", "owned-receipt").Error; err != nil {
				t.Fatal(err)
			}
			originalMessages := append([]domain.Message(nil), messages...)
			observations, err := service.admitToolMediaObservations(context.Background(), config, batch, messages)
			if test.reject {
				if err == nil || len(observations) != 0 ||
					!strings.Contains(err.Error(), "dimensions") {
					t.Fatalf("oversized decoded PNG reached Provider admission: %+v %v", observations, err)
				}
			} else if err != nil || len(observations) != 1 ||
				!bytes.Equal(observations[0].Media.Body, reader.body) {
				t.Fatalf("pixel-limit PNG lost original authorized bytes: %+v %v", observations, err)
			}
			var afterArtifact persistence.TurnArtifact
			var afterReceipt persistence.ToolResult
			if err := db.First(&afterArtifact, "id = ?", beforeArtifact.ID).Error; err != nil {
				t.Fatal(err)
			}
			if err := db.First(&afterReceipt, "id = ?", beforeReceipt.ID).Error; err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(beforeArtifact, afterArtifact) ||
				!reflect.DeepEqual(beforeReceipt, afterReceipt) || !reflect.DeepEqual(messages, originalMessages) {
				t.Fatal("PNG validation discarded or rewrote original artifact, receipt or context")
			}
		})
	}
}
