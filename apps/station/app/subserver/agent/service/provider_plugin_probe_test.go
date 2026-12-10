package service

import (
	"context"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	sdk "github.com/peers-labs/peers-touch/packages/sdk/go/provider/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/providerplugin"
)

type barrierPluginActivator struct {
	entered chan struct{}
	release chan struct{}
}

func (a *barrierPluginActivator) Start(ctx context.Context, spec providerplugin.ActivationSpec) (providerplugin.Handle, error) {
	if spec.Version == "2.0.0" {
		close(a.entered)
		select {
		case <-a.release:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	return NewPluginActivator(nil).Start(ctx, spec)
}

func TestManagedPrivateProbePreservesRealProviderDispatch(t *testing.T) {
	t.Cleanup(setupTestCatalog())
	db := openAdmissionTestDB(t, "provider_private_probe")
	if err := db.AutoMigrate(&persistence.ProviderPluginInstallation{}); err != nil {
		t.Fatal(err)
	}
	if err := persistence.MigrateProviderPluginIndexes(db); err != nil {
		t.Fatal(err)
	}
	binary := buildIndependentProvider(t)
	repo := persistence.NewProviderPluginInstallationRepository(db)
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	for _, version := range []string{"1.0.0", "2.0.0"} {
		if err := repo.Create(ctx, &persistence.ProviderPluginInstallation{
			ID: uuid.NewString(), PluginID: "external-test", Version: version, Kind: "model",
			PackagePath: filepath.Dir(binary), EntryPath: filepath.Base(binary),
			Status: persistence.ProviderPluginStatusStaged,
		}); err != nil {
			t.Fatal(err)
		}
	}
	activator := &barrierPluginActivator{entered: make(chan struct{}), release: make(chan struct{})}
	manager := providerplugin.NewManager(repo, providerplugin.NewPackageStore(t.TempDir()),
		providerplugin.NewJobRegistry(0), activator, providerplugin.TopologyGate{})
	t.Cleanup(func() { _ = manager.Close() })
	if _, err := manager.Activate(ctx, &model.ActivateProviderPluginRequest{
		PluginId: "external-test", Version: "1.0.0",
	}); err != nil {
		t.Fatal(err)
	}
	var hits atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer private-probe-fixture-key" {
			t.Error("live call lost the Station-owned credential")
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		hits.Add(1)
		writeProviderFrame(t, w, "result", &sdk.GenerateResponse{
			Content: "old-live", Model: "external-model", FinishReason: "stop",
		})
	}))
	defer upstream.Close()
	providers := NewProviderConfigService()
	record, err := providers.Create(ctx, ProviderCreateRequest{
		Scope: ProviderScopeStation, ProviderID: "external-test", BaseURL: upstream.URL,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := NewCredentialConfigService().Set(ctx, CredentialSetRequest{
		Scope: ProviderScopeStation, ProviderID: record.Name, APIKey: "private-probe-fixture-key",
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
	assertOldCall := func() {
		t.Helper()
		adapter, ok := providerAdapters.resolve("plugin:external-test")
		if !ok || adapter.version != "1.0.0" {
			t.Fatal("healthy adapter disappeared during private probe")
		}
		response, err := service.Call(ctx, request)
		if err != nil || response.Content != "old-live" {
			t.Fatalf("live provider call during probe: %+v %v", response, err)
		}
	}
	swapped := make(chan error, 1)
	go func() {
		_, err := manager.Activate(ctx, &model.ActivateProviderPluginRequest{
			PluginId: "external-test", Version: "2.0.0",
		})
		swapped <- err
	}()
	select {
	case <-activator.entered:
	case <-ctx.Done():
		t.Fatal("candidate probe did not start")
	}
	// Always release the probe before cleanup, even when the assertion fails.
	func() {
		defer close(activator.release)
		assertOldCall()
	}()
	select {
	case err := <-swapped:
		// The independent fixture actually reports 1.0.0; the 2.0.0 candidate
		// must fail the production identity validation, without publication.
		if err == nil {
			t.Fatal("mismatched candidate was accepted")
		}
	case <-ctx.Done():
		t.Fatal("candidate probe did not terminate")
	}
	assertOldCall()
	if hits.Load() != 2 {
		t.Fatalf("old provider did not serve both real calls: %d", hits.Load())
	}
	old, err := repo.Get(ctx, "external-test", "1.0.0")
	if err != nil || old.Status != persistence.ProviderPluginStatusActive {
		t.Fatalf("healthy generation changed: %+v %v", old, err)
	}
	candidate, err := repo.Get(ctx, "external-test", "2.0.0")
	if err != nil || candidate.Status != persistence.ProviderPluginStatusFailed {
		t.Fatalf("failed candidate lost ledger outcome: %+v %v", candidate, err)
	}
}
