package service

import (
	"context"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain/intervention"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
)

// seedModeProposal builds a MANUAL grantable proposal. File-family cases use
// the Station owner because the shared fixture lease advertises only
// filesystem.read and shell.execute; shell cases use the client owner.
func seedModeProposal(
	t *testing.T,
	fixture toolDispatchFixture,
	suffix, toolName, capabilityID, arguments string,
	owner model.ToolExecutionOwner,
) ToolBatchProposal {
	t.Helper()
	bindingID := "binding-" + suffix
	snapshotID := "readiness-" + suffix
	policy := model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL

	manifest := &persistence.CapabilityManifest{
		CapabilityID: capabilityID, Version: "1",
		SourceKind:       int32(model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_BUILTIN_TOOL),
		SourceInstanceID: toolName, DisplayMetadataJSON: "{}",
		InputSchemaRef: "schema://" + capabilityID + "/input", OutputSchemaRef: "schema://" + capabilityID + "/output",
		ExecutionOwner:           int32(owner),
		RequiredCapabilitiesJSON: "[]", RiskClass: "high",
		DefaultApprovalPolicy: int32(policy),
		SecretBoundary:        "station",
		Availability:          int32(model.CapabilityAvailability_CAPABILITY_AVAILABILITY_AVAILABLE),
		PayloadHash:           hashString("manifest-" + suffix), CreatedAt: fixture.now,
	}
	if owner == model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY {
		manifest.SecretBoundary = "client"
	}
	if err := fixture.db.Where("capability_id = ? AND version = ?", capabilityID, "1").
		FirstOrCreate(manifest).Error; err != nil {
		t.Fatalf("create manifest: %v", err)
	}
	binding := &persistence.AgentCapabilityBinding{
		BindingID: bindingID, Ptid: fixture.actorID, AgentID: "agent-1",
		CapabilityID: capabilityID, CapabilityVersion: "1",
		Enabled: true, ApprovalPolicy: int32(policy), AgentVersion: 1, Revision: 1, UpdatedAt: fixture.now,
	}
	if err := fixture.db.Create(binding).Error; err != nil {
		t.Fatalf("create binding: %v", err)
	}
	selectedSessionID := ""
	if owner == model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY {
		selectedSessionID = fixture.session.GetCapabilitySessionId()
	}
	snapshot := &model.CapabilityReadinessSnapshot{
		SnapshotId: snapshotID, Ptid: fixture.actorID, AgentId: binding.AgentID,
		SelectedClientSessionId: &selectedSessionID,
		Capabilities: []*model.CapabilityReadiness{{
			CapabilityId: capabilityID, CapabilityVersion: "1",
			BindingId: bindingID, BindingRevision: binding.Revision,
			State: model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY,
		}},
		CreatedAt: timestamppb.New(fixture.now), ExpiresAt: timestamppb.New(fixture.now.Add(time.Minute)),
	}
	payload, err := proto.MarshalOptions{Deterministic: true}.Marshal(snapshot)
	if err != nil {
		t.Fatalf("marshal snapshot: %v", err)
	}
	if err := fixture.db.Create(&persistence.CapabilityReadinessSnapshot{
		SnapshotID: snapshotID, Ptid: fixture.actorID, AgentID: binding.AgentID,
		Payload: payload, PayloadHash: hashBytes(payload), CreatedAt: fixture.now,
		ExpiresAt: fixture.now.Add(time.Minute),
	}).Error; err != nil {
		t.Fatalf("create snapshot: %v", err)
	}

	return ToolBatchProposal{
		ActorID: fixture.actorID, TurnID: "turn-" + suffix, AttemptID: "attempt-" + suffix,
		ToolBatchID: "batch-" + suffix, ConversationID: "conversation-1", AgentID: binding.AgentID,
		Provider: "provider-1", Model: "model-1",
		ThinkingMode: string(domain.ThinkingModeDisabled),
		MaxRetries:   3, ContextWindowSize: 128000,
		ClientCapabilitySessionID: selectedSessionID, ReadinessSnapshotID: snapshotID,
		WorkspaceRoot: "/srv/ws",
		Deadline:      fixture.now.Add(time.Minute),
		Calls: []AuthorizedToolProposal{{
			ToolCallID: "tool-call-" + suffix, ToolName: toolName,
			CapabilityID: capabilityID, SchemaVersion: "1",
			BindingID: bindingID, BindingRevision: binding.Revision,
			ExecutionOwner: owner, Arguments: []byte(arguments),
		}},
	}
}

