package service

import (
	"context"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"google.golang.org/protobuf/proto"
)

func hookToolAdmissionFixture(t *testing.T, policy model.CapabilityApprovalPolicy, events ...string) (
	*TurnService, *TurnConfig, toolDispatchFixture, ToolBatchProposal,
) {
	t.Helper()
	s, config, db := setupPinnedProviderExecution(t, "hook_tool_"+strings.ReplaceAll(t.Name(), "/", "_"))
	if err := db.AutoMigrate(&persistence.CapabilityManifest{}, &persistence.AgentCapabilityBinding{},
		&persistence.CapabilityReadinessSnapshot{}, &persistence.ToolResult{}, &persistence.ToolContinuation{},
		&persistence.ToolReceiptAttempt{}, &persistence.ToolDispatchOutbox{}, &persistence.ToolDecisionCommand{},
		&persistence.ClientCapabilityLease{}, &persistence.ReceiptRecoveryCredential{}); err != nil {
		t.Fatal(err)
	}
	f := toolDispatchFixture{db: db, actorID: config.ActorID, service: NewToolDispatchService(), now: time.Now().UTC()}
	proposal := f.authorizedProposalForOwner(t, "hook", policy,
		model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY, true,
		model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION)
	proposal.TurnID, proposal.AttemptID = config.TurnID, config.AttemptID
	proposal.Provider, proposal.Model = config.Provider, config.Model
	proposal.Iteration = 1
	call := proposal.Calls[0]
	tool := AuthorizedCapability{
		Manifest: &model.CapabilityManifest{CapabilityId: call.CapabilityID, Version: call.SchemaVersion,
			SourceKind:       model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_BUILTIN_TOOL,
			SourceInstanceId: call.ToolName, ExecutionOwner: call.ExecutionOwner, RiskClass: "read"},
		Binding: &model.AgentCapabilityBinding{BindingId: call.BindingID, Revision: call.BindingRevision,
			Ptid: config.ActorID, AgentId: config.AgentID, CapabilityId: call.CapabilityID,
			CapabilityVersion: call.SchemaVersion, Enabled: true, ApprovalPolicy: policy},
	}
	config.AuthorizedCapabilities = &AuthorizedCapabilitySet{SnapshotID: proposal.ReadinessSnapshotID,
		ActorID: config.ActorID, AgentID: config.AgentID,
		byCapability: map[string]AuthorizedCapability{authorizedCapabilityKey(call.CapabilityID, call.SchemaVersion): tool},
		bySource:     map[string]AuthorizedCapability{authorizedSourceKey(tool.Manifest.SourceKind, call.ToolName): tool}}
	if err := s.validatePinnedRuntimeAuthority(context.Background(), config); err != nil {
		t.Fatal(err)
	}
	var rules []*model.AgentHookRule
	for _, event := range events {
		rules = append(rules, lifecycleModelHook(config, event))
	}
	pinLifecycleHookRules(t, s, config, db, rules...)
	config.RuntimeCapabilities = proto.Clone(config.reviewRuntimeSnapshot.Capabilities).(*model.RuntimeCapabilitySnapshot)
	s.toolDispatch, s.compression = f.service, NewCompressionService()
	s.providerService = NewProviderService(nil)
	s.providerService.SetAdmissionResolver(s.admissionResolver)
	return s, config, f, proposal
}

