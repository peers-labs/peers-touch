package persistence

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func newProviderPluginTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := "file:ppl-ledger-" + t.Name() + "?mode=memory&cache=shared"
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(&ProviderPluginInstallation{}); err != nil {
		t.Fatalf("automigrate: %v", err)
	}
	if err := MigrateProviderPluginIndexes(db); err != nil {
		t.Fatalf("create partial indexes: %v", err)
	}
	return db
}

func seedPluginRow(t *testing.T, db *gorm.DB, pluginID, version, status string) *ProviderPluginInstallation {
	t.Helper()
	row := &ProviderPluginInstallation{
		PluginID:      pluginID,
		Version:       version,
		Kind:          ProviderPluginKindModel,
		Name:          pluginID,
		ArchiveSHA256: "sha256:" + version,
		PackagePath:   "plugins/provider/" + pluginID + "/" + version,
		EntryPath:     "bin/plugin",
		Capabilities:  []byte(`["generate","cancel"]`),
		Protocols:     []byte(`["openai"]`),
		Status:        status,
		LastError:     ProviderPluginErrorNone,
	}
	row.ID = uuid.NewString()
	if err := db.Create(row).Error; err != nil {
		t.Fatalf("seed row %s@%s %s: %v", pluginID, version, status, err)
	}
	return row
}

func TestProviderPluginLedgerCreateGetAndNotFound(t *testing.T) {
	repo := NewProviderPluginInstallationRepository(newProviderPluginTestDB(t))
	ctx := context.Background()
	row := seedPluginRow(t, repo.DB(), "llmbox", "0.1.0", ProviderPluginStatusStaged)

	got, err := repo.Get(ctx, "llmbox", "0.1.0")
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	if got.ID != row.ID || got.PackagePath != row.PackagePath {
		t.Fatalf("unexpected row: %+v", got)
	}
	if _, err := repo.Get(ctx, "llmbox", "missing"); !errors.Is(err, ErrProviderPluginInstallationNotFound) {
		t.Fatalf("expected ErrProviderPluginInstallationNotFound, got %v", err)
	}
}

func TestProviderPluginCompositeUnique(t *testing.T) {
	db := newProviderPluginTestDB(t)
	seedPluginRow(t, db, "llmbox", "0.1.0", ProviderPluginStatusActive)
	err := db.Create(&ProviderPluginInstallation{
		PluginID: "llmbox", Version: "0.1.0", Kind: ProviderPluginKindModel,
		PackagePath: "x", EntryPath: "b", Status: ProviderPluginStatusDisabled,
	}).Error
	if err == nil {
		t.Fatal("duplicate (plugin_id, version) must violate composite unique")
	}
}

// TestPartialIndexesBlueGreen is the T2 proof of the B1 design fix: a new
// version may probe while the old generation is still active, but two live
// generations (active/degraded) or two probing rows are impossible.
func TestPartialIndexesBlueGreen(t *testing.T) {
	db := newProviderPluginTestDB(t)

	seedPluginRow(t, db, "llmbox", "0.1.0", ProviderPluginStatusActive)
	// New version probing while old is active must coexist.
	seedPluginRow(t, db, "llmbox", "0.2.0", ProviderPluginStatusProbing)

	// A second active generation is rejected by uq_provider_plugin_active_one.
	err := db.Create(&ProviderPluginInstallation{
		PluginID: "llmbox", Version: "0.3.0", Kind: ProviderPluginKindModel,
		PackagePath: "x", EntryPath: "b", Status: ProviderPluginStatusActive,
	}).Error
	if err == nil {
		t.Fatal("two active generations must be rejected by partial unique index")
	}

	// A second probing row is rejected by uq_provider_plugin_probing_one.
	err = db.Create(&ProviderPluginInstallation{
		PluginID: "llmbox", Version: "0.4.0", Kind: ProviderPluginKindModel,
		PackagePath: "x", EntryPath: "b", Status: ProviderPluginStatusProbing,
	}).Error
	if err == nil {
		t.Fatal("two probing generations must be rejected by partial unique index")
	}

	// degraded counts as a live generation too.
	seedPluginRow(t, db, "other", "1.0.0", ProviderPluginStatusDegraded)
	err = db.Create(&ProviderPluginInstallation{
		PluginID: "other", Version: "1.1.0", Kind: ProviderPluginKindModel,
		PackagePath: "x", EntryPath: "b", Status: ProviderPluginStatusActive,
	}).Error
	if err == nil {
		t.Fatal("active alongside degraded must be rejected")
	}
}

