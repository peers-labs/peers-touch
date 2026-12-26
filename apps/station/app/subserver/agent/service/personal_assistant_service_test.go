package service

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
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

func browserObserveBinding(t *testing.T, db *gorm.DB, ptid, agentID string) persistence.AgentCapabilityBinding {
	t.Helper()
	var binding persistence.AgentCapabilityBinding
	if err := db.Where("ptid = ? AND agent_id = ? AND capability_id = ?",
		ptid, agentID, personalAssistantBrowserObserveCapability).First(&binding).Error; err != nil {
		t.Fatalf("browser.observe binding missing for %s/%s: %v", ptid, agentID, err)
	}
	return binding
}

func TestPersonalAssistantBrowserObserveDefaultAuto(t *testing.T) {
	db := openAgentServiceTestDB(t, "personal_assistant_browser_observe_default")
	ctx := context.Background()
	svc := NewAgentService()
	agent, created, err := svc.EnsurePersonalAssistant(ctx, "ptid:browser-default")
	if err != nil {
		t.Fatal(err)
	}
	if !created {
		t.Fatal("first Ensure should create the personal assistant")
	}

	binding := browserObserveBinding(t, db, "ptid:browser-default", agent.AgentID)
	if !binding.Enabled || binding.TombstonedAt != nil {
		t.Fatalf("browser.observe default should be active: %+v", binding)
	}
	if binding.ApprovalPolicy != int32(model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO) {
		t.Fatalf("browser.observe policy = %d, want AUTO(%d)",
			binding.ApprovalPolicy, model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO)
	}
	if binding.CapabilityVersion != "1" || binding.Revision != 1 {
		t.Fatalf("unexpected browser.observe lineage: version=%q revision=%d",
			binding.CapabilityVersion, binding.Revision)
	}

	var manifest persistence.CapabilityManifest
	if err := db.Where("capability_id = ? AND version = ?",
		personalAssistantBrowserObserveCapability, "1").First(&manifest).Error; err != nil {
		t.Fatalf("browser.observe manifest should be backfilled: %v", err)
	}

	// Mutating browser capabilities are never auto-seeded.
	var interactCount int64
	if err := db.Model(&persistence.AgentCapabilityBinding{}).
		Where("ptid = ? AND agent_id = ? AND capability_id = ?",
			"ptid:browser-default", agent.AgentID, "browser.interact").
		Count(&interactCount).Error; err != nil {
		t.Fatal(err)
	}
	if interactCount != 0 {
		t.Fatalf("browser.interact must not receive a default binding, count=%d", interactCount)
	}

	// Replaying Ensure is idempotent: one row, same revision/policy.
	if _, _, err := svc.EnsurePersonalAssistant(ctx, "ptid:browser-default"); err != nil {
		t.Fatal(err)
	}
	var total int64
	if err := db.Model(&persistence.AgentCapabilityBinding{}).
		Where("ptid = ? AND agent_id = ? AND capability_id = ?",
			"ptid:browser-default", agent.AgentID, personalAssistantBrowserObserveCapability).
		Count(&total).Error; err != nil {
		t.Fatal(err)
	}
	if total != 1 {
		t.Fatalf("expected exactly one browser.observe binding, got %d", total)
	}
	replay := browserObserveBinding(t, db, "ptid:browser-default", agent.AgentID)
	if replay.BindingID != binding.BindingID || replay.Revision != 1 ||
		!replay.Enabled || replay.ApprovalPolicy != binding.ApprovalPolicy {
		t.Fatalf("replay mutated the default binding: first=%+v replay=%+v", binding, replay)
	}
}

func TestPersonalAssistantBrowserObserveDefaultPreservesUserPolicy(t *testing.T) {
	db := openAgentServiceTestDB(t, "personal_assistant_browser_observe_policy")
	ctx := context.Background()
	svc := NewAgentService()
	agent, _, err := svc.EnsurePersonalAssistant(ctx, "ptid:browser-policy")
	if err != nil {
		t.Fatal(err)
	}
	binding := browserObserveBinding(t, db, "ptid:browser-policy", agent.AgentID)

	// Explicit user disable + downgrade to MANUAL must survive Ensure.
	if err := db.Model(&persistence.AgentCapabilityBinding{}).
		Where("binding_id = ?", binding.BindingID).
		Updates(map[string]interface{}{
			"enabled":         false,
			"approval_policy": int32(model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL),
			"revision":        2,
		}).Error; err != nil {
		t.Fatal(err)
	}
	if _, _, err := svc.EnsurePersonalAssistant(ctx, "ptid:browser-policy"); err != nil {
		t.Fatal(err)
	}
	disabled := browserObserveBinding(t, db, "ptid:browser-policy", agent.AgentID)
	if disabled.Enabled ||
		disabled.ApprovalPolicy != int32(model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL) ||
		disabled.Revision != 2 {
		t.Fatalf("Ensure overwrote explicit disabled/MANUAL policy: %+v", disabled)
	}

	// An explicit removal (tombstone) must never be resurrected.
	tombstonedAt := time.Now().UTC()
	if err := db.Model(&persistence.AgentCapabilityBinding{}).
		Where("binding_id = ?", binding.BindingID).
		Updates(map[string]interface{}{
			"tombstoned_at":      tombstonedAt,
			"tombstoned_by_ptid": "ptid:browser-policy",
			"tombstone_reason":   "removed",
			"enabled":            false,
		}).Error; err != nil {
		t.Fatal(err)
	}
	if _, _, err := svc.EnsurePersonalAssistant(ctx, "ptid:browser-policy"); err != nil {
		t.Fatal(err)
	}
	removed := browserObserveBinding(t, db, "ptid:browser-policy", agent.AgentID)
	if removed.TombstonedAt == nil || removed.Enabled {
		t.Fatalf("tombstoned grant was resurrected: %+v", removed)
	}
	var active int64
	if err := db.Model(&persistence.AgentCapabilityBinding{}).
		Where("ptid = ? AND agent_id = ? AND capability_id = ? AND tombstoned_at IS NULL",
			"ptid:browser-policy", agent.AgentID, personalAssistantBrowserObserveCapability).
		Count(&active).Error; err != nil {
		t.Fatal(err)
	}
	if active != 0 {
		t.Fatalf("no active browser.observe binding should exist after removal, got %d", active)
	}
}

