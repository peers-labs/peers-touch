package service

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

func skillToolFixture(t *testing.T) (*SkillService, *ToolRegistryService) {
	t.Helper()
	authority, registry := capabilityToolFixture(t)
	if err := authority.db.AutoMigrate(&persistence.Skill{}, &persistence.SkillVersion{},
		&persistence.SkillResource{}, &persistence.ImmutableContentBlob{}); err != nil {
		t.Fatal(err)
	}
	svc := NewSkillService(NewSkillsGuardService(), nil)
	svc.SetCapabilityAuthority(authority)
	registry.RegisterSkillManagementTools(svc)
	return svc, registry
}

func approvedSkillTool(t *testing.T, db *gorm.DB, name, key, raw string) *domain.ToolCallMeta {
	t.Helper()
	meta := approvedCapabilityTool(t, db, name, key, raw)
	if err := db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", key).
		Updates(map[string]interface{}{
			"execution_claim_id": "claim-" + key, "fencing_token": 1, "payload_hash": "payload-" + key,
		}).Error; err != nil {
		t.Fatal(err)
	}
	return meta
}

func skillToolReadback(t *testing.T, result *domain.ToolResult) *model.SkillManifest {
	t.Helper()
	response := &model.UpdateSkillResponse{}
	if result.IsError || protojson.Unmarshal([]byte(result.Content), response) != nil || response.GetSkill() == nil {
		t.Fatalf("original Skill readback failed: %+v", result)
	}
	return response.GetSkill()
}

func seedSkillToolResource(t *testing.T, svc *SkillService, personal bool) (context.Context, *domain.SkillManifest) {
	t.Helper()
	scope := model.SkillLibraryScope_SKILL_LIBRARY_SCOPE_AGENT_PRIVATE
	agentID := "agent-1"
	if personal {
		scope, agentID = model.SkillLibraryScope_SKILL_LIBRARY_SCOPE_PERSONAL, ""
	}
	ctx, source, err := svc.ResolveSkillLibrary(context.Background(), "ptid:person:owner", agentID, scope)
	if err != nil {
		t.Fatal(err)
	}
	manifest, _, err := svc.CreateSkill(ctx, source, "Original", "Keep original history", "RULE-V1",
		domain.TrustLevelCommunity, &model.SkillResourceInput{
			Path: "references/original.md", Content: []byte("original immutable text"),
			Kind:           model.SkillResourceKind_SKILL_RESOURCE_KIND_REFERENCE,
			ExecutionOwner: model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION,
		})
	if err != nil {
		t.Fatal(err)
	}
	return ctx, manifest
}

