package service

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

// Exercise the actual scheduler entry, not a manually supplied review snapshot.
// The unavailable executor yields a persisted failure with the frozen record;
// this test does not claim a successful native model call.
func TestScheduledReviewPreservesCompletedExecutor(t *testing.T) {
	for _, name := range []string{"selected-cli", "corrupt-latest", "cancelled-turn", "foreign-agent"} {
		t.Run(name, func(t *testing.T) {
			db := openAdmissionTestDB(t, "scheduled_review_"+name)
			if err := db.AutoMigrate(&persistence.AgentTurn{}, &persistence.AgentMessage{},
				&persistence.Review{}); err != nil {
				t.Fatal(err)
			}
			now := time.Now()
			currentModel := "next-model"
			conv := &persistence.Conversation{ID: "topic", AgentID: "agent", ActorPTID: "actor",
				ProviderID: "next-provider", ModelName: &currentModel, CreatedAt: now, UpdatedAt: now}
			if err := db.Create(conv).Error; err != nil {
				t.Fatal(err)
			}
			turn := &persistence.AgentTurn{ID: "completed-turn", ConversationID: conv.ID,
				AgentID: conv.AgentID, Status: "completed", StartedAt: now, EndedAt: &now}
			if name == "cancelled-turn" {
				turn.Status = "cancelled"
			}
			if name == "foreign-agent" {
				turn.AgentID = "other-agent"
			}
			if err := db.Create(turn).Error; err != nil {
				t.Fatal(err)
			}
			for index, role := range []string{"user", "assistant"} {
				content := role + " evidence"
				if err := db.Create(&persistence.AgentMessage{ID: role, ConversationID: conv.ID,
					TurnID: &turn.ID, Role: role, Content: &content, Status: "completed",
					Seq: int64(index + 1), CreatedAt: now, UpdatedAt: now}).Error; err != nil {
					t.Fatal(err)
				}
			}
			pinned := &model.RuntimeSnapshot{ProviderRuntimeKind: providerRuntimeCLI,
				ProviderRecordId: "original-cli-record", ProviderId: "original-cli", ModelId: "original-model"}
			body, err := persistence.MarshalRuntimeSnapshot(pinned)
			if err != nil {
				t.Fatal(err)
			}
			hash, err := runtimeSnapshotHash(pinned)
			if err != nil {
				t.Fatal(err)
			}
			attempt := &persistence.TurnAttempt{ID: "original-attempt", TurnID: turn.ID,
				AttemptIndex: 1, Status: "completed", RuntimeSnapshot: body,
				RuntimeSnapshotHash: hash, StartedAt: now}
			if err := db.Create(attempt).Error; err != nil {
				t.Fatal(err)
			}
			if name == "corrupt-latest" {
				latest := *attempt
				latest.ID, latest.AttemptIndex, latest.RuntimeSnapshotHash = "latest-attempt", 2, "corrupt"
				if err := db.Create(&latest).Error; err != nil {
					t.Fatal(err)
				}
			}
			scheduler := NewSchedulerService(&ReviewService{}, nil, nil, nil)
			err = scheduler.executeSilentReview(context.Background(), conv.AgentID)
			if name != "selected-cli" {
				if err == nil {
					t.Fatal("invalid original Turn was admitted")
				}
				var count int64
				if err := db.Model(&persistence.Review{}).Count(&count).Error; err != nil || count != 0 {
					t.Fatalf("rejected review created a result: count=%d err=%v", count, err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			deadline := time.Now().Add(2 * time.Second)
			for time.Now().Before(deadline) {
				var reviews []persistence.Review
				if err := db.Find(&reviews).Error; err != nil {
					t.Fatal(err)
				}
				if len(reviews) == 1 {
					review := reviews[0]
					if review.TurnID != turn.ID || review.ConversationID != conv.ID ||
						review.CredentialID == nil || *review.CredentialID != pinned.ProviderRecordId ||
						review.ErrorReason == nil || !strings.Contains(*review.ErrorReason, "CLI review") {
						t.Fatalf("scheduler changed the frozen executor: %+v", review)
					}
					return
				}
				time.Sleep(10 * time.Millisecond)
			}
			t.Fatal("the original review did not persist")
		})
	}
}
