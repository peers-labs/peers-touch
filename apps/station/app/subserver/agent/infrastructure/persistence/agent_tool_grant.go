package persistence

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain/intervention"
	"gorm.io/gorm"
)

// ErrToolGrantNotFound is returned when a grant id does not exist for the
// requesting actor. A foreign actor's id is indistinguishable from a missing
// row so grant ids never become an existence oracle across actors.
var ErrToolGrantNotFound = errors.New("tool grant not found")

// AgentToolGrant is a persisted "allow and remember" authorization. The pure
// matching semantics live in domain/intervention; this model only stores rows.
//
// Safety: a grant never widens the canonical workspace root. Matching refuses
// blacklist/out-of-root calls at the domain layer regardless of stored prefix.
type AgentToolGrant struct {
	ID       string `gorm:"primaryKey;type:varchar(36)"`
	ActorID  string `gorm:"column:actor_id;not null;type:text;index:idx_agent_tool_grants_actor_root;index:idx_agent_tool_grants_actor_resource,priority:1;index:idx_agent_tool_grants_actor_workspace,priority:1"`
	DeviceID string `gorm:"column:device_id;not null;type:text;default:''"`
	Root     string `gorm:"column:root;not null;type:text;index:idx_agent_tool_grants_actor_root"`
	// ResourceRef binds an opaque desktop resource-scoped grant. It is empty
	// for canonical-root (server sandbox / placement) grants. The opaque ref
	// never contains a local absolute path; the device keeps the locator.
	ResourceRef string `gorm:"column:resource_ref;not null;type:text;default:'';index:idx_agent_tool_grants_actor_resource,priority:2"`
	// WorkspaceRef is the folder-level identity (permission_grant_id shared
	// across capability resource grants of one device workspace). It is set
	// only on opaque file-family WORKSPACE rows; SESSION and shell rows keep
	// '' and match via resource_ref + fingerprint.
	WorkspaceRef string `gorm:"column:workspace_ref;not null;type:text;default:'';index:idx_agent_tool_grants_actor_workspace,priority:2"`
	Family       string `gorm:"column:family;not null;type:varchar(16)"`
	Capability   string `gorm:"column:capability;not null;type:text;default:''"`
	Scope        string `gorm:"column:scope;not null;type:varchar(16)"`
	// ConversationID binds SESSION grants to the approving conversation.
	// It is NULL for WORKSPACE grants (actor + root scope); a SESSION row
	// with NULL/empty id is inert because ActiveForRoot fails closed.
	ConversationID  *string    `gorm:"column:conversation_id;type:varchar(36);index"`
	Prefix          string     `gorm:"column:prefix;not null;type:text;default:''"`
	Fingerprint     string     `gorm:"column:fingerprint;not null;type:text;default:''"`
	Status          string     `gorm:"column:status;not null;type:varchar(16);default:'active';index"`
	SourceRequestID string     `gorm:"column:source_request_id;not null;type:text;default:''"`
	BatchID         string     `gorm:"column:batch_id;not null;type:text;default:''"`
	Reason          string     `gorm:"column:reason;not null;type:text;default:''"`
	ExpiresAt       *time.Time `gorm:"column:expires_at;index"`
	RevokedAt       *time.Time `gorm:"column:revoked_at"`
	CreatedAt       time.Time  `gorm:"column:created_at;not null;autoCreateTime"`
	UpdatedAt       time.Time  `gorm:"column:updated_at;not null;autoUpdateTime"`
}

// TableName is the production table named in migration 021.
func (AgentToolGrant) TableName() string { return "agent_tool_grants" }

const (
	ToolGrantStatusActive  = "active"
	ToolGrantStatusRevoked = "revoked"
)

// NewAgentToolGrantID returns an opaque 32-char hex id (varchar(36) safe).
func NewAgentToolGrantID() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		// rand failure is non-recoverable for ID generation; fall back to time.
		return "g" + time.Now().Format("20060102T150405.000000000")
	}
	return hex.EncodeToString(b[:])
}

// ToDomain maps the row to the pure domain grant.
func (g AgentToolGrant) ToDomain() intervention.Grant {
	return intervention.Grant{
		Scope:        intervention.Scope(g.Scope),
		Family:       g.Family,
		Root:         g.Root,
		Prefix:       g.Prefix,
		Fingerprint:  g.Fingerprint,
		Capability:   g.Capability,
		ResourceRef:  g.ResourceRef,
		DeviceID:     g.DeviceID,
		WorkspaceRef: g.WorkspaceRef,
		Revoked:      g.Status == ToolGrantStatusRevoked,
	}
}

