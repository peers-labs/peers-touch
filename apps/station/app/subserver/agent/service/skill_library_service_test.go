package service

import (
	"context"
	"strings"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

func TestSkillPersonalLibraryRetainsPinsAndRejectsOtherAccounts(t *testing.T) {
	db, skills, authority := newSkillCapabilityTestServices(t)
	ctx := context.Background()
	const owner = "ptid:person:test"
	const outsider = "ptid:person:other"
	if err := db.Create(&persistence.Agent{
		ID: "other-agent", Name: "Other", OwnerActorPTID: outsider, Version: 1,
		ThinkingMode: string(domain.ThinkingModeAuto), Visibility: string(domain.AgentVisibilityPrivate),
	}).Error; err != nil {
		t.Fatal(err)
	}
	libraryCtx, source, err := skills.ResolveSkillLibrary(ctx, owner, "", model.SkillLibraryScope_SKILL_LIBRARY_SCOPE_PERSONAL)
	if err != nil {
		t.Fatal(err)
	}
	v1, _, err := skills.CreateSkill(libraryCtx, source, "Personal Rule", "Pinned rule", "PRICE-V1",
		domain.TrustLevelCommunity, &model.SkillResourceInput{
			Path: "references/rule.md", Content: []byte("immutable reference"),
			Kind:           model.SkillResourceKind_SKILL_RESOURCE_KIND_REFERENCE,
			ExecutionOwner: model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION,
		})
	if err != nil || v1.OwnerPtid != owner || v1.LibraryScope != skillLibraryPersonal || source == "assistant" {
		t.Fatalf("personal identity: %+v, source=%s err=%v", v1, source, err)
	}
	if err := skills.ToggleSkill(libraryCtx, source, v1.SkillID, true); err == nil {
		t.Fatal("personal library fabricated an executing Agent for binding enable")
	}
	request := &model.UpsertAgentCapabilityBindingRequest{
		Binding: &model.AgentCapabilityBinding{
			AgentId: "assistant", CapabilityId: "skill:" + v1.SkillID, CapabilityVersion: "1",
			Enabled: true, ExpectedAgentVersion: 1,
			ApprovalPolicy: model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO,
		},
		IdempotencyKey: "bind-personal-v1",
	}
	binding, err := authority.UpsertBinding(ctx, owner, request)
	if err != nil {
		t.Fatalf("bind personal version: %v", err)
	}
	bodyV2 := "PRICE-V2"
	if _, _, err := skills.UpdateSkill(libraryCtx, source, v1.SkillID, nil, nil, &bodyV2); err != nil {
		t.Fatal(err)
	}
	assertSkillCapabilityVersion(t, db, v1.SkillID, 1, model.CapabilityAvailability_CAPABILITY_AVAILABILITY_AVAILABLE, false)
	assertSkillCapabilityVersion(t, db, v1.SkillID, 2, model.CapabilityAvailability_CAPABILITY_AVAILABILITY_AVAILABLE, false)
	refs := map[string]domain.AuthorizedSkillRef{"Personal Rule": {SkillID: v1.SkillID, Version: 1}}
	registry := NewToolRegistryService(nil, skills)
	result := registry.Dispatch(ctx, &domain.ToolCallMeta{ActorID: owner, AgentID: "assistant", AuthorizedSkills: refs},
		"skill_view", `{"name":"Personal Rule"}`)
	if result.IsError || !strings.Contains(result.Content, "PRICE-V1") || strings.Contains(result.Content, bodyV2) {
		t.Fatalf("published v2 replaced pinned v1: %+v", result)
	}
	resource, content, err := skills.ReadSkillResourceForActor(ctx, owner, "assistant", v1.SkillID, 1, "references/rule.md")
	if err != nil || resource == nil || string(content) != "immutable reference" {
		t.Fatalf("personal pinned resource: %s %v", content, err)
	}
	if _, err := skills.GetSkillByID(ctx, source, v1.SkillID); err == nil {
		t.Fatal("guessed personal container authorized an unqualified private read")
	}
	if _, _, err := skills.ListVersions(ctx, source, v1.SkillID, 20, 0); err == nil {
		t.Fatal("unqualified historical read succeeded")
	}
	otherCtx, otherSource, err := skills.ResolveSkillLibrary(ctx, outsider, "", model.SkillLibraryScope_SKILL_LIBRARY_SCOPE_PERSONAL)
	if err != nil {
		t.Fatal(err)
	}
	otherList, err := skills.ListSkills(otherCtx, otherSource)
	if err != nil || len(otherList) != 0 {
		t.Fatalf("other account library leaked: %+v %v", otherList, err)
	}
	if _, err := skills.GetSkillByID(otherCtx, otherSource, v1.SkillID); err == nil {
		t.Fatal("other account read personal source")
	}
	if _, err := skills.GetSkillAtVersionForActor(ctx, outsider, "other-agent", v1.SkillID, 1); err == nil {
		t.Fatal("other account consumed pinned source")
	}
	if _, err := skills.ListSkillResources(otherCtx, otherSource, v1.SkillID, 1); err == nil {
		t.Fatal("other account listed resources with an explicit version")
	}
	if _, _, err := skills.ResolveSkillLibrary(ctx, outsider, "assistant", model.SkillLibraryScope_SKILL_LIBRARY_SCOPE_AGENT_PRIVATE); err == nil {
		t.Fatal("private management accepted an unowned Agent")
	}
	catalog, err := authority.ListManifests(ctx, outsider, nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, manifest := range catalog {
		if manifest.GetCapabilityId() == "skill:"+v1.SkillID {
			t.Fatal("other account catalog leaked personal manifest")
		}
	}
	request.Binding.AgentId = "other-agent"
	request.IdempotencyKey = "other-account-adopt"
	if _, err := authority.UpsertBinding(ctx, outsider, request); err == nil {
		t.Fatal("other account adopted personal manifest")
	}
	request.Binding.AgentId = "assistant"
	request.Binding.BindingId = binding.GetBindingId()
	request.Binding.CapabilityVersion = "2"
	request.ExpectedBindingRevision = binding.GetRevision()
	request.IdempotencyKey = "upgrade-personal-v2"
	upgraded, err := authority.UpsertBinding(ctx, owner, request)
	if err != nil || upgraded.GetBindingId() != binding.GetBindingId() || upgraded.GetCapabilityVersion() != "2" {
		t.Fatalf("explicit same-binding upgrade: %+v %v", upgraded, err)
	}
	body, err := skills.GetSkillAtVersionForActor(ctx, owner, "assistant", v1.SkillID, 2)
	if err != nil || body.Content != bodyV2 {
		t.Fatalf("upgraded source body: %+v %v", body, err)
	}
	request.Binding.Enabled = false
	request.ExpectedBindingRevision = upgraded.GetRevision()
	request.IdempotencyKey = "disable-personal-v2"
	if _, err := authority.UpsertBinding(ctx, owner, request); err != nil {
		t.Fatal(err)
	}
	if _, err := skills.GetSkillByID(libraryCtx, source, v1.SkillID); err != nil {
		t.Fatalf("binding disable deleted personal library: %v", err)
	}
	if err := skills.DeleteSkillByID(libraryCtx, source, v1.SkillID); err != nil {
		t.Fatal(err)
	}
	assertSkillCapabilityVersion(t, db, v1.SkillID, 1, model.CapabilityAvailability_CAPABILITY_AVAILABILITY_BLOCKED, true)
	assertSkillCapabilityVersion(t, db, v1.SkillID, 2, model.CapabilityAvailability_CAPABILITY_AVAILABILITY_BLOCKED, true)
	if _, err := skills.GetSkillAtVersionForActor(ctx, owner, "assistant", v1.SkillID, 1); err == nil {
		t.Fatal("deleted source retained executable body")
	}
}
