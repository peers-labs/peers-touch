package persistence

import (
	"path/filepath"
	"testing"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestToolBatchConsumerIterationMigrationRetainsOriginalRowsAndReplay(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "tool-batches.sqlite")), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`CREATE TABLE agent_tool_batches (
		id TEXT PRIMARY KEY, turn_id TEXT NOT NULL, attempt_id TEXT NOT NULL, iteration INTEGER NOT NULL
	)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`CREATE UNIQUE INDEX idx_tool_batch_identity
		ON agent_tool_batches(turn_id, attempt_id, iteration)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`INSERT INTO agent_tool_batches VALUES ('original', 'turn', 'attempt', 1)`).Error; err != nil {
		t.Fatal(err)
	}
	for pass := 0; pass < 2; pass++ {
		if err := MigrateFencedClientExecution(db); err != nil {
			t.Fatal(err)
		}
	}
	if db.Migrator().HasIndex(&ToolBatch{}, "idx_tool_batch_identity") ||
		!db.Migrator().HasIndex(&ToolBatch{}, "idx_tool_batch_consumer_action_iteration") {
		t.Fatal("original initialization retained the superseded index")
	}
	var original struct {
		ID, ResultConsumer string
		Iteration          uint32
	}
	if err := db.Table("agent_tool_batches").Where("id = ?", "original").First(&original).Error; err != nil ||
		original.ID != "original" || original.Iteration != 1 || original.ResultConsumer != "" {
		t.Fatal("migration changed original batch identity", original, err)
	}
	if err := db.Exec(`INSERT INTO agent_tool_batches
		(id, turn_id, attempt_id, iteration, result_consumer)
		VALUES ('hook', 'turn', 'attempt', 1, 'hook')`).Error; err != nil {
		t.Fatal("Hook occupied the original foreground step", err)
	}
	if err := db.Exec(`INSERT INTO agent_tool_batches
		(id, turn_id, attempt_id, iteration, result_consumer)
		VALUES ('duplicate', 'turn', 'attempt', 1, '')`).Error; err == nil {
		t.Fatal("same-consumer replay admitted a second batch")
	}
	for _, action := range []string{"first", "second"} {
		if err := db.Exec(`INSERT INTO agent_tool_batches
			(id, turn_id, attempt_id, iteration, result_consumer, hook_run_id)
			VALUES (?, '', '', 1, 'hook', ?)`, action, action).Error; err != nil {
			t.Fatal("turnless original actions collided", err)
		}
	}
	if err := db.Exec(`INSERT INTO agent_tool_batches
		(id, turn_id, attempt_id, iteration, result_consumer, hook_run_id)
		VALUES ('replay', '', '', 1, 'hook', 'first')`).Error; err == nil {
		t.Fatal("same original session action acquired another batch")
	}
}

func TestToolResultPrivateHookHasNoChatMessageAndKeepsUniqueActualLink(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "hook-receipts.sqlite")), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&ToolResult{}); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"first-private", "second-private"} {
		if err := db.Create(&ToolResult{ID: id, ToolCallID: id}).Error; err != nil {
			t.Fatal("private Hook receipt required a fake chat message", err)
		}
	}
	if err := db.Create(&ToolResult{ID: "chat-first", ToolCallID: "chat-first", MessageID: "actual-message"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&ToolResult{ID: "chat-duplicate", ToolCallID: "chat-duplicate", MessageID: "actual-message"}).Error; err == nil {
		t.Fatal("ordinary receipts lost actual message uniqueness")
	}
}