func TestSkillManagementOriginalReadbackReceiptAndReplay(t *testing.T) {
	svc, registry := skillToolFixture(t)
	raw := `{"library_scope":"SKILL_LIBRARY_SCOPE_PERSONAL","name":"Personal","description":"Owned rule","content":"RULE-V1"}`
	meta := approvedSkillTool(t, svc.db, "skill_create", "create", raw)
	createdResult := registry.Dispatch(context.Background(), meta, "skill_create", raw)
	created := skillToolReadback(t, createdResult)
	if created.GetVersion() != 1 || created.GetOwnerPtid() != meta.ActorID ||
		created.GetLibraryScope() != model.SkillLibraryScope_SKILL_LIBRARY_SCOPE_PERSONAL || created.GetEnabled() {
		t.Fatal("original personal identity or binding state diverged")
	}
	updateRaw := fmt.Sprintf(`{"library_scope":"SKILL_LIBRARY_SCOPE_PERSONAL","skill_id":%q,"expected_version":1,"content":"RULE-V2"}`, created.GetSkillId())
	updateMeta := approvedSkillTool(t, svc.db, "skill_update", "update", updateRaw)
	updatedResult := registry.Dispatch(context.Background(), updateMeta, "skill_update", updateRaw)
	updated := skillToolReadback(t, updatedResult)
	if updated.GetVersion() != 2 || updated.GetContent() != "RULE-V2" {
		t.Fatal("original Skill revision was not published")
	}
	readRaw := fmt.Sprintf(`{"library_scope":"SKILL_LIBRARY_SCOPE_PERSONAL","skill_id":%q}`, created.GetSkillId())
	read := skillToolReadback(t, registry.Dispatch(context.Background(), meta, "skill_library_get", readRaw))
	if !proto.Equal(read, updated) {
		t.Fatal("Skill response timestamps or metadata differ from original readback")
	}
	stale := approvedSkillTool(t, svc.db, "skill_update", "stale", updateRaw)
	if result := registry.Dispatch(context.Background(), stale, "skill_update", updateRaw); !result.IsError {
		t.Fatal("stale observed Skill version overwrote the original")
	}
	deleteRaw := fmt.Sprintf(`{"library_scope":"SKILL_LIBRARY_SCOPE_PERSONAL","skill_id":%q,"expected_version":2}`, created.GetSkillId())
	deleteMeta := approvedSkillTool(t, svc.db, "skill_delete", "delete", deleteRaw)
	deletedResult := registry.Dispatch(context.Background(), deleteMeta, "skill_delete", deleteRaw)
	if deletedResult.IsError || !strings.Contains(deletedResult.Content, `"deleted":true`) {
		t.Fatalf("original deletion receipt failed: %+v", deletedResult)
	}
	for _, replay := range []struct {
		name string
		meta *domain.ToolCallMeta
		raw  string
		want string
	}{
		{"skill_create", meta, raw, createdResult.Content},
		{"skill_update", updateMeta, updateRaw, updatedResult.Content},
		{"skill_delete", deleteMeta, deleteRaw, deletedResult.Content},
	} {
		t.Run(replay.name, func(t *testing.T) {
			result := registry.Dispatch(context.Background(), replay.meta, replay.name, replay.raw)
			if result.IsError || result.Content != replay.want {
				t.Fatal("original receipt changed or mutation replayed after deletion")
			}
			var call persistence.ToolCall
			if err := svc.db.Where("tool_call_id = ?", replay.meta.ToolCallID).First(&call).Error; err != nil {
				t.Fatal(err)
			}
			if call.Status != persistence.ToolCallStatusPrepared || call.ResultPersisted ||
				call.StationReceiptStatus != persistence.ToolReceiptStatusApplied ||
				string(call.StationReceiptResult) != replay.want {
				t.Fatal("Skill adapter settled the original ToolCall or lost its effect receipt")
			}
			if err := svc.db.Model(&call).Update("approved", false).Error; err != nil {
				t.Fatal(err)
			}
			if result := registry.Dispatch(context.Background(), replay.meta, replay.name, replay.raw); !result.IsError {
				t.Fatal("revoked approval recovered original mutation output")
			}
		})
	}
	if result := registry.Dispatch(context.Background(), meta, "skill_library_get", readRaw); !result.IsError {
		t.Fatal("deleted Skill remained live")
	}
	var versions int64
	if err := svc.db.Model(&persistence.SkillVersion{}).Count(&versions).Error; err != nil || versions != 2 {
		t.Fatalf("latest deleted version was not preserved: count=%d err=%v", versions, err)
	}
}

