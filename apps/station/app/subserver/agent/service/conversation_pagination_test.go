package service

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
)

func TestConversationMessagePagesKeepNearestPredecessorsAndForwardCursor(t *testing.T) {
	db := openConversationAuthorityDB(t, "conversation_pagination")
	now := time.Now()
	conversation := persistence.Conversation{
		ID: "pages", AgentID: "agent", ActorPTID: "ptid:alice",
		Status: "active", Version: 1, CreatedAt: now, UpdatedAt: now,
	}
	if err := db.Create(&conversation).Error; err != nil {
		t.Fatal(err)
	}
	for seq := int64(1); seq <= 151; seq++ {
		message := persistence.AgentMessage{
			ID: fmt.Sprintf("page-message-%d", seq), ConversationID: conversation.ID,
			Role: "user", Status: "completed", Seq: seq, CreatedAt: now, UpdatedAt: now,
		}
		if seq == 150 {
			message.TombstonedAt = &now
		}
		if err := db.Create(&message).Error; err != nil {
			t.Fatal(err)
		}
	}
	service := NewConversationService()
	for _, test := range []struct {
		name          string
		after, before int64
		first, last   int64
		next          int64
		more          bool
	}{
		{"latest", 0, 152, 131, 151, 131, true},
		{"older", 0, 131, 111, 130, 111, true},
		{"first", 0, 21, 1, 20, 0, false},
		{"forward", 20, 0, 21, 40, 40, true},
		{"bounded", 110, 131, 111, 130, 0, false},
	} {
		t.Run(test.name, func(t *testing.T) {
			messages, next, more, err := service.ListMessages(context.Background(), conversation.ActorPTID, conversation.ID,
				test.after, test.before, 20)
			if err != nil {
				t.Fatal(err)
			}
			if len(messages) != 20 || messages[0].Seq != test.first || messages[len(messages)-1].Seq != test.last ||
				next != test.next || more != test.more {
				t.Fatalf("wrong page: count=%d next=%d more=%v messages=%+v", len(messages), next, more, messages)
			}
			for i := 1; i < len(messages); i++ {
				if messages[i].Seq <= messages[i-1].Seq {
					t.Fatal("page is not in original ascending order")
				}
			}
		})
	}
	messages, _, _, err := service.ListMessages(context.Background(), "ptid:bob", conversation.ID, 0, 152, 20)
	if err != nil || len(messages) != 0 {
		t.Fatalf("foreign actor received history: %v %v", messages, err)
	}
}
