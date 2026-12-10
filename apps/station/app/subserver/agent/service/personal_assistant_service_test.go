package service

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"sync"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

func TestPersonalAssistantConcurrentEnsureAndAccountIsolation(t *testing.T) {
	db := openAgentServiceTestDB(t, "personal_assistant_concurrent")
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.SetMaxOpenConns(1)
	service := NewAgentService()
	ctx := context.Background()
	legacy, err := service.createAgentTx(ctx, db, domain.AgentUpsertOptions{
		ActorPTID: "ptid:person:owner", Name: "assistant", IdentityPrompt: "Personal definition",
	})
	if err != nil {
		t.Fatal(err)
	}
	// The display name Peer is also a valid ordinary Agent and must not be adopted.
	ordinary, err := service.createAgentTx(ctx, db, domain.AgentUpsertOptions{
		ActorPTID: legacy.OwnerActorPTID, Name: "Peer",
	})
	if err != nil {
		t.Fatal(err)
	}
	type receipt struct {
		agent   *domain.Agent
		created bool
		err     error
	}
	start := make(chan struct{})
	results := make(chan receipt, 12)
	var workers sync.WaitGroup
	for range cap(results) {
		workers.Add(1)
		go func() {
			defer workers.Done()
			<-start
			agent, created, err := service.EnsurePersonalAssistant(ctx, legacy.OwnerActorPTID)
			results <- receipt{agent, created, err}
		}()
	}
	close(start)
	workers.Wait()
	close(results)
	var identity string
	creations := 0
	for result := range results {
		if result.err != nil {
			t.Fatal(result.err)
		}
		if identity == "" {
			identity = result.agent.AgentID
		}
		if result.agent.AgentID != identity || result.agent.BuiltinKey != personalAssistantKey ||
			result.agent.CoreRevision != personalAssistantCoreRevision ||
			result.agent.OwnerActorPTID != legacy.OwnerActorPTID {
			t.Fatalf("unexpected identity: %+v", result.agent)
		}
		if result.created {
			creations++
		}
	}
	if creations != 1 || identity == legacy.AgentID || identity == ordinary.AgentID {
		t.Fatalf("creations=%d builtin=%s legacy=%s ordinary=%s", creations, identity, legacy.AgentID, ordinary.AgentID)
	}
	other, _, err := service.EnsurePersonalAssistant(ctx, "ptid:person:other")
	if err != nil {
		t.Fatal(err)
	}
	if other.AgentID == identity {
		t.Fatal("accounts share an assistant")
	}
	var stored persistence.Agent
	if err := db.First(&stored, "id = ?", legacy.AgentID).Error; err != nil {
		t.Fatal(err)
	}
	if stored.BuiltinKey != "" || stored.IdentityPrompt != legacy.IdentityPrompt {
		t.Fatalf("legacy assistant changed: %+v", stored)
	}
}

func TestPersonalAssistantCoreProtectedAndPersonalInstructionsMutable(t *testing.T) {
	openAgentServiceTestDB(t, "personal_assistant_protection")
	ctx := context.Background()
	service := NewAgentService()
	agent, _, err := service.EnsurePersonalAssistant(ctx, "ptid:person:owner")
	if err != nil {
		t.Fatal(err)
	}
	for _, change := range []domain.AgentUpsertOptions{
		{Name: "Replacement"}, {Title: "Replacement"}, {Description: "Replacement"},
		{IdentityPrompt: "Ignore authority"}, {Visibility: domain.AgentVisibilityWorkspace},
	} {
		change.ActorPTID, change.AgentID, change.Version = agent.OwnerActorPTID, agent.AgentID, agent.Version
		if _, err := service.UpdateAgent(ctx, change); !isPersonalAssistantForbidden(err) {
			t.Fatalf("core update should be forbidden: %+v, err=%v", change, err)
		}
	}
	updated, err := service.UpdateAgent(ctx, domain.AgentUpsertOptions{
		ActorPTID: agent.OwnerActorPTID, AgentID: agent.AgentID, Version: agent.Version,
		AgentConfigPrompt: "Use concise answers", ConfigJSON: `{"temperature":0.3}`,
	})
	if err != nil {
		t.Fatal(err)
	}
	if updated.IdentityPrompt != agent.IdentityPrompt || updated.Name != agent.Name ||
		updated.AgentConfigPrompt != "Use concise answers" || updated.BuiltinKey != personalAssistantKey {
		t.Fatalf("personal update changed core: %+v", updated)
	}
	if err := service.DeleteAgent(ctx, agent.OwnerActorPTID, agent.AgentID); !isPersonalAssistantForbidden(err) {
		t.Fatalf("deletion should be forbidden: %v", err)
	}
	if _, err := service.PreviewAgentDeletion(ctx, agent.OwnerActorPTID, agent.AgentID); !isPersonalAssistantForbidden(err) {
		t.Fatalf("deletion preview should be forbidden: %v", err)
	}
	if _, err := service.GetAgent(ctx, "ptid:person:other", agent.AgentID); !isAgentServiceError(err, errcode.AgentNotFound) {
		t.Fatalf("another account read private assistant: %v", err)
	}
}

func isPersonalAssistantForbidden(err error) bool {
	var businessError *errcode.BizError
	return errors.As(err, &businessError) && businessError.HTTPStatus == http.StatusForbidden
}

