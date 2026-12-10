package persistence

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func newEnrollmentTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := "file:ppl-token-" + t.Name() + "?mode=memory&cache=shared"
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(&ProviderPluginInstallation{}, &ProviderPluginEnrollmentToken{}); err != nil {
		t.Fatalf("automigrate: %v", err)
	}
	if err := MigrateProviderPluginIndexes(db); err != nil {
		t.Fatalf("plugin indexes: %v", err)
	}
	if err := MigrateProviderPluginEnrollmentIndexes(db); err != nil {
		t.Fatalf("enrollment indexes: %v", err)
	}
	return db
}

func seedInstallation(t *testing.T, db *gorm.DB) *ProviderPluginInstallation {
	t.Helper()
	row := &ProviderPluginInstallation{
		PluginID: "llmbox", Version: "0.2.0", Kind: ProviderPluginKindModel,
		PackagePath: "p", EntryPath: "bin", Status: ProviderPluginStatusProbing,
		EnrollmentRequired: true,
	}
	row.ID = uuid.NewString()
	if err := db.Create(row).Error; err != nil {
		t.Fatalf("seed installation: %v", err)
	}
	return row
}

func TestEnrollmentTokenRotateAndActiveUniqueness(t *testing.T) {
	db := newEnrollmentTestDB(t)
	ctx := context.Background()
	inst := seedInstallation(t, db)
	repo := NewProviderPluginEnrollmentTokenRepository(db)
	now := time.Now().UTC()

	mk := func(id, status string) *ProviderPluginEnrollmentToken {
		return &ProviderPluginEnrollmentToken{
			TokenID: id, TokenHash: "hash-" + id, TokenCiphertext: "enc", KeyVersion: "kv",
			PluginID: "llmbox", Version: "0.2.0", InstallationID: inst.ID, Status: status,
		}
	}
	if err := repo.Create(ctx, mk("t_one", EnrollmentTokenActive)); err != nil {
		t.Fatal(err)
	}
	// A second active row must violate the partial unique index.
	if err := repo.Create(ctx, mk("t_two", EnrollmentTokenActive)); err == nil {
		t.Fatal("expected partial unique index to reject second active token")
	}

	grace := now.Add(10 * time.Minute)
	if err := repo.RotateGeneration(ctx, inst.ID, now, grace, mk("t_two", EnrollmentTokenActive)); err != nil {
		t.Fatalf("rotate: %v", err)
	}
	active, err := repo.ActiveByInstallation(ctx, inst.ID)
	if err != nil || active.TokenID != "t_two" {
		t.Fatalf("active should be t_two, got %+v err=%v", active, err)
	}
	old, err := repo.ByHash(ctx, "hash-t_one")
	if err != nil || old.Status != EnrollmentTokenRotated || old.GraceUntil == nil {
		t.Fatalf("old token should be rotated with grace, got %+v err=%v", old, err)
	}
}

func TestEnrollmentRevokeInstallationEndsGrace(t *testing.T) {
	db := newEnrollmentTestDB(t)
	ctx := context.Background()
	inst := seedInstallation(t, db)
	repo := NewProviderPluginEnrollmentTokenRepository(db)
	now := time.Now().UTC()
	rows := []*ProviderPluginEnrollmentToken{
		{TokenID: "t_a", TokenHash: "h-a", TokenCiphertext: "e", KeyVersion: "k", PluginID: "p", Version: "v", InstallationID: inst.ID, Status: EnrollmentTokenActive},
		{TokenID: "t_b", TokenHash: "h-b", TokenCiphertext: "e", KeyVersion: "k", PluginID: "p", Version: "v", InstallationID: inst.ID, Status: EnrollmentTokenRotated, GraceUntil: &now},
	}
	for _, r := range rows {
		if err := repo.Create(ctx, r); err != nil {
			t.Fatal(err)
		}
	}
	if err := repo.RevokeInstallation(ctx, inst.ID, "admin", now); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"t_a", "t_b"} {
		row, err := repo.ByHash(ctx, "h-"+id[2:])
		if err != nil {
			t.Fatal(err)
		}
		if row.Status != EnrollmentTokenRevoked {
			t.Fatalf("%s should be revoked, got %s", id, row.Status)
		}
	}
	if err := repo.DeleteByInstallation(ctx, inst.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.ActiveByInstallation(ctx, inst.ID); err == nil {
		t.Fatal("expected no token after delete")
	}
}
