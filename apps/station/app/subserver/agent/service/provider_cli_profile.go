package service

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

// providerCatalog separates a resource's identity from its installed adapter.
// Legacy CLI identities are backfilled at startup, never guessed at dispatch.
func providerCatalog(record *persistence.AgentProvider) *catalog.CatalogProvider {
	if record == nil {
		return nil
	}
	id := record.Name
	if strings.HasPrefix(record.Protocol, "plugin:") {
		id = strings.TrimPrefix(record.Protocol, "plugin:")
	} else if record.RuntimeKind == providerRuntimeCLI {
		id = record.CLIAdapterID
	}
	cp := catalog.Find(id)
	if cp == nil {
		return nil
	}
	result := *cp
	result.ID = record.Name
	if record.DisplayName != "" {
		result.Name = record.DisplayName
	}
	return &result
}

func invalidCLIProfile(message string) error {
	return errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, message, nil)
}

// Management and admission project only the selected record's own directory.
func (s *ProviderConfigService) effectiveProviderCatalog(ctx context.Context, record *persistence.AgentProvider, runtime *RuntimeModelCatalog) (*catalog.CatalogProvider, error) {
	if runtime == nil {
		runtime = s.runtimeModels
	}
	cp := providerCatalog(record)
	if cp != nil && runtime != nil {
		effective := runtime.EffectiveProvider(record, *cp)
		cp = &effective
	}
	return cp, nil
}

func (s *ProviderConfigService) validateCLIProfile(ctx context.Context, record *persistence.AgentProvider) error {
	if record.RuntimeKind != providerRuntimeCLI {
		if record.CLIAdapterID != "" {
			return invalidCLIProfile("only native CLI records can select a CLI adapter")
		}
		return nil
	}
	cp, err := s.effectiveProviderCatalog(ctx, record, nil)
	if err != nil {
		return err
	}
	if cp == nil || cp.RuntimeKind != providerRuntimeCLI {
		return invalidCLIProfile("registered CLI adapter is required")
	}
	if len(record.Config) == 0 {
		return nil
	}
	config, err := readProviderRuntimeConfig(cp, record)
	if err != nil {
		return err
	}
	return ValidateProviderRuntimeConfig(cp, config)
}

func readProviderRuntimeConfig(cp *catalog.CatalogProvider, record *persistence.AgentProvider) (*model.ProviderRuntimeConfig, error) {
	if len(record.Config) > 0 {
		var configured model.ProviderRuntimeConfig
		if err := json.Unmarshal(record.Config, &configured); err != nil {
			return nil, errcode.New(errcode.AgentInvalidSourceState, http.StatusConflict, "CLI runtime configuration is invalid", nil)
		}
	}
	return EffectiveProviderRuntimeConfig(cp, record), nil
}
