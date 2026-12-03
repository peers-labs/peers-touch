package service

import (
	"context"
	"encoding/json"
	"os"
	"slices"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
)

func TestBuiltinToolContractProjectionMatchesAuthoredAsset(t *testing.T) {
	data, err := os.ReadFile("../../../../../../packages/agent-tool-contracts/catalog.json")
	if err != nil {
		t.Fatal(err)
	}
	var authored, compiled any
	if err := json.Unmarshal(data, &authored); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(builtinToolContractJSON), &compiled); err != nil {
		t.Fatal(err)
	}
	authoredBytes, _ := json.Marshal(authored)
	compiledBytes, _ := json.Marshal(compiled)
	if string(authoredBytes) != string(compiledBytes) {
		t.Fatal("compiled builtin projection is stale; regenerate the authored asset")
	}
}

func TestBuiltinToolDirectoryRegistersEveryAuthoredDefinition(t *testing.T) {
	registry := NewToolRegistryService(nil, nil)
	for name, original := range builtinContracts {
		definitions := registry.Definitions([]string{name})
		if len(definitions) != 1 {
			t.Fatalf("builtin %s is absent from canonical registry", name)
		}
		definition := definitions[0]
		var actual, expected any
		if err := json.Unmarshal(definition.JSONSchema, &actual); err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(original.Schema, &expected); err != nil {
			t.Fatal(err)
		}
		actualBytes, _ := json.Marshal(actual)
		expectedBytes, _ := json.Marshal(expected)
		if string(actualBytes) != string(expectedBytes) || definition.Description != original.Description {
			t.Fatalf("%s drifted from authored schema/description", name)
		}
		if original.ExecutionOwner == "desktop-rust" {
			if capabilityIDForTool(name) != original.CapabilityID {
				t.Fatalf("%s has a different capability identity", name)
			}
			result, err := definition.Handler(context.Background(), &domain.ToolCallMeta{}, nil)
			if err == nil || result != nil {
				t.Fatalf("%s fabricated a Station execution result", name)
			}
		}
	}
}

func TestBuiltinToolSchemaConsumerCannotMutateDirectory(t *testing.T) {
	schema := builtinSchema("local_file_read")
	expected := string(schema)
	schema[0] = '!'
	if string(builtinSchema("local_file_read")) != expected {
		t.Fatal("schema consumer mutated the canonical directory")
	}
	if capabilityIDForTool("model_invented_tool") != "" {
		t.Fatal("unregistered tool acquired a capability")
	}
}

func TestBuiltinProcessMethodsRetainOneShellManifest(t *testing.T) {
	registry := NewToolRegistryService(nil, nil)
	primary := capabilityToolManifestSeed(registry.Definitions([]string{"local_shell_exec"})[0]).manifest
	for _, name := range []string{"local_process_read", "local_process_start", "local_process_stop", "local_process_wait"} {
		manifest := capabilityToolManifestSeed(registry.Definitions([]string{name})[0]).manifest
		if !proto.Equal(primary, manifest) {
			t.Fatalf("%s replaced the primary shell manifest", name)
		}
		version, ok := registry.ManifestVersion(name)
		if !ok || version != builtinContract("local_shell_exec").Version {
			t.Fatalf("%s has a different live capability version", name)
		}
	}
}

func TestBuiltinShellBindingExposesEveryOriginalProcessMethod(t *testing.T) {
	registry := NewToolRegistryService(nil, nil)
	manifest := capabilityToolManifestSeed(registry.Definitions([]string{"local_shell_exec"})[0]).manifest
	names := capabilityManifestToolNames(manifest.SourceKind, manifest.ExecutionOwner,
		manifest.CapabilityId, manifest.SourceInstanceId)
	expected := []string{"local_process_read", "local_process_start", "local_process_stop", "local_process_wait", "local_shell_exec"}
	if !slices.Equal(names, expected) {
		t.Fatalf("authorized shell manifest hid process methods: got %v", names)
	}
	set := &AuthorizedCapabilitySet{
		byCapability: map[string]AuthorizedCapability{
			authorizedCapabilityKey(manifest.CapabilityId, manifest.Version): {Manifest: manifest},
		},
	}
	for _, name := range expected {
		capability, ok := set.Tool(name)
		if !ok || !proto.Equal(capability.Manifest, manifest) {
			t.Fatalf("%s cannot resolve its original shell binding", name)
		}
	}
	if _, ok := set.Tool("local_file_read"); ok {
		t.Fatal("shell binding granted an unrelated filesystem capability")
	}
	if names := capabilityManifestToolNames(model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_CLIENT_NATIVE,
		manifest.ExecutionOwner, manifest.CapabilityId, "unregistered_shell"); !slices.Equal(names, []string{"unregistered_shell"}) {
		t.Fatal("unknown source instance acquired builtin tools")
	}
}

func TestBuiltinBackfillUpgradeKeepsImmutableOldManifestAndBinding(t *testing.T) {
	authority := newCapabilityAuthorityTestService(t, "builtin-definition-upgrade")
	if err := authority.db.AutoMigrate(
		&persistence.Skill{}, &persistence.AgentSkillBinding{},
		&persistence.AgentKnowledgeBinding{}, &persistence.ClientCapabilityLease{},
	); err != nil {
		t.Fatal(err)
	}
	registry := NewToolRegistryService(nil, nil)
	old := capabilityToolManifestSeed(registry.Definitions([]string{"local_file_read"})[0]).manifest
	old.Version = "1"
	old.InputSchemaRef = "inline-sha256:legacy-original-schema"
	if _, err := authority.RegisterManifest(context.Background(), old); err != nil {
		t.Fatal(err)
	}
	binding := persistence.AgentCapabilityBinding{
		BindingID: "original-read-binding", Ptid: "ptid:person:old-user", AgentID: "old-agent",
		CapabilityID: old.CapabilityId, CapabilityVersion: old.Version,
		Enabled: true, AgentVersion: 1, Revision: 9,
	}
	if err := authority.db.Create(&binding).Error; err != nil {
		t.Fatal(err)
	}
	backfill := NewCapabilityBackfillService(authority.db, registry)
	backfill.now = authority.now
	if _, err := backfill.Run(context.Background()); err != nil {
		t.Fatalf("existing database cannot start after builtin schema upgrade: %v", err)
	}
	if _, err := backfill.Run(context.Background()); err != nil {
		t.Fatalf("repeated upgrade was not idempotent: %v", err)
	}
	var versions []persistence.CapabilityManifest
	authority.db.Where("capability_id = ?", old.CapabilityId).Find(&versions)
	if len(versions) != 2 {
		t.Fatalf("upgrade lost old immutable manifest: versions=%d", len(versions))
	}
	var retained persistence.AgentCapabilityBinding
	authority.db.First(&retained, "binding_id = ?", binding.BindingID)
	if retained.CapabilityVersion != "1" || retained.Revision != 9 || !retained.Enabled {
		t.Fatal("builtin upgrade silently changed client permission")
	}
}