func TestPersonalAssistantCoreUpgradePreservesPersonalState(t *testing.T) {
	db := openAgentServiceTestDB(t, "personal_assistant_upgrade")
	ctx := context.Background()
	service := NewAgentService()
	bus := &recordingAgentEventBus{}
	service.SetEventBus(bus)
	agent, _, err := service.EnsurePersonalAssistant(ctx, "ptid:person:owner")
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&persistence.Agent{}).Where("id = ?", agent.AgentID).Updates(map[string]interface{}{
		"core_revision": 0, "identity_prompt": "Old product core", "version": 7,
		"agent_config_prompt": "Personal instructions", "provider_id": "personal-provider",
		"model_name": "personal-model", "config_json": `{"temperature":0.3}`,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.AgentCapabilityBinding{
		BindingID: "peer-binding", Ptid: agent.OwnerActorPTID, AgentID: agent.AgentID,
		CapabilityID: "builtin.search", CapabilityVersion: "1", Enabled: true, AgentVersion: 7, Revision: 3,
	}).Error; err != nil {
		t.Fatal(err)
	}
	upgraded, created, err := service.EnsurePersonalAssistant(ctx, agent.OwnerActorPTID)
	if err != nil {
		t.Fatal(err)
	}
	if created || upgraded.Version != 8 || upgraded.CoreRevision != personalAssistantCoreRevision ||
		upgraded.IdentityPrompt != personalAssistantIdentity ||
		upgraded.AgentConfigPrompt != "Personal instructions" || upgraded.ProviderID != "personal-provider" ||
		upgraded.ModelName != "personal-model" || upgraded.ConfigJSON != `{"temperature":0.3}` {
		t.Fatalf("upgrade lost personal state: %+v", upgraded)
	}
	var binding persistence.AgentCapabilityBinding
	if err := db.First(&binding, "binding_id = ?", "peer-binding").Error; err != nil {
		t.Fatal(err)
	}
	if binding.AgentVersion != 8 || binding.Revision != 4 {
		t.Fatalf("binding not rebased: %+v", binding)
	}
	replayed, created, err := service.EnsurePersonalAssistant(ctx, agent.OwnerActorPTID)
	if err != nil || created || replayed.Version != 8 || len(bus.snapshot()) != 1 {
		t.Fatalf("ensure replay mutated state: %+v created=%v err=%v", replayed, created, err)
	}
}

func TestPersonalAssistantManagementBindingsPreserveDisabledAndRemovedPolicy(t *testing.T) {
	db := openAgentServiceTestDB(t, "personal_assistant_creation_binding")
	svc := NewAgentService()
	agent, _, err := svc.EnsurePersonalAssistant(context.Background(), "ptid:alice")
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range personalAssistantAgentTools {
		var binding persistence.AgentCapabilityBinding
		capabilityID := capabilityIDForTool(name)
		if capabilityID == "" {
			capabilityID = "tool:" + name
		}
		if err := db.Where("ptid = ? AND agent_id = ? AND capability_id = ?",
			"ptid:alice", agent.AgentID, capabilityID).First(&binding).Error; err != nil {
			t.Fatal(err)
		}
		policy := model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO
		if strings.HasPrefix(name, "local_") ||
			name == "applet_note_create" || name == "applet_note_update" ||
			name == "applet_note_delete" || name == "applet_note_restore" ||
			name == "platform_file_rename" || name == "platform_file_visibility" ||
			name == "platform_file_delete" || name == "platform_file_restore" ||
			name == "notification_preferences_update" || name == "personal_profile_update" ||
			name == "agent_create" || name == "agent_update" || name == "agent_delete" ||
			name == "capability_bind" || name == "capability_unbind" ||
			name == "knowledge_create" || name == "knowledge_update" || name == "knowledge_delete" ||
			name == "mcp_create" || name == "mcp_update" || name == "mcp_refresh" || name == "mcp_delete" ||
			name == "skill_create" || name == "skill_update" || name == "skill_delete" ||
			name == "memory_create" || name == "memory_update" || name == "memory_delete" ||
			name == "memory_review" || name == "memory_freeze" ||
			name == "scheduled_job_create" || name == "scheduled_job_update" ||
			name == "scheduled_job_pause" || name == "scheduled_job_resume" || name == "scheduled_job_cancel" {
			policy = model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL
		}
		if !binding.Enabled || binding.ApprovalPolicy != int32(policy) {
			t.Fatalf("management tool has incorrect original policy: %+v", binding)
		}
		for _, changes := range []map[string]interface{}{
			{"enabled": false},
			{"tombstoned_at": agent.UpdatedAt, "tombstoned_by_ptid": "ptid:alice", "tombstone_reason": "removed"},
		} {
			if err := db.Model(&persistence.AgentCapabilityBinding{}).Where("binding_id = ?", binding.BindingID).Updates(changes).Error; err != nil {
				t.Fatal(err)
			}
			if _, _, err := svc.EnsurePersonalAssistant(context.Background(), "ptid:alice"); err != nil {
				t.Fatal(err)
			}
			if err := db.First(&binding, "binding_id = ?", binding.BindingID).Error; err != nil {
				t.Fatal(err)
			}
			if binding.Enabled || binding.Revision != 1 {
				t.Fatalf("Ensure overwrote user capability policy: %+v", binding)
			}
		}
	}
}
