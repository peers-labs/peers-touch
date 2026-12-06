package service

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

func hookCapabilityProposal(t *testing.T, f toolDispatchFixture, policy model.CapabilityApprovalPolicy) ToolBatchProposal {
	t.Helper()
	p := nativeToolProposal(t, f, policy)
	return hookCapabilityProposalWithBase(t, f, p)
}

func hookCapabilityProposalWithBase(t *testing.T, f toolDispatchFixture, p ToolBatchProposal) ToolBatchProposal {
	t.Helper()
	if err := f.db.AutoMigrate(&persistence.AgentHook{}, &persistence.AgentHookRun{}); err != nil {
		t.Fatal(err)
	}
	def := agentHookTestDefinition("original capability", "PreToolUse")
	def.Actions[0].CapabilityId, def.Actions[0].ToolName = p.Calls[0].CapabilityID, p.Calls[0].ToolName
	def.Actions[0].ArgumentsJson = append([]byte(nil), p.Calls[0].Arguments...)
	rule := putAgentHookFixture(t, f.db, p.ActorID, false, def)
	var attempt persistence.TurnAttempt
	if err := f.db.First(&attempt, "id = ?", p.AttemptID).Error; err != nil {
		t.Fatal(err)
	}
	snapshot, err := checkedAttemptRuntimeSnapshot(&attempt)
	if err != nil {
		t.Fatal(err)
	}
	snapshot.HookSnapshot = &model.AgentHookSnapshot{AgentId: p.AgentID, AgentVersion: 1,
		Rules: []*model.AgentHookRule{rule}}
	encoded, _ := persistence.MarshalRuntimeSnapshot(snapshot)
	digest, _ := runtimeSnapshotHash(snapshot)
	if err := f.db.Model(&attempt).Updates(map[string]any{
		"runtime_snapshot": encoded, "runtime_snapshot_hash": digest,
	}).Error; err != nil {
		t.Fatal(err)
	}
	payload := &model.AgentHookPayload{ProtocolVersion: agentHookProtocol,
		Event: def.Event, EventId: "original-event", Ptid: p.ActorID, AgentId: p.AgentID,
		ConversationId: p.ConversationID, SessionId: "session", TurnId: p.TurnID, AttemptId: p.AttemptID}
	run, acquired, err := claimAgentHookActionTx(f.db, rule, payload, 0, "station", "")
	if err != nil || !acquired {
		t.Fatal(run, acquired, err)
	}
	p.ResultConsumer, p.HookRunID = persistence.ToolResultConsumerHook, run.ID
	p.ToolBatchID = "hook_tool_" + hashString(run.ID)[:48]
	p.Calls[0].ToolCallID = p.ToolBatchID
	p.Calls[0].hookInput, err = agentHookToolInputForRun(run)
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func TestAgentHookDeviceCancellationUsesOriginalSignedControlAndJoinsAfterReceipt(t *testing.T) {
	f := newToolDispatchFixture(t)
	p := nativeToolProposalForOwner(t, f, model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO,
		model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY)
	p = hookCapabilityProposalWithBase(t, f, p)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	join, err := f.service.registerHookToolCaller(ctx, p.HookRunID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.ProposeAuthorizedBatch(ctx, p); err != nil {
		t.Fatal(err)
	}
	envelope := f.pullSingleEnvelope(t)
	prepared := receiptForEnvelope(envelope, 1, model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_PREPARED)
	if response, err := f.service.SubmitReceipt(ctx, f.actorID, f.deviceID, f.signedReceiptRequest(t, prepared)); err != nil || !response.GetAccepted() {
		t.Fatal("original PREPARED rejected", response, err)
	}
	state := executionStateForEnvelope(envelope)
	state.StdoutTotalBytes = 0
	pull := func(id string, nonce byte) (*model.PullClientCapabilityRequestsResponse, error) {
		request := &model.PullClientCapabilityRequestsRequest{
			CapabilitySessionId: f.session.CapabilitySessionId, DeviceId: f.deviceID,
			AfterSequence: envelope.DispatchSequence, Limit: 1,
			Executions: []*model.ClientCapabilityExecutionState{state},
		}
		f.signRequest(t, request, model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_PULL_REQUESTS, id, nonce)
		return f.service.PullCapabilityRequests(context.Background(), f.actorID, f.deviceID, request)
	}
	if response, err := pull("hook-live", 70); err != nil || len(response.GetExecutionControls()) != 1 || response.ExecutionControls[0].StopRequested {
		t.Fatal("live original Hook stopped", response, err)
	}
	state.ExecutionJoined = true
	if _, err := pull("hook-premature-join", 71); err == nil {
		t.Fatal("join without accepted terminal receipt was accepted")
	}
	state.ExecutionJoined = false
	cancel()
	finished := make(chan error, 1)
	go func() { finished <- join() }()
	response, err := pull("hook-cancel", 72)
	if err != nil || len(response.GetExecutionControls()) != 1 ||
		!response.ExecutionControls[0].StopRequested || response.ExecutionControls[0].Reason != "hook_caller_cancelled" {
		t.Fatal("caller cancellation did not reach original signed pull", response, err)
	}
	terminal := receiptForEnvelope(envelope, 2, model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_FAILED)
	terminal.ResultId = "original-hook-cancelled-result"
	terminal.ErrorCode, terminal.ExecutionStarted = "CLIENT_CAPABILITY_EXECUTION_STOPPED", false
	if response, err := f.service.SubmitReceipt(context.Background(), f.actorID, f.deviceID, f.signedReceiptRequest(t, terminal)); err != nil || !response.GetAccepted() {
		t.Fatal("original cancellation receipt rejected", response, err)
	}
	select {
	case err := <-finished:
		t.Fatal("result receipt falsely proved device thread join", err)
	case <-time.After(80 * time.Millisecond):
	}
	state.ExecutionJoined = true
	originalHash := state.PayloadHash
	state.PayloadHash = "foreign"
	if _, err := pull("hook-foreign-join", 73); err == nil {
		t.Fatal("foreign execution join was accepted")
	}
	state.PayloadHash = originalHash
	if _, err := pull("hook-original-join", 74); err != nil {
		t.Fatal("original post-cleanup signed observation rejected", err)
	}
	select {
	case err := <-finished:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(time.Second):
		t.Fatal("original Hook caller did not join")
	}
	var call persistence.ToolCall
	if err := f.db.First(&call, "tool_call_id = ?", envelope.ToolCallId).Error; err != nil || call.ClientExecutionJoinedAt == nil || call.ExecutionAttemptCount != 1 {
		t.Fatal("device join changed original execution", call, err)
	}
	var lease persistence.ClientCapabilityLease
	if err := f.db.First(&lease, "session_id = ?", f.session.CapabilitySessionId).Error; err != nil || lease.RevokedAt != nil || lease.LeaseRevision != f.session.LeaseRevision {
		t.Fatal("Hook cancellation changed whole-device authority", lease, err)
	}
	if _, err := f.service.ClaimReadyContinuation(context.Background(), time.Minute); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatal("model worker claimed Hook cancellation", err)
	}
}

func TestAgentHookCapabilityUsesOriginalWorkerAndNeverClaimsModelContinuation(t *testing.T) {
	for _, denied := range []bool{false, true} {
		t.Run(map[bool]string{false: "executed", true: "denied"}[denied], func(t *testing.T) {
			f := newToolDispatchFixture(t)
			policy := model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO
			if denied {
				policy = model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_DENY
			}
			p := hookCapabilityProposal(t, f, policy)
			if _, err := f.service.ProposeAuthorizedBatch(context.Background(), p); err != nil {
				t.Fatal(err)
			}
			claim, err := f.service.ClaimReadyStationTool(context.Background())
			if err != nil || (claim == nil) != denied {
				t.Fatal("Hook bypassed original capability policy", claim, err)
			}
			if claim != nil {
				if err := f.service.BeginStationToolEffect(context.Background(), claim); err != nil {
					t.Fatal(err)
				}
				if _, err := f.service.CompleteStationToolExecution(context.Background(), claim,
					`{"decision":"allow","reason":"original worker"}`, nil); err != nil {
					t.Fatal(err)
				}
			}
			if _, err := f.service.ClaimReadyContinuation(context.Background(), time.Minute); !errors.Is(err, gorm.ErrRecordNotFound) {
				t.Fatal("ordinary model worker stole Hook result", err)
			}
			ctx, cancel := context.WithTimeout(context.Background(), time.Second)
			defer cancel()
			continuation, result, err := f.service.awaitCallerOwnedToolResult(ctx, p, time.Minute)
			if err != nil || result == nil || result.IsError != denied {
				t.Fatal(result, err)
			}
			if continuation != nil {
				if err := f.service.CompleteContinuation(ctx, continuation.ID, continuation.LeaseID,
					continuation.FencingToken, []byte(result.Content)); err != nil {
					t.Fatal(err)
				}
			}
			if _, err := f.service.ProposeAuthorizedBatch(ctx, p); err != nil {
				t.Fatal("exact original capability replay was rejected", err)
			}
			if again, err := f.service.ClaimReadyStationTool(ctx); err != nil || again != nil {
				t.Fatal("replay executed Hook capability twice", again, err)
			}
		})
	}
}

func TestAgentHookCapabilityRejectsChangedOriginalActionBeforeDispatch(t *testing.T) {
	for _, change := range []string{"actor", "method", "arguments", "payload", "snapshot", "settled", "missing-claim"} {
		t.Run(change, func(t *testing.T) {
			f := newToolDispatchFixture(t)
			p := hookCapabilityProposal(t, f, model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO)
			switch change {
			case "actor":
				p.ActorID = "foreign"
			case "method":
				p.Calls[0].ToolName = "changed"
			case "arguments":
				p.Calls[0].Arguments = []byte(`{"command":"changed"}`)
			case "payload":
				f.db.Model(&persistence.AgentHookRun{}).Where("id = ?", p.HookRunID).Update("payload", []byte("changed"))
			case "snapshot":
				f.db.Model(&persistence.TurnAttempt{}).Where("id = ?", p.AttemptID).Update("runtime_snapshot_hash", "changed")
			case "settled":
				f.db.Model(&persistence.AgentHookRun{}).Where("id = ?", p.HookRunID).Update("status", "unknown")
			case "missing-claim":
				p.HookRunID = ""
			}
			if _, err := f.service.ProposeAuthorizedBatch(context.Background(), p); err == nil {
				t.Fatal("changed Hook action reached original capability dispatch")
			}
		})
	}
}

func TestAgentHookCapabilityUsesFrozenDefinitionAfterRuleEdit(t *testing.T) {
	f := newToolDispatchFixture(t)
	p := hookCapabilityProposal(t, f, model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO)
	var run persistence.AgentHookRun
	if err := f.db.First(&run, "id = ?", p.HookRunID).Error; err != nil {
		t.Fatal(err)
	}
	changed := agentHookTestDefinition("next Turn", "Stop")
	encoded, _ := proto.Marshal(changed)
	if err := f.db.Model(&persistence.AgentHook{}).Where("id = ?", run.HookID).
		Updates(map[string]any{"definition": encoded, "version": 2}).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.ProposeAuthorizedBatch(context.Background(), p); err != nil {
		t.Fatal("current rule edit replaced the original frozen action", err)
	}
}

func TestAgentHookCapabilityBatchDoesNotOccupyForegroundIteration(t *testing.T) {
	f := newToolDispatchFixture(t)
	hook := hookCapabilityProposal(t, f, model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO)
	if _, err := f.service.ProposeAuthorizedBatch(context.Background(), hook); err != nil {
		t.Fatal(err)
	}
	claim, err := f.service.ClaimReadyStationTool(context.Background())
	if err != nil || claim == nil || claim.ToolCallID != hook.Calls[0].ToolCallID {
		t.Fatal("original worker did not claim Hook action", claim, err)
	}
	if err := f.service.BeginStationToolEffect(context.Background(), claim); err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.CompleteStationToolExecution(context.Background(), claim, `{"decision":"allow"}`, nil); err != nil {
		t.Fatal(err)
	}
	foreground := hook
	foreground.ResultConsumer, foreground.HookRunID = "", ""
	foreground.ToolBatchID = stableToolBatchID(hook.TurnID, hook.AttemptID, int(hook.Iteration))
	foreground.Calls = append([]AuthorizedToolProposal(nil), hook.Calls...)
	foreground.Calls[0].hookInput = nil
	foreground.Calls[0].ToolCallID = stableToolCallID(foreground.ToolBatchID, 0, toolCallEntry{
		ToolName: foreground.Calls[0].ToolName, Arguments: string(foreground.Calls[0].Arguments),
	})
	for pass := 0; pass < 2; pass++ {
		if _, err := f.service.ProposeAuthorizedBatch(context.Background(), foreground); err != nil {
			t.Fatal("Hook took the foreground batch's iteration or replay", err)
		}
	}
	claim, err = f.service.ClaimReadyStationTool(context.Background())
	if err != nil || claim == nil || claim.ToolCallID != foreground.Calls[0].ToolCallID {
		t.Fatal("original foreground action was replaced", claim, err)
	}
	var batches []persistence.ToolBatch
	if err := f.db.Where("turn_id = ? AND attempt_id = ?", hook.TurnID, hook.AttemptID).Find(&batches).Error; err != nil ||
		len(batches) != 2 || batches[0].Iteration != hook.Iteration || batches[1].Iteration != hook.Iteration {
		t.Fatal("consumer namespaces lost original iteration identities", batches, err)
	}
}
