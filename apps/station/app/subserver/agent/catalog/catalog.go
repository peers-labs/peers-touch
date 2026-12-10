package catalog

import (
	_ "embed"
	"fmt"
	"maps"
	"strconv"
	"strings"
	"sync"

	"gopkg.in/yaml.v2"
)

//go:embed providers.default.yaml
var defaultCatalogYAML []byte

type CatalogModel struct {
	ID              string `yaml:"id"`
	DisplayName     string `yaml:"display_name"`
	Description     string `yaml:"description"`
	Type            string `yaml:"type"`
	Enabled         bool   `yaml:"enabled"`
	ContextWindow   int    `yaml:"context_window"`
	ThinkingControl string `yaml:"thinking_control"`
	// Capabilities is the dynamic capability projection carried by adapter,
	// provider-plugin and native-directory models. The embedded YAML no longer
	// authors static per-model capability lists; the normalized snapshot and
	// database overrides are the builtin authority.
	Capabilities             []string `yaml:"-"`
	Protocols                []string `yaml:"protocols"`
	DefaultReasoningLevel    string   `yaml:"default_reasoning_level"`
	SupportedReasoningLevels []string `yaml:"supported_reasoning_levels"`
}

type CatalogProvider struct {
	ID                    string            `yaml:"id"`
	Name                  string            `yaml:"name"`
	Description           string            `yaml:"description"`
	Enabled               bool              `yaml:"enabled"`
	Builtin               bool              `yaml:"builtin"`
	ShowChecker           bool              `yaml:"show_checker"`
	ShowAPIKey            *bool             `yaml:"show_api_key"`
	Protocol              string            `yaml:"protocol"`
	Discovery             string            `yaml:"discovery"`
	HomeURL               string            `yaml:"home_url"`
	APIKeyURL             string            `yaml:"api_key_url"`
	DefaultBaseURL        string            `yaml:"default_base_url"`
	RuntimeKind           string            `yaml:"runtime_kind"`
	CredentialEnvironment map[string]string `yaml:"credential_environment"`
	CLIArgv               []string          `yaml:"cli_argv"`
	ModelCatalogArgv      []string          `yaml:"model_catalog_argv"`
	DefaultModel          string            `yaml:"default_model"`
	DefaultTimeout        int               `yaml:"default_timeout_seconds"`
	WorkspacePolicy       string            `yaml:"workspace_policy"`
	Configurable          []string          `yaml:"configurable"`
	Capabilities          []string          `yaml:"adapter_capabilities"`
	Models                []CatalogModel    `yaml:"models"`
}

type catalogFile struct {
	Providers []CatalogProvider `yaml:"providers"`
}

var (
	catalogOnce     sync.Once
	catalogRegistry []CatalogProvider
	catalogMu       sync.RWMutex
)

func loadCatalog() {
	catalogMu.Lock()
	defer catalogMu.Unlock()
	var f catalogFile
	if err := yaml.Unmarshal(defaultCatalogYAML, &f); err != nil {
		catalogRegistry = []CatalogProvider{}
		return
	}
	catalogRegistry = f.Providers
}

func List() []CatalogProvider {
	catalogOnce.Do(loadCatalog)
	catalogMu.RLock()
	defer catalogMu.RUnlock()
	return cloneProviders(catalogRegistry)
}

func Find(id string) *CatalogProvider {
	items := List()
	for i := range items {
		if items[i].ID == id {
			return &items[i]
		}
	}
	return nil
}

// Register adds a validated installed adapter without replacing embedded IDs.
func Register(provider CatalogProvider) error {
	catalogOnce.Do(loadCatalog)
	catalogMu.Lock()
	defer catalogMu.Unlock()
	for _, existing := range catalogRegistry {
		if existing.ID == provider.ID {
			return fmt.Errorf("provider catalog ID is already registered")
		}
	}
	catalogRegistry = append(catalogRegistry, cloneProviders([]CatalogProvider{provider})[0])
	return nil
}

func Unregister(id string) {
	catalogMu.Lock()
	defer catalogMu.Unlock()
	for i, provider := range catalogRegistry {
		if provider.ID == id {
			catalogRegistry = append(catalogRegistry[:i], catalogRegistry[i+1:]...)
			return
		}
	}
}

func FormatArgv(argv []string) string {
	formatted := make([]string, 0, len(argv))
	for _, value := range argv {
		if strings.ContainsAny(value, " \t\"'") {
			formatted = append(formatted, strconv.Quote(value))
			continue
		}
		formatted = append(formatted, value)
	}
	return strings.Join(formatted, " ")
}

func (p CatalogProvider) SupportsConfiguration(field string) bool {
	for _, candidate := range p.Configurable {
		if candidate == field {
			return true
		}
	}
	return false
}

// SetForTesting replaces the catalog registry with the given providers.
// It must only be called from tests. Callers should defer RestoreForTesting
// to avoid polluting other tests.
func SetForTesting(providers []CatalogProvider) {
	catalogOnce.Do(func() {}) // ensure sync.Once is spent
	catalogMu.Lock()
	defer catalogMu.Unlock()
	catalogRegistry = cloneProviders(providers)
}

func cloneProviders(providers []CatalogProvider) []CatalogProvider {
	result := append([]CatalogProvider(nil), providers...)
	for i := range result {
		p := &result[i]
		if p.ShowAPIKey != nil {
			value := *p.ShowAPIKey
			p.ShowAPIKey = &value
		}
		p.CLIArgv = append([]string(nil), p.CLIArgv...)
		p.CredentialEnvironment = maps.Clone(p.CredentialEnvironment)
		p.ModelCatalogArgv = append([]string(nil), p.ModelCatalogArgv...)
		p.Configurable = append([]string(nil), p.Configurable...)
		p.Capabilities = append([]string(nil), p.Capabilities...)
		p.Models = append([]CatalogModel(nil), p.Models...)
		for j := range p.Models {
			p.Models[j].Capabilities = append([]string(nil), p.Models[j].Capabilities...)
			p.Models[j].SupportedReasoningLevels = append([]string(nil), p.Models[j].SupportedReasoningLevels...)
		}
	}
	return result
}

// RestoreForTesting reloads the catalog from the embedded default YAML.
func RestoreForTesting() {
	loadCatalog()
}
