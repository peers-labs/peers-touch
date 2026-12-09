package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
	"gorm.io/gorm"
)

func capabilityToolFixture(t *testing.T) (*CapabilityAuthorityService, *ToolRegistryService) {
	t.Helper()
	authority := newCapabilityAuthorityTestService(t, t.Name())
	if err := authority.db.AutoMigrate(&persistence.ToolCall{}); err != nil {
		t.Fatal(err)
	}
	seedCapabilityAuthorityAgent(t, authority.db, "agent-1", "ptid:person:owner", 4)
	if _, err := authority.RegisterManifest(context.Background(), capabilityAuthorityTestManifest()); err != nil {
		t.Fatal(err)
	}
	registry := NewToolRegistryService(nil, nil)
	registry.RegisterCapabilityManagementTools(authority)
	return authority, registry
}

func approvedCapabilityTool(t *testing.T, db *gorm.DB, name, key, raw string) *domain.ToolCallMeta {
	t.Helper()
	meta := &domain.ToolCallMeta{ActorID: "ptid:person:owner", AgentID: "agent-1",
		ConversationID: "management-topic", TurnID: "management-turn", ToolCallID: key}
	deadline := time.Now().Add(time.Minute)
	call := &persistence.ToolCall{ID: "call-" + key, ActorID: meta.ActorID, ToolCallID: key,
		ConversationID: meta.ConversationID, TurnID: meta.TurnID, ToolName: name,
		Approved: true, ApprovalPolicy: "manual", ExecutionOwner: persistence.ToolOwnerStation,
		Status: persistence.ToolCallStatusPrepared, BoundedArguments: []byte(raw),
		ResourceRefs: []byte("[]"), ExecutionDeadline: &deadline}
	if err := db.Create(call).Error; err != nil {
		t.Fatal(err)
	}
	return meta
}

func capabilityBindArgs(agent, capability, version, binding string, agentVersion, revision uint64, enabled bool) string {
	return fmt.Sprintf(`{"agent_id":%q,"capability_id":%q,"capability_version":%q,"binding_id":%q,`+
		`"expected_agent_version":%d,"expected_binding_revision":%d,"enabled":%t,`+
		`"approval_policy":"CAPABILITY_APPROVAL_POLICY_MANUAL"}`,
		agent, capability, version, binding, agentVersion, revision, enabled)
}

func capabilityToolBinding(t *testing.T, registry *ToolRegistryService, meta *domain.ToolCallMeta, raw string) *model.AgentCapabilityBinding {
	t.Helper()
	result := registry.Dispatch(context.Background(), meta, "capability_bind", raw)
	if result.IsError {
		t.Fatal(result.Content)
	}
	response := &model.UpsertAgentCapabilityBindingResponse{}
	if err := protojson.Unmarshal([]byte(result.Content), response); err != nil {
		t.Fatal(err)
	}
	if response.Binding == nil {
		t.Fatal("missing original binding receipt")
	}
	return response.Binding
}

func TestCapabilityManagementToolRequiresCurrentExactPreparedApproval(t *testing.T) {
	for _, denial := range []string{"missing", "actor", "topic", "turn", "arguments", "expired", "unapproved", "policy", "status", "owner"} {
		t.Run(denial, func(t *testing.T) {
			authority, registry := capabilityToolFixture(t)
			manifest := capabilityAuthorityTestManifest()
			raw := capabilityBindArgs("agent-1", manifest.CapabilityId, manifest.Version, "", 4, 0, true)
			meta := approvedCapabilityTool(t, authority.db, "capability_bind", "exact", raw)
			updates := map[string]interface{}{}
			switch denial {
			case "missing":
				authority.db.Delete(&persistence.ToolCall{}, "tool_call_id = ?", meta.ToolCallID)
			case "actor":
				meta.ActorID = "ptid:person:other"
			case "topic":
				meta.ConversationID = "other-topic"
			case "turn":
				meta.TurnID = "other-turn"
			case "arguments":
				raw = capabilityBindArgs("agent-1", manifest.CapabilityId, manifest.Version, "", 4, 0, false)
			case "expired":
				updates["execution_deadline"] = time.Now().Add(-time.Second)
			case "unapproved":
				updates["approved"] = false
			case "policy":
				updates["approval_policy"] = "auto"
			case "status":
				updates["status"] = persistence.ToolCallStatusSucceeded
			case "owner":
				updates["execution_owner"] = persistence.ToolOwnerClientCapability
			}
			if len(updates) > 0 {
				if err := authority.db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", meta.ToolCallID).Updates(updates).Error; err != nil {
					t.Fatal(err)
				}
			}
			if result := registry.Dispatch(context.Background(), meta, "capability_bind", raw); !result.IsError {
				t.Fatal("inexact approval committed a binding")
			}
			var count int64
			authority.db.Model(&persistence.AgentCapabilityBinding{}).Count(&count)
			if count != 0 {
				t.Fatal("refused ToolCall changed original binding owner")
			}
		})
	}
}

