package service

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func TestWebSearchServiceValidationAndClamp(t *testing.T) {
	provider := &stubSearchProvider{results: []WebSearchResult{{Title: "x", URL: "https://x"}}}
	svc := NewWebSearchServiceWithProvider(provider)

	if _, err := svc.Search(context.Background(), "   ", 5); err == nil {
		t.Fatal("empty query must fail")
	}
	long := strings.Repeat("a", webSearchMaxQueryChars+1)
	if _, err := svc.Search(context.Background(), long, 5); err == nil {
		t.Fatal("oversized query must fail")
	}

	out, err := svc.Search(context.Background(), "q", 0)
	if err != nil {
		t.Fatalf("default max results: %v", err)
	}
	if provider.lastMax != webSearchDefaultResults {
		t.Fatalf("expected default %d, got %d", webSearchDefaultResults, provider.lastMax)
	}
	if out.Provider != "stub" {
		t.Fatalf("unexpected provider %q", out.Provider)
	}

	// Over-large requested count is clamped before reaching the provider.
	if _, err := svc.Search(context.Background(), "q", 999); err != nil {
		t.Fatalf("clamped search failed: %v", err)
	}
	if provider.lastMax != webSearchMaxResults {
		t.Fatalf("expected clamp to %d, got %d", webSearchMaxResults, provider.lastMax)
	}
}

func TestWebSearchServiceNilProvider(t *testing.T) {
	svc := NewWebSearchServiceWithProvider(nil)
	if _, err := svc.Search(context.Background(), "q", 1); err == nil {
		t.Fatal("nil provider must return a configuration error")
	}
}

func TestWebSearchToolDispatch(t *testing.T) {
	registry := NewToolRegistryService(nil, nil)
	svc := NewWebSearchServiceWithProvider(&stubSearchProvider{
		results: []WebSearchResult{{Title: "T", URL: "https://example.com", Snippet: "c"}},
	})
	RegisterWebSearchTool(registry, svc)

	result := registry.Dispatch(context.Background(), todoTestMeta(), "web_search", `{"query":"news","max_results":3}`)
	if result.IsError {
		t.Fatalf("web_search dispatch errored: %s", result.Content)
	}
	var out webSearchOutput
	if err := json.Unmarshal([]byte(result.Content), &out); err != nil {
		t.Fatalf("result is not JSON: %v\n%s", err, result.Content)
	}
	if out.Query != "news" || len(out.Results) != 1 || out.Results[0].URL != "https://example.com" {
		t.Fatalf("unexpected output: %+v", out)
	}

	bad := registry.Dispatch(context.Background(), todoTestMeta(), "web_search", `{"max_results":2}`)
	if !bad.IsError {
		t.Fatal("missing query must return an error result")
	}
}

type stubSearchProvider struct {
	results   []WebSearchResult
	lastMax   int
	lastQuery string
}

func (s *stubSearchProvider) Name() string { return "stub" }

func (s *stubSearchProvider) Search(_ context.Context, query string, maxResults int) ([]WebSearchResult, error) {
	s.lastQuery = query
	s.lastMax = maxResults
	return s.results, nil
}
