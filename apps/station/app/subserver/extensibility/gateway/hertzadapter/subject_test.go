package hertzadapter

import (
	"context"
	"strings"
	"testing"

	"github.com/cloudwego/hertz/pkg/app"
	"github.com/cloudwego/hertz/pkg/app/server"
	"github.com/cloudwego/hertz/pkg/common/ut"

	coreauth "github.com/peers-labs/peers-touch/station/frame/core/auth"
	hertzauth "github.com/peers-labs/peers-touch/station/frame/core/auth/adapter/hertz"

	"github.com/peers-labs/peers-touch/station/app/subserver/extensibility/gateway"
)

func TestJWTExtractorReadsFrameSubject(t *testing.T) {
	issuer, err := gateway.NewIssuer([]byte("0123456789abcdef0123456789abcdef"), "test")
	if err != nil {
		t.Fatal(err)
	}
	catalog := gateway.NewMemoryCatalog()
	catalog.PutPolicy("p", "1", "i", gateway.CatalogEntry{
		Grant:   gateway.ManifestGrant{Trust: gateway.TrustL0Official},
		Install: gateway.InstallState{Exists: true, Enabled: true, Consent: true},
	})
	svc := gateway.NewService(issuer, catalog, nil, nil, nil)
	h := New(svc, JWTPTIDExtractor)

	engine := server.Default()
	// Simulate the frame RequireJWT wrapper injecting the authenticated subject.
	engine.Use(func(ctx context.Context, c *app.RequestContext) {
		c.Set(string(hertzauth.SubjectContextKey), &coreauth.Subject{ID: "ptid-real"})
		c.Next(ctx)
	})
	h.RegisterRoutes(engine.Engine)

	body := `{"pluginId":"p","pluginVersion":"1","installationId":"i","scopes":[],"ttlSeconds":60}`
	w := ut.PerformRequest(engine.Engine, "POST", PathIssue,
		&ut.Body{Body: strings.NewReader(body), Len: len(body)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
	)
	if w.Result().StatusCode() != 200 {
		t.Fatalf("issue with frame subject should be 200, got %d body=%s",
			w.Result().StatusCode(), w.Result().Body())
	}
}

func TestJWTExtractorFailsClosedWithoutSubject(t *testing.T) {
	issuer, _ := gateway.NewIssuer([]byte("0123456789abcdef0123456789abcdef"), "test")
	svc := gateway.NewService(issuer, gateway.NewMemoryCatalog(), nil, nil, nil)
	h := New(svc, JWTPTIDExtractor)
	engine := server.Default()
	h.RegisterRoutes(engine.Engine)

	body := `{"pluginId":"p","pluginVersion":"1","installationId":"i"}`
	w := ut.PerformRequest(engine.Engine, "POST", PathIssue,
		&ut.Body{Body: strings.NewReader(body), Len: len(body)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
	)
	if w.Result().StatusCode() != 401 {
		t.Fatalf("missing frame subject must be 401, got %d", w.Result().StatusCode())
	}
}
