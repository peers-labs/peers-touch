package gateway

import (
	"context"
	"strings"
)

// EnvAdminPTIDs optionally names the bootstrap operator PTIDs that act as
// Station owners for the plugin gateway. It is the explicit, auditable role
// source for single-Station reference deployments where no database/federation
// role resolver is wired. When empty, no PTID is granted admin via this path
// (fail closed); the signed-token role / a durable RoleResolver still apply.
const EnvAdminPTIDs = "PEERS_PLUGIN_GATEWAY_ADMIN_PTIDS"

// RoleResolver maps an authenticated subject PTID to its authoritative
// underlying Station role. The hosting composition root supplies the durable
// implementation (e.g. the Station actor/admin roster or federation
// ActorRoles). The gateway kernel never trusts a caller-supplied role.
//
// Returning ok=false means the role is unknown; the gateway then fails closed
// for role-gated capabilities.
type RoleResolver interface {
	ResolveRole(ctx context.Context, subjectPTID string) (Role, bool)
}

// RoleResolverFunc adapts a function to RoleResolver.
type RoleResolverFunc func(ctx context.Context, subjectPTID string) (Role, bool)

// ResolveRole implements RoleResolver.
func (f RoleResolverFunc) ResolveRole(ctx context.Context, subjectPTID string) (Role, bool) {
	if f == nil {
		return RoleAnonymous, false
	}
	return f(ctx, subjectPTID)
}

// StaticRoleResolver is a deterministic PTID->role map for tests and the
// single-process reference wiring.
type StaticRoleResolver map[string]Role

// ResolveRole implements RoleResolver.
func (r StaticRoleResolver) ResolveRole(_ context.Context, subjectPTID string) (Role, bool) {
	role, ok := r[subjectPTID]
	if !ok {
		return RoleAnonymous, false
	}
	return role, true
}

// RoleFromAttributes derives a role from verified JWT subject attributes. It
// only accepts the canonical role vocabulary; unknown values fail closed to
// anonymous. This is used when the authenticated user JWT already carries a
// server-issued role attribute; a durable RoleResolver remains authoritative.
func RoleFromAttributes(attrs map[string]string) Role {
	if attrs == nil {
		return RoleAnonymous
	}
	for _, key := range []string{"role", "admin_role", "station_role"} {
		switch Role(attrs[key]) {
		case RoleOwner:
			return RoleOwner
		case RoleAdmin:
			return RoleAdmin
		case RoleMember:
			return RoleMember
		}
	}
	return RoleAnonymous
}

// ParseAdminPTIDs splits the comma-separated operator allowlist, trimming
// whitespace and dropping empty entries.
func ParseAdminPTIDs(raw string) []string {
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	seen := map[string]struct{}{}
	for _, part := range parts {
		value := strings.TrimSpace(part)
		if value == "" {
			continue
		}
		if _, ok := seen[value]; ok {
			continue
		}
		seen[value] = struct{}{}
		out = append(out, value)
	}
	return out
}

// NewOwnerAllowlistResolver grants RoleOwner to exactly the listed PTIDs. It
// returns nil when the list is empty so callers keep the signed-claim path.
func NewOwnerAllowlistResolver(ptids []string) RoleResolver {
	if len(ptids) == 0 {
		return nil
	}
	allow := make(StaticRoleResolver, len(ptids))
	for _, ptid := range ptids {
		allow[ptid] = RoleOwner
	}
	return allow
}
