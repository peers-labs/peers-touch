package gateway

import (
	"context"
	"testing"
)

func adminGrant() ManifestGrant {
	return ManifestGrant{
		Trust:                TrustL0Official,
		DeclaredCapabilities: map[string]bool{"admin.gateway.revoke": true, "notes.read": true},
		CapabilityRoles:      map[string]Role{"admin.gateway.revoke": RoleAdmin},
	}
}

func TestIssueEnforcesGrantRoleBeforeMint(t *testing.T) {
	issuer, _ := NewIssuer([]byte("0123456789abcdef0123456789abcdef"), "test")
	catalog := NewMemoryCatalog()
	catalog.PutPolicy("peers.dashboard", "0.1.0", "inst-d", CatalogEntry{
		Grant:   adminGrant(),
		Install: InstallState{Exists: true, Enabled: true, Consent: true},
	})

	// No resolver: transport-supplied member role is used and admin scope denied.
	svc := NewService(issuer, catalog, NewMemoryRevocationStore(), nil, nil)
	_, _, err := svc.Issue(context.Background(), IssueInput{
		PluginID: "peers.dashboard", PluginVersion: "0.1.0", Installation: "inst-d",
		SubjectPTID: "ptid-member", Scopes: []string{"admin.gateway.revoke"}, Role: RoleMember,
	})
	if err == nil {
		t.Fatal("member must not mint an admin-scoped token")
	}
	if _, ok := err.(*RoleDeniedError); !ok {
		t.Fatalf("expected RoleDeniedError, got %T %v", err, err)
	}

	// Authoritative resolver downgrades an inflated transport role.
	svc.Roles = StaticRoleResolver{"ptid-member": RoleMember}
	_, _, err = svc.Issue(context.Background(), IssueInput{
		PluginID: "peers.dashboard", PluginVersion: "0.1.0", Installation: "inst-d",
		SubjectPTID: "ptid-member", Scopes: []string{"admin.gateway.revoke"}, Role: RoleOwner,
	})
	if err == nil {
		t.Fatal("resolver member must override transport owner and deny")
	}

	// Resolver admin succeeds and the signed claim carries the trusted role.
	svc.Roles = StaticRoleResolver{"ptid-admin": RoleAdmin}
	token, claims, err := svc.Issue(context.Background(), IssueInput{
		PluginID: "peers.dashboard", PluginVersion: "0.1.0", Installation: "inst-d",
		SubjectPTID: "ptid-admin", Scopes: []string{"admin.gateway.revoke"},
	})
	if err != nil || token == "" {
		t.Fatalf("admin issue failed: %v", err)
	}
	if claims.Role != RoleAdmin {
		t.Fatalf("signed role = %q, want admin", claims.Role)
	}
}

func TestAdjudicateIgnoresRequestBodyRoleAndUsesSignedClaim(t *testing.T) {
	issuer, _ := NewIssuer([]byte("0123456789abcdef0123456789abcdef"), "test")
	catalog := NewMemoryCatalog()
	revocation := NewMemoryRevocationStore()
	catalog.PutPolicy("peers.dashboard", "0.1.0", "inst-d", CatalogEntry{
		Grant:   adminGrant(),
		Install: InstallState{Exists: true, Enabled: true, Consent: true},
	})
	svc := NewService(issuer, catalog, revocation, NewMemoryAuditSink(), nil)

	// A token minted with member role but carrying the admin scope (e.g. from
	// an older issuance path) must NOT be escalated by a request-body owner.
	memberToken, _, err := issuer.Mint(MintInput{
		PluginID: "peers.dashboard", PluginVersion: "0.1.0", Installation: "inst-d",
		SubjectPTID: "ptid-member", Scopes: []string{"admin.gateway.revoke"}, Role: RoleMember,
	})
	if err != nil {
		t.Fatal(err)
	}
	d := svc.Adjudicate(context.Background(), memberToken, CallRequest{
		Capability:   "admin.gateway.revoke",
		Scope:        "admin.gateway.revoke",
		UserRole:     RoleOwner, // attacker-controlled, must be ignored
		RequiredRole: RoleAdmin,
	})
	if d.Allow || d.Code != CodeRoleForbidden {
		t.Fatalf("body role escalation must fail closed, got allow=%v code=%s", d.Allow, d.Code)
	}

	// The server-derived required role comes from the grant even if the body
	// omits it; an admin claim passes.
	adminToken, _, err := issuer.Mint(MintInput{
		PluginID: "peers.dashboard", PluginVersion: "0.1.0", Installation: "inst-d",
		SubjectPTID: "ptid-admin", Scopes: []string{"admin.gateway.revoke"}, Role: RoleAdmin,
	})
	if err != nil {
		t.Fatal(err)
	}
	d2 := svc.Adjudicate(context.Background(), adminToken, CallRequest{
		Capability: "admin.gateway.revoke",
		Scope:      "admin.gateway.revoke",
		// Deliberately no UserRole/RequiredRole: both derive server-side.
	})
	if !d2.Allow {
		t.Fatalf("admin claim should allow, got %s %s", d2.Code, d2.Reason)
	}
}

func TestRoleResolverFailsClosedWhenUnknown(t *testing.T) {
	r := RoleResolverFunc(func(context.Context, string) (Role, bool) { return RoleAnonymous, false })
	role := (&Service{Roles: r}).resolveRole(context.Background(), "ptid-x", RoleOwner)
	if role != RoleAnonymous {
		t.Fatalf("unknown resolver subject must be anonymous, got %s", role)
	}
}
