package gateway

import (
	"context"
	"testing"
)

// TestFirstOwnerChainProvesDelegatedDashboardAccess is the controlled-local
// proof of the post-redesign identity chain: the first authenticated installer
// claims owner, the catalog-backed resolver makes that role authoritative,
// Issue mints a capability token for a dashboard scope, and Adjudicate allows
// the matching dashboard call. A later non-owner cannot mint the same scope.
func TestFirstOwnerChainProvesDelegatedDashboardAccess(t *testing.T) {
	issuer, err := NewIssuer([]byte("0123456789abcdef0123456789abcdef"), "test")
	if err != nil {
		t.Fatal(err)
	}
	catalog := NewMemoryCatalog()
	catalog.PutPolicy("peers.dashboard", "0.1.0", "inst-d", CatalogEntry{
		Grant: ManifestGrant{
			Trust: TrustL0Official,
			DeclaredCapabilities: map[string]bool{
				"admin.dashboard.read": true,
			},
			CapabilityRoles: map[string]Role{
				"admin.dashboard.read": RoleAdmin,
			},
		},
		Install: InstallState{Exists: true, Enabled: true, Consent: true},
	})
	svc := NewService(issuer, catalog, NewMemoryRevocationStore(), NewMemoryAuditSink(), nil)
	// Mirror production wiring: the catalog is the authoritative RoleResolver.
	svc.Roles = catalog

	const owner = "ptid:v1:actor:peers:p:alice:ownerhash"
	claimed, err := catalog.BootstrapFirstOwner(owner)
	if err != nil || !claimed {
		t.Fatalf("bootstrap owner: claimed=%v err=%v", claimed, err)
	}

	token, claims, err := svc.Issue(context.Background(), IssueInput{
		PluginID: "peers.dashboard", PluginVersion: "0.1.0", Installation: "inst-d",
		SubjectPTID: owner, Scopes: []string{"admin.dashboard.read"},
	})
	if err != nil || token == "" {
		t.Fatalf("owner issue failed: %v", err)
	}
	if claims.Role != RoleOwner {
		t.Fatalf("minted role=%q want owner", claims.Role)
	}

	decision := svc.Adjudicate(context.Background(), token, CallRequest{
		Capability: "admin.dashboard.read",
	})
	if !decision.Allow {
		t.Fatalf("owner dashboard call must be allowed: %+v", decision)
	}

	// A different authenticated user is not an owner. Its verified Station
	// transport role is member/anonymous (never self-asserted owner), so it
	// cannot obtain the admin scope.
	_, _, err = svc.Issue(context.Background(), IssueInput{
		PluginID: "peers.dashboard", PluginVersion: "0.1.0", Installation: "inst-d",
		SubjectPTID: "ptid:other", Scopes: []string{"admin.dashboard.read"}, Role: RoleMember,
	})
	if err == nil {
		t.Fatal("non-owner member must not mint admin dashboard scope")
	}
}