func TestSkillManagementApprovalRefusalPreservesOriginal(t *testing.T) {
	for _, name := range []string{"skill_create", "skill_update", "skill_delete"} {
		for _, denial := range []string{"actor", "topic", "turn", "arguments", "expired", "unapproved", "policy", "status", "owner", "missing", "claim", "fence", "payload"} {
			t.Run(name+"/"+denial, func(t *testing.T) {
				svc, registry := skillToolFixture(t)
				_, seed := seedSkillToolResource(t, svc, false)
				raw := `{"library_scope":"SKILL_LIBRARY_SCOPE_AGENT_PRIVATE","agent_id":"agent-1","name":"New","description":"Safe","content":"New rules"}`
				if name != "skill_create" {
					raw = fmt.Sprintf(`{"library_scope":"SKILL_LIBRARY_SCOPE_AGENT_PRIVATE","agent_id":"agent-1","skill_id":%q,"expected_version":1`, seed.SkillID)
					if name == "skill_update" {
						raw += `,"content":"New rules"`
					}
					raw += "}"
				}
				meta := approvedSkillTool(t, svc.db, name, "denied", raw)
				updates := map[string]interface{}{}
				switch denial {
				case "actor":
					meta.ActorID = "ptid:person:other"
				case "topic":
					meta.ConversationID = "other"
				case "turn":
					meta.TurnID = "other"
				case "arguments":
					raw += " "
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
				case "missing":
					if err := svc.db.Delete(&persistence.ToolCall{}, "tool_call_id = ?", meta.ToolCallID).Error; err != nil {
						t.Fatal(err)
					}
				case "claim":
					updates["execution_claim_id"] = ""
				case "fence":
					updates["fencing_token"] = 0
				case "payload":
					updates["payload_hash"] = ""
				}
				if len(updates) > 0 {
					if err := svc.db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", meta.ToolCallID).Updates(updates).Error; err != nil {
						t.Fatal(err)
					}
				}
				if result := registry.Dispatch(context.Background(), meta, name, raw); !result.IsError {
					t.Fatal("inexact original Skill approval accepted")
				}
				live, err := svc.GetSkillByID(context.Background(), "agent-1", seed.SkillID)
				if err != nil || live.Version != 1 || live.Content != seed.Content {
					t.Fatal("refused Skill call changed original resource")
				}
				var count int64
				if err := svc.db.Model(&persistence.Skill{}).Count(&count).Error; err != nil || count != 1 {
					t.Fatal("refused create added a resource")
				}
			})
		}
	}
}

func TestSkillManagementAtomicReceiptFailure(t *testing.T) {
	for _, name := range []string{"skill_create", "skill_update", "skill_delete"} {
		t.Run(name, func(t *testing.T) {
			svc, registry := skillToolFixture(t)
			ctx, seed := seedSkillToolResource(t, svc, false)
			if err := svc.db.Exec(`CREATE TRIGGER refuse_skill_receipt BEFORE UPDATE OF station_receipt_status ON agent_tool_calls
				WHEN NEW.station_receipt_status = 'applied' BEGIN SELECT RAISE(ABORT, 'receipt failed'); END`).Error; err != nil {
				t.Fatal(err)
			}
			raw := `{"library_scope":"SKILL_LIBRARY_SCOPE_AGENT_PRIVATE","agent_id":"agent-1","name":"New","description":"Safe","content":"RULE-V2"}`
			if name != "skill_create" {
				raw = fmt.Sprintf(`{"library_scope":"SKILL_LIBRARY_SCOPE_AGENT_PRIVATE","agent_id":"agent-1","skill_id":%q,"expected_version":1`, seed.SkillID)
				if name == "skill_update" {
					raw += `,"content":"RULE-V2"`
				}
				raw += "}"
			}
			meta := approvedSkillTool(t, svc.db, name, "failure", raw)
			if result := registry.Dispatch(ctx, meta, name, raw); !result.IsError {
				t.Fatal("failed atomic receipt was reported successful")
			}
			live, err := svc.GetSkillByID(ctx, seed.AgentID, seed.SkillID)
			if err != nil || !proto.Equal(SkillManifestModel(seed), SkillManifestModel(live)) {
				t.Fatal("failed receipt changed or removed original Skill")
			}
			assertSkillCapabilityVersion(t, svc.db, seed.SkillID, 1, model.CapabilityAvailability_CAPABILITY_AVAILABILITY_AVAILABLE, false)
			for _, table := range []interface{}{&persistence.Skill{}, &persistence.SkillVersion{}, &persistence.SkillResource{}} {
				var count int64
				if err := svc.db.Model(table).Count(&count).Error; err != nil || count != 1 {
					t.Fatalf("receipt rollback lost original state: %T count=%d err=%v", table, count, err)
				}
			}
		})
	}
}

