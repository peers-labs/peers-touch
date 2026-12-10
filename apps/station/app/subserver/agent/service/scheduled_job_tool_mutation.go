package service

import (
	"bytes"
	"context"
	"encoding/json"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Carries one original approved invocation into ScheduledJobService. The
// existing Station receipt owns replay; no scheduling command store is added.
type scheduledJobToolMutation struct {
	meta             *domain.ToolCallMeta
	name             string
	raw              json.RawMessage
	expectedRevision uint64
	claim            persistence.ToolCall
	result           *domain.ToolResult
}

func (m *scheduledJobToolMutation) check(tx *gorm.DB) error {
	if err := approvedAgentToolGuard(m.meta, m.name, m.raw)(tx); err != nil {
		return err
	}
	var current persistence.ToolCall
	if err := tx.Where("actor_id = ? AND tool_call_id = ?", m.meta.ActorID, m.meta.ToolCallID).
		First(&current).Error; err != nil {
		return err
	}
	if current.ExecutionClaimID == "" || current.FencingToken == 0 || current.PayloadHash == "" {
		return invalidToolState("schedule mutation requires the original Station execution claim")
	}
	if m.claim.ID != "" && (m.claim.ExecutionClaimID != current.ExecutionClaimID ||
		m.claim.FencingToken != current.FencingToken || m.claim.PayloadHash != current.PayloadHash) {
		return invalidToolState("schedule execution claim changed")
	}
	if _, err := getOwnedAgentWithDB(tx.Statement.Context,
		tx.Clauses(clause.Locking{Strength: "UPDATE"}), m.meta.ActorID, m.meta.AgentID); err != nil {
		return err
	}
	m.claim = current
	return nil
}

func (m *scheduledJobToolMutation) begin(tx *gorm.DB) (bool, error) {
	if err := m.check(tx); err != nil {
		return false, err
	}
	if m.claim.StationReceiptStatus == "" {
		return false, nil
	}
	expected := stationToolReceipt(&m.claim, string(m.claim.StationReceiptResult), nil)
	if m.claim.StationReceiptStatus != expected.status || m.claim.StationReceiptCommittedAt == nil ||
		m.claim.StationReceiptPayloadHash != expected.payloadHash || m.claim.StationReceiptErrorCode != "" {
		return false, invalidToolState("original schedule receipt is unavailable or inconsistent")
	}
	if len(m.claim.StationReceiptResult) > maxManagementToolResultBytes {
		return false, capabilityInvalid("original schedule receipt exceeds the output bound")
	}
	m.result = &domain.ToolResult{Content: string(m.claim.StationReceiptResult)}
	return true, nil
}

func (m *scheduledJobToolMutation) preflight(ctx context.Context, db *gorm.DB) (bool, error) {
	err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		_, err := m.begin(tx)
		return err
	})
	return m.result != nil, err
}

func (m *scheduledJobToolMutation) observed(row *persistence.ScheduledJob) error {
	if m != nil && (m.expectedRevision == 0 || row.Revision != m.expectedRevision) {
		return capabilityConflict("schedule revision changed; read the original reminder again")
	}
	return nil
}

func (m *scheduledJobToolMutation) commit(tx *gorm.DB, row *persistence.ScheduledJob, deleted bool) error {
	result, err := scheduledJobManagementResult(row, deleted)
	if err != nil {
		return err
	}
	return m.commitResult(tx, result)
}

func (m *scheduledJobToolMutation) commitResult(tx *gorm.DB, result *domain.ToolResult) error {
	if err := m.check(tx); err != nil {
		return err
	}
	receipt := stationToolReceipt(&m.claim, result.Content, nil)
	if m.claim.StationReceiptStatus != "" && !bytes.Equal(m.claim.StationReceiptResult, receipt.boundedResult) {
		return idempotencyToolError("schedule mutation already has a different original receipt")
	}
	if err := recordStationToolExecutionReceiptTx(tx, &m.claim, receipt, time.Now().UTC()); err != nil {
		return err
	}
	m.result = result
	return nil
}

func scheduledJobManagementResult(row *persistence.ScheduledJob, deleted bool) (*domain.ToolResult, error) {
	result, err := managementToolPageResult(&model.CreateScheduledJobResponse{
		Job: scheduledJobModel(row), ConversationId: row.ConversationID,
	}, 0, false)
	if err != nil || !deleted {
		return result, err
	}
	var envelope map[string]json.RawMessage
	if err := json.Unmarshal([]byte(result.Content), &envelope); err != nil {
		return nil, err
	}
	envelope["deleted"], envelope["conversationRetained"] = json.RawMessage("true"), json.RawMessage("true")
	payload, err := json.Marshal(envelope)
	if err != nil {
		return nil, err
	}
	if len(payload) > maxManagementToolResultBytes {
		return nil, capabilityInvalid("schedule readback exceeds the output bound")
	}
	return &domain.ToolResult{Content: string(payload)}, nil
}

func (s *ScheduledJobService) writeScheduledJob(
	ctx context.Context, mutation *scheduledJobToolMutation, deleted bool,
	write func(*gorm.DB) (*persistence.ScheduledJob, error),
) (*persistence.ScheduledJob, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var row *persistence.ScheduledJob
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if mutation != nil {
			replayed, err := mutation.begin(tx)
			if err != nil || replayed {
				return err
			}
		}
		row, err = write(tx)
		if err != nil {
			return err
		}
		if mutation != nil {
			return mutation.commit(tx, row, deleted)
		}
		return nil
	})
	return row, err
}
