package service

import (
	"context"
	"encoding/json"
	"os"
	"slices"
	"testing"
	"time"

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
			manifest := capabilityToolManifestSeed(definition).manifest
			if manifest.GetSourceKind() != model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_CLIENT_NATIVE ||
				manifest.GetExecutionOwner() != model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY ||
				manifest.GetCapabilityId() != original.CapabilityID ||
				manifest.GetVersion() != original.Version ||
				manifest.GetSecretBoundary() != "client" ||
				len(manifest.GetRequiredRuntimeCapabilities()) != 0 {
				t.Fatalf("%s lost its declared native capability or execution owner: %v", name, manifest)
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
		manifest.CapabilityId, manifest.SourceInstanceId, manifest.Version)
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
		manifest.ExecutionOwner, manifest.CapabilityId, "unregistered_shell", manifest.Version); !slices.Equal(names, []string{"unregistered_shell"}) {
		t.Fatal("unknown source instance acquired builtin tools")
	}
}

func TestBuiltinOriginalNoteAndFileMutationsRequireManualApproval(t *testing.T) {
	registry := NewToolRegistryService(nil, nil)
	for _, group := range []struct {
		names  []string
		policy model.CapabilityApprovalPolicy
	}{
		{[]string{"platform_file_rename", "platform_file_visibility", "platform_file_delete", "platform_file_restore",
			"applet_note_create", "applet_note_update", "applet_note_delete", "applet_note_restore"},
			model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL},
		{[]string{"platform_file_list", "platform_file_get", "platform_file_read",
			"applet_note_get", "applet_note_list", "applet_note_search"},
			model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO},
	} {
		for _, name := range group.names {
			definition := registry.Definitions([]string{name})[0]
			manifest := capabilityToolManifestSeed(definition).manifest
			if manifest.DefaultApprovalPolicy != group.policy ||
				manifest.SourceKind != model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_BUILTIN_TOOL ||
				manifest.ExecutionOwner != model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION {
				t.Fatalf("%s lost its original execution owner or required approval: %+v", name, manifest)
			}
		}
	}
}

func TestBuiltinCameraRetainsNativeBindingAndManualApproval(t *testing.T) {
	registry := NewToolRegistryService(nil, nil)
	definition := registry.Definitions([]string{"local_camera_capture"})[0]
	manifest := capabilityToolManifestSeed(definition).manifest
	if manifest.CapabilityId != "camera.capture" || manifest.Version != "1" ||
		manifest.SourceKind != model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_CLIENT_NATIVE ||
		manifest.ExecutionOwner != model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY ||
		manifest.DefaultApprovalPolicy != model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL {
		t.Fatal("camera acquired another execution owner or bypassed approval")
	}
	set := &AuthorizedCapabilitySet{byCapability: map[string]AuthorizedCapability{}}
	if _, ok := set.Tool("local_camera_capture"); ok {
		t.Fatal("camera definition became an authorized binding")
	}
	set.byCapability[authorizedCapabilityKey(manifest.CapabilityId, manifest.Version)] =
		AuthorizedCapability{Manifest: manifest}
	if capability, ok := set.Tool("local_camera_capture"); !ok || !proto.Equal(capability.Manifest, manifest) {
		t.Fatal("camera did not resolve its original exact-version binding")
	}
	if _, ok := set.Tool("local_clipboard_read"); ok {
		t.Fatal("camera binding granted clipboard access")
	}
}

func TestBuiltinShareRetainsNativeBindingAndManualApproval(t *testing.T) {
	registry := NewToolRegistryService(nil, nil)
	definition := registry.Definitions([]string{"local_artifact_share"})[0]
	manifest := capabilityToolManifestSeed(definition).manifest
	if manifest.CapabilityId != "share.file" || manifest.Version != "1" ||
		manifest.SourceKind != model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_CLIENT_NATIVE ||
		manifest.ExecutionOwner != model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY ||
		manifest.DefaultApprovalPolicy != model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL {
		t.Fatal("share bypassed native execution or manual approval")
	}
	set := &AuthorizedCapabilitySet{byCapability: map[string]AuthorizedCapability{}}
	if _, ok := set.Tool("local_artifact_share"); ok {
		t.Fatal("share definition became an authorized binding")
	}
	set.byCapability[authorizedCapabilityKey(manifest.CapabilityId, manifest.Version)] =
		AuthorizedCapability{Manifest: manifest}
	if capability, ok := set.Tool("local_artifact_share"); !ok || !proto.Equal(capability.Manifest, manifest) {
		t.Fatal("share did not resolve its original exact-version binding")
	}
	if _, ok := set.Tool("local_camera_capture"); ok {
		t.Fatal("share granted camera access")
	}
}

