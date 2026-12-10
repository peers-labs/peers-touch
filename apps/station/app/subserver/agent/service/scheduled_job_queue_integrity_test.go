package service

import (
	"context"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
)

func queuedScheduledFixture(t *testing.T) (*ScheduledJobService, *model.ScheduledJobRun, persistence.TurnQueueEntry) {
	t.Helper()
	db, scheduler := newScheduledJobDB(t, t.Name())
	job, conversationID, err := scheduler.CreateScheduledJob(context.Background(), "ptid:person:test",
		&model.CreateScheduledJobRequest{AgentId: "agent-1", Name: "Original scheduled work",
			Prompt: "Keep the approved instruction", Enabled: true,
			ScheduleKind: model.ScheduledJobScheduleKind_SCHEDULED_JOB_SCHEDULE_KIND_INTERVAL, IntervalSec: 60})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.AgentTurn{ID: "busy", ConversationID: conversationID,
		AgentID: job.AgentId, Status: string(domain.TurnStatusRunning), StartedAt: time.Now()}).Error; err != nil {
		t.Fatal(err)
	}
	run, err := scheduler.TriggerScheduledJob(context.Background(), "ptid:person:test",
		&model.TriggerScheduledJobRequest{JobId: job.JobId, IdempotencyKey: "original-occurrence"})
	if err != nil || run.TurnId == "" {
		t.Fatal(run, err)
	}
	var entry persistence.TurnQueueEntry
	if err := db.First(&entry, "admitted_turn_id = ?", run.TurnId).Error; err != nil {
		t.Fatal(err)
	}
	return scheduler, run, entry
}

func TestScheduledQueueRejectsTextAndSnapshotEditsWithoutChangingIdentity(t *testing.T) {
	for _, snapshot := range []bool{false, true} {
		t.Run(map[bool]string{false: "text", true: "snapshot"}[snapshot], func(t *testing.T) {
			scheduler, run, entry := queuedScheduledFixture(t)
			db := scheduler.db
			var conversation persistence.Conversation
			if err := db.First(&conversation, "id = ?", run.ConversationId).Error; err != nil {
				t.Fatal(err)
			}
			request := &model.EditQueuedTurnRequest{ConversationId: run.ConversationId, QueueEntryId: entry.ID,
				UserInput: "Replace the approved instruction", IdempotencyKey: "edit-scheduled",
				ExpectedEntryRevision: entry.Revision, ExpectedConversationVersion: conversation.Version}
			if snapshot {
				request.RequestSnapshot = &model.ExecuteTurnRequest{}
				if err := proto.Unmarshal(entry.RequestPayload, request.RequestSnapshot); err != nil {
					t.Fatal(err)
				}
				request.RequestSnapshot.UserInput = request.UserInput
			}
			if _, err := scheduler.admission.Edit(context.Background(), "ptid:person:test", request); err == nil {
				t.Fatal("ordinary queue editing replaced an immutable scheduled occurrence")
			}
			var after persistence.TurnQueueEntry
			var afterConversation persistence.Conversation
			var turn persistence.AgentTurn
			if err := db.First(&after, "id = ?", entry.ID).Error; err != nil {
				t.Fatal(err)
			}
			if err := db.First(&afterConversation, "id = ?", conversation.ID).Error; err != nil {
				t.Fatal(err)
			}
			if err := db.First(&turn, "id = ?", run.TurnId).Error; err != nil {
				t.Fatal(err)
			}
			if string(after.RequestPayload) != string(entry.RequestPayload) || after.Revision != entry.Revision ||
				afterConversation.Version != conversation.Version || turn.UserInput == nil ||
				*turn.UserInput != "Keep the approved instruction" {
				t.Fatal("refused edit changed the queue, Turn or revisions")
			}
			var storedRun persistence.ScheduledJobRun
			if err := db.First(&storedRun, "id = ?", run.RunId).Error; err != nil ||
				storedRun.RequestHash != sha256BytesHex(storedRun.RequestPayload) || storedRun.TurnID != run.TurnId {
				t.Fatal("refused edit changed original occurrence identity", err)
			}
		})
	}
}

func TestScheduledPermanentScopeRefusalTerminatesOriginalTurnAndRun(t *testing.T) {
	scheduler, run, _ := queuedScheduledFixture(t)
	db, ctx := scheduler.db, context.Background()
	if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", "busy").
		Update("status", string(domain.TurnStatusCompleted)).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.AgentCapabilityBinding{BindingID: "changed-binding", Ptid: "ptid:person:test",
		AgentID: "agent-1", CapabilityID: "changed-capability", CapabilityVersion: "1", Enabled: true, Revision: 1}).Error; err != nil {
		t.Fatal(err)
	}
	if admitted, err := scheduler.admission.AdmitNext(ctx, "ptid:person:test", run.ConversationId); err == nil || admitted != nil {
		t.Fatal("changed authority promoted the original scheduled Turn", admitted, err)
	}
	scheduler.recoverScheduledRuns(ctx)
	var turn persistence.AgentTurn
	var stored persistence.ScheduledJobRun
	var conversation persistence.Conversation
	if err := db.First(&turn, "id = ?", run.TurnId).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.First(&stored, "id = ?", run.RunId).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.First(&conversation, "id = ?", run.ConversationId).Error; err != nil {
		t.Fatal(err)
	}
	if !isTerminalTurnDomainStatus(domain.TurnStatus(turn.Status)) || stored.Status != scheduledRunStatusFailed ||
		stored.FinishedAt == nil || stored.TurnID != run.TurnId || conversation.QueuedTurnCount != 0 || conversation.QueuePaused {
		t.Fatal("permanent refusal remained pending or paused later work", turn.Status, stored.Status, conversation)
	}
}
