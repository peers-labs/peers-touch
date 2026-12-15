package gateway

import (
	"time"
)

// TrustTier mirrors the proto TrustTier L0..L3. Lower numeric value = higher
// trust (L0 official).
type TrustTier int

const (
	TrustL0Official  TrustTier = 0
	TrustL1Verified  TrustTier = 1
	TrustL2Community TrustTier = 2
	TrustL3Untrusted TrustTier = 3
)

// Role is the user's underlying Station role for the target scope.
type Role string

const (
	RoleOwner     Role = "owner"
	RoleAdmin     Role = "admin"
	RoleMember    Role = "member"
	RoleAnonymous Role = "anonymous"
)

func roleRank(r Role) int {
	switch r {
	case RoleOwner:
		return 4
	case RoleAdmin:
		return 3
	case RoleMember:
		return 2
	default:
		return 0
	}
}

// InstallState is the host's per-installation lifecycle/consent projection.
type InstallState struct {
	// InstallationID identifies the installation this projection was loaded
	// for. When set it must equal the token's binding.
	InstallationID string `json:"installationId"`
	Exists         bool   `json:"exists"`
	Enabled        bool   `json:"enabled"`
	Consent        bool   `json:"consent"`
}

// ManifestGrant is the verified policy declared by the plugin manifest and the
// registry/catalog record. The gateway never trusts request-supplied grants.
type ManifestGrant struct {
	// PluginID is the plugin this verified grant belongs to. It must match the
	// token's binding; a grant for another plugin can never be reused.
	PluginID string `json:"pluginId"`
	// Trust is the verified tier from signature/catalog, not self-asserted.
	Trust TrustTier `json:"trust"`
	// DeclaredCapabilities is the set of capability ids/methods the manifest
	// declares (e.g. "store.install", "notes.read").
	DeclaredCapabilities map[string]bool `json:"declaredCapabilities"`
	// CapabilityRoles is the server-verified minimum role per capability
	// (e.g. admin.* -> admin/owner). It is derived from the signed manifest /
	// catalog record and can never be supplied by the request.
	CapabilityRoles map[string]Role `json:"capabilityRoles"`
	// Rules are the method/path allowlist for network/service access.
	Rules []MethodPathRule `json:"rules"`
}

// RequiredRoleFor returns the trusted minimum role for a capability. The second
// result is false when the grant imposes no role requirement.
func (g ManifestGrant) RequiredRoleFor(capability string) (Role, bool) {
	if g.CapabilityRoles == nil || capability == "" {
		return "", false
	}
	role, ok := g.CapabilityRoles[capability]
	return role, ok && role != ""
}

// QuotaGuard is the rate/quota step. Implementations are host-owned.
type QuotaGuard interface {
	Allow(claims *Claims, req AccessRequest) bool
}

// AccessRequest is one gateway invocation to adjudicate.
type AccessRequest struct {
	Token string

	// Capability is the dotted capability/method being invoked, e.g.
	// "notes.read" or "network.request".
	Capability string
	// Service is the declared service id for network access (optional).
	Service string
	// Method/Path are the HTTP method/path for service-proxied calls.
	Method string
	Path   string

	// Scope is the required delegated scope. It must be present in the token's
	// narrow scope set. When empty, Capability is used as the scope.
	Scope string

	// UserRole is the caller's underlying Station role.
	UserRole Role
	// RequiredRole, when set, is the minimum role the EP requires (admin.*).
	RequiredRole Role

	// EPTrustCeiling is the highest (least trusted) tier the EP accepts.
	EPTrustCeiling TrustTier
	// EPTrustConfigured distinguishes an explicit ceiling from the zero value.
	EPTrustConfigured bool

	Install InstallState
	Grant   ManifestGrant

	RequestID string
	Now       time.Time
}

// Decision is the adjudication result.
type Decision struct {
	Allow  bool
	Code   string
	Reason string
	Claims *Claims
	Audit  AuditEvent
}

// Stable result codes (also the audit resultCode).
const (
	CodeAllow                = "allow"
	CodeTokenInvalid         = "token_invalid"
	CodeTokenRevoked         = "token_revoked"
	CodeBindingMismatch      = "binding_mismatch"
	CodeInstallUnavailable   = "install_unavailable"
	CodeConsentMissing       = "consent_missing"
	CodeCapabilityUndeclared = "capability_undeclared"
	CodeTrustDenied          = "trust_tier_denied"
	CodeRoleForbidden        = "role_forbidden"
	CodeScopeDenied          = "scope_denied"
	CodePathDenied           = "method_path_denied"
	CodeQuotaExceeded        = "quota_exceeded"
)

// Authorizer runs the ordered D15 decision chain.
type Authorizer struct {
	Issuer     *Issuer
	Revocation RevocationStore
	Audit      AuditSink
	Quota      QuotaGuard
}

