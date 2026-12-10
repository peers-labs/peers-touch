package service

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	sdk "github.com/peers-labs/peers-touch/packages/sdk/go/provider/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

//go:embed testdata/provider-plugin/main.go.txt
var externalProviderSource []byte

func buildIndependentProvider(t *testing.T) string {
	t.Helper()
	_, source, _, _ := runtime.Caller(0)
	root := filepath.Clean(filepath.Join(filepath.Dir(source), "..", "..", "..", "..", "..", ".."))
	sdkRoot := filepath.Join(root, "packages", "sdk", "go")
	dir := t.TempDir()
	module := fmt.Sprintf("module independent.example/provider\n\ngo 1.24.6\n\nrequire github.com/peers-labs/peers-touch/packages/sdk/go v0.0.0\nreplace github.com/peers-labs/peers-touch/packages/sdk/go => %s\n", filepath.ToSlash(sdkRoot))
	if err := os.WriteFile(filepath.Join(dir, "go.mod"), []byte(module), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "main.go"), externalProviderSource, 0600); err != nil {
		t.Fatal(err)
	}
	binary := filepath.Join(dir, "provider-plugin")
	command := exec.Command("go", "build", "-mod=mod", "-o", binary, ".")
	command.Dir = dir
	command.Env = append(os.Environ(), "GOWORK=off")
	if output, err := command.CombinedOutput(); err != nil {
		t.Fatalf("independent SDK build: %v\n%s", err, output)
	}
	return binary
}

func loadIndependentProvider(t *testing.T, binary, version string) *ProviderPlugin {
	t.Helper()
	plugin, err := LoadProviderPlugin(context.Background(), ProviderPluginConfig{
		PluginID: "external-test", Version: version, ExecPath: binary, Args: []string{version}})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = plugin.Close(context.Background()) })
	return plugin
}

func writeProviderFrame(t *testing.T, w http.ResponseWriter, key string, message proto.Message) {
	t.Helper()
	raw, err := protojson.Marshal(message)
	if err != nil {
		t.Error(err)
		return
	}
	if err := json.NewEncoder(w).Encode(map[string]json.RawMessage{key: raw}); err != nil {
		return
	}
	if flusher, ok := w.(http.Flusher); ok {
		flusher.Flush()
	}
}

