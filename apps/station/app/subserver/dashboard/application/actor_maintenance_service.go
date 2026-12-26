package application

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/dashboard/domain"
)

// Actor maintenance operations for the first-party Dashboard applet.
//
// These are privileged, intranet-oriented repair actions. They never bypass
// the identity/trust model: they remove stale server-side verification and
// enrollment state so a device can re-establish trust through the normal
// login / device-link / enrollment flow. No operation mutates password hashes or
// grants access by itself.

// MaintenanceOperation identifies the repair tier.
type MaintenanceOperation string

const (
	// MaintenanceRepairVerification (A) clears device certificates, sessions,
	// link state and recovery heads for one actor while preserving the account
	// row, PTID, password and social relationships. The next login re-enrolls
	// the device and re-provisions verification keys.
	MaintenanceRepairVerification MaintenanceOperation = "repair-verification"
	// MaintenanceResetIdentityKeys (B) additionally purges the actor identity /
	// signing key material. Because the PTID is a hash of the actor public key,
	// rebuilding the root key can produce a new identity; this is the explicit
	// high-risk reset and requires a confirmation token.
	MaintenanceResetIdentityKeys MaintenanceOperation = "reset-identity-keys"
)

// ResetIdentityConfirmToken is the literal the caller must echo for the
// high-risk identity reset. The UI enforces the same confirmation; the server
// enforces it too so the action cannot be triggered by a casual POST.
const ResetIdentityConfirmToken = "RESET-IDENTITY"

// ActorMaintenanceResult is the auditable outcome of a maintenance operation.
type ActorMaintenanceResult struct {
	PTID          string                     `json:"ptid"`
	Operation     MaintenanceOperation       `json:"operation"`
	IdentityReset bool                       `json:"identity_reset"`
	Counts        domain.ActorMaintenanceCounts `json:"counts"`
}

// ActorMaintenanceStore is the persistence seam for actor maintenance. The
// production implementation lives in infrastructure; tests use a fake.
type ActorMaintenanceStore interface {
	// ActorExists reports whether touch_actor has the given PTID.
	ActorExists(ctx context.Context, ptid string) (bool, error)
	// PurgeVerification removes sessions/devices/link/recovery state. When
	// purgeKeys is true it also removes the root identity public-key record and
	// the server signing key material.
	PurgeVerification(ctx context.Context, ptid string, purgeKeys bool) (domain.ActorMaintenanceCounts, error)
}

// ActorMaintenanceService orchestrates privileged actor repair.
type ActorMaintenanceService struct {
	store ActorMaintenanceStore
}

// NewActorMaintenanceService constructs the service.
func NewActorMaintenanceService(store ActorMaintenanceStore) *ActorMaintenanceService {
	return &ActorMaintenanceService{store: store}
}

// Repair runs the requested maintenance tier. confirm is required only for
// MaintenanceResetIdentityKeys and must equal ResetIdentityConfirmToken.
func (s *ActorMaintenanceService) Repair(
	ctx context.Context,
	ptid string,
	op MaintenanceOperation,
	confirm string,
) (*ActorMaintenanceResult, error) {
	ptid = strings.TrimSpace(ptid)
	if ptid == "" {
		return nil, errors.New("actor ptid is required")
	}
	switch op {
	case MaintenanceRepairVerification, MaintenanceResetIdentityKeys:
	default:
		return nil, fmt.Errorf("unsupported maintenance operation %q", op)
	}

	exists, err := s.store.ActorExists(ctx, ptid)
	if err != nil {
		return nil, fmt.Errorf("lookup actor: %w", err)
	}
	if !exists {
		return nil, ErrActorNotFound
	}

	purgeKeys := op == MaintenanceResetIdentityKeys
	if purgeKeys && strings.TrimSpace(confirm) != ResetIdentityConfirmToken {
		return nil, ErrConfirmationRequired
	}

	counts, err := s.store.PurgeVerification(ctx, ptid, purgeKeys)
	if err != nil {
		return nil, fmt.Errorf("purge actor verification state: %w", err)
	}

	return &ActorMaintenanceResult{
		PTID:          ptid,
		Operation:     op,
		IdentityReset: purgeKeys,
		Counts:        counts,
	}, nil
}

// ErrActorNotFound indicates the PTID does not resolve to an actor.
var ErrActorNotFound = errors.New("actor not found")

// ErrConfirmationRequired indicates the high-risk reset lacked its token.
var ErrConfirmationRequired = errors.New("confirmation token required for identity reset")
