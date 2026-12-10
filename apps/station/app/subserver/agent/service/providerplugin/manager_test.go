package providerplugin

import (
	"archive/zip"
	"bytes"
	"context"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	model "github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

type fakeHandle struct {
	id      string
	version string
	kind    string
	exited  chan struct{}
	once    sync.Once
	mu      sync.Mutex
	closed  bool
	detachN int
	attachN int
}

func newFakeHandle(id, version string) *fakeHandle {
	return &fakeHandle{id: id, version: version, kind: "model", exited: make(chan struct{})}
}
func (h *fakeHandle) PluginID() string        { return h.id }
func (h *fakeHandle) PluginVersion() string   { return h.version }
func (h *fakeHandle) PluginKind() string      { return h.kind }
func (h *fakeHandle) Exited() <-chan struct{} { return h.exited }
func (h *fakeHandle) Close(context.Context) error {
	h.mu.Lock()
	h.closed = true
	h.mu.Unlock()
	h.once.Do(func() { close(h.exited) })
	return nil
}
func (h *fakeHandle) DetachProjections() {
	h.mu.Lock()
	h.detachN++
	h.mu.Unlock()
}
func (h *fakeHandle) AttachProjections() error {
	h.mu.Lock()
	h.attachN++
	h.mu.Unlock()
	return nil
}
func (h *fakeHandle) crash() { h.once.Do(func() { close(h.exited) }) }
func (h *fakeHandle) counts() (int, int) {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.detachN, h.attachN
}

type fakeActivator struct {
	mu      sync.Mutex
	starts  []ActivationSpec
	handles map[string]*fakeHandle
	failFor map[string]error
	nextSeq int
}

func newFakeActivator() *fakeActivator {
	return &fakeActivator{handles: map[string]*fakeHandle{}, failFor: map[string]error{}}
}
func (a *fakeActivator) Start(_ context.Context, spec ActivationSpec) (Handle, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.starts = append(a.starts, spec)
	if err, ok := a.failFor[spec.PluginID+"@"+spec.Version]; ok {
		return nil, err
	}
	a.nextSeq++
	h := newFakeHandle(spec.PluginID, spec.Version)
	a.handles[spec.PluginID+"@"+spec.Version] = h
	return h, nil
}
func (a *fakeActivator) lastSpec() ActivationSpec {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.starts[len(a.starts)-1]
}

func newTestManager(t *testing.T, gate TopologyGate) (*Manager, *persistence.ProviderPluginInstallationRepository, *PackageStore, *fakeActivator) {
	t.Helper()
	dsn := "file:ppl-mgr-" + uuid.NewString() + "?mode=memory&cache=shared"
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	if err := db.AutoMigrate(&persistence.ProviderPluginInstallation{}); err != nil {
		t.Fatalf("automigrate: %v", err)
	}
	if err := persistence.MigrateProviderPluginIndexes(db); err != nil {
		t.Fatalf("indexes: %v", err)
	}
	repo := persistence.NewProviderPluginInstallationRepository(db)
	store := NewPackageStore(t.TempDir())
	activator := newFakeActivator()
	mgr := NewManager(repo, store, NewJobRegistry(0), activator, gate)
	t.Cleanup(func() { _ = mgr.Close() })
	return mgr, repo, store, activator
}

func buildPluginZip(t *testing.T, id, version string, caps []string) []byte {
	t.Helper()
	manifest := `{
  "schemaVersion": 1, "kind": "model", "id": "` + id + `", "version": "` + version + `",
  "name": "` + id + `",
  "entry": ` + testEntryJSON("bin/plugin") + `,
  "protocol": { "min": 1, "max": 1 },
  "capabilities": [` + quoteJoin(caps) + `]
}`
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	writeZip := func(name string, content []byte, mode os.FileMode) {
		fh := &zip.FileHeader{Name: name}
		fh.SetMode(mode)
		wr, err := w.CreateHeader(fh)
		if err != nil {
			t.Fatal(err)
		}
		_, _ = wr.Write(content)
	}
	writeZip(ManifestFileName, []byte(manifest), 0o644)
	writeZip("bin/plugin", []byte("fake-plugin-binary"), 0o755)
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func quoteJoin(items []string) string {
	out := ""
	for i, s := range items {
		if i > 0 {
			out += ","
		}
		out += `"` + s + `"`
	}
	return out
}

var modelCaps = []string{"connect", "list_models", "generate", "stream", "cancel"}

func TestManagerInstallActivateHappyPath(t *testing.T) {
	mgr, repo, store, act := newTestManager(t, TopologyGate{ClusterMode: "single"})
	ctx := context.Background()
	zipBytes := buildPluginZip(t, "llmbox", "0.1.0", modelCaps)

	id, version, err := mgr.installArchive(ctx, zipBytes, true, "")
	if err != nil {
		t.Fatalf("install: %v", err)
	}
	if id != "llmbox" || version != "0.1.0" {
		t.Fatalf("unexpected install coords %s@%s", id, version)
	}
	row, err := repo.Get(ctx, "llmbox", "0.1.0")
	if err != nil {
		t.Fatal(err)
	}
	if row.Status != persistence.ProviderPluginStatusActive {
		t.Fatalf("row status = %s, want active", row.Status)
	}
	h := mgr.getHandle("llmbox")
	if h == nil || h.PluginVersion() != "0.1.0" {
		t.Fatalf("current handle missing/wrong: %+v", h)
	}
	spec := act.lastSpec()
	if spec.ExecPath != filepath.Join(store.VersionDir("llmbox", "0.1.0"), "bin/plugin") {
		t.Fatalf("exec path not in immutable version dir: %s", spec.ExecPath)
	}
	if info, err := os.Stat(spec.ExecPath); err != nil || info.Mode().Perm() != 0o755 {
		t.Fatalf("entry executable missing/wrong mode: %v %v", info, err)
	}
	list, err := mgr.ListPlugins(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(list.Plugins) != 1 || list.Plugins[0].GetActiveVersion() != "0.1.0" {
		t.Fatalf("unexpected list: %+v", list.Plugins)
	}
}

func TestManagerDriftManifestRejected(t *testing.T) {
	mgr, repo, _, _ := newTestManager(t, TopologyGate{})
	drift := buildPluginZip(t, "llmbox", "0.1.0", append(modelCaps, "prepare_backend"))
	_, _, err := mgr.installArchive(context.Background(), drift, true, "")
	if err == nil {
		t.Fatal("drift manifest must be rejected")
	}
	if _, err := repo.Get(context.Background(), "llmbox", "0.1.0"); err == nil {
		t.Fatal("no ledger row should exist for rejected package")
	}
}

func TestManagerHotSwapFailureRollsBackRegistration(t *testing.T) {
	mgr, repo, _, act := newTestManager(t, TopologyGate{})
	ctx := context.Background()
	if _, _, err := mgr.installArchive(ctx, buildPluginZip(t, "llmbox", "0.1.0", modelCaps), true, ""); err != nil {
		t.Fatal(err)
	}
	h1 := mgr.getHandle("llmbox").(*fakeHandle)

	act.failFor["llmbox@0.2.0"] = contextDeadlineErr{}
	_, _, err := mgr.installArchive(ctx, buildPluginZip(t, "llmbox", "0.2.0", modelCaps), true, "")
	if err == nil {
		t.Fatal("v2 start failure must propagate")
	}
	// A failed private probe must not remove the healthy registration at all.
	if detachN, attachN := h1.counts(); detachN != 0 || attachN != 1 {
		t.Fatalf("failed probe changed live projections: detach=%d attach=%d", detachN, attachN)
	}
	v1, _ := repo.Get(ctx, "llmbox", "0.1.0")
	if v1.Status != persistence.ProviderPluginStatusActive {
		t.Fatalf("v1 must remain active, got %s", v1.Status)
	}
	v2, err := repo.Get(ctx, "llmbox", "0.2.0")
	if err != nil {
		t.Fatalf("v2 row should be recorded as failed: %v", err)
	}
	if v2.Status != persistence.ProviderPluginStatusFailed {
		t.Fatalf("v2 status = %s, want failed", v2.Status)
	}
	if mgr.getHandle("llmbox") != h1 {
		t.Fatal("current handle must remain the rolled-back v1")
	}
}

type contextDeadlineErr struct{}

func (contextDeadlineErr) Error() string { return "Describe handshake: context deadline exceeded" }

func TestManagerSuccessfulHotSwap(t *testing.T) {
	mgr, repo, _, _ := newTestManager(t, TopologyGate{})
	ctx := context.Background()
	if _, _, err := mgr.installArchive(ctx, buildPluginZip(t, "llmbox", "0.1.0", modelCaps), true, ""); err != nil {
		t.Fatal(err)
	}
	h1 := mgr.getHandle("llmbox")
	if _, _, err := mgr.installArchive(ctx, buildPluginZip(t, "llmbox", "0.2.0", modelCaps), true, ""); err != nil {
		t.Fatal(err)
	}
	h2 := mgr.getHandle("llmbox")
	if h2 == h1 || h2.PluginVersion() != "0.2.0" {
		t.Fatal("current handle should be v2")
	}
	v1, _ := repo.Get(ctx, "llmbox", "0.1.0")
	v2, _ := repo.Get(ctx, "llmbox", "0.2.0")
	if v1.Status != persistence.ProviderPluginStatusDisabled {
		t.Fatalf("v1 = %s want disabled", v1.Status)
	}
	if v2.Status != persistence.ProviderPluginStatusActive {
		t.Fatalf("v2 = %s want active", v2.Status)
	}
}

func TestManagerCrashTriggersRestart(t *testing.T) {
	mgr, repo, _, _ := newTestManager(t, TopologyGate{})
	ctx := context.Background()
	if _, _, err := mgr.installArchive(ctx, buildPluginZip(t, "llmbox", "0.1.0", modelCaps), true, ""); err != nil {
		t.Fatal(err)
	}
	h1 := mgr.getHandle("llmbox").(*fakeHandle)
	h1.crash()

	deadline := time.Now().Add(6 * time.Second)
	for time.Now().Before(deadline) {
		cur := mgr.getHandle("llmbox")
		if cur != nil && cur != h1 && cur.PluginVersion() == "0.1.0" {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	cur := mgr.getHandle("llmbox")
	if cur == nil || cur == h1 {
		t.Fatal("a replacement handle should be started after crash backoff")
	}
	row, err := repo.Get(ctx, "llmbox", "0.1.0")
	if err != nil {
		t.Fatal(err)
	}
	if row.RestartCount < 1 || row.Status != persistence.ProviderPluginStatusActive {
		t.Fatalf("restart not recorded: count=%d status=%s", row.RestartCount, row.Status)
	}
}

func TestManagerReconcileIsolatesBadRow(t *testing.T) {
	mgr, repo, _, act := newTestManager(t, TopologyGate{})
	ctx := context.Background()
	if _, _, err := mgr.installArchive(ctx, buildPluginZip(t, "good", "1.0.0", modelCaps), true, ""); err != nil {
		t.Fatal(err)
	}
	bad := &persistence.ProviderPluginInstallation{
		ID: uuid.NewString(), PluginID: "broken", Version: "1.0.0", Kind: persistence.ProviderPluginKindModel,
		PackagePath: t.TempDir(), EntryPath: "bin/x", Status: persistence.ProviderPluginStatusActive,
	}
	if err := repo.Create(ctx, bad); err != nil {
		t.Fatal(err)
	}
	act.failFor["broken@1.0.0"] = assertErr("boom")
	if err := mgr.Reconcile(ctx); err != nil {
		t.Fatalf("reconcile must isolate row failures, got %v", err)
	}
	if mgr.getHandle("good") == nil {
		t.Fatal("good plugin should be reconciled")
	}
	badRow, _ := repo.Get(ctx, "broken", "1.0.0")
	if badRow.Status != persistence.ProviderPluginStatusFailed {
		t.Fatalf("broken row = %s want failed", badRow.Status)
	}
}

type assertErr string

func (e assertErr) Error() string { return string(e) }

func TestManagerUninstallRemovesLedgerAndPackage(t *testing.T) {
	mgr, repo, store, _ := newTestManager(t, TopologyGate{})
	ctx := context.Background()
	zipBytes := buildPluginZip(t, "llmbox", "0.1.0", modelCaps)
	if _, _, err := mgr.installArchive(ctx, zipBytes, true, ""); err != nil {
		t.Fatal(err)
	}
	versionDir := store.VersionDir("llmbox", "0.1.0")
	if _, err := os.Stat(versionDir); err != nil {
		t.Fatalf("version dir should exist: %v", err)
	}
	resp, err := mgr.Uninstall(ctx, &model.UninstallProviderPluginRequest{PluginId: "llmbox", AllVersions: true})
	if err != nil {
		t.Fatal(err)
	}
	if len(resp.RemovedVersions) != 1 || resp.RemovedVersions[0] != "0.1.0" {
		t.Fatalf("removed = %v", resp.RemovedVersions)
	}
	if _, err := repo.Get(ctx, "llmbox", "0.1.0"); err == nil {
		t.Fatal("ledger row should be deleted")
	}
	if _, err := os.Stat(store.VersionDir("llmbox", "0.1.0")); !os.IsNotExist(err) {
		t.Fatalf("package dir should be removed, stat err=%v", err)
	}
	if mgr.getHandle("llmbox") != nil {
		t.Fatal("handle should be removed")
	}
}

func TestManagerTopologyGateBlocksMutations(t *testing.T) {
	mgr, _, _, _ := newTestManager(t, TopologyGate{ClusterMode: "cluster"})
	if _, err := mgr.StartInstallJob(context.Background(), "x.zip", []byte("x"), true, ""); err != ErrTopologyUnsupported {
		t.Fatalf("install in cluster mode should fail closed, got %v", err)
	}
	if err := mgr.Reconcile(context.Background()); err != ErrTopologyUnsupported {
		t.Fatalf("reconcile in cluster mode should fail closed, got %v", err)
	}
}

func TestRestartBudgetPolicy(t *testing.T) {
	b := newRestartBudget()
	now := time.Now()
	for i := 0; i < 5; i++ {
		if !b.allow(now.Add(time.Duration(i) * time.Second)) {
			t.Fatalf("restart %d should be allowed", i+1)
		}
	}
	if b.allow(now.Add(6 * time.Second)) {
		t.Fatal("6th restart within window must be denied")
	}
	if d := b.backoffFor(0); d != time.Second {
		t.Fatalf("first backoff = %s", d)
	}
	if d := b.backoffFor(99); d != 30*time.Second {
		t.Fatalf("capped backoff = %s", d)
	}
}
