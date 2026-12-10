package service

import (
	"context"
	"strings"
	"testing"
)

type zzFakeSearchProvider struct{ name string }

func (p *zzFakeSearchProvider) Name() string { return p.name }

func (p *zzFakeSearchProvider) Search(context.Context, string, int) ([]WebSearchResult, error) {
	return []WebSearchResult{{Title: "fake", URL: "https://fake"}}, nil
}

// A future backend only needs to implement SearchProvider and register a
// factory; the tool/service must not change. This test pins that extension
// contract.
func TestSearchProviderRegistryAllowsPlugin(t *testing.T) {
	const name = "zz-future-search-plugin"
	RegisterSearchProvider(name, func(cfg SearchProviderConfig) (SearchProvider, error) {
		if cfg.Name != name {
			t.Fatalf("factory got name %q", cfg.Name)
		}
		return &zzFakeSearchProvider{name: name}, nil
	})

	p, err := NewSearchProvider(SearchProviderConfig{Name: name})
	if err != nil {
		t.Fatalf("select registered plugin: %v", err)
	}
	if p.Name() != name {
		t.Fatalf("name=%s", p.Name())
	}
	results, err := p.Search(context.Background(), "q", 1)
	if err != nil || len(results) != 1 {
		t.Fatalf("plugin search broken: %v %+v", err, results)
	}
	if !strings.Contains(strings.Join(RegisteredSearchProviders(), ","), name) {
		t.Fatal("plugin not listed")
	}
}

func TestSearchProviderUnknownNameListsRegistered(t *testing.T) {
	_, err := NewSearchProvider(SearchProviderConfig{Name: "does-not-exist"})
	if err == nil || !strings.Contains(err.Error(), "unknown web search provider") {
		t.Fatalf("expected unknown-provider error, got %v", err)
	}
	if !strings.Contains(err.Error(), "searxng") {
		t.Fatalf("error should list registered providers: %v", err)
	}
}

func TestSearchProviderDefaultIsSearXNG(t *testing.T) {
	t.Setenv(envWebSearchProvider, "")
	if got := SearchProviderNameFromEnv(); got != DefaultSearchProviderName {
		t.Fatalf("default provider=%s", got)
	}
}

func TestNewConfiguredSearchProviderEnvSelection(t *testing.T) {
	t.Setenv(envWebSearchProvider, "searxng")
	t.Setenv(envSearXNGBaseURL, "http://127.0.0.1:8080")
	p, err := NewConfiguredSearchProvider()
	if err != nil {
		t.Fatal(err)
	}
	if p.Name() != "searxng" {
		t.Fatalf("got %s", p.Name())
	}
}