func TestProviderPluginIndependentDispatchAndAuthority(t *testing.T) {
	defer setupTestCatalog()()
	db := openAdmissionTestDB(t, "provider_plugin_dispatch")
	plugin := loadIndependentProvider(t, buildIndependentProvider(t), "1.0.0")
	var hits atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		request := &sdk.GenerateRequest{}
		raw, _ := io.ReadAll(r.Body)
		if protojson.Unmarshal(raw, request) != nil || request.Model != "external-model" ||
			r.Header.Get("Authorization") != "Bearer external-owner-key" ||
			request.Connection.Credential != nil || len(request.Messages) != 1 ||
			request.Messages[0].Content != "hello" || len(request.Tools) != 1 {
			t.Error("external adapter lost authorized inputs")
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		hits.Add(1)
		writeProviderFrame(t, w, "event", &sdk.StreamEvent{Type: "text_delta", Content: "external-"})
		writeProviderFrame(t, w, "event", &sdk.StreamEvent{Type: "text_delta", Content: "ok"})
		writeProviderFrame(t, w, "result", &sdk.GenerateResponse{Content: "external-ok", Model: request.Model,
			FinishReason: "tool_calls", ToolCalls: []*sdk.ToolCall{{Id: "call-1", Name: "lookup", Arguments: `{"q":"x"}`}},
			Usage: &sdk.Usage{InputTokens: 5, OutputTokens: 3}})
	}))
	defer upstream.Close()
	ctx := context.Background()
	providers := NewProviderConfigService()
	record, err := providers.Create(ctx, ProviderCreateRequest{Scope: ProviderScopeStation,
		ProviderID: "external-test", BaseURL: upstream.URL})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := NewCredentialConfigService().Set(ctx, CredentialSetRequest{Scope: ProviderScopeStation,
		ProviderID: record.Name, APIKey: "external-owner-key"}); err != nil {
		t.Fatal(err)
	}
	record, err = providers.GetOwned(ctx, StationProviderOwner(), record.Name)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := providers.SetAccess(ctx, record.Name, 0, []persistence.ProviderAccessGrant{{ActorPTID: "actor-a", ModelID: "external-model"}}); err != nil {
		t.Fatal(err)
	}
	resolver := NewRuntimeAdmissionResolver(providers, NewModelConfigService())
	service := NewProviderService(nil)
	service.SetAdmissionResolver(resolver)
	var deltas strings.Builder
	req := &ProviderCallRequest{ProviderID: record.Name, UserID: "actor-a", Model: "external-model",
		Messages: []domain.Message{{Role: domain.MessageRoleUser, Content: "hello"}},
		Tools:    []*domain.ToolDefinition{{Name: "lookup", JSONSchema: json.RawMessage(`{"type":"object"}`)}},
		DeltaSink: func(_ context.Context, delta ProviderDelta) error {
			if delta.Type != "text" {
				return fmt.Errorf("invalid delta type")
			}
			deltas.WriteString(delta.Content)
			return nil
		}}
	response, err := service.Call(ctx, req)
	if err != nil || response.Content != "external-ok" || deltas.String() != response.Content ||
		!response.Streamed || response.InputTokens != 5 || len(response.ToolCalls) != 1 {
		t.Fatalf("external dispatch: %+v %v", response, err)
	}
	if info, err := plugin.client.Connect(ctx, &sdk.Connection{ProviderId: record.Name}); err != nil || !info.Ready {
		t.Fatalf("connect: %v", err)
	}
	discovery := NewProviderModelDiscoveryService(NewRuntimeModelCatalog())
	if models, _, err := discovery.Discover(ctx, "", catalog.Find(record.Name), record); err != nil || len(models) != 1 {
		t.Fatalf("plugin model discovery: %v", err)
	}
	// Two Station-owned records share one installed adapter, never an identity
	// or credential. Exercise the normal config/grant/ProviderService path.
	secondUpstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		request := &sdk.GenerateRequest{}
		raw, _ := io.ReadAll(r.Body)
		if protojson.Unmarshal(raw, request) != nil || request.Connection.ProviderId != "second-owner" ||
			r.Header.Get("Authorization") != "Bearer second-owner-key" {
			t.Error("second Station configuration inherited first credentials")
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		writeProviderFrame(t, w, "result", &sdk.GenerateResponse{Content: "second-ok", Model: request.Model, FinishReason: "stop"})
	}))
	defer secondUpstream.Close()
	second, err := providers.Create(ctx, ProviderCreateRequest{Scope: ProviderScopeStation, ProviderID: "second-owner",
		Protocol: "plugin:external-test", BaseURL: secondUpstream.URL})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := NewCredentialConfigService().Set(ctx, CredentialSetRequest{Scope: ProviderScopeStation,
		ProviderID: second.Name, APIKey: "second-owner-key"}); err != nil {
		t.Fatal(err)
	}
	if _, err := providers.SetAccess(ctx, second.Name, 0, []persistence.ProviderAccessGrant{{ActorPTID: "actor-a", ModelID: "external-model"}}); err != nil {
		t.Fatal(err)
	}
	secondRequest := *req
	secondRequest.ProviderID, secondRequest.DeltaSink = second.Name, nil
	if result, err := service.Call(ctx, &secondRequest); err != nil || result.Content != "second-ok" {
		t.Fatalf("second config dispatch: %v", err)
	}
	if _, err := providers.SetAccess(ctx, record.Name, 1, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := service.Call(ctx, req); err == nil {
		t.Fatal("revoked grant reached external plugin")
	}
	if hits.Load() != 1 {
		t.Fatal("denied dispatch reached upstream")
	}
	var stored persistence.AgentProvider
	if err := db.First(&stored, "id = ?", record.ID).Error; err != nil {
		t.Fatal(err)
	}
	if strings.Contains(stored.KeyVaults, "external-owner-key") {
		t.Fatal("credential was not encrypted")
	}
	secondRequest.SystemPrompt = "typed-error"
	if _, err := service.Call(ctx, &secondRequest); extractHTTPStatus(err) != http.StatusTooManyRequests {
		t.Fatalf("plugin category lost at Station boundary: %v", err)
	}
}

