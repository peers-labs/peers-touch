package service

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	sdk "github.com/peers-labs/peers-touch/packages/sdk/go/provider/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/providerplugin"
	"gorm.io/gorm"
)

func buildProviderProbeVersion(t *testing.T, version string) string {
	t.Helper()
	_, source, _, _ := runtime.Caller(0)
	root := filepath.Clean(filepath.Join(filepath.Dir(source), "..", "..", "..", "..", "..", ".."))
	dir := t.TempDir()
	module := fmt.Sprintf("module independent.example/probe\n\ngo 1.24.6\n\nrequire github.com/peers-labs/peers-touch/packages/sdk/go v0.0.0\nreplace github.com/peers-labs/peers-touch/packages/sdk/go => %s\n",
		filepath.ToSlash(filepath.Join(root, "packages", "sdk", "go")))
	if err := os.WriteFile(filepath.Join(dir, "go.mod"), []byte(module), 0600); err != nil {
		t.Fatal(err)
	}
	original := `version := "1.0.0"`
	if strings.Count(string(externalProviderSource), original) != 1 {
		t.Fatal("independent fixture default-version seam changed")
	}
	content := strings.Replace(string(externalProviderSource), original, fmt.Sprintf("version := %q", version), 1)
	if err := os.WriteFile(filepath.Join(dir, "main.go"), []byte(content), 0600); err != nil {
		t.Fatal(err)
	}
	binary := filepath.Join(dir, "provider-plugin")
	command := exec.Command("go", "build", "-mod=mod", "-o", binary, ".")
	command.Dir = dir
	command.Env = append(os.Environ(), "GOWORK=off")
	if output, err := command.CombinedOutput(); err != nil {
		t.Fatalf("independent probe SDK build: %v\n%s", err, output)
	}
	return binary
}

func TestManagedLedgerFailureCannotPublishCandidateOrInterruptOldDispatch(t *testing.T) {
	t.Cleanup(setupTestCatalog())
	db := openAdmissionTestDB(t, "provider_ledger_barrier")
	if err := db.AutoMigrate(&persistence.ProviderPluginInstallation{}); err != nil {
		t.Fatal(err)
	}
	if err := persistence.MigrateProviderPluginIndexes(db); err != nil {
		t.Fatal(err)
	}
	repo := persistence.NewProviderPluginInstallationRepository(db)
	setupCtx := context.Background()
	for _, version := range []string{"1.0.0", "2.0.0"} {
		binary := buildProviderProbeVersion(t, version)
		if err := repo.Create(setupCtx, &persistence.ProviderPluginInstallation{
			ID: uuid.NewString(), PluginID: "external-test", Version: version, Kind: "model",
			PackagePath: filepath.Dir(binary), EntryPath: filepath.Base(binary),
			Status: persistence.ProviderPluginStatusStaged,
		}); err != nil {
			t.Fatal(err)
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	manager := providerplugin.NewManager(repo, providerplugin.NewPackageStore(t.TempDir()),
		providerplugin.NewJobRegistry(0), NewPluginActivator(nil), providerplugin.TopologyGate{})
	t.Cleanup(func() { _ = manager.Close() })
	if _, err := manager.Activate(ctx, &model.ActivateProviderPluginRequest{
		PluginId: "external-test", Version: "1.0.0",
	}); err != nil {
		t.Fatal(err)
	}
	var hits atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer ledger-barrier-fixture-key" {
			t.Error("old dispatch lost its Station credential")
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		hits.Add(1)
		writeProviderFrame(t, w, "result", &sdk.GenerateResponse{
			Content: "ledger-old-live", Model: "external-model", FinishReason: "stop",
		})
	}))
	t.Cleanup(upstream.Close)
	providers := NewProviderConfigService()
	record, err := providers.Create(ctx, ProviderCreateRequest{
		Scope: ProviderScopeStation, ProviderID: "external-test", BaseURL: upstream.URL,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := NewCredentialConfigService().Set(ctx, CredentialSetRequest{
		Scope: ProviderScopeStation, ProviderID: record.Name, APIKey: "ledger-barrier-fixture-key",
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := providers.SetAccess(ctx, record.Name, 0, []persistence.ProviderAccessGrant{
		{ActorPTID: "actor-a", ModelID: "external-model"},
	}); err != nil {
		t.Fatal(err)
	}
	service := NewProviderService(nil)
	service.SetAdmissionResolver(NewRuntimeAdmissionResolver(providers, NewModelConfigService()))
	request := &ProviderCallRequest{
		ProviderID: record.Name, UserID: "actor-a", Model: "external-model",
		Messages: []domain.Message{{Role: domain.MessageRoleUser, Content: "hello"}},
	}
	entered, release := make(chan struct{}), make(chan struct{})
	var once sync.Once
	unblock := func() { once.Do(func() { close(release) }) }
	t.Cleanup(unblock)
	injected := errors.New("fixture ledger activation failure")
	callback := "pr7-private-probe-ledger-barrier"
	if err := db.Callback().Update().Before("gorm:update").Register(callback, func(tx *gorm.DB) {
		values, ok := tx.Statement.Dest.(map[string]any)
		if tx.Statement.Table == "agent_provider_plugin_installations" && ok &&
			values["status"] == persistence.ProviderPluginStatusDisabled {
			// The real switch's first write has not executed. No DB write lock
			// is held while the normal Provider call exercises old dispatch.
			close(entered)
			<-release
			tx.AddError(injected)
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Callback().Update().Remove(callback) })
	swapped := make(chan error, 1)
	go func() {
		_, err := manager.Activate(ctx, &model.ActivateProviderPluginRequest{
			PluginId: "external-test", Version: "2.0.0",
		})
		swapped <- err
	}()
	select {
	case <-entered:
	case <-ctx.Done():
		t.Fatal("validated candidate did not reach the ledger transaction")
	}
	assertOldCall := func() {
		t.Helper()
		adapter, ok := providerAdapters.resolve("plugin:external-test")
		if !ok || adapter.version != "1.0.0" {
			t.Fatal("candidate became callable before its ledger commit")
		}
		result, err := service.Call(ctx, request)
		if err != nil || result.Content != "ledger-old-live" {
			t.Fatalf("old dispatch at failed ledger boundary: %+v %v", result, err)
		}
	}
	assertOldCall()
	unblock()
	select {
	case err := <-swapped:
		if !errors.Is(err, injected) {
			t.Fatalf("ledger failure lost: %v", err)
		}
	case <-ctx.Done():
		t.Fatal("failed ledger activation did not terminate")
	}
	assertOldCall()
	if hits.Load() != 2 {
		t.Fatalf("old generation did not serve both receiver calls: %d", hits.Load())
	}
	old, err := repo.Get(ctx, "external-test", "1.0.0")
	if err != nil || old.Status != persistence.ProviderPluginStatusActive {
		t.Fatalf("old durable generation changed: %+v %v", old, err)
	}
	candidate, err := repo.Get(ctx, "external-test", "2.0.0")
	if err != nil || candidate.Status != persistence.ProviderPluginStatusFailed {
		t.Fatalf("candidate failed-activation outcome missing: %+v %v", candidate, err)
	}
}
