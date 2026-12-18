package gateway

import (
	"context"
	"errors"
	"time"
)

// Service composes the issuer, catalog, revocation and authoriser into the
// transport-independent Plugin Gateway application service. HTTP/Hertz
// handlers call Issue and Adjudicate; this type performs no I/O itself.
type Service struct {
	Issuer     *Issuer
	Catalog    Catalog
	Revocation RevocationStore
	Audit      AuditSink
	Quota      QuotaGuard
	// Roles optionally resolves the authoritative current role for a subject.
	// When set it overrides any role carried in the token/request at
	// adjudication and is used at issue time. Nil falls back to the signed
	// role claim (and, for hermetic callers, the explicit input role).
	Roles RoleResolver
}

// NewService wires the gateway service.
func NewService(issuer *Issuer, catalog Catalog, revocation RevocationStore, audit AuditSink, quota QuotaGuard) *Service {
	return &Service{
		Issuer:     issuer,
		Catalog:    catalog,
		Revocation: revocation,
		Audit:      audit,
		Quota:      quota,
	}
}

// IssueInput is the authenticated plugin-delegation request. The caller has
// already authenticated the subject and verified the installation; this
// service re-checks the catalog consent/enabled state before minting.
type IssueInput struct {
	PluginID      string
	PluginVersion string
	Installation  string
	SubjectPTID   string
	DeviceID      string
	Scopes        []string
	TTL           time.Duration
	// Role is the role verified by the transport from the user JWT. It is only
	// trusted when no authoritative Service.Roles resolver is configured.
	Role Role
}

// resolveRole returns the trusted role for a subject. A configured resolver is
// authoritative (and fails closed to anonymous when it cannot resolve);
// otherwise the transport-supplied role is used.
func (s *Service) resolveRole(ctx context.Context, subjectPTID string, fallback Role) Role {
	if s.Roles != nil {
		if role, ok := s.Roles.ResolveRole(ctx, subjectPTID); ok {
			return role
		}
		return RoleAnonymous
	}
	return fallback
}

// ResolveSubjectRole exposes the same authoritative role resolution to
// transport control-plane handlers (e.g. the session-JWT Host registration)
// that authenticate a user rather than a delegated token.
func (s *Service) ResolveSubjectRole(ctx context.Context, subjectPTID string, fallback Role) Role {
	return s.resolveRole(ctx, subjectPTID, fallback)
}

// Issue mints a delegated token only for an enabled, consented catalog record.
func (s *Service) Issue(ctx context.Context, in IssueInput) (string, *Claims, error) {
	if s.Catalog == nil {
		return "", nil, errors.New("gateway service: catalog is required")
	}
	grant, install, ok := s.Catalog.PolicyFor(in.PluginID, in.PluginVersion, in.Installation)
	if !ok {
		return "", nil, ErrTokenClaims // mapped by caller to NOT_INSTALLED/BINDING
	}
	if !install.Exists || !install.Enabled {
		return "", nil, errors.New("installation is not enabled")
	}
	if !install.Consent {
		return "", nil, errors.New("installation consent required")
	}

	// Resolve the trusted role and enforce any role the verified grant requires
	// for the requested scopes BEFORE minting. A member can never obtain an
	// admin.* delegated token even if it requests the scope.
	role := s.resolveRole(ctx, in.SubjectPTID, in.Role)
	for _, scope := range in.Scopes {
		if required, needsRole := grant.RequiredRoleFor(scope); needsRole && roleRank(role) < roleRank(required) {
			return "", nil, &RoleDeniedError{Scope: scope, Required: required, Actual: role}
		}
	}

	return s.Issuer.Mint(MintInput{
		PluginID: in.PluginID, PluginVersion: in.PluginVersion, Installation: in.Installation,
		SubjectPTID: in.SubjectPTID, DeviceID: in.DeviceID, Scopes: in.Scopes, Role: role, TTL: in.TTL,
	})
}

// RoleDeniedError reports that issue-time role enforcement rejected a scope.
type RoleDeniedError struct {
	Scope    string
	Required Role
	Actual   Role
}

func (e *RoleDeniedError) Error() string {
	return "role forbidden for scope " + e.Scope + ": requires " + string(e.Required) + ", have " + string(e.Actual)
}

// ResolveAgent applies D14 through the catalog roster.
func (s *Service) ResolveAgent(agentRef, subjectPTID string) (string, bool) {
	if s.Catalog == nil {
		return "", false
	}
	return s.Catalog.ResolveAgent(agentRef, subjectPTID)
}

// CallRequest is the transport-neutral call being adjudicated.
type CallRequest struct {
	Capability        string
	Service           string
	Method            string
	Path              string
	Scope             string
	UserRole          Role
	RequiredRole      Role
	EPTrustCeiling    TrustTier
	EPTrustConfigured bool
	RequestID         string
	Now               time.Time
}

// Adjudicate verifies the token, loads the authoritative grant/install from
// the catalog and runs the ordered decision chain. The caller must not supply
// its own grant.
func (s *Service) Adjudicate(ctx context.Context, token string, call CallRequest) Decision {
	auth := NewAuthorizer(s.Issuer, s.Revocation, s.Audit, s.Quota)

	claims, err := s.Issuer.Verify(token)
	if err != nil {
		req := AccessRequest{Token: token, Capability: call.Capability, RequestID: call.RequestID, Now: call.Now}
		return auth.Authorize(req)
	}

	grant, install, ok := s.Catalog.PolicyFor(claims.PluginID, claims.PluginVersion, claims.Installation)
	if !ok {
		// No catalog record: fail closed with the binding/install code path.
		req := AccessRequest{
			Token: token, Capability: call.Capability, Scope: call.Scope,
			Method: call.Method, Path: call.Path, UserRole: call.UserRole,
			RequiredRole: call.RequiredRole, EPTrustCeiling: call.EPTrustCeiling,
			EPTrustConfigured: call.EPTrustConfigured, RequestID: call.RequestID, Now: call.Now,
			Install: InstallState{InstallationID: claims.Installation},
			Grant:   ManifestGrant{PluginID: claims.PluginID},
		}
		d := auth.Authorize(req)
		// The chain reports install_unavailable; keep that code.
		return d
	}

	// Resolve the trusted role. A configured durable resolver is authoritative
	// for immediate demotion; otherwise the signed claim (set at issue from the
	// verified user JWT) is used. Only hermetic callers without a signed role
	// fall back to the explicit request role.
	trustedRole := call.UserRole
	switch {
	case s.Roles != nil:
		trustedRole = s.resolveRole(ctx, claims.SubjectPTID, RoleAnonymous)
	case claims.Role != "":
		trustedRole = claims.Role
	}

	// The minimum role is a server-verified property of the grant/capability,
	// never the request body. A grant mapping overrides any caller-supplied
	// RequiredRole to prevent privilege escalation.
	requiredRole := call.RequiredRole
	if serverRequired, ok := grant.RequiredRoleFor(call.Capability); ok {
		requiredRole = serverRequired
	}

	req := AccessRequest{
		Token: token, Capability: call.Capability, Service: call.Service,
		Method: call.Method, Path: call.Path, Scope: call.Scope,
		UserRole: trustedRole, RequiredRole: requiredRole,
		EPTrustCeiling: call.EPTrustCeiling, EPTrustConfigured: call.EPTrustConfigured,
		Install: install, Grant: grant, RequestID: call.RequestID, Now: call.Now,
	}
	return auth.Authorize(req)
}
