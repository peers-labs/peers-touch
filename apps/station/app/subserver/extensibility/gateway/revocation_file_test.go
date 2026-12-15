package gateway

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/golang-jwt/jwt/v5"
)

func claimsWithJTI(jti string) *Claims {
	return &Claims{RegisteredClaims: jwt.RegisteredClaims{ID: jti}}
}

func TestFileRevocationStorePersistsAcrossRestart(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "revocations.json")

	store, err := NewFileRevocationStore(path)
	if err != nil {
		t.Fatal(err)
	}
	store.RevokeJTI("jti-1")
	store.RevokeInstallation("inst-1")
	store.RevokePluginVersion("peers.dashboard", "0.1.0")

	// A new instance reads the durable file (simulating Station restart).
	reopened, err := NewFileRevocationStore(path)
	if err != nil {
		t.Fatal(err)
	}
	claims := claimsWithJTI("jti-1")
	claims.Installation = "inst-1"
	claims.PluginID = "peers.dashboard"
	claims.PluginVersion = "0.1.0"
	if !reopened.IsRevoked(claims) {
		t.Fatal("all three revocation granularities must survive restart")
	}
	if reopened.RevocationCount() != 3 {
		t.Fatalf("expected 3 records, got %d", reopened.RevocationCount())
	}

	// A token only matching one granularity is still revoked.
	if !reopened.IsRevoked(&Claims{Installation: "inst-1"}) {
		t.Fatal("installation revocation must survive")
	}
	if reopened.IsRevoked(claimsWithJTI("other-jti")) {
		t.Fatal("unrelated jti must not be revoked")
	}
}

func TestFileRevocationStoreMissingFileStartsEmpty(t *testing.T) {
	store, err := NewFileRevocationStore(filepath.Join(t.TempDir(), "nested", "r.json"))
	if err != nil {
		t.Fatal(err)
	}
	if store.IsRevoked(claimsWithJTI("x")) {
		t.Fatal("empty store must not revoke")
	}
}

func TestFileRevocationStoreCorruptFileFailsClosed(t *testing.T) {
	path := filepath.Join(t.TempDir(), "revocations.json")
	if err := os.WriteFile(path, []byte("{not json"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := NewFileRevocationStore(path); err == nil {
		t.Fatal("corrupt revocation file must fail construction rather than start empty")
	}
}

func TestFileRevocationStoreAtomicWriteLeavesNoTempFiles(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "r.json")
	store, err := NewFileRevocationStore(path)
	if err != nil {
		t.Fatal(err)
	}
	store.RevokeJTI("j")
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if filepath.Ext(entry.Name()) == ".tmp" || strings.HasPrefix(entry.Name(), ".revocations-") {
			t.Fatalf("temporary file left behind: %s", entry.Name())
		}
	}
}

func TestFileRevocationStoreDedupesAndNormalisesVersionKeys(t *testing.T) {
	path := filepath.Join(t.TempDir(), "r.json")
	store, err := NewFileRevocationStore(path)
	if err != nil {
		t.Fatal(err)
	}
	store.RevokePluginVersion("p", "1.0.0")
	store.RevokePluginVersion("p", "1.0.0")
	if store.RevocationCount() != 1 {
		t.Fatalf("duplicate version revocation must dedupe, count=%d", store.RevocationCount())
	}

	// Hand-edited @ separator is accepted on load.
	if err := os.WriteFile(path, []byte(`{"pluginVersions":["p@1.0.0"]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	reopened, err := NewFileRevocationStore(path)
	if err != nil {
		t.Fatal(err)
	}
	if !reopened.IsRevoked(&Claims{PluginID: "p", PluginVersion: "1.0.0"}) {
		t.Fatal("normalised plugin-version key must revoke")
	}
}