func TestAgentHookPreToolRefusalReturnsOriginalResultWithoutLiveAuthorityOrApproval(t *testing.T) {
	s, config, f, proposal := hookToolAdmissionFixture(t,
		model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL, "PreToolUse", "PermissionRequest")
	var calls atomic.Int32
	lifecycleModelEndpoint(t, f.db, config, func() string {
		calls.Add(1)
		// The real remote judgement can acquire another DB connection: the
		// ToolDispatch transaction/Turn execution lock is not held here.
		if err := f.db.Model(&persistence.AgentCapabilityBinding{}).
			Where("binding_id = ?", proposal.Calls[0].BindingID).Update("enabled", false).Error; err != nil {
			t.Error(err)
		}
		return `{"decision":"deny","reason":"do not read this target","additionalContext":"choose another approach"}`
	})
	response := "checking"
	trace := &domain.TurnTrace{TurnID: config.TurnID}
	input := []ProviderToolCall{{ID: "vendor-id", Name: proposal.Calls[0].ToolName, Arguments: string(proposal.Calls[0].Arguments)}}
	for replay := 0; replay < 2; replay++ {
		iterations, paused, err := s.processToolCalls(context.Background(), config, config.TurnID, trace,
			"instructions", nil, &response, input, 0)
		if err != nil || !paused || iterations != 1 {
			t.Fatal("refusal did not use the original batch lifecycle", iterations, paused, err)
		}
	}
	var row persistence.ToolCall
	if err := f.db.First(&row).Error; err != nil || row.Status != persistence.ToolCallStatusDenied ||
		row.ExecutionAttemptCount != 0 || row.ApprovalID != "" || !row.ResultPersisted ||
		row.ErrorCode != agentHookToolDeniedCode || row.ToolCallID == "vendor-id" {
		t.Fatal("refusal acquired execution or lost original durable identity", row, err)
	}
	var batch persistence.ToolBatch
	if err := f.db.First(&batch).Error; err != nil || batch.Status != persistence.ToolBatchStatusReadyForContinuation ||
		batch.AppliedCallCount != 0 || batch.TerminalCallCount != 1 {
		t.Fatal("refusal was misreported as execution or blocked the original loop", batch, err)
	}
	continuation, results, err := f.service.AwaitAndClaimBatchContinuation(context.Background(), batch.ID, defaultToolDeadline)
	if err != nil || continuation == nil || len(results) != 1 ||
		results[0].ToolCallID != row.ToolCallID || results[0].Status != persistence.ToolReceiptStatusDenied ||
		!strings.Contains(string(results[0].BoundedResult), "do not read this target") {
		t.Fatal("original consumer did not receive exact unexecuted feedback", continuation, results, err)
	}
	var runs, messages, queue int64
	f.db.Model(&persistence.AgentHookRun{}).Count(&runs)
	f.db.Model(&persistence.AgentMessage{}).Count(&messages)
	f.db.Model(&persistence.ToolContinuation{}).Count(&queue)
	if calls.Load() != 1 || runs != 1 || messages != 2 || queue != 1 {
		t.Fatal("replay re-judged, repeated projection or created another queue", calls.Load(), runs, messages, queue)
	}
}

func TestAgentHookMixedBatchRetainsAllowedSiblingAndDoesNotCountRefusalAsApplied(t *testing.T) {
	s, config, f, proposal := hookToolAdmissionFixture(t,
		model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO, "PreToolUse")
	sibling := proposal.Calls[0]
	sibling.ToolCallID += "-allowed"
	sibling.Arguments = []byte(`{"value":"allowed"}`)
	proposal.Calls = append(proposal.Calls, sibling)
	var calls atomic.Int32
	lifecycleModelEndpoint(t, f.db, config, func() string {
		if calls.Add(1) == 1 {
			return `{"decision":"deny","reason":"first target is refused"}`
		}
		return `{"decision":"allow"}`
	})
	if err := s.prepareAgentHookToolAdmission(context.Background(), config, &proposal); err != nil {
		t.Fatal(err)
	}
	decisions, err := f.service.ProposeAuthorizedBatch(context.Background(), proposal)
	if err != nil || len(decisions) != 2 || decisions[0].Status != persistence.ToolCallStatusDenied ||
		decisions[1].Status != persistence.ToolCallStatusApproved {
		t.Fatal("refusal blocked an authorized sibling", decisions, err)
	}
	claim, err := f.service.ClaimReadyStationTool(context.Background())
	if err != nil || claim == nil || claim.ToolCallID != sibling.ToolCallID {
		t.Fatal("original Station worker could not claim the allowed sibling", claim, err)
	}
	if err := f.service.BeginStationToolEffect(context.Background(), claim); err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.RecordStationToolExecutionReceipt(context.Background(), claim, "original sibling result", nil); err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.CompleteStationToolExecution(context.Background(), claim, "original sibling result", nil); err != nil {
		t.Fatal(err)
	}
	var batch persistence.ToolBatch
	if err := f.db.First(&batch).Error; err != nil || batch.AppliedCallCount != 1 ||
		batch.TerminalCallCount != 2 || batch.Status != persistence.ToolBatchStatusReadyForContinuation {
		t.Fatal("original batch did not join genuine receipt and refusal", batch, err)
	}
	_, results, err := f.service.AwaitAndClaimBatchContinuation(context.Background(), batch.ID, defaultToolDeadline)
	if err != nil || len(results) != 2 {
		t.Fatal("original continuation lost a sibling result", results, err)
	}
}

