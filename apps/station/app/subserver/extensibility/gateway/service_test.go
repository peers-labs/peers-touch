package gateway

import (
	"context"
	"testing"
	"time"
)

func TestServiceIssueAdjudicateRevokeEndToEnd(t *testing.T) {
	issuer, _ := testIssuer(t)
	catalog := NewMemoryCatalog()
	revocation := NewMemoryRevocationStore()
	sink := NewMemoryAuditSink()
	svc := NewService(issuer, catalog, revocation, sink, nil)

	catalog.PutPolicy("peers.notes", "1.2.0", "inst-1", CatalogEntry{
		Grant: ManifestGrant{
			Trust:                TrustL0Official,
			DeclaredCapabilities: map[string]bool{"notes.read": true},
			Rules:                []MethodPathRule{{Method: "GET", PathTemplate: "/v1/notes/{id}"}},
		},
		Install: InstallState{Exists: true, Enabled: true, Consent: true},
	})
	catalog.SetDefaultAgent("ptid-user", "peer-builtin")
	catalog.PutAgent("ptid-user", "research", "agent-research")

	token, _, err := svc.Issue(context.Background(), IssueInput{
		PluginID: "peers.notes", PluginVersion: "1.2.0", Installation: "inst-1",
		SubjectPTID: "ptid-user", DeviceID: "dev-1", Scopes: []string{"notes.read"},
	})
	if err != nil {
		t.Fatalf("Issue: %v", err)
	}

	// D14 resolution.
	if id, ok := svc.ResolveAgent("default", "ptid-user"); !ok || id != "peer-builtin" {
		t.Fatalf("default agent resolve wrong: %q %v", id, ok)
	}
	if id, ok := svc.ResolveAgent("research", "ptid-user"); !ok || id != "agent-research" {
		t.Fatalf("named agent resolve wrong: %q %v", id, ok)
	}
	if _, ok := svc.ResolveAgent("research", "other-user"); ok {
		t.Fatal("agent must not resolve across subjects")
	}

	// Allowed proxied read.
	allow := svc.Adjudicate(context.Background(), token, CallRequest{
		Capability: "notes.read", Scope: "notes.read",
		Method: "GET", Path: "/v1/notes/42", UserRole: RoleMember,
	})
	if !allow.Allow {
		t.Fatalf("expected allow, got %s %s", allow.Code, allow.Reason)
	}

	// Path outside the declared template is denied.
	denyPath := svc.Adjudicate(context.Background(), token, CallRequest{
		Capability: "notes.read", Scope: "notes.read",
		Method: "GET", Path: "/v1/admin", UserRole: RoleMember,
	})
	if denyPath.Code != CodePathDenied {
		t.Fatalf("expected path_denied, got %s", denyPath.Code)
	}

	// Uninstall revocation cuts the token immediately.
	revocation.RevokeInstallation("inst-1")
	revoked := svc.Adjudicate(context.Background(), token, CallRequest{Capability: "notes.read", Scope: "notes.read"})
	if revoked.Code != CodeTokenRevoked {
		t.Fatalf("expected revoked, got %s", revoked.Code)
	}

	if len(sink.Events()) < 3 {
		t.Fatalf("expected audit events for each decision, got %d", len(sink.Events()))
	}
}

func TestServiceIssueRejectsNonConsentedOrUnknown(t *testing.T) {
	issuer, _ := testIssuer(t)
	catalog := NewMemoryCatalog()
	svc := NewService(issuer, catalog, nil, nil, nil)

	// Unknown installation.
	if _, _, err := svc.Issue(context.Background(), IssueInput{PluginID: "p", PluginVersion: "1", Installation: "i", SubjectPTID: "u"}); err == nil {
		t.Fatal("unknown catalog record must not mint")
	}

	catalog.PutPolicy("p", "1", "i", CatalogEntry{
		Install: InstallState{Exists: true, Enabled: true, Consent: false},
	})
	if _, _, err := svc.Issue(context.Background(), IssueInput{PluginID: "p", PluginVersion: "1", Installation: "i", SubjectPTID: "u"}); err == nil {
		t.Fatal("missing consent must not mint")
	}
}

func TestServiceAdjudicateExpiredToken(t *testing.T) {
	issuer, base := testIssuer(t)
	clock := base
	issuer.WithClock(func() time.Time { return clock })
	catalog := NewMemoryCatalog()
	svc := NewService(issuer, catalog, nil, nil, nil)
	token, _, err := issuer.Mint(MintInput{
		PluginID: "p", PluginVersion: "1", Installation: "i", SubjectPTID: "u", TTL: time.Minute,
	})
	if err != nil {
		t.Fatal(err)
	}
	clock = base.Add(2 * time.Minute)
	d := svc.Adjudicate(context.Background(), token, CallRequest{Capability: "x"})
	if d.Code != CodeTokenInvalid {
		t.Fatalf("expired token should map to token_invalid, got %s", d.Code)
	}
}
