package service

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"google.golang.org/protobuf/proto"
)

func TestNativeReviewOriginalHistoryIncludesItemEvidence(t *testing.T) {
	f, turns, config, _ := nativeArtifactFixture(t)
	ctx := context.Background()
	if err := turns.persistMessage(ctx, config.ConversationID, config.TurnID, "user",
		"Produce a UTF-8 report from the original CSV.", ""); err != nil {
		t.Fatal(err)
	}
	params := []byte(`{"threadId":"original-session","turnId":"native-turn","item":{"id":"native-report","type":"commandExecution","status":"completed","exitCode":0,"durationMs":9007199254740993,"command":"python3 build_report.py --encoding utf-8 --total","aggregatedOutput":"Rows: 3; total: 42"}}`)
	activity := &externalruntime.Activity{ID: "native-report", Kind: "command_execution",
		Status: "completed", Title: "Command",
		NativeItem: &cli.NativeItemEvent{Method: "item/completed", Params: params}}
	if err := turns.persistNativeArtifacts(ctx, config, activity); err != nil {
		t.Fatal(err)
	}
	if err := turns.persistMessage(ctx, config.ConversationID, config.TurnID, "assistant",
		"The report is ready.", ""); err != nil {
		t.Fatal(err)
	}
	if err := f.db.Model(&persistence.AgentTurn{}).Where("id = ?", config.TurnID).
		Update("status", "completed").Error; err != nil {
		t.Fatal(err)
	}
	messages, err := turns.loadMessages(ctx, config.ConversationID)
	if err != nil {
		t.Fatal(err)
	}
	if len(messages) != 2 || messages[0].Role != domain.MessageRoleUser ||
		messages[1].Role != domain.MessageRoleAssistant {
		t.Fatal("original native activity must not fabricate chat messages")
	}
	var attempt persistence.TurnAttempt
	if err := f.db.First(&attempt, "id = ?", config.AttemptID).Error; err != nil {
		t.Fatal(err)
	}
	snapshot, err := checkedAttemptRuntimeSnapshot(&attempt)
	if err != nil {
		t.Fatal(err)
	}
	prompt, err := turns.externalRuntime.nativeReviewPrompt(ctx, ExternalRuntimeReviewRequest{
		ActorPTID: config.ActorID, AgentID: config.AgentID, ConversationID: config.ConversationID,
		TurnID: config.TurnID, Messages: messages, Snapshot: snapshot,
	}, "Review completed work.")
	if err != nil {
		t.Fatal(err)
	}
	for _, value := range []string{"python3 build_report.py", "Rows: 3; total: 42", "9007199254740993"} {
		if !strings.Contains(prompt, value) {
			t.Fatalf("Review omitted the original completed item evidence: %s", value)
		}
	}
	if strings.Index(prompt, "Original completed native Turn events") <= strings.Index(prompt, "The report is ready.") ||
		strings.Index(prompt, "Now carry out the current Review task") <= strings.Index(prompt, "python3 build_report.py") ||
		!strings.Contains(prompt, hashBytes(params)) || !strings.Contains(prompt, `"event_seq":`) {
		t.Fatal("completed item lost original provenance or replaced the current Review instruction")
	}
	var events []persistence.TurnEvent
	if err := f.db.Where("turn_id = ? AND event_type = ?", config.TurnID, "external_activity").
		Find(&events).Error; err != nil || len(events) != 1 {
		t.Fatal("original event was lost or duplicated", err)
	}
	var event TurnEvent
	if json.Unmarshal([]byte(events[0].Payload), &event) != nil {
		t.Fatal("original event is invalid")
	}
	var original externalruntime.Activity
	if json.Unmarshal([]byte(event.Result), &original) != nil ||
		string(original.NativeItem.Params) != string(params) {
		t.Fatal("Review changed the original native evidence")
	}
	for _, change := range []string{"actor", "agent", "history-conversation", "snapshot", "event-identity", "item", "location"} {
		t.Run(change, func(t *testing.T) {
			req := ExternalRuntimeReviewRequest{
				ActorPTID: config.ActorID, AgentID: config.AgentID, ConversationID: config.ConversationID,
				TurnID: config.TurnID, Messages: append([]domain.Message(nil), messages...),
				Snapshot: proto.Clone(snapshot).(*model.RuntimeSnapshot),
			}
			switch change {
			case "actor":
				req.ActorPTID = "another-actor"
			case "agent":
				req.AgentID = "another-agent"
			case "history-conversation":
				req.Messages[0].ConversationID = "another-conversation"
			case "snapshot":
				req.Snapshot.ProviderConfigVersion = "different-version"
			case "event-identity", "item":
				changed := event
				if change == "event-identity" {
					changed.AgentID = "another-agent"
				} else {
					changedActivity := original
					changedActivity.ID = "another-item"
					body, _ := json.Marshal(changedActivity)
					changed.Result = string(body)
				}
				body, _ := json.Marshal(changed)
				if err := f.db.Model(&persistence.TurnEvent{}).Where("id = ?", events[0].ID).
					Update("payload", string(body)).Error; err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() {
					f.db.Model(&persistence.TurnEvent{}).Where("id = ?", events[0].ID).
						Update("payload", events[0].Payload)
				})
			case "location":
				if err := f.db.Model(&persistence.TurnAttempt{}).Where("id = ?", attempt.ID).
					Update("native_execution_location_hash", "corrupt").Error; err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() {
					f.db.Model(&persistence.TurnAttempt{}).Where("id = ?", attempt.ID).
						Update("native_execution_location_hash", attempt.NativeExecutionLocationHash)
				})
			}
			if text, err := turns.externalRuntime.nativeReviewPrompt(ctx, req, "Review."); err == nil || text != "" {
				t.Fatal("foreign or corrupt source entered the native Review", change, err)
			}
		})
	}
	t.Run("unselected-and-tombstoned-turn", func(t *testing.T) {
		sibling := persistence.AgentTurn{ID: "sibling-turn", ConversationID: config.ConversationID,
			AgentID: config.AgentID, Status: "completed", StartedAt: time.Now()}
		source := attempt
		source.ID, source.TurnID = "sibling-attempt", sibling.ID
		siblingEvent := events[0]
		siblingEvent.ID, siblingEvent.TurnID, siblingEvent.AttemptID = "sibling-event", sibling.ID, source.ID
		changed := event
		changed.TurnID, changed.AttemptID = sibling.ID, source.ID
		siblingActivity := original
		siblingItem := *original.NativeItem
		siblingItem.Params = []byte(strings.ReplaceAll(string(params), "python3 build_report.py", "SIBLING_ONLY_COMMAND"))
		siblingActivity.NativeItem = &siblingItem
		activityBody, _ := json.Marshal(siblingActivity)
		changed.Result = string(activityBody)
		payload, _ := json.Marshal(changed)
		siblingEvent.Payload = string(payload)
		for _, value := range []any{&sibling, &source, &siblingEvent} {
			if err := f.db.Create(value).Error; err != nil {
				t.Fatal(err)
			}
		}
		deleted := time.Now()
		req := ExternalRuntimeReviewRequest{
			ActorPTID: config.ActorID, AgentID: config.AgentID, ConversationID: config.ConversationID,
			TurnID: config.TurnID, Messages: append(append([]domain.Message(nil), messages...), domain.Message{
				TurnID: sibling.ID, ConversationID: config.ConversationID, TombstonedAt: &deleted,
			}), Snapshot: snapshot,
		}
		text, err := turns.externalRuntime.nativeReviewPrompt(ctx, req, "Review.")
		if err != nil || strings.Contains(text, "SIBLING_ONLY_COMMAND") || !strings.Contains(text, "python3 build_report.py") {
			t.Fatal("an unselected or tombstoned Turn supplied native history", err)
		}
	})
}