func TestActivateGenerationSwitchOrder(t *testing.T) {
	repo := NewProviderPluginInstallationRepository(newProviderPluginTestDB(t))
	ctx := context.Background()
	seedPluginRow(t, repo.DB(), "llmbox", "0.1.0", ProviderPluginStatusActive)
	seedPluginRow(t, repo.DB(), "llmbox", "0.2.0", ProviderPluginStatusProbing)

	now := time.Now().UTC()
	if err := repo.ActivateGeneration(ctx, "llmbox", "0.2.0", now); err != nil {
		t.Fatalf("activate: %v", err)
	}
	old, err := repo.Get(ctx, "llmbox", "0.1.0")
	if err != nil {
		t.Fatal(err)
	}
	if old.Status != ProviderPluginStatusDisabled {
		t.Fatalf("old generation status = %s, want disabled", old.Status)
	}
	cur, err := repo.Get(ctx, "llmbox", "0.2.0")
	if err != nil {
		t.Fatal(err)
	}
	if cur.Status != ProviderPluginStatusActive || cur.ActivatedAt == nil {
		t.Fatalf("new generation not active with activated_at: %+v", cur)
	}
}

func TestActivateGenerationRequiresProbingRow(t *testing.T) {
	repo := NewProviderPluginInstallationRepository(newProviderPluginTestDB(t))
	seedPluginRow(t, repo.DB(), "llmbox", "0.1.0", ProviderPluginStatusActive)
	err := repo.ActivateGeneration(context.Background(), "llmbox", "0.1.0", time.Now().UTC())
	if err == nil {
		t.Fatal("activating a non-probing row must fail")
	}
}

func TestUpdateStatusCAS(t *testing.T) {
	repo := NewProviderPluginInstallationRepository(newProviderPluginTestDB(t))
	ctx := context.Background()
	seedPluginRow(t, repo.DB(), "llmbox", "0.1.0", ProviderPluginStatusProbing)

	changed, err := repo.UpdateStatusCAS(ctx, "llmbox", "0.1.0",
		[]string{ProviderPluginStatusActive}, map[string]any{"status": ProviderPluginStatusFailed})
	if err != nil || changed {
		t.Fatalf("CAS against wrong expect should be false,nil; changed=%v err=%v", changed, err)
	}
	changed, err = repo.UpdateStatusCAS(ctx, "llmbox", "0.1.0",
		[]string{ProviderPluginStatusProbing}, map[string]any{"status": ProviderPluginStatusFailed, "last_error": ProviderPluginErrorCapabilityRejected})
	if err != nil || !changed {
		t.Fatalf("CAS matching probing should succeed; changed=%v err=%v", changed, err)
	}
	row, _ := repo.Get(ctx, "llmbox", "0.1.0")
	if row.Status != ProviderPluginStatusFailed || row.LastError != ProviderPluginErrorCapabilityRejected {
		t.Fatalf("CAS update not persisted: %+v", row)
	}
}

func TestDeleteAllVersions(t *testing.T) {
	repo := NewProviderPluginInstallationRepository(newProviderPluginTestDB(t))
	ctx := context.Background()
	seedPluginRow(t, repo.DB(), "multi", "1.0.0", ProviderPluginStatusActive)
	seedPluginRow(t, repo.DB(), "multi", "1.1.0", ProviderPluginStatusDisabled)

	versions, err := repo.DeleteAllVersions(ctx, "multi")
	if err != nil {
		t.Fatalf("delete all: %v", err)
	}
	if len(versions) != 2 {
		t.Fatalf("removed versions = %v, want 2", versions)
	}
	if _, err := repo.Get(ctx, "multi", "1.0.0"); !errors.Is(err, ErrProviderPluginInstallationNotFound) {
		t.Fatalf("rows should be deleted, got %v", err)
	}
	if _, err := repo.DeleteAllVersions(ctx, "missing"); !errors.Is(err, ErrProviderPluginInstallationNotFound) {
		t.Fatalf("delete missing plugin should return not found, got %v", err)
	}
}

func TestMarkInterruptedResiduals(t *testing.T) {
	repo := NewProviderPluginInstallationRepository(newProviderPluginTestDB(t))
	ctx := context.Background()
	seedPluginRow(t, repo.DB(), "p1", "1", ProviderPluginStatusStaged)
	seedPluginRow(t, repo.DB(), "p1", "2", ProviderPluginStatusProbing)
	seedPluginRow(t, repo.DB(), "p2", "1", ProviderPluginStatusActive)

	n, err := repo.MarkInterruptedResiduals(ctx)
	if err != nil {
		t.Fatalf("mark residuals: %v", err)
	}
	if n != 2 {
		t.Fatalf("residuals marked = %d, want 2", n)
	}
	for _, v := range []string{"1", "2"} {
		row, err := repo.Get(ctx, "p1", v)
		if err != nil {
			t.Fatal(err)
		}
		if row.Status != ProviderPluginStatusFailed || row.LastError != ProviderPluginErrorInterrupted {
			t.Fatalf("p1@%s not interrupted-failed: %+v", v, row)
		}
	}
	active, err := repo.Get(ctx, "p2", "1")
	if err != nil {
		t.Fatal(err)
	}
	if active.Status != ProviderPluginStatusActive {
		t.Fatalf("active row must be untouched, got %s", active.Status)
	}
}
