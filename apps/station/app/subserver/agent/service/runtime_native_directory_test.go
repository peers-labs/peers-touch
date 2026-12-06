package service

import (
	"context"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	providercli "github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"gorm.io/gorm"
)

func TestNativeDirectoryRevocationExcludesOnlyUnavailableChoice(t *testing.T) {
	db := openAdmissionTestDB(t, t.Name())
	binary := filepath.Join(t.TempDir(), "codex")
	if err := os.WriteFile(binary, []byte("#!/bin/sh\nexit 0\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	noKey := false
	catalog.SetForTesting([]catalog.CatalogProvider{
		{ID: "trae-cli", Name: "TRAE", Enabled: true, RuntimeKind: "cli", Protocol: "cli",
			ShowAPIKey: &noKey, CLIArgv: []string{binary}},
		{ID: "native-test", Name: "Available", Enabled: true, RuntimeKind: "cli", Protocol: "cli",
			ShowAPIKey: &noKey, CLIArgv: []string{binary}},
	})
	defer catalog.RestoreForTesting()
	ctx := context.Background()
	configs := NewProviderConfigService()
	revoked, err := configs.Create(ctx, ProviderCreateRequest{
		Scope: ProviderScopeStation, ProviderID: "original", CLIAdapterID: "trae-cli",
	})
	if err != nil {
		t.Fatal(err)
	}
	available, err := configs.Create(ctx, ProviderCreateRequest{
		Scope: ProviderScopeStation, ProviderID: "available", CLIAdapterID: "native-test",
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, record := range []*persistence.AgentProvider{revoked, available} {
		if _, err := configs.SetAccess(ctx, record.Name, 0,
			[]persistence.ProviderAccessGrant{{ActorPTID: "actor", AllModels: true}}); err != nil {
			t.Fatal(err)
		}
	}
	credentials := NewCredentialConfigService()
	status, err := credentials.Set(ctx, CredentialSetRequest{
		Scope: ProviderScopeStation, ProviderID: revoked.Name,
		NativeAccount: &model.NativeAccount{
			RecordId: revoked.ID, AdapterId: "trae-cli", TargetId: "default",
			Files: []*model.NativeAccountFile{{Path: "trae/cli/auth.json", Content: []byte("test-account")}},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	resolver := NewRuntimeAdmissionResolver(configs, NewModelConfigService())
	selection := &model.ExecutionSelection{
		Kind:     model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI,
		RecordId: revoked.ID, TargetId: "default",
	}
	if _, err := resolver.ResolveSelection(ctx, "actor", selection); err != nil {
		t.Fatal("original native account was not selectable", err)
	}
	if choices, err := resolver.ListAvailableModels(ctx, "actor"); err != nil || len(choices) != 2 {
		t.Fatal("ready native choices were not listed", len(choices), err)
	}
	if err := credentials.Delete(ctx, CredentialDeleteRequest{
		Scope: ProviderScopeStation, ProviderID: revoked.Name, Version: status.Version,
	}); err != nil {
		t.Fatal(err)
	}
	choices, err := resolver.ListAvailableModels(ctx, "actor")
	if err != nil || len(choices) != 1 || choices[0].ExecutionSelection.RecordId != available.ID {
		t.Fatal("one revoked native account broke the other available choice", len(choices), err)
	}
	_, err = resolver.ResolveSelection(ctx, "actor", selection)
	var business *errcode.BizError
	if !errors.As(err, &business) || business.Code != errcode.AgentRuntimeUnavailable ||
		business.HTTPStatus != http.StatusServiceUnavailable ||
		business.Payload.GetDetails()["reason_code"] != "native_login_required" {
		t.Fatal("direct revoked selection lost its typed rejection", err)
	}
	// Directory exclusions must not hide persistence or internal service failures.
	for _, failure := range []error{
		errors.New("model storage unavailable"),
		errcode.New(errcode.AgentInternal, http.StatusServiceUnavailable, "model service unavailable", nil),
	} {
		const callback = "native-directory-storage-failure"
		if err := db.Callback().Query().Before("gorm:query").Register(callback, func(tx *gorm.DB) {
			if tx.Statement.Table == "agent_models" {
				tx.AddError(failure)
			}
		}); err != nil {
			t.Fatal(err)
		}
		_, err := resolver.ListAvailableModels(ctx, "actor")
		if removeErr := db.Callback().Query().Remove(callback); removeErr != nil {
			t.Fatal(removeErr)
		}
		if !errors.Is(err, failure) {
			t.Fatal("native directory hid the original infrastructure failure", err)
		}
	}
}

func TestNativeDirectoryUsesOriginalAccountAndNoHTTPMetadata(t *testing.T) {
	db := openAdmissionTestDB(t, t.Name())
	root := t.TempDir()
	binary := filepath.Join(root, "codex")
	output := filepath.Join(root, "observed")
	script := "#!/bin/sh\nprintf '%s\\n' \"$HOME\" \"${CURSOR_API_KEY:-}\" > \"$1\"\nprintf '%s' '{\"models\":[\"native-known\"]}'\n"
	if err := os.WriteFile(binary, []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CURSOR_API_KEY", "station-secret-must-not-leak")
	showKey := false
	catalog.SetForTesting([]catalog.CatalogProvider{{
		ID: "native-test", Name: "Native", Enabled: true, RuntimeKind: "cli", Protocol: "cli",
		ShowAPIKey: &showKey, CLIArgv: []string{binary}, ModelCatalogArgv: []string{binary, output},
		Configurable: []string{"default-model", "startup-args", "environment", "timeout"},
	}})
	defer catalog.RestoreForTesting()
	providers := NewProviderConfigService()
	record := newProviderRecord(ProviderCreateRequest{Scope: ProviderScopeStation, ProviderID: "native-test"})
	if err := db.Create(record).Error; err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if _, err := providers.SetAccess(ctx, record.Name, 0, []persistence.ProviderAccessGrant{
		{ActorPTID: "actor", ModelID: "native-known"},
	}); err != nil {
		t.Fatal(err)
	}
	resolver := NewRuntimeAdmissionResolver(providers, NewModelConfigService())
	cache := NewRuntimeModelCatalog()
	resolver.SetRuntimeModelCatalog(cache)
	native := NewExternalRuntimeService(db, nil, nil, nil)
	executor := providercli.NewExecutor()
	executor.RuntimeBaseDir = root
	native.SetCLIExecutor(executor, resolver)
	discovery := NewProviderModelDiscoveryService(cache)
	discovery.SetNativeRuntime(native)
	models, _, err := discovery.Discover(ctx, "requesting-actor", providerCatalog(record), record)
	if err != nil || len(models) != 1 || models[0].ContextWindow != 0 {
		t.Fatalf("native observation=%+v %v", models, err)
	}
	ref, _ := externalruntime.AccountHomeRef("station", "", record.ID, record.CLIAdapterID, "default")
	raw, err := os.ReadFile(output)
	if err != nil || !strings.HasPrefix(string(raw), filepath.Join(root, "native-runtimes", ref, "directory-")) ||
		!strings.Contains(string(raw), string(filepath.Separator)+"state"+string(filepath.Separator)+"home\n") ||
		strings.Contains(string(raw), "station-secret") {
		t.Fatal("native discovery did not use original private account", err)
	}
	observedHome := strings.Split(string(raw), "\n")[0]
	if _, err := os.Stat(observedHome); !os.IsNotExist(err) {
		t.Fatal("native directory query retained its private login projection")
	}
	choices, err := resolver.ListAvailableModels(ctx, "actor")
	if err != nil || len(choices) != 1 || choices[0].ID != "native-known" ||
		choices[0].ExecutionSelection.RecordId != record.ID ||
		choices[0].ExecutionSelection.Kind != model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI {
		t.Fatalf("restricted native execution directory=%+v %v", choices, err)
	}
	// No discovery and no context window still retain the restricted original
	// selection. A recreated record or changed version cannot reuse this cache.
	cache = NewRuntimeModelCatalog()
	resolver.SetRuntimeModelCatalog(cache)
	choices, err = resolver.ListAvailableModels(ctx, "actor")
	if err != nil || len(choices) != 1 || choices[0].ID != "native-known" {
		t.Fatalf("native execution depended on discovery=%+v %v", choices, err)
	}
	if _, err := providers.SetAccess(ctx, record.Name, 1, []persistence.ProviderAccessGrant{{ActorPTID: "actor", AllModels: true}}); err != nil {
		t.Fatal(err)
	}
	choices, err = resolver.ListAvailableModels(ctx, "actor")
	if err != nil || len(choices) != 1 || choices[0].ID != "" || choices[0].ContextWindow != 0 {
		t.Fatalf("unrestricted model-free native choice=%+v %v", choices, err)
	}
	management := NewProviderManagementService(providers, NewModelConfigService(), nil, cache, discovery, nil)
	info, err := management.Get(ctx, StationProviderOwner(), record.Name)
	if err != nil || len(info.Provider.Models) != 0 || info.Provider.RuntimeConfig.DefaultModel != "" {
		t.Fatalf("native management fabricated a model=%+v %v", info, err)
	}
	corrupt := *record
	corrupt.Config = []byte(`{"timeout_seconds":"invalid"}`)
	if _, _, err := native.DiscoverNativeModels(ctx, &corrupt); err == nil {
		t.Fatal("corrupt native configuration launched a query")
	}
}

func TestMigrateCLIAdapterIdentitiesRetainsOriginalAuthority(t *testing.T) {
	db := openAdmissionTestDB(t, t.Name())
	showKey := false
	catalog.SetForTesting([]catalog.CatalogProvider{{ID: "known-cli", RuntimeKind: "cli", ShowAPIKey: &showKey}})
	defer catalog.RestoreForTesting()
	rows := []persistence.AgentProvider{
		{ID: "original-shared", Scope: ProviderScopeStation, Name: "known-cli", RuntimeKind: "cli", Version: 7, Enabled: true},
		{ID: "original-personal", ActorPTID: "owner", Name: "known-cli", RuntimeKind: "cli", Version: 9, Enabled: true},
		{ID: "unknown-original", ActorPTID: "owner", Name: "unknown-cli", RuntimeKind: "cli", Version: 3},
	}
	if err := db.Create(&rows).Error; err != nil {
		t.Fatal(err)
	}
	grant := persistence.ProviderAccessGrant{ID: "original-grant", ProviderRecordID: rows[0].ID, ActorPTID: "actor", ModelID: "restricted"}
	if err := db.Create(&grant).Error; err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := MigrateCLIAdapterIdentities(db); err != nil {
			t.Fatal(err)
		}
	}
	for i, old := range rows {
		var current persistence.AgentProvider
		if err := db.First(&current, "id = ?", old.ID).Error; err != nil {
			t.Fatal(err)
		}
		expected := "known-cli"
		if i == 2 {
			expected = ""
		}
		if current.Version != old.Version || current.CLIAdapterID != expected {
			t.Fatal("identity migration changed original version or guessed unknown adapter")
		}
	}
	var original persistence.ProviderAccessGrant
	if err := db.First(&original, "id = ?", grant.ID).Error; err != nil || original.AllModels || original.ModelID != "restricted" {
		t.Fatal("migration widened original authority", err)
	}
}