func TestPersonalAssistantBrowserObserveDefaultOnlySystemPeer(t *testing.T) {
	db := openAgentServiceTestDB(t, "personal_assistant_browser_observe_only_peer")
	ctx := context.Background()
	svc := NewAgentService()
	if _, _, err := svc.EnsurePersonalAssistant(ctx, "ptid:browser-peer-only"); err != nil {
		t.Fatal(err)
	}
	ordinary, err := svc.createAgentTx(ctx, db, domain.AgentUpsertOptions{
		ActorPTID: "ptid:browser-peer-only", Name: "Helper",
	})
	if err != nil {
		t.Fatal(err)
	}
	var browserBindings int64
	if err := db.Model(&persistence.AgentCapabilityBinding{}).
		Where("agent_id = ? AND capability_id LIKE ?", ordinary.AgentID, "browser.%").
		Count(&browserBindings).Error; err != nil {
		t.Fatal(err)
	}
	if browserBindings != 0 {
		t.Fatalf("ordinary/sub agent must not receive browser defaults, count=%d", browserBindings)
	}
}

func browserReadinessState(
	t *testing.T,
	snapshot *model.CapabilityReadinessSnapshot,
	capabilityID string,
) *model.CapabilityReadiness {
	t.Helper()
	for _, readiness := range snapshot.GetCapabilities() {
		if readiness.GetCapabilityId() == capabilityID {
			return readiness
		}
	}
	t.Fatalf("readiness snapshot missing %s", capabilityID)
	return nil
}

func TestPersonalAssistantBrowserObserveDefaultReadinessGate(t *testing.T) {
	db := openAgentServiceTestDB(t, "personal_assistant_browser_observe_readiness")
	if err := db.AutoMigrate(&persistence.CapabilityReadinessSnapshot{}); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	svc := NewAgentService()
	agent, _, err := svc.EnsurePersonalAssistant(ctx, "ptid:browser-ready")
	if err != nil {
		t.Fatal(err)
	}
	authority := NewCapabilityAuthorityService(db)
	runtime := &model.RuntimeCapabilitySnapshot{}

	// A desktop runtime whose browser host advertises browser.observe gets
	// READY purely from the product-default AUTO binding (no manual grant).
	advertised := &model.ClientCapabilitySession{
		SessionId:     "desktop-session",
		ConnectionId:  "desktop-conn",
		LeaseRevision: 1,
		PlatformKind:  model.ClientPlatform_CLIENT_PLATFORM_DESKTOP,
		TypedCapabilities: []*model.ClientCapability{
			{
				CapabilityId: "browser.observe",
				Permission:   model.CapabilityPermissionState_CAPABILITY_PERMISSION_STATE_GRANTED,
			},
		},
	}
	ready, err := authority.ResolveReadiness(
		ctx, "ptid:browser-ready", agent.AgentID, uint64(agent.Version),
		"runtime-1", runtime, advertised, time.Now().UTC(),
	)
	if err != nil {
		t.Fatalf("resolve advertised readiness: %v", err)
	}
	entry := browserReadinessState(t, ready, personalAssistantBrowserObserveCapability)
	if entry.GetState() != model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY {
		t.Fatalf("advertised browser.observe state=%s reason=%s, want READY",
			entry.GetState(), entry.GetReasonCode())
	}
	if entry.GetBindingRevision() == 0 || entry.GetBindingId() == "" {
		t.Fatalf("READY browser.observe must carry binding lineage: %+v", entry)
	}

	// A runtime that does not advertise the browser capability (remote managed
	// node / CLI without a browser host) must not expose it even though the
	// default binding exists.
	withoutBrowser := &model.ClientCapabilitySession{
		SessionId:     "headless-session",
		ConnectionId:  "headless-conn",
		LeaseRevision: 1,
		PlatformKind:  model.ClientPlatform_CLIENT_PLATFORM_DESKTOP,
	}
	blocked, err := authority.ResolveReadiness(
		ctx, "ptid:browser-ready", agent.AgentID, uint64(agent.Version),
		"runtime-1", runtime, withoutBrowser, time.Now().UTC().Add(time.Second),
	)
	if err != nil {
		t.Fatalf("resolve unadvertised readiness: %v", err)
	}
	hidden := browserReadinessState(t, blocked, personalAssistantBrowserObserveCapability)
	if hidden.GetState() == model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY {
		t.Fatalf("unadvertised browser.observe must not be READY, reason=%s", hidden.GetReasonCode())
	}
}