func TestAgentHookPermissionJudgementOccursOnlyForActualManualPolicy(t *testing.T) {
	for _, policy := range []model.CapabilityApprovalPolicy{
		model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO,
		model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL,
	} {
		t.Run(policy.String(), func(t *testing.T) {
			s, config, f, proposal := hookToolAdmissionFixture(t, policy, "PreToolUse", "PermissionRequest")
			var judgements atomic.Int32
			lifecycleModelEndpoint(t, f.db, config, func() string {
				if judgements.Add(1) == 2 {
					var count int64
					f.db.Model(&persistence.ToolCall{}).Count(&count)
					if count != 0 {
						t.Error("permission Hook ran after actual approval creation")
					}
					return `{"decision":"deny","reason":"permission request is refused"}`
				}
				return `{"decision":"allow"}`
			})
			if err := s.prepareAgentHookToolAdmission(context.Background(), config, &proposal); err != nil {
				t.Fatal(err)
			}
			decisions, err := f.service.ProposeAuthorizedBatch(context.Background(), proposal)
			want := int32(1)
			if policy == model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL {
				want = 2
				if len(decisions) != 1 || decisions[0].Status != persistence.ToolCallStatusDenied ||
					decisions[0].ApprovalID != "" {
					t.Fatal("permission refusal created an approval", decisions, err)
				}
			}
			if err != nil || judgements.Load() != want {
				t.Fatal("permission was inferred without actual policy", judgements.Load(), want, err)
			}
		})
	}
}

func TestAgentHookToolAdmissionRevalidatesAuthorityJournalAndAttempt(t *testing.T) {
	for _, changed := range []string{"policy", "journal", "attempt"} {
		t.Run(changed, func(t *testing.T) {
			s, config, f, proposal := hookToolAdmissionFixture(t,
				model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO, "PreToolUse", "PermissionRequest")
			lifecycleModelEndpoint(t, f.db, config, func() string { return `{"decision":"allow"}` })
			if err := s.prepareAgentHookToolAdmission(context.Background(), config, &proposal); err != nil {
				t.Fatal(err)
			}
			switch changed {
			case "policy":
				f.db.Model(&persistence.AgentCapabilityBinding{}).
					Where("binding_id = ?", proposal.Calls[0].BindingID).
					Update("approval_policy", int32(model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL))
			case "journal":
				f.db.Model(&persistence.AgentHookRun{}).Where("turn_id = ?", config.TurnID).
					Update("outcome", []byte("corrupt"))
			case "attempt":
				var next persistence.TurnAttempt
				f.db.First(&next, "id = ?", config.AttemptID)
				next.ID += "-replacement"
				next.AttemptIndex++
				f.db.Create(&next)
			}
			if _, err := f.service.ProposeAuthorizedBatch(context.Background(), proposal); err == nil {
				t.Fatal("changed authority/source reached actual admission", changed)
			}
			assertNoPersistedToolExecution(t, f.db)
		})
	}
}

func TestAgentHookPermissionContextRemainsWithOriginalApprovalAndReplay(t *testing.T) {
	s, config, f, proposal := hookToolAdmissionFixture(t,
		model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL, "PermissionRequest")
	lifecycleModelEndpoint(t, f.db, config, func() string {
		return `{"decision":"allow","additionalContext":"review the original target before approving"}`
	})
	if err := s.prepareAgentHookToolAdmission(context.Background(), config, &proposal); err != nil {
		t.Fatal(err)
	}
	for replay := 0; replay < 2; replay++ {
		decisions, err := f.service.ProposeAuthorizedBatch(context.Background(), proposal)
		if err != nil || len(decisions) != 1 || decisions[0].Status != persistence.ToolCallStatusWaitingApproval ||
			decisions[0].AdditionalContext != "review the original target before approving" {
			t.Fatal("approval replay lost the original permission context", decisions, err)
		}
		event := toolDecisionTurnEvent(decisions[0], 1)
		if event.ApprovalContext != decisions[0].AdditionalContext ||
			event.ApprovalID != decisions[0].ApprovalID {
			t.Fatal("permission context did not reach its actual approval", event)
		}
	}
	var row persistence.ToolCall
	if err := f.db.First(&row).Error; err != nil || row.ApprovalContext == "" || row.ExecutionAttemptCount != 0 {
		t.Fatal("original permission context was not durable", row, err)
	}
}

