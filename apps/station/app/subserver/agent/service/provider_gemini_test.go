package service

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
)

func TestGeminiCatalogDispatchUsesCompatibilityEndpoint(t *testing.T) {
	catalog.RestoreForTesting()
	entry := catalog.Find("google")
	if entry == nil {
		t.Fatal("Google is missing from the builtin catalog")
	}
	adapter, ok := newProviderAdapterRegistry().resolve(entry.Protocol)
	if !ok || adapter.runtimeKind != "http" || adapter.call == nil {
		t.Fatal("Google catalog has no callable HTTP adapter")
	}
	for _, suffix := range []string{"", "/v1beta", "/v1beta/", "/v1beta/openai", "/v1beta/openai/chat/completions"} {
		t.Run(suffix, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != http.MethodPost || r.URL.Path != "/v1beta/openai/chat/completions" ||
					r.Header.Get("Authorization") != "Bearer google-test-key" {
					t.Errorf("unexpected Gemini request: %s %s", r.Method, r.URL.Path)
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				var body map[string]any
				if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
					t.Error(err)
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				if body["model"] != "gemini-test" || body["max_tokens"] != float64(128) || body["thinking"] != nil {
					t.Errorf("unexpected Gemini payload: %+v", body)
				}
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(`{"model":"gemini-test","choices":[{"message":{"content":"hello"},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":2}}`))
			}))
			defer upstream.Close()
			result, err := adapter.call(context.Background(), NewProviderService(nil), providerInvocation{
				baseURL: upstream.URL + suffix, apiKey: "google-test-key", model: "gemini-test", maxOutputTokens: 128,
				request: &ProviderCallRequest{
					ThinkingMode: domain.ThinkingModeAuto,
					Messages:     []domain.Message{{Role: domain.MessageRoleUser, Content: "hello"}},
				},
			})
			if err != nil {
				t.Fatal(err)
			}
			if result.Content != "hello" || result.Model != "gemini-test" ||
				result.InputTokens != 3 || result.OutputTokens != 2 || result.FinishReason != "stop" {
				t.Fatalf("unexpected result: %+v", result)
			}
		})
	}
}

