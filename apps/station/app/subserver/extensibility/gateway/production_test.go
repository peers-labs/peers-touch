package gateway

import (
	"os"
	"path/filepath"
	"testing"
)

func TestConfigFromEnvRejectsShortOrMissingKey(t *testing.T) {
	t.Setenv(EnvGatewayKey, "")
	if _, err := ConfigFromEnv(); err == nil {
		t.Fatal("missing key must fail")
	}
	t.Setenv(EnvGatewayKey, "too-short")
	if _, err := ConfigFromEnv(); err == nil {
		t.Fatal("short key must fail")
	}
}

func TestConfigFromEnvBuildsService(t *testing.T) {
	t.Setenv(EnvGatewayKey, "0123456789abcdef0123456789abcdef")
	t.Setenv(EnvRevocationFile, "")
	t.Setenv(EnvAuditFile, "")
	t.Setenv(EnvCatalogFile, "")
	t.Setenv(EnvAdminPTIDs, "")
	cfg, err := ConfigFromEnv()
	if err != nil {
		t.Fatal(err)
	}
	svc, err := cfg.NewService()
	if err != nil {
		t.Fatal(err)
	}
	if svc.Issuer == nil || svc.Catalog == nil || svc.Revocation == nil || svc.Quota == nil {
		t.Fatal("service defaults must be wired")
	}

	// The constructed issuer signs and verifies.
	token, _, err := svc.Issuer.Mint(MintInput{
		PluginID: "p", PluginVersion: "1", Installation: "i", SubjectPTID: "u",
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Issuer.Verify(token); err != nil {
		t.Fatalf("env-key issuer roundtrip: %v", err)
	}
}

func TestConfigFromEnvWiresDurableRevocationAcrossInstances(t *testing.T) {
	revocationPath := filepath.Join(t.TempDir(), "revocations.json")
	t.Setenv(EnvGatewayKey, "0123456789abcdef0123456789abcdef")
	t.Setenv(EnvRevocationFile, revocationPath)
	t.Setenv(EnvAuditFile, "")
	t.Setenv(EnvCatalogFile, "")

	cfg, err := ConfigFromEnv()
	if err != nil {
		t.Fatal(err)
	}
	svc, err := cfg.NewService()
	if err != nil {
		t.Fatal(err)
	}
	svc.Revocation.RevokeInstallation("inst-persist")

	// A fresh service from the same env/path (Station restart) sees the revoke.
	cfg2, err := ConfigFromEnv()
	if err != nil {
		t.Fatal(err)
	}
	svc2, err := cfg2.NewService()
	if err != nil {
		t.Fatal(err)
	}
	if !svc2.Revocation.IsRevoked(&Claims{Installation: "inst-persist"}) {
		t.Fatal("revocation configured via env must survive service restart")
	}
}

func TestConfigFromEnvCorruptRevocationFileFailsService(t *testing.T) {
	revocationPath := filepath.Join(t.TempDir(), "revocations.json")
	if err := os.WriteFile(revocationPath, []byte("{bad"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv(EnvGatewayKey, "0123456789abcdef0123456789abcdef")
	t.Setenv(EnvRevocationFile, revocationPath)
	cfg, err := ConfigFromEnv()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := cfg.NewService(); err == nil {
		t.Fatal("corrupt revocation file must fail NewService (fail closed)")
	}
}

func TestParseAdminPTIDsTrimsDedupesAndDropsEmpty(t *testing.T) {
	got := ParseAdminPTIDs(" ptid:owner , ptid:admin,,ptid:owner, ")
	if len(got) != 2 || got[0] != "ptid:owner" || got[1] != "ptid:admin" {
		t.Fatalf("unexpected parsed PTIDs: %#v", got)
	}
	if NewOwnerAllowlistResolver(nil) != nil {
		t.Fatal("empty allowlist must yield nil resolver")
	}
}

func TestConfigAllowlistGrantsOwnerOnlyToListedPTIDs(t *testing.T) {
	t.Setenv(EnvGatewayKey, "0123456789abcdef0123456789abcdef")
	t.Setenv(EnvRevocationFile, "")
	t.Setenv(EnvAuditFile, "")
	t.Setenv(EnvCatalogFile, "")
	t.Setenv(EnvAdminPTIDs, "ptid:owner")
	cfg, err := ConfigFromEnv()
	if err != nil {
		t.Fatal(err)
	}
	svc, err := cfg.NewService()
	if err != nil {
		t.Fatal(err)
	}
	if svc.Roles == nil {
		t.Fatal("allowlist should install a RoleResolver")
	}
	if role, ok := svc.Roles.ResolveRole(nil, "ptid:owner"); !ok || role != RoleOwner {
		t.Fatalf("listed PTID must be owner, got %q ok=%v", role, ok)
	}
	if role, ok := svc.Roles.ResolveRole(nil, "ptid:other"); ok || role != RoleAnonymous {
		t.Fatalf("unlisted PTID must resolve anonymous/false, got %q ok=%v", role, ok)
	}
}