func TestCapabilityManagementToolUsesOriginalReceiptCASAndReadback(t *testing.T) {
	authority, registry := capabilityToolFixture(t)
	manifest := capabilityAuthorityTestManifest()
	raw := capabilityBindArgs("agent-1", manifest.CapabilityId, manifest.Version, "", 4, 0, true)
	meta := approvedCapabilityTool(t, authority.db, "capability_bind", "create", raw)
	created := capabilityToolBinding(t, registry, meta, raw)
	replayed := capabilityToolBinding(t, registry, meta, raw)
	if created.BindingId != replayed.BindingId || created.Revision != 1 || created.Ptid != meta.ActorID {
		t.Fatal("replay did not retain the original actor-scoped binding")
	}
	disabledRaw := capabilityBindArgs("agent-1", manifest.CapabilityId, manifest.Version, created.BindingId, 4, 1, false)
	disable := approvedCapabilityTool(t, authority.db, "capability_bind", "disable", disabledRaw)
	disabled := capabilityToolBinding(t, registry, disable, disabledRaw)
	if disabled.BindingId != created.BindingId || disabled.Revision != 2 || disabled.Enabled {
		t.Fatal("disable did not use the original binding revision")
	}
	original := capabilityToolBinding(t, registry, meta, raw)
	if original.Revision != 1 || !original.Enabled {
		t.Fatal("create receipt changed after later mutation")
	}
	stale := approvedCapabilityTool(t, authority.db, "capability_bind", "stale", disabledRaw)
	if result := registry.Dispatch(context.Background(), stale, "capability_bind", disabledRaw); !result.IsError {
		t.Fatal("stale binding revision overwrote current state")
	}
	staleAgentRaw := capabilityBindArgs("agent-1", manifest.CapabilityId, manifest.Version, created.BindingId, 3, 2, true)
	staleAgent := approvedCapabilityTool(t, authority.db, "capability_bind", "stale-agent", staleAgentRaw)
	if result := registry.Dispatch(context.Background(), staleAgent, "capability_bind", staleAgentRaw); !result.IsError {
		t.Fatal("stale Agent version overwrote current binding")
	}
	list := registry.Dispatch(context.Background(), meta, "capability_bindings", `{"agent_id":"agent-1"}`)
	response := &model.ListAgentCapabilityBindingsResponse{}
	if list.IsError || protojson.Unmarshal([]byte(list.Content), response) != nil || len(response.Bindings) != 1 ||
		response.Bindings[0].BindingId != created.BindingId || response.Bindings[0].Revision != 2 {
		t.Fatalf("original owner readback failed: %+v", list)
	}
	deleteRaw := fmt.Sprintf(`{"binding_id":%q,"expected_binding_revision":2,"reason":"remove binding only"}`, created.BindingId)
	remove := approvedCapabilityTool(t, authority.db, "capability_unbind", "remove", deleteRaw)
	result := registry.Dispatch(context.Background(), remove, "capability_unbind", deleteRaw)
	deleted := &model.DeleteAgentCapabilityBindingResponse{}
	if result.IsError || protojson.Unmarshal([]byte(result.Content), deleted) != nil ||
		deleted.GetBinding().GetTombstonedAt() == nil || deleted.GetBinding().GetRevision() != 3 {
		t.Fatalf("original deletion receipt failed: %+v", result)
	}
	replay := registry.Dispatch(context.Background(), remove, "capability_unbind", deleteRaw)
	if replay.IsError || result.Content != replay.Content {
		t.Fatal("tombstoned binding lost its immutable receipt")
	}
	authority.db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", remove.ToolCallID).Update("approved", false)
	if revoked := registry.Dispatch(context.Background(), remove, "capability_unbind", deleteRaw); !revoked.IsError {
		t.Fatal("revoked approval fell through to receipt recovery")
	}
	list = registry.Dispatch(context.Background(), meta, "capability_bindings", `{"agent_id":"agent-1"}`)
	response.Reset()
	if list.IsError || protojson.Unmarshal([]byte(list.Content), response) != nil || len(response.Bindings) != 0 {
		t.Fatal("removed binding remains in current owner readback")
	}
}

