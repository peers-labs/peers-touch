package service

import (
	"context"
	"strings"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
)

func TestLoadEnvProviderConfigDefaults(t *testing.T) {
	t.Parallel()

	cfg := LoadEnvProviderConfig(func(string) string { return "" })
	if cfg.ProviderID != defaultEnvProviderID {
		t.Fatalf("provider id default = %q, want %q", cfg.ProviderID, defaultEnvProviderID)
	}
	if cfg.Enabled() {
		t.Fatal("empty API key must disable reconciliation")
	}

	values := map[string]string{
		envAgentProviderID:       "ark",
		envAgentProviderAPIKey:   "secret-key",
		envAgentProviderBaseURL:  "https://ark.example/api/v3",
		envAgentDefaultModelID:   "ep-1",
		envAgentDefaultModelName: "Seed",
	}
	cfg = LoadEnvProviderConfig(func(key string) string { return values[key] })
	if !cfg.Enabled() || cfg.APIKey != "secret-key" || cfg.BaseURL != "https://ark.example/api/v3" ||
		cfg.ModelID != "ep-1" || cfg.ModelName != "Seed" {
		t.Fatalf("unexpected config: %+v", cfg)
	}
}

func newEnvProviderTestManager(t *testing.T) *ProviderManagementService {
	t.Helper()
	openAdmissionTestDB(t, t.Name())
	providers := NewProviderConfigService()
	models := NewModelConfigService()
	runtimeModels := NewRuntimeModelCatalog()
	return NewProviderManagementService(providers, models, NewCredentialConfigService(),
		runtimeModels, NewProviderModelDiscoveryService(runtimeModels), nil)
}

func TestReconcileEnvProviderDisabledWithoutKey(t *testing.T) {
	manager := newEnvProviderTestManager(t)
	report, err := ReconcileEnvProvider(context.Background(), manager, LoadEnvProviderConfig(func(string) string { return "" }))
	if err != nil {
		t.Fatalf("disabled reconciliation must not error: %v", err)
	}
	if report.CredentialSet || report.Created {
		t.Fatalf("disabled reconciliation must be inert: %+v", report)
	}
}

func TestReconcileEnvProviderCreatesAndIsIdempotent(t *testing.T) {
	manager := newEnvProviderTestManager(t)
	providers := NewProviderConfigService()
	cfg := LoadEnvProviderConfig(func(key string) string {
		switch key {
		case envAgentProviderID:
			return "ark"
		case envAgentProviderAPIKey:
			return "test-api-key-value"
		case envAgentProviderBaseURL:
			return "https://ark-cn-beijing.bytedance.net/api/v3"
		case envAgentDefaultModelID:
			return "ep-20260623145021-n4xdm"
		default:
			return ""
		}
	})

	ctx := context.Background()
	first, err := ReconcileEnvProvider(ctx, manager, cfg)
	if err != nil {
		t.Fatalf("first reconcile failed: %v", err)
	}
	if !first.Created || !first.CredentialSet || !first.CatalogMatched {
		t.Fatalf("first reconcile report = %+v, want created+credential+catalog", first)
	}
	if !first.AccessGranted {
		t.Fatalf("first reconcile must publish the open access grant: %+v", first)
	}

	record, err := providers.GetOwned(ctx, StationProviderOwner(), "ark")
	if err != nil {
		t.Fatalf("station provider not persisted: %v", err)
	}
	if record.Scope != ProviderScopeStation || !ProviderCredentialConfigured(record) {
		t.Fatalf("station provider missing sealed credential: scope=%s configured=%v",
			record.Scope, ProviderCredentialConfigured(record))
	}
	if record.BaseURL != cfg.BaseURL {
		t.Fatalf("base url = %q, want %q", record.BaseURL, cfg.BaseURL)
	}

	second, err := ReconcileEnvProvider(ctx, manager, cfg)
	if err != nil {
		t.Fatalf("second reconcile failed: %v", err)
	}
	if second.Created {
		t.Fatalf("second reconcile must not recreate provider: %+v", second)
	}
	if !second.CredentialSet {
		t.Fatalf("second reconcile should still ensure credential: %+v", second)
	}
	if second.AccessGranted {
		t.Fatalf("second reconcile must not duplicate the open grant: %+v", second)
	}

	list, err := providers.ListOwned(ctx, StationProviderOwner())
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 1 {
		t.Fatalf("station provider count = %d, want 1 (idempotent)", len(list))
	}

	// A brand-new actor with no per-provider grant must still list and run the
	// catalog model: this is the exact empty-picker / readiness-409 failure.
	record, err = providers.GetOwned(ctx, StationProviderOwner(), "ark")
	if err != nil {
		t.Fatal(err)
	}
	newActor := "ptid:v1:actor:test:newcomer"
	if listed, err := providers.canListModels(ctx, newActor, record); err != nil || !listed {
		t.Fatalf("new actor model listing = %v, %v; want allowed", listed, err)
	}
	if usable, err := providers.CanUse(ctx, newActor, record, cfg.ModelID); err != nil || !usable {
		t.Fatalf("new actor model use = %v, %v; want allowed", usable, err)
	}
	_, grants, err := providers.Access(ctx, "ark")
	if err != nil {
		t.Fatal(err)
	}
	openGrant := 0
	for _, grant := range grants {
		if grant.AllActors && grant.AllModels {
			openGrant++
		}
	}
	if openGrant != 1 {
		t.Fatalf("open all-actors/all-models grants = %d, want exactly 1", openGrant)
	}
}

