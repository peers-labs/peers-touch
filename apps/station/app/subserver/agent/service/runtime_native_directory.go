package service

import (
	"context"
	"errors"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

// Native options are provider observations. Existing disabled/hidden model
// restrictions still apply, but HTTP token and capability overrides do not.
func resolveNativeModelOptions(cp *catalog.CatalogProvider, persisted []persistence.AgentModel, hidden []string) []EffectiveProviderModel {
	result := make([]EffectiveProviderModel, 0, len(cp.Models))
	for _, item := range cp.Models {
		if containsStr(hidden, item.ID) {
			continue
		}
		enabled := item.Enabled
		for _, old := range persisted {
			if old.ModelID == item.ID {
				enabled = enabled && old.Enabled
			}
		}
		flags := make(map[string]bool, len(item.Capabilities))
		for _, capability := range item.Capabilities {
			flags[capability] = true
		}
		result = append(result, EffectiveProviderModel{
			ID: item.ID, DisplayName: item.DisplayName, Type: "chat", Enabled: enabled,
			ContextWindow: item.ContextWindow, Capabilities: flags,
		})
	}
	return result
}

func (r *RuntimeAdmissionResolver) listNativeChoices(ctx context.Context, actor string, record *persistence.AgentProvider, cp *catalog.CatalogProvider) ([]ResolvedAvailableModel, error) {
	config, err := readProviderRuntimeConfig(cp, record)
	if err != nil {
		return nil, err
	}
	persisted, err := r.models.ListOwned(ctx, providerOwner(record), record.Name)
	if err != nil {
		return nil, err
	}
	options := resolveNativeModelOptions(cp, persisted, parseHiddenModels(record.HiddenModels))
	candidates := []EffectiveProviderModel{{ID: "", DisplayName: cp.Name, Type: "chat", Enabled: true}}
	candidates = append(candidates, options...)
	if config.DefaultModel != "" {
		candidates = append(candidates, EffectiveProviderModel{ID: config.DefaultModel, DisplayName: config.DefaultModel, Enabled: true})
	}
	// Restricted shared grants remain selectable even when a provider does not
	// expose discovery. The ID comes from existing authority, not a new catalog.
	if providerOwner(record).Scope == ProviderScopeStation {
		db, err := r.providers.getDB(ctx)
		if err != nil {
			return nil, err
		}
		var grants []persistence.ProviderAccessGrant
		if err := db.WithContext(ctx).Where("provider_record_id = ? AND (all_actors = ? OR actor_ptid = ?) AND all_models = ?",
			record.ID, true, actor, false).Find(&grants).Error; err != nil {
			return nil, err
		}
		for _, grant := range grants {
			candidates = append(candidates, EffectiveProviderModel{ID: grant.ModelID, DisplayName: grant.ModelID, Enabled: true})
		}
	}
	seen := map[string]bool{}
	var result []ResolvedAvailableModel
	for _, item := range candidates {
		if seen[item.ID] {
			continue
		}
		seen[item.ID] = true
		if !item.Enabled {
			continue
		}
		allowed, err := r.providers.CanUse(ctx, actor, record, item.ID)
		if err != nil {
			return nil, err
		}
		if !allowed {
			continue
		}
		admission, err := r.resolveNativeCLI(ctx, actor, record, item.ID)
		if err != nil {
			var business *errcode.BizError
			if !errors.As(err, &business) ||
				(business.HTTPStatus >= 500 && business.Code != errcode.AgentRuntimeUnavailable) {
				return nil, err
			}
			// A native account's readiness failure excludes this choice.
			// Direct admission retains its original typed rejection.
			continue
		}
		if item.DisplayName == "" {
			item.DisplayName = item.ID
		}
		result = append(result, ResolvedAvailableModel{
			ID: item.ID, ProviderID: record.Name, ProviderName: cp.Name, DisplayName: item.DisplayName,
			Type: "chat", Enabled: true, ContextWindow: int32(item.ContextWindow), Capabilities: item.Capabilities,
			ExecutionSelection: &model.ExecutionSelection{
				Kind:     model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI,
				RecordId: record.ID, TargetId: admission.ExecutionSelection.TargetId, ModelId: item.ID,
			},
		})
	}
	return result, nil
}
