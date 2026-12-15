package gateway

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func sampleCatalogEntry() CatalogEntry {
	return CatalogEntry{
		Grant: ManifestGrant{
			PluginID:             "peers.dashboard",
			Trust:                TrustL0Official,
			DeclaredCapabilities: map[string]bool{"admin.plugins.read": true, "notes.read": true},
			CapabilityRoles:      map[string]Role{"admin.plugins.read": RoleAdmin},
			Rules:                []MethodPathRule{{Method: "GET", PathTemplate: "/v1/notes/*"}},
		},
		Install: InstallState{InstallationID: "inst-1", Exists: true, Enabled: true, Consent: true},
	}
}

func TestFileCatalogPersistsPolicyAndAgentsAcrossReopen(t *testing.T) {
	path := filepath.Join(t.TempDir(), "catalog.json")
	cat, err := NewFileCatalog(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := cat.PutPolicy("peers.dashboard", "0.1.0", "inst-1", sampleCatalogEntry()); err != nil {
		t.Fatal(err)
	}
	if err := cat.PutAgent("ptid:owner", "reports", "agent-42"); err != nil {
		t.Fatal(err)
	}
	if err := cat.SetDefaultAgent("ptid:owner", "agent-default"); err != nil {
		t.Fatal(err)
	}

	// Reopen (simulates Station restart) and verify the full state survives.
	reopened, err := NewFileCatalog(path)
	if err != nil {
		t.Fatal(err)
	}
	grant, install, ok := reopened.PolicyFor("peers.dashboard", "0.1.0", "inst-1")
	if !ok {
		t.Fatal("policy missing after reopen")
	}
	if grant.Trust != TrustL0Official || !grant.DeclaredCapabilities["admin.plugins.read"] {
		t.Fatalf("grant not restored: %+v", grant)
	}
	if role, ok := grant.RequiredRoleFor("admin.plugins.read"); !ok || role != RoleAdmin {
		t.Fatalf("capability role not restored: %+v %v", role, ok)
	}
	if len(grant.Rules) != 1 || grant.Rules[0].PathTemplate != "/v1/notes/*" {
		t.Fatalf("rules not restored: %+v", grant.Rules)
	}
	if !install.Enabled || !install.Consent || install.InstallationID != "inst-1" {
		t.Fatalf("install state not restored: %+v", install)
	}
	if id, ok := reopened.ResolveAgent("reports", "ptid:owner"); !ok || id != "agent-42" {
		t.Fatalf("agent roster not restored: id=%q ok=%v", id, ok)
	}
	if id, ok := reopened.ResolveAgent("default", "ptid:owner"); !ok || id != "agent-default" {
		t.Fatalf("default agent not restored: id=%q ok=%v", id, ok)
	}
	if id, ok := reopened.ResolveAgent("reports", "ptid:stranger"); ok || id != "" {
		t.Fatal("agent must be isolated per subject")
	}

	policies := reopened.ListPolicies()
	if len(policies) != 1 || policies[0].PluginID != "peers.dashboard" || policies[0].Install.Enabled != true {
		t.Fatalf("list projection wrong: %+v", policies)
	}
}

func TestFileCatalogMissingFileStartsEmpty(t *testing.T) {
	cat, err := NewFileCatalog(filepath.Join(t.TempDir(), "absent.json"))
	if err != nil {
		t.Fatal(err)
	}
	if _, _, ok := cat.PolicyFor("p", "1", "i"); ok {
		t.Fatal("missing catalog must start empty")
	}
}

func TestFileCatalogCorruptFileFailsClosed(t *testing.T) {
	path := filepath.Join(t.TempDir(), "catalog.json")
	if err := os.WriteFile(path, []byte("{not-json"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := NewFileCatalog(path); err == nil {
		t.Fatal("corrupt catalog must fail construction (fail closed)")
	}
}

func TestFileCatalogRequiresPath(t *testing.T) {
	if _, err := NewFileCatalog(""); err == nil {
		t.Fatal("empty catalog path must fail")
	}
}

func TestFileCatalogWriteLeavesNoTempFile(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "catalog.json")
	cat, err := NewFileCatalog(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := cat.PutPolicy("p", "1", "i", CatalogEntry{Install: InstallState{Exists: true}}); err != nil {
		t.Fatal(err)
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range entries {
		if filepath.Ext(e.Name()) == ".tmp" || strings.HasPrefix(e.Name(), ".catalog-") {
			t.Fatalf("temp file left behind: %s", e.Name())
		}
	}
}

func TestFileCatalogWritePolicyAndRemovePersists(t *testing.T) {
	path := filepath.Join(t.TempDir(), "catalog.json")
	cat, err := NewFileCatalog(path)
	if err != nil {
		t.Fatal(err)
	}
	entry := sampleCatalogEntry()
	if err := cat.RegisterPolicy("peers.dashboard", "0.1.0", "inst-1", entry); err != nil {
		t.Fatal(err)
	}
	if err := cat.RemovePolicy("peers.dashboard", "0.1.0", "inst-1"); err != nil {
		t.Fatal(err)
	}

	reopened, err := NewFileCatalog(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, ok := reopened.PolicyFor("peers.dashboard", "0.1.0", "inst-1"); ok {
		t.Fatal("removed policy must not survive reopen")
	}

	// Re-register through the writer and confirm it survives another reopen.
	if err := reopened.RegisterPolicy("peers.again", "1.0.0", "i", CatalogEntry{
		Install: InstallState{Exists: true, Enabled: true, Consent: true},
	}); err != nil {
		t.Fatal(err)
	}
	again, err := NewFileCatalog(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, ok := again.PolicyFor("peers.again", "1.0.0", "i"); !ok {
		t.Fatal("registered policy must survive reopen")
	}
}

func TestConfigFromEnvWiresDurableCatalog(t *testing.T) {
	catalogPath := filepath.Join(t.TempDir(), "catalog.json")
	t.Setenv(EnvGatewayKey, "0123456789abcdef0123456789abcdef")
	t.Setenv(EnvCatalogFile, catalogPath)

	cfg, err := ConfigFromEnv()
	if err != nil {
		t.Fatal(err)
	}
	svc, err := cfg.NewService()
	if err != nil {
		t.Fatal(err)
	}
	fileCatalog, ok := svc.Catalog.(*FileCatalog)
	if !ok {
		t.Fatalf("expected FileCatalog from env, got %T", svc.Catalog)
	}
	if err := fileCatalog.PutPolicy("peers.dashboard", "0.1.0", "inst-env", sampleCatalogEntry()); err != nil {
		t.Fatal(err)
	}

	reopened, err := NewFileCatalog(catalogPath)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, ok := reopened.PolicyFor("peers.dashboard", "0.1.0", "inst-env"); !ok {
		t.Fatal("env-wired catalog policy not durable across reopen")
	}
}

func TestConfigFromEnvCorruptCatalogFailsService(t *testing.T) {
	catalogPath := filepath.Join(t.TempDir(), "catalog.json")
	if err := os.WriteFile(catalogPath, []byte("{bad"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv(EnvGatewayKey, "0123456789abcdef0123456789abcdef")
	t.Setenv(EnvCatalogFile, catalogPath)
	cfg, err := ConfigFromEnv()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := cfg.NewService(); err == nil {
		t.Fatal("corrupt catalog must fail NewService (fail closed)")
	}
}
