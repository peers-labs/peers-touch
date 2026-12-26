package service

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain/intervention"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/gorm"
)

// seedGrantProposal creates a MANUAL client-capability proposal for a
// grantable local tool (filesystem/shell families). The fixture lease already
// advertises filesystem.read and shell.execute.
func seedGrantProposal(
	t *testing.T,
	fixture toolDispatchFixture,
	suffix, toolName, capabilityID, arguments string,
) ToolBatchProposal {
	t.Helper()
	bindingID := "binding-" + suffix
	snapshotID := "readiness-" + suffix
	executionOwner := model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY
	policy := model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL

	manifest := &persistence.CapabilityManifest{
		CapabilityID: capabilityID, Version: "1",
		SourceKind:       int32(model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_BUILTIN_TOOL),
		SourceInstanceID: toolName, DisplayMetadataJSON: "{}",
		InputSchemaRef: "schema://" + capabilityID + "/input", OutputSchemaRef: "schema://" + capabilityID + "/output",
		ExecutionOwner:           int32(executionOwner),
		RequiredCapabilitiesJSON: "[]", RiskClass: "high",
		DefaultApprovalPolicy: int32(policy),
		SecretBoundary:        "client", Availability: int32(model.CapabilityAvailability_CAPABILITY_AVAILABILITY_AVAILABLE),
		PayloadHash: hashString("manifest-" + suffix), CreatedAt: fixture.now,
	}
	// Multiple proposals in one fixture share the same capability manifest;
	// the manifest unique key is (capability_id, version).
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
	selectedSessionID := fixture.session.GetCapabilitySessionId()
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
		// Host-known fence; model cwd arguments are ignored for root.
		WorkspaceRoot: "/srv/ws",
		Deadline:      fixture.now.Add(time.Minute),
		Calls: []AuthorizedToolProposal{{
			ToolCallID: "tool-call-" + suffix, ToolName: toolName,
			CapabilityID: capabilityID, SchemaVersion: "1",
			BindingID: bindingID, BindingRevision: binding.Revision,
			ExecutionOwner: executionOwner, Arguments: []byte(arguments),
		}},
	}
}

func approveGrantDecision(
	t *testing.T,
	fixture toolDispatchFixture,
	decision ProposalDecision,
	toolCallID, decisionID, idempotencyKey, scope string,
) *model.SubmitToolApprovalDecisionResponse {
	t.Helper()
	request := &model.SubmitToolApprovalDecisionRequest{
		ApprovalId:       decision.ApprovalID,
		ToolCallId:       toolCallID,
		DecisionId:       decisionID,
		ExpectedRevision: decision.DecisionRevision,
		Approved:         true,
		IdempotencyKey:   idempotencyKey,
		GrantScope:       scope,
	}
	request.PayloadHash = decisionPayloadHash(request)
	response, err := fixture.service.SubmitDecision(context.Background(), fixture.actorID, request)
	if err != nil {
		t.Fatalf("submit SESSION decision: %v", err)
	}
	if !response.GetAccepted() || !response.GetApproved() {
		t.Fatalf("decision not accepted: %+v", response)
	}
	return response
}

func countGrants(t *testing.T, fixture toolDispatchFixture, actor, root string) int64 {
	t.Helper()
	var rows []persistence.AgentToolGrant
	if err := fixture.db.Where("actor_id = ? AND root = ? AND status = ?",
		actor, root, persistence.ToolGrantStatusActive).Find(&rows).Error; err != nil {
		t.Fatalf("query grants: %v", err)
	}
	return int64(len(rows))
}

