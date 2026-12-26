package gateway

import (
	"context"
	"path/filepath"
	"testing"
)

func TestBootstrapFirstOwnerWinsOnce(t *testing.T) {
	c := NewMemoryCatalog()

	claimed, err := c.BootstrapFirstOwner("ptid:first")
	if err != nil || !claimed {
		t.Fatalf("first bootstrap should claim: claimed=%v err=%v", claimed, err)
	}
	if !c.IsOwner("ptid:first") {
		t.Fatal("first subject must be owner")
	}

	claimed, err = c.BootstrapFirstOwner("ptid:second")
	if err != nil || claimed {
		t.Fatalf("second bootstrap must not claim: claimed=%v err=%v", claimed, err)
	}
	if c.IsOwner("ptid:second") {
		t.Fatal("second subject must not become owner")
	}
	if got := c.ListOwners(); len(got) != 1 || got[0] != "ptid:first" {
		t.Fatalf("owners wrong: %v", got)
	}
}

func TestBootstrapFirstOwnerRejectsEmpty(t *testing.T) {
	c := NewMemoryCatalog()
	if claimed, _ := c.BootstrapFirstOwner(""); claimed {
		t.Fatal("empty subject must not bootstrap")
	}
}

func TestAddOwnerAndRoleResolution(t *testing.T) {
	c := NewMemoryCatalog()
	if err := c.AddOwner("ptid:alice"); err != nil {
		t.Fatal(err)
	}
	if role, ok := c.ResolveRole(context.Background(), "ptid:alice"); !ok || role != RoleOwner {
		t.Fatalf("alice should resolve owner: role=%v ok=%v", role, ok)
	}
	if role, ok := c.ResolveRole(context.Background(), "ptid:bob"); ok || role != RoleAnonymous {
		t.Fatalf("bob should be unknown to resolver: role=%v ok=%v", role, ok)
	}
	if err := c.AddOwner("ptid:alice"); err != nil {
		t.Fatal("idempotent add must not error")
	}
}

func TestFileCatalogOwnersPersistAndReload(t *testing.T) {
	path := filepath.Join(t.TempDir(), "catalog.json")
	fc, err := NewFileCatalog(path)
	if err != nil {
		t.Fatal(err)
	}
	if claimed, err := fc.BootstrapFirstOwner("ptid:owner"); err != nil || !claimed {
		t.Fatalf("bootstrap: claimed=%v err=%v", claimed, err)
	}

	reloaded, err := NewFileCatalog(path)
	if err != nil {
		t.Fatal(err)
	}
	if !reloaded.IsOwner("ptid:owner") {
		t.Fatal("owner must survive reload")
	}
	if claimed, _ := reloaded.BootstrapFirstOwner("ptid:intruder"); claimed {
		t.Fatal("reloaded catalog must still reject a second bootstrap")
	}
}

func TestProductionConfigSeedsEnvOwnersIntoCatalog(t *testing.T) {
	cfg := ProductionConfig{
		Key:        []byte("0123456789abcdef0123456789abcdef"),
		AdminPTIDs: []string{"ptid:seed-owner"},
		Catalog:    NewMemoryCatalog(),
	}
	svc, err := cfg.NewService()
	if err != nil {
		t.Fatal(err)
	}
	if role, ok := svc.Roles.ResolveRole(context.Background(), "ptid:seed-owner"); !ok || role != RoleOwner {
		t.Fatalf("env seed owner not authoritative: role=%v ok=%v", role, ok)
	}
}
