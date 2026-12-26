package service

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
)

// ToolGrantService serves the authenticated "remembered grants" management
// API (design plan §3.3/§3.5). It is a thin owner-scoped facade over
// ToolGrantStore; adjudication stays in domain/intervention. The wire DTO is
// deliberately minimal: root, prefix, fingerprint and the raw opaque
// resource_ref never leave Station.
type ToolGrantService struct {
	db  *gorm.DB
	now func() time.Time
}

// NewToolGrantService builds the grant management service.
func NewToolGrantService(db *gorm.DB) *ToolGrantService {
	return &ToolGrantService{db: db, now: func() time.Time { return time.Now().UTC() }}
}

// ListToolGrants returns the actor+device grants matching the request. The
// actor id is supplied by the handler from coreauth and is never accepted
// from the request body.
func (s *ToolGrantService) ListToolGrants(
	_ context.Context,
	actorID, deviceID string,
	request *model.ListToolGrantsRequest,
) (*model.ListToolGrantsResponse, error) {
	actorID = strings.TrimSpace(actorID)
	deviceID = strings.TrimSpace(deviceID)
	if actorID == "" {
		return nil, invalidToolRequest("authentication required")
	}
	if deviceID == "" {
		return nil, invalidToolRequest("device_id is required")
	}
	conversationID := ""
	activeOnly := false
	if request != nil {
		conversationID = strings.TrimSpace(request.GetConversationId())
		activeOnly = request.GetActiveOnly()
	}

	rows, err := persistence.NewToolGrantStore(s.db).List(persistence.ToolGrantListFilter{
		ActorID:        actorID,
		DeviceID:       deviceID,
		ConversationID: conversationID,
		ActiveOnly:     activeOnly,
		Now:            s.now(),
	})
	if err != nil {
		return nil, internalToolError("list tool grants", err)
	}

	response := &model.ListToolGrantsResponse{Grants: make([]*model.AgentToolGrantInfo, 0, len(rows))}
	for _, row := range rows {
		response.Grants = append(response.Grants, toolGrantInfoFromRow(row))
	}
	return response, nil
}

// RevokeToolGrant revokes one grant owned by the authenticated actor. A
// foreign or unknown id maps to not-found; an already-revoked own grant is an
// idempotent success with revoked=false.
func (s *ToolGrantService) RevokeToolGrant(
	_ context.Context,
	actorID, grantID string,
) (*model.RevokeToolGrantResponse, error) {
	actorID = strings.TrimSpace(actorID)
	grantID = strings.TrimSpace(grantID)
	if actorID == "" {
		return nil, invalidToolRequest("authentication required")
	}
	if grantID == "" {
		return nil, invalidToolRequest("grant_id is required")
	}

	updated, err := persistence.NewToolGrantStore(s.db).Revoke(grantID, actorID, s.now())
	if errors.Is(err, persistence.ErrToolGrantNotFound) {
		return nil, notFoundToolError("tool grant", err)
	}
	if err != nil {
		return nil, internalToolError("revoke tool grant", err)
	}
	return &model.RevokeToolGrantResponse{Revoked: updated, GrantId: grantID}, nil
}

// toolGrantInfoFromRow maps a persisted row to the redacted wire DTO. It
// copies only identifiers that cannot widen a workspace root or disclose a
// local path; all path/command material stays server-side.
func toolGrantInfoFromRow(row persistence.AgentToolGrant) *model.AgentToolGrantInfo {
	info := &model.AgentToolGrantInfo{
		Id:                row.ID,
		Scope:             row.Scope,
		Capability:        row.Capability,
		ResourceLabel:     toolGrantResourceLabel(row),
		ConversationBound: row.ConversationID != nil && strings.TrimSpace(*row.ConversationID) != "",
		CreatedAtUnix:     row.CreatedAt.Unix(),
		Status:            row.Status,
	}
	if row.ExpiresAt != nil {
		info.ExpiresAtUnix = row.ExpiresAt.Unix()
	}
	return info
}

// toolGrantResourceLabel produces a short non-reversible display token. The
// raw opaque resource_ref is never emitted: its final eight characters are
// used as a suffix, which is enough for the user to distinguish resources on
// one device while remaining useless as a locator. Canonical-root rows have no
// resource_ref, so a row-id-derived token is used instead; root/prefix are
// deliberately not hashed into the label.
func toolGrantResourceLabel(row persistence.AgentToolGrant) string {
	if ref := strings.TrimSpace(row.ResourceRef); ref != "" {
		return "ref-" + shortSuffix(ref, 8)
	}
	return "grant-" + shortSuffix(row.ID, 8)
}

// shortSuffix returns the last n runes of value (ASCII ids in practice),
// bounded to n.
func shortSuffix(value string, n int) string {
	runes := []rune(value)
	if len(runes) <= n {
		return value
	}
	return string(runes[len(runes)-n:])
}
