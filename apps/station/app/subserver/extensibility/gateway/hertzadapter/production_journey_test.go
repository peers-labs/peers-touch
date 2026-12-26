package hertzadapter

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"

	"github.com/cloudwego/hertz/pkg/app/server"
	"github.com/cloudwego/hertz/pkg/common/ut"

	coreauth "github.com/peers-labs/peers-touch/station/frame/core/auth"
	hertzauth "github.com/peers-labs/peers-touch/station/frame/core/auth/adapter/hertz"
	frameserver "github.com/peers-labs/peers-touch/station/frame/core/server"

	"github.com/peers-labs/peers-touch/station/app/subserver/extensibility/gateway"
)

// journeyUserProvider is a deterministic identity provider for the transport
// journey. The gateway decision chain under test is fully real; only the
// upstream Station JWT signature check is stubbed at the Provider boundary.
type journeyUserProvider struct{}

func (journeyUserProvider) Method() coreauth.Method { return coreauth.MethodJWT }
func (journeyUserProvider) Authenticate(context.Context, coreauth.Credentials) (*coreauth.Subject, *coreauth.Token, error) {
	return nil, nil, errors.New("not used")
}
func (journeyUserProvider) Validate(_ context.Context, token string) (*coreauth.Subject, error) {
	if token == "station-user-jwt" {
		return &coreauth.Subject{ID: "ptid-user-1"}, nil
	}
	return nil, errors.New("invalid user jwt")
}
func (journeyUserProvider) Revoke(context.Context, string) error { return nil }

type journeyResponse struct {
	Allowed   bool   `json:"allowed"`
	Code      string `json:"code"`
	Token     string `json:"token"`
	ExpiresAt string `json:"expiresAt"`
}

func performJSON(t *testing.T, engine *server.Hertz, method, path, body, bearer string) *journeyResponse {
	t.Helper()
	reader := strings.NewReader(body)
	headers := []ut.Header{{Key: "Content-Type", Value: "application/json"}}
	if bearer != "" {
		headers = append(headers, ut.Header{Key: "Authorization", Value: "Bearer " + bearer})
	}
	w := ut.PerformRequest(engine.Engine, method, path, &ut.Body{Body: reader, Len: len(body)}, headers...)
	resp := w.Result()
	var out journeyResponse
	if err := json.Unmarshal(resp.Body(), &out); err != nil {
		t.Fatalf("decode response status=%d body=%q: %v", resp.StatusCode(), string(resp.Body()), err)
	}
	return &out
}

// TestProductionMountIssueAdjudicateRevokeJourney proves the exact production
// composition over real Hertz + the real frame RequireJWT middleware:
// user JWT -> delegated token -> allow -> path denial -> revoke -> deny.
func TestProductionMountIssueAdjudicateRevokeJourney(t *testing.T) {
	issuer, err := gateway.NewIssuer([]byte("0123456789abcdef0123456789abcdef"), "journey")
	if err != nil {
		t.Fatal(err)
	}
	catalog := gateway.NewMemoryCatalog()
	revocation := gateway.NewMemoryRevocationStore()
	audit := gateway.NewMemoryAuditSink()
	catalog.PutPolicy("peers.notes", "1.2.0", "inst-1", gateway.CatalogEntry{
		Grant: gateway.ManifestGrant{
			Trust:                gateway.TrustL0Official,
			DeclaredCapabilities: map[string]bool{"notes.read": true},
			Rules:                []gateway.MethodPathRule{{Method: "GET", PathTemplate: "/v1/notes/{id}"}},
		},
		Install: gateway.InstallState{Exists: true, Enabled: true, Consent: true},
	})
	svc := gateway.NewService(issuer, catalog, revocation, audit, nil)
	h := New(svc, JWTPTIDExtractor)

	engine := server.Default()
	// Same middleware wiring as NewServerHandlers / the frame composition root.
	engine.POST(PathIssue, hertzauth.RequireJWT(journeyUserProvider{}), h.Issue)
	engine.POST(PathAdjudicate, h.Adjudicate)

	issueBody := `{"pluginId":"peers.notes","pluginVersion":"1.2.0","installationId":"inst-1","scopes":["notes.read"],"ttlSeconds":60}`

	// 1. Issue fails closed without a Station user JWT.
	if w := ut.PerformRequest(engine.Engine, "POST", PathIssue,
		&ut.Body{Body: strings.NewReader(issueBody), Len: len(issueBody)},
		ut.Header{Key: "Content-Type", Value: "application/json"}); w.Result().StatusCode() != http.StatusUnauthorized {
		t.Fatalf("issue without user JWT must be 401, got %d", w.Result().StatusCode())
	}

	// 2. A valid user JWT mints a narrow delegated token.
	issued := performJSON(t, engine, "POST", PathIssue, issueBody, "station-user-jwt")
	if issued.Token == "" {
		t.Fatalf("expected delegated token, got %+v", issued)
	}

	// 3. The delegated token allows the declared method/path.
	allowBody := `{"capability":"notes.read","scope":"notes.read","method":"GET","path":"/v1/notes/42","userRole":"member"}`
	allowed := performJSON(t, engine, "POST", PathAdjudicate, allowBody, issued.Token)
	if !allowed.Allowed || allowed.Code != gateway.CodeAllow {
		t.Fatalf("expected allow, got %+v", allowed)
	}

	// 4. A path outside the manifest allowlist is denied.
	denyBody := `{"capability":"notes.read","scope":"notes.read","method":"GET","path":"/v1/admin","userRole":"member"}`
	denied := performJSON(t, engine, "POST", PathAdjudicate, denyBody, issued.Token)
	if denied.Allowed || denied.Code != gateway.CodePathDenied {
		t.Fatalf("expected method_path_denied, got %+v", denied)
	}

	// 5. Installation revocation is immediate and fail-closed.
	revocation.RevokeInstallation("inst-1")
	revoked := performJSON(t, engine, "POST", PathAdjudicate, allowBody, issued.Token)
	if revoked.Allowed || revoked.Code != gateway.CodeTokenRevoked {
		t.Fatalf("expected token_revoked, got %+v", revoked)
	}

	if len(audit.Events()) < 3 {
		t.Fatalf("expected audit events for allow/deny/revoke decisions, got %d", len(audit.Events()))
	}
}