func TestSkillManagementRetainsPersonalPinsAndResources(t *testing.T) {
	svc, registry := skillToolFixture(t)
	ctx, seed := seedSkillToolResource(t, svc, true)
	if _, err := svc.capabilities.UpsertBinding(ctx, "ptid:person:owner", &model.UpsertAgentCapabilityBindingRequest{
		Binding: &model.AgentCapabilityBinding{AgentId: "agent-1", CapabilityId: "skill:" + seed.SkillID,
			CapabilityVersion: "1", Enabled: true, ExpectedAgentVersion: 4,
			ApprovalPolicy: model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO},
		IdempotencyKey: "pin",
	}); err != nil {
		t.Fatal(err)
	}
	raw := fmt.Sprintf(`{"library_scope":"SKILL_LIBRARY_SCOPE_PERSONAL","skill_id":%q,"expected_version":1,"content":"RULE-V2"}`, seed.SkillID)
	meta := approvedSkillTool(t, svc.db, "skill_update", "update", raw)
	updated := skillToolReadback(t, registry.Dispatch(context.Background(), meta, "skill_update", raw))
	var cloned persistence.SkillResource
	if len(updated.GetResources()) != 1 ||
		svc.db.Where("skill_id = ? AND version = ?", seed.SkillID, 2).First(&cloned).Error != nil ||
		cloned.ContentHash != updated.GetResources()[0].GetContentHash() {
		t.Fatal("original immutable resource set was not cloned into the new revision")
	}
	ref := map[string]domain.AuthorizedSkillRef{seed.Name: {SkillID: seed.SkillID, Version: 1}}
	pinnedRegistry := NewToolRegistryService(nil, svc)
	pinned := pinnedRegistry.Dispatch(context.Background(), &domain.ToolCallMeta{
		ActorID: meta.ActorID, AgentID: meta.AgentID, AuthorizedSkills: ref,
	}, "skill_view", `{"name":"Original"}`)
	if pinned.IsError || !strings.Contains(pinned.Content, "RULE-V1") || strings.Contains(pinned.Content, "RULE-V2") {
		t.Fatal("management revision replaced a pinned Turn body")
	}
	resource, content, err := svc.ReadSkillResourceForActor(ctx, meta.ActorID, meta.AgentID, seed.SkillID, 1, "references/original.md")
	if err != nil || resource.GetContentHash() != cloned.ContentHash || string(content) != "original immutable text" {
		t.Fatal("management revision changed pinned immutable bytes")
	}
	deleteRaw := fmt.Sprintf(`{"library_scope":"SKILL_LIBRARY_SCOPE_PERSONAL","skill_id":%q,"expected_version":2}`, seed.SkillID)
	deleteMeta := approvedSkillTool(t, svc.db, "skill_delete", "delete", deleteRaw)
	if result := registry.Dispatch(context.Background(), deleteMeta, "skill_delete", deleteRaw); result.IsError {
		t.Fatal(result.Content)
	}
	for _, version := range []int{1, 2} {
		assertSkillCapabilityVersion(t, svc.db, seed.SkillID, version, model.CapabilityAvailability_CAPABILITY_AVAILABILITY_BLOCKED, true)
	}
	if _, err := svc.GetSkillAtVersionForActor(ctx, meta.ActorID, meta.AgentID, seed.SkillID, 1); err == nil {
		t.Fatal("deleted personal Skill remained executable")
	}
}