// proposeOneModeCall runs the unique admission entry point for a single-call
// proposal and returns its decision.
func proposeOneModeCall(t *testing.T, fixture toolDispatchFixture, proposal ToolBatchProposal) ProposalDecision {
	t.Helper()
	decisions, err := fixture.service.ProposeAuthorizedBatch(context.Background(), proposal)
	if err != nil {
		t.Fatalf("ProposeAuthorizedBatch: %v", err)
	}
	if len(decisions) != 1 {
		t.Fatalf("want 1 decision, got %d: %+v", len(decisions), decisions)
	}
	return decisions[0]
}

func setFixtureBindingPolicy(
	t *testing.T,
	fixture toolDispatchFixture,
	bindingID string,
	policy model.CapabilityApprovalPolicy,
) {
	t.Helper()
	if err := fixture.db.Model(&persistence.AgentCapabilityBinding{}).
		Where("binding_id = ?", bindingID).
		Update("approval_policy", int32(policy)).Error; err != nil {
		t.Fatalf("update binding policy: %v", err)
	}
}

func TestPermissionModeAcceptEditsAutoApprovesManualWrite(t *testing.T) {
	fixture := newToolDispatchFixture(t)
	proposal := seedModeProposal(t, fixture, "mode-accept-1",
		"local_file_write", "filesystem.write",
		`{"path":"/srv/ws/a.ts","content":"x"}`,
		model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION)
	proposal.PermissionMode = string(intervention.ModeAcceptEdits)

	decision := proposeOneModeCall(t, fixture, proposal)

	if decision.Status != persistence.ToolCallStatusApproved {
		t.Fatalf("want approved, got %+v", decision)
	}
	if decision.Reason != "permission_mode_accept_edits" {
		t.Fatalf("mode allow reason = %q, want permission_mode_accept_edits", decision.Reason)
	}
	if grants := countGrants(t, fixture, fixture.actorID, "/srv/ws"); grants != 0 {
		t.Fatalf("mode allow must not create grants, got %d", grants)
	}
}

func TestPermissionModeCallOverridesBatchAndLegacyDefault(t *testing.T) {
	t.Run("call mode overrides batch ask", func(t *testing.T) {
		fixture := newToolDispatchFixture(t)
		proposal := seedModeProposal(t, fixture, "mode-override-1",
			"local_file_write", "filesystem.write",
			`{"path":"/srv/ws/a.ts","content":"x"}`,
			model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION)
		proposal.PermissionMode = string(intervention.ModeAsk)
		proposal.Calls[0].PermissionMode = string(intervention.ModeAcceptEdits)

		decision := proposeOneModeCall(t, fixture, proposal)
		if decision.Status != persistence.ToolCallStatusApproved ||
			decision.Reason != "permission_mode_accept_edits" {
			t.Fatalf("call-level mode should win: %+v", decision)
		}
	})

	t.Run("batch mode applies when call omits it", func(t *testing.T) {
		fixture := newToolDispatchFixture(t)
		proposal := seedModeProposal(t, fixture, "mode-batch-1",
			"local_file_edit", "filesystem.edit",
			`{"path":"/srv/ws/a.ts","old_string":"a","new_string":"b"}`,
			model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION)
		proposal.PermissionMode = string(intervention.ModeAcceptEdits)

		decision := proposeOneModeCall(t, fixture, proposal)
		if decision.Status != persistence.ToolCallStatusApproved {
			t.Fatalf("batch mode should admit edit, got %+v", decision)
		}
	})
}

func TestPermissionModeDestructiveWaitsUnderRelaxedModes(t *testing.T) {
	for _, mode := range []intervention.Mode{
		intervention.ModeAcceptEdits,
		intervention.ModeTrustedWorkspace,
	} {
		t.Run(string(mode), func(t *testing.T) {
			fixture := newToolDispatchFixture(t)
			proposal := seedModeProposal(t, fixture, "mode-destruct-"+string(mode),
				"local_file_delete", "filesystem.delete",
				`{"path":"/srv/ws/a.ts"}`,
				model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION)
			proposal.PermissionMode = string(mode)

			decision := proposeOneModeCall(t, fixture, proposal)
			if decision.Status != persistence.ToolCallStatusWaitingApproval {
				t.Fatalf("destructive call must wait, got %+v", decision)
			}
			if decision.Reason != "permission_mode_destructive_ask" {
				t.Fatalf("reason = %q, want destructive ask", decision.Reason)
			}
		})
	}
}

