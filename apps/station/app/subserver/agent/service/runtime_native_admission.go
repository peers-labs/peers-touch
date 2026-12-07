package service

import (
	"context"
	"fmt"
	"net/http"
	"time"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	providercli "github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
)

// A CLI owns its model loop and context limits. Its native target remains
// authorized even when it does not expose a model directory or context window.
func (r *RuntimeAdmissionResolver) resolveNativeCLI(
	ctx context.Context, actor string, record *persistence.AgentProvider, modelID string,
) (*AdmissionSnapshot, error) {
	if record.LegacyBackendProviderID != "" {
		return nil, errcode.NewRuntimeUnavailable("external_agent", "native_configuration_required")
	}
	cp := providerCatalog(record)
	if cp == nil || !catalogProviderAdvertised(*cp) {
		return nil, errcode.NewRuntimeUnavailable("external_agent", "cli_adapter_not_registered")
	}
	if !record.Enabled {
		return nil, errcode.NewRuntimeUnavailable("external_agent", "provider_disabled")
	}
	if !r.CatalogProviderAvailable(*cp) {
		return nil, errcode.NewRuntimeUnavailable("external_agent", "cli_binary_missing")
	}
	adapter, plugin := runtimeAdapters.resolve(record.Protocol)
	if !plugin && !providercli.NativeTaskSupported(cp.CLIArgv) {
		return nil, errcode.NewRuntimeUnavailable("external_agent", "native_adapter_unavailable")
	}
	config, err := readProviderRuntimeConfig(cp, record)
	if err != nil {
		return nil, err
	}
	if err := validateEffectiveNativeConfig(config); err != nil {
		return nil, errcode.New(errcode.AgentInvalidSourceState, http.StatusConflict,
			"native CLI configuration is invalid", err)
	}
	if err := providercli.ValidateNativeTaskArgs(config.StartupArgs); err != nil {
		return nil, errcode.New(errcode.AgentInvalidSourceState, http.StatusConflict,
			"native CLI startup configuration overrides its execution protocol", err)
	}
	if reason := nativeAccountReadiness(record, cp); reason != "" {
		return nil, errcode.NewRuntimeUnavailable("external_agent", reason)
	}
	// Blank model requires an unrestricted grant. It never maps a restricted
	// grant to the CLI account's unspecified default.
	if err := r.providers.Authorize(ctx, actor, record, modelID); err != nil {
		return nil, err
	}
	restrictionModel := modelID
	if restrictionModel == "" {
		restrictionModel = config.DefaultModel
	}
	if restrictionModel != "" {
		models, err := r.models.ListOwned(ctx, providerOwner(record), record.Name)
		if err != nil {
			return nil, err
		}
		if containsStr(parseHiddenModels(record.HiddenModels), restrictionModel) {
			return nil, invalidModelSelection("selected native model is disabled", nil)
		}
		if r.runtimeModels != nil {
			options, _, _ := r.runtimeModels.Models(record)
			for _, item := range options {
				if item.ID == restrictionModel && !item.Enabled {
					return nil, invalidModelSelection("selected native model is disabled", nil)
				}
			}
		}
		for _, item := range models {
			if item.ModelID == restrictionModel && !item.Enabled {
				return nil, invalidModelSelection("selected native model is disabled", nil)
			}
		}
	}
	selection := &model.ExecutionSelection{
		Kind:     model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI,
		RecordId: record.ID, TargetId: config.GetTargetId(), ModelId: modelID,
	}
	if err := ValidateExecutionSelection(selection); err != nil {
		return nil, err
	}
	facts := runtimeCapabilityFacts{
		"text-input": true, "text-output": true, "streaming": true,
		"native-tools": true, "external-resume": true,
	}
	if plugin {
		facts["streaming"] = runtimev1.HasCapability(adapter.descriptor, "stream")
		facts["native-tools"] = runtimev1.HasCapability(adapter.descriptor, "native_tools")
		facts["external-resume"] = runtimev1.HasCapability(adapter.descriptor, "native_resume")
	}
	// Native model token usage is not observable here. Station still owns
	// dispatch, tool, attachment and wall-time budgets.
	budget := defaultRuntimeBudget(0)
	budget.MaxInputTokens, budget.MaxOutputTokens = 0, 0
	budget.WallTimeMs = uint64(config.TimeoutSeconds) * 1000
	source, err := canonicalJSONHash(map[string]any{
		"record": record.ID, "version": record.Version, "adapter": record.CLIAdapterID,
		"adapterVersion": providerAdapterVersion(record.Protocol),
		"selection":      selection, "facts": facts, "budget": budget,
	})
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	if r.now != nil {
		now = r.now().UTC()
	}
	caps := buildCapabilitySnapshot(record.Name, modelID, 0, cp, record, facts, "cap-src-"+source, now)
	caps.Limits.ContextTokens, caps.Limits.OutputTokens = 0, 0
	id, err := computeSnapshotID(actor, record.Name, modelID, caps, budget)
	if err != nil {
		return nil, err
	}
	caps.SnapshotId = id
	return &AdmissionSnapshot{
		SnapshotID: id, RuntimeKind: model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT,
		RuntimeProfileID: modernChatAgentProfileID, ProviderID: record.Name, ModelID: modelID,
		ProviderRecordID: record.ID, ProviderConfigVersion: fmt.Sprint(record.Version),
		ProviderAdapterVersion: providerAdapterVersion(record.Protocol),
		ProviderRuntimeKind:    providerRuntimeCLI, ExecutionSelection: selection,
		Capabilities: caps, Budget: budget,
	}, nil
}
