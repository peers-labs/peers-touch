package service

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
)

func nativeToolProposal(t *testing.T, f toolDispatchFixture, policy model.CapabilityApprovalPolicy) ToolBatchProposal {
	t.Helper()
	return nativeToolProposalForOwner(t, f, policy, model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION)
}

func nativeToolProposalForOwner(t *testing.T, f toolDispatchFixture, policy model.CapabilityApprovalPolicy, owner model.ToolExecutionOwner) ToolBatchProposal {
	t.Helper()
	p := f.authorizedProposalForOwner(t, "native", policy,
		model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY, true,
		owner)
	p.ResultConsumer = persistence.ToolResultConsumerNative
	f.seedTurnAuthority(t, p)
	snapshot := &model.RuntimeSnapshot{
		RuntimeKind: model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT, ProviderRuntimeKind: providerRuntimeCLI,
		ProviderId: p.Provider, ModelId: p.Model, ProviderRecordId: "original-record", ProviderConfigVersion: "1",
		ExecutionSelection: &model.ExecutionSelection{
			Kind: model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI, RecordId: "original-record", TargetId: "native",
		},
	}
	body, err := persistence.MarshalRuntimeSnapshot(snapshot)
	if err != nil {
		t.Fatal(err)
	}
	digest, err := runtimeSnapshotHash(snapshot)
	if err != nil {
		t.Fatal(err)
	}
	if err := f.db.Model(&persistence.TurnAttempt{}).Where("id = ?", p.AttemptID).
		Updates(map[string]any{"runtime_snapshot": body, "runtime_snapshot_hash": digest, "readiness_snapshot_id": p.ReadinessSnapshotID}).Error; err != nil {
		t.Fatal(err)
	}
	return p
}

func TestNativeToolResultUsesOriginalReceiptAndExcludesModelWorker(t *testing.T) {
	for _, failed := range []bool{false, true} {
		t.Run(map[bool]string{false: "success", true: "failure"}[failed], func(t *testing.T) {
			f := newToolDispatchFixture(t)
			p := nativeToolProposal(t, f, model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO)
			if _, err := f.service.ProposeAuthorizedBatch(context.Background(), p); err != nil {
				t.Fatal(err)
			}
			claim, err := f.service.ClaimReadyStationTool(context.Background())
			if err != nil || claim == nil || claim.ExecutionOwner != persistence.ToolOwnerStation {
				t.Fatalf("original worker claim: %+v %v", claim, err)
			}
			if err := f.service.BeginStationToolEffect(context.Background(), claim); err != nil {
				t.Fatal(err)
			}
			var executionErr error
			if failed {
				executionErr = errors.New("original command failed")
			}
			if _, err := f.service.CompleteStationToolExecution(context.Background(), claim, `{"stdout":"original bytes"}`, executionErr); err != nil {
				t.Fatal(err)
			}
			if _, err := f.service.ClaimReadyContinuation(context.Background(), time.Minute); !errors.Is(err, gorm.ErrRecordNotFound) {
				t.Fatalf("model worker claimed native result: %v", err)
			}
			ctx, cancel := context.WithTimeout(context.Background(), time.Second)
			defer cancel()
			continuation, result, err := f.service.AwaitNativeToolResult(ctx, p, time.Minute)
			if err != nil || result == nil || result.IsError != failed {
				t.Fatalf("native original result: %+v %v", result, err)
			}
			var receipt persistence.ToolResult
			if err := f.db.Where("tool_call_id = ?", claim.ToolCallID).First(&receipt).Error; err != nil {
				t.Fatal(err)
			}
			if result.Content != string(receipt.BoundedResult) {
				t.Fatalf("native result replaced original bytes: %q", result.Content)
			}
			if !failed {
				if continuation == nil {
					t.Fatal("native delivery did not use the original continuation")
				}
				if err := f.service.CompleteContinuation(ctx, continuation.ID, continuation.LeaseID, continuation.FencingToken, []byte(result.Content)); err != nil {
					t.Fatal(err)
				}
			}
			var stored persistence.ToolCall
			if err := f.db.Where("tool_call_id = ?", claim.ToolCallID).First(&stored).Error; err != nil ||
				stored.ExecutionAttemptCount != 1 {
				t.Fatalf("native delivery duplicated execution: %+v %v", stored, err)
			}
			// Ordinary denial/failure settlement must not stop the CLI loop.
			if err := (&TurnService{}).settleBlockedToolBatches(ctx); err != nil {
				t.Fatal(err)
			}
			var turn persistence.AgentTurn
			if err := f.db.Where("id = ?", p.TurnID).First(&turn).Error; err != nil ||
				turn.Status != string(domain.TurnStatusWaitingLocalTool) {
				t.Fatalf("model worker settled native turn: %+v %v", turn, err)
			}
		})
	}
}

