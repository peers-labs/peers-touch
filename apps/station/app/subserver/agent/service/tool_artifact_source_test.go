package service

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

func toolArtifactReceiptFixture(t *testing.T) (*persistence.ToolCall, *model.ClientCapabilityReceipt) {
	t.Helper()
	call := &persistence.ToolCall{
		ActorID: "ptid:person:artifact", ConversationID: "topic-image", TurnID: "turn-image",
		AttemptID: "attempt-image", ToolBatchID: "batch-image", ToolCallID: "call-log",
		ToolName: "local_shell_exec", CapabilityID: "shell.allowlist",
		TargetDeviceID: "device-image", CapabilitySessionID: "cap-session", FencingToken: 9,
	}
	receipt := &model.ClientCapabilityReceipt{
		RequestId: "request-log", Status: model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_FAILED,
		Artifacts: []*model.TurnArtifact{{
			ArtifactId: "artifact-log", ConversationId: call.ConversationID, TurnId: call.TurnID,
			ToolCallId: call.ToolCallID, Kind: model.TurnArtifactKind_TURN_ARTIFACT_KIND_FILE,
			Name: "stdout.log", Size: 1400001, Sha256: strings.Repeat("a", 64), MimeType: "text/plain",
			Locator: &model.TurnArtifactLocator{ClientLocalRef: "artifact-log", ClientDeviceId: call.TargetDeviceID},
			ToolSource: &model.ToolArtifactSource{
				ConversationId: call.ConversationID, TurnId: call.TurnID, AttemptId: call.AttemptID,
				ToolCallId: call.ToolCallID, DeviceId: call.TargetDeviceID,
				CapabilitySessionId: call.CapabilitySessionID, RequestId: "request-log", FencingToken: call.FencingToken,
				Role: model.ToolArtifactRole_TOOL_ARTIFACT_ROLE_STDOUT,
			},
		}},
	}
	return call, receipt
}

func TestToolArtifactRetainsFailedOriginalSourceAndRejectsForeignReads(t *testing.T) {
	for _, mutation := range []string{"valid", "topic", "attempt", "device", "request", "fence", "role", "locator"} {
		t.Run(mutation, func(t *testing.T) {
			db, _, _ := browserScreenshotReceiptFixture(t)
			call, receipt := toolArtifactReceiptFixture(t)
			source := receipt.Artifacts[0].ToolSource
			switch mutation {
			case "topic":
				source.ConversationId = "other"
			case "attempt":
				source.AttemptId = "previous"
			case "device":
				source.DeviceId = "other"
			case "request":
				source.RequestId = "other"
			case "fence":
				source.FencingToken--
			case "role":
				source.Role = model.ToolArtifactRole_TOOL_ARTIFACT_ROLE_AFTER
			case "locator":
				receipt.Artifacts[0].Locator.ClientLocalRef = "other"
			}
			err := persistTurnArtifactsTx(db, call, receipt, time.Now().UTC())
			if mutation != "valid" {
				if err == nil {
					t.Fatal("foreign resource source was accepted")
				}
				var count int64
				db.Model(&persistence.TurnArtifact{}).Count(&count)
				if count != 0 {
					t.Fatal("rejected source left persisted metadata")
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			var row persistence.TurnArtifact
			if err := db.First(&row, "id = ?", "artifact-log").Error; err != nil {
				t.Fatal(err)
			}
			actual := turnArtifactToProto(&row)
			if !proto.Equal(actual.GetToolSource(), source) || actual.GetSize() != 1400001 ||
				actual.GetMimeType() != "text/plain" || actual.GetBrowserSource() != nil {
				t.Fatalf("failed original lost source: %+v", actual)
			}
		})
	}
}

func TestUnknownReceiptRetainsOriginalLogsWithoutSuccessOrContinuation(t *testing.T) {
	db, _, _ := browserScreenshotReceiptFixture(t)
	if err := db.AutoMigrate(&persistence.ToolCall{}, &persistence.ToolResult{}, &persistence.ToolContinuation{}); err != nil {
		t.Fatal(err)
	}
	call, receipt := toolArtifactReceiptFixture(t)
	call.ID, call.Status = "call-log-row", persistence.ToolCallStatusPrepared
	call.BoundedArguments, call.ResourceRefs = []byte(`{"command":"fixture"}`), []byte{}
	receipt.Status = model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_RECONCILED_UNKNOWN
	receipt.ErrorCode = "CLIENT_CAPABILITY_SIDE_EFFECT_UNKNOWN"
	if err := db.Create(call).Error; err != nil {
		t.Fatal(err)
	}
	service := &ToolDispatchService{}
	response := &model.SubmitClientCapabilityReceiptResponse{}
	if err := db.WithContext(context.Background()).Transaction(func(tx *gorm.DB) error {
		return service.commitTerminalReceiptTx(tx, call, receipt, time.Now().UTC(), response)
	}); err != nil || !response.GetAccepted() {
		t.Fatalf("unknown receipt: response=%+v err=%v", response, err)
	}
	var stored persistence.ToolCall
	if err := db.First(&stored, "id = ?", call.ID).Error; err != nil {
		t.Fatal(err)
	}
	if stored.Status != persistence.ToolCallStatusUnknownSideEffect || stored.ResultID != "" || stored.ResultPersisted {
		t.Fatalf("logs changed the execution outcome: %+v", stored)
	}
	var artifact persistence.TurnArtifact
	if err := db.First(&artifact, "id = ?", "artifact-log").Error; err != nil {
		t.Fatal(err)
	}
	if !proto.Equal(turnArtifactToProto(&artifact).GetToolSource(), receipt.Artifacts[0].GetToolSource()) {
		t.Fatal("unknown receipt lost the original log source")
	}
	for _, record := range []interface{}{&persistence.ToolResult{}, &persistence.ToolContinuation{}} {
		var count int64
		if err := db.Model(record).Count(&count).Error; err != nil || count != 0 {
			t.Fatalf("unknown output created success/continuation: count=%d err=%v", count, err)
		}
	}
	if err := persistTurnArtifactsTx(db, call, receipt, time.Now().UTC()); err != nil {
		t.Fatal("identical resource replay failed:", err)
	}
	receipt.Artifacts[0].Sha256 = strings.Repeat("b", 64)
	if err := persistTurnArtifactsTx(db, call, receipt, time.Now().UTC()); err == nil {
		t.Fatal("changed original bytes replaced recovered metadata")
	}
}
