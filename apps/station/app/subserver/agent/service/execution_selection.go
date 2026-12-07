package service

import (
	"context"
	"net/http"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
)

const defaultCLIExecutionTarget = "default"

func ValidateExecutionSelection(selection *model.ExecutionSelection) error {
	if selection == nil {
		return invalidModelSelection("execution selection is required", nil)
	}
	if recordID := selection.GetRecordId(); recordID == "" || len(recordID) > 128 ||
		strings.TrimSpace(recordID) != recordID || strings.ContainsRune(recordID, '\x00') {
		return invalidModelSelection("execution selection requires the immutable record ID", nil)
	}
	if strings.TrimSpace(selection.GetModelId()) != selection.GetModelId() ||
		strings.TrimSpace(selection.GetTargetId()) != selection.GetTargetId() {
		return invalidModelSelection("execution target and model must not contain surrounding whitespace", nil)
	}
	switch selection.GetKind() {
	case model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_MODEL:
		if selection.GetModelId() == "" || selection.GetTargetId() != "" {
			return invalidModelSelection("model selection requires a model and has no native target", nil)
		}
	case model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI:
		if selection.GetTargetId() == "" {
			return invalidModelSelection("CLI selection requires an authorized native target", nil)
		}
	default:
		return invalidModelSelection("execution selection kind is unavailable", nil)
	}
	return nil
}

func cloneExecutionSelection(selection *model.ExecutionSelection) *model.ExecutionSelection {
	if selection == nil {
		return nil
	}
	return proto.Clone(selection).(*model.ExecutionSelection)
}

// ResolveExecutionSelection authorizes the original record through the same
// effective-owner catalog and grants as name-based admission.
func (s *ProviderConfigService) ResolveExecutionSelection(
	ctx context.Context, actorPTID string, selection *model.ExecutionSelection,
) (*persistence.AgentProvider, error) {
	if err := ValidateExecutionSelection(selection); err != nil {
		return nil, err
	}
	providers, err := s.ListEffective(ctx, actorPTID)
	if err != nil {
		return nil, err
	}
	for i := range providers {
		provider := &providers[i]
		if provider.ID != selection.GetRecordId() {
			continue
		}
		kind := model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_MODEL
		if provider.RuntimeKind == providerRuntimeCLI {
			kind = model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI
		}
		if kind != selection.GetKind() {
			return nil, invalidModelSelection("selected record has a different execution kind", nil)
		}
		if kind == model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI {
			definition, err := s.effectiveProviderCatalog(ctx, provider, s.runtimeModels)
			if err != nil {
				return nil, err
			}
			config, err := readProviderRuntimeConfig(definition, provider)
			if err != nil {
				return nil, err
			}
			if selection.GetTargetId() != config.GetTargetId() {
				return nil, invalidModelSelection("selected native target no longer belongs to this configuration", nil)
			}
		}
		if err := s.Authorize(ctx, actorPTID, provider, selection.GetModelId()); err != nil {
			return nil, err
		}
		return provider, nil
	}
	return nil, errcode.New(errcode.AgentSecurityViolation, http.StatusForbidden,
		"selected execution record is not available to this actor", nil)
}

// ResolveSelection never replaces a deleted or shadowed record by name.
func (r *RuntimeAdmissionResolver) ResolveSelection(
	ctx context.Context, actorPTID string, selection *model.ExecutionSelection,
) (*AdmissionSnapshot, error) {
	provider, err := r.providers.ResolveExecutionSelection(ctx, actorPTID, selection)
	if err != nil {
		return nil, err
	}
	admission, err := r.resolveRecord(ctx, actorPTID, provider, selection.GetModelId())
	if err != nil {
		return nil, err
	}
	if !proto.Equal(admission.ExecutionSelection, selection) {
		return nil, invalidModelSelection("selected record changed during authorization", nil)
	}
	return admission, nil
}

func (s *TurnService) resolveSelectedRuntime(ctx context.Context, config *TurnConfig) (*AdmissionSnapshot, error) {
	return s.resolveSelectedRuntimeWithResolver(ctx, config, s.admissionResolver)
}

func (s *TurnService) resolveSelectedRuntimeWithResolver(
	ctx context.Context, config *TurnConfig, resolver *RuntimeAdmissionResolver,
) (*AdmissionSnapshot, error) {
	if config.ExecutionSelection == nil {
		admission, err := resolver.Resolve(ctx, config.ActorID, config.Provider, config.Model)
		if err == nil {
			config.ExecutionSelection = cloneExecutionSelection(admission.ExecutionSelection)
		}
		return admission, err
	}
	admission, err := resolver.ResolveSelection(ctx, config.ActorID, config.ExecutionSelection)
	if err != nil {
		return nil, err
	}
	if (config.Provider != "" && config.Provider != admission.ProviderID) ||
		(config.Model != "" && config.Model != admission.ModelID) {
		return nil, invalidModelSelection("execution selection contradicts the Provider/model projection", nil)
	}
	config.Provider, config.Model = admission.ProviderID, admission.ModelID
	return admission, nil
}

// Conversation writes keep an authorized resource reference on the original
// row. Native selections require current account readiness; Turn admission
// checks readiness and access again before execution.
func authorizeConversationSelection(
	ctx context.Context, actorID, providerID, modelID string, selection *model.ExecutionSelection,
) (string, string, []byte, error) {
	if selection == nil {
		return providerID, modelID, nil, nil
	}
	if err := ValidateExecutionSelection(selection); err != nil {
		return "", "", nil, err
	}
	configs := NewProviderConfigService()
	provider, err := configs.ResolveExecutionSelection(ctx, actorID, selection)
	if err != nil {
		return "", "", nil, err
	}
	if selection.GetKind() == model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI {
		resolver := NewRuntimeAdmissionResolver(configs, NewModelConfigService())
		if _, err := resolver.ResolveSelection(ctx, actorID, selection); err != nil {
			return "", "", nil, err
		}
	}
	if (providerID != "" && providerID != provider.Name) ||
		(modelID != "" && modelID != selection.ModelId) {
		return "", "", nil, invalidModelSelection("Topic execution selection contradicts its Provider/model projection", nil)
	}
	encoded, err := persistence.MarshalExecutionSelection(selection)
	return provider.Name, selection.ModelId, encoded, err
}
