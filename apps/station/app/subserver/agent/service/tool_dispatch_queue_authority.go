package service

import (
	"encoding/json"
	"errors"
	"reflect"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
)

// Queue authority captures scope, not a reusable credential. Only an unstarted
// Turn may select a fresh signed lease; ToolCall restart takeover remains owned
// by its existing fenced receipt protocol.
type queuedCapabilityAuthority struct {
	DeviceID           string
	DeviceSigningKeyID string
	CapabilitySetHash  string
	PlatformKind       int32
	Grants             []queuedWorkspaceGrant
}

type queuedWorkspaceGrant struct {
	CapabilityID      string
	ResourceRef       string
	PermissionGrantID string
	IntegrityHash     string
}

func (s *ToolDispatchService) CaptureQueuedCapabilityAuthority(
	tx *gorm.DB, actorID, sessionID string,
) ([]byte, error) {
	if sessionID == "" {
		return nil, nil
	}
	row, err := s.queuedLiveLease(tx, actorID, sessionID)
	if err != nil {
		return nil, err
	}
	snapshot, err := s.queuedCapabilityScope(tx, row)
	if err != nil {
		return nil, err
	}
	return json.Marshal(snapshot)
}

func (s *ToolDispatchService) ResolveQueuedCapabilityAuthority(
	tx *gorm.DB, actorID, sessionID string, captured []byte,
) (string, error) {
	if sessionID == "" {
		return "", nil
	}
	var original persistence.ClientCapabilityLease
	if err := tx.Where("actor_id = ? AND session_id = ?", actorID, sessionID).
		First(&original).Error; err != nil {
		return "", notFoundToolError("original queued capability lease", err)
	}
	if original.RevokedAt != nil && original.RevokeReason != int32(
		model.ClientCapabilityLeaseRevokeReason_CLIENT_CAPABILITY_LEASE_REVOKE_REASON_WORKER_SHUTDOWN,
	) {
		return "", invalidToolState("queued capability authority was revoked")
	}
	if len(captured) == 0 {
		// Historical queues lack an immutable workspace anchor. They can use
		// their still-live original lease, but cannot select a replacement.
		_, err := s.queuedLiveLease(tx, actorID, sessionID)
		if err != nil {
			return "", err
		}
		return sessionID, err
	}
	var expected queuedCapabilityAuthority
	if err := json.Unmarshal(captured, &expected); err != nil {
		return "", internalToolError("decode queued capability scope", err)
	}
	if expected.DeviceID != original.DeviceID ||
		expected.DeviceSigningKeyID != original.DeviceSigningKeyID ||
		expected.CapabilitySetHash != original.CapabilitySetHash ||
		expected.PlatformKind != original.PlatformKind {
		return "", invalidToolState("original queued capability scope changed")
	}
	now := s.now()
	var candidates []persistence.ClientCapabilityLease
	if err := tx.Where(
		"actor_id = ? AND device_id = ? AND revoked_at IS NULL AND expires_at > ? AND "+
			"created_at >= ? AND "+persistence.ActiveLeaseParentAuthSessionCondition,
		actorID, expected.DeviceID, now, original.CreatedAt, now,
	).Order("created_at DESC, session_id ASC").Limit(1).Find(&candidates).Error; err != nil {
		return "", internalToolError("resolve current queued capability authority", err)
	}
	// The newest device declaration supersedes its old workspace scope even
	// when the old lease has not expired. Never search backwards for a grant
	// the user has just withdrawn, or for an older key/capability declaration.
	for i := range candidates {
		candidate := &candidates[i]
		if candidate.SessionID != sessionID && len(expected.Grants) == 0 {
			continue
		}
		actual, err := s.queuedCapabilityScope(tx, candidate)
		if err != nil {
			return "", err
		}
		if reflect.DeepEqual(expected, actual) {
			return candidate.SessionID, nil
		}
	}
	return "", invalidToolState("queued device or workspace authority is unavailable")
}

func (s *ToolDispatchService) queuedLiveLease(
	tx *gorm.DB, actorID, sessionID string,
) (*persistence.ClientCapabilityLease, error) {
	now := s.now()
	var row persistence.ClientCapabilityLease
	err := tx.Where(
		"actor_id = ? AND session_id = ? AND revoked_at IS NULL AND expires_at > ? AND "+
			persistence.ActiveLeaseParentAuthSessionCondition,
		actorID, sessionID, now, now,
	).First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, invalidToolState("queued capability session is unavailable")
	}
	if err != nil {
		return nil, internalToolError("load queued capability session", err)
	}
	return &row, nil
}

func (s *ToolDispatchService) queuedCapabilityScope(
	tx *gorm.DB, lease *persistence.ClientCapabilityLease,
) (queuedCapabilityAuthority, error) {
	scope := queuedCapabilityAuthority{
		DeviceID: lease.DeviceID, DeviceSigningKeyID: lease.DeviceSigningKeyID,
		CapabilitySetHash: lease.CapabilitySetHash, PlatformKind: lease.PlatformKind,
		Grants: []queuedWorkspaceGrant{},
	}
	var grants []persistence.ClientCapabilityResourceGrant
	if err := tx.Where("session_id = ? AND actor_id = ? AND device_id = ? AND expires_at > ?",
		lease.SessionID, lease.ActorID, lease.DeviceID, s.now()).
		Order("capability_id ASC").Find(&grants).Error; err != nil {
		return scope, internalToolError("load queued workspace authority", err)
	}
	for _, grant := range grants {
		scope.Grants = append(scope.Grants, queuedWorkspaceGrant{
			CapabilityID: grant.CapabilityID, ResourceRef: grant.ResourceRef,
			PermissionGrantID: grant.PermissionGrantID, IntegrityHash: grant.IntegrityHash,
		})
	}
	return scope, nil
}
