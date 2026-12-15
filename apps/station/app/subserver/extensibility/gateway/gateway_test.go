package gateway

import (
	"strings"
	"testing"
	"time"
)

func testIssuer(t *testing.T) (*Issuer, time.Time) {
	t.Helper()
	base := time.Date(2026, 12, 14, 10, 0, 0, 0, time.UTC)
	issuer, err := NewIssuer([]byte("0123456789abcdef0123456789abcdef"), "test-gateway")
	if err != nil {
		t.Fatalf("NewIssuer: %v", err)
	}
	issuer.WithClock(func() time.Time { return base })
	return issuer, base
}

func mintToken(t *testing.T, issuer *Issuer, mutate func(*MintInput)) string {
	t.Helper()
	in := MintInput{
		PluginID:      "peers.notes",
		PluginVersion: "1.2.0",
		Installation:  "inst-1",
		SubjectPTID:   "ptid-user",
		DeviceID:      "dev-1",
		Scopes:        []string{"notes.read", "notes.write"},
		TTL:           DefaultTTL,
		JTI:           "jti-fixed-1",
	}
	if mutate != nil {
		mutate(&in)
	}
	token, _, err := issuer.Mint(in)
	if err != nil {
		t.Fatalf("Mint: %v", err)
	}
	return token
}

func baseRequest(token string) AccessRequest {
	return AccessRequest{
		Token:      token,
		Capability: "notes.read",
		Scope:      "notes.read",
		UserRole:   RoleMember,
		Install:    InstallState{InstallationID: "inst-1", Exists: true, Enabled: true, Consent: true},
		Grant: ManifestGrant{
			PluginID:             "peers.notes",
			Trust:                TrustL1Verified,
			DeclaredCapabilities: map[string]bool{"notes.read": true, "notes.write": true},
		},
		RequestID: "req-test",
	}
}

func TestTokenRoundTripAndClaims(t *testing.T) {
	issuer, _ := testIssuer(t)
	token, claims, err := issuer.Mint(MintInput{
		PluginID: "peers.notes", PluginVersion: "1.2.0", Installation: "inst-1",
		SubjectPTID: "ptid-user", DeviceID: "dev-1", Scopes: []string{"notes.read"},
	})
	if err != nil {
		t.Fatal(err)
	}
	verified, err := issuer.Verify(token)
	if err != nil {
		t.Fatalf("Verify: %v", err)
	}
	if verified.PluginID != claims.PluginID || verified.Installation != "inst-1" {
		t.Fatalf("claims mismatch: %+v", verified)
	}
	if verified.Purpose != TokenPurpose || verified.Audience[0] != Audience {
		t.Fatalf("purpose/audience wrong: %s %v", verified.Purpose, verified.Audience)
	}
}

func TestTokenRejectsTamperedAndWrongKey(t *testing.T) {
	issuer, _ := testIssuer(t)
	token := mintToken(t, issuer, nil)
	if _, err := issuer.Verify(token); err != nil {
		t.Fatal(err)
	}
	tampered := token[:len(token)-2] + "aa"
	if _, err := issuer.Verify(tampered); err == nil {
		t.Fatal("tampered token accepted")
	}
	other, _ := NewIssuer([]byte("ffffffffffffffffffffffffffffffff"), "test-gateway")
	if _, err := other.Verify(token); err == nil || !strings.Contains(err.Error(), "bad_signature") {
		t.Fatalf("wrong key should fail signature, got %v", err)
	}
}

func TestTokenExpiryAndTTLCEiling(t *testing.T) {
	issuer, base := testIssuer(t)
	clock := base
	issuer.WithClock(func() time.Time { return clock })
	token := mintToken(t, issuer, func(in *MintInput) { in.TTL = time.Minute })

	clock = base.Add(2 * time.Minute)
	if _, err := issuer.Verify(token); err != ErrTokenExpired {
		t.Fatalf("expected expired, got %v", err)
	}

	if _, _, err := issuer.Mint(MintInput{
		PluginID: "p", Installation: "i", SubjectPTID: "u", TTL: time.Hour,
	}); err == nil {
		t.Fatal("TTL over ceiling must be rejected")
	}
}

func TestIssuerRejectsShortKey(t *testing.T) {
	if _, err := NewIssuer([]byte("short"), "x"); err == nil {
		t.Fatal("short key must be rejected")
	}
}

