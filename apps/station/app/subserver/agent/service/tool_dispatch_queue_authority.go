package service

import (
	"encoding/json"
	"errors"
	"reflect"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
)

// A missing live lease is transient only for an explicitly device-bound,
// unstarted scheduled queue entry. Revocation and changed scope remain final.
var errQueuedDeviceOffline = errors.New("original scheduled device is offline")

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
		"actor_id = ? AND device_id = ? AND created_at >= ?",
		actorID, expected.DeviceID, original.CreatedAt,
	).Order("created_at DESC, session_id ASC").Limit(1).Find(&candidates).Error; err != nil {
		return "", internalToolError("resolve current queued capability authority", err)
	}
	if len(candidates) == 0 {
		return "", errQueuedDeviceOffline
	}
	// The newest device declaration supersedes its old workspace scope even
	// when the old lease has not expired. Never search backwards for a grant
	// the user has just withdrawn, or for an older key/capability declaration.
	for i := range candidates {
		candidate := &candidates[i]
		if candidate.RevokedAt != nil && candidate.RevokeReason != int32(
			model.ClientCapabilityLeaseRevokeReason_CLIENT_CAPABILITY_LEASE_REVOKE_REASON_WORKER_SHUTDOWN) {
			return "", invalidToolState("queued device authority was explicitly revoked")
		}
		// Read retained identity independently of lease lifetime. Expired
		// same-scope authority waits; changed declarations still fail.
		actual, err := s.queuedCapabilityScopeAt(tx, candidate, candidate.CreatedAt)
		if err != nil {
			return "", err
		}
		if reflect.DeepEqual(expected, actual) {
			if !candidate.ExpiresAt.After(now) || candidate.RevokedAt != nil {
				return "", errQueuedDeviceOffline
			}
			if _, err := s.queuedLiveLease(tx, actorID, candidate.SessionID); err != nil {
				return "", errQueuedDeviceOffline
			}
			return candidate.SessionID, nil
		}
	}
	return "", invalidToolState("queued device or workspace authority changed")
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
	return s.queuedCapabilityScopeAt(tx, lease, s.now())
}

func (s *ToolDispatchService) queuedCapabilityScopeAt(
	tx *gorm.DB, lease *persistence.ClientCapabilityLease, reference time.Time,
) (queuedCapabilityAuthority, error) {
	scope := queuedCapabilityAuthority{
		DeviceID: lease.DeviceID, DeviceSigningKeyID: lease.DeviceSigningKeyID,
		CapabilitySetHash: lease.CapabilitySetHash, PlatformKind: lease.PlatformKind,
		Grants: []queuedWorkspaceGrant{},
	}
	var grants []persistence.ClientCapabilityResourceGrant
	if err := tx.Where("session_id = ? AND actor_id = ? AND device_id = ? AND expires_at > ?",
		lease.SessionID, lease.ActorID, lease.DeviceID, reference).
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