func TestGrantWriteAndAdmissionShellLoop(t *testing.T) {
	fixture := newToolDispatchFixture(t)

	// First call waits for a human; approving SESSION writes the grant.
	first := seedGrantProposal(t, fixture, "shell-1", "local_shell_exec", "shell.execute",
		`{"cwd":"/srv/ws","command":"pnpm","args":["vitest","run","foo"]}`)
	decisions, err := fixture.service.ProposeAuthorizedBatch(context.Background(), first)
	if err != nil {
		t.Fatalf("propose first: %v", err)
	}
	if len(decisions) != 1 || decisions[0].Status != persistence.ToolCallStatusWaitingApproval {
		t.Fatalf("first call should wait, got %+v", decisions)
	}
	approveGrantDecision(t, fixture, decisions[0], first.Calls[0].ToolCallID,
		"decision-shell-1", "idem-shell-1", "SESSION")

	var grants []persistence.AgentToolGrant
	if err := fixture.db.Where("actor_id = ?", fixture.actorID).Find(&grants).Error; err != nil {
		t.Fatalf("load grants: %v", err)
	}
	if len(grants) != 1 {
		t.Fatalf("want 1 grant row, got %d", len(grants))
	}
	g := grants[0]
	if g.Root != "/srv/ws" || g.Family != "shell" || g.Scope != "SESSION" ||
		g.Capability != "local_shell_exec" || g.Status != persistence.ToolGrantStatusActive {
		t.Fatalf("unexpected grant row: %+v", g)
	}
	if g.Fingerprint != "pnpm vitest run foo" {
		t.Fatalf("fingerprint = %q", g.Fingerprint)
	}
	if g.SourceRequestID != "decision-shell-1" || g.DeviceID != fixture.deviceID ||
		g.Reason == "" || containsSensitiveArgs(g.Reason) {
		t.Fatalf("grant evidence/device/reason invalid: %+v", g)
	}
	if g.ConversationID == nil || *g.ConversationID != "conversation-1" {
		t.Fatalf("SESSION grant must bind conversation-1, got %+v", g.ConversationID)
	}

	// Same argv (with volatile env prefix) is auto-admitted by the grant.
	second := seedGrantProposal(t, fixture, "shell-2", "local_shell_exec", "shell.execute",
		`{"cwd":"/srv/ws","command":"CI=true pnpm","args":["vitest","run","foo"]}`)
	decisions2, err := fixture.service.ProposeAuthorizedBatch(context.Background(), second)
	if err != nil {
		t.Fatalf("propose second: %v", err)
	}
	if len(decisions2) != 1 || decisions2[0].Reason != "grant_match" ||
		(decisions2[0].Status != persistence.ToolCallStatusApproved &&
			decisions2[0].Status != persistence.ToolCallStatusDispatchCommitted) {
		t.Fatalf("same argv should grant-match and dispatch, got %+v", decisions2)
	}

	// Different argv must ask again; no new grant row is created by admission.
	third := seedGrantProposal(t, fixture, "shell-3", "local_shell_exec", "shell.execute",
		`{"cwd":"/srv/ws","command":"pnpm","args":["vitest","run","bar"]}`)
	decisions3, err := fixture.service.ProposeAuthorizedBatch(context.Background(), third)
	if err != nil {
		t.Fatalf("propose third: %v", err)
	}
	if len(decisions3) != 1 || decisions3[0].Status != persistence.ToolCallStatusWaitingApproval {
		t.Fatalf("changed argv must wait, got %+v", decisions3)
	}
	if n := countGrants(t, fixture, fixture.actorID, "/srv/ws"); n != 1 {
		t.Fatalf("admission must not write grants, rows=%d", n)
	}

	// A different HOST-known canonical root does not match the stored grant.
	// The model cwd alone can never change the fence.
	otherRoot := seedGrantProposal(t, fixture, "shell-4", "local_shell_exec", "shell.execute",
		`{"cwd":"/srv/other","command":"pnpm","args":["vitest","run","foo"]}`)
	otherRoot.WorkspaceRoot = "/srv/other"
	decisions4, err := fixture.service.ProposeAuthorizedBatch(context.Background(), otherRoot)
	if err != nil {
		t.Fatalf("propose other root: %v", err)
	}
	if len(decisions4) != 1 || decisions4[0].Status != persistence.ToolCallStatusWaitingApproval {
		t.Fatalf("cross-root call must wait, got %+v", decisions4)
	}
}

func containsSensitiveArgs(reason string) bool {
	for _, token := range []string{"vitest", "foo", "/srv/ws", "rm"} {
		if strings.Contains(reason, token) {
			return true
		}
	}
	return false
}

func TestGrantOnceDoesNotPersist(t *testing.T) {
	fixture := newToolDispatchFixture(t)
	first := seedGrantProposal(t, fixture, "once-1", "local_shell_exec", "shell.execute",
		`{"cwd":"/srv/ws","command":"pnpm","args":["test"]}`)
	decisions, err := fixture.service.ProposeAuthorizedBatch(context.Background(), first)
	if err != nil {
		t.Fatalf("propose: %v", err)
	}
	approveGrantDecision(t, fixture, decisions[0], first.Calls[0].ToolCallID,
		"decision-once-1", "idem-once-1", "ONCE")
	if n := countGrants(t, fixture, fixture.actorID, "/srv/ws"); n != 0 {
		t.Fatalf("ONCE must not write grants, rows=%d", n)
	}

	// Empty scope is legacy ONCE too.
	second := seedGrantProposal(t, fixture, "once-2", "local_shell_exec", "shell.execute",
		`{"cwd":"/srv/ws","command":"pnpm","args":["test"]}`)
	decisions2, err := fixture.service.ProposeAuthorizedBatch(context.Background(), second)
	if err != nil {
		t.Fatalf("propose second: %v", err)
	}
	if decisions2[0].Status != persistence.ToolCallStatusWaitingApproval {
		t.Fatalf("ONCE must not authorize later calls, got %+v", decisions2[0])
	}
}

