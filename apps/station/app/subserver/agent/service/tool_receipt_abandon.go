package service

import (
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const unknownReceiptAbandoned = "unknown_receipt_abandoned"

// The caller holds the original Turn lock and has verified its terminal state
// and authenticated owner. Ending receipt handling does not resolve the
// physical outcome or change any original attempt, message or receipt bytes.
func (s *ToolDispatchService) abandonUnknownToolReceiptsTx(
	tx *gorm.DB, ptid, turnID string, now time.Time,
) (bool, error) {
	var calls []persistence.ToolCall
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("actor_id = ? AND turn_id = ? AND status = ? AND result_persisted = ?",
			ptid, turnID, persistence.ToolCallStatusUnknownSideEffect, false).
		Order("id").Find(&calls).Error; err != nil {
		return false, internalToolError("load original unknown receipts", err)
	}
	if len(calls) == 0 {
		return false, nil
	}
	for _, call := range calls {
		if call.UnknownReceiptAbandonedAt != nil {
			continue
		}
		if err := tx.Model(&persistence.ToolCall{}).
			Where("id = ? AND unknown_receipt_abandoned_at IS NULL", call.ID).
			Updates(map[string]interface{}{
				"unknown_receipt_abandoned_at": now, "updated_at": now,
			}).Error; err != nil {
			return false, internalToolError("record unknown receipt owner decision", err)
		}
		if err := tx.Model(&persistence.ReceiptRecoveryCredential{}).
			Where("actor_id = ? AND tool_call_id = ? AND invalidated_at IS NULL", ptid, call.ToolCallID).
			Update("invalidated_at", now).Error; err != nil {
			return false, internalToolError("close abandoned receipt recovery", err)
		}
		if err := tx.Model(&persistence.ToolDispatchOutbox{}).
			Where("actor_id = ? AND tool_call_id = ? AND acknowledged_at IS NULL", ptid, call.ToolCallID).
			Update("acknowledged_at", now).Error; err != nil {
			return false, internalToolError("close abandoned receipt dispatch", err)
		}
		if err := blockToolBatchTx(tx, call.ToolBatchID, now); err != nil {
			return false, err
		}
		if err := tx.Model(&persistence.ToolContinuation{}).
			Where("turn_id = ? AND tool_batch_id = ? AND status IN ?", turnID, call.ToolBatchID, []string{
				persistence.ToolContinuationStatusReady,
				persistence.ToolContinuationStatusClaimed,
				persistence.ToolContinuationStatusReconciliationRequired,
			}).Updates(map[string]interface{}{
			"status":           persistence.ToolContinuationStatusCompleted,
			"lease_expires_at": now, "completed_at": now, "updated_at": now,
		}).Error; err != nil {
			return false, internalToolError("close abandoned receipt continuation", err)
		}
	}
	return true, nil
}
