package hertzadapter

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/cloudwego/hertz/pkg/app"
	"github.com/cloudwego/hertz/pkg/app/server"
	"github.com/cloudwego/hertz/pkg/common/ut"

	"github.com/peers-labs/peers-touch/station/app/subserver/extensibility/gateway"
)

func setupAdmin(t *testing.T) (*Handler, *server.Hertz, *gateway.MemoryRevocationStore) {
	t.Helper()
	issuer, err := gateway.NewIssuer([]byte("0123456789abcdef0123456789abcdef"), "test")
	if err != nil {
		t.Fatal(err)
	}
	catalog := gateway.NewMemoryCatalog()
	adminCaps := []string{
		"admin.overview.read", "admin.plugins.read", "admin.plugins.install",
		"admin.plugins.uninstall", "admin.gateway.revoke", "admin.dashboard.read",
		"admin.dashboard.actor.repair", "admin.dashboard.relay.manage",
		"admin.dashboard.access_gate.manage", "admin.dashboard.security.manage",
		"admin.dashboard.federation.manage", "admin.dashboard.ai.manage",
		"admin.dashboard.oss.manage",
	}
	declared := map[string]bool{}
	roles := map[string]gateway.Role{}
	for _, cap := range adminCaps {
		declared[cap] = true
		roles[cap] = gateway.RoleAdmin
	}
	catalog.PutPolicy("peers.dashboard", "0.1.0", "inst-d", gateway.CatalogEntry{
		Grant: gateway.ManifestGrant{
			Trust:                gateway.TrustL0Official,
			DeclaredCapabilities: declared,
			CapabilityRoles:      roles,
		},
		Install: gateway.InstallState{Exists: true, Enabled: true, Consent: true},
	})
	revocation := gateway.NewMemoryRevocationStore()
	svc := gateway.NewService(issuer, catalog, revocation, gateway.NewMemoryAuditSink(), nil)
	h := New(svc, func(c *app.RequestContext) string { return string(c.GetHeader("X-Test-Subject")) })
	h.RoleExtractor = func(c *app.RequestContext) gateway.Role {
		switch string(c.GetHeader("X-Test-Role")) {
		case "admin", "owner":
			return gateway.RoleAdmin
		case "member":
			return gateway.RoleMember
		default:
			return gateway.RoleAnonymous
		}
	}
	engine := server.Default()
	h.RegisterRoutes(engine.Engine)
	return h, engine, revocation
}

func issueAdminToken(t *testing.T, engine *server.Hertz, role string) string {
	t.Helper()
	body := `{"pluginId":"peers.dashboard","pluginVersion":"0.1.0","installationId":"inst-d","scopes":["admin.overview.read","admin.plugins.read","admin.gateway.revoke","admin.dashboard.read"],"ttlSeconds":300}`
	w := ut.PerformRequest(engine.Engine, "POST", PathIssue,
		&ut.Body{Body: strings.NewReader(body), Len: len(body)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "X-Test-Subject", Value: "ptid-admin"},
		ut.Header{Key: "X-Test-Role", Value: role},
	)
	if w.Result().StatusCode() != http.StatusOK {
		t.Fatalf("issue(%s) status=%d body=%s", role, w.Result().StatusCode(), w.Result().Body())
	}
	var out struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal(w.Result().Body(), &out); err != nil || out.Token == "" {
		t.Fatalf("issue response invalid: %s %v", w.Result().Body(), err)
	}
	return out.Token
}

