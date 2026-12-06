package service

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
)

func seedLateNativeCapture(t *testing.T, storagePending bool) (toolDispatchFixture, *TurnService,
	*TurnConfig, *nativeArtifactTestStorage, *model.RetryNativeArtifactCaptureRequest, string, string,
) {
	t.Helper()
	f, turns, config, storage := nativeArtifactFixture(t)
	binding := loadExternalRuntimeBinding(t, f.db, config.ConversationID)
	project := filepath.Join(turns.externalRuntime.cliExecutor.RuntimeBaseDir, "native-runtimes", binding.RuntimeHomeRef)
	if err := os.MkdirAll(project, 0700); err != nil {
		t.Fatal(err)
	}
	body := []byte("# original late capture\n")
	if storagePending {
		if err := os.WriteFile(filepath.Join(project, "original.md"), body, 0600); err != nil {
			t.Fatal(err)
		}
	}
	activity := capturedNativeFile(t, "completed", body)
	// Capture the initial observation at the fixture's actual original root.
	activity.NativeItem.Outputs = nil
	if err := cli.CaptureNativeItemOutputs(context.Background(), project, activity.NativeItem); err != nil {
		t.Fatal(err)
	}
	storage.fail = storagePending
	if err := turns.persistNativeArtifacts(context.Background(), config, activity); err != nil {
		t.Fatal(err)
	}
	storage.fail = false
	var event persistence.TurnEvent
	if err := f.db.First(&event, "turn_id = ? AND event_type = ?", config.TurnID, "external_activity").Error; err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	if err := f.db.Model(&persistence.AgentTurn{}).Where("id = ?", config.TurnID).
		Updates(map[string]any{"status": "completed", "ended_at": now}).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.Model(&persistence.TurnAttempt{}).Where("id = ?", config.AttemptID).
		Updates(map[string]any{"status": "completed", "ended_at": now}).Error; err != nil {
		t.Fatal(err)
	}
	if !storagePending {
		if err := os.WriteFile(filepath.Join(project, "original.md"), body, 0600); err != nil {
			t.Fatal(err)
		}
	}
	return f, turns, config, storage, &model.RetryNativeArtifactCaptureRequest{
		ConversationId: config.ConversationID, TurnId: config.TurnID, AttemptId: config.AttemptID,
		OriginalEventSeq: uint64(event.EventSeq),
	}, project, event.Payload
}

func TestNativeArtifactLateRetryAfterTurnUsesOriginalOwnerAndPreservesFailure(t *testing.T) {
	for _, storagePending := range []bool{false, true} {
		t.Run(map[bool]string{false: "missing_file", true: "storage_failure"}[storagePending], func(t *testing.T) {
			f, turns, config, storage, request, _, initialPayload := seedLateNativeCapture(t, storagePending)
			for repeat := 0; repeat < 2; repeat++ {
				result, err := turns.RetryNativeArtifactCapture(context.Background(), config.ActorID, request)
				if err != nil || result.Pending || len(result.Artifacts) != 1 || storage.saves != 1 {
					t.Fatal("late original retry failed or duplicated capture", result, storage.saves, err)
				}
				artifact := result.Artifacts[0]
				if artifact.GetNativeSource().GetProducingEventSeq() != request.OriginalEventSeq ||
					artifact.GetNativeSource().GetOriginalEventSeq() <= request.OriginalEventSeq ||
					artifact.GetNativeSource().GetAttemptId() != config.AttemptID || artifact.ToolSource != nil ||
					artifact.ToolCallId != "" {
					t.Fatal("late retry replaced its original attempt/event or invented dispatch", artifact)
				}
				if _, err := resolveNativeArtifactSourceTx(f.db, config.ActorID, config.ConversationID, artifact); err != nil {
					t.Fatal("late captured original is unreadable", err)
				}
				actual := storage.files[artifact.Locator.StationObjectRef]
				if !bytes.Equal(actual, []byte("# original late capture\n")) {
					t.Fatal("late capture did not retain exact original bytes")
				}
			}
			var events []persistence.TurnEvent
			f.db.Where("turn_id = ? AND event_type = ?", config.TurnID, "external_activity").
				Order("event_seq ASC").Find(&events)
			if len(events) != 2 || events[0].Payload != initialPayload {
				t.Fatal("late retry rewrote the producing failure or duplicated capture events")
			}
			var last TurnEvent
			var captured externalruntime.Activity
			if json.Unmarshal([]byte(events[1].Payload), &last) != nil ||
				json.Unmarshal([]byte(last.Result), &captured) != nil ||
				len(captured.NativeItem.Outputs[0].Body) != 0 {
				t.Fatal("late capture kept another body store")
			}
			for _, table := range []any{&persistence.ToolCall{}, &persistence.ToolDispatchOutbox{}, &persistence.ToolContinuation{}} {
				var count int64
				f.db.Model(table).Count(&count)
				if count != 0 {
					t.Fatal("late capture created another execution", table, count)
				}
			}
			result, err := turns.RetryNativeArtifactCapture(context.Background(), config.ActorID, request)
			if err != nil {
				t.Fatal(err)
			}
			f.db.Model(&persistence.TurnEvent{}).Where("turn_id = ? AND event_seq = ?", config.TurnID, request.OriginalEventSeq).
				Update("payload", "{}")
			if _, err := resolveNativeArtifactSourceTx(f.db, config.ActorID, config.ConversationID, result.Artifacts[0]); err == nil {
				t.Fatal("late artifact read accepted a missing producing-event identity")
			}
		})
	}
}

func TestNativeArtifactLateRetryRefusesChangedOriginalAndAuthority(t *testing.T) {
	for _, mutation := range []string{"bytes", "actor", "location", "configuration", "event", "active_turn"} {
		t.Run(mutation, func(t *testing.T) {
			f, turns, config, storage, request, project, initialPayload := seedLateNativeCapture(t, true)
			actor := config.ActorID
			switch mutation {
			case "bytes":
				if err := os.WriteFile(filepath.Join(project, "original.md"), []byte("replacement"), 0600); err != nil {
					t.Fatal(err)
				}
			case "actor":
				actor = "foreign-actor"
			case "location":
				f.db.Model(&persistence.TurnAttempt{}).Where("id = ?", config.AttemptID).
					Update("native_execution_location_hash", "changed")
			case "configuration":
				f.db.Model(&persistence.AgentProvider{}).Where("id = ?", config.ExecutionSelection.RecordId).
					Update("enabled", false)
			case "event":
				var event TurnEvent
				var activity externalruntime.Activity
				_ = json.Unmarshal([]byte(initialPayload), &event)
				_ = json.Unmarshal([]byte(event.Result), &activity)
				activity.ID = "changed"
				body, _ := json.Marshal(activity)
				event.Result = string(body)
				payload, _ := json.Marshal(event)
				f.db.Model(&persistence.TurnEvent{}).Where("event_seq = ? AND turn_id = ?", request.OriginalEventSeq, config.TurnID).
					Update("payload", string(payload))
			case "active_turn":
				f.db.Model(&persistence.AgentTurn{}).Where("id = ?", config.TurnID).Update("status", "running")
			}
			if _, err := turns.RetryNativeArtifactCapture(context.Background(), actor, request); err == nil {
				t.Fatal("late recapture accepted changed authority or material")
			}
			var count int64
			f.db.Model(&persistence.TurnArtifact{}).Count(&count)
			if count != 0 || storage.saves != 0 {
				t.Fatal("refused recapture published an original")
			}
		})
	}
}
