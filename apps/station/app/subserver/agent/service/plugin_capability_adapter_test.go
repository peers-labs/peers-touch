package service

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
)

func pluginTestCapability(t *testing.T, ptid string) *model.ClientCapability {
	t.Helper()
	raw, err := json.Marshal(pluginCapabilityDefinition{
		PluginID: "demo", ToolName: "echo", Description: "Return an installed fixture result",
		PackageVersion: "1.0.0", RuntimeDigest: strings.Repeat("a", 64),
		Schema: json.RawMessage(`{"type":"object","properties":{"text":{"type":"string"}},"additionalProperties":false}`),
	})
	if err != nil {
		t.Fatal(err)
	}
	return &model.ClientCapability{
		CapabilityId:  "plugin.tool." + pluginIdentityHash(ptid, "demo", "echo"),
		SchemaVersion: hashBytes(raw), PluginDefinitionJson: raw,
		Permission:  model.CapabilityPermissionState_CAPABILITY_PERMISSION_STATE_GRANTED,
		Constraints: &model.CapabilityConstraints{MaxRequestBytes: 128 * 1024, MaxResultBytes: 256 * 1024},
	}
}

func TestPluginSignedLeaseUsesOriginalCatalogWithoutGrant(t *testing.T) {
	f := newToolDispatchFixture(t)
	f.actorID = "ptid:person:plugin-fixture"
	f.service.capabilityProof.resolver.(*deterministicDeviceSigningKeyResolver).key.ActorPtid = f.actorID
	authority := NewCapabilityAuthorityService(f.db)
	registry := NewToolRegistryService(nil, nil)
	f.service.SetPluginCatalog(authority, registry)
	capability := pluginTestCapability(t, f.actorID)
	manifest, tool, err := pluginCapabilityProjection(f.actorID, capability)
	if err != nil {
		t.Fatal(err)
	}
	request := &model.RegisterClientCapabilityLeaseRequest{Advertisement: &model.ClientCapabilityAdvertisement{
		AdvertisementId: "plugin-advertisement", DeviceId: f.deviceID,
		DeviceSigningKeyId: proofTestSigningKeyID, Platform: model.ClientPlatform_CLIENT_PLATFORM_DESKTOP,
		ConnectionId: "plugin-connection", Capabilities: []*model.ClientCapability{capability},
	}}
	f.signRequest(t, request, model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_REGISTER_LEASE, "plugin-register", 31)
	first, err := f.service.RegisterCapabilityLease(context.Background(), f.actorID, "auth-session-1", f.deviceID, request)
	if err != nil || first.GetLease() == nil {
		t.Fatalf("signed plugin registration: %v", err)
	}
	replay, err := f.service.RegisterCapabilityLease(context.Background(), f.actorID, "auth-session-1", f.deviceID, request)
	if err != nil || !proto.Equal(first, replay) {
		t.Fatalf("plugin lease replay changed original identity: %v", err)
	}
	var stored persistence.CapabilityManifest
	if err := f.db.First(&stored, "capability_id = ? AND version = ?", manifest.CapabilityId, manifest.Version).Error; err != nil {
		t.Fatal(err)
	}
	if stored.OwnerPtid != f.actorID || stored.SourceInstanceID != tool.Name {
		t.Fatal("plugin lost actor/schema identity")
	}
	var bindings int64
	if err := f.db.Model(&persistence.AgentCapabilityBinding{}).Count(&bindings).Error; err != nil {
		t.Fatal(err)
	}
	if bindings != 0 {
		t.Fatal("install granted plugin execution")
	}
	version, ok := registry.ManifestVersion(tool.Name)
	if !ok || version != capability.SchemaVersion || len(registry.Definitions([]string{tool.Name})) != 1 {
		t.Fatal("plugin schema not in original directory")
	}
	f.service.SetPluginCatalog(authority, NewToolRegistryService(nil, nil))
	if err := f.service.RestorePluginDefinitions(context.Background()); err != nil {
		t.Fatal(err)
	}
	if version, ok := f.service.pluginRegistry.ManifestVersion(tool.Name); !ok || version != capability.SchemaVersion {
		t.Fatal("restart changed installed version")
	}
}

func TestPluginProjectionRejectsForeignOrChangedDefinition(t *testing.T) {
	const ptid = "ptid:person:plugin-fixture"
	valid := pluginTestCapability(t, ptid)
	if _, _, err := pluginCapabilityProjection(ptid, valid); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name   string
		mutate func(*model.ClientCapability)
	}{
		{"version", func(c *model.ClientCapability) { c.SchemaVersion = "1" }},
		{"identity", func(c *model.ClientCapability) { c.CapabilityId = "plugin.tool." + strings.Repeat("b", 64) }},
		{"builtin", func(c *model.ClientCapability) { c.CapabilityId = "filesystem.read" }},
		{"missing", func(c *model.ClientCapability) { c.PluginDefinitionJson = nil }},
		{"schema", func(c *model.ClientCapability) {
			c.PluginDefinitionJson = []byte(`{"plugin_id":"demo","tool_name":"echo","package_version":"1","runtime_digest":"` + strings.Repeat("a", 64) + `","schema":{"type":"string"}}`)
			c.SchemaVersion = hashBytes(c.PluginDefinitionJson)
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c := proto.Clone(valid).(*model.ClientCapability)
			tc.mutate(c)
			if _, _, err := pluginCapabilityProjection(ptid, c); err == nil {
				t.Fatal("changed plugin descriptor accepted")
			}
		})
	}
	if _, _, err := pluginCapabilityProjection("ptid:person:foreign", valid); err == nil {
		t.Fatal("foreign plugin accepted")
	}
}
