package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
)

// Web search is a Station-owned, provider-backed retrieval tool. It complements
// web_fetch: web_fetch retrieves one known URL, web_search discovers candidate
// sources for a query. The backend is plugged through SearchProvider (see
// search_provider.go); the model-facing tool contract never changes when a new
// search backend is added. The shipped keyless backend is SearXNG.
const (
	webSearchTimeout         = 15 * time.Second
	webSearchMaxQueryChars   = 512
	webSearchDefaultResults  = 5
	webSearchMaxResults      = 10
	webSearchMaxSnippetChars = 1000
	webSearchMaxBodyBytes    = 256 * 1024

	envWebSearchProvider = "PEERS_WEB_SEARCH_PROVIDER"
)

// WebSearchResult is one normalized search hit.
type WebSearchResult struct {
	Title       string `json:"title"`
	URL         string `json:"url"`
	Snippet     string `json:"snippet"`
	PublishedAt string `json:"published_at,omitempty"`
}

type webSearchOutput struct {
	Query     string            `json:"query"`
	Provider  string            `json:"provider"`
	Results   []WebSearchResult `json:"results"`
	Truncated bool              `json:"truncated"`
}

// WebSearchService validates requests and dispatches them to a provider.
type WebSearchService struct {
	provider SearchProvider
}

// NewWebSearchService builds the service from the registered environment-selected
// provider. If the selected backend cannot be constructed the service still
// constructs with a lazy error provider so boot is unaffected; the error is
// reported on the first search call rather than failing Station startup.
func NewWebSearchService() *WebSearchService {
	provider, err := NewConfiguredSearchProvider()
	if err != nil {
		return NewWebSearchServiceWithProvider(&unavailableSearchProvider{err: err})
	}
	return NewWebSearchServiceWithProvider(provider)
}

// NewWebSearchServiceWithProvider injects a provider (used by tests and wiring).
func NewWebSearchServiceWithProvider(provider SearchProvider) *WebSearchService {
	return &WebSearchService{provider: provider}
}

// Search validates the query and clamps the result count before calling the
// provider.
func (s *WebSearchService) Search(ctx context.Context, query string, maxResults int) (*webSearchOutput, error) {
	query = strings.TrimSpace(query)
	if query == "" {
		return nil, errors.New("web search query is empty")
	}
	if len([]rune(query)) > webSearchMaxQueryChars {
		return nil, fmt.Errorf("web search query exceeds %d characters", webSearchMaxQueryChars)
	}
	if maxResults <= 0 {
		maxResults = webSearchDefaultResults
	}
	if maxResults > webSearchMaxResults {
		maxResults = webSearchMaxResults
	}
	if s.provider == nil {
		return nil, errors.New("web search provider is not configured")
	}
	results, err := s.provider.Search(ctx, query, maxResults)
	if err != nil {
		return nil, err
	}
	truncated := false
	if len(results) > maxResults {
		results = results[:maxResults]
		truncated = true
	}
	for i := range results {
		if r := []rune(results[i].Snippet); len(r) > webSearchMaxSnippetChars {
			results[i].Snippet = string(r[:webSearchMaxSnippetChars])
			truncated = true
		}
	}
	return &webSearchOutput{
		Query:     query,
		Provider:  s.provider.Name(),
		Results:   results,
		Truncated: truncated,
	}, nil
}

// unavailableSearchProvider defers a provider construction error to call time.
type unavailableSearchProvider struct{ err error }

func (p *unavailableSearchProvider) Name() string { return "unavailable" }

func (p *unavailableSearchProvider) Search(context.Context, string, int) ([]WebSearchResult, error) {
	return nil, p.err
}

// ---------------------------------------------------------------------------
// Tool registration
// ---------------------------------------------------------------------------

type webSearchArgs struct {
	Query      string `json:"query"`
	MaxResults int    `json:"max_results"`
}

// RegisterWebSearchTool registers the Station-owned web_search builtin.
func RegisterWebSearchTool(registry *ToolRegistryService, svc *WebSearchService) {
	schema := json.RawMessage(`{
  "type": "object",
  "properties": {
    "query": {
      "type": "string",
      "description": "Search query. Be specific; include the current year for recent events.",
      "maxLength": 512
    },
    "max_results": {
      "type": "integer",
      "minimum": 1,
      "maximum": 10,
      "description": "Maximum number of results to return (default 5)."
    }
  },
  "required": ["query"]
}`)
	registry.Register(&domain.ToolDefinition{
		Name:        "web_search",
		Description: "Search the public web for current information and discover source URLs. Use this for facts beyond the model cutoff or when you need sources; then use web_fetch to read a specific result. Returns title, URL and snippet.",
		JSONSchema:  schema,
		Handler: func(ctx context.Context, _ *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
			var args webSearchArgs
			if err := json.Unmarshal(raw, &args); err != nil {
				return &domain.ToolResult{Content: "invalid web_search arguments: " + err.Error(), IsError: true}, nil
			}
			output, err := svc.Search(ctx, args.Query, args.MaxResults)
			if err != nil {
				return &domain.ToolResult{Content: "web_search failed: " + err.Error(), IsError: true}, nil
			}
			payload, marshalErr := json.Marshal(output)
			if marshalErr != nil {
				return &domain.ToolResult{Content: "web_search encode failed: " + marshalErr.Error(), IsError: true}, nil
			}
			return &domain.ToolResult{Content: string(payload)}, nil
		},
	})
}
