package service

import (
	"context"
	"strings"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	providercli "github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
)

func TestNativeAccountRefreshUsesOriginalVaultCASWithoutChangingConfiguration(t *testing.T) {
	openAdmissionTestDB(t, t.Name())
	showKey := false
	catalog.SetForTesting([]catalog.CatalogProvider{{ID: "codex-cli", Enabled: true,
		RuntimeKind: "cli", Protocol: "cli", CLIArgv: []string{"codex"}, ShowAPIKey: &showKey}})
	defer catalog.RestoreForTesting()
	ctx := context.Background()
	providers := NewProviderConfigService()
	record, err := providers.Create(ctx, ProviderCreateRequest{Scope: ProviderScopeStation,
		ProviderID: "original-account", CLIAdapterID: "codex-cli"})
	if err != nil {
		t.Fatal(err)
	}
	credentials := NewCredentialConfigService()
	account := &model.NativeAccount{RecordId: record.ID, AdapterId: "codex-cli", TargetId: "default",
		Files: []*model.NativeAccountFile{{Path: "codex/auth.json", Content: []byte("imported")}}}
	status, err := credentials.Set(ctx, CredentialSetRequest{Scope: ProviderScopeStation,
		ProviderID: record.Name, NativeAccount: account})
	if err != nil {
		t.Fatal(err)
	}
	record, err = providers.GetOwned(ctx, StationProviderOwner(), record.Name)
	if err != nil {
		t.Fatal(err)
	}
	refreshed := []providercli.NativeAccountFile{{Path: "codex/auth.json", Content: []byte("refreshed")}}
	if err := publishNativeAccountRefresh(ctx, record, account, refreshed); err != nil {
		t.Fatal(err)
	}
	current, err := providers.GetOwned(ctx, StationProviderOwner(), record.Name)
	if err != nil || current.ID != record.ID || current.Version != record.Version ||
		current.KeyVaults == record.KeyVaults || strings.Contains(current.KeyVaults, "refreshed") {
		t.Fatal("refresh changed configuration/identity or leaked token", err)
	}
	saved, err := providerNativeAccount(current)
	if err != nil || string(saved.GetFiles()[0].Content) != "refreshed" {
		t.Fatal("next invocation cannot consume refreshed account", err)
	}
	pool, err := credentials.StatusOwned(ctx, StationProviderOwner(), record.Name)
	if err != nil || pool.Version != status.Version {
		t.Fatal("refresh changed source credential-pool revision", err)
	}
	// A second process started from the same seed cannot overwrite a refresh.
	if err := publishNativeAccountRefresh(ctx, record, account, refreshed); err == nil {
		t.Fatal("stale concurrent refresh won")
	}
	for _, mutate := range []func(*persistence.AgentProvider){
		func(p *persistence.AgentProvider) { p.ID = "replacement" },
		func(p *persistence.AgentProvider) { p.Scope = ProviderScopeActor; p.ActorPTID = "shadow" },
		func(p *persistence.AgentProvider) { p.Version++ },
	} {
		foreign := *current
		mutate(&foreign)
		if err := publishNativeAccountRefresh(ctx, &foreign, saved, refreshed); err == nil {
			t.Fatal("refresh crossed original owner/record/configuration")
		}
	}
	replacement := &model.NativeAccount{RecordId: record.ID, AdapterId: "codex-cli", TargetId: "default",
		Files: []*model.NativeAccountFile{{Path: "codex/auth.json", Content: []byte("user-replacement")}}}
	replaced, err := credentials.Set(ctx, CredentialSetRequest{Scope: ProviderScopeStation,
		ProviderID: record.Name, NativeAccount: replacement})
	if err != nil {
		t.Fatal(err)
	}
	if err := publishNativeAccountRefresh(ctx, current, saved, refreshed); err == nil {
		t.Fatal("late refresh overwrote the user's replacement account")
	}
	if err := credentials.Delete(ctx, CredentialDeleteRequest{Scope: ProviderScopeStation,
		ProviderID: record.Name, Version: replaced.Version}); err != nil {
		t.Fatal(err)
	}
	if err := publishNativeAccountRefresh(ctx, current, saved, refreshed); err == nil {
		t.Fatal("late refresh resurrected a deleted account")
	}
}
