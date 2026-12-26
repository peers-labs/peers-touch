package providercli

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Endpoints are the owner-facing Dashboard JSON control-plane routes. They
// are projections of the same ProviderManagementPort used by the web console;
// authorization stays with the Station JWT + owner roster.
const (
	pathProviderList   = "/dashboard/api/ai/provider/list"
	pathProviderGet    = "/dashboard/api/ai/provider/get"
	pathProviderCreate = "/dashboard/api/ai/provider/create"
	pathProviderUpdate = "/dashboard/api/ai/provider/update"
	pathProviderDelete = "/dashboard/api/ai/provider/delete"
	pathCredentialSet  = "/dashboard/api/ai/credential/set"
	pathModelDiscover  = "/dashboard/api/ai/model/discover"
	pathAccessSet      = "/dashboard/api/ai/access/set"
)

// Client is the thin HTTP projection client.
type Client struct {
	Station string
	Token   string
	HTTP    *http.Client
}

// Provider is the subset of AgentProviderInfo the CLI renders.
type Provider struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	DisplayName  string `json:"display_name"`
	RuntimeKind  string `json:"runtime_kind"`
	CLIAdapterID string `json:"cli_adapter_id"`
	Enabled      bool   `json:"enabled"`
	// Version is carried as a string because protojson emits int64 fields as strings.
	Version       string `json:"version"`
	RecordID      string `json:"record_id"`
	InstallState  string `json:"install_state"`
	Credential    string `json:"credential_status"`
	DefaultModel  string `json:"default_model"`
	RuntimeConfig struct {
		DefaultModel string `json:"default_model"`
	} `json:"runtime_config"`
	Models []struct {
		ID string `json:"id"`
	} `json:"models"`
	NativeAccountPaths []string `json:"native_account_paths"`
}

// ModelInfo is a discovered model.
type ModelInfo struct {
	ID          string `json:"id"`
	DisplayName string `json:"display_name"`
	Enabled     bool   `json:"enabled"`
}

// AccountFile is one adapter-approved native state file.
type AccountFile struct {
	Path    string `json:"path"`
	Content []byte `json:"content"`
}

type envelope struct {
	Allowed *bool           `json:"allowed,omitempty"`
	Code    string          `json:"code,omitempty"`
	Error   string          `json:"error,omitempty"`
	Reason  string          `json:"reason,omitempty"`
	Message string          `json:"message,omitempty"`
	Data    json.RawMessage `json:"data,omitempty"`
}

func NewClient(station, token string) *Client {
	return &Client{Station: strings.TrimSuffix(station, "/"), Token: token, HTTP: &http.Client{Timeout: 120 * time.Second}}
}

func (c *Client) post(path string, body any, out any) error {
	var payload []byte
	var err error
	if body != nil {
		payload, err = json.Marshal(body)
		if err != nil {
			return err
		}
	}
	req, err := http.NewRequest(http.MethodPost, c.Station+path, bytes.NewReader(payload))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	if c.Token != "" {
		req.Header.Set("Authorization", "Bearer "+c.Token)
	}
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return fmt.Errorf("request %s: %w", path, err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("station returned %d for %s: %s", resp.StatusCode, path, truncate(raw, 400))
	}
	if out == nil {
		return nil
	}
	// Gateway-style envelopes wrap the payload under data; legacy Dashboard
	// routes return the object directly. Accept both shapes.
	var env envelope
	if err := json.Unmarshal(raw, &env); err == nil && len(env.Data) > 0 {
		if env.Allowed != nil && !*env.Allowed {
			return fmt.Errorf("station denied: %s %s", env.Code, firstNonEmpty(env.Reason, env.Error, env.Message))
		}
		return json.Unmarshal(env.Data, out)
	}
	if env.Code != "" || env.Error != "" {
		return fmt.Errorf("station error: %s %s", env.Code, firstNonEmpty(env.Error, env.Reason, env.Message))
	}
	return json.Unmarshal(raw, out)
}

func (c *Client) List() ([]Provider, error) {
	var resp struct {
		Providers []Provider `json:"providers"`
		Items     []Provider `json:"items"`
	}
	if err := c.post(pathProviderList, map[string]any{}, &resp); err != nil {
		return nil, err
	}
	if len(resp.Providers) > 0 {
		return resp.Providers, nil
	}
	return resp.Items, nil
}

func (c *Client) Get(id string) (*Provider, error) {
	var resp struct {
		Provider *Provider `json:"provider"`
	}
	if err := c.post(pathProviderGet, map[string]any{"provider_id": id}, &resp); err != nil {
		return nil, err
	}
	return resp.Provider, nil
}