func TestProviderPluginCancellationIsolationAndFailure(t *testing.T) {
	defer setupTestCatalog()()
	plugin := loadIndependentProvider(t, buildIndependentProvider(t), "1.0.0")
	upstreamCancelled := make(chan struct{}, 1)
	started := make(chan struct{}, 1)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		request := &sdk.GenerateRequest{}
		raw, _ := io.ReadAll(r.Body)
		if protojson.Unmarshal(raw, request) != nil {
			t.Error("invalid request")
			return
		}
		if request.SystemPrompt == "cancel" {
			writeProviderFrame(t, w, "event", &sdk.StreamEvent{Type: "text_delta", Content: "started"})
			started <- struct{}{}
			<-r.Context().Done()
			upstreamCancelled <- struct{}{}
			return
		}
		writeProviderFrame(t, w, "event", &sdk.StreamEvent{Type: "text_delta", Content: request.Connection.ProviderId})
		writeProviderFrame(t, w, "result", &sdk.GenerateResponse{Content: request.Connection.ProviderId, Model: request.Model, FinishReason: "stop"})
	}))
	defer upstream.Close()
	connection := func(id string) *sdk.Connection { return &sdk.Connection{ProviderId: id, BaseUrl: upstream.URL} }
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		_, err := plugin.client.Generate(ctx, &sdk.GenerateRequest{Connection: connection("cancelled"),
			Model: "external-model", SystemPrompt: "cancel"}, func(context.Context, *sdk.StreamEvent) error { return nil })
		done <- err
	}()
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("upstream did not start")
	}
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("cancel: %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("cancel did not return")
	}
	select {
	case <-upstreamCancelled:
	case <-time.After(3 * time.Second):
		t.Fatal("upstream continued after cancellation")
	}
	var wg sync.WaitGroup
	for _, id := range []string{"connection-a", "connection-b"} {
		wg.Add(1)
		go func(id string) {
			defer wg.Done()
			result, err := plugin.client.Generate(context.Background(), &sdk.GenerateRequest{Connection: connection(id), Model: "external-model"},
				func(_ context.Context, event *sdk.StreamEvent) error {
					if event.Content != id {
						return fmt.Errorf("crossed request")
					}
					return nil
				})
			if err != nil || result.Content != id {
				t.Errorf("isolated call failed: %v", err)
			}
		}(id)
	}
	wg.Wait()
	_, err := plugin.client.Generate(context.Background(), &sdk.GenerateRequest{Connection: connection("typed"), Model: "external-model", SystemPrompt: "typed-error"}, nil)
	var typed *sdk.Error
	if !errors.As(err, &typed) || typed.Details.Kind != "rate_limit" || !typed.Details.Retryable {
		t.Fatalf("typed error: %v", err)
	}
	_, err = plugin.client.Generate(context.Background(), &sdk.GenerateRequest{Connection: connection("crash"), Model: "external-model", SystemPrompt: "crash"}, nil)
	if err == nil {
		t.Fatal("plugin crash returned success")
	}
	if _, ok := providerAdapters.resolve("openai"); !ok {
		t.Fatal("plugin crash removed built-in adapter")
	}
}

