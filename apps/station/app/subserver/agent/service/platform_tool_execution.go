package service

import (
	"context"
	"encoding/json"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func stationResourceCommandKey(actorPTID, toolCallID string) string {
	return "tool:" + hashString(actorPTID+"\x00"+toolCallID)
}

// The original ToolDispatch remains the executor/continuation owner. This
// handoff verifies its prepared claim and records its resource readback.
// Each independently stored resource must own idempotency for the supplied key.
func executeOriginalPlatformTool(
	ctx context.Context, db *gorm.DB, meta *domain.ToolCallMeta, name string, raw json.RawMessage,
	effect func(context.Context, string) (*domain.ToolResult, error),
) (*domain.ToolResult, error) {
	if db == nil || effect == nil {
		return nil, invalidToolState("original platform capability is unavailable")
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	var result *domain.ToolResult
	err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		guard := approvedAgentToolGuard(meta, name, raw)
		if err := guard(tx); err != nil {
			return err
		}
		if _, err := getOwnedAgentWithDB(ctx, tx.Clauses(clause.Locking{Strength: "UPDATE"}),
			meta.ActorID, meta.AgentID); err != nil {
			return err
		}
		var claim persistence.ToolCall
		if err := tx.Where("actor_id = ? AND tool_call_id = ?", meta.ActorID, meta.ToolCallID).First(&claim).Error; err != nil {
			return err
		}
		key := stationResourceCommandKey(meta.ActorID, meta.ToolCallID)
		if claim.ExecutionClaimID == "" || claim.FencingToken == 0 || claim.PayloadHash == "" ||
			claim.ExternalIdempotencyKey != key ||
			claim.ReplayPolicy != int32(model.ClientExecutionReplayPolicy_CLIENT_EXECUTION_REPLAY_POLICY_WITH_EXTERNAL_IDEMPOTENCY) {
			return invalidToolState("platform mutation requires the original idempotent execution claim")
		}
		if claim.StationReceiptStatus != "" {
			expected := stationToolReceipt(&claim, string(claim.StationReceiptResult), nil)
			if claim.StationReceiptStatus != expected.status || claim.StationReceiptCommittedAt == nil ||
				claim.StationReceiptPayloadHash != expected.payloadHash || claim.StationReceiptErrorCode != "" ||
				len(claim.StationReceiptResult) > maxManagementToolResultBytes {
				return invalidToolState("original platform execution receipt is inconsistent")
			}
			result = &domain.ToolResult{Content: string(claim.StationReceiptResult)}
			return nil
		}
		var err error
		result, err = effect(ctx, key)
		if err != nil {
			return err
		}
		if result == nil || result.IsError || len(result.Content) > maxManagementToolResultBytes || !json.Valid([]byte(result.Content)) {
			return invalidToolState("original platform mutation readback is invalid")
		}
		if err := guard(tx); err != nil {
			return err
		}
		return recordStationToolExecutionReceiptTx(tx, &claim, stationToolReceipt(&claim, result.Content, nil), time.Now().UTC())
	})
	return result, err
}