func TestEnsureEnvProviderOpenAccessPreservesOperatorGrants(t *testing.T) {
	manager := newEnvProviderTestManager(t)
	providers := NewProviderConfigService()
	cfg := EnvProviderConfig{ProviderID: "ark", APIKey: "test-api-key-value"}
	ctx := context.Background()

	if _, err := ReconcileEnvProvider(ctx, manager, cfg); err != nil {
		t.Fatalf("reconcile failed: %v", err)
	}
	record, err := providers.GetOwned(ctx, StationProviderOwner(), "ark")
	if err != nil {
		t.Fatal(err)
	}

	// An operator narrows access to one actor/model via the canonical setter,
	// keeping the broad grant too. The setter replaces the grant set.
	_, err = providers.SetAccess(ctx, "ark", record.AccessRevision, []persistence.ProviderAccessGrant{
		{AllActors: true, AllModels: true},
		{ActorPTID: "ptid:v1:actor:operator-only", ModelID: "ep-allowed-only"},
	})
	if err != nil {
		t.Fatalf("SetAccess failed: %v", err)
	}

	// Reconciliation must be a no-op for the broad grant and must not delete
	// the operator's narrower row.
	created, err := providers.EnsureEnvProviderOpenAccess(ctx, "ark")
	if err != nil {
		t.Fatalf("EnsureEnvProviderOpenAccess failed: %v", err)
	}
	if created {
		t.Fatal("broad grant already present; ensure must report created=false")
	}
	_, grants, err := providers.Access(ctx, "ark")
	if err != nil {
		t.Fatal(err)
	}
	narrow := 0
	for _, grant := range grants {
		if grant.ActorPTID == "ptid:v1:actor:operator-only" && grant.ModelID == "ep-allowed-only" {
			narrow++
		}
	}
	if narrow != 1 || len(grants) != 2 {
		t.Fatalf("operator grants must survive reconciliation: grants=%+v", grants)
	}
}

func TestReconcileEnvProviderMissingKEKFailsClosed(t *testing.T) {
	manager := newEnvProviderTestManager(t)
	// openAdmissionTestDB provisions a valid KEK; force the unconfigured path.
	t.Setenv("PT_SECRET_KEK", "")
	t.Setenv("PT_SECRET_KEK_FILE", "")

	cfg := EnvProviderConfig{ProviderID: "ark", APIKey: "test-api-key-value"}
	_, err := ReconcileEnvProvider(context.Background(), manager, cfg)
	if err == nil || !strings.Contains(err.Error(), "credential") {
		t.Fatalf("expected credential sealing error without KEK, got %v", err)
	}
}