func TestCapabilityManagementToolReceiptFailureRollsBackMutation(t *testing.T) {
	authority, registry := capabilityToolFixture(t)
	manifest := capabilityAuthorityTestManifest()
	raw := capabilityBindArgs("agent-1", manifest.CapabilityId, manifest.Version, "", 4, 0, true)
	meta := approvedCapabilityTool(t, authority.db, "capability_bind", "rollback", raw)
	const callback = "reject_binding_receipt"
	if err := authority.db.Callback().Create().Before("gorm:create").Register(callback, func(tx *gorm.DB) {
		if tx.Statement.Table == (&persistence.CapabilityBindingCommand{}).TableName() {
			tx.AddError(errors.New("receipt unavailable"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	defer authority.db.Callback().Create().Remove(callback)
	if result := registry.Dispatch(context.Background(), meta, "capability_bind", raw); !result.IsError {
		t.Fatal("receipt failure was hidden")
	}
	var count int64
	authority.db.Model(&persistence.AgentCapabilityBinding{}).Count(&count)
	if count != 0 {
		t.Fatal("unreceipted binding escaped transaction")
	}
}

func TestCapabilityManagementInventoryIsOriginalActorScopedAndSchemaTyped(t *testing.T) {
	authority, registry := capabilityToolFixture(t)
	foreign := capabilityAuthorityTestManifest()
	foreign.CapabilityId, foreign.OwnerPtid = "private-other", "ptid:person:other"
	if _, err := authority.RegisterManifest(context.Background(), foreign); err != nil {
		t.Fatal(err)
	}
	meta := &domain.ToolCallMeta{ActorID: "ptid:person:owner", ToolCallID: "read"}
	result := registry.Dispatch(context.Background(), meta, "capability_inventory", `{}`)
	response := &model.ListCapabilityManifestsResponse{}
	if result.IsError || protojson.Unmarshal([]byte(result.Content), response) != nil ||
		len(response.Manifests) != 1 || response.Manifests[0].CapabilityId == foreign.CapabilityId {
		t.Fatalf("foreign inventory disclosed: %+v", result)
	}
	if result := registry.Dispatch(context.Background(), meta, "capability_bindings", `{"agent_id":"unowned"}`); !result.IsError {
		t.Fatal("unowned Agent bindings disclosed")
	}
	if result := NewToolRegistryService(nil, nil).Dispatch(context.Background(), meta, "capability_inventory", `{}`); !result.IsError {
		t.Fatal("missing original authority fabricated availability")
	}
	var schema struct {
		Properties struct {
			SourceKinds struct {
				Items struct {
					Enum []string `json:"enum"`
				} `json:"items"`
			} `json:"source_kinds"`
		} `json:"properties"`
	}
	if err := json.Unmarshal(builtinSchema("capability_inventory"), &schema); err != nil {
		t.Fatal(err)
	}
	for _, name := range schema.Properties.SourceKinds.Items.Enum {
		if _, ok := model.CapabilitySourceKind_value[name]; !ok {
			t.Fatalf("schema invented source kind %q", name)
		}
		raw := fmt.Sprintf(`{"source_kinds":[%q]}`, name)
		if result := registry.Dispatch(context.Background(), meta, "capability_inventory", raw); result.IsError {
			t.Fatalf("authored source filter cannot reach owner: %s", result.Content)
		}
	}
}

func TestCapabilityManagementToolPersonalSkillUpgradeRetainsOldTurnPin(t *testing.T) {
	db, skills, authority := newSkillCapabilityTestServices(t)
	if err := db.AutoMigrate(&persistence.ToolCall{}); err != nil {
		t.Fatal(err)
	}
	seedCapabilityAuthorityAgent(t, db, "agent-1", "ptid:person:owner", 4)
	ctx, source, err := skills.ResolveSkillLibrary(context.Background(), "ptid:person:owner", "",
		model.SkillLibraryScope_SKILL_LIBRARY_SCOPE_PERSONAL)
	if err != nil {
		t.Fatal(err)
	}
	v1, _, err := skills.CreateSkill(ctx, source, "Managed Personal", "Original library", "RULE-V1", domain.TrustLevelCommunity)
	if err != nil {
		t.Fatal(err)
	}
	registry := NewToolRegistryService(nil, skills)
	registry.RegisterCapabilityManagementTools(authority)
	raw := capabilityBindArgs("agent-1", "skill:"+v1.SkillID, "1", "", 4, 0, true)
	meta := approvedCapabilityTool(t, db, "capability_bind", "bind-skill", raw)
	binding := capabilityToolBinding(t, registry, meta, raw)
	v2Body := "RULE-V2"
	if _, _, err := skills.UpdateSkill(ctx, source, v1.SkillID, nil, nil, &v2Body); err != nil {
		t.Fatal(err)
	}
	oldTurn := &domain.ToolCallMeta{ActorID: meta.ActorID, AgentID: "agent-1",
		AuthorizedSkills: map[string]domain.AuthorizedSkillRef{"Managed Personal": {SkillID: v1.SkillID, Version: 1}}}
	pinned := registry.Dispatch(ctx, oldTurn, "skill_view", `{"name":"Managed Personal"}`)
	if pinned.IsError || !strings.Contains(pinned.Content, "RULE-V1") || strings.Contains(pinned.Content, "RULE-V2") {
		t.Fatal("library publication replaced an old Turn pin")
	}
	upgradeRaw := capabilityBindArgs("agent-1", "skill:"+v1.SkillID, "2", binding.BindingId, 4, 1, true)
	upgrade := approvedCapabilityTool(t, db, "capability_bind", "upgrade-skill", upgradeRaw)
	upgraded := capabilityToolBinding(t, registry, upgrade, upgradeRaw)
	if upgraded.BindingId != binding.BindingId || upgraded.CapabilityVersion != "2" || upgraded.Revision != 2 {
		t.Fatal("explicit upgrade did not retain original binding identity")
	}
	pinned = registry.Dispatch(ctx, oldTurn, "skill_view", `{"name":"Managed Personal"}`)
	if pinned.IsError || !strings.Contains(pinned.Content, "RULE-V1") {
		t.Fatal("binding upgrade replaced an already-pinned body")
	}
	deleteRaw := fmt.Sprintf(`{"binding_id":%q,"expected_binding_revision":2}`, binding.BindingId)
	remove := approvedCapabilityTool(t, db, "capability_unbind", "unbind-skill", deleteRaw)
	if result := registry.Dispatch(ctx, remove, "capability_unbind", deleteRaw); result.IsError {
		t.Fatal(result.Content)
	}
	if _, err := skills.GetSkillByID(ctx, source, v1.SkillID); err != nil {
		t.Fatalf("unbinding deleted personal source: %v", err)
	}
	if err := skills.DeleteSkillByID(ctx, source, v1.SkillID); err != nil {
		t.Fatal(err)
	}
	pinned = registry.Dispatch(ctx, oldTurn, "skill_view", `{"name":"Managed Personal"}`)
	if !pinned.IsError {
		t.Fatal("source deletion retained old pinned execution authority")
	}
}