func TestProviderPluginLoadRollbackAndVersion(t *testing.T) {
	defer setupTestCatalog()()
	binary := buildIndependentProvider(t)
	if _, err := LoadProviderPlugin(context.Background(), ProviderPluginConfig{
		PluginID: "external-test", Version: "9.0.0", ExecPath: binary, Args: []string{"1.0.0"},
	}); err == nil {
		t.Fatal("descriptor version mismatch registered")
	}
	if ProviderRuntimeAdvertised("http", "plugin:external-test") {
		t.Fatal("failed handshake left an adapter")
	}
	plugin := loadIndependentProvider(t, binary, "1.0.0")
	if _, err := LoadProviderPlugin(context.Background(), ProviderPluginConfig{PluginID: "external-test", Version: "1.0.0", ExecPath: binary}); err == nil {
		t.Fatal("duplicate plugin load succeeded")
	}
	if !ProviderRuntimeAdvertised("http", "plugin:external-test") || catalog.Find("external-test") == nil {
		t.Fatal("failed load removed active registration")
	}
	firstVersion := providerAdapterVersion("plugin:external-test")
	record := &persistence.AgentProvider{ID: "stable-record", Name: "configured-instance", Scope: ProviderScopeStation,
		Protocol: "plugin:external-test", Version: 4}
	snapshots := NewRuntimeModelCatalog()
	snapshots.Replace(record, []catalog.CatalogModel{{ID: "prior-discovery", ContextWindow: 8192}}, time.Now())
	if _, _, ok := snapshots.Models(record); !ok {
		t.Fatal("model snapshot was not stored")
	}
	_ = plugin.Close(context.Background())
	if ProviderRuntimeAdvertised("http", "plugin:external-test") {
		t.Fatal("unloaded plugin remains admitted")
	}
	_ = loadIndependentProvider(t, binary, "2.0.0")
	if version := providerAdapterVersion("plugin:external-test"); version == firstVersion || version != "2.0.0" {
		t.Fatal("adapter version did not change")
	}
	if _, _, ok := snapshots.Models(record); ok {
		t.Fatal("plugin upgrade reused old model snapshot")
	}
	snapshots.Replace(record, []catalog.CatalogModel{{ID: "new-discovery", ContextWindow: 16384}}, time.Now())
	if models, _, ok := snapshots.Models(record); !ok || models[0].ID != "new-discovery" {
		t.Fatal("new snapshot not available")
	}
}

func TestProviderPluginFailuresDoNotLeakDiagnostics(t *testing.T) {
	for _, err := range []error{errors.New("secret-key"), &sdk.Error{Details: &sdk.ProviderError{
		Kind: "rate_limit", Message: "secret-key", Retryable: true}}} {
		if mapped := providerPluginCallError(err); strings.Contains(mapped.Error(), "secret-key") {
			t.Fatal("plugin diagnostics escaped")
		}
	}
}

func TestProviderPluginMinimalHTTPUsesConfiguredModelWithoutDiscovery(t *testing.T) {
	testProviderPluginMinimalHTTP(t, nil)
}

func TestProviderPluginMinimalHTTPAcceptsTurnDeltaSinkWithoutStreaming(t *testing.T) {
	var deltas atomic.Int32
	testProviderPluginMinimalHTTP(t, func(context.Context, ProviderDelta) error {
		deltas.Add(1)
		return nil
	})
	if deltas.Load() != 0 {
		t.Fatal("non-streaming adapter manufactured token deltas")
	}
}

