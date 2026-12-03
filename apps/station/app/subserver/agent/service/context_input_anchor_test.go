package service

import (
	"context"
	"encoding/json"
	"reflect"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
)

func TestContextInputAnchorOrdinaryHistory(t *testing.T) {
	s, db, config := contextWindowFixture(t)
	s.contextWindowsEnabled = false
	config.ContextBranchHeadID = "m6"
	original, err := s.loadMessages(context.Background(), config.ConversationID)
	if err != nil {
		t.Fatal(err)
	}
	want := projectMessageBranch(original, config.ContextBranchHeadID)
	got, err := s.loadTurnContextMessages(context.Background(), config)
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("ordinary history changed: err=%v got=%+v", err, got)
	}
	var turn persistence.AgentTurn
	if err := db.First(&turn, "id = ?", config.TurnID).Error; err != nil {
		t.Fatal(err)
	}
	if !turn.ContextInputAnchored || turn.ContextInputHeadID != "m7" || turn.ContextInputBranchID != "" {
		t.Fatalf("ordinary input has no original anchor: %+v", turn)
	}
	if err := db.Model(&persistence.Conversation{}).Where("id = ?", config.ConversationID).
		Update("active_branch_message_id", "m0").Error; err != nil {
		t.Fatal(err)
	}
	got, err = s.loadTurnContextMessages(context.Background(), config)
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("page head changed ordinary input: err=%v got=%+v", err, got)
	}
	var windows int64
	if err := db.Model(&persistence.ContextWindow{}).Count(&windows).Error; err != nil || windows != 0 ||
		config.contextWindowInput != nil {
		t.Fatalf("ordinary input enabled windows: err=%v count=%d", err, windows)
	}
}

func TestContextInputAnchorOrdinaryHistoryRejectsUnownedOrContradictoryInput(t *testing.T) {
	for _, test := range []string{"actor", "agent", "deleted", "branch"} {
		t.Run(test, func(t *testing.T) {
			s, db, config := contextWindowFixture(t)
			s.contextWindowsEnabled = false
			switch test {
			case "actor":
				config.ActorID = "ptid:person:other"
			case "agent":
				config.AgentID = "other-agent"
			case "deleted":
				if err := db.Model(&persistence.Conversation{}).Where("id = ?", config.ConversationID).
					Update("status", "deleted").Error; err != nil {
					t.Fatal(err)
				}
			case "branch":
				config.ContextBranchHeadID = "m8"
			}
			if _, err := s.loadTurnContextMessages(context.Background(), config); err == nil {
				t.Fatal("invalid ordinary input supplied execution history")
			}
			var turn persistence.AgentTurn
			if err := db.First(&turn, "id = ?", config.TurnID).Error; err != nil {
				t.Fatal(err)
			}
			if turn.ContextInputAnchored {
				t.Fatal("failed input persisted an anchor")
			}
		})
	}
}

func TestContextInputAnchorOrdinaryHistoryAdmitsProcessExit(t *testing.T) {
	f := newProcessFixture(t)
	// Start with the production state before the original context reader runs.
	if err := f.db.Model(&f.origin).Updates(map[string]interface{}{
		"status": "running", "context_input_anchored": false,
		"context_input_head_id": "", "context_input_branch_id": "",
	}).Error; err != nil {
		t.Fatal(err)
	}
	body, branch := "start the original process", "original-branch"
	message := persistence.AgentMessage{
		ID: "original-input", ConversationID: f.origin.ConversationID, TurnID: &f.origin.ID,
		Role: "user", Content: &body, Status: "completed", Seq: 1, BranchID: &branch,
		CreatedAt: f.now, UpdatedAt: f.now,
	}
	if err := f.db.Create(&message).Error; err != nil {
		t.Fatal(err)
	}
	s := &TurnService{}
	config := &TurnConfig{
		TurnID: f.origin.ID, ConversationID: f.origin.ConversationID,
		AgentID: f.origin.AgentID, ActorID: f.actorID,
		RuntimeKind: model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL,
	}
	messages, err := s.loadTurnContextMessages(context.Background(), config)
	if err != nil || len(messages) != 1 || messages[0].MessageID != message.ID {
		t.Fatalf("original execution input: err=%v messages=%+v", err, messages)
	}
	if err := f.db.Model(&f.origin).Update("status", "completed").Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.First(&f.origin, "id = ?", f.origin.ID).Error; err != nil {
		t.Fatal(err)
	}
	control := f.observe(t, f.exit())
	if control.NotificationDisposition != "admitted" {
		t.Fatalf("exit suppressed after original input read: %+v origin=%+v", control, f.origin)
	}
	var entry persistence.TurnQueueEntry
	if err := f.db.First(&entry).Error; err != nil {
		t.Fatal(err)
	}
	var follow persistence.AgentTurn
	if err := f.db.First(&follow, "id = ?", entry.AdmittedTurnID).Error; err != nil {
		t.Fatal(err)
	}
	var source model.TerminalProcessSource
	if err := proto.Unmarshal(follow.ProcessSource, &source); err != nil {
		t.Fatal(err)
	}
	if follow.ID == f.origin.ID || follow.UserInput != nil || !follow.ContextInputAnchored ||
		follow.ContextInputHeadID != message.ID || follow.ContextInputBranchID != branch ||
		source.OriginContextHeadId != message.ID || source.OriginContextBranchId != branch {
		t.Fatalf("fresh Turn replaced original input authority: %+v source=%+v", follow, &source)
	}
}