// ToolGrantStore persists and loads grants. It is intentionally thin; all
// adjudication stays in domain/intervention.
type ToolGrantStore struct{ db *gorm.DB }

// NewToolGrantStore builds a store bound to a GORM DB.
func NewToolGrantStore(db *gorm.DB) *ToolGrantStore { return &ToolGrantStore{db: db} }

// Put inserts a grant row. Caller supplies ActorID and the domain grant.
// conversationID is bound only for SESSION grants; WORKSPACE grants persist
// NULL (actor+root scope) and ONCE grants must never reach Put. An empty
// conversationID on a SESSION grant leaves the row inert: ActiveForRoot will
// never return it, so callers should skip the write fail-closed instead.
func (s *ToolGrantStore) Put(actorID, deviceID, requestID, batchID, reason, conversationID string,
	grant intervention.Grant, expiresAt *time.Time,
) (AgentToolGrant, error) {
	storedScope := intervention.LegacyScope(grant.Scope)
	row := AgentToolGrant{
		ID: NewAgentToolGrantID(), ActorID: actorID, DeviceID: deviceID,
		Root: grant.Root, ResourceRef: grant.ResourceRef, WorkspaceRef: grant.WorkspaceRef,
		Family: grant.Family, Capability: grant.Capability,
		Scope: string(storedScope), Prefix: grant.Prefix,
		Fingerprint: grant.Fingerprint, Status: ToolGrantStatusActive,
		SourceRequestID: requestID, BatchID: batchID, Reason: reason, ExpiresAt: expiresAt,
	}
	if storedScope == intervention.ScopeSession && conversationID != "" {
		bound := conversationID
		row.ConversationID = &bound
	}
	if err := s.db.Create(&row).Error; err != nil {
		return AgentToolGrant{}, err
	}
	return row, nil
}

// ActiveForRoot loads non-revoked, unexpired grants for one actor+root,
// applying the conversation binding from design §3.5:
//
//   - WORKSPACE (and legacy ONCE) rows carry NULL/empty conversation_id and
//     are returned for every conversation; the pure kernel still excludes ONCE.
//   - SESSION rows match only when conversationID equals their bound id; a
//     SESSION row missing its binding never matches any query.
//   - When conversationID is empty, no SESSION row can match (fail-closed).
func (s *ToolGrantStore) ActiveForRoot(actorID, root, conversationID string, now time.Time) ([]AgentToolGrant, error) {
	var rows []AgentToolGrant
	q := s.db.Where("actor_id = ? AND root = ? AND status = ?", actorID, root, ToolGrantStatusActive)
	q = q.Where("(expires_at IS NULL OR expires_at > ?)", now)
	unbound := "(conversation_id IS NULL OR conversation_id = '') AND scope <> ?"
	if conversationID == "" {
		q = q.Where(unbound, intervention.ScopeSession)
	} else {
		q = q.Where(
			"("+unbound+") OR (scope = ? AND conversation_id = ?)",
			intervention.ScopeSession, intervention.ScopeSession, conversationID,
		)
	}
	if err := q.Order("created_at ASC").Find(&rows).Error; err != nil {
		return nil, err
	}
	return rows, nil
}

// ActiveForResource loads non-revoked, unexpired opaque resource-scoped
// grants for one actor + device + opaque resource identity. Conversation
// binding follows the same fail-closed rules as ActiveForRoot: SESSION rows
// match only their bound conversation, WORKSPACE rows are unbound and match
// every conversation, and an empty conversation never matches a SESSION row.
// Empty resource/device identifiers fail closed to no rows.
func (s *ToolGrantStore) ActiveForResource(
	actorID, deviceID, resourceRef, conversationID string, now time.Time,
) ([]AgentToolGrant, error) {
	if actorID == "" || deviceID == "" || resourceRef == "" {
		return nil, nil
	}
	var rows []AgentToolGrant
	q := s.db.Where(
		"actor_id = ? AND device_id = ? AND resource_ref = ? AND status = ?",
		actorID, deviceID, resourceRef, ToolGrantStatusActive,
	)
	q = q.Where("(expires_at IS NULL OR expires_at > ?)", now)
	unbound := "(conversation_id IS NULL OR conversation_id = '') AND scope <> ?"
	if conversationID == "" {
		q = q.Where(unbound, intervention.ScopeSession)
	} else {
		q = q.Where(
			"("+unbound+") OR (scope = ? AND conversation_id = ?)",
			intervention.ScopeSession, intervention.ScopeSession, conversationID,
		)
	}
	if err := q.Order("created_at ASC").Find(&rows).Error; err != nil {
		return nil, err
	}
	return rows, nil
}

