package service

import (
	"bytes"
	"context"
	"encoding/json"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Carries an approved invocation into the original Memory write transaction.
type memoryToolMutation struct {
	meta          *domain.ToolCallMeta
	name          string
	raw           json.RawMessage
	agentID       string
	expectedState string
	claim         persistence.ToolCall
	result        *domain.ToolResult
}

func (m *memoryToolMutation) check(tx *gorm.DB) error {
	if err := approvedAgentToolGuard(m.meta, m.name, m.raw)(tx); err != nil {
		return err
	}
	var current persistence.ToolCall
	if err := tx.Where("actor_id = ? AND tool_call_id = ?", m.meta.ActorID, m.meta.ToolCallID).
		First(&current).Error; err != nil {
		return err
	}
	if current.ExecutionClaimID == "" || current.FencingToken == 0 || current.PayloadHash == "" {
		return invalidToolState("Memory mutation requires the original Station execution claim")
	}
	if m.claim.ID != "" && (current.ExecutionClaimID != m.claim.ExecutionClaimID ||
		current.FencingToken != m.claim.FencingToken || current.PayloadHash != m.claim.PayloadHash) {
		return invalidToolState("Memory execution claim changed")
	}
	if _, err := getOwnedAgentWithDB(tx.Statement.Context, tx.Clauses(clause.Locking{Strength: "UPDATE"}),
		m.meta.ActorID, m.agentID); err != nil {
		return err
	}
	m.claim = current
	return nil
}

func (m *memoryToolMutation) begin(tx *gorm.DB) (bool, error) {
	if err := m.check(tx); err != nil {
		return false, err
	}
	if m.claim.StationReceiptStatus == "" {
		return false, nil
	}
	receipt := stationToolReceipt(&m.claim, string(m.claim.StationReceiptResult), nil)
	if m.claim.StationReceiptStatus != receipt.status || m.claim.StationReceiptCommittedAt == nil ||
		m.claim.StationReceiptPayloadHash != receipt.payloadHash || m.claim.StationReceiptErrorCode != "" {
		return false, invalidToolState("original Memory receipt is unavailable or inconsistent")
	}
	if len(m.claim.StationReceiptResult) > maxManagementToolResultBytes {
		return false, capabilityInvalid("original Memory receipt exceeds the output bound")
	}
	m.result = &domain.ToolResult{Content: string(m.claim.StationReceiptResult)}
	return true, nil
}

func (m *memoryToolMutation) observed(row *persistence.Memory) error {
	if m == nil {
		return nil
	}
	item := memoryRowToDomain(*row)
	state, err := memoryObservedState(&item)
	if err != nil {
		return err
	}
	if row.AgentID != m.agentID || state != m.expectedState {
		return capabilityConflict("Memory state changed; read the original Memory again")
	}
	return nil
}

func (m *memoryToolMutation) commit(tx *gorm.DB, item *domain.MemoryItem, deleted bool) error {
	if err := m.check(tx); err != nil {
		return err
	}
	result, err := memoryManagementResult(item, deleted)
	if err != nil {
		return err
	}
	receipt := stationToolReceipt(&m.claim, result.Content, nil)
	if m.claim.StationReceiptStatus != "" && !bytes.Equal(m.claim.StationReceiptResult, receipt.boundedResult) {
		return idempotencyToolError("Memory mutation already has a different original receipt")
	}
	if err := recordStationToolExecutionReceiptTx(tx, &m.claim, receipt, time.Now().UTC()); err != nil {
		return err
	}
	m.result = result
	return nil
}

// MemoryService owns both its resource write and original Station effect
// receipt. ToolDispatch remains the only result/continuation settlement owner.
func (s *MemoryService) writeMemory(
	ctx context.Context, mutation *memoryToolMutation, deleted bool,
	write func(*gorm.DB) (*domain.MemoryItem, error),
) (*domain.MemoryItem, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var item *domain.MemoryItem
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if mutation != nil {
			replayed, err := mutation.begin(tx)
			if err != nil || replayed {
				return err
			}
		}
		var err error
		item, err = write(tx)
		if err != nil {
			return err
		}
		if mutation != nil {
			return mutation.commit(tx, item, deleted)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return item, nil
}
