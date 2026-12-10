package service

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
)

func TestProviderModelDiscoveryReplacesCatalogOnlyAfterSuccess(t *testing.T) {
	runtimeCatalog := NewRuntimeModelCatalog()
	record := &persistence.AgentProvider{ID: "original-record", ActorPTID: "actor-a", Name: "trae-cli", RuntimeKind: "cli", Version: 1}
	previousObservedAt := time.Now().UTC().Add(-time.Minute)
	runtimeCatalog.Replace(
		record,
		[]catalog.CatalogModel{{ID: "previous-model"}},
		previousObservedAt,
	)
	provider := &catalog.CatalogProvider{
		ID:               "trae-cli",
		RuntimeKind:      "cli",
		ModelCatalogArgv: []string{"traecli", "debug", "models"},
		DefaultTimeout:   120,
		Capabilities:     []string{"streaming"},
	}
	discovery := NewProviderModelDiscoveryService(runtimeCatalog)
	discovery.native = func(
		_ context.Context,
		request *persistence.AgentProvider,
	) ([]catalog.CatalogModel, time.Time, error) {
		if request.ID != record.ID {
			t.Fatalf("discovery replaced the original record")
		}
		return nil, time.Time{}, errors.New("discovery failed")
	}

	if _, _, err := discovery.Discover(
		context.Background(),
		"actor-a",
		provider,
		record,
	); err == nil {
		t.Fatal("failed discovery unexpectedly succeeded")
	}
	models, observedAt, ok := runtimeCatalog.Models(record)
	if !ok ||
		len(models) != 1 ||
		models[0].ID != "previous-model" ||
		!observedAt.Equal(previousObservedAt) {
		t.Fatalf("failed discovery replaced the prior snapshot: %+v %v", models, observedAt)
	}

	discovery.native = func(
		_ context.Context,
		_ *persistence.AgentProvider,
	) ([]catalog.CatalogModel, time.Time, error) {
		return []catalog.CatalogModel{{
			ID:                    "new-model",
			DisplayName:           "New Model",
			ContextWindow:         200000,
			Capabilities:          []string{"streaming", "reasoning"},
			DefaultReasoningLevel: "high",
		}}, time.Now().UTC(), nil
	}
	discovered, observedAt, err := discovery.Discover(
		context.Background(),
		"actor-a",
		provider,
		record,
	)
	if err != nil {
		t.Fatalf("successful discovery returned error: %v", err)
	}
	if len(discovered) != 1 || discovered[0].ID != "new-model" {
		t.Fatalf("discovered models = %+v", discovered)
	}
	stored, storedObservedAt, ok := runtimeCatalog.Models(record)
	if !ok ||
		len(stored) != 1 ||
		stored[0].ID != "new-model" ||
		!storedObservedAt.Equal(observedAt) {
		t.Fatalf("successful discovery did not replace the snapshot: %+v %v", stored, storedObservedAt)
	}
}

func TestProviderModelDiscoveryRejectsCorruptProfileBeforeLaunching(t *testing.T) {
	discovery := NewProviderModelDiscoveryService(NewRuntimeModelCatalog())
	record := &persistence.AgentProvider{ID: "original-record", ActorPTID: "actor-a", Name: "team-cli", RuntimeKind: "cli", Config: []byte(`{"timeout_seconds":"invalid"}`)}
	provider := &catalog.CatalogProvider{ID: record.Name, RuntimeKind: "cli", ModelCatalogArgv: []string{"cli", "models"}}
	if _, _, err := discovery.Discover(context.Background(), "actor-a", provider, record); err == nil {
		t.Fatal("corrupt profile was silently replaced by defaults")
	}
}
