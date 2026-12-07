package service

import (
	"context"
	"errors"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

func TestNativeConfigRetiresLegacyBindingWithoutReplacingAuthority(t *testing.T) {
	catalog.RestoreForTesting()
	db := openAdmissionTestDB(t, t.Name())
	ctx, owner := context.Background(), StationProviderOwner()
	providers := NewProviderConfigService()
	record, err := providers.Create(ctx, ProviderCreateRequest{
		Scope: owner.Scope, ProviderID: "team-cli", CLIAdapterID: "codex-cli",
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Model(record).Update("backend_provider_id", "retired-http-record").Error; err != nil {
		t.Fatal(err)
	}
	record, err = providers.GetOwned(ctx, owner, record.Name)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := providers.SetAccess(ctx, record.Name, 0, []persistence.ProviderAccessGrant{{
		ActorPTID: "actor", ModelID: "only-model",
	}}); err != nil {
		t.Fatal(err)
	}
	if err := providers.Authorize(ctx, "actor", record, "only-model"); err == nil {
		t.Fatal("legacy binding silently became a native account")
	}
	updated, err := providers.Update(ctx, ProviderUpdateRequest{
		Scope: owner.Scope, ProviderID: record.Name, Version: record.Version,
		ConfigJSON: []byte(`{"timeout_seconds":120,"target_id":"station-local"}`),
	})
	if err != nil {
		t.Fatal(err)
	}
	if updated.ID != record.ID || updated.Version != record.Version+1 || updated.LegacyBackendProviderID != "" {
		t.Fatal("native config did not preserve original record under CAS")
	}
	if err := providers.Authorize(ctx, "actor", updated, "only-model"); err != nil {
		t.Fatal(err)
	}
	if err := providers.Authorize(ctx, "actor", updated, ""); err == nil {
		t.Fatal("native migration widened a restricted model grant")
	}
	if _, err := providers.Update(ctx, ProviderUpdateRequest{
		Scope: owner.Scope, ProviderID: record.Name, Version: record.Version,
		ConfigJSON: []byte(`{"timeout_seconds":120}`),
	}); err == nil {
		t.Fatal("stale migration config passed CAS")
	}
	var business *errcode.BizError
	if err := providers.Authorize(ctx, "other-actor", updated, "only-model"); !errors.As(err, &business) || business.Code != errcode.AgentSecurityViolation {
		t.Fatal("native migration changed actor authority")
	}
}

func TestCLIProfileDefaultCASAndDeletionPreserveActorDefault(t *testing.T) {
	catalog.RestoreForTesting()
	db := openAdmissionTestDB(t, t.Name())
	if err := db.AutoMigrate(&persistence.AgentRuntimeDefault{}); err != nil {
		t.Fatal(err)
	}
	ctx, owner := context.Background(), StationProviderOwner()
	providers := NewProviderConfigService()
	management := NewProviderManagementService(providers, NewModelConfigService(), NewCredentialConfigService(), nil, nil, nil)
	for _, id := range []string{"team-a", "team-b"} {
		if _, err := management.Create(ctx, owner, &model.CreateProviderRequest{ProviderId: id, CliAdapterId: "codex-cli"}); err != nil {
			t.Fatal(err)
		}
	}
	first, err := management.SetCLIProfileDefault(ctx, owner, &model.SetCLIProfileDefaultRequest{CliAdapterId: "codex-cli", ProviderId: "team-a"})
	if err != nil || first.GetProfileDefault().GetRevision() != 1 {
		t.Fatalf("default profile: %v", err)
	}
	if _, err := management.SetCLIProfileDefault(ctx, owner, &model.SetCLIProfileDefaultRequest{CliAdapterId: "codex-cli", ProviderId: "team-b"}); err == nil {
		t.Fatal("stale revision replaced default")
	}
	if _, err := management.SetCLIProfileDefault(ctx, owner, &model.SetCLIProfileDefaultRequest{CliAdapterId: "claude-cli", ProviderId: "team-a", ExpectedRevision: 1}); err == nil {
		t.Fatal("default crossed adapters")
	}
	if _, err := NewRuntimeDefaultService().SetRuntimeDefault(ctx, "actor-a", "personal-default", "personal-model", 0); err != nil {
		t.Fatal(err)
	}
	if _, err := management.Delete(ctx, owner, &model.DeleteProviderRequest{ProviderId: "team-a", Version: 1}); err != nil {
		t.Fatal(err)
	}
	list, err := management.List(ctx, owner)
	if err != nil || len(list.CliProfileDefaults) != 1 || list.CliProfileDefaults[0].ProviderId != "" || list.CliProfileDefaults[0].Revision != 2 {
		t.Fatalf("deletion did not clear default: %v", err)
	}
	if _, err := management.SetCLIProfileDefault(ctx, owner, &model.SetCLIProfileDefaultRequest{CliAdapterId: "codex-cli", ProviderId: "team-b", ExpectedRevision: 1}); err == nil {
		t.Fatal("stale default resurrected deleted profile")
	}
	if _, err := management.SetCLIProfileDefault(ctx, owner, &model.SetCLIProfileDefaultRequest{CliAdapterId: "codex-cli", ProviderId: "team-b", ExpectedRevision: 2}); err != nil {
		t.Fatal(err)
	}
	personal, _, err := NewRuntimeDefaultService().GetRuntimeDefault(ctx, "actor-a")
	if err != nil || personal.DefaultProviderID != "personal-default" || personal.Revision != 1 {
		t.Fatal("admin defaults changed actor selection")
	}
}