// ActiveForWorkspace loads non-revoked, unexpired folder-level grants for one
// actor + device + workspace identity (permission_grant_id). The workspace
// identity is shared across capabilities, so rows may carry different
// resource_ref values; SESSION/fingerprint rows are queried separately via
// ActiveForResource and this lookup never widens that exact domain.
//
// Conversation binding follows the same fail-closed rules as ActiveForRoot:
// WORKSPACE rows are unbound and match every conversation, SESSION rows match
// only their bound conversation, and an empty conversation never matches a
// SESSION row. Empty actor/device/workspace identifiers fail closed to no rows.
func (s *ToolGrantStore) ActiveForWorkspace(
	actorID, deviceID, workspaceRef, conversationID string, now time.Time,
) ([]AgentToolGrant, error) {
	if actorID == "" || deviceID == "" || workspaceRef == "" {
		return nil, nil
	}
	var rows []AgentToolGrant
	q := s.db.Where(
		"actor_id = ? AND device_id = ? AND workspace_ref = ? AND status = ?",
		actorID, deviceID, workspaceRef, ToolGrantStatusActive,
	)
	q = q.Where("(expires_at IS NULL OR expires_at > ?)", now)
	unbound := "(conversation_id IS NULL OR conversation_id = '') AND scope <> ?"
	if conversationID == "" {
		q = q.Where(unbound, intervention.ScopeSession)
	} else {
		q = q.Where(
			"("+unbound+") OR (scope = ? AND conversation_id = ?)",
			intervention.ScopeSession, intervention.ScopeSession, conversationID,
		)
	}
	if err := q.Order("created_at ASC").Find(&rows).Error; err != nil {
		return nil, err
	}
	return rows, nil
}

// ToolGrantListFilter scopes a management listing. ActorID and DeviceID are
// mandatory and isolate rows per account+device; an empty ConversationID
// returns every conversation's rows, otherwise SESSION rows are restricted to
// that conversation while unbound WORKSPACE rows stay visible (the same
// fail-closed binding rule as ActiveForResource). ActiveOnly additionally
// hides revoked and expired rows.
type ToolGrantListFilter struct {
	ActorID        string
	DeviceID       string
	ConversationID string
	ActiveOnly     bool
	Now            time.Time
}

// List returns grants owned by the actor on the given device, newest first.
// Empty actor/device identifiers fail closed to no rows.
func (s *ToolGrantStore) List(filter ToolGrantListFilter) ([]AgentToolGrant, error) {
	if strings.TrimSpace(filter.ActorID) == "" || strings.TrimSpace(filter.DeviceID) == "" {
		return nil, nil
	}
	q := s.db.Where("actor_id = ? AND device_id = ?", filter.ActorID, filter.DeviceID)
	if filter.ActiveOnly {
		q = q.Where("status = ?", ToolGrantStatusActive).
			Where("(expires_at IS NULL OR expires_at > ?)", filter.Now)
	}
	if conversationID := strings.TrimSpace(filter.ConversationID); conversationID != "" {
		unbound := "(conversation_id IS NULL OR conversation_id = '') AND scope <> ?"
		q = q.Where(
			"("+unbound+") OR (scope = ? AND conversation_id = ?)",
			intervention.ScopeSession, intervention.ScopeSession, conversationID,
		)
	}
	var rows []AgentToolGrant
	if err := q.Order("created_at DESC").Find(&rows).Error; err != nil {
		return nil, err
	}
	return rows, nil
}

// Revoke marks an active grant revoked. The actor predicate is mandatory: a
// missing id or another actor's id both yield ErrToolGrantNotFound, so the
// caller cannot distinguish cross-actor from nonexistent grants.
//
// The boolean reports whether this call performed the active -> revoked
// transition. Revoking an already-revoked grant owned by the actor is an
// idempotent no-op returning (false, nil); a real storage error is returned.
func (s *ToolGrantStore) Revoke(id, actorID string, now time.Time) (bool, error) {
	if strings.TrimSpace(id) == "" || strings.TrimSpace(actorID) == "" {
		return false, ErrToolGrantNotFound
	}
	var existing AgentToolGrant
	err := s.db.Where("id = ? AND actor_id = ?", id, actorID).First(&existing).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return false, ErrToolGrantNotFound
	}
	if err != nil {
		return false, err
	}
	if existing.Status == ToolGrantStatusRevoked {
		return false, nil
	}
	res := s.db.Model(&AgentToolGrant{}).
		Where("id = ? AND actor_id = ? AND status = ?", id, actorID, ToolGrantStatusActive).
		Updates(map[string]any{"status": ToolGrantStatusRevoked, "revoked_at": now, "updated_at": now})
	if res.Error != nil {
		return false, res.Error
	}
	return res.RowsAffected == 1, nil
}
