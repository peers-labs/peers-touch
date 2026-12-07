package persistence

import (
	"fmt"

	"gorm.io/gorm"
)

// The original batch ledger owns all consumers. A Hook may execute before
// the foreground step with the same iteration, without taking that step's
// identity or weakening replay within either consumer.
func migrateToolBatchConsumerIndex(tx *gorm.DB) error {
	if !tx.Migrator().HasTable(&ToolBatch{}) {
		return nil
	}
	for _, column := range []string{"ResultConsumer", "HookRunID"} {
		if !tx.Migrator().HasColumn(&ToolBatch{}, column) {
			if err := tx.Migrator().AddColumn(&ToolBatch{}, column); err != nil {
				return fmt.Errorf("add original tool batch %s: %w", column, err)
			}
		}
	}
	if !tx.Migrator().HasIndex(&ToolBatch{}, "idx_tool_batch_consumer_action_iteration") {
		if err := tx.Migrator().CreateIndex(&ToolBatch{}, "idx_tool_batch_consumer_action_iteration"); err != nil {
			return fmt.Errorf("scope original tool batch iteration by consumer and action: %w", err)
		}
	}
	for _, index := range []string{"idx_tool_batch_identity", "idx_tool_batch_consumer_iteration"} {
		if tx.Migrator().HasIndex(&ToolBatch{}, index) {
			if err := tx.Migrator().DropIndex(&ToolBatch{}, index); err != nil {
				return fmt.Errorf("remove superseded tool batch iteration index: %w", err)
			}
		}
	}
	if tx.Migrator().HasTable(&ToolResult{}) {
		if !tx.Migrator().HasIndex(&ToolResult{}, "idx_tool_result_chat_message") {
			if err := tx.Migrator().CreateIndex(&ToolResult{}, "idx_tool_result_chat_message"); err != nil {
				return fmt.Errorf("scope tool result uniqueness to actual chat messages: %w", err)
			}
		}
		if tx.Migrator().HasIndex(&ToolResult{}, "idx_agent_tool_results_message_id") {
			if err := tx.Migrator().DropIndex(&ToolResult{}, "idx_agent_tool_results_message_id"); err != nil {
				return fmt.Errorf("remove superseded tool result message index: %w", err)
			}
		}
	}
	return nil
}
