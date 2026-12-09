package service

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
)

func TestSearXNGProviderParsesJSON(t *testing.T) {
	var gotQuery, gotFormat string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotQuery = r.URL.Query().Get("q")
		gotFormat = r.URL.Query().Get("format")
		if r.Header.Get("Accept") != "application/json" {
			t.Errorf("expected JSON accept header")
		}
		_, _ = w.Write([]byte(`{"results":[
			{"title":"A","url":"https://a.example","content":"snippet a","publishedDate":"2026-12-09"},
			{"title":"NoURL","url":"","content":"drop"}
		]}`))
	}))
	defer server.Close()

	p := NewSearXNGProvider(server.URL, server.Client())
	if p.Name() != "searxng" {
		t.Fatalf("name=%s", p.Name())
	}
	results, err := p.Search(context.Background(), "today news", 5)
	if err != nil {
		t.Fatalf("search: %v", err)
	}
	if gotQuery != "today news" || gotFormat != "json" {
		t.Fatalf("query=%q format=%q", gotQuery, gotFormat)
	}
	if len(results) != 1 || results[0].URL != "https://a.example" ||
		results[0].PublishedAt != "2026-12-09" {
		t.Fatalf("unexpected results: %+v", results)
	}
}

func TestSearXNGProviderJSONDisabled(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusForbidden)
	}))
	defer server.Close()
	p := NewSearXNGProvider(server.URL, server.Client())
	_, err := p.Search(context.Background(), "q", 1)
	if err == nil || !strings.Contains(err.Error(), "JSON format is disabled") {
		t.Fatalf("expected json-disabled guidance, got %v", err)
	}
}

func TestSearXNGProviderClampsCount(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"results":[
			{"title":"1","url":"u1"},{"title":"2","url":"u2"},{"title":"3","url":"u3"}
		]}`))
	}))
	defer server.Close()
	p := NewSearXNGProvider(server.URL, server.Client())
	results, err := p.Search(context.Background(), "q", 2)
	if err != nil {
		t.Fatal(err)
	}
	if len(results) != 2 {
		t.Fatalf("want clamp to 2, got %d", len(results))
	}
}

func TestSearXNGRegisteredAndSelectable(t *testing.T) {
	if !slices.Contains(RegisteredSearchProviders(), "searxng") {
		t.Fatalf("searxng must self-register; have %v", RegisteredSearchProviders())
	}
	p, err := NewSearchProvider(SearchProviderConfig{Name: "searxng", BaseURL: "http://127.0.0.1:9"})
	if err != nil {
		t.Fatalf("construct searxng via registry: %v", err)
	}
	if p.Name() != "searxng" {
		t.Fatalf("unexpected provider %q", p.Name())
	}
}

func TestSearXNGFactoryReadsEnvBaseURL(t *testing.T) {
	t.Setenv(envSearXNGBaseURL, "http://env-searx:8080")
	p, err := NewSearchProvider(SearchProviderConfig{Name: "searxng"})
	if err != nil {
		t.Fatal(err)
	}
	sp := p.(*SearXNGProvider)
	if sp.baseURL != "http://env-searx:8080" {
		t.Fatalf("env base url not used: %q", sp.baseURL)
	}
}

func TestWebSearchToolWithSearXNGDispatch(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"results":[{"title":"T","url":"https://e","content":"c"}]}`))
	}))
	defer server.Close()
	registry := NewToolRegistryService(nil, nil)
	svc := NewWebSearchServiceWithProvider(NewSearXNGProvider(server.URL, server.Client()))
	RegisterWebSearchTool(registry, svc)
	res := registry.Dispatch(context.Background(), todoTestMeta(), "web_search", `{"query":"news"}`)
	if res.IsError {
		t.Fatalf("dispatch error: %s", res.Content)
	}
	var out webSearchOutput
	if err := json.Unmarshal([]byte(res.Content), &out); err != nil || out.Provider != "searxng" {
		t.Fatalf("bad output: %s err=%v", res.Content, err)
	}
}