func TestRevocationGranularities(t *testing.T) {
	issuer, _ := testIssuer(t)
	store := NewMemoryRevocationStore()
	auth := NewAuthorizer(issuer, store, nil, nil)
	token := mintToken(t, issuer, nil)
	req := baseRequest(token)
	if d := auth.Authorize(req); !d.Allow {
		t.Fatalf("baseline should allow: %s", d.Code)
	}

	store.RevokeJTI("jti-fixed-1")
	if d := auth.Authorize(req); d.Code != CodeTokenRevoked {
		t.Fatalf("jti revoke expected token_revoked, got %s", d.Code)
	}

	store = NewMemoryRevocationStore()
	auth = NewAuthorizer(issuer, store, nil, nil)
	store.RevokeInstallation("inst-1")
	if d := auth.Authorize(baseRequest(token)); d.Code != CodeTokenRevoked {
		t.Fatalf("install revoke expected token_revoked, got %s", d.Code)
	}

	store = NewMemoryRevocationStore()
	auth = NewAuthorizer(issuer, store, nil, nil)
	store.RevokePluginVersion("peers.notes", "1.2.0")
	if d := auth.Authorize(baseRequest(token)); d.Code != CodeTokenRevoked {
		t.Fatalf("version revoke expected token_revoked, got %s", d.Code)
	}
}

func TestAuthorizeHappyPathAndAudit(t *testing.T) {
	issuer, _ := testIssuer(t)
	sink := NewMemoryAuditSink()
	auth := NewAuthorizer(issuer, NewMemoryRevocationStore(), sink, nil)
	token := mintToken(t, issuer, nil)
	d := auth.Authorize(baseRequest(token))
	if !d.Allow || d.Code != CodeAllow {
		t.Fatalf("expected allow, got %s %s", d.Code, d.Reason)
	}
	events := sink.Events()
	if len(events) != 1 || events[0].ResultCode != CodeAllow || !events[0].Allowed {
		t.Fatalf("audit event wrong: %+v", events)
	}
	if events[0].PluginID != "peers.notes" || events[0].SubjectPTID != "ptid-user" {
		t.Fatalf("audit binding fields missing: %+v", events[0])
	}
}

func TestAuthorizeDenyOrderAndCodes(t *testing.T) {
	issuer, _ := testIssuer(t)
	auth := NewAuthorizer(issuer, NewMemoryRevocationStore(), nil, nil)
	valid := mintToken(t, issuer, nil)

	cases := []struct {
		name string
		mut  func(*AccessRequest)
		want string
	}{
		{"bad token", func(r *AccessRequest) { r.Token = "not-a-jwt" }, CodeTokenInvalid},
		{"install disabled", func(r *AccessRequest) { r.Install.Enabled = false }, CodeInstallUnavailable},
		{"consent missing", func(r *AccessRequest) { r.Install.Consent = false }, CodeConsentMissing},
		{"capability undeclared", func(r *AccessRequest) { r.Capability = "admin.destroy" }, CodeCapabilityUndeclared},
		{"scope missing", func(r *AccessRequest) { r.Scope = "notes.admin" }, CodeScopeDenied},
		{"role forbidden", func(r *AccessRequest) {
			r.RequiredRole = RoleOwner
			r.UserRole = RoleMember
		}, CodeRoleForbidden},
		{"trust ceiling", func(r *AccessRequest) {
			r.Grant.Trust = TrustL2Community
			r.EPTrustConfigured = true
			r.EPTrustCeiling = TrustL1Verified
		}, CodeTrustDenied},
		{"path not allowed", func(r *AccessRequest) {
			r.Method = "DELETE"
			r.Path = "/v1/notes/9"
			r.Grant.Rules = []MethodPathRule{{Method: "GET", PathTemplate: "/v1/notes/*"}}
		}, CodePathDenied},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := baseRequest(valid)
			tc.mut(&req)
			d := auth.Authorize(req)
			if d.Allow || d.Code != tc.want {
				t.Fatalf("want %s, got allow=%v code=%s reason=%s", tc.want, d.Allow, d.Code, d.Reason)
			}
		})
	}
}

func TestAuthorizeChecksPathBeforeScopeOnlyAfterEarlierSteps(t *testing.T) {
	issuer, _ := testIssuer(t)
	auth := NewAuthorizer(issuer, NewMemoryRevocationStore(), nil, nil)
	token := mintToken(t, issuer, nil)

	// Token scopes are narrow; a call to an allowed path still needs scope.
	req := baseRequest(token)
	req.Scope = "notes.read"
	req.Method = "GET"
	req.Path = "/v1/notes"
	req.Grant.Rules = []MethodPathRule{{Method: "GET", PathTemplate: "/v1/notes"}}
	if d := auth.Authorize(req); !d.Allow {
		t.Fatalf("expected allow for declared+scoped+allowed path: %s", d.Code)
	}
}