func testProviderPluginMinimalHTTP(t *testing.T, sink ProviderDeltaSink) {
	t.Helper()
	defer setupTestCatalog()()
	openAdmissionTestDB(t, "minimal_http_provider_"+t.Name())
	plugin, err := LoadProviderPlugin(context.Background(), ProviderPluginConfig{
		PluginID: "external-test", Version: "1.0.0", ExecPath: buildIndependentProvider(t),
		Args: []string{"1.0.0", "http-minimal"},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer plugin.Close(context.Background())
	management := NewProviderManagementService(NewProviderConfigService(), NewModelConfigService(),
		NewCredentialConfigService(), NewRuntimeModelCatalog(), nil, nil)
	projection, err := management.project(context.Background(), StationProviderOwner(), catalog.Find("external-test"), nil)
	if err != nil {
		t.Fatal(err)
	}
	if projection.AdapterCapabilities.GetModelDiscovery() || projection.Discovery != "static" {
		t.Fatal("minimal HTTP plugin advertised unavailable model discovery")
	}
	var hits atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, err := io.ReadAll(r.Body)
		request := &sdk.GenerateRequest{}
		if err != nil || protojson.Unmarshal(raw, request) != nil ||
			(request.Model != "external-model" && request.Model != "configured-model") ||
			r.Header.Get("Authorization") != "Bearer minimal-key" {
			t.Error("minimal HTTP adapter lost its configured model or credentials")
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		hits.Add(1)
		writeProviderFrame(t, w, "result", &sdk.GenerateResponse{
			Content: "minimal-http-ok", Model: request.Model, FinishReason: "stop"})
	}))
	defer upstream.Close()
	ctx := context.Background()
	config := NewProviderConfigService()
	record, err := config.Create(ctx, ProviderCreateRequest{Scope: ProviderScopeStation,
		ProviderID: "external-test", BaseURL: upstream.URL})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := NewCredentialConfigService().Set(ctx, CredentialSetRequest{
		Scope: ProviderScopeStation, ProviderID: record.Name, APIKey: "minimal-key"}); err != nil {
		t.Fatal(err)
	}
	record, err = config.GetOwned(ctx, StationProviderOwner(), record.Name)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := config.SetAccess(ctx, record.Name, 0, []persistence.ProviderAccessGrant{
		{ActorPTID: "actor-a", ModelID: "external-model"},
	}); err != nil {
		t.Fatal(err)
	}
	discovery := NewProviderModelDiscoveryService(NewRuntimeModelCatalog())
	if _, _, err := discovery.Discover(ctx, "", catalog.Find(record.Name), record); err == nil ||
		err.Error() != "provider does not support model discovery" {
		t.Fatalf("unsupported discovery must be explicit: %v", err)
	}
	service := NewProviderService(nil)
	service.SetAdmissionResolver(NewRuntimeAdmissionResolver(config, NewModelConfigService()))
	request := &ProviderCallRequest{ProviderID: record.Name, UserID: "actor-a", Model: "external-model",
		Messages: []domain.Message{{Role: domain.MessageRoleUser, Content: "hello"}}, DeltaSink: sink}
	result, err := service.Call(ctx, request)
	if err != nil || result.Content != "minimal-http-ok" || result.Streamed || hits.Load() != 1 {
		t.Fatalf("configured model dispatch without discovery: %+v %v", result, err)
	}
	// A model added by Station also works without plugin-side discovery.
	if _, err := NewModelConfigService().Create(ctx, ModelCreateRequest{
		Scope: ProviderScopeStation, ProviderID: record.Name, ModelID: "configured-model",
		Enabled: true, ContextWindow: 8192,
		Capabilities: map[string]bool{"text-input": true, "text-output": true},
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := config.SetAccess(ctx, record.Name, 1, []persistence.ProviderAccessGrant{
		{ActorPTID: "actor-a", ModelID: "configured-model"},
	}); err != nil {
		t.Fatal(err)
	}
	request.Model = "configured-model"
	if result, err := service.Call(ctx, request); err != nil || result.Content != "minimal-http-ok" || result.Streamed || hits.Load() != 2 {
		t.Fatalf("Station-configured model dispatch: %+v %v", result, err)
	}
	request.UserID = "denied-actor"
	if _, err := service.Call(ctx, request); err == nil || hits.Load() != 2 {
		t.Fatal("minimal HTTP adapter bypassed Station grants")
	}
}
