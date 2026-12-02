package service

import (
	"encoding/json"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"gorm.io/gorm"
)

// A settled receipt cannot authorize another side effect. Resolve the current
// device declaration against the original scope, retaining the admitted
// readiness snapshot. The dispatch transaction repeats this check before B.
func resolveContinuationCapabilitySession(
	db *gorm.DB,
	actorID, agentID, turnID, attemptID, admittedSessionID string,
	now time.Time,
) (string, error) {
	authority := &ToolDispatchService{now: func() time.Time { return now }}
	var original persistence.ClientCapabilityLease
	if err := db.Where("actor_id = ? AND session_id = ?", actorID, admittedSessionID).
		First(&original).Error; err != nil {
		return "", capabilityStateError("original continuation capability lease is unavailable", err)
	}
	captured, err := authority.queuedCapabilityScope(db, &original)
	if err != nil {
		return "", err
	}
	encoded, err := json.Marshal(captured)
	if err != nil {
		return "", capabilityInternal("encode continuation capability scope", err)
	}
	selected, err := authority.ResolveQueuedCapabilityAuthority(db, actorID, admittedSessionID, encoded)
	if err != nil {
		return "", err
	}
	if selected == admittedSessionID {
		return selected, nil
	}

	// Rebinding is restricted to a fully successful original ToolBatch. A
	// PREPARED or unknown result stays with the existing receipt protocol.
	var batch persistence.ToolBatch
	if err := db.Where(
		"actor_id = ? AND agent_id = ? AND turn_id = ? AND attempt_id = ?",
		actorID, agentID, turnID, attemptID,
	).Order("iteration DESC, created_at DESC").First(&batch).Error; err != nil {
		return "", capabilityStateError("continuation has no original tool batch", err)
	}
	if batch.Status != persistence.ToolBatchStatusReadyForContinuation || batch.ExpectedCallCount == 0 {
		return "", capabilityStateError("original continuation tool batch is not settled", nil)
	}
	var successful int64
	if err := db.Model(&persistence.ToolCall{}).Where(
		"actor_id = ? AND tool_batch_id = ? AND status = ? AND result_persisted = ?",
		actorID, batch.ID, persistence.ToolCallStatusSucceeded, true,
	).Count(&successful).Error; err != nil {
		return "", capabilityInternal("verify settled continuation results", err)
	}
	if successful != int64(batch.ExpectedCallCount) {
		return "", capabilityStateError("continuation requires every original tool result to be known and successful", nil)
	}
	return selected, nil
}