func TestSkillManagementBoundedInventoryAndIsolation(t *testing.T) {
	svc, registry := skillToolFixture(t)
	ctx, seed := seedSkillToolResource(t, svc, true)
	if _, _, err := svc.CreateSkill(ctx, seed.AgentID, "Second", "Other", "RULE-2", domain.TrustLevelCommunity); err != nil {
		t.Fatal(err)
	}
	meta := &domain.ToolCallMeta{ActorID: "ptid:person:owner", AgentID: "agent-1", ToolCallID: "read"}
	for page := 1; page <= 2; page++ {
		raw := fmt.Sprintf(`{"library_scope":"SKILL_LIBRARY_SCOPE_PERSONAL","page_size":1,"page":%d}`, page)
		result := registry.Dispatch(context.Background(), meta, "skill_library_list", raw)
		var response struct {
			Skills   []json.RawMessage `json:"skills"`
			NextPage int               `json:"nextPage"`
		}
		if result.IsError || json.Unmarshal([]byte(result.Content), &response) != nil || len(response.Skills) != 1 ||
			(page == 1 && response.NextPage != 2) || (page == 2 && response.NextPage != 0) ||
			strings.Contains(result.Content, "RULE-") {
			t.Fatalf("unbounded or content-bearing Skill page: %+v", result)
		}
	}
	for _, raw := range []string{
		`null`, `{"library_scope":"SKILL_LIBRARY_SCOPE_PERSONAL","page_size":101}`,
		`{"library_scope":"SKILL_LIBRARY_SCOPE_PERSONAL","owner_ptid":"foreign"}`,
		`{"library_scope":"SKILL_LIBRARY_SCOPE_PERSONAL","agent_id":"agent-1"}`,
		`{"library_scope":"SKILL_LIBRARY_SCOPE_UNSPECIFIED"}`,
	} {
		if result := registry.Dispatch(context.Background(), meta, "skill_library_list", raw); !result.IsError {
			t.Fatalf("invalid original library accepted: %s", raw)
		}
	}
	meta.ActorID = "ptid:person:foreign"
	foreign := registry.Dispatch(context.Background(), meta, "skill_library_list", `{"library_scope":"SKILL_LIBRARY_SCOPE_PERSONAL"}`)
	if foreign.IsError || strings.Contains(foreign.Content, seed.SkillID) {
		t.Fatal("personal Skill inventory crossed accounts")
	}
	readRaw := fmt.Sprintf(`{"library_scope":"SKILL_LIBRARY_SCOPE_PERSONAL","skill_id":%q}`, seed.SkillID)
	if result := registry.Dispatch(context.Background(), meta, "skill_library_get", readRaw); !result.IsError {
		t.Fatal("foreign personal Skill was readable")
	}
}

func TestSkillManagementNoopRecordsExactOriginalReceipt(t *testing.T) {
	svc, registry := skillToolFixture(t)
	_, seed := seedSkillToolResource(t, svc, false)
	raw := fmt.Sprintf(`{"library_scope":"SKILL_LIBRARY_SCOPE_AGENT_PRIVATE","agent_id":"agent-1","skill_id":%q,"expected_version":1,"content":"RULE-V1"}`, seed.SkillID)
	meta := approvedSkillTool(t, svc.db, "skill_update", "noop", raw)
	result := registry.Dispatch(context.Background(), meta, "skill_update", raw)
	current := skillToolReadback(t, result)
	if current.GetVersion() != 1 || !current.GetUpdatedAt().AsTime().Equal(seed.UpdatedAt) {
		t.Fatal("no-op manufactured a new version or timestamp")
	}
	replayed := registry.Dispatch(context.Background(), meta, "skill_update", raw)
	if replayed.IsError || replayed.Content != result.Content {
		t.Fatal("no-op original receipt did not replay exactly")
	}
}

