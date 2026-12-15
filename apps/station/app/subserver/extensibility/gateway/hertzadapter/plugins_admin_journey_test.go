package hertzadapter

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/cloudwego/hertz/pkg/common/ut"

	"github.com/peers-labs/peers-touch/station/app/subserver/extensibility/gateway"
)

// TestAdminInstallUninstallPolicyJourney proves the trusted catalog write
// surface: an admin registers a new verified policy through the D15 chain, the
// policy immediately authorizes the new plugin, validation fails closed, a
// member cannot mint the install scope, and uninstall removes the policy.
func TestAdminInstallUninstallPolicyJourney(t *testing.T) {
	h, engine, _ := setupAdmin(t)

	issue := func(pluginID, version, installation, scopes, role string) string {
		t.Helper()
		body := `{"pluginId":"` + pluginID + `","pluginVersion":"` + version +
			`","installationId":"` + installation + `","scopes":[` + scopes + `],"ttlSeconds":300}`
		w := ut.PerformRequest(engine.Engine, "POST", PathIssue,
			&ut.Body{Body: strings.NewReader(body), Len: len(body)},
			ut.Header{Key: "Content-Type", Value: "application/json"},
			ut.Header{Key: "X-Test-Subject", Value: "ptid-admin"},
			ut.Header{Key: "X-Test-Role", Value: role},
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

	adminToken := issue("peers.dashboard", "0.1.0", "inst-d",
		`"admin.plugins.install","admin.plugins.uninstall"`, "admin")

	// A member cannot obtain the install scope even asking for it.
	memberBody := `{"pluginId":"peers.dashboard","pluginVersion":"0.1.0","installationId":"inst-d","scopes":["admin.plugins.install"]}`
	mw := ut.PerformRequest(engine.Engine, "POST", PathIssue,
		&ut.Body{Body: strings.NewReader(memberBody), Len: len(memberBody)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "X-Test-Subject", Value: "ptid-member"},
		ut.Header{Key: "X-Test-Role", Value: "member"},
	)
	if mw.Result().StatusCode() != http.StatusForbidden {
		t.Fatalf("member install-scope issue must be 403, got %d %s", mw.Result().StatusCode(), mw.Result().Body())
	}

	installBody := `{
      "pluginId":"peers.newtool","pluginVersion":"1.2.3","installationId":"inst-new",
      "trust":1,
      "capabilities":{"notes.read":true},
      "rules":[{"method":"GET","pathTemplate":"/v1/new/{id}"}],
      "install":{"exists":true,"enabled":true,"consent":true}
    }`
	iw := ut.PerformRequest(engine.Engine, "POST", PathPluginsInstall,
		&ut.Body{Body: strings.NewReader(installBody), Len: len(installBody)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "Authorization", Value: "Bearer " + adminToken},
	)
	if iw.Result().StatusCode() != http.StatusOK || !strings.Contains(string(iw.Result().Body()), `"allowed":true`) {
		t.Fatalf("install must succeed: %d %s", iw.Result().StatusCode(), iw.Result().Body())
	}

	// The policy is durably present in the catalog and immediately usable.
	grant, install, ok := h.Service.Catalog.PolicyFor("peers.newtool", "1.2.3", "inst-new")
	if !ok {
		t.Fatal("registered policy missing from catalog")
	}
	if grant.Trust != gateway.TrustL1Verified || !grant.DeclaredCapabilities["notes.read"] ||
		len(grant.Rules) != 1 || !install.Consent || !install.Enabled {
		t.Fatalf("registered entry wrong: grant=%+v install=%+v", grant, install)
	}

	newToken := issue("peers.newtool", "1.2.3", "inst-new", `"notes.read"`, "member")
	allowBody := `{"capability":"notes.read","scope":"notes.read","method":"GET","path":"/v1/new/7"}`
	aw := ut.PerformRequest(engine.Engine, "POST", PathAdjudicate,
		&ut.Body{Body: strings.NewReader(allowBody), Len: len(allowBody)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "Authorization", Value: "Bearer " + newToken},
	)
	if aw.Result().StatusCode() != http.StatusOK || !strings.Contains(string(aw.Result().Body()), `"code":"allow"`) {
		t.Fatalf("newly registered plugin must allow its rule: %d %s", aw.Result().StatusCode(), aw.Result().Body())
	}

	// Validation fails closed.
	for _, bad := range []string{
		`{"pluginId":"","pluginVersion":"1","installationId":"i"}`,
		`{"pluginId":"p.x","pluginVersion":"","installationId":"i"}`,
		`{"pluginId":"p.x","pluginVersion":"1","installationId":"","trust":9}`,
		`{"pluginId":"p.x","pluginVersion":"1","installationId":"i","capabilityRoles":{"a":"superuser"}}`,
		`{"pluginId":"p.x","pluginVersion":"1","installationId":"i","rules":[{"method":"GET","pathTemplate":"../etc"}]}`,
	} {
		w := ut.PerformRequest(engine.Engine, "POST", PathPluginsInstall,
			&ut.Body{Body: strings.NewReader(bad), Len: len(bad)},
			ut.Header{Key: "Content-Type", Value: "application/json"},
			ut.Header{Key: "Authorization", Value: "Bearer " + adminToken},
		)
		if w.Result().StatusCode() != http.StatusBadRequest {
			t.Fatalf("bad policy must be 400, got %d body=%s input=%s", w.Result().StatusCode(), w.Result().Body(), bad)
		}
	}

	// Uninstall removes the policy; the same token then fails closed.
	unBody := `{"pluginId":"peers.newtool","pluginVersion":"1.2.3","installationId":"inst-new"}`
	uw := ut.PerformRequest(engine.Engine, "POST", PathPluginsUninstall,
		&ut.Body{Body: strings.NewReader(unBody), Len: len(unBody)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "Authorization", Value: "Bearer " + adminToken},
	)
	if uw.Result().StatusCode() != http.StatusOK || !strings.Contains(string(uw.Result().Body()), `"uninstalled"`) {
		t.Fatalf("uninstall must succeed: %d %s", uw.Result().StatusCode(), uw.Result().Body())
	}
	if _, _, ok := h.Service.Catalog.PolicyFor("peers.newtool", "1.2.3", "inst-new"); ok {
		t.Fatal("policy must be removed after uninstall")
	}
	after := ut.PerformRequest(engine.Engine, "POST", PathAdjudicate,
		&ut.Body{Body: strings.NewReader(allowBody), Len: len(allowBody)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "Authorization", Value: "Bearer " + newToken},
	)
	if after.Result().StatusCode() == http.StatusOK && strings.Contains(string(after.Result().Body()), `"allowed":true`) {
		t.Fatalf("token of uninstalled plugin must not allow: %s", after.Result().Body())
	}

	// The mutation was audited.
	audit := h.Service.Audit.(*gateway.MemoryAuditSink)
	var sawInstall bool
	for _, e := range audit.Events() {
		if e.Capability == "admin.plugins.install" && e.PluginID == "peers.newtool" {
			sawInstall = true
		}
	}
	if !sawInstall {
		t.Fatal("install mutation must be audited")
	}
}

// TestAdminUninstallByPluginIDMatchesTSClient verifies the TS dashboard client
// which posts only {pluginId}: every installation of that plugin is removed.
func TestAdminUninstallByPluginIDMatchesTSClient(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	for _, inst := range []string{"inst-a", "inst-b"} {
		h.Service.Catalog.(*gateway.MemoryCatalog).PutPolicy("peers.multi", "1.0.0", inst, gateway.CatalogEntry{
			Install: gateway.InstallState{Exists: true, Enabled: true, Consent: true},
		})
	}

	body := `{"pluginId":"peers.dashboard","pluginVersion":"0.1.0","installationId":"inst-d","scopes":["admin.plugins.uninstall"],"ttlSeconds":300}`
	w := ut.PerformRequest(engine.Engine, "POST", PathIssue,
		&ut.Body{Body: strings.NewReader(body), Len: len(body)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "X-Test-Subject", Value: "ptid-admin"},
		ut.Header{Key: "X-Test-Role", Value: "admin"},
	)
	if w.Result().StatusCode() != http.StatusOK {
		t.Fatalf("issue uninstall token: %d %s", w.Result().StatusCode(), w.Result().Body())
	}
	var issued struct {
		Token string `json:"token"`
	}
	_ = json.Unmarshal(w.Result().Body(), &issued)

	unBody := `{"pluginId":"peers.multi"}`
	uw := ut.PerformRequest(engine.Engine, "POST", PathPluginsUninstall,
		&ut.Body{Body: strings.NewReader(unBody), Len: len(unBody)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "Authorization", Value: "Bearer " + issued.Token},
	)
	if uw.Result().StatusCode() != http.StatusOK || !strings.Contains(string(uw.Result().Body()), `"removed":2`) {
		t.Fatalf("plugin-wide uninstall should remove 2: %d %s", uw.Result().StatusCode(), uw.Result().Body())
	}
	for _, inst := range []string{"inst-a", "inst-b"} {
		if _, _, ok := h.Service.Catalog.PolicyFor("peers.multi", "1.0.0", inst); ok {
			t.Fatalf("%s must be removed", inst)
		}
	}
}
