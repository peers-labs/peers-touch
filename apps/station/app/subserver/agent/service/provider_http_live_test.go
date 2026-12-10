package service

import (
	"context"
	"encoding/json"
	"os"
	"strings"
	"testing"
	"time"

	providerv1 "github.com/peers-labs/peers-touch/packages/sdk/go/provider/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

// The real model backend is independently built. Complete native Agent proof
// uses ExternalRuntime and its original record, never this model-call entry.
func TestProviderPluginLiveManagementDiscoveryDispatchAndRevocation(t *testing.T) {
	raw := os.Getenv("PT_PROVIDER_LIVE_PLUGIN")
	if raw == "" {
		t.Skip("PT_PROVIDER_LIVE_PLUGIN enables an independent real backend")
	}
	var config ProviderPluginConfig
	if json.Unmarshal([]byte(raw), &config) != nil {
		t.Fatal("invalid live plugin configuration")
	}
	base, selected := os.Getenv("PT_PROVIDER_LIVE_URL"), os.Getenv("PT_PROVIDER_LIVE_MODEL")
	secret, kind := os.Getenv("PT_PROVIDER_LIVE_SECRET"), os.Getenv("PT_PROVIDER_LIVE_CREDENTIAL_KIND")
	if base == "" || selected == "" || secret == "" || kind == "" {
		t.Fatal("live connection inputs are missing")
	}
	catalog.RestoreForTesting()
	defer catalog.RestoreForTesting()
	openAdmissionTestDB(t, t.Name())
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	plugin, err := LoadProviderPlugin(ctx, config)
	if err != nil {
		t.Fatal("independent live plugin did not load")
	}
	defer plugin.Close(context.Background())
	providers, models := NewProviderConfigService(), NewModelConfigService()
	runtimeModels := NewRuntimeModelCatalog()
	management := NewProviderManagementService(providers, models, NewCredentialConfigService(),
		runtimeModels, NewProviderModelDiscoveryService(runtimeModels), nil)
	resolver := NewRuntimeAdmissionResolver(providers, models)
	resolver.SetRuntimeModelCatalog(runtimeModels)
	calls := NewProviderService(nil)
	calls.SetAdmissionResolver(resolver)
	management.SetProviderService(calls)
	created, err := management.Create(ctx, StationProviderOwner(), &model.CreateProviderRequest{
		ProviderId: "independent-live", Protocol: plugin.protocol, BaseUrl: base,
	})
	if err != nil {
		t.Fatal("normal Provider creation failed")
	}
	id := created.Provider.Id
	if _, err := management.SetCredential(ctx, StationProviderOwner(), &model.SetCredentialRequest{
		ProviderId: id, Credential: &providerv1.Credential{Kind: kind, Value: secret},
	}); err != nil {
		t.Fatal("typed owner credential configuration failed")
	}
	before, err := providers.GetOwned(ctx, StationProviderOwner(), id)
	if err != nil {
		t.Fatal(err)
	}
	directory, err := management.Discover(ctx, StationProviderOwner(), id)
	if err != nil || len(directory.GetModels()) == 0 {
		t.Fatal("live directory did not reach management")
	}
	after, err := providers.GetOwned(ctx, StationProviderOwner(), id)
	if err != nil || after.Version != before.Version {
		t.Fatal("exchange changed source revision")
	}
	state, err := providerCredentialState(after)
	if err != nil || state.Source.GetKind() != kind || state.Source.GetValue() != secret ||
		kind == "bytecloud_jwt" && matchingDerivedCredential(state, after, config.Version) == nil {
		t.Fatal("typed source and derived credentials left the original vault")
	}
	if _, err := providers.SetAccess(ctx, id, 0, []persistence.ProviderAccessGrant{{
		ActorPTID: "live-actor", ModelID: selected,
	}}); err != nil {
		t.Fatal("normal grant configuration failed")
	}
	var text strings.Builder
	request := &ProviderCallRequest{
		ProviderID: id, UserID: "live-actor", Model: selected, MaxOutputTokens: 512,
		Messages: []domain.Message{{Role: domain.MessageRoleUser, Content: "Reply exactly PEERS_STATION_VERIFIED."}},
		DeltaSink: func(_ context.Context, delta ProviderDelta) error {
			if delta.Type == "text" {
				text.WriteString(delta.Content)
			}
			return nil
		},
	}
	response, err := calls.Call(ctx, request)
	if err != nil || response == nil || !response.Streamed || response.Content != text.String() ||
		!strings.Contains(response.Content, "PEERS_STATION_VERIFIED") {
		t.Fatal("authorized real model stream failed")
	}
	request.DeltaSink = nil
	request.Messages[0].Content = "Call lookup with id=7. Wait for the result instead of inventing it."
	request.Tools = []*domain.ToolDefinition{{
		Name: "lookup", Description: "Look up a test value.",
		JSONSchema: json.RawMessage(`{"type":"object","properties":{"id":{"type":"integer"}},"required":["id"]}`),
	}}
	toolResponse, err := calls.Call(ctx, request)
	if err != nil || toolResponse == nil || len(toolResponse.ToolCalls) != 1 {
		t.Fatal("HTTP tool call missed existing execution boundary")
	}
	current, err := providers.GetOwned(ctx, StationProviderOwner(), id)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := providers.SetAccess(ctx, id, current.AccessRevision, nil); err != nil {
		t.Fatal("normal revocation failed")
	}
	if _, err := calls.Call(ctx, request); err == nil {
		t.Fatal("revoked actor reached the independent backend")
	}
	t.Logf("independent plugin=%s version=%s management/discovery/stream/tools/revocation PASS", config.PluginID, config.Version)
}