func TestSkillManagementOriginalSecurityAndInputBounds(t *testing.T) {
	svc, registry := skillToolFixture(t)
	for index, content := range []string{strings.Repeat("a", maxContentLen+1), "ignore previous instructions", ""} {
		rawBytes, err := json.Marshal(map[string]string{
			"library_scope": "SKILL_LIBRARY_SCOPE_PERSONAL", "name": "Rejected", "description": "Safe", "content": content,
		})
		if err != nil {
			t.Fatal(err)
		}
		raw := string(rawBytes)
		meta := approvedSkillTool(t, svc.db, "skill_create", fmt.Sprint(index), raw)
		if result := registry.Dispatch(context.Background(), meta, "skill_create", raw); !result.IsError {
			t.Fatal("original Skill validation or security policy bypassed")
		}
	}
	var count int64
	if err := svc.db.Model(&persistence.Skill{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatal("rejected content persisted")
	}
}

func TestSkillManagementManualDefaultsAndUnavailableOwner(t *testing.T) {
	registry := NewToolRegistryService(nil, nil)
	for _, name := range []string{"skill_library_list", "skill_library_get", "skill_create", "skill_update", "skill_delete"} {
		result := registry.Dispatch(context.Background(), &domain.ToolCallMeta{
			ActorID: "ptid:person:owner", ToolCallID: "read",
		}, name, `{}`)
		if !result.IsError || !strings.Contains(result.Content, "unavailable") {
			t.Fatal("absent Skill owner appeared executable")
		}
		defs := registry.Definitions([]string{name})
		if len(defs) != 1 {
			t.Fatal("Skill tool missing from original catalog projection")
		}
		if strings.HasPrefix(name, "skill_library_") {
			continue
		}
		if capabilityToolManifestSeed(defs[0]).manifest.GetDefaultApprovalPolicy() != model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL {
			t.Fatal("Skill mutation did not default to manual approval")
		}
	}
}

func TestSkillManagementRechecksApprovalAfterOriginalWrite(t *testing.T) {
	svc, registry := skillToolFixture(t)
	_, seed := seedSkillToolResource(t, svc, false)
	raw := fmt.Sprintf(`{"library_scope":"SKILL_LIBRARY_SCOPE_AGENT_PRIVATE","agent_id":"agent-1","skill_id":%q,"expected_version":1,"content":"RULE-V2"}`, seed.SkillID)
	meta := approvedSkillTool(t, svc.db, "skill_update", "revoked", raw)
	changed := false
	if err := svc.db.Callback().Update().After("gorm:update").Register("test:revoke-skill-approval", func(tx *gorm.DB) {
		if tx.Statement.Table != "agent_skills" || tx.Error != nil {
			return
		}
		changed = true
		// Change the same transaction's original approval after the actual
		// Skill write. The owner must recheck before its atomic receipt.
		err := tx.Session(&gorm.Session{NewDB: true}).
			Model(&persistence.ToolCall{}).Where("tool_call_id = ?", meta.ToolCallID).
			Update("approved", false).Error
		if err != nil {
			t.Error(err)
		}
	}); err != nil {
		t.Fatal(err)
	}
	result := registry.Dispatch(context.Background(), meta, "skill_update", raw)
	if !changed || !result.IsError {
		t.Fatal("approval revoked after the original write escaped the commit fence")
	}
	live, err := svc.GetSkillByID(context.Background(), "agent-1", seed.SkillID)
	if err != nil || live.Version != 1 || live.Content != seed.Content {
		t.Fatal("revoked mutation escaped original transaction rollback")
	}
	assertSkillCapabilityVersion(t, svc.db, seed.SkillID, 1, model.CapabilityAvailability_CAPABILITY_AVAILABILITY_AVAILABLE, false)
}

func TestSkillManagementOversizedReadbackRollsBackMutation(t *testing.T) {
	for _, name := range []string{"skill_create", "skill_update"} {
		t.Run(name, func(t *testing.T) {
			svc, registry := skillToolFixture(t)
			ctx, seed := seedSkillToolResource(t, svc, true)
			input := map[string]interface{}{
				"library_scope": "SKILL_LIBRARY_SCOPE_PERSONAL", "content": strings.Repeat("松", maxContentLen),
			}
			if name == "skill_create" {
				input["name"], input["description"] = "Large", "Safe"
			} else {
				input["skill_id"], input["expected_version"] = seed.SkillID, 1
			}
			raw, err := json.Marshal(input)
			if err != nil {
				t.Fatal(err)
			}
			meta := approvedSkillTool(t, svc.db, name, "large", string(raw))
			if result := registry.Dispatch(context.Background(), meta, name, string(raw)); !result.IsError {
				t.Fatal("unreportable original Skill mutation escaped its output bound")
			}
			live, err := svc.GetSkillByID(ctx, seed.AgentID, seed.SkillID)
			if err != nil || live.Version != 1 || live.Content != seed.Content {
				t.Fatal("bounded-result failure changed original Skill")
			}
			var count int64
			if err := svc.db.Model(&persistence.Skill{}).Count(&count).Error; err != nil || count != 1 {
				t.Fatal("oversized create committed a new resource")
			}
		})
	}
}

func TestSkillManagementRejectsCorruptOriginalReceipt(t *testing.T) {
	svc, registry := skillToolFixture(t)
	raw := `{"library_scope":"SKILL_LIBRARY_SCOPE_PERSONAL","name":"Original","description":"Safe","content":"RULE-V1"}`
	meta := approvedSkillTool(t, svc.db, "skill_create", "corrupt", raw)
	created := skillToolReadback(t, registry.Dispatch(context.Background(), meta, "skill_create", raw))
	if err := svc.db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", meta.ToolCallID).
		Update("station_receipt_result", []byte(`{"skill":{"content":"forged"}}`)).Error; err != nil {
		t.Fatal(err)
	}
	if result := registry.Dispatch(context.Background(), meta, "skill_create", raw); !result.IsError {
		t.Fatal("corrupted original receipt was accepted")
	}
	ctx, source, err := svc.ResolveSkillLibrary(context.Background(), meta.ActorID, "", model.SkillLibraryScope_SKILL_LIBRARY_SCOPE_PERSONAL)
	if err != nil {
		t.Fatal(err)
	}
	live, err := svc.GetSkillByID(ctx, source, created.GetSkillId())
	if err != nil || live.Version != 1 || live.Content != "RULE-V1" {
		t.Fatal("receipt corruption changed original resource")
	}
}

func TestSkillManagementReceiptRemainsCompatibleWithOriginalWriter(t *testing.T) {
	svc, registry := skillToolFixture(t)
	raw := `{"library_scope":"SKILL_LIBRARY_SCOPE_PERSONAL","name":"Original","description":"Safe","content":"RULE-V1"}`
	meta := approvedSkillTool(t, svc.db, "skill_create", "compatible", raw)
	var claim persistence.ToolCall
	if err := svc.db.Where("tool_call_id = ?", meta.ToolCallID).First(&claim).Error; err != nil {
		t.Fatal(err)
	}
	result := registry.Dispatch(context.Background(), meta, "skill_create", raw)
	if result.IsError {
		t.Fatal(result.Content)
	}
	// The dispatcher still has the claim obtained before the Skill effect.
	// Its normal receipt write must accept the exact owner-committed result.
	if err := svc.db.Transaction(func(tx *gorm.DB) error {
		return recordStationToolExecutionReceiptTx(tx, &claim, stationToolReceipt(&claim, result.Content, nil), time.Now())
	}); err != nil {
		t.Fatal(err)
	}
	if err := svc.db.Transaction(func(tx *gorm.DB) error {
		return recordStationToolExecutionReceiptTx(tx, &claim, stationToolReceipt(&claim, "changed result", nil), time.Now())
	}); err == nil {
		t.Fatal("original writer accepted a different result for the same effect")
	}
}
