package service

import (
	"context"
	"reflect"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

func TestCancelUnknownReceiptRetainsOriginalOutcome(t *testing.T) {
	db := openTurnEvidenceDB(t, "abandon_unknown_receipt")
	if err := db.AutoMigrate(
		&persistence.ToolBatch{},
		&persistence.ToolDispatchOutbox{},
		&persistence.ReceiptRecoveryCredential{},
	); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC().Truncate(time.Millisecond)
	seedTurnEvidence(t, db, now)
	for _, target := range []struct {
		row interface{}
		id  string
	}{{&persistence.AgentTurn{}, "turn-1"}, {&persistence.TurnAttempt{}, "attempt-1"}} {
		if err := db.Model(target.row).Where("id = ?", target.id).
			Updates(map[string]interface{}{"status": string(domain.TurnStatusInterrupted), "ended_at": now}).Error; err != nil {
			t.Fatal(err)
		}
	}
	call := persistence.ToolCall{
		ID: "call-unknown", ToolCallID: "tool-unknown", TurnID: "turn-1", AttemptID: "attempt-1",
		ActorID: "actor-1", ConversationID: "conversation-1", ToolBatchID: "batch-unknown",
		ToolName: "local_file_write", BoundedArguments: []byte(`{"path":"summary.md"}`),
		ResourceRefs: []byte(`{}`), Status: persistence.ToolCallStatusUnknownSideEffect,
		ErrorCode: "receipt_unconfirmed", CreatedAt: now, UpdatedAt: now, EndedAt: &now,
	}
	if err := db.Create(&call).Error; err != nil {
		t.Fatal(err)
	}
	service := TurnService{toolDispatch: NewToolDispatchService()}
	var originalTurn persistence.AgentTurn
	var originalAttempt persistence.TurnAttempt
	var originalMessages []persistence.AgentMessage
	db.First(&originalTurn, "id = ?", "turn-1")
	db.First(&originalAttempt, "id = ?", "attempt-1")
	db.Order("seq").Find(&originalMessages)
	if _, err := service.RequestCancelTurn(context.Background(), "another-actor", &model.CancelTurnRequest{TurnId: "turn-1"}); err == nil {
		t.Fatal("another actor abandoned the original receipt")
	}
	for i := 0; i < 2; i++ {
		response, err := service.RequestCancelTurn(context.Background(), "actor-1", &model.CancelTurnRequest{TurnId: "turn-1"})
		if err != nil || response.GetDisposition() != model.TurnCancellationDisposition_TURN_CANCELLATION_DISPOSITION_UNKNOWN_RECEIPT_ABANDONED {
			t.Fatalf("abandon acknowledgement %d: response=%v error=%v", i, response, err)
		}
	}
	var afterTurn persistence.AgentTurn
	var afterAttempt persistence.TurnAttempt
	var afterMessages []persistence.AgentMessage
	db.First(&afterTurn, "id = ?", "turn-1")
	db.First(&afterAttempt, "id = ?", "attempt-1")
	db.Order("seq").Find(&afterMessages)
	if !reflect.DeepEqual(originalTurn, afterTurn) || !reflect.DeepEqual(originalAttempt, afterAttempt) ||
		!reflect.DeepEqual(originalMessages, afterMessages) {
		t.Fatal("abandon changed original turn, attempt or message history")
	}
	diagnostics, err := loadDiagnosticToolCalls(context.Background(), db, "actor-1", "turn-1")
	if err != nil {
		t.Fatal(err)
	}
	fact := diagnostics[0]
	if fact.GetStatus().String() != "TOOL_CALL_STATUS_UNKNOWN_SIDE_EFFECT" || fact.GetResultId() != "" ||
		fact.GetErrorCode() != "receipt_unconfirmed" || fact.GetUnknownReceiptAbandonedAt() == nil {
		t.Fatalf("abandon changed receipt outcome: %+v", fact)
	}
}
