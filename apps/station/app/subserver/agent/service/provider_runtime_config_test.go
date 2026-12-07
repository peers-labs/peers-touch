package service

import (
	"strings"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

func TestValidateProviderRuntimeConfigAcceptsRegisteredDefaultWithoutCatalogRows(t *testing.T) {
	provider := &catalog.CatalogProvider{
		ID:             "codex-cli",
		RuntimeKind:    "cli",
		DefaultModel:   "default",
		DefaultTimeout: 120,
		Configurable:   []string{"default-model", "startup-args", "environment", "timeout"},
	}

	err := ValidateProviderRuntimeConfig(provider, &model.ProviderRuntimeConfig{
		DefaultModel:   "default",
		StartupArgs:    []string{"--verbose"},
		Environment:    map[string]string{"TZ": "UTC"},
		TimeoutSeconds: 120,
	})
	if err != nil {
		t.Fatalf("registered adapter default should be valid: %v", err)
	}
}

func TestValidateProviderRuntimeConfigAcceptsKnownNativeModelWithoutDiscovery(t *testing.T) {
	provider := &catalog.CatalogProvider{
		ID:             "trae-cli",
		RuntimeKind:    "cli",
		DefaultModel:   "default",
		DefaultTimeout: 120,
		Configurable:   []string{"default-model", "startup-args", "environment", "timeout"},
		Models: []catalog.CatalogModel{
			{ID: "default"},
			{ID: "seed-2.1"},
		},
	}

	err := ValidateProviderRuntimeConfig(provider, &model.ProviderRuntimeConfig{
		DefaultModel:   "missing",
		TimeoutSeconds: 120,
	})
	if err != nil {
		t.Fatalf("provider-owned native model depends on Station discovery: %v", err)
	}
	for _, invalid := range []string{" leading", "trailing ", "model\x00value", strings.Repeat("m", 513)} {
		if err := ValidateProviderRuntimeConfig(provider, &model.ProviderRuntimeConfig{
			DefaultModel: invalid, TimeoutSeconds: 120,
		}); err == nil {
			t.Fatalf("invalid native model was accepted: %q", invalid)
		}
	}
}
