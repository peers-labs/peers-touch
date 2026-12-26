package service

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
)

type providerInvocation struct {
	provider        *persistence.AgentProvider
	request         *ProviderCallRequest
	model           string
	baseURL         string
	apiKey          string
	thinkingMode    string
	maxOutputTokens int
	httpClient      *http.Client
}

// ProviderCallOption customizes a provider HTTP call. Production dispatch
// uses it to attach a per-provider mTLS client; tests keep the default.
type ProviderCallOption func(*providerCallOptions)

type providerCallOptions struct {
	httpClient *http.Client
}

// WithProviderHTTPClient supplies the client built from the provider's stored
// TLS credential. Pass nil to keep the service default client.
func WithProviderHTTPClient(client *http.Client) ProviderCallOption {
	return func(o *providerCallOptions) {
		if client != nil {
			o.httpClient = client
		}
	}
}

func (s *ProviderService) resolveProviderHTTPClient(opts ...ProviderCallOption) *http.Client {
	options := providerCallOptions{}
	for _, opt := range opts {
		opt(&options)
	}
	if options.httpClient != nil {
		return options.httpClient
	}
	return s.httpClient
}

type providerAdapter struct {
	kind         string
	runtimeKind  string
	version      string
	receiptMedia bool
	call         func(context.Context, *ProviderService, providerInvocation) (*ProviderCallResponse, error)
	listModels   func(context.Context, *persistence.AgentProvider) ([]catalog.CatalogModel, time.Time, error)
}

type providerAdapterRegistry struct {
	mu       sync.RWMutex
	adapters map[string]providerAdapter
}

var providerAdapters *providerAdapterRegistry

func init() {
	providerAdapters = newProviderAdapterRegistry()
}

func newProviderAdapterRegistry() *providerAdapterRegistry {
	r := &providerAdapterRegistry{adapters: make(map[string]providerAdapter)}
	r.adapters["openai"] = providerAdapter{kind: providerTypeOpenAI, runtimeKind: "http", receiptMedia: true, call: callOpenAIAdapter, listModels: listOpenAIModels}
	r.adapters["openai-compatible"] = r.adapters["openai"]
	r.adapters["anthropic"] = providerAdapter{kind: providerTypeAnthropic, runtimeKind: "http", call: callAnthropicAdapter}
	r.adapters["gemini"] = providerAdapter{kind: "gemini", runtimeKind: "http", receiptMedia: true, call: callGeminiAdapter}
	r.adapters["ollama"] = providerAdapter{kind: providerTypeOllama, runtimeKind: "http", call: callOllamaAdapter, listModels: listOllamaModels}
	return r
}

func (r *providerAdapterRegistry) resolve(protocol string) (providerAdapter, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	adapter, ok := r.adapters[strings.ToLower(strings.TrimSpace(protocol))]
	return adapter, ok
}

func providerSupportsReceiptMedia(protocol string) bool {
	adapter, ok := providerAdapters.resolve(protocol)
	return ok && adapter.receiptMedia
}
func (r *providerAdapterRegistry) register(protocol string, adapter providerAdapter) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, exists := r.adapters[protocol]; exists {
		return fmt.Errorf("provider adapter is already registered")
	}
	r.adapters[protocol] = adapter
	return nil
}
func (r *providerAdapterRegistry) remove(protocol string) {
	r.mu.Lock()
	delete(r.adapters, protocol)
	r.mu.Unlock()
}

func callOpenAIAdapter(ctx context.Context, s *ProviderService, in providerInvocation) (*ProviderCallResponse, error) {
	if in.baseURL == "" {
		return nil, errcode.New(errcode.AgentProviderFailed,
			http.StatusBadGateway, "provider base_url is empty for openai-compatible provider", nil)
	}
	req := in.request
	return s.callOpenAIWithClient(ctx, in.baseURL, in.apiKey, in.model, req.SystemPrompt,
		req.Messages, req.Attachments, req.Effort, req.ThinkingMode, in.maxOutputTokens,
		req.Tools, req.DeltaSink, req.ToolObservations, in.httpClient)
}
func callAnthropicAdapter(ctx context.Context, s *ProviderService, in providerInvocation) (*ProviderCallResponse, error) {
	if in.baseURL == "" {
		in.baseURL = "https://api.anthropic.com"
	}
	req := in.request
	var cached *PromptCachingResult
	if s.cachingService != nil {
		var err error
		cached, err = s.cachingService.Apply(ctx, req.SystemPrompt, req.Messages, providerTypeAnthropic)
		if err != nil {
			return nil, err
		}
	}
	return s.callAnthropic(ctx, in.baseURL, in.apiKey, in.model, req.SystemPrompt,
		req.Messages, req.Tools, req.Attachments, cached, in.maxOutputTokens, req.DeltaSink,
		WithProviderHTTPClient(in.httpClient))
}
func callGeminiAdapter(ctx context.Context, s *ProviderService, in providerInvocation) (*ProviderCallResponse, error) {
	// Google exposes an OpenAI-compatible API under /v1beta/openai.
	// Pass the full endpoint so the shared transport does not append /v1.
	base := strings.TrimRight(strings.TrimSpace(in.baseURL), "/")
	if base == "" {
		base = "https://generativelanguage.googleapis.com/v1beta"
	}
	switch {
	case strings.HasSuffix(base, "/chat/completions"):
	case strings.HasSuffix(base, "/v1beta/openai"):
		base += "/chat/completions"
	case strings.HasSuffix(base, "/v1beta"):
		base += "/openai/chat/completions"
	default:
		base += "/v1beta/openai/chat/completions"
	}
	in.baseURL = base
	response, err := callOpenAIAdapter(ctx, s, in)
	var upstreamError *ProviderHTTPError
	if errors.As(err, &upstreamError) {
		copy := *upstreamError
		copy.Provider = "gemini"
		err = &copy
	}
	return response, err
}
func callOllamaAdapter(ctx context.Context, s *ProviderService, in providerInvocation) (*ProviderCallResponse, error) {
	if in.baseURL == "" {
		in.baseURL = "http://127.0.0.1:11434"
	}
	req := in.request
	return s.callOllama(ctx, in.baseURL, in.model, req.SystemPrompt, req.Messages,
		req.Attachments, req.ThinkingMode, in.maxOutputTokens, req.Tools, req.DeltaSink,
		WithProviderHTTPClient(in.httpClient))
}
