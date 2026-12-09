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
)

// An invocation of the original Skill owner, never a separate command store.
type skillToolMutation struct {
	meta            *domain.ToolCallMeta
	name            string
	raw             json.RawMessage
	expectedVersion int
	claim           persistence.ToolCall
	result          *domain.ToolResult
	replayed        bool
}

func (m *skillToolMutation) check(tx *gorm.DB) error {
	if m == nil {
		return nil
	}
	if err := approvedAgentToolGuard(m.meta, m.name, m.raw)(tx); err != nil {
		return err
	}
	var current persistence.ToolCall
	if err := tx.Where("actor_id = ? AND tool_call_id = ?", m.meta.ActorID, m.meta.ToolCallID).
		First(&current).Error; err != nil {
		return err
	}
	if current.ExecutionClaimID == "" || current.FencingToken == 0 || current.PayloadHash == "" {
		return invalidToolState("Skill mutation requires the original Station execution claim")
	}
	if m.claim.ID != "" && (current.ExecutionClaimID != m.claim.ExecutionClaimID ||
		current.FencingToken != m.claim.FencingToken || current.PayloadHash != m.claim.PayloadHash) {
		return invalidToolState("Skill mutation execution claim changed")
	}
	// ResolveSkillLibrary rechecks ownership on this same transaction.
	svc := &SkillService{db: tx}
	if _, _, err := svc.ResolveSkillLibrary(tx.Statement.Context, m.meta.ActorID,
		m.meta.AgentID, model.SkillLibraryScope_SKILL_LIBRARY_SCOPE_AGENT_PRIVATE); err != nil {
		return err
	}
	identity, ok := tx.Statement.Context.Value(skillLibraryContextKey{}).(skillLibraryIdentity)
	if !ok || identity.ownerPtid != m.meta.ActorID {
		return invalidToolState("Skill mutation library identity is unavailable")
	}
	if identity.scope == skillLibraryPrivate {
		if err := svc.requireSkillAgentOwner(tx.Statement.Context, m.meta.ActorID, identity.sourceID); err != nil {
			return err
		}
	}
	m.claim = current
	return nil
}

func (m *skillToolMutation) preflight(ctx context.Context, db *gorm.DB) (bool, error) {
	if m == nil {
		return false, nil
	}
	err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		_, err := m.begin(tx)
		return err
	})
	return m.result != nil, err
}

// Check again after acquiring the write transaction: a concurrent delivery may
// have committed the receipt after preflight. Never republish that old effect.
func (m *skillToolMutation) begin(tx *gorm.DB) (bool, error) {
	if m == nil {
		return false, nil
	}
	if err := m.check(tx); err != nil {
		return false, err
	}
	if m.claim.StationReceiptStatus == "" {
		return false, nil
	}
	expected := stationToolReceipt(&m.claim, string(m.claim.StationReceiptResult), nil)
	if m.claim.StationReceiptStatus != expected.status ||
		m.claim.StationReceiptCommittedAt == nil ||
		m.claim.StationReceiptPayloadHash != expected.payloadHash ||
		m.claim.StationReceiptErrorCode != "" {
		return false, invalidToolState("original Skill mutation receipt is unavailable or inconsistent")
	}
	if len(m.claim.StationReceiptResult) > maxManagementToolResultBytes {
		return false, capabilityInvalid("original Skill receipt exceeds the output bound")
	}
	m.result = &domain.ToolResult{Content: string(m.claim.StationReceiptResult)}
	m.replayed = true
	return true, nil
}

func (m *skillToolMutation) observed(row *persistence.Skill) error {
	if m != nil && (row == nil || row.Version != m.expectedVersion) {
		return capabilityConflict("Skill version changed; read the original Skill again")
	}
	return nil
}

func (m *skillToolMutation) commit(
	ctx context.Context, tx *gorm.DB, svc *SkillService, manifest *domain.SkillManifest, scan *domain.ScanResult, deleted bool,
) error {
	if m == nil {
		return nil
	}
	if err := m.check(tx); err != nil {
		return err
	}
	result, err := skillManagementResult(ctx, tx, svc, manifest, scan, deleted)
	if err != nil {
		return err
	}
	receipt := stationToolReceipt(&m.claim, result.Content, nil)
	if m.claim.StationReceiptStatus != "" && !bytes.Equal(m.claim.StationReceiptResult, receipt.boundedResult) {
		return idempotencyToolError("Skill mutation already has a different original receipt")
	}
	if err := recordStationToolExecutionReceiptTx(tx, &m.claim, receipt, time.Now().UTC()); err != nil {
		return err
	}
	m.result = result
	return nil
}

func skillManagementResult(
	ctx context.Context, db *gorm.DB, svc *SkillService, manifest *domain.SkillManifest, scan *domain.ScanResult, deleted bool,
) (*domain.ToolResult, error) {
	original := SkillManifestModel(manifest)
	if manifest != nil && !deleted {
		var err error
		original.Resources, err = listSkillResources(ctx, db, manifest.SkillID, manifest.Version)
		if err != nil {
			return nil, err
		}
		original.Enabled = svc.skillBindingEnabled(ctx, db, &persistence.Skill{
			ID: manifest.SkillID, AgentID: manifest.AgentID, Version: manifest.Version,
		})
	}
	response, err := agentToolResult(&model.UpdateSkillResponse{
		Skill: original, ScanResult: SkillScanResultModel(scan), Success: true,
	})
	if err != nil {
		return nil, err
	}
	if deleted {
		var payload map[string]json.RawMessage
		if err := json.Unmarshal([]byte(response.Content), &payload); err != nil {
			return nil, err
		}
		payload["deleted"] = json.RawMessage("true")
		output, err := json.Marshal(payload)
		if err != nil {
			return nil, err
		}
		response.Content = string(output)
	}
	if len(response.Content) > maxManagementToolResultBytes {
		return nil, capabilityInvalid("Skill result exceeds 256 KiB; use the original resource viewer")
	}
	return response, nil
}