func TestBuiltinPublicSocialRetainsExactNativeManualBindings(t *testing.T) {
	registry := NewToolRegistryService(nil, nil)
	for _, name := range []string{"local_social_public_head", "local_social_public_publish", "local_social_public_status",
		"local_message_conversations", "local_message_read", "local_message_send", "local_message_status"} {
		definition := registry.Definitions([]string{name})[0]
		manifest := capabilityToolManifestSeed(definition).manifest
		if manifest.CapabilityId != builtinContract(name).CapabilityID || manifest.Version != "1" ||
			manifest.SourceKind != model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_CLIENT_NATIVE ||
			manifest.ExecutionOwner != model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY ||
			manifest.DefaultApprovalPolicy != model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL {
			t.Fatalf("%s lost native ownership or exact approval", name)
		}
		set := &AuthorizedCapabilitySet{byCapability: map[string]AuthorizedCapability{
			authorizedCapabilityKey(manifest.CapabilityId, manifest.Version): {Manifest: manifest},
		}}
		if _, ok := set.Tool(name); !ok {
			t.Fatalf("%s cannot consume its exact original binding", name)
		}
		for _, other := range []string{"local_camera_capture", "local_clipboard_read", "local_social_public_publish",
			"local_message_conversations", "local_message_read", "local_message_send", "local_message_status"} {
			if other != name {
				if _, ok := set.Tool(other); ok {
					t.Fatalf("%s granted unrelated operation %s", name, other)
				}
			}
		}
		if _, err := definition.Handler(context.Background(), &domain.ToolCallMeta{}, nil); err == nil {
			t.Fatalf("%s fabricated a Station-side signed publication", name)
		}
	}
}

