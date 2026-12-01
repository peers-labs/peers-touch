package service

import (
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"gorm.io/gorm"
)

// An unexecuted queue cancellation has no execution event or attempt. Verify
// its original queue binding before projecting the durable Turn terminal state.
// Missing terminal events on executed Turns must still obey the replay fence.
func isEventlessQueuedCancellation(
	db *gorm.DB,
	turn *persistence.AgentTurn,
	fence *TurnEventReplayFence,
	eventCount int64,
) (bool, error) {
	if fence != nil || eventCount != 0 || turn.Status != string(domain.TurnStatusCancelled) ||
		turn.EndedAt == nil || turn.DispatchFencedAt != nil || turn.ToolIterations != 0 ||
		turn.ProviderAttemptCount != 0 || turn.ProviderContinuationCount != 0 ||
		turn.ProviderRetryCount != 0 || turn.ProviderAuxiliaryCount != 0 {
		return false, nil
	}
	var count int64
	err := db.Model(&persistence.TurnQueueEntry{}).
		Where("conversation_id = ? AND admitted_turn_id = ? AND status = ? AND cancelled_at IS NOT NULL",
			turn.ConversationID, turn.ID, queueStatusCancelled).
		Where("NOT EXISTS (SELECT 1 FROM agent_turn_attempts WHERE turn_id = ?)", turn.ID).
		Where("NOT EXISTS (SELECT 1 FROM agent_tool_calls WHERE turn_id = ?)", turn.ID).
		Count(&count).Error
	return count == 1, err
}
