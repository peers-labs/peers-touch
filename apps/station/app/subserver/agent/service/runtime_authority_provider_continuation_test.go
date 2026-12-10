package service

import (
	"context"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
)

func TestCommittedToolContinuationUsesCurrentSharedProviderAuthority(t *testing.T) {
	for _, scenario := range []struct {
		name   string
		mutate func(*testing.T, *gorm.DB, *TurnConfig, string)
		denied bool
	}{
		{name: "shared provider"},
		{
			name: "revoked grant with personal shadow",
			mutate: func(t *testing.T, db *gorm.DB, config *TurnConfig, providerID string) {
				seedTestProvider(t, db, config.ActorID, config.Provider, true, "")
				if err := db.Where("provider_record_id = ?", providerID).
					Delete(&persistence.ProviderAccessGrant{}).Error; err != nil {
					t.Fatal(err)
				}
			},
			denied: true,
		},
		{
			name: "different model grant",
			mutate: func(t *testing.T, db *gorm.DB, _ *TurnConfig, providerID string) {
				if err := db.Model(&persistence.ProviderAccessGrant{}).
					Where("provider_record_id = ?", providerID).
					Update("model_id", "another-model").Error; err != nil {
					t.Fatal(err)
				}
			},
			denied: true,
		},
		{
			name: "disabled shared provider",
			mutate: func(t *testing.T, db *gorm.DB, _ *TurnConfig, providerID string) {
				if err := db.Model(&persistence.AgentProvider{}).
					Where("id = ?", providerID).Update("enabled", false).Error; err != nil {
					t.Fatal(err)
				}
			},
			denied: true,
		},
		{
			name: "changed configuration",
			mutate: func(t *testing.T, db *gorm.DB, _ *TurnConfig, providerID string) {
				if err := db.Model(&persistence.AgentProvider{}).
					Where("id = ?", providerID).
					Update("version", gorm.Expr("version + 1")).Error; err != nil {
					t.Fatal(err)
				}
			},
			denied: true,
		},
		{
			name: "changed runtime budget",
			mutate: func(_ *testing.T, _ *gorm.DB, config *TurnConfig, _ string) {
				config.RuntimeBudget.MaxToolCalls++
			},
			denied: true,
		},
		{
			name: "withdrawn global AI access",
			mutate: func(t *testing.T, db *gorm.DB, _ *TurnConfig, _ string) {
				if err := db.Model(&persistence.ProviderPolicy{}).Where("id = ?", "station").
					Updates(map[string]any{"ai_all_actors": false, "ai_actor_ptids": "[]"}).Error; err != nil {
					t.Fatal(err)
				}
			},
			denied: true,
		},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			turns, config, db := setupPinnedProviderExecution(t, t.Name())
			var provider persistence.AgentProvider
			if err := db.Where("actor_ptid = ? AND name = ?", config.ActorID, config.Provider).
				First(&provider).Error; err != nil {
				t.Fatal(err)
			}
			if err := db.Model(&provider).Updates(map[string]any{
				"scope": ProviderScopeStation, "actor_ptid": "",
			}).Error; err != nil {
				t.Fatal(err)
			}
			if err := db.Create(&persistence.ProviderAccessGrant{
				ProviderRecordID: provider.ID, ActorPTID: config.ActorID, ModelID: config.Model,
			}).Error; err != nil {
				t.Fatal(err)
			}
			if scenario.mutate != nil {
				scenario.mutate(t, db, config, provider.ID)
			}
			err := turns.validatePinnedRuntimeAuthorityWithMode(
				context.Background(), config, providerRuntimeAuthorityCommittedToolContinuation,
			)
			if scenario.denied {
				if err == nil {
					t.Fatal("changed authority allowed a committed tool continuation")
				}
				return
			}
			if err != nil {
				t.Fatalf("shared provider rejected committed tool continuation: %v", err)
			}
			var attempt persistence.TurnAttempt
			if err := db.First(&attempt, "id = ?", config.AttemptID).Error; err != nil {
				t.Fatal(err)
			}
			pinned, err := persistence.UnmarshalRuntimeSnapshot(attempt.RuntimeSnapshot)
			if err != nil {
				t.Fatal(err)
			}
			if config.ProviderConfigVersion != pinned.GetProviderConfigVersion() ||
				config.CapabilitySourceVersion != pinned.GetCapabilities().GetProvenance().GetSourceVersion() ||
				pinned.GetRuntimeKind() != model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL {
				t.Fatal("continuation replaced its pinned runtime authority")
			}
		})
	}
}
