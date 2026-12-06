package service

import (
	"context"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/gorm"
)

func selectedNativeSkill(row persistence.Skill, actor, agent string) *AuthorizedCapabilitySet {
	manifest := capabilitySkillManifestSeed(row).manifest
	capability := AuthorizedCapability{Manifest: manifest}
	return &AuthorizedCapabilitySet{ActorID: actor, AgentID: agent,
		byCapability: map[string]AuthorizedCapability{
			authorizedCapabilityKey(manifest.GetCapabilityId(), manifest.GetVersion()): capability,
		}}
}

func TestNativeSkillSelectionDoesNotRequireDerivedToolChannel(t *testing.T) {
	set := selectedNativeSkill(persistence.Skill{ID: "selected-skill", Name: "selected", Version: 1}, "actor", "agent")
	native := &model.ExecutionSelection{
		Kind: model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI, RecordId: "record", TargetId: "default",
	}
	if names := set.ToolNamesForSelection(native); len(names) != 0 {
		t.Fatalf("complete native package required a derived tool: %v", names)
	}
	if names := set.ToolNames(); !reflect.DeepEqual(names, []string{"skill_view"}) {
		t.Fatalf("HTTP Skill accessor disappeared: %v", names)
	}
	for _, name := range []string{"memory", "skill_view"} {
		manifest := &model.CapabilityManifest{
			CapabilityId: "tool:" + name, Version: "1", SourceInstanceId: name,
			SourceKind:     model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_BUILTIN_TOOL,
			ExecutionOwner: model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION,
		}
		set.byCapability[authorizedCapabilityKey(manifest.CapabilityId, manifest.Version)] = AuthorizedCapability{Manifest: manifest}
	}
	if names := set.ToolNamesForSelection(native); !reflect.DeepEqual(names, []string{"memory", "skill_view"}) {
		t.Fatalf("native selection dropped an actual tool manifest: %v", names)
	}
}

func TestNativeSkillResourceOwnerKeepsPinnedPackageAndRejectsMissingBytes(t *testing.T) {
	db, skills, _ := newSkillCapabilityTestServices(t)
	ctx := context.Background()
	created, _, err := skills.CreateSkill(ctx, "assistant", "Native package", "Full immutable revision",
		"# Version one\n", domain.TrustLevelCommunity,
		&model.SkillResourceInput{Path: "assets/icon.bin", Content: []byte{0, 255, 1},
			Kind:           model.SkillResourceKind_SKILL_RESOURCE_KIND_ASSET,
			ExecutionOwner: model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION},
		&model.SkillResourceInput{Path: "references/api.md", Content: []byte("original reference"),
			Kind:           model.SkillResourceKind_SKILL_RESOURCE_KIND_REFERENCE,
			ExecutionOwner: model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION},
		&model.SkillResourceInput{Path: "scripts/check.py", Content: []byte("import sys\nsys.stdout.write('original\\n')\n"),
			Kind:           model.SkillResourceKind_SKILL_RESOURCE_KIND_SCRIPT,
			ExecutionOwner: model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION})
	if err != nil {
		t.Fatal(err)
	}
	var row persistence.Skill
	if err := db.First(&row, "id = ?", created.SkillID).Error; err != nil {
		t.Fatal(err)
	}
	set := selectedNativeSkill(row, "ptid:person:test", "assistant")
	before, err := skills.PrepareNativeSkillPackages(ctx, set.ActorID, set.AgentID, set)
	if err != nil || len(before) != 1 || len(before[0].Files) != 4 {
		t.Fatalf("original package: %+v %v", before, err)
	}
	next := "# Version two\n"
	if _, _, err := skills.UpdateSkill(ctx, "assistant", created.SkillID, nil, nil, &next); err != nil {
		t.Fatal(err)
	}
	after, err := skills.PrepareNativeSkillPackages(ctx, set.ActorID, set.AgentID, set)
	if err != nil || !proto.Equal(before[0], after[0]) {
		t.Fatal("current revision replaced original pinned package", err)
	}
	foreign := *set
	foreign.ActorID = "ptid:person:other"
	if _, err := skills.PrepareNativeSkillPackages(ctx, foreign.ActorID, foreign.AgentID, &foreign); err == nil {
		t.Fatal("foreign Actor read the selected package")
	}
	if err := db.Model(&persistence.SkillResource{}).Where("skill_id = ? AND version = ? AND path = ?",
		created.SkillID, 1, "scripts/check.py").
		Update("execution_owner", model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY.String()).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := skills.PrepareNativeSkillPackages(ctx, set.ActorID, set.AgentID, set); err == nil {
		t.Fatal("client-only resource was silently omitted or read at Station")
	}
}