func TestGrantBlacklistAndOutOfRootNeverWrittenOrMatched(t *testing.T) {
	fixture := newToolDispatchFixture(t)

	// Blacklisted command: explicit SESSION approval still settles the one
	// call, but no grant row is written.
	bl := seedGrantProposal(t, fixture, "bl-1", "local_shell_exec", "shell.execute",
		`{"cwd":"/srv/ws","command":"rm","args":["-rf","/"]}`)
	decisions, err := fixture.service.ProposeAuthorizedBatch(context.Background(), bl)
	if err != nil {
		t.Fatalf("propose blacklist: %v", err)
	}
	approveGrantDecision(t, fixture, decisions[0], bl.Calls[0].ToolCallID,
		"decision-bl-1", "idem-bl-1", "SESSION")
	if n := countGrants(t, fixture, fixture.actorID, "/srv/ws"); n != 0 {
		t.Fatalf("blacklist must not write grants, rows=%d", n)
	}

	// Out-of-root file read: no grant either.
	esc := seedGrantProposal(t, fixture, "oor-1", "local_file_read", "filesystem.read",
		`{"cwd":"/srv/ws","path":"/etc/hostname"}`)
	escDecisions, err := fixture.service.ProposeAuthorizedBatch(context.Background(), esc)
	if err != nil {
		t.Fatalf("propose out-of-root: %v", err)
	}
	approveGrantDecision(t, fixture, escDecisions[0], esc.Calls[0].ToolCallID,
		"decision-oor-1", "idem-oor-1", "SESSION")
	if n := countGrants(t, fixture, fixture.actorID, "/srv/ws"); n != 0 {
		t.Fatalf("out-of-root must not write grants, rows=%d", n)
	}

	// Even a broad WORKSPACE grant cannot cover an out-of-root call.
	store := persistence.NewToolGrantStore(fixture.db)
	rootReq := intervention.Request{
		Family: "file", Body: intervention.BodyWrite, Capability: "local_file_write",
		Root: "/srv/ws", Path: "/srv/ws/x.ts", Risk: intervention.RiskNormal,
	}
	if _, err := store.Put(fixture.actorID, fixture.deviceID, "seed-root", "", "", "",
		intervention.BuildGrant(rootReq, intervention.ScopeWorkspace), nil); err != nil {
		t.Fatalf("seed grant: %v", err)
	}
	esc2 := seedGrantProposal(t, fixture, "oor-2", "local_file_read", "filesystem.read",
		`{"cwd":"/srv/ws","path":"/etc/hostname"}`)
	esc2Decisions, err := fixture.service.ProposeAuthorizedBatch(context.Background(), esc2)
	if err != nil {
		t.Fatalf("propose escaped second: %v", err)
	}
	if esc2Decisions[0].Status != persistence.ToolCallStatusWaitingApproval {
		t.Fatalf("out-of-root call must not be grant-covered, got %+v", esc2Decisions[0])
	}
}

func TestGrantFileSessionPrefixScoped(t *testing.T) {
	fixture := newToolDispatchFixture(t)
	first := seedGrantProposal(t, fixture, "file-1", "local_file_read", "filesystem.read",
		`{"cwd":"/srv/ws","path":"src/a.ts"}`)
	decisions, err := fixture.service.ProposeAuthorizedBatch(context.Background(), first)
	if err != nil {
		t.Fatalf("propose file: %v", err)
	}
	approveGrantDecision(t, fixture, decisions[0], first.Calls[0].ToolCallID,
		"decision-file-1", "idem-file-1", "SESSION")

	// Same directory: SESSION prefix covers sibling files.
	sameDir := seedGrantProposal(t, fixture, "file-2", "local_file_read", "filesystem.read",
		`{"cwd":"/srv/ws","path":"src/b.ts"}`)
	got, err := fixture.service.ProposeAuthorizedBatch(context.Background(), sameDir)
	if err != nil {
		t.Fatalf("propose sibling: %v", err)
	}
	if got[0].Reason != "grant_match" ||
		(got[0].Status != persistence.ToolCallStatusApproved &&
			got[0].Status != persistence.ToolCallStatusDispatchCommitted) {
		t.Fatalf("same-dir sibling should match, got %+v", got[0])
	}

	// Different directory under the same root does not match a SESSION prefix.
	otherDir := seedGrantProposal(t, fixture, "file-3", "local_file_read", "filesystem.read",
		`{"cwd":"/srv/ws","path":"docs/c.md"}`)
	got2, err := fixture.service.ProposeAuthorizedBatch(context.Background(), otherDir)
	if err != nil {
		t.Fatalf("propose other dir: %v", err)
	}
	if got2[0].Status != persistence.ToolCallStatusWaitingApproval {
		t.Fatalf("different directory must wait, got %+v", got2[0])
	}
}

