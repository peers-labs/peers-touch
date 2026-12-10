package service

import (
	"context"
	"fmt"
	"os"
	"sort"
	"strings"
	"sync"
)

// SearchProvider is the stable extension boundary for web retrieval backends.
//
// The model-facing web_search tool and WebSearchService depend only on this
// interface. A new search backend (SearXNG today; future keyless/self-hosted
// or provider-native backends) is added by:
//
//  1. implementing SearchProvider in its own file;
//  2. calling RegisterSearchProvider("<name>", factory) (typically from init).
//
// No change to the tool schema, the service validation or agent wiring is
// required. Implementations must return bounded, normalized results and must
// never log credentials.
type SearchProvider interface {
	Name() string
	Search(ctx context.Context, query string, maxResults int) ([]WebSearchResult, error)
}

// SearchProviderConfig is the neutral construction input. Provider-specific
// settings (base URL, key, engine list) travel here or are read by the factory
// from the environment; the core never interprets provider-specific keys.
type SearchProviderConfig struct {
	Name    string
	BaseURL string
	APIKey  string
}

// SearchProviderFactory constructs a provider from neutral config.
type SearchProviderFactory func(cfg SearchProviderConfig) (SearchProvider, error)

var (
	searchProviderMu        sync.RWMutex
	searchProviderFactories = map[string]SearchProviderFactory{}
)

// RegisterSearchProvider adds a named backend factory. It is intended for
// provider files (usually via init). Duplicate names fail loudly so two
// backends cannot silently own the same selection key.
func RegisterSearchProvider(name string, factory SearchProviderFactory) {
	name = strings.ToLower(strings.TrimSpace(name))
	if name == "" || factory == nil {
		panic("RegisterSearchProvider requires a name and factory")
	}
	searchProviderMu.Lock()
	defer searchProviderMu.Unlock()
	if _, exists := searchProviderFactories[name]; exists {
		panic("search provider already registered: " + name)
	}
	searchProviderFactories[name] = factory
}

// RegisteredSearchProviders returns the sorted registered backend names.
func RegisteredSearchProviders() []string {
	searchProviderMu.RLock()
	defer searchProviderMu.RUnlock()
	names := make([]string, 0, len(searchProviderFactories))
	for name := range searchProviderFactories {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

// NewSearchProvider constructs the named backend.
func NewSearchProvider(cfg SearchProviderConfig) (SearchProvider, error) {
	name := strings.ToLower(strings.TrimSpace(cfg.Name))
	if name == "" {
		name = DefaultSearchProviderName
	}
	searchProviderMu.RLock()
	factory, ok := searchProviderFactories[name]
	searchProviderMu.RUnlock()
	if !ok {
		return nil, fmt.Errorf("unknown web search provider %q (registered: %s)",
			name, strings.Join(RegisteredSearchProviders(), ", "))
	}
	return factory(cfg)
}

// DefaultSearchProviderName is the keyless self-hosted backend shipped by
// default. Operators select another registered backend with
// PEERS_WEB_SEARCH_PROVIDER.
const DefaultSearchProviderName = "searxng"

// SearchProviderNameFromEnv resolves the selected backend name.
func SearchProviderNameFromEnv() string {
	if name := strings.ToLower(strings.TrimSpace(os.Getenv(envWebSearchProvider))); name != "" {
		return name
	}
	return DefaultSearchProviderName
}

// NewConfiguredSearchProvider builds the backend selected by environment.
// Provider-specific environment is read inside each factory.
func NewConfiguredSearchProvider() (SearchProvider, error) {
	return NewSearchProvider(SearchProviderConfig{Name: SearchProviderNameFromEnv()})
}