func assertNativeSkillPackageDelivery(t *testing.T, db *gorm.DB, runtime *ExternalRuntimeService, request ExternalRuntimeTurnRequest, receiptStates ...string) {
	t.Helper()
	bindNativeTestLocation(t, db, request)
	if err := db.AutoMigrate(&persistence.Agent{}, &persistence.Skill{}, &persistence.SkillVersion{},
		&persistence.SkillResource{}, &persistence.ImmutableContentBlob{}, &persistence.CapabilityManifest{},
		&persistence.AgentCapabilityBinding{}, &persistence.CapabilityBindingCommand{}, &persistence.CapabilityReadinessSnapshot{}); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.Agent{ID: request.AgentID, Name: "Native Agent", Version: 1,
		OwnerActorPTID: request.ActorPTID, Visibility: string(domain.AgentVisibilityPrivate),
		ThinkingMode: string(domain.ThinkingModeAuto)}).Error; err != nil {
		t.Fatal(err)
	}
	skills := NewSkillService(NewSkillsGuardService(), nil)
	authority := NewCapabilityAuthorityService(db)
	skills.SetCapabilityAuthority(authority)
	created, _, err := skills.CreateSkill(context.Background(), request.AgentID, "Native input", "Complete package",
		"---\nname: native-input\ndescription: Complete original package\n---\n# Original native rule\n", domain.TrustLevelCommunity,
		&model.SkillResourceInput{Path: "references/input.md", Content: []byte("original native reference"),
			Kind:           model.SkillResourceKind_SKILL_RESOURCE_KIND_REFERENCE,
			ExecutionOwner: model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION})
	if err != nil {
		t.Fatal(err)
	}
	var row persistence.Skill
	if err := db.First(&row, "id = ?", created.SkillID).Error; err != nil {
		t.Fatal(err)
	}
	binding, err := authority.UpsertBinding(context.Background(), request.ActorPTID,
		&model.UpsertAgentCapabilityBindingRequest{IdempotencyKey: "native-skill-binding",
			Binding: &model.AgentCapabilityBinding{AgentId: request.AgentID, CapabilityId: "skill:" + row.ID,
				CapabilityVersion: "1", ExpectedAgentVersion: 1, Enabled: true,
				ApprovalPolicy: model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO}})
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	snapshot := &model.CapabilityReadinessSnapshot{SnapshotId: "native-skill-readiness",
		Ptid: request.ActorPTID, AgentId: request.AgentID, CreatedAt: timestamppb.New(now),
		ExpiresAt: timestamppb.New(now.Add(time.Minute)),
		Capabilities: []*model.CapabilityReadiness{{CapabilityId: binding.CapabilityId,
			CapabilityVersion: binding.CapabilityVersion, BindingId: binding.BindingId, BindingRevision: binding.Revision,
			State: model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY}}}
	payload, _ := proto.Marshal(snapshot)
	if err := db.Create(&persistence.CapabilityReadinessSnapshot{SnapshotID: snapshot.SnapshotId,
		Ptid: request.ActorPTID, AgentID: request.AgentID, Payload: payload, PayloadHash: sha256Hex(string(payload)),
		CreatedAt: now, ExpiresAt: now.Add(time.Minute)}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&persistence.TurnAttempt{}).Where("id = ?", request.AttemptID).
		Update("readiness_snapshot_id", snapshot.SnapshotId).Error; err != nil {
		t.Fatal(err)
	}
	config := &TurnConfig{ActorID: request.ActorPTID, AgentID: request.AgentID, AttemptID: request.AttemptID,
		TurnID: request.TurnID}
	config.AuthorizedCapabilities, err = LoadAuthorizedCapabilitySet(context.Background(), db, config)
	if err != nil {
		t.Fatal(err)
	}
	turns := &TurnService{skillService: skills, externalRuntime: runtime}
	config.reviewRuntimeSnapshot = request.Snapshot
	assembly := &PromptAssemblyResult{}
	if err := turns.prepareExternalRuntimeExecutorInstructions(context.Background(), config, assembly); err != nil {
		t.Fatal(err)
	}
	if err := turns.prepareExternalRuntimeInputs(config, assembly); err != nil {
		t.Fatal(err)
	}
	if err := turns.prepareExternalRuntimeSkills(context.Background(), config, assembly); err != nil {
		t.Fatal(err)
	}
	ledger, err := buildContextLedger(config, request.TurnID, assembly, 0)
	if err != nil {
		t.Fatal(err)
	}
	if err := turns.persistContextLedger(context.Background(), ledger); err != nil {
		t.Fatal(err)
	}
	request.Skills = config.nativeSkills
	request.ContextInputs = config.nativeContexts
	request.BeforeLaunch = func(ctx context.Context) error { return turns.validateExternalRuntimeSkillAuthority(ctx, config) }
	var receipt string
	result, err := runtime.ExecuteTurn(context.Background(), request, func(_ context.Context, delta externalruntime.Delta) error {
		if delta.Type == "external_resource" {
			receipt = delta.Content
		}
		return nil
	})
	state := "loaded"
	if len(receiptStates) != 0 {
		state = receiptStates[0]
	}
	if err != nil || result == nil || !strings.Contains(receipt, created.SkillID) ||
		!strings.Contains(receipt, `"state":"`+state+`"`) {
		t.Fatalf("independent package consumption: %+v %v receipt=%s", result, err, receipt)
	}
	if state == "delivered" {
		binding := loadExternalRuntimeBinding(t, db, request.ConversationID)
		home := filepath.Join(runtime.cliExecutor.RuntimeBaseDir, "native-runtimes", binding.RuntimeHomeRef)
		body, bodyErr := os.ReadFile(filepath.Join(home, "skill-input"))
		reference, referenceErr := os.ReadFile(filepath.Join(home, "skill-reference"))
		if bodyErr != nil || referenceErr != nil ||
			!strings.Contains(string(body), "# Original native rule") || string(reference) != "original native reference" {
			t.Fatal("original builtin process did not read complete native package", bodyErr, referenceErr)
		}
	} else if !strings.Contains(result.Content, "# Original native rule") ||
		!strings.Contains(result.Content, "original native reference") {
		t.Fatal("original independent plugin did not consume complete package")
	}
	if err := db.Model(&persistence.AgentCapabilityBinding{}).Where("binding_id = ?", binding.BindingId).
		Update("enabled", false).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := runtime.ExecuteTurn(context.Background(), request, nil); err == nil {
		t.Fatal("native resource validation was not rechecked at actual launch")
	}
	if err := db.Model(&persistence.AgentCapabilityBinding{}).Where("binding_id = ?", binding.BindingId).
		Update("enabled", true).Error; err != nil {
		t.Fatal(err)
	}
	request.Skills = nil
	if _, err := runtime.ExecuteTurn(context.Background(), request, nil); err == nil {
		t.Fatal("frozen Skill selection was silently dropped")
	}
	request.Skills = config.nativeSkills
	request.Skills[0].Sha256 = strings.Repeat("a", 64)
	if _, err := runtime.ExecuteTurn(context.Background(), request, nil); err == nil {
		t.Fatal("forged Skill revision bypassed the original ledger")
	}
}
