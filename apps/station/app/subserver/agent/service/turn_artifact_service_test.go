package service

import (
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/gorm"
)

func browserScreenshotReceiptFixture(t *testing.T) (*gorm.DB, *persistence.ToolCall, *model.ClientCapabilityReceipt) {
	t.Helper()
	db := openConversationAuthorityDB(t, "browser_artifact_"+t.Name())
	if err := db.AutoMigrate(&persistence.ToolBatch{}, &persistence.TurnArtifact{}, &persistence.BrowserSession{}); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	batch := &persistence.ToolBatch{
		ID: "batch-image", ActorID: "ptid:person:artifact", ConversationID: "topic-image",
		TurnID: "turn-image", AttemptID: "attempt-image", AgentID: "agent-image",
		Provider: "provider", Model: "model", Status: persistence.ToolBatchStatusOpen,
		CapabilitySessionID: "cap-session", CreatedAt: now, UpdatedAt: now,
	}
	if err := db.Create(batch).Error; err != nil {
		t.Fatal(err)
	}
	call := &persistence.ToolCall{
		ActorID: batch.ActorID, ConversationID: batch.ConversationID, TurnID: batch.TurnID,
		AttemptID: batch.AttemptID, ToolBatchID: batch.ID, ToolCallID: "call-image",
		ToolName: "browser_screenshot", CapabilityID: "browser.observe",
		TargetDeviceID: "device-image", CapabilitySessionID: batch.CapabilitySessionID,
	}
	session := &persistence.BrowserSession{
		ID: "brows-01J00000000000000000000000", ActorPTID: call.ActorID,
		ConversationID: call.ConversationID, TurnID: "earlier-turn-in-the-same-topic",
		DeviceID: call.TargetDeviceID, Engine: "chrome/test", Status: "active", Lease: "agent",
		TabsJSON:  `[{"tabId":"tab-image","generation":7,"url":"https://fixture.invalid/","title":"Fixture"}]`,
		CreatedAt: now,
	}
	if err := db.Create(session).Error; err != nil {
		t.Fatal(err)
	}
	artifact := &model.TurnArtifact{
		ArtifactId: "artifact-image", ConversationId: call.ConversationID, TurnId: call.TurnID,
		ToolCallId: call.ToolCallID, Kind: model.TurnArtifactKind_TURN_ARTIFACT_KIND_IMAGE,
		Name: "screenshot.png", Size: 1024, Sha256: strings.Repeat("a", 64), MimeType: "image/png",
		Locator: &model.TurnArtifactLocator{ClientLocalRef: "artifact-image", ClientDeviceId: call.TargetDeviceID},
		BrowserSource: &model.BrowserArtifactSource{
			ConversationId: call.ConversationID, TurnId: call.TurnID, AttemptId: call.AttemptID,
			ToolCallId: call.ToolCallID, DeviceId: call.TargetDeviceID,
			CapabilitySessionId: call.CapabilitySessionID, BrowserSessionId: session.ID,
			TabId: "tab-image", Generation: 7,
		},
	}
	return db, call, &model.ClientCapabilityReceipt{
		Status:              model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_APPLIED,
		CapabilitySessionId: call.CapabilitySessionID, TargetDeviceId: call.TargetDeviceID,
		Artifacts: []*model.TurnArtifact{artifact},
	}
}