func TestBuiltinComputerMethodsRetainSharedNativeManifest(t *testing.T) {
	registry := NewToolRegistryService(nil, nil)
	groups := map[string][]string{
		"computer_list_windows": {"computer_list_apps", "computer_list_windows", "computer_observe"},
		"computer_click": {
			"computer_click", "computer_drag", "computer_hotkey",
			"computer_press_key", "computer_scroll", "computer_type_text",
		},
	}
	for primaryName, expected := range groups {
		t.Run(primaryName, func(t *testing.T) {
			primary := capabilityToolManifestSeed(registry.Definitions([]string{primaryName})[0]).manifest
			names := capabilityManifestToolNames(primary.GetSourceKind(), primary.GetExecutionOwner(),
				primary.GetCapabilityId(), primary.GetSourceInstanceId(), primary.GetVersion())
			if !slices.Equal(names, expected) {
				t.Fatalf("native binding hides original computer methods: got %v, want %v", names, expected)
			}
			set := &AuthorizedCapabilitySet{
				byCapability: map[string]AuthorizedCapability{
					authorizedCapabilityKey(primary.GetCapabilityId(), primary.GetVersion()): {Manifest: primary},
				},
			}
			for _, name := range expected {
				manifest := capabilityToolManifestSeed(registry.Definitions([]string{name})[0]).manifest
				capability, ok := set.Tool(name)
				if !proto.Equal(primary, manifest) || !ok || !proto.Equal(capability.Manifest, primary) {
					t.Fatalf("%s cannot use its shared original native manifest", name)
				}
			}
			if _, ok := set.Tool("local_shell_exec"); ok {
				t.Fatal("computer binding granted unrelated shell access")
			}
		})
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

func TestBuiltinClipboardBackfillKeepsOriginalManifestAndConfiguredBinding(t *testing.T) {
	for _, tool := range []struct{ name, description string }{
		{"local_clipboard_read", "Read plain text from the Desktop clipboard after user approval."},
		{"local_clipboard_write", "Write plain text into the Desktop clipboard after user approval."},
	} {
		for _, policy := range []string{"enabled", "disabled", "removed"} {
			t.Run(tool.name+"/"+policy, func(t *testing.T) {
				authority := newCapabilityAuthorityTestService(t, "clipboard-upgrade-"+tool.name+"-"+policy)
				if err := authority.db.AutoMigrate(
					&persistence.Skill{}, &persistence.AgentSkillBinding{},
					&persistence.AgentKnowledgeBinding{}, &persistence.ClientCapabilityLease{},
				); err != nil {
					t.Fatal(err)
				}
				registry := NewToolRegistryService(nil, nil)
				current := capabilityToolManifestSeed(registry.Definitions([]string{tool.name})[0]).manifest
				old := proto.Clone(current).(*model.CapabilityManifest)
				old.Version = "1"
				old.DisplayMetadata.Description = tool.description
				if _, err := authority.RegisterManifest(context.Background(), old); err != nil {
					t.Fatal(err)
				}
				var original persistence.CapabilityManifest
				if err := authority.db.First(&original, "capability_id = ? AND version = ?", old.CapabilityId, "1").Error; err != nil {
					t.Fatal(err)
				}
				agent := persistence.Agent{ID: "old-agent", OwnerActorPTID: "ptid:person:old-user",
					Name: "Original", Version: 2, ConfigJSON: `{"tools":["` + tool.name + `"]}`}
				if err := authority.db.Create(&agent).Error; err != nil {
					t.Fatal(err)
				}
				seed := bindingFromManifest("agent_config", agent.ID, agent, old, true)
				if _, err := upsertBackfillBinding(authority.db, seed, authority.now()); err != nil {
					t.Fatal(err)
				}
				var binding persistence.AgentCapabilityBinding
				if err := authority.db.First(&binding, "ptid = ? AND agent_id = ? AND capability_id = ?",
					agent.OwnerActorPTID, agent.ID, old.CapabilityId).Error; err != nil {
					t.Fatal(err)
				}
				if policy == "disabled" {
					// User-managed bindings use an original opaque ID, rather
					// than the legacy config importer's deterministic ID.
					if err := authority.db.Model(&persistence.AgentCapabilityBinding{}).
						Where("binding_id = ?", binding.BindingID).
						Update("binding_id", "original-native-binding").Error; err != nil {
						t.Fatal(err)
					}
					binding.BindingID = "original-native-binding"
				}
				binding.Revision = 9
				binding.AgentVersion = 1
				binding.Enabled = policy == "enabled"
				if policy == "removed" {
					retired := time.Date(2026, time.October, 7, 5, 15, 45, 0, time.UTC)
					binding.TombstonedAt = &retired
				}
				if err := authority.db.Save(&binding).Error; err != nil {
					t.Fatal(err)
				}
				backfill := NewCapabilityBackfillService(authority.db, registry)
				backfill.now = authority.now
				for restart := range 2 {
					if _, err := backfill.Run(context.Background()); err != nil {
						t.Fatalf("startup %d conflicts with original clipboard authority: %v", restart, err)
					}
				}
				var retained persistence.CapabilityManifest
				if err := authority.db.First(&retained, "capability_id = ? AND version = ?", old.CapabilityId, "1").Error; err != nil {
					t.Fatal(err)
				}
				if retained != original {
					t.Fatal("clipboard upgrade rewrote the original immutable manifest")
				}
				var retainedBinding persistence.AgentCapabilityBinding
				if err := authority.db.First(&retainedBinding, "binding_id = ?", binding.BindingID).Error; err != nil {
					t.Fatal(err)
				}
				if retainedBinding.CapabilityVersion != binding.CapabilityVersion ||
					retainedBinding.AgentVersion != binding.AgentVersion ||
					retainedBinding.Revision != binding.Revision ||
					retainedBinding.Enabled != binding.Enabled ||
					retainedBinding.ApprovalPolicy != binding.ApprovalPolicy ||
					!retainedBinding.UpdatedAt.Equal(binding.UpdatedAt) ||
					(retainedBinding.TombstonedAt == nil) != (binding.TombstonedAt == nil) ||
					(binding.TombstonedAt != nil && !retainedBinding.TombstonedAt.Equal(*binding.TombstonedAt)) {
					t.Fatal("clipboard upgrade changed original binding, policy or tombstone")
				}
				var versions []persistence.CapabilityManifest
				if err := authority.db.Where("capability_id = ?", old.CapabilityId).Find(&versions).Error; err != nil {
					t.Fatal(err)
				}
				if len(versions) != 2 || current.Version != "2" {
					t.Fatal("changed clipboard definition did not create a separate version")
				}
				var bindingCount int64
				if err := authority.db.Model(&persistence.AgentCapabilityBinding{}).
					Where("ptid = ? AND agent_id = ? AND capability_id = ?",
						agent.OwnerActorPTID, agent.ID, old.CapabilityId).Count(&bindingCount).Error; err != nil {
					t.Fatal(err)
				}
				if bindingCount != 1 {
					t.Fatal("legacy config created another binding beside the original native policy")
				}
			})
		}
	}
}

func TestBuiltinComputerBackfillUpgradesLegacyLeaseManifest(t *testing.T) {
	for _, name := range []string{"computer_list_windows", "computer_click"} {
		t.Run(name, func(t *testing.T) {
			authority := newCapabilityAuthorityTestService(t, "computer-lease-upgrade-"+name)
			if err := authority.db.AutoMigrate(
				&persistence.Skill{}, &persistence.AgentSkillBinding{},
				&persistence.AgentKnowledgeBinding{}, &persistence.ClientCapabilityLease{},
			); err != nil {
				t.Fatal(err)
			}
			registry := NewToolRegistryService(nil, nil)
			current := capabilityToolManifestSeed(registry.Definitions([]string{name})[0]).manifest
			lease := persistence.ClientCapabilityLease{
				SessionID: "original-computer-session", LeaseID: "original-computer-lease",
				LeasePayload: operationCapabilityLeasePayloadFor(t, current.CapabilityId, "1"),
			}
			if err := authority.db.Create(&lease).Error; err != nil {
				t.Fatal(err)
			}
			backfill := NewCapabilityBackfillService(authority.db, registry)
			backfill.now = authority.now
			seeds, rejections, err := backfill.scanClientCapabilities(context.Background(), nil, nil)
			if err != nil || len(rejections) != 0 || len(seeds) != 1 {
				t.Fatalf("cannot reproduce original generic lease manifest: %v, %v, %v", seeds, rejections, err)
			}
			if _, err := authority.RegisterManifest(context.Background(), seeds[0].manifest); err != nil {
				t.Fatal(err)
			}
			var original persistence.CapabilityManifest
			if err := authority.db.First(&original, "capability_id = ? AND version = ?",
				current.CapabilityId, "1").Error; err != nil {
				t.Fatal(err)
			}
			binding := persistence.AgentCapabilityBinding{
				BindingID: "original-computer-binding", Ptid: "ptid:person:old-user", AgentID: "old-agent",
				CapabilityID: current.CapabilityId, CapabilityVersion: "1",
				Enabled: true, AgentVersion: 1, Revision: 9,
				ApprovalPolicy: int32(model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL),
			}
			if err := authority.db.Create(&binding).Error; err != nil {
				t.Fatal(err)
			}
			var originalBinding persistence.AgentCapabilityBinding
			if err := authority.db.First(&originalBinding, "binding_id = ?", binding.BindingID).Error; err != nil {
				t.Fatal(err)
			}
			for restart := range 2 {
				if _, err := backfill.Run(context.Background()); err != nil {
					t.Fatalf("startup %d conflicts with original computer lease manifest: %v", restart, err)
				}
			}
			var retained persistence.CapabilityManifest
			if err := authority.db.First(&retained, "capability_id = ? AND version = ?",
				current.CapabilityId, "1").Error; err != nil {
				t.Fatal(err)
			}
			if retained != original {
				t.Fatal("computer upgrade rewrote the immutable original manifest")
			}
			var retainedBinding persistence.AgentCapabilityBinding
			if err := authority.db.First(&retainedBinding, "binding_id = ?", binding.BindingID).Error; err != nil {
				t.Fatal(err)
			}
			if retainedBinding != originalBinding {
				t.Fatal("computer upgrade changed original permission or binding version")
			}
			var versions []persistence.CapabilityManifest
			if err := authority.db.Where("capability_id = ?", current.CapabilityId).Find(&versions).Error; err != nil {
				t.Fatal(err)
			}
			if len(versions) != 2 {
				t.Fatalf("computer upgrade retained %d versions, want original and current", len(versions))
			}
		})
	}
}