func TestContextInputProcessSourceRetainsOriginalToolPairs(t *testing.T) {
	for _, windows := range []bool{false, true} {
		name := "ordinary"
		if windows {
			name = "windows"
		}
		t.Run(name, func(t *testing.T) {
			f := newProcessFixture(t)
			if err := f.db.AutoMigrate(&persistence.ContextWindow{}); err != nil {
				t.Fatal(err)
			}
			input, branch := "original-context", "original-branch"
			started, waiting := "", "Waiting for original process exit"
			result := string(f.result.BoundedResult)
			callJSON, _ := json.Marshal([]map[string]interface{}{{
				"id": f.identity.ToolCallId, "type": "function",
				"function": map[string]string{"name": "local_process_start", "arguments": `{}`},
			}})
			metadata, _ := json.Marshal(map[string]string{"tool_call_id": f.identity.ToolCallId})
			rows := []persistence.AgentMessage{
				{ID: input, Role: "user", Content: stringPointerValue("start once, then read on exit"), Seq: 1},
				{ID: "original-start", Role: "assistant", Content: &started, ToolCallsJSON: callJSON,
					ParentMessageID: &input, Seq: 2},
				{ID: f.result.MessageID, Role: "tool", Content: &result, MetadataJSON: metadata, Seq: 3},
				{ID: "original-waiting", Role: "assistant", Content: &waiting,
					ParentMessageID: stringPointerValue("original-start"), Seq: 4},
			}
			for i := range rows {
				rows[i].ConversationID, rows[i].TurnID = f.origin.ConversationID, &f.origin.ID
				rows[i].BranchID, rows[i].Status = &branch, "completed"
				rows[i].CreatedAt, rows[i].UpdatedAt = f.now, f.now
				if err := f.db.Create(&rows[i]).Error; err != nil {
					t.Fatal(err)
				}
			}
			if control := f.observe(t, f.exit()); control.NotificationDisposition != "admitted" {
				t.Fatal("original process source was not admitted")
			}
			var entry persistence.TurnQueueEntry
			if err := f.db.First(&entry).Error; err != nil {
				t.Fatal(err)
			}
			var request model.ExecuteTurnRequest
			if err := proto.Unmarshal(entry.RequestPayload, &request); err != nil {
				t.Fatal(err)
			}
			svc := &TurnService{contextWindowsEnabled: windows}
			config, err := svc.queuedTurnConfig(f.actorID, &request, entry.AdmittedTurnID)
			if err != nil {
				t.Fatal(err)
			}
			config.RuntimeKind = model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL
			current := persistence.AgentMessage{
				ID: "current-assistant", ConversationID: f.origin.ConversationID, TurnID: &config.TurnID,
				Role: "assistant", Content: stringPointerValue("reading original output"),
				Status: "pending", BranchID: &branch, ParentMessageID: &input,
				Seq: 5, CreatedAt: f.now, UpdatedAt: f.now,
			}
			if err := f.db.Create(&current).Error; err != nil {
				t.Fatal(err)
			}
			foreign := persistence.AgentMessage{
				ID: "unrelated-input", ConversationID: f.origin.ConversationID,
				TurnID: stringPointerValue("unrelated-turn"), Role: "user",
				Content: stringPointerValue("do not join this task"), Status: "completed",
				BranchID: stringPointerValue("other-branch"), Seq: 6, CreatedAt: f.now, UpdatedAt: f.now,
			}
			if err := f.db.Create(&foreign).Error; err != nil {
				t.Fatal(err)
			}
			messages, err := svc.loadTurnContextMessages(context.Background(), config)
			if err != nil {
				t.Fatal(err)
			}
			var ids []string
			for _, message := range messages {
				ids = append(ids, message.MessageID)
			}
			want := []string{input, "original-start", f.result.MessageID, "original-waiting", current.ID}
			if !reflect.DeepEqual(ids, want) || messages[2].Content != result {
				t.Fatalf("process input lost completed source or current rows: ids=%v want=%v", ids, want)
			}
		})
	}
}