func TestGrantWriteFailureRollsBackDecision(t *testing.T) {
	fixture := newToolDispatchFixture(t)
	first := seedGrantProposal(t, fixture, "fail-1", "local_shell_exec", "shell.execute",
		`{"cwd":"/srv/ws","command":"pnpm","args":["test"]}`)
	decisions, err := fixture.service.ProposeAuthorizedBatch(context.Background(), first)
	if err != nil {
		t.Fatalf("propose: %v", err)
	}
	// Simulate a persistence failure inside the decision transaction.
	if err := fixture.db.Migrator().DropTable("agent_tool_grants"); err != nil {
		t.Fatalf("drop grants table: %v", err)
	}
	request := &model.SubmitToolApprovalDecisionRequest{
		ApprovalId:       decisions[0].ApprovalID,
		ToolCallId:       first.Calls[0].ToolCallID,
		DecisionId:       "decision-fail-1",
		ExpectedRevision: decisions[0].DecisionRevision,
		Approved:         true,
		IdempotencyKey:   "idem-fail-1",
		GrantScope:       "SESSION",
	}
	request.PayloadHash = decisionPayloadHash(request)
	if _, err := fixture.service.SubmitDecision(context.Background(), fixture.actorID, request); err == nil {
		t.Fatal("grant write failure must fail the decision transaction")
	}
	var call persistence.ToolCall
	if err := fixture.db.Where("tool_call_id = ?", first.Calls[0].ToolCallID).First(&call).Error; err != nil {
		t.Fatalf("reload call: %v", err)
	}
	if call.Status != persistence.ToolCallStatusWaitingApproval || call.Approved {
		t.Fatalf("rolled-back decision must leave call waiting, got %+v", call)
	}
}

// seedHostRootBatch simulates a proposal whose host-known workspace root was
// persisted on the tool batch. The root never originates from model args.
func seedHostRootBatch(t *testing.T, fixture toolDispatchFixture, batchID, conversationID, root string) {
	t.Helper()
	batch := &persistence.ToolBatch{
		ID: batchID, ActorID: fixture.actorID, ConversationID: conversationID,
		AgentID: "agent-1", WorkspaceRoot: root,
	}
	if err := fixture.db.Create(batch).Error; err != nil {
		t.Fatalf("seed tool batch root: %v", err)
	}
}

func TestPersistApprovalGrantTxUsesCallDeviceAndEmptyDevice(t *testing.T) {
	fixture := newToolDispatchFixture(t)
	now := fixture.now
	request := &model.SubmitToolApprovalDecisionRequest{
		DecisionId: "decision-direct-1", Approved: true, GrantScope: "SESSION",
	}
	seedHostRootBatch(t, fixture, "batch-direct", "conversation-direct", "/srv/ws")
	call := &persistence.ToolCall{
		ToolCallID: "call-direct-1", ToolName: "local_file_write",
		CapabilityID: "filesystem.write", TargetDeviceID: "",
		ToolBatchID:      "batch-direct",
		ConversationID:   "conversation-direct",
		BoundedArguments: []byte(`{"cwd":"/srv/ws","path":"a.ts"}`),
	}
	if err := fixture.db.Transaction(func(tx *gorm.DB) error {
		return persistApprovalGrantTx(tx, fixture.actorID, call, request, now)
	}); err != nil {
		t.Fatalf("persist grant: %v", err)
	}
	rows, err := persistence.NewToolGrantStore(fixture.db).
		ActiveForRoot(fixture.actorID, "/srv/ws", "conversation-direct", now)
	if err != nil || len(rows) != 1 {
		t.Fatalf("active rows=%d err=%v", len(rows), err)
	}
	if rows[0].DeviceID != "" {
		t.Fatalf("missing device must persist empty string, got %q", rows[0].DeviceID)
	}
	if rows[0].ConversationID == nil || *rows[0].ConversationID != "conversation-direct" {
		t.Fatalf("SESSION grant must bind the call conversation, got %+v", rows[0].ConversationID)
	}
}

