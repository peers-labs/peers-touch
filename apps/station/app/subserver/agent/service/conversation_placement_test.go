package service

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
)

func TestConversationPlacementAtomicPartitionAndImmutableReceipt(t *testing.T) {
	db, service, actor := conversationCommandFixture(t)
	bus := &recordingAgentEventBus{}
	service.SetEventBus(bus)
	updated := time.Date(2026, 12, 7, 1, 0, 0, 0, time.UTC)
	for _, entry := range []struct{ id, status, pin string }{
		{"a", "active", "false"}, {"b", "archived", "false"}, {"c", "active", "false"}, {"p", "active", "true"},
	} {
		meta, _ := json.Marshal(map[string]string{"pinned": entry.pin, "other": "keep"})
		if err := db.Create(&persistence.Conversation{ID: entry.id, AgentID: "original-agent",
			ActorPTID: actor, Title: entry.id, Status: entry.status, Meta: meta,
			Version: 1, UpdatedAt: updated, CreatedAt: updated}).Error; err != nil {
			t.Fatal(err)
		}
	}
	command := &model.ConversationCommand{IdempotencyKey: "placement",
		Request: &model.ConversationCommand_Reorder{Reorder: &model.ReorderConversationsRequest{
			Targets: []*model.ConversationDeletionTarget{
				{ConversationId: "c", ExpectedVersion: 1}, {ConversationId: "b", ExpectedVersion: 1},
				{ConversationId: "a", ExpectedVersion: 1},
			},
		}}}
	receipt, err := service.ExecuteConversationCommand(context.Background(), actor, command, nil)
	if err != nil || len(receipt.GetConversations()) != 3 {
		t.Fatalf("reorder: %v %v", receipt, err)
	}
	for index, conversation := range receipt.Conversations {
		if conversation.Meta["sort_order"] != string(rune('0'+index)) || conversation.Meta["other"] != "keep" ||
			conversation.Version != 2 || !conversation.UpdatedAt.AsTime().Equal(updated) {
			t.Fatalf("placement damaged work: %v", conversation)
		}
	}
	if len(bus.events) != 3 {
		t.Fatalf("committed reorder notifications: %d", len(bus.events))
	}
	for _, event := range bus.events {
		if event.EventType != string(domain.EventTypeConversationInvalidated) ||
			event.ActorPTID != actor || event.AgentID != "original-agent" {
			t.Fatalf("notification changed ownership: %+v", event)
		}
	}
	// A new command with an incomplete, stale or wrong-partition input never
	// changes even its otherwise-valid member.
	for _, targets := range [][]*model.ConversationDeletionTarget{
		{{ConversationId: "a", ExpectedVersion: 2}},
		{{ConversationId: "a", ExpectedVersion: 2}, {ConversationId: "b", ExpectedVersion: 1}, {ConversationId: "c", ExpectedVersion: 2}},
		{{ConversationId: "a", ExpectedVersion: 2}, {ConversationId: "b", ExpectedVersion: 2}, {ConversationId: "p", ExpectedVersion: 1}},
		{{ConversationId: "a", ExpectedVersion: 2}, {ConversationId: "a", ExpectedVersion: 2}, {ConversationId: "c", ExpectedVersion: 2}},
	} {
		invalid := proto.Clone(command).(*model.ConversationCommand)
		invalid.IdempotencyKey = "invalid"
		invalid.GetReorder().Targets = targets
		if _, err := service.ExecuteConversationCommand(context.Background(), actor, invalid, nil); err == nil {
			t.Fatal("accepted incomplete/stale/wrong/duplicate partition")
		}
		var row persistence.Conversation
		db.First(&row, "id = ?", "a")
		if row.Version != 2 {
			t.Fatal("partial reorder committed")
		}
	}
	pin := &model.ConversationCommand{IdempotencyKey: "pin",
		Request: &model.ConversationCommand_Pin{Pin: &model.PinConversationRequest{
			ConversationId: "a", ExpectedVersion: 2, Pinned: true,
		}}}
	pinned, err := service.ExecuteConversationCommand(context.Background(), actor, pin, nil)
	if err != nil || pinned.Conversations[0].Meta["pinned"] != "true" || pinned.Conversations[0].Version != 3 {
		t.Fatalf("pin: %v %v", pinned, err)
	}
	if len(bus.events) != 4 {
		t.Fatal("failed placement notified or committed Pin did not notify")
	}
	replayed, err := service.ExecuteConversationCommand(context.Background(), actor, command, nil)
	if err != nil || !proto.Equal(receipt, replayed) {
		t.Fatalf("lost reorder acknowledgement changed: %v %v", replayed, err)
	}
	if len(bus.events) != 4 {
		t.Fatal("receipt replay published a second mutation")
	}
	if _, err := service.ExecuteConversationCommand(context.Background(), "other", pin, nil); err == nil {
		t.Fatal("foreign actor pinned original")
	}
}