// CreateProfile creates a provider profile from a catalog adapter.
func (c *Client) CreateProfile(adapterID, displayName string) (*Provider, error) {
	var resp struct {
		Provider *Provider `json:"provider"`
	}
	body := map[string]any{"provider_id": adapterID, "cli_adapter_id": adapterID}
	if displayName != "" {
		body["display_name"] = displayName
	}
	if err := c.post(pathProviderCreate, body, &resp); err != nil {
		return nil, err
	}
	return resp.Provider, nil
}

func (c *Client) setEnabled(id, version string, enabled bool) (*Provider, error) {
	var resp struct {
		Provider *Provider `json:"provider"`
	}
	body := map[string]any{"provider_id": id, "version": version, "enabled": enabled}
	if err := c.post(pathProviderUpdate, body, &resp); err != nil {
		return nil, err
	}
	return resp.Provider, nil
}

func (c *Client) SetDefaultModel(id, version, model string) error {
	var resp struct {
		Provider *Provider `json:"provider"`
	}
	body := map[string]any{
		"provider_id":    id,
		"version":        version,
		"runtime_config": map[string]any{"default_model": model},
	}
	if err := c.post(pathProviderUpdate, body, &resp); err != nil {
		return err
	}
	return nil
}

func (c *Client) Delete(id, version string) error {
	return c.post(pathProviderDelete, map[string]any{"provider_id": id, "version": version}, nil)
}

// SetNativeAccount uploads adapter-approved native state files.
func (c *Client) SetNativeAccount(providerID, adapterID, recordID string, files []AccountFile) error {
	accountFiles := make([]map[string]string, 0, len(files))
	for _, file := range files {
		accountFiles = append(accountFiles, map[string]string{
			"path":    file.Path,
			"content": base64.StdEncoding.EncodeToString(file.Content),
		})
	}
	body := map[string]any{
		"provider_id": providerID,
		"native_account": map[string]any{
			"adapter_id": adapterID,
			"target_id":  "default",
			"record_id":  recordID,
			"files":      accountFiles,
		},
	}
	return c.post(pathCredentialSet, body, nil)
}

func (c *Client) Discover(providerID string) ([]ModelInfo, error) {
	var resp struct {
		Models []ModelInfo `json:"models"`
	}
	if err := c.post(pathModelDiscover, map[string]any{"provider_id": providerID}, &resp); err != nil {
		return nil, err
	}
	return resp.Models, nil
}

// GrantAllAccess makes the profile usable by every actor on this Station.
func (c *Client) GrantAllAccess(providerID string) error {
	body := map[string]any{
		"provider_id": providerID,
		"revision":    0,
		"grants": []map[string]any{{
			"all_actors": true,
			"all_models": true,
		}},
	}
	return c.post(pathAccessSet, body, nil)
}

// ---- token cache ----

type cachedToken struct {
	Token string `json:"token"`
	PTID  string `json:"ptid"`
	Exp   int64  `json:"exp"`
}

func tokenCachePath() string {
	home, err := os.UserHomeDir()
	if err != nil {
		return filepath.Join(os.TempDir(), "peers-provider-cli-token.json")
	}
	return filepath.Join(home, ".peers-touch", "provider-cli-token.json")
}

func readCachedToken() string {
	raw, err := os.ReadFile(tokenCachePath())
	if err != nil {
		return ""
	}
	var cached cachedToken
	if json.Unmarshal(raw, &cached) != nil || cached.Token == "" {
		return ""
	}
	if exp, ok := jwtExpiry(cached.Token); ok && exp > time.Now().Add(60*time.Second).Unix() {
		return cached.Token
	}
	return ""
}

func writeCachedToken(token, ptid string) {
	path := tokenCachePath()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return
	}
	exp, _ := jwtExpiry(token)
	data, _ := json.Marshal(cachedToken{Token: token, PTID: ptid, Exp: exp})
	_ = os.WriteFile(path, data, 0o600)
}

func jwtExpiry(jwt string) (int64, bool) {
	parts := strings.Split(jwt, ".")
	if len(parts) < 2 {
		return 0, false
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return 0, false
	}
	var claims struct {
		Exp int64 `json:"exp"`
	}
	if json.Unmarshal(payload, &claims) != nil || claims.Exp == 0 {
		return 0, false
	}
	return claims.Exp, true
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return value
		}
	}
	return ""
}

func truncate(raw []byte, limit int) string {
	s := string(raw)
	if len(s) > limit {
		return s[:limit] + "…"
	}
	return s
}