func TestPersistApprovalWorkspaceGrantPrefixIsRoot(t *testing.T) {
	fixture := newToolDispatchFixture(t)
	request := &model.SubmitToolApprovalDecisionRequest{
		DecisionId: "decision-ws-1", Approved: true, GrantScope: "WORKSPACE",
	}
	seedHostRootBatch(t, fixture, "batch-ws", "conversation-ws", "/srv/ws")
	call := &persistence.ToolCall{
		ToolCallID: "call-ws-1", ToolName: "local_file_write",
		CapabilityID: "filesystem.write", TargetDeviceID: "device-xyz",
		ToolBatchID:      "batch-ws",
		ConversationID:   "conversation-ws",
		BoundedArguments: []byte(`{"cwd":"/srv/ws","path":"src/a.ts"}`),
	}
	if err := fixture.db.Transaction(func(tx *gorm.DB) error {
		return persistApprovalGrantTx(tx, fixture.actorID, call, request, fixture.now)
	}); err != nil {
		t.Fatalf("persist workspace grant: %v", err)
	}
	// WORKSPACE grants remain unbound: an empty conversation still loads them.
	rows, err := persistence.NewToolGrantStore(fixture.db).
		ActiveForRoot(fixture.actorID, "/srv/ws", "", fixture.now)
	if err != nil || len(rows) != 1 {
		t.Fatalf("active rows=%d err=%v", len(rows), err)
	}
	row := rows[0]
	if row.Scope != "WORKSPACE" || row.Prefix != "/srv/ws" || row.Family != "file" {
		t.Fatalf("workspace grant should prefix the canonical root, got %+v", row)
	}
	if row.ConversationID != nil {
		t.Fatalf("WORKSPACE grant must not bind a conversation, got %+v", row.ConversationID)
	}
}

// TestGrantWithoutHostRootFailsClosed covers §3.6.2: a model-supplied cwd must
// neither anchor a durable grant nor let an existing grant auto-admit when
// the host never reported a root. The human one-call approval still commits.
func TestGrantWithoutHostRootFailsClosed(t *testing.T) {
	fixture := newToolDispatchFixture(t)

	// First proposal has no host root but a malicious/conflicting model cwd.
	first := seedGrantProposal(t, fixture, "nohost-1", "local_shell_exec", "shell.execute",
		`{"cwd":"/etc/evil-root","command":"pnpm","args":["test"]}`)
	first.WorkspaceRoot = ""
	decisions, err := fixture.service.ProposeAuthorizedBatch(context.Background(), first)
	if err != nil {
		t.Fatalf("propose without host root: %v", err)
	}
	if len(decisions) != 1 || decisions[0].Status != persistence.ToolCallStatusWaitingApproval {
		t.Fatalf("missing host root must wait for manual approval, got %+v", decisions)
	}
	approveGrantDecision(t, fixture, decisions[0], first.Calls[0].ToolCallID,
		"decision-nohost-1", "idem-nohost-1", "SESSION")

	// Approval itself commits; remember must not have written a grant.
	var call persistence.ToolCall
	if err := fixture.db.Where("tool_call_id = ?", first.Calls[0].ToolCallID).First(&call).Error; err != nil {
		t.Fatalf("reload call: %v", err)
	}
	if !call.Approved || call.Status != persistence.ToolCallStatusApproved &&
		call.Status != persistence.ToolCallStatusDispatchCommitted {
		t.Fatalf("one-call approval must persist without a grant, got %+v", call)
	}
	if n := countGrants(t, fixture, fixture.actorID, "/etc/evil-root"); n != 0 {
		t.Fatalf("model cwd must never create a grant, rows=%d", n)
	}
	if n := countGrants(t, fixture, fixture.actorID, "/srv/ws"); n != 0 {
		t.Fatalf("no host root must create no grant, rows=%d", n)
	}

	// A second identical call still asks: admission mapping fails closed.
	second := seedGrantProposal(t, fixture, "nohost-2", "local_shell_exec", "shell.execute",
		`{"cwd":"/etc/evil-root","command":"pnpm","args":["test"]}`)
	second.WorkspaceRoot = ""
	decisions2, err := fixture.service.ProposeAuthorizedBatch(context.Background(), second)
	if err != nil {
		t.Fatalf("propose second without host root: %v", err)
	}
	if len(decisions2) != 1 || decisions2[0].Status != persistence.ToolCallStatusWaitingApproval {
		t.Fatalf("call without host root must not be grant-covered, got %+v", decisions2)
	}
}
