package hertzadapter

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/cloudwego/hertz/pkg/app"
	"github.com/cloudwego/hertz/pkg/app/server"
	"github.com/cloudwego/hertz/pkg/common/ut"

	"github.com/peers-labs/peers-touch/station/app/subserver/extensibility/gateway"
)

func setup(t *testing.T) (*Handler, *server.Hertz, *gateway.MemoryCatalog) {
	t.Helper()
	issuer, err := gateway.NewIssuer([]byte("0123456789abcdef0123456789abcdef"), "test")
	if err != nil {
		t.Fatal(err)
	}
	catalog := gateway.NewMemoryCatalog()
	catalog.PutPolicy("peers.notes", "1.0.0", "inst-1", gateway.CatalogEntry{
		Grant: gateway.ManifestGrant{
			Trust:                gateway.TrustL0Official,
			DeclaredCapabilities: map[string]bool{"notes.read": true},
			Rules:                []gateway.MethodPathRule{{Method: "GET", PathTemplate: "/v1/notes/{id}"}},
		},
		Install: gateway.InstallState{Exists: true, Enabled: true, Consent: true},
	})
	svc := gateway.NewService(issuer, catalog, gateway.NewMemoryRevocationStore(), gateway.NewMemoryAuditSink(), nil)
	h := New(svc, func(c *app.RequestContext) string {
		return string(c.GetHeader("X-Test-Subject"))
	})
	engine := server.Default()
	engine.POST("/plugin-gateway/tokens", h.Issue)
	engine.POST("/plugin-gateway/adjudicate", h.Adjudicate)
	return h, engine, catalog
}

func TestHTTPIssueAndAdjudicateJourney(t *testing.T) {
	_, engine, _ := setup(t)

	issueBody := `{"pluginId":"peers.notes","pluginVersion":"1.0.0","installationId":"inst-1","deviceId":"d1","scopes":["notes.read"],"ttlSeconds":300}`
	w := ut.PerformRequest(engine.Engine, "POST", "/plugin-gateway/tokens",
		&ut.Body{Body: strings.NewReader(issueBody), Len: len(issueBody)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "X-Test-Subject", Value: "ptid-1"},
	)
	resp := w.Result()
	if resp.StatusCode() != 200 {
		t.Fatalf("issue status=%d body=%s", resp.StatusCode(), resp.Body())
	}
	var issued struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal(resp.Body(), &issued); err != nil || issued.Token == "" {
		t.Fatalf("issue response invalid: %s err=%v", resp.Body(), err)
	}

	adjBody := `{"capability":"notes.read","scope":"notes.read","method":"GET","path":"/v1/notes/7","userRole":"member"}`
	w2 := ut.PerformRequest(engine.Engine, "POST", "/plugin-gateway/adjudicate",
		&ut.Body{Body: strings.NewReader(adjBody), Len: len(adjBody)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "Authorization", Value: "Bearer " + issued.Token},
	)
	if w2.Result().StatusCode() != 200 {
		t.Fatalf("adjudicate status=%d body=%s", w2.Result().StatusCode(), w2.Result().Body())
	}
	var decision map[string]any
	if err := json.Unmarshal(w2.Result().Body(), &decision); err != nil {
		t.Fatal(err)
	}
	if decision["allowed"] != true || decision["code"] != "allow" {
		t.Fatalf("unexpected decision: %v", decision)
	}

	// Undeclared path -> 403 with proto error code.
	badPath := strings.Replace(adjBody, "/v1/notes/7", "/v1/admin", 1)
	w3 := ut.PerformRequest(engine.Engine, "POST", "/plugin-gateway/adjudicate",
		&ut.Body{Body: strings.NewReader(badPath), Len: len(badPath)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "Authorization", Value: "Bearer " + issued.Token},
	)
	if w3.Result().StatusCode() != 403 {
		t.Fatalf("expected 403, got %d", w3.Result().StatusCode())
	}
	var denied map[string]any
	_ = json.Unmarshal(w3.Result().Body(), &denied)
	if denied["code"] != "method_path_denied" || denied["errorCode"] != float64(11008) {
		t.Fatalf("denied payload wrong: %v", denied)
	}

	// Missing bearer -> 401.
	w4 := ut.PerformRequest(engine.Engine, "POST", "/plugin-gateway/adjudicate",
		&ut.Body{Body: strings.NewReader(adjBody), Len: len(adjBody)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
	)
	if w4.Result().StatusCode() != 401 {
		t.Fatalf("expected 401 without token, got %d", w4.Result().StatusCode())
	}
}

func TestHTTPIssueRequiresSubject(t *testing.T) {
	_, engine, _ := setup(t)
	body := `{"pluginId":"peers.notes","pluginVersion":"1.0.0","installationId":"inst-1"}`
	w := ut.PerformRequest(engine.Engine, "POST", "/plugin-gateway/tokens",
		&ut.Body{Body: strings.NewReader(body), Len: len(body)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
	)
	if w.Result().StatusCode() != 401 {
		t.Fatalf("subjectless issue should be 401, got %d", w.Result().StatusCode())
	}
}
