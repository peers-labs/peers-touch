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
)

func knowledgeToolFixture(t *testing.T) (*KnowledgeResourceService, *ToolRegistryService) {
	t.Helper()
	authority, registry := capabilityToolFixture(t)
	svc := NewKnowledgeResourceService(authority.db, authority)
	registry.RegisterKnowledgeManagementTools(svc)
	return svc, registry
}

func knowledgeToolArgs(title, content string) string {
	return fmt.Sprintf(`{"title":%q,"resource_kind":"KNOWLEDGE_RESOURCE_KIND_DOCUMENT","content":%q}`, title, content)
}

func createKnowledgeWithTool(t *testing.T, svc *KnowledgeResourceService, registry *ToolRegistryService, key string) (*domain.ToolCallMeta, *model.CreateKnowledgeResourceDescriptorResponse) {
	t.Helper()
	raw := knowledgeToolArgs("Personal notes", "original v1")
	meta := approvedCapabilityTool(t, svc.db, "knowledge_create", key, raw)
	result := registry.Dispatch(context.Background(), meta, "knowledge_create", raw)
	response := &model.CreateKnowledgeResourceDescriptorResponse{}
	if result.IsError || protojson.Unmarshal([]byte(result.Content), response) != nil || response.Descriptor_ == nil {
		t.Fatalf("original knowledge creation failed: %+v", result)
	}
	return meta, response
}

func TestKnowledgeManagementToolUsesOriginalVersionReceiptAndCurrentReadback(t *testing.T) {
	svc, registry := knowledgeToolFixture(t)
	meta, created := createKnowledgeWithTool(t, svc, registry, "create")
	resourceID := created.Descriptor_.ResourceId
	raw := fmt.Sprintf(`{"resource_id":%q,"expected_revision":1,"title":"Updated","resource_kind":"KNOWLEDGE_RESOURCE_KIND_DOCUMENT","content":"replacement v2"}`, resourceID)
	updateMeta := approvedCapabilityTool(t, svc.db, "knowledge_update", "update", raw)
	updateResult := registry.Dispatch(context.Background(), updateMeta, "knowledge_update", raw)
	updated := &model.UpdateKnowledgeResourceDescriptorResponse{}
	if updateResult.IsError || protojson.Unmarshal([]byte(updateResult.Content), updated) != nil ||
		updated.GetDescriptor_().GetRevision() != 2 || updated.Manifest.GetVersion() != "2" {
		t.Fatalf("original revision was not advanced: %+v", updateResult)
	}
	replay := registry.Dispatch(context.Background(), updateMeta, "knowledge_update", raw)
	if replay.IsError || replay.Content != updateResult.Content {
		t.Fatal("update replay changed its original receipt")
	}
	read := registry.Dispatch(context.Background(), meta, "knowledge_read", fmt.Sprintf(`{"resource_id":%q,"revision":1}`, resourceID))
	if read.IsError || !strings.Contains(read.Content, "original v1") || strings.Contains(read.Content, "replacement v2") {
		t.Fatalf("old version pin was replaced: %+v", read)
	}
	list := registry.Dispatch(context.Background(), meta, "knowledge_list", `{}`)
	listResponse := &model.ListKnowledgeResourceDescriptorsResponse{}
	if list.IsError || protojson.Unmarshal([]byte(list.Content), listResponse) != nil ||
		len(listResponse.Descriptors) != 1 || listResponse.Descriptors[0].Revision != 2 {
		t.Fatalf("current original owner readback failed: %+v", list)
	}
	stale := approvedCapabilityTool(t, svc.db, "knowledge_update", "stale", raw)
	if result := registry.Dispatch(context.Background(), stale, "knowledge_update", raw); !result.IsError {
		t.Fatal("stale observed version overwrote original knowledge")
	}
	deleteRaw := fmt.Sprintf(`{"resource_id":%q,"expected_revision":2,"reason":"remove original source"}`, resourceID)
	remove := approvedCapabilityTool(t, svc.db, "knowledge_delete", "delete", deleteRaw)
	deleted := registry.Dispatch(context.Background(), remove, "knowledge_delete", deleteRaw)
	tombstone := &model.TombstoneKnowledgeResourceDescriptorResponse{}
	if deleted.IsError || protojson.Unmarshal([]byte(deleted.Content), tombstone) != nil ||
		tombstone.Descriptor_.TombstonedAt == nil || tombstone.Manifest.RetiredAt == nil {
		t.Fatalf("original tombstone receipt failed: %+v", deleted)
	}
	for _, version := range []int{1, 2} {
		if result := registry.Dispatch(context.Background(), meta, "knowledge_read",
			fmt.Sprintf(`{"resource_id":%q,"revision":%d}`, resourceID, version)); !result.IsError {
			t.Fatal("source deletion left a retained version readable")
		}
	}
	original := registry.Dispatch(context.Background(), meta, "knowledge_create", knowledgeToolArgs("Personal notes", "original v1"))
	originalResponse := &model.CreateKnowledgeResourceDescriptorResponse{}
	if original.IsError || protojson.Unmarshal([]byte(original.Content), originalResponse) != nil ||
		!proto.Equal(created, originalResponse) {
		t.Fatal("later updates/deletion changed the immutable creation result")
	}
	if err := svc.db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", meta.ToolCallID).Update("approved", false).Error; err != nil {
		t.Fatal(err)
	}
	if result := registry.Dispatch(context.Background(), meta, "knowledge_create", knowledgeToolArgs("Personal notes", "original v1")); !result.IsError {
		t.Fatal("revoked approval fell through to successful receipt recovery")
	}
}

