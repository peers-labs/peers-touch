package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
)

// SearXNGProvider is a keyless, self-hosted metasearch backend. It targets an
// operator-run SearXNG instance with the JSON format enabled
// (search.formats includes "json" in settings.yml). No vendor API key is
// required; the operator owns the instance and its upstream engines. This fits
// the decentralized Station deployment model: each Station can point at its
// own or a trusted SearXNG.
const (
	envSearXNGBaseURL  = "PEERS_SEARXNG_BASE_URL"
	defaultSearXNGBase = "http://127.0.0.1:8080"
	searXNGSearchPath  = "/search"
)

// SearXNGProvider calls a SearXNG JSON API.
type SearXNGProvider struct {
	baseURL string
	client  *http.Client
}

// NewSearXNGProvider constructs a provider. An empty baseURL falls back to
// the local default; callers may inject a test client.
func NewSearXNGProvider(baseURL string, client *http.Client) *SearXNGProvider {
	if strings.TrimSpace(baseURL) == "" {
		baseURL = defaultSearXNGBase
	}
	if client == nil {
		client = &http.Client{Timeout: webSearchTimeout}
	}
	return &SearXNGProvider{baseURL: strings.TrimRight(strings.TrimSpace(baseURL), "/"), client: client}
}

func (p *SearXNGProvider) Name() string { return "searxng" }

type searxngResponse struct {
	Results []struct {
		Title         string `json:"title"`
		URL           string `json:"url"`
		Content       string `json:"content"`
		PublishedDate string `json:"publishedDate"`
	} `json:"results"`
}

// Search performs one bounded SearXNG JSON request.
func (p *SearXNGProvider) Search(ctx context.Context, query string, maxResults int) ([]WebSearchResult, error) {
	if maxResults <= 0 {
		maxResults = webSearchDefaultResults
	}
	endpoint, err := url.Parse(p.baseURL + searXNGSearchPath)
	if err != nil {
		return nil, fmt.Errorf("invalid searxng base url: %w", err)
	}
	q := endpoint.Query()
	q.Set("q", query)
	q.Set("format", "json")
	q.Set("categories", "general")
	q.Set("pageno", "1")
	endpoint.RawQuery = q.Encode()

	reqCtx, cancel := context.WithTimeout(ctx, webSearchTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, endpoint.String(), nil)
	if err != nil {
		return nil, fmt.Errorf("build searxng request: %w", err)
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "PeersTouch-Agent-WebSearch/1.0")

	resp, err := p.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("searxng request failed: %w", err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, webSearchMaxBodyBytes+1))
	if err != nil {
		return nil, fmt.Errorf("read searxng response: %w", err)
	}
	if resp.StatusCode == http.StatusForbidden {
		return nil, errors.New("searxng JSON format is disabled on this instance (enable json in search.formats)")
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("searxng returned HTTP %d", resp.StatusCode)
	}
	var decoded searxngResponse
	if err := json.Unmarshal(body, &decoded); err != nil {
		return nil, fmt.Errorf("decode searxng response (is format=json enabled?): %w", err)
	}
	results := make([]WebSearchResult, 0, len(decoded.Results))
	for _, item := range decoded.Results {
		if strings.TrimSpace(item.URL) == "" {
			continue
		}
		results = append(results, WebSearchResult{
			Title:       item.Title,
			URL:         item.URL,
			Snippet:     item.Content,
			PublishedAt: item.PublishedDate,
		})
		if len(results) >= maxResults {
			break
		}
	}
	return results, nil
}

// NewEnvSearXNGProvider builds the keyless provider from environment.
func NewEnvSearXNGProvider() *SearXNGProvider {
	return NewSearXNGProvider(strings.TrimSpace(os.Getenv(envSearXNGBaseURL)), nil)
}

func init() {
	RegisterSearchProvider("searxng", func(cfg SearchProviderConfig) (SearchProvider, error) {
		baseURL := strings.TrimSpace(cfg.BaseURL)
		if baseURL == "" {
			baseURL = strings.TrimSpace(os.Getenv(envSearXNGBaseURL))
		}
		return NewSearXNGProvider(baseURL, nil), nil
	})
}