func TestGeminiStreamingPreservesToolContinuation(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Stream   bool              `json:"stream"`
			Messages []openAIMessage   `json:"messages"`
			Tools    []json.RawMessage `json:"tools"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Error(err)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if !body.Stream || len(body.Tools) != 1 || len(body.Messages) != 2 ||
			len(body.Messages[0].ToolCalls) != 1 ||
			body.Messages[0].ToolCalls[0].ID != "previous-call" ||
			body.Messages[1].ToolCallID != "previous-call" {
			t.Errorf("lost tool continuation: %+v", body)
		}
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte("data: {\"model\":\"gemini-test\",\"choices\":[{\"delta\":{\"content\":\"checking\"},\"finish_reason\":null}]}\n\n"))
		_, _ = w.Write([]byte("data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"next-call\",\"type\":\"function\",\"function\":{\"name\":\"skills_\",\"arguments\":\"{\"}}]},\"finish_reason\":null}]}\n\n"))
		_, _ = w.Write([]byte("data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"name\":\"list\",\"arguments\":\"}\"}}]},\"finish_reason\":\"tool_calls\"}],\"usage\":{\"prompt_tokens\":7,\"completion_tokens\":4}}\n\n"))
		_, _ = w.Write([]byte("data: [DONE]\n\n"))
	}))
	defer upstream.Close()
	var deltas []ProviderDelta
	result, err := callGeminiAdapter(context.Background(), NewProviderService(nil), providerInvocation{
		baseURL: upstream.URL, model: "gemini-test", maxOutputTokens: 128,
		request: &ProviderCallRequest{
			ThinkingMode: domain.ThinkingModeAuto,
			Messages: []domain.Message{
				{Role: domain.MessageRoleAssistant, ToolCallsJSON: json.RawMessage(`[{"id":"previous-call","type":"function","function":{"name":"skills_list","arguments":"{}"}}]`)},
				{Role: domain.MessageRoleTool, Content: "none installed", MetadataJSON: json.RawMessage(`{"tool_call_id":"previous-call"}`)},
			},
			Tools: []*domain.ToolDefinition{{Name: "skills_list", JSONSchema: json.RawMessage(`{"type":"object","properties":{}}`)}},
			DeltaSink: func(_ context.Context, delta ProviderDelta) error {
				deltas = append(deltas, delta)
				return nil
			},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if !result.Streamed || result.Content != "checking" || len(deltas) != 1 ||
		len(result.ToolCalls) != 1 || result.ToolCalls[0].ID != "next-call" ||
		result.ToolCalls[0].Name != "skills_list" || result.ToolCalls[0].Arguments != "{}" ||
		result.FinishReason != "tool_calls" {
		t.Fatalf("lost stream or tool fragments: %+v, deltas=%+v", result, deltas)
	}
}

func TestGeminiHTTPErrorRetainsProviderAndRetryAfter(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Retry-After", "12")
		w.WriteHeader(http.StatusTooManyRequests)
	}))
	defer upstream.Close()
	_, err := callGeminiAdapter(context.Background(), NewProviderService(nil), providerInvocation{
		baseURL: upstream.URL, model: "gemini-test", maxOutputTokens: 128,
		request: &ProviderCallRequest{ThinkingMode: domain.ThinkingModeAuto},
	})
	var upstreamError *ProviderHTTPError
	if !errors.As(err, &upstreamError) || upstreamError.Provider != "gemini" ||
		upstreamError.StatusCode != http.StatusTooManyRequests || upstreamError.RetryAfter != "12" {
		t.Fatalf("lost Gemini error classification: %v", err)
	}
}

func TestGeminiSharedDispatchRevalidatesGrant(t *testing.T) {
	catalog.RestoreForTesting()
	openAdmissionTestDB(t, "gemini_shared_dispatch")
	ctx := context.Background()
	providers := NewProviderConfigService()
	var hits atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1beta/openai/chat/completions" ||
			r.Header.Get("Authorization") != "Bearer shared-google-key" {
			t.Error("Gemini bypassed the configured endpoint or shared credential")
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		hits.Add(1)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"granted"},"finish_reason":"stop"}]}`))
	}))
	defer upstream.Close()
	entry := catalog.Find("google")
	if entry == nil || len(entry.Models) == 0 {
		t.Fatal("Google catalog has no configured model")
	}
	modelID := entry.Models[0].ID
	record, err := providers.Create(ctx, ProviderCreateRequest{
		Scope: ProviderScopeStation, ProviderID: entry.ID, BaseURL: upstream.URL + "/v1beta",
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := NewCredentialConfigService().Set(ctx, CredentialSetRequest{
		Scope: ProviderScopeStation, ProviderID: record.Name, APIKey: "shared-google-key",
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := providers.SetAccess(ctx, record.Name, 0,
		[]persistence.ProviderAccessGrant{{ActorPTID: "actor-a", ModelID: modelID}}); err != nil {
		t.Fatal(err)
	}
	service := NewProviderService(nil)
	service.SetAdmissionResolver(NewRuntimeAdmissionResolver(providers, NewModelConfigService()))
	request := &ProviderCallRequest{
		UserID: "actor-a", ProviderID: record.ID, Model: modelID,
		Messages: []domain.Message{{Role: domain.MessageRoleUser, Content: "hello"}},
	}
	result, err := service.Call(ctx, request)
	if err != nil || result.Content != "granted" || hits.Load() != 1 {
		t.Fatalf("Google catalog-to-dispatch failed: %+v %v", result, err)
	}
	if _, err := providers.SetAccess(ctx, record.Name, 1, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := service.Call(ctx, request); err == nil || hits.Load() != 1 {
		t.Fatal("revoked shared Google provider reached upstream")
	}
}