func TestKnowledgeManagementToolRejectsInexactApprovalWithoutMutation(t *testing.T) {
	for _, name := range []string{"knowledge_create", "knowledge_update", "knowledge_delete"} {
		for _, denial := range []string{"actor", "topic", "turn", "arguments", "expired", "unapproved", "policy", "status", "owner", "missing"} {
			t.Run(name+"/"+denial, func(t *testing.T) {
				svc, registry := knowledgeToolFixture(t)
				_, created := createKnowledgeWithTool(t, svc, registry, "seed")
				raw := knowledgeToolArgs("Other", "new")
				if name == "knowledge_update" {
					raw = fmt.Sprintf(`{"resource_id":%q,"expected_revision":1,"title":"Other","resource_kind":"KNOWLEDGE_RESOURCE_KIND_DOCUMENT","content":"new"}`, created.Descriptor_.ResourceId)
				} else if name == "knowledge_delete" {
					raw = fmt.Sprintf(`{"resource_id":%q,"expected_revision":1,"reason":"remove"}`, created.Descriptor_.ResourceId)
				}
				meta := approvedCapabilityTool(t, svc.db, name, "denied", raw)
				updates := map[string]interface{}{}
				switch denial {
				case "actor":
					meta.ActorID = "ptid:person:other"
				case "topic":
					meta.ConversationID = "foreign"
				case "turn":
					meta.TurnID = "foreign"
				case "arguments":
					raw = strings.Replace(raw, "Other", "Changed", 1)
					if name == "knowledge_delete" {
						raw = strings.Replace(raw, "remove", "changed", 1)
					}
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
					svc.db.Delete(&persistence.ToolCall{}, "tool_call_id = ?", meta.ToolCallID)
				}
				if len(updates) > 0 {
					if err := svc.db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", meta.ToolCallID).Updates(updates).Error; err != nil {
						t.Fatal(err)
					}
				}
				if result := registry.Dispatch(context.Background(), meta, name, raw); !result.IsError {
					t.Fatalf("inexact approval accepted: %+v", result)
				}
				var count int64
				svc.db.Model(&persistence.KnowledgeDescriptorCommand{}).Count(&count)
				var head persistence.KnowledgeResourceHead
				svc.db.First(&head)
				if count != 1 || head.CurrentRevision != 1 || head.TombstonedAt != nil {
					t.Fatal("refused call changed the original owner")
				}
			})
		}
	}
}

func TestKnowledgeManagementToolReadIsolationBoundsAndIntegrity(t *testing.T) {
	svc, registry := knowledgeToolFixture(t)
	meta, created := createKnowledgeWithTool(t, svc, registry, "create")
	meta.ActorID = "ptid:person:other"
	list := registry.Dispatch(context.Background(), meta, "knowledge_list", `{}`)
	listResponse := &model.ListKnowledgeResourceDescriptorsResponse{}
	if list.IsError || protojson.Unmarshal([]byte(list.Content), listResponse) != nil || len(listResponse.Descriptors) != 0 {
		t.Fatal("foreign personal resources entered inventory")
	}
	raw := fmt.Sprintf(`{"resource_id":%q,"revision":1}`, created.Descriptor_.ResourceId)
	if result := registry.Dispatch(context.Background(), meta, "knowledge_read", raw); !result.IsError {
		t.Fatal("foreign account read original content")
	}
	meta.ActorID = "ptid:person:owner"
	if err := svc.db.Model(&persistence.KnowledgeContentRevision{}).Where("resource_id = ?", created.Descriptor_.ResourceId).
		Update("content", []byte("tampered")).Error; err != nil {
		t.Fatal(err)
	}
	if result := registry.Dispatch(context.Background(), meta, "knowledge_read", raw); !result.IsError {
		t.Fatal("corrupt content passed exact hash validation")
	}
	for _, args := range []string{`{"page_size":101}`, `{"cursor":"invalid!"}`, `{"cursor":"` + strings.Repeat("a", 513) + `"}`, `{"owner_ptid":"foreign"}`, `null`} {
		if result := registry.Dispatch(context.Background(), meta, "knowledge_list", args); !result.IsError {
			t.Fatalf("invalid page accepted: %s", args)
		}
	}
	for _, content := range []string{strings.Repeat("a", maxKnowledgeStationContentBytes+1), strings.Repeat("中", maxKnowledgeStationContentBytes/3+1)} {
		args := knowledgeToolArgs("Too large", content)
		call := approvedCapabilityTool(t, svc.db, "knowledge_create", fmt.Sprint(len(content)), args)
		if result := registry.Dispatch(context.Background(), call, "knowledge_create", args); !result.IsError {
			t.Fatal("oversized original bytes were persisted")
		}
	}
}

