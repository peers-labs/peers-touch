package service

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestBuildChatTaskCheckpointStateJSONWritesReadableMaterializedProjection(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:chat_checkpoint_state?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.Exec(`CREATE TABLE agent_task_events (
		id text PRIMARY KEY,
		task_id text NOT NULL,
		step_id text,
		turn_id text,
		event_seq integer NOT NULL,
		event_type integer NOT NULL,
		payload text,
		created_at datetime NOT NULL
	)`).Error; err != nil {
		t.Fatalf("create task events table: %v", err)
	}
	now := time.Date(2026, 7, 1, 12, 40, 0, 0, time.UTC)
	records := []persistence.TaskEvent{
		{
			ID:        "evt_artifact_1",
			TaskID:    "chat_checkpoint",
			EventSeq:  1,
			EventType: int32(model.TaskEventType_TASK_EVENT_TYPE_TURN_EVENT),
			Payload:   `{"block_kind":"artifact","artifact_id":"art_1","name":"checkpoint.md","kind":"markdown","markdown":"# checkpoint"}`,
			CreatedAt: now,
		},
		{
			ID:        "evt_gate_1",
			TaskID:    "chat_checkpoint",
			EventSeq:  2,
			EventType: int32(model.TaskEventType_TASK_EVENT_TYPE_TURN_EVENT),
			Payload:   `{"block_kind":"gate_result","gate_id":"gate_1","name":"GoalKeeper","status":"passed","summary":"ok"}`,
			CreatedAt: now.Add(time.Second),
		},
		{
			ID:        "evt_artifact_2",
			TaskID:    "chat_checkpoint",
			EventSeq:  3,
			EventType: int32(model.TaskEventType_TASK_EVENT_TYPE_TURN_EVENT),
			Payload:   `{"block_kind":"artifact","artifact_id":"art_2","name":"after-checkpoint.md","kind":"markdown"}`,
			CreatedAt: now.Add(2 * time.Second),
		},
	}
	if err := db.Create(&records).Error; err != nil {
		t.Fatalf("create task events: %v", err)
	}

	stateJSON, err := buildChatTaskCheckpointStateJSONTx(db, "chat_checkpoint", 2)
	if err != nil {
		t.Fatalf("build checkpoint state: %v", err)
	}
	var state chatCheckpointState
	if err := json.Unmarshal([]byte(stateJSON), &state); err != nil {
		t.Fatalf("unmarshal checkpoint state: %v\n%s", err, stateJSON)
	}
	materialized := state.ChatCheckpoint
	if materialized.TaskID != "chat_checkpoint" {
		t.Fatalf("unexpected materialized task id: %q", materialized.TaskID)
	}
	if materialized.Context == nil || len(materialized.Streams) == 0 ||
		len(materialized.Artifacts) == 0 || len(materialized.Gates) == 0 {
		t.Fatalf("expected materialized projection sections, got %+v", materialized)
	}
	if len(materialized.Artifacts) != 1 || materialized.Artifacts[0].ID != "art_1" {
		t.Fatalf("expected only events at/before checkpoint to be folded into artifacts, got %+v", materialized.Artifacts)
	}
	if len(materialized.Gates) != 1 || materialized.Gates[0].ID != "gate_1" {
		t.Fatalf("expected gate folded into checkpoint state, got %+v", materialized.Gates)
	}
	for _, artifact := range materialized.Artifacts {
		if artifact.ID == "art_2" {
			t.Fatalf("post-checkpoint event leaked into checkpoint state: %+v", materialized.Artifacts)
		}
	}
}
