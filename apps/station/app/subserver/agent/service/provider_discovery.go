package service

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	providerv1 "github.com/peers-labs/peers-touch/packages/sdk/go/provider/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
)

// listOllamaModels queries the Ollama native /api/tags endpoint.
func listOllamaModels(ctx context.Context, record *persistence.AgentProvider) ([]catalog.CatalogModel, time.Time, error) {
	base := strings.TrimRight(effectiveHTTPProviderBaseURL(record), "/")
	if base == "" {
		base = "http://127.0.0.1:11434"
	}
	client, err := providerHTTPClient(record, providerHTTPTimeout)
	if err != nil {
		return nil, time.Time{}, err
	}
	if client == nil {
		client = &http.Client{Timeout: providerHTTPTimeout}
	}
	var payload struct {
		Models []struct {
			Name string `json:"name"`
		} `json:"models"`
	}
	if err := getProviderJSON(ctx, client, base+"/api/tags", providerAPIKey(record), &payload); err != nil {
		return nil, time.Time{}, err
	}
	models := make([]catalog.CatalogModel, 0, len(payload.Models))
	for _, m := range payload.Models {
		if strings.TrimSpace(m.Name) == "" {
			continue
		}
		models = append(models, catalog.CatalogModel{
			ID: m.Name, DisplayName: m.Name, Type: "chat", Enabled: true,
			Protocols: []string{"ollama"},
		})
	}
	return models, time.Now(), nil
}

// listOpenAIModels queries the OpenAI-compatible /models endpoint.
func listOpenAIModels(ctx context.Context, record *persistence.AgentProvider) ([]catalog.CatalogModel, time.Time, error) {
	base := strings.TrimRight(effectiveHTTPProviderBaseURL(record), "/")
	if base == "" {
		return nil, time.Time{}, fmt.Errorf("provider base_url is empty")
	}
	modelsURL := openAIModelsURL(base)
	client, err := providerHTTPClient(record, providerHTTPTimeout)
	if err != nil {
		return nil, time.Time{}, err
	}
	if client == nil {
		client = &http.Client{Timeout: providerHTTPTimeout}
	}
	var payload struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := getProviderJSON(ctx, client, modelsURL, providerAPIKey(record), &payload); err != nil {
		return nil, time.Time{}, err
	}
	models := make([]catalog.CatalogModel, 0, len(payload.Data))
	for _, m := range payload.Data {
		if strings.TrimSpace(m.ID) == "" {
			continue
		}
		models = append(models, catalog.CatalogModel{
			ID: m.ID, DisplayName: m.ID, Type: "chat", Enabled: true,
			Protocols: []string{"openai"},
		})
	}
	return models, time.Now(), nil
}

func openAIModelsURL(base string) string {
	switch {
	case strings.HasSuffix(base, "/chat/completions"):
		return strings.TrimSuffix(base, "/chat/completions") + "/models"
	case strings.HasSuffix(base, "/models"):
		return base
	case strings.HasSuffix(base, "/v1"), strings.HasSuffix(base, "/v3"),
		strings.HasSuffix(base, "/api/v3"), strings.HasSuffix(base, "/v1beta"):
		return base + "/models"
	default:
		return base + "/v1/models"
	}
}

func providerAPIKey(record *persistence.AgentProvider) string {
	state, err := providerCredentialState(record)
	if err != nil || state.Source == nil {
		return ""
	}
	if state.Source.Kind == providerv1.CredentialKindTLSClient {
		return ""
	}
	return state.Source.Value
}

func getProviderJSON(ctx context.Context, client *http.Client, endpoint, apiKey string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return err
	}
	if apiKey != "" {
		req.Header.Set("Authorization", "Bearer "+apiKey)
	}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return &ProviderHTTPError{StatusCode: resp.StatusCode, Provider: "provider", Body: "model discovery failed"}
	}
	return json.NewDecoder(resp.Body).Decode(out)
}