func TestPlanModeDeniesAutoBindingWrite(t *testing.T) {
	fixture := newToolDispatchFixture(t)
	proposal := seedModeProposal(t, fixture, "mode-plan-1",
		"local_file_write", "filesystem.write",
		`{"path":"/srv/ws/a.ts","content":"x"}`,
		model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION)
	setFixtureBindingPolicy(t, fixture, "binding-mode-plan-1",
		model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO)
	proposal.PermissionMode = string(intervention.ModePlan)

	decision := proposeOneModeCall(t, fixture, proposal)
	if decision.Status != persistence.ToolCallStatusDenied {
		t.Fatalf("PLAN must deny even AUTO binding, got %+v", decision)
	}
	if decision.Reason != "permission_mode_plan_write_denied" {
		t.Fatalf("reason = %q", decision.Reason)
	}
}

func TestTrustedModeShellStillAsksWithoutStationAllowlist(t *testing.T) {
	fixture := newToolDispatchFixture(t)
	proposal := seedModeProposal(t, fixture, "mode-shell-1",
		"local_shell_exec", "shell.execute",
		`{"command":"pnpm","args":["test"]}`,
		model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY)
	proposal.PermissionMode = string(intervention.ModeTrustedWorkspace)

	decision := proposeOneModeCall(t, fixture, proposal)
	if decision.Status != persistence.ToolCallStatusWaitingApproval {
		t.Fatalf("non-allowlisted shell must wait, got %+v", decision)
	}
	if decision.Reason != "permission_mode_ask" {
		t.Fatalf("reason = %q, want permission_mode_ask", decision.Reason)
	}
}

func TestExplicitDenyBindingNeverRelaxedByMode(t *testing.T) {
	fixture := newToolDispatchFixture(t)
	proposal := seedModeProposal(t, fixture, "mode-deny-1",
		"local_file_write", "filesystem.write",
		`{"path":"/srv/ws/a.ts","content":"x"}`,
		model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION)
	setFixtureBindingPolicy(t, fixture, "binding-mode-deny-1",
		model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_DENY)
	proposal.PermissionMode = string(intervention.ModeTrustedWorkspace)

	decision := proposeOneModeCall(t, fixture, proposal)
	if decision.Status != persistence.ToolCallStatusDenied ||
		decision.Reason != "denied_by_policy" {
		t.Fatalf("binding DENY must win over mode, got %+v", decision)
	}
}

func TestBlacklistDeniedUnderTrustedMode(t *testing.T) {
	fixture := newToolDispatchFixture(t)
	proposal := seedModeProposal(t, fixture, "mode-blacklist-1",
		"local_shell_exec", "shell.execute",
		`{"command":"rm -rf /"}`,
		model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY)
	proposal.PermissionMode = string(intervention.ModeTrustedWorkspace)

	decision := proposeOneModeCall(t, fixture, proposal)
	if decision.Status != persistence.ToolCallStatusDenied {
		t.Fatalf("blacklist must deny, got %+v", decision)
	}
	if decision.Reason != "security_blacklist" {
		t.Fatalf("reason = %q", decision.Reason)
	}
}

func TestLegacyEmptyModeKeepsManualWait(t *testing.T) {
	fixture := newToolDispatchFixture(t)
	proposal := seedModeProposal(t, fixture, "mode-legacy-1",
		"local_file_write", "filesystem.write",
		`{"path":"/srv/ws/a.ts","content":"x"}`,
		model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION)
	// PermissionMode intentionally empty: old client behavior.

	decision := proposeOneModeCall(t, fixture, proposal)
	if decision.Status != persistence.ToolCallStatusWaitingApproval {
		t.Fatalf("legacy MANUAL must still wait, got %+v", decision)
	}
	if decision.Reason != "requires_manual_approval" {
		t.Fatalf("legacy reason = %q", decision.Reason)
	}
}
