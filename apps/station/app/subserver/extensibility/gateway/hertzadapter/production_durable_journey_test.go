package hertzadapter

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/cloudwego/hertz/pkg/app/server"
	"github.com/cloudwego/hertz/pkg/common/ut"

	coreauth "github.com/peers-labs/peers-touch/station/frame/core/auth"
	hertzauth "github.com/peers-labs/peers-touch/station/frame/core/auth/adapter/hertz"

	"github.com/peers-labs/peers-touch/station/app/subserver/extensibility/gateway"
)

// TestProductionDurableStoresCompositionJourney drives the exact env-built
// production service (FileCatalog + FileRevocationStore + FileAuditSink) through
// real Hertz routes and the real frame RequireJWT provider. It proves the
// operator-facing file env contract is wired end to end without a Station
// process/Postgres; the live make-station boot remains separately UNPROVEN.
func TestProductionDurableStoresCompositionJourney(t *testing.T) {
	dir := t.TempDir()
	catalogPath := filepath.Join(dir, "catalog.json")
	revocationPath := filepath.Join(dir, "revocations.json")
	auditPath := filepath.Join(dir, "audit.jsonl")
	const authSecret = "test-auth-secret-at-least-32-bytes!!"
	const gatewayKey = "0123456789abcdef0123456789abcdef"

	// Pre-seed the durable catalog the way a trusted registration step would:
	// one official plugin with a read rule and an admin revoke capability.
	seed, err := gateway.NewFileCatalog(catalogPath)
	if err != nil {
		t.Fatal(err)
	}
	if err := seed.PutPolicy("peers.notes", "1.2.0", "inst-1", gateway.CatalogEntry{
		Grant: gateway.ManifestGrant{
			Trust:                gateway.TrustL0Official,
			DeclaredCapabilities: map[string]bool{"notes.read": true, "admin.gateway.revoke": true},
			CapabilityRoles:      map[string]gateway.Role{"admin.gateway.revoke": gateway.RoleAdmin},
			Rules:                []gateway.MethodPathRule{{Method: "GET", PathTemplate: "/v1/notes/{id}"}},
		},
		Install: gateway.InstallState{Exists: true, Enabled: true, Consent: true},
	}); err != nil {
		t.Fatal(err)
	}

	t.Setenv(gateway.EnvGatewayKey, gatewayKey)
	t.Setenv(gateway.EnvCatalogFile, catalogPath)
	t.Setenv(gateway.EnvRevocationFile, revocationPath)
	t.Setenv(gateway.EnvAuditFile, auditPath)
	t.Setenv(gateway.EnvAdminPTIDs, "ptid:owner-1")
	t.Setenv("PEERS_AUTH_SECRET", authSecret)

	// This is the same construction ProductionServerHandlers performs.
	cfg, err := gateway.ConfigFromEnv()
	if err != nil {
		t.Fatal(err)
	}
	svc, err := cfg.NewService()
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := svc.Catalog.(*gateway.FileCatalog); !ok {
		t.Fatalf("expected env FileCatalog, got %T", svc.Catalog)
	}
	if _, ok := svc.Revocation.(*gateway.FileRevocationStore); !ok {
		t.Fatalf("expected env FileRevocationStore, got %T", svc.Revocation)
	}
	if _, ok := svc.Audit.(*gateway.FileAuditSink); !ok {
		t.Fatalf("expected env FileAuditSink, got %T", svc.Audit)
	}

	// Real frame JWT provider + a token minted through its own Authenticate.
	provider := coreauth.NewJWTProvider(authSecret, time.Hour)
	_, userToken, err := provider.Authenticate(context.Background(), coreauth.Credentials{SubjectID: "ptid:owner-1"})
	if err != nil {
		t.Fatal(err)
	}

	h := New(svc, JWTPTIDExtractor)
	h.RoleExtractor = JWTRoleExtractor
	engine := server.Default()
	engine.POST(PathIssue, hertzauth.RequireJWT(provider), h.Issue)
	engine.POST(PathAdjudicate, h.Adjudicate)
	engine.POST(PathRevocations, h.Revocations)

	issue := func(scopes string) string {
		body := `{"pluginId":"peers.notes","pluginVersion":"1.2.0","installationId":"inst-1","scopes":[` + scopes + `],"ttlSeconds":60}`
		w := ut.PerformRequest(engine.Engine, "POST", PathIssue,
			&ut.Body{Body: strings.NewReader(body), Len: len(body)},
			ut.Header{Key: "Content-Type", Value: "application/json"},
			ut.Header{Key: "Authorization", Value: "Bearer " + userToken.Value},
		)
		if w.Result().StatusCode() != http.StatusOK {
			t.Fatalf("issue(%s) status=%d body=%s", scopes, w.Result().StatusCode(), w.Result().Body())
		}
		var out struct {
			Token string `json:"token"`
		}
		if err := json.Unmarshal(w.Result().Body(), &out); err != nil || out.Token == "" {
			t.Fatalf("issue token invalid: %s %v", w.Result().Body(), err)
		}
		return out.Token
	}

	notesToken := issue(`"notes.read"`)
	adminToken := issue(`"admin.gateway.revoke"`)

	// Allow through the durable catalog policy.
	allowBody := `{"capability":"notes.read","scope":"notes.read","method":"GET","path":"/v1/notes/42"}`
	w := ut.PerformRequest(engine.Engine, "POST", PathAdjudicate,
		&ut.Body{Body: strings.NewReader(allowBody), Len: len(allowBody)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "Authorization", Value: "Bearer " + notesToken},
	)
	if w.Result().StatusCode() != http.StatusOK || !strings.Contains(string(w.Result().Body()), `"allowed":true`) {
		t.Fatalf("expected allow, status=%d body=%s", w.Result().StatusCode(), w.Result().Body())
	}

	// Operator revokes through the admin endpoint; the file store must flush.
	revBody := `{"installationId":"inst-1"}`
	rw := ut.PerformRequest(engine.Engine, "POST", PathRevocations,
		&ut.Body{Body: strings.NewReader(revBody), Len: len(revBody)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "Authorization", Value: "Bearer " + adminToken},
	)
	if rw.Result().StatusCode() != http.StatusOK {
		t.Fatalf("admin revoke status=%d body=%s", rw.Result().StatusCode(), rw.Result().Body())
	}
	revBytes, err := os.ReadFile(revocationPath)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(revBytes), "inst-1") {
		t.Fatalf("revocation not durably flushed: %s", revBytes)
	}

	// The same notes token is now rejected; the decision reaches the JSONL audit.
	w = ut.PerformRequest(engine.Engine, "POST", PathAdjudicate,
		&ut.Body{Body: strings.NewReader(allowBody), Len: len(allowBody)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "Authorization", Value: "Bearer " + notesToken},
	)
	if !strings.Contains(string(w.Result().Body()), gateway.CodeTokenRevoked) {
		t.Fatalf("expected token_revoked after durable revoke, body=%s", w.Result().Body())
	}

	auditSink, err := gateway.NewFileAuditSink(auditPath)
	if err != nil {
		t.Fatal(err)
	}
	events, err := auditSink.ReadEvents()
	if err != nil {
		t.Fatal(err)
	}
	if len(events) < 3 {
		t.Fatalf("expected durable audit events, got %d", len(events))
	}
	sawRevoke := false
	for _, e := range events {
		if e.ResultCode == gateway.CodeTokenRevoked {
			sawRevoke = true
		}
	}
	if !sawRevoke {
		t.Fatalf("audit log missing token_revoked event: %+v", events)
	}

	// The audit log must never contain the delegated token material.
	auditBytes, err := os.ReadFile(auditPath)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(auditBytes), notesToken) || strings.Contains(string(auditBytes), adminToken) {
		t.Fatal("audit JSONL leaked a delegated token")
	}

	// The thin production wrapper still reports the same enabled mount contract.
	handlers, enabled, err := ProductionServerHandlers()
	if err != nil || !enabled || len(handlers) != 69 {
		t.Fatalf("ProductionServerHandlers env happy path wrong: enabled=%v n=%d err=%v", enabled, len(handlers), err)
	}
}