func TestPersistBrowserScreenshotRetainsOriginalSource(t *testing.T) {
	db, call, receipt := browserScreenshotReceiptFixture(t)
	if err := persistTurnArtifactsTx(db, call, receipt, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	var row persistence.TurnArtifact
	if err := db.First(&row, "id = ?", "artifact-image").Error; err != nil {
		t.Fatal(err)
	}
	actual := turnArtifactToProto(&row)
	if actual.GetKind() != model.TurnArtifactKind_TURN_ARTIFACT_KIND_IMAGE ||
		actual.GetMimeType() != "image/png" || actual.GetConversationId() != call.ConversationID ||
		!proto.Equal(actual.GetBrowserSource(), receipt.Artifacts[0].BrowserSource) ||
		actual.GetChangeType() != "" || actual.GetBeforeSha256() != "" {
		t.Fatalf("browser screenshot lost original source: %+v", actual)
	}
}

func TestPersistBrowserScreenshotRejectsForeignOrStaleSource(t *testing.T) {
	cases := []struct {
		name   string
		mutate func(*gorm.DB, *persistence.ToolCall, *model.ClientCapabilityReceipt)
	}{
		{"foreign_topic", func(_ *gorm.DB, _ *persistence.ToolCall, r *model.ClientCapabilityReceipt) {
			r.Artifacts[0].BrowserSource.ConversationId = "other"
		}},
		{"foreign_turn", func(_ *gorm.DB, _ *persistence.ToolCall, r *model.ClientCapabilityReceipt) {
			r.Artifacts[0].BrowserSource.TurnId = "other"
		}},
		{"old_attempt", func(_ *gorm.DB, _ *persistence.ToolCall, r *model.ClientCapabilityReceipt) {
			r.Artifacts[0].BrowserSource.AttemptId = "old"
		}},
		{"foreign_call", func(_ *gorm.DB, _ *persistence.ToolCall, r *model.ClientCapabilityReceipt) {
			r.Artifacts[0].BrowserSource.ToolCallId = "other"
		}},
		{"foreign_device", func(_ *gorm.DB, _ *persistence.ToolCall, r *model.ClientCapabilityReceipt) {
			r.Artifacts[0].BrowserSource.DeviceId = "other"
		}},
		{"old_capability_session", func(_ *gorm.DB, _ *persistence.ToolCall, r *model.ClientCapabilityReceipt) {
			r.Artifacts[0].BrowserSource.CapabilitySessionId = "old"
		}},
		{"foreign_browser_session", func(_ *gorm.DB, _ *persistence.ToolCall, r *model.ClientCapabilityReceipt) {
			r.Artifacts[0].BrowserSource.BrowserSessionId = "other"
		}},
		{"foreign_tab", func(_ *gorm.DB, _ *persistence.ToolCall, r *model.ClientCapabilityReceipt) {
			r.Artifacts[0].BrowserSource.TabId = "other"
		}},
		{"stale_generation", func(_ *gorm.DB, _ *persistence.ToolCall, r *model.ClientCapabilityReceipt) {
			r.Artifacts[0].BrowserSource.Generation--
		}},
		{"svg", func(_ *gorm.DB, _ *persistence.ToolCall, r *model.ClientCapabilityReceipt) {
			r.Artifacts[0].MimeType = "image/svg+xml"
		}},
		{"workspace_change", func(_ *gorm.DB, _ *persistence.ToolCall, r *model.ClientCapabilityReceipt) {
			r.Artifacts[0].ChangeType = "created"
		}},
		{"local_path", func(_ *gorm.DB, _ *persistence.ToolCall, r *model.ClientCapabilityReceipt) {
			r.Artifacts[0].Locator.ClientLocalRef = "/tmp/claimed.png"
		}},
		{"oversized", func(_ *gorm.DB, _ *persistence.ToolCall, r *model.ClientCapabilityReceipt) {
			r.Artifacts[0].Size = 20*1024*1024 + 1
		}},
		{"wrong_tool", func(_ *gorm.DB, c *persistence.ToolCall, _ *model.ClientCapabilityReceipt) {
			c.ToolName = "browser_snapshot"
		}},
		{"foreign_actor", func(db *gorm.DB, _ *persistence.ToolCall, _ *model.ClientCapabilityReceipt) {
			db.Model(&persistence.BrowserSession{}).Where("id = ?", "brows-01J00000000000000000000000").Update("actor_ptid", "ptid:person:other")
		}},
		{"human_control", func(db *gorm.DB, _ *persistence.ToolCall, _ *model.ClientCapabilityReceipt) {
			db.Model(&persistence.BrowserSession{}).Where("id = ?", "brows-01J00000000000000000000000").Update("lease", "human")
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			db, call, receipt := browserScreenshotReceiptFixture(t)
			tc.mutate(db, call, receipt)
			if err := persistTurnArtifactsTx(db, call, receipt, time.Now().UTC()); err == nil {
				t.Fatal("invalid screenshot accepted")
			}
			var count int64
			db.Model(&persistence.TurnArtifact{}).Count(&count)
			if count != 0 {
				t.Fatal("rejected screenshot left an artifact row")
			}
		})
	}
}

func TestPersistTurnArtifactsFromAppliedWriteReceipt(t *testing.T) {
	db := openConversationAuthorityDB(t, "turn_artifact_receipt")
	if err := db.AutoMigrate(&persistence.ToolBatch{}, &persistence.TurnArtifact{}); err != nil {
		t.Fatalf("migrate turn artifact models: %v", err)
	}
	now := time.Now().UTC()
	batch := &persistence.ToolBatch{
		ID:             "batch-artifact",
		ActorID:        "ptid:person:artifact",
		TurnID:         "turn-artifact",
		AttemptID:      "attempt-artifact",
		ConversationID: "conversation-artifact",
		AgentID:        "agent-artifact",
		Provider:       "provider",
		Model:          "model",
		Status:         persistence.ToolBatchStatusOpen,
		CreatedAt:      now,
		UpdatedAt:      now,
	}
	if err := db.Create(batch).Error; err != nil {
		t.Fatalf("seed tool batch: %v", err)
	}
	call := &persistence.ToolCall{
		ActorID:        batch.ActorID,
		TurnID:         batch.TurnID,
		ToolBatchID:    batch.ID,
		ToolCallID:     "tool-artifact",
		ToolName:       "local_file_write",
		TargetDeviceID: "device-artifact",
	}
	receipt := &model.ClientCapabilityReceipt{
		Artifacts: []*model.TurnArtifact{{
			ArtifactId: "artifact-1",
			TurnId:     call.TurnID,
			ToolCallId: call.ToolCallID,
			Kind:       model.TurnArtifactKind_TURN_ARTIFACT_KIND_FILE,
			Name:       "report.md",
			Size:       42,
			Sha256:     strings.Repeat("a", 64),
			Locator: &model.TurnArtifactLocator{
				ClientLocalRef: "artifact-local-1",
				ClientDeviceId: call.TargetDeviceID,
			},
			CreatedAt: timestamppb.New(now),
		}},
	}

	if err := persistTurnArtifactsTx(db, call, receipt, now); err != nil {
		t.Fatalf("persist turn artifact: %v", err)
	}
	var row persistence.TurnArtifact
	if err := db.First(&row, "id = ?", "artifact-1").Error; err != nil {
		t.Fatalf("load turn artifact: %v", err)
	}
	if row.ActorPTID != batch.ActorID ||
		row.ConversationID != batch.ConversationID ||
		row.ClientLocalRef != "artifact-local-1" ||
		row.StationObjectRef != "" {
		t.Fatalf("unexpected persisted artifact: %+v", row)
	}
}

func TestPersistTurnArtifactsRejectsNonWriteReceipts(t *testing.T) {
	db := openConversationAuthorityDB(t, "turn_artifact_non_write")
	call := &persistence.ToolCall{ToolName: "local_file_read"}
	receipt := &model.ClientCapabilityReceipt{Artifacts: []*model.TurnArtifact{{ArtifactId: "artifact-1"}}}
	if err := persistTurnArtifactsTx(db, call, receipt, time.Now().UTC()); err == nil {
		t.Fatal("non-write receipt must not persist artifacts")
	}
}