// TestNewServerHandlersShape locks the composition contract: eight routes,
// issue + host-register behind the user JWT middleware, adjudicate + admin
// endpoints self-authenticating the delegated token.
func TestNewServerHandlersShape(t *testing.T) {
	svc := gateway.NewService(nil, gateway.NewMemoryCatalog(), nil, nil, nil)
	handlers := NewServerHandlers(svc, journeyUserProvider{})
	if len(handlers) != 69 {
		t.Fatalf("expected 69 handlers, got %d", len(handlers))
	}
	byPath := map[string]frameserver.Handler{}
	for _, h := range handlers {
		if h.Method() != frameserver.POST && h.Method() != frameserver.GET {
			t.Fatalf("%s has unexpected method %s", h.Path(), h.Method())
		}
		byPath[h.Path()] = h
	}
	for _, path := range []string{PathIssue, PathAdjudicate, PathOverview, PathPlugins, PathPluginsInstall, PathPluginsUninstall, PathRevocations, PathHostRegister} {
		if _, ok := byPath[path]; !ok {
			t.Fatalf("missing handler path %s", path)
		}
	}
	if byPath[PathOverview].Method() != frameserver.GET || byPath[PathPlugins].Method() != frameserver.GET {
		t.Fatal("overview/plugins must be GET")
	}
	if byPath[PathRevocations].Method() != frameserver.POST {
		t.Fatal("revocations must be POST")
	}
	if byPath[PathPluginsInstall].Method() != frameserver.POST || byPath[PathPluginsUninstall].Method() != frameserver.POST {
		t.Fatal("install/uninstall must be POST")
	}
	if byPath[PathHostRegister].Method() != frameserver.POST {
		t.Fatal("host register must be POST")
	}
}

// TestProductionServerHandlersEnvGate proves the optional surface is off by
// default and only mounts when the operator supplies a valid key.
func TestProductionServerHandlersEnvGate(t *testing.T) {
	t.Setenv(gateway.EnvGatewayKey, "")
	if handlers, enabled, err := ProductionServerHandlers(); err != nil || enabled || handlers != nil {
		t.Fatalf("without key expect disabled/no handlers/no error, got enabled=%v handlers=%d err=%v", enabled, len(handlers), err)
	}

	t.Setenv(gateway.EnvGatewayKey, "too-short")
	if _, enabled, err := ProductionServerHandlers(); err == nil || enabled {
		t.Fatalf("short key must error and stay disabled, got enabled=%v err=%v", enabled, err)
	}

	t.Setenv(gateway.EnvGatewayKey, "0123456789abcdef0123456789abcdef")
	t.Setenv("PEERS_AUTH_SECRET", "test-auth-secret-at-least-32-bytes!!")
	handlers, enabled, err := ProductionServerHandlers()
	if err != nil || !enabled || len(handlers) != 69 {
		t.Fatalf("valid env expect 69 enabled handlers, got enabled=%v n=%d err=%v", enabled, len(handlers), err)
	}
}