// NewAuthorizer wires the kernel. Nil revocation defaults to no-revocation only
// for tests; production must supply a durable store.
func NewAuthorizer(issuer *Issuer, revocation RevocationStore, audit AuditSink, quota QuotaGuard) *Authorizer {
	if revocation == nil {
		revocation = NoRevocation{}
	}
	if audit == nil {
		audit = NoopAuditSink{}
	}
	return &Authorizer{Issuer: issuer, Revocation: revocation, Audit: audit, Quota: quota}
}

// Authorize executes the eight ordered checks and records exactly one audit
// event for the terminal decision.
func (a *Authorizer) Authorize(req AccessRequest) Decision {
	now := req.Now
	if now.IsZero() {
		now = time.Now()
	}
	requestID := req.RequestID
	if requestID == "" {
		requestID = newRequestID()
	}

	deny := func(code, reason string, claims *Claims) Decision {
		d := Decision{Allow: false, Code: code, Reason: reason, Claims: claims}
		d.Audit = a.auditEvent(now, requestID, req, claims, false, code, reason)
		a.Audit.Record(d.Audit)
		return d
	}
	allow := func(claims *Claims) Decision {
		d := Decision{Allow: true, Code: CodeAllow, Claims: claims}
		d.Audit = a.auditEvent(now, requestID, req, claims, true, CodeAllow, "")
		a.Audit.Record(d.Audit)
		return d
	}

	// 1. Signature + expiry + claims.
	claims, err := a.Issuer.Verify(req.Token)
	if err != nil {
		return deny(CodeTokenInvalid, err.Error(), nil)
	}

	// 2. Revocation (jti / installation / plugin version).
	if a.Revocation.IsRevoked(claims) {
		return deny(CodeTokenRevoked, "token or its binding is revoked", claims)
	}

	// 2b. The verified grant and install projection must belong to the exact
	// plugin/installation the token is bound to (no cross-plugin/install reuse).
	if req.Grant.PluginID != "" && req.Grant.PluginID != claims.PluginID {
		return deny(CodeBindingMismatch, "grant plugin does not match token binding", claims)
	}
	if req.Install.InstallationID != "" && req.Install.InstallationID != claims.Installation {
		return deny(CodeBindingMismatch, "installation projection does not match token binding", claims)
	}

	// 3. Install exists, enabled and consented.
	if !req.Install.Exists || !req.Install.Enabled {
		return deny(CodeInstallUnavailable, "installation is not installed or enabled", claims)
	}
	if !req.Install.Consent {
		return deny(CodeConsentMissing, "installation consent is not granted", claims)
	}

	// 4. Manifest declares the capability (and service rule when proxied).
	if req.Capability != "" && !req.Grant.DeclaredCapabilities[req.Capability] {
		return deny(CodeCapabilityUndeclared, "capability not declared in trusted manifest: "+req.Capability, claims)
	}

	// 5. EP contract accepts the plugin's verified trust tier.
	ceiling := TrustL3Untrusted
	if req.EPTrustConfigured {
		ceiling = req.EPTrustCeiling
	}
	if req.Grant.Trust > ceiling {
		return deny(CodeTrustDenied, "trust tier exceeds the extension point ceiling", claims)
	}

	// 6. Underlying user role satisfies the EP requirement (e.g. admin.*).
	if req.RequiredRole != "" && roleRank(req.UserRole) < roleRank(req.RequiredRole) {
		return deny(CodeRoleForbidden, "user role does not satisfy the extension point requirement", claims)
	}

	// 7a. Narrow scope membership.
	requiredScope := req.Scope
	if requiredScope == "" {
		requiredScope = req.Capability
	}
	if requiredScope != "" && !contains(claims.Scopes, requiredScope) {
		return deny(CodeScopeDenied, "token scope does not include "+requiredScope, claims)
	}

	// 7b. Method/path allowlist for proxied service calls.
	if req.Method != "" || req.Path != "" {
		if !AnyRule(req.Grant.Rules, req.Method, req.Path) {
			return deny(CodePathDenied, "method/path not in manifest allowlist", claims)
		}
	}

	// 8. Quota / rate limit.
	if a.Quota != nil && !a.Quota.Allow(claims, req) {
		return deny(CodeQuotaExceeded, "rate or quota limit exceeded", claims)
	}

	return allow(claims)
}

func (a *Authorizer) auditEvent(now time.Time, requestID string, req AccessRequest, claims *Claims, allowed bool, code, reason string) AuditEvent {
	event := AuditEvent{
		Time:       now.UTC(),
		RequestID:  requestID,
		Capability: req.Capability,
		Service:    req.Service,
		Method:     req.Method,
		Path:       req.Path,
		ResultCode: code,
		Allowed:    allowed,
		Reason:     reason,
	}
	if claims != nil {
		event.SubjectPTID = claims.SubjectPTID
		event.PluginID = claims.PluginID
		event.Installation = claims.Installation
		event.DeviceID = claims.DeviceID
		event.Scope = append([]string(nil), claims.Scopes...)
	}
	return event
}

func contains(items []string, want string) bool {
	for _, item := range items {
		if item == want {
			return true
		}
	}
	return false
}
