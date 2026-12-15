package hertzadapter

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/cloudwego/hertz/pkg/app/server"
	"github.com/cloudwego/hertz/pkg/common/ut"

	coreauth "github.com/peers-labs/peers-touch/station/frame/core/auth"
	hertzauth "github.com/peers-labs/peers-touch/station/frame/core/auth/adapter/hertz"

	"github.com/peers-labs/peers-touch/station/app/subserver/extensibility/gateway"
)

// TestHostRegisterRequireJWTAllowlistJourney drives the host route through the
// REAL frame RequireJWT middleware and the authoritative PTID allowlist
// resolver (the production composition). A valid owner JWT that carries no
// role attribute must still bootstrap the policy because the allowlist is the
// decisive role source; an unlisted subject is rejected even with a valid JWT.
func TestHostRegisterRequireJWTAllowlistJourney(t *testing.T) {
	const secret = "test-auth-secret-at-least-32-bytes!!"
	t.Setenv("PEERS_AUTH_SECRET", secret)
	issuer, err := gateway.NewIssuer([]byte("0123456789abcdef0123456789abcdef"), "test")
	if err != nil {
		t.Fatal(err)
	}
	catalog := gateway.NewMemoryCatalog()
	svc := gateway.NewService(issuer, catalog, gateway.NewMemoryRevocationStore(), gateway.NewMemoryAuditSink(), nil)
	svc.Roles = gateway.NewOwnerAllowlistResolver([]string{"ptid:owner-1"})

	provider := coreauth.NewJWTProvider(secret, time.Hour)
	h := New(svc, JWTPTIDExtractor)
	h.RoleExtractor = JWTRoleExtractor
	engine := server.Default()
	engine.POST(PathHostRegister, hertzauth.RequireJWT(provider), h.HostRegister)

	mintJWT := func(subject string) string {
		_, token, err := provider.Authenticate(context.Background(), coreauth.Credentials{SubjectID: subject})
		if err != nil {
			t.Fatalf("mint jwt for %s: %v", subject, err)
		}
		return token.Value
	}

	body := `{
		"pluginId":"peers.jwtboot","pluginVersion":"1.0.0","installationId":"peers.jwtboot@r1",
		"install":{"exists":true,"enabled":true,"consent":true,"installationId":"peers.jwtboot@r1"}
	}`
	perform := func(auth string) int {
		headers := []ut.Header{{Key: "Content-Type", Value: "application/json"}}
		if auth != "" {
			headers = append(headers, ut.Header{Key: "Authorization", Value: auth})
		}
		w := ut.PerformRequest(engine.Engine, "POST", PathHostRegister,
			&ut.Body{Body: strings.NewReader(body), Len: len(body)}, headers...)
		return w.Result().StatusCode()
	}

	// No credentials -> RequireJWT rejects before the handler.
	if status := perform(""); status != http.StatusUnauthorized {
		t.Fatalf("missing JWT must be 401, got %d", status)
	}

	// Valid JWT for an unlisted subject with no role attribute -> 403.
	if status := perform("Bearer " + mintJWT("ptid:stranger")); status != http.StatusForbidden {
		t.Fatalf("unlisted subject must be 403, got %d", status)
	}

	// Allowlisted owner (JWT has no role claim) -> 200 and policy persisted.
	if status := perform("Bearer " + mintJWT("ptid:owner-1")); status != http.StatusOK {
		t.Fatalf("allowlisted owner must be 200, got %d", status)
	}
	if _, _, ok := catalog.PolicyFor("peers.jwtboot", "1.0.0", "peers.jwtboot@r1"); !ok {
		t.Fatal("owner host registration must persist the catalog policy")
	}
}