func TestCrossPluginAndInstallBindingReuseDenied(t *testing.T) {
	issuer, _ := testIssuer(t)
	auth := NewAuthorizer(issuer, NewMemoryRevocationStore(), nil, nil)
	token := mintToken(t, issuer, func(in *MintInput) { in.PluginID = "peers.notes" })

	// Grant loaded for a different plugin must not be reusable with this token.
	req := baseRequest(token)
	req.Grant.PluginID = "peers.evil"
	if d := auth.Authorize(req); d.Code != CodeBindingMismatch {
		t.Fatalf("cross-plugin reuse expected binding_mismatch, got %s", d.Code)
	}

	// Install projection for another installation must not satisfy the token.
	req2 := baseRequest(token)
	req2.Install.InstallationID = "inst-other"
	if d := auth.Authorize(req2); d.Code != CodeBindingMismatch {
		t.Fatalf("cross-install reuse expected binding_mismatch, got %s", d.Code)
	}

	// The correctly bound request is allowed.
	if d := auth.Authorize(baseRequest(token)); !d.Allow {
		t.Fatalf("bound request should allow: %s", d.Code)
	}
}

func TestQuotaLimiter(t *testing.T) {
	issuer, _ := testIssuer(t)
	clock := time.Date(2026, 12, 14, 10, 0, 0, 0, time.UTC)
	quota := NewFixedWindowQuota(2, time.Minute).WithClock(func() time.Time { return clock })
	auth := NewAuthorizer(issuer, NewMemoryRevocationStore(), nil, quota)
	token := mintToken(t, issuer, nil)
	for i := 0; i < 2; i++ {
		if d := auth.Authorize(baseRequest(token)); !d.Allow {
			t.Fatalf("request %d should pass quota: %s", i, d.Code)
		}
	}
	if d := auth.Authorize(baseRequest(token)); d.Code != CodeQuotaExceeded {
		t.Fatalf("third request should be quota_exceeded, got %s", d.Code)
	}
}

func TestAllowlistSegmentMatching(t *testing.T) {
	rules := []struct {
		tpl, path string
		want      bool
	}{
		{"/v1/notes", "/v1/notes", true},
		{"/v1/notes/{id}", "/v1/notes/42", true},
		{"/v1/notes/{id}", "/v1/notes/42/extra", false},
		{"/v1/notes/*", "/v1/notes/a/b", true},
		{"/v1/notes/*", "/v1/notes", false},
		{"/v1/notes/*", "/v1/notes-evil", false},
		{"/v1/*", "/v1/x/../etc", false},
		{"/v1/{id}", "/v1/", false},
	}
	for _, tc := range rules {
		if got := MatchPathTemplate(tc.tpl, tc.path); got != tc.want {
			t.Errorf("Match(%q,%q)=%v want %v", tc.tpl, tc.path, got, tc.want)
		}
	}
}

func TestBackendEndpointValidationAndProxyAllow(t *testing.T) {
	loopback := BackendEndpoint{PluginID: "p", Topology: TopologySidecar, BaseURL: "http://127.0.0.1:8080", AllowedPaths: []string{"/sync/*"}}
	if err := loopback.Validate(); err != nil {
		t.Fatalf("loopback sidecar valid: %v", err)
	}
	if !loopback.ProxyTargetAllowed("GET", "/sync/a") {
		t.Fatal("declared wildcard path should be allowed")
	}
	if loopback.ProxyTargetAllowed("GET", "/admin") {
		t.Fatal("undeclared path must be denied")
	}

	badRemote := BackendEndpoint{PluginID: "p", Topology: TopologyRemote, BaseURL: "http://example.com"}
	if err := badRemote.Validate(); err == nil {
		t.Fatal("remote http must be rejected")
	}
	goodRemote := BackendEndpoint{PluginID: "p", Topology: TopologyRemote, BaseURL: "https://api.example.com"}
	if err := goodRemote.Validate(); err != nil {
		t.Fatalf("https remote valid: %v", err)
	}
	lanSidecar := BackendEndpoint{PluginID: "p", Topology: TopologySidecar, BaseURL: "http://10.0.0.5:8080"}
	if err := lanSidecar.Validate(); err == nil {
		t.Fatal("non-loopback sidecar must be rejected")
	}
}
