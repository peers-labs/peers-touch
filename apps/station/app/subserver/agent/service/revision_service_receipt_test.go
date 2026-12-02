package service

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"gorm.io/gorm"
)

func receiptRevisionState(t *testing.T, db *gorm.DB) string {
	t.Helper()
	rows := []any{
		&[]persistence.Conversation{},
		&[]persistence.AgentTurn{},
		&[]persistence.TurnAttempt{},
		&[]persistence.AgentMessage{},
		&[]persistence.ToolCall{},
		&[]persistence.TurnEvent{},
		&[]persistence.RevisionCommand{},
	}
	for _, target := range rows {
		if err := db.Order("id").Find(target).Error; err != nil {
			t.Fatal(err)
		}
	}
	encoded, err := json.Marshal(rows)
	if err != nil {
		t.Fatal(err)
	}
	return string(encoded)
}

func TestRetryUnknownSideEffectRejectsWithoutMutation(t *testing.T) {
	for _, status := range []domain.TurnStatus{
		domain.TurnStatusFailed, domain.TurnStatusCancelled, domain.TurnStatusInterrupted,
	} {
		for _, previousAttempt := range []bool{false, true} {
			name := string(status)
			if previousAttempt {
				name += "-previous-attempt"
			}
			t.Run(name, func(t *testing.T) {
				db := openConversationAuthorityDB(t, "retry_unknown_"+generateID("db"))
				migrateRevisionModels(t, db)
				seedRevisionConversation(t, db)
				seedRevisionRuntimeSnapshot(t, db, "turn-source", domain.ThinkingModeDisabled)
				if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", "turn-source").
					Update("status", string(status)).Error; err != nil {
					t.Fatal(err)
				}
				if err := db.Model(&persistence.TurnAttempt{}).
					Where("id = ?", "attempt-turn-source").
					Update("status", string(status)).Error; err != nil {
					t.Fatal(err)
				}
				if previousAttempt {
					if err := db.Create(&persistence.TurnAttempt{
						ID: "attempt-latest", TurnID: "turn-source", AttemptIndex: 2,
						Status: string(status), StartedAt: time.Now(),
					}).Error; err != nil {
						t.Fatal(err)
					}
				}
				call := persistence.ToolCall{
					ID: "receipt-call", ActorID: "ptid:person:owner",
					ConversationID: "conversation-revision", TurnID: "turn-source",
					AttemptID: "attempt-turn-source", ToolBatchID: "batch-source",
					ToolName: "local_file_write", ToolCallID: "write-source",
					CapabilityID:     "filesystem.write",
					ExecutionOwner:   persistence.ToolOwnerClientCapability,
					BoundedArguments: []byte(`{"path":"summary.md"}`), ResourceRefs: []byte(`[]`),
					Status: persistence.ToolCallStatusUnknownSideEffect,
				}
				if err := db.Create(&call).Error; err != nil {
					t.Fatal(err)
				}
				// The user message has no tool projection; persisted receipts
				// still control retry, including receipts from an older attempt.
				executor := &revisionFakeTurnExecutor{db: db}
				service := NewRevisionService(NewConversationService(), executor)
				request := RevisionRequest{
					Ptid: "ptid:person:owner", ConversationID: "conversation-revision",
					SourceTurnID: "turn-source", IdempotencyKey: "retry-unknown",
					ExpectedConversationVersion: 1,
				}
				before := receiptRevisionState(t, db)
				for i := 0; i < 2; i++ {
					if _, err := service.RetryTurn(context.Background(), request); err == nil {
						t.Fatal("retry admitted a Turn with an unknown side effect")
					} else {
						requireBizCode(t, err, errcode.AgentInvalidSourceState)
					}
					if executor.calls != 0 || receiptRevisionState(t, db) != before {
						t.Fatal("rejected retry executed or changed durable source state")
					}
				}
				request.Ptid = "ptid:person:other"
				request.IdempotencyKey = "foreign-retry"
				if _, err := service.RetryTurn(context.Background(), request); err == nil {
					t.Fatal("foreign actor retried the unknown Turn")
				} else {
					requireBizCode(t, err, errcode.AgentNotFound)
				}
				if receiptRevisionState(t, db) != before {
					t.Fatal("foreign actor's rejected retry changed source state")
				}
			})
		}
	}
}

func TestRetrySucceededReadReceiptAndOtherTurnUnknownRemainScoped(t *testing.T) {
	db := openConversationAuthorityDB(t, "retry_receipt_scope_"+generateID("db"))
	migrateRevisionModels(t, db)
	seedRevisionConversation(t, db)
	seedRevisionRuntimeSnapshot(t, db, "turn-source", domain.ThinkingModeDisabled)
	if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", "turn-source").
		Update("status", string(domain.TurnStatusInterrupted)).Error; err != nil {
		t.Fatal(err)
	}
	calls := []persistence.ToolCall{
		{
			ID: "read-source", ActorID: "ptid:person:owner",
			ConversationID: "conversation-revision", TurnID: "turn-source",
			AttemptID: "attempt-turn-source", ToolBatchID: "batch-read",
			ToolName: "local_file_read", ToolCallID: "read-source",
			CapabilityID: "filesystem.read", BoundedArguments: []byte(`{}`), ResourceRefs: []byte(`[]`),
			Status: persistence.ToolCallStatusSucceeded, ResultPersisted: true, ResultRef: "original bytes",
		},
		{
			ID: "other-unknown", ActorID: "ptid:person:owner",
			ConversationID: "conversation-other", TurnID: "turn-other",
			AttemptID: "attempt-other", ToolBatchID: "batch-other",
			ToolName: "local_file_write", ToolCallID: "other-write",
			CapabilityID: "filesystem.write", BoundedArguments: []byte(`{}`), ResourceRefs: []byte(`[]`),
			Status: persistence.ToolCallStatusUnknownSideEffect,
		},
	}
	if err := db.Create(&calls).Error; err != nil {
		t.Fatal(err)
	}
	executor := &revisionFakeTurnExecutor{db: db}
	service := NewRevisionService(NewConversationService(), executor)
	request := RevisionRequest{
		Ptid: "ptid:person:owner", ConversationID: "conversation-revision",
		SourceTurnID: "turn-source", IdempotencyKey: "retry-known-read",
		ExpectedConversationVersion: 1,
	}
	first, err := service.RetryTurn(context.Background(), request)
	if err != nil {
		t.Fatal(err)
	}
	replay, err := service.RetryTurn(context.Background(), request)
	if err != nil {
		t.Fatal(err)
	}
	if executor.calls != 1 || first.Turn.TurnID != "turn-source" ||
		first.Attempt.AttemptIndex != 2 || replay.Attempt.ID != first.Attempt.ID {
		t.Fatal("safe retry lost its Turn/attempt identity or idempotency")
	}
	var preserved []persistence.ToolCall
	if err := db.Order("id").Find(&preserved).Error; err != nil {
		t.Fatal(err)
	}
	before, _ := json.Marshal([]persistence.ToolCall{calls[1], calls[0]})
	after, _ := json.Marshal(preserved)
	if string(before) != string(after) {
		t.Fatal("retry changed the original receipt records")
	}
}