func TestKnowledgeManagementToolRollsBackResourceWhenReceiptFails(t *testing.T) {
	svc, registry := knowledgeToolFixture(t)
	if err := svc.db.Migrator().DropTable(&persistence.KnowledgeDescriptorCommand{}); err != nil {
		t.Fatal(err)
	}
	raw := knowledgeToolArgs("Rollback", "original bytes")
	meta := approvedCapabilityTool(t, svc.db, "knowledge_create", "rollback", raw)
	if result := registry.Dispatch(context.Background(), meta, "knowledge_create", raw); !result.IsError {
		t.Fatal("missing original receipt did not fail mutation")
	}
	for _, table := range []interface{}{&persistence.KnowledgeResourceHead{}, &persistence.KnowledgeResourceRevision{}, &persistence.KnowledgeContentRevision{}} {
		var count int64
		if err := svc.db.Model(table).Count(&count).Error; err != nil || count != 0 {
			t.Fatalf("failed receipt escaped rollback: %T count=%d err=%v", table, count, err)
		}
	}
}

func TestKnowledgeManagementToolInventoryUsesOriginalCursor(t *testing.T) {
	svc, registry := knowledgeToolFixture(t)
	meta, _ := createKnowledgeWithTool(t, svc, registry, "one")
	createKnowledgeWithTool(t, svc, registry, "two")
	first := registry.Dispatch(context.Background(), meta, "knowledge_list", `{"page_size":1}`)
	page := &model.ListKnowledgeResourceDescriptorsResponse{}
	if first.IsError || protojson.Unmarshal([]byte(first.Content), page) != nil || len(page.Descriptors) != 1 || page.NextCursor == "" {
		t.Fatalf("bounded first page failed: %+v", first)
	}
	id := page.Descriptors[0].ResourceId
	next := registry.Dispatch(context.Background(), meta, "knowledge_list", fmt.Sprintf(`{"page_size":1,"cursor":%q}`, page.NextCursor))
	page.Reset()
	if next.IsError || protojson.Unmarshal([]byte(next.Content), page) != nil || len(page.Descriptors) != 1 ||
		page.NextCursor != "" || id == page.Descriptors[0].ResourceId {
		t.Fatalf("original cursor did not advance: %+v", next)
	}
}

func TestKnowledgeManagementToolsRequireOriginalOwnerAndManualDefault(t *testing.T) {
	registry := NewToolRegistryService(nil, nil)
	meta := &domain.ToolCallMeta{ActorID: "ptid:person:owner", ToolCallID: "call"}
	for _, name := range []string{"knowledge_list", "knowledge_read", "knowledge_create", "knowledge_update", "knowledge_delete"} {
		if result := registry.Dispatch(context.Background(), meta, name, `{}`); !result.IsError || !strings.Contains(result.Content, "unavailable") {
			t.Fatalf("nil owner fabricated usable resource tool %s: %+v", name, result)
		}
		defs := registry.Definitions([]string{name})
		if len(defs) != 1 {
			t.Fatal("missing canonical tool definition")
		}
		var schema map[string]interface{}
		if err := json.Unmarshal(defs[0].JSONSchema, &schema); err != nil {
			t.Fatal(err)
		}
		if strings.Contains(name, "create") || strings.Contains(name, "update") || strings.Contains(name, "delete") {
			if capabilityToolManifestSeed(defs[0]).manifest.GetDefaultApprovalPolicy() != model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL {
				t.Fatalf("resource mutation default is not manual: %s", name)
			}
		}
	}
}