func TestAgentHookToolAdmissionRechecksSharedToolBudgetAfterJudgement(t *testing.T) {
	s, config, f, proposal := hookToolAdmissionFixture(t,
		model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO, "PreToolUse")
	lifecycleModelEndpoint(t, f.db, config, func() string { return `{"decision":"allow"}` })
	snapshot := proto.Clone(config.reviewRuntimeSnapshot).(*model.RuntimeSnapshot)
	snapshot.Budget.MaxToolCalls = 1
	body, _ := persistence.MarshalRuntimeSnapshot(snapshot)
	digest, _ := runtimeSnapshotHash(snapshot)
	f.db.Model(&persistence.TurnAttempt{}).Where("id = ?", config.AttemptID).
		Updates(map[string]any{"runtime_snapshot": body, "runtime_snapshot_hash": digest})
	config.reviewRuntimeSnapshot, config.RuntimeBudget = snapshot, snapshot.Budget
	if err := s.prepareAgentHookToolAdmission(context.Background(), config, &proposal); err != nil {
		t.Fatal(err)
	}
	// A real Hook capability dispatch or another original caller can consume
	// the shared budget while remote judgement is outside the admission lock.
	if err := f.db.Create(&persistence.ToolCall{ID: "existing-dispatch", ActorID: config.ActorID,
		TurnID: config.TurnID, AttemptID: config.AttemptID, ToolBatchID: "existing-batch",
		ToolCallID: "existing-call", ToolName: "existing-tool", BoundedArguments: []byte(`{}`),
		ResourceRefs: []byte{}, ArgumentsHash: hashBytes([]byte(`{}`)),
		Status: persistence.ToolCallStatusSucceeded, CreatedAt: f.now, UpdatedAt: f.now}).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.ProposeAuthorizedBatch(context.Background(), proposal); err == nil {
		t.Fatal("post-judgement admission exceeded the shared original budget")
	}
	var batches int64
	f.db.Model(&persistence.ToolBatch{}).Count(&batches)
	if batches != 0 {
		t.Fatal("budget failure admitted another batch", batches)
	}
}

func TestAgentHookNativeApprovalReplaysOriginalPermissionContext(t *testing.T) {
	f, s, config := nativeApprovalFixture(t)
	rule := &model.AgentHookRule{HookId: "native-permission-context", Version: 1,
		OwnerKind: "actor", OwnerPtid: config.ActorID,
		Definition: agentHookTestDefinition("native permission", "PermissionRequest")}
	pinLifecycleHookRules(t, s, config, f.db, rule)
	request := nativeApprovalTestRequest()
	name, err := nativeApprovalTool(request)
	if err != nil {
		t.Fatal(err)
	}
	key, _ := cli.NativeRPCRequestIdentity(request.ID)
	payload := nativePermissionHookPayload(config, request, name, key)
	run, _, err := claimAgentHookActionTx(f.db, rule, payload, 0, "unavailable", "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := settleAgentHookActionTx(f.db, run, "completed", "",
		&model.AgentHookOutcome{Decision: "allow", AdditionalContext: "original native permission context"}); err != nil {
		t.Fatal(err)
	}
	var approvalEvents int
	config.EventSink = func(ctx context.Context, event TurnEvent) {
		if event.Type != "tool_approval_required" {
			return
		}
		approvalEvents++
		if event.ApprovalContext != "original native permission context" {
			t.Error("native callback lost original permission context", event)
		}
		var row persistence.ToolCall
		if err := f.db.First(&row, "tool_call_id = ?", event.ToolCallID).Error; err != nil ||
			row.ApprovalContext != event.ApprovalContext || row.ExecutionAttemptCount != 0 {
			t.Error("native permission did not retain its own context", row, err)
		}
		decision := &model.SubmitToolApprovalDecisionRequest{ToolCallId: event.ToolCallID,
			ApprovalId: event.ApprovalID, DecisionId: "native-context-decision",
			IdempotencyKey: "native-context-decision", Approved: true, ExpectedRevision: event.DecisionRevision}
		decision.PayloadHash = decisionPayloadHash(decision)
		response, err := f.service.SubmitDecision(ctx, config.ActorID, decision)
		if err != nil || !response.GetAccepted() {
			t.Error("original permission owner did not accept its decision", response, err)
		}
	}
	approved, err := s.dispatchExternalRuntimeApproval(context.Background(), config, request)
	if err != nil || !approved || approvalEvents != 1 {
		t.Fatal("native loop did not receive its original contextual approval", approved, approvalEvents, err)
	}
}
