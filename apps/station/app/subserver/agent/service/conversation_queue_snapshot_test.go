package service

import (
	"context"
	"math"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
)

func TestQueuedCancellationSnapshotWithoutExecutionEvents(t *testing.T) {
	db := openConversationAuthorityDB(t, t.Name())
	if err := db.AutoMigrate(&persistence.ToolCall{}); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	now := time.Now().UTC()
	owner := "ptid:person:owner"
	conversation := persistence.Conversation{
		ID: "conversation-queue", AgentID: "agent-1", ActorPTID: owner,
		Status: "active", Version: 1, QueuedTurnCount: 1,
		CreatedAt: now, UpdatedAt: now,
	}
	turn := persistence.AgentTurn{
		ID: "turn-queue", ConversationID: conversation.ID, AgentID: conversation.AgentID,
		Status: string(domain.TurnStatusQueued), StartedAt: now,
	}
	entry := persistence.TurnQueueEntry{
		ID: "queue-1", ConversationID: conversation.ID, AgentID: conversation.AgentID,
		Ptid: owner, AdmittedTurnID: turn.ID, Status: queueStatusPending,
		ClientIdempotencyKey: "queue-input", RequestPayload: []byte(`{}`),
		CreatedAt: now, UpdatedAt: now,
	}
	for _, row := range []any{&conversation, &turn, &entry} {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	svc := NewConversationService()
	_, boundary, fence, unsubscribe, err := svc.SubscribeTurnEvents(ctx, owner, conversation.ID, turn.ID)
	if err != nil {
		t.Fatal(err)
	}
	defer unsubscribe()
	if boundary != 0 || fence != nil {
		t.Fatalf("queued Turn acquired execution identity: boundary=%d fence=%+v", boundary, fence)
	}
	if _, err := NewTurnAdmissionService().Cancel(ctx, owner, &model.CancelQueuedTurnRequest{
		ConversationId: conversation.ID, QueueEntryId: entry.ID,
		IdempotencyKey: "cancel-queue", ExpectedConversationVersion: 1,
	}); err != nil {
		t.Fatal(err)
	}
	snapshot, err := svc.GetTurnEventSnapshotAtFence(ctx, owner, conversation.ID, turn.ID, math.MaxInt64, fence)
	if err != nil {
		t.Fatal(err)
	}
	if snapshot.Status != "cancelled" || snapshot.TerminalReason != "queued turn cancelled by actor" ||
		snapshot.LastSequence != 0 || snapshot.EventCount != 0 || snapshot.AttemptID != "" {
		t.Fatalf("eventless cancellation lost its terminal facts: %+v", snapshot)
	}
	if snapshot.UpdatedAt.Before(now) {
		t.Fatalf("cancellation timestamp predates admission: %+v", snapshot)
	}
	if _, err := svc.GetTurnEventSnapshot(ctx, "ptid:person:foreign", conversation.ID, turn.ID); err == nil {
		t.Fatal("foreign actor read cancelled queue")
	}
	for _, row := range []any{&persistence.TurnAttempt{}, &persistence.TurnEvent{}, &persistence.ToolCall{}} {
		var count int64
		if err := db.Model(row).Where("turn_id = ?", turn.ID).Count(&count).Error; err != nil {
			t.Fatal(err)
		}
		if count != 0 {
			t.Fatalf("snapshot fabricated execution facts for %T: count=%d", row, count)
		}
	}
}

func TestEventlessQueueSnapshotDoesNotBypassExecutionFence(t *testing.T) {
	for _, scenario := range []struct {
		name   string
		mutate func(*gorm.DB, *persistence.AgentTurn, *persistence.TurnQueueEntry) error
	}{
		{"attempt", func(db *gorm.DB, turn *persistence.AgentTurn, _ *persistence.TurnQueueEntry) error {
			return db.Create(&persistence.TurnAttempt{
				ID: "attempt-1", TurnID: turn.ID, AttemptIndex: 1,
				Status: "cancelled", StartedAt: turn.StartedAt,
			}).Error
		}},
		{"dispatch", func(db *gorm.DB, turn *persistence.AgentTurn, _ *persistence.TurnQueueEntry) error {
			return db.Model(turn).Update("dispatch_fenced_at", turn.StartedAt).Error
		}},
		{"provider", func(db *gorm.DB, turn *persistence.AgentTurn, _ *persistence.TurnQueueEntry) error {
			return db.Model(turn).Update("provider_attempt_count", 1).Error
		}},
		{"tool", func(db *gorm.DB, turn *persistence.AgentTurn, _ *persistence.TurnQueueEntry) error {
			return db.Create(&persistence.ToolCall{
				ID: "tool-1", TurnID: turn.ID, ToolCallID: "call-1",
				BoundedArguments: []byte(`{}`), ResourceRefs: []byte(`[]`),
			}).Error
		}},
		{"unbound", func(db *gorm.DB, _ *persistence.AgentTurn, entry *persistence.TurnQueueEntry) error {
			return db.Model(entry).Update("admitted_turn_id", "other-turn").Error
		}},
		{"pending", func(db *gorm.DB, _ *persistence.AgentTurn, entry *persistence.TurnQueueEntry) error {
			return db.Model(entry).Update("status", queueStatusPending).Error
		}},
		{"failed", func(db *gorm.DB, turn *persistence.AgentTurn, _ *persistence.TurnQueueEntry) error {
			return db.Model(turn).Update("status", "failed").Error
		}},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			db := openConversationAuthorityDB(t, t.Name())
			if err := db.AutoMigrate(&persistence.ToolCall{}); err != nil {
				t.Fatal(err)
			}
			now := time.Now().UTC()
			conversation := persistence.Conversation{
				ID: "conversation-queue", AgentID: "agent-1", ActorPTID: "ptid:person:owner",
				Status: "active", CreatedAt: now, UpdatedAt: now,
			}
			turn := persistence.AgentTurn{
				ID: "turn-queue", ConversationID: conversation.ID, AgentID: conversation.AgentID,
				Status: "cancelled", StartedAt: now, EndedAt: &now,
			}
			entry := persistence.TurnQueueEntry{
				ID: "queue-1", ConversationID: conversation.ID, AgentID: conversation.AgentID,
				Ptid: conversation.ActorPTID, AdmittedTurnID: turn.ID, Status: queueStatusCancelled,
				ClientIdempotencyKey: "queue-input", RequestPayload: []byte(`{}`),
				CreatedAt: now, UpdatedAt: now, CancelledAt: &now,
			}
			for _, row := range []any{&conversation, &turn, &entry} {
				if err := db.Create(row).Error; err != nil {
					t.Fatal(err)
				}
			}
			if err := scenario.mutate(db, &turn, &entry); err != nil {
				t.Fatal(err)
			}
			snapshot, err := NewConversationService().GetTurnEventSnapshot(
				context.Background(), conversation.ActorPTID, conversation.ID, turn.ID,
			)
			if err != nil {
				t.Fatal(err)
			}
			if snapshot.Status != "running" || snapshot.TerminalReason != "" {
				t.Fatalf("missing execution terminal event was bypassed: %+v", snapshot)
			}
		})
	}
}