func TestAdminEndpointsRoleAndRevocationJourney(t *testing.T) {
	_, engine, _ := setupAdmin(t)

	// A member cannot mint an admin-scoped token even though it requests it.
	memberBody := `{"pluginId":"peers.dashboard","pluginVersion":"0.1.0","installationId":"inst-d","scopes":["admin.overview.read"]}`
	w := ut.PerformRequest(engine.Engine, "POST", PathIssue,
		&ut.Body{Body: strings.NewReader(memberBody), Len: len(memberBody)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "X-Test-Subject", Value: "ptid-member"},
		ut.Header{Key: "X-Test-Role", Value: "member"},
	)
	if w.Result().StatusCode() != http.StatusForbidden {
		t.Fatalf("member admin issue must be 403, got %d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
	var denied map[string]any
	_ = json.Unmarshal(w.Result().Body(), &denied)
	if denied["code"] != gateway.CodeRoleForbidden {
		t.Fatalf("expected role_forbidden, got %v", denied)
	}

	adminToken := issueAdminToken(t, engine, "admin")

	// Missing delegated token -> 401 on admin read.
	noAuth := ut.PerformRequest(engine.Engine, "GET", PathOverview, nil)
	if noAuth.Result().StatusCode() != http.StatusUnauthorized {
		t.Fatalf("overview without token must be 401, got %d", noAuth.Result().StatusCode())
	}

	// Admin overview and plugins return the seeded catalog policy.
	ov := ut.PerformRequest(engine.Engine, "GET", PathOverview, nil,
		ut.Header{Key: "Authorization", Value: "Bearer " + adminToken})
	if ov.Result().StatusCode() != http.StatusOK {
		t.Fatalf("admin overview status=%d body=%s", ov.Result().StatusCode(), ov.Result().Body())
	}
	var overview struct {
		Allowed  bool `json:"allowed"`
		Overview struct {
			PluginCount         int `json:"pluginCount"`
			EnabledCount        int `json:"enabledCount"`
			PendingConsentCount int `json:"pendingConsentCount"`
		} `json:"overview"`
	}
	if err := json.Unmarshal(ov.Result().Body(), &overview); err != nil || !overview.Allowed {
		t.Fatalf("overview payload invalid: %s %v", ov.Result().Body(), err)
	}
	if overview.Overview.PluginCount != 1 || overview.Overview.EnabledCount != 1 {
		t.Fatalf("unexpected overview counts: %+v", overview.Overview)
	}

	pl := ut.PerformRequest(engine.Engine, "GET", PathPlugins, nil,
		ut.Header{Key: "Authorization", Value: "Bearer " + adminToken})
	if pl.Result().StatusCode() != http.StatusOK || !strings.Contains(string(pl.Result().Body()), "peers.dashboard") {
		t.Fatalf("plugins list wrong: %d %s", pl.Result().StatusCode(), pl.Result().Body())
	}
	// The nested install projection must use the camelCase wire keys the
	// lynx-web dashboard client reads (install.exists/enabled/consent).
	var pluginsWire struct {
		Allowed bool `json:"allowed"`
		Plugins []struct {
			PluginID string `json:"pluginId"`
			Install  struct {
				InstallationID string `json:"installationId"`
				Exists         bool   `json:"exists"`
				Enabled        bool   `json:"enabled"`
				Consent        bool   `json:"consent"`
			} `json:"install"`
		} `json:"plugins"`
	}
	if err := json.Unmarshal(pl.Result().Body(), &pluginsWire); err != nil || !pluginsWire.Allowed || len(pluginsWire.Plugins) != 1 {
		t.Fatalf("plugins wire invalid: %s %v", pl.Result().Body(), err)
	}
	row := pluginsWire.Plugins[0]
	if row.PluginID != "peers.dashboard" || row.Install.InstallationID != "inst-d" ||
		!row.Install.Exists || !row.Install.Enabled || !row.Install.Consent {
		t.Fatalf("install wire must be camelCase booleans, got %+v", row.Install)
	}

	// Admin revokes the installation.
	revBody := `{"installationId":"inst-d"}`
	rv := ut.PerformRequest(engine.Engine, "POST", PathRevocations,
		&ut.Body{Body: strings.NewReader(revBody), Len: len(revBody)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "Authorization", Value: "Bearer " + adminToken},
	)
	if rv.Result().StatusCode() != http.StatusOK {
		t.Fatalf("revoke status=%d body=%s", rv.Result().StatusCode(), rv.Result().Body())
	}

	// The same delegated token is now rejected immediately on any admin read.
	after := ut.PerformRequest(engine.Engine, "GET", PathOverview, nil,
		ut.Header{Key: "Authorization", Value: "Bearer " + adminToken})
	if after.Result().StatusCode() != http.StatusForbidden {
		t.Fatalf("revoked token must be 403, got %d", after.Result().StatusCode())
	}
	var revokedDecision map[string]any
	_ = json.Unmarshal(after.Result().Body(), &revokedDecision)
	if revokedDecision["code"] != gateway.CodeTokenRevoked {
		t.Fatalf("expected token_revoked, got %v", revokedDecision)
	}
}

func TestRevocationRequiresTarget(t *testing.T) {
	_, engine, _ := setupAdmin(t)
	token := issueAdminToken(t, engine, "owner")
	w := ut.PerformRequest(engine.Engine, "POST", PathRevocations,
		&ut.Body{Body: strings.NewReader(`{}`), Len: 2},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "Authorization", Value: "Bearer " + token},
	)
	if w.Result().StatusCode() != http.StatusBadRequest {
		t.Fatalf("empty revocation target must be 400, got %d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
}