func TestNativeToolConsumerRejectsChangedIdentityBeforeDispatch(t *testing.T) {
	for _, change := range []string{"actor", "hash", "model", "ended", "consumer", "multiple"} {
		t.Run(change, func(t *testing.T) {
			f := newToolDispatchFixture(t)
			p := nativeToolProposal(t, f, model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO)
			switch change {
			case "actor":
				p.ActorID = "foreign"
			case "hash":
				f.db.Model(&persistence.TurnAttempt{}).Where("id = ?", p.AttemptID).Update("runtime_snapshot_hash", "changed")
			case "model":
				p.Model = "replacement"
			case "ended":
				f.db.Model(&persistence.TurnAttempt{}).Where("id = ?", p.AttemptID).Update("ended_at", f.now)
			case "consumer":
				p.ResultConsumer = "other"
			case "multiple":
				p.Calls = append(p.Calls, p.Calls[0])
			}
			if _, err := f.service.ProposeAuthorizedBatch(context.Background(), p); err == nil {
				t.Fatal("changed native consumer launched a tool")
			}
			var count int64
			if err := f.db.Model(&persistence.ToolCall{}).Count(&count).Error; err != nil || count != 0 {
				t.Fatalf("refusal left executable calls: %d %v", count, err)
			}
		})
	}
}

func TestNativeToolApprovalDenialReturnsOriginalReasonWithoutExecution(t *testing.T) {
	f := newToolDispatchFixture(t)
	p := nativeToolProposal(t, f, model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL)
	decisions, err := f.service.ProposeAuthorizedBatch(context.Background(), p)
	if err != nil || len(decisions) != 1 {
		t.Fatalf("original native proposal: %+v %v", decisions, err)
	}
	request := &model.SubmitToolApprovalDecisionRequest{
		ApprovalId: decisions[0].ApprovalID, ToolCallId: p.Calls[0].ToolCallID,
		DecisionId: "native-denial", ExpectedRevision: decisions[0].DecisionRevision,
		IdempotencyKey: "native-denial-command", Approved: false,
	}
	request.PayloadHash = decisionPayloadHash(request)
	decision, err := f.service.SubmitDecision(context.Background(), f.actorID, request)
	if err != nil || !decision.GetAccepted() || decision.GetApproved() {
		t.Fatalf("original native denial: %+v %v", decision, err)
	}
	claim, result, err := f.service.AwaitNativeToolResult(context.Background(), p, time.Minute)
	if err != nil || claim != nil || result == nil || !result.IsError || result.Content == "" {
		t.Fatalf("native denial did not return to original loop: %+v %v", result, err)
	}
	var call persistence.ToolCall
	if err := f.db.Where("tool_call_id = ?", p.Calls[0].ToolCallID).First(&call).Error; err != nil ||
		call.ExecutionAttemptCount != 0 || call.StationEffectStartedAt != nil {
		t.Fatalf("native denial executed the command: %+v %v", call, err)
	}
	replay := p
	replay.ResultConsumer = ""
	if _, err := f.service.ProposeAuthorizedBatch(context.Background(), replay); err == nil {
		t.Fatal("native batch replay changed its result consumer")
	}
	if err := f.db.Model(&persistence.AgentTurn{}).Where("id = ?", p.TurnID).
		Update("status", string(domain.TurnStatusCancelled)).Error; err != nil {
		t.Fatal(err)
	}
	if _, _, err := f.service.AwaitNativeToolResult(context.Background(), p, time.Minute); err == nil {
		t.Fatal("cancelled Turn delivered its old denial")
	}
}

func TestNativeToolWaitCancellationAndTerminalTurnDoNotProduceReceipt(t *testing.T) {
	for _, terminal := range []bool{false, true} {
		t.Run(map[bool]string{false: "cancelled-wait", true: "cancelled-turn"}[terminal], func(t *testing.T) {
			f := newToolDispatchFixture(t)
			p := nativeToolProposal(t, f, model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL)
			if _, err := f.service.ProposeAuthorizedBatch(context.Background(), p); err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			if terminal {
				if err := f.db.Model(&persistence.AgentTurn{}).Where("id = ?", p.TurnID).
					Update("status", string(domain.TurnStatusCancelled)).Error; err != nil {
					t.Fatal(err)
				}
			} else {
				cancel()
			}
			if _, result, err := f.service.AwaitNativeToolResult(ctx, p, time.Minute); err == nil || result != nil {
				t.Fatal("ended native wait produced a result")
			}
			var count int64
			if err := f.db.Model(&persistence.ToolResult{}).Count(&count).Error; err != nil || count != 0 {
				t.Fatalf("ended wait fabricated receipt: %d %v", count, err)
			}
		})
	}
}
