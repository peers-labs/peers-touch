package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

func TestAgentHookPostToolReturnsOriginalSuccessAndExecutedFailureOnce(t *testing.T) {
	s, config, f, proposal := hookToolAdmissionFixture(t,
		model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO, "PostToolUse", "PostToolUseFailure")
	for _, rule := range config.reviewRuntimeSnapshot.HookSnapshot.Rules {
		rule.Definition.FailurePolicy = "continue"
	}
	pinLifecycleHookRules(t, s, config, f.db, config.reviewRuntimeSnapshot.HookSnapshot.Rules...)
	sibling := proposal.Calls[0]
	sibling.ToolCallID += "-success"
	sibling.Arguments = []byte(`{"value":"success"}`)
	proposal.Calls = append(proposal.Calls, sibling)
	var judgements atomic.Int32
	lifecycleModelEndpoint(t, f.db, config, func() string {
		judgements.Add(1)
		return `{"decision":"allow","additionalContext":"use the original tool outcome"}`
	})
	if _, err := f.service.ProposeAuthorizedBatch(context.Background(), proposal); err != nil {
		t.Fatal(err)
	}
	for index := 0; index < 2; index++ {
		claim, err := f.service.ClaimReadyStationTool(context.Background())
		if err != nil || claim == nil {
			t.Fatal("an executed failure blocked its sibling", claim, err)
		}
		if err := f.service.BeginStationToolEffect(context.Background(), claim); err != nil {
			t.Fatal(err)
		}
		var failure error
		output := "original success"
		if claim.ToolCallID == proposal.Calls[0].ToolCallID {
			output, failure = "", errors.New("original execution failed")
		}
		if _, err := f.service.CompleteStationToolExecution(context.Background(), claim, output, failure); err != nil {
			t.Fatal(err)
		}
	}
	var batch persistence.ToolBatch
	if err := f.db.First(&batch, "id = ?", proposal.ToolBatchID).Error; err != nil ||
		batch.Status != persistence.ToolBatchStatusReadyForContinuation || batch.AppliedCallCount != 1 ||
		batch.TerminalCallCount != 2 {
		t.Fatal("failure was lost or counted as APPLIED", batch, err)
	}
	for replay := 0; replay < 2; replay++ {
		if err := s.observeAgentHookToolResults(context.Background(), config, batch.ID); err != nil {
			t.Fatal(err)
		}
	}
	var runs []persistence.AgentHookRun
	if err := f.db.Order("event ASC").Find(&runs).Error; err != nil || len(runs) != 2 || judgements.Load() != 2 {
		t.Fatal("post-tool replay re-executed or lost an action", runs, judgements.Load(), err)
	}
	for _, run := range runs {
		payload := &model.AgentHookPayload{}
		if proto.Unmarshal(run.Payload, payload) != nil || payload.ToolName != proposal.Calls[0].ToolName ||
			payload.AttemptId != config.AttemptID || payload.TurnId != config.TurnID ||
			!strings.HasPrefix(payload.EventId, payload.Event+":"+payload.ToolCallId+":") {
			t.Fatal("post-tool event lost its exact execution tuple", payload)
		}
		var call persistence.ToolCall
		var result persistence.ToolResult
		f.db.First(&call, "tool_call_id = ?", payload.ToolCallId)
		f.db.First(&result, "id = ?", call.ResultID)
		if !result.ExecutionStarted || !bytes.Equal(payload.ResultJson, result.BoundedResult) ||
			!bytes.Equal(payload.ArgumentsJson, call.BoundedArguments) || payload.ErrorCode != result.ErrorCode {
			t.Fatal("post-tool event changed original parameters or result", payload, result)
		}
	}
	_, results, err := f.service.AwaitAndClaimBatchContinuation(context.Background(), batch.ID, time.Minute)
	if err != nil || len(results) != 2 {
		t.Fatal("original model loop lost a terminal result", results, err)
	}
	failed := false
	for _, result := range results {
		failed = failed || result.ToolCallID == proposal.Calls[0].ToolCallID &&
			result.Status == persistence.ToolReceiptStatusFailed &&
			strings.Contains(string(result.BoundedResult), "original execution failed")
	}
	if !failed {
		t.Fatal("original continuation did not receive the real error", results)
	}
	initializeHookContextLedger(t, s, config)
	s.providerCall = func(ctx context.Context, request *ProviderCallRequest) (*ProviderCallResponse, error) {
		if err := request.BeforeDispatch(ctx); err != nil {
			return nil, err
		}
		if len(request.Messages) != 2 || request.Messages[1].Role != domain.MessageRoleSystem ||
			strings.Count(request.Messages[1].Content, "use the original tool outcome") != 2 {
			t.Fatal("original model boundary lost post-tool context", request.Messages)
		}
		return &ProviderCallResponse{Content: "original answer"}, nil
	}
	request := &ProviderCallRequest{Messages: []domain.Message{{Role: domain.MessageRoleTool, Content: "original results"}},
		DispatchClass: providerDispatchContinuation}
	if _, err := s.callProviderWithRuntimeAuthority(context.Background(), config, request); err != nil {
		t.Fatal(err)
	}
	var queue int64
	f.db.Model(&persistence.ToolContinuation{}).Count(&queue)
	if queue != 1 {
		t.Fatal("post-tool observation created another continuation", queue)
	}
}

func TestAgentHookPostToolRejectsChangedOriginalResultAndContext(t *testing.T) {
	s, config, f, proposal := hookToolAdmissionFixture(t,
		model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO, "PostToolUse")
	var judgements atomic.Int32
	lifecycleModelEndpoint(t, f.db, config, func() string {
		judgements.Add(1)
		return `{"decision":"allow","additionalContext":"original result context"}`
	})
	if _, err := f.service.ProposeAuthorizedBatch(context.Background(), proposal); err != nil {
		t.Fatal(err)
	}
	claim, err := f.service.ClaimReadyStationTool(context.Background())
	if err != nil || claim == nil {
		t.Fatal(claim, err)
	}
	if err := f.service.BeginStationToolEffect(context.Background(), claim); err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.CompleteStationToolExecution(context.Background(), claim, "original bytes", nil); err != nil {
		t.Fatal(err)
	}
	if err := s.observeAgentHookToolResults(context.Background(), config, proposal.ToolBatchID); err != nil {
		t.Fatal(err)
	}
	if err := f.db.Model(&persistence.ToolResult{}).Where("tool_call_id = ?", claim.ToolCallID).
		Update("bounded_result", []byte("changed bytes")).Error; err != nil {
		t.Fatal(err)
	}
	if err := s.observeAgentHookToolResults(context.Background(), config, proposal.ToolBatchID); err == nil ||
		judgements.Load() != 1 {
		t.Fatal("changed original result reached a new judgement", judgements.Load(), err)
	}
	if _, err := s.agentHookContextSegments(context.Background(), config); err == nil {
		t.Fatal("old context survived changed original execution evidence")
	}
}

func TestAgentHookPostToolOriginalResumeReadsErrorAfterObservation(t *testing.T) {
	s, config, f, proposal := hookToolAdmissionFixture(t,
		model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO, "PostToolUseFailure")
	if err := f.db.AutoMigrate(&persistence.TurnTrace{}, &persistence.TurnArtifact{}, &persistence.ExecutionStep{},
		&persistence.AgentTurnDirection{}); err != nil {
		t.Fatal(err)
	}
	proposal.ThinkingMode = config.reviewRuntimeSnapshot.GetThinkingMode()
	if err := f.db.Model(&persistence.TurnAttempt{}).Where("id = ?", config.AttemptID).
		Update("readiness_snapshot_id", proposal.ReadinessSnapshotID).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.Transaction(func(tx *gorm.DB) error {
		sequence, err := nextMessageSeqTx(tx, config.ConversationID)
		if err != nil {
			return err
		}
		content, branch := "original request", "original-branch"
		return tx.Create(&persistence.AgentMessage{ID: "post-tool-original-user", ConversationID: config.ConversationID,
			TurnID: &config.TurnID, Role: string(domain.MessageRoleUser), Status: "completed",
			Content: &content, BranchID: &branch, Seq: sequence, CreatedAt: f.now, UpdatedAt: f.now}).Error
	}); err != nil {
		t.Fatal(err)
	}
	initializeHookContextLedger(t, s, config)
	var judgements atomic.Int32
	lifecycleModelEndpoint(t, f.db, config, func() string {
		judgements.Add(1)
		return `{"decision":"allow","additionalContext":"check the original failure"}`
	})
	response := "working"
	_, paused, err := s.processToolCalls(context.Background(), config, config.TurnID,
		&domain.TurnTrace{TurnID: config.TurnID}, "original instructions", nil, &response,
		[]ProviderToolCall{{ID: "original-request", Name: proposal.Calls[0].ToolName, Arguments: string(proposal.Calls[0].Arguments)}}, 0)
	if err != nil || !paused {
		t.Fatal("original tool loop did not persist its proposal and message", paused, err)
	}
	claim, err := f.service.ClaimReadyStationTool(context.Background())
	if err != nil || claim == nil {
		t.Fatal(claim, err)
	}
	if err := f.service.BeginStationToolEffect(context.Background(), claim); err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.CompleteStationToolExecution(context.Background(), claim, "", errors.New("original OS failure")); err != nil {
		t.Fatal(err)
	}
	if err := f.db.Model(&persistence.AgentTurn{}).Where("id = ?", config.TurnID).
		Update("status", string(domain.TurnStatusWaitingLocalTool)).Error; err != nil {
		t.Fatal(err)
	}
	providerFailure := errors.New("controlled continuation provider failure")
	var foreground int
	s.resumeProviderCall = func(_ context.Context, resumedConfig *TurnConfig, _ string,
		_ *domain.TurnTrace, _ string, messages []domain.Message,
	) (string, []ProviderToolCall, []domain.ProviderCallRecord, bool, error) {
		foreground++
		if judgements.Load() != 1 || resumedConfig.AttemptID != config.AttemptID {
			t.Error("original worker dispatched before its post-tool observation", judgements.Load(), messages)
		}
		segments, err := s.agentHookContextSegments(context.Background(), resumedConfig)
		if err != nil || len(segments) != 1 || segments[0].Content != "check the original failure" {
			t.Error("original worker lost the observation source before model dispatch", segments, err)
		}
		found := false
		for _, message := range messages {
			var metadata map[string]string
			_ = json.Unmarshal(message.MetadataJSON, &metadata)
			found = found || message.Role == domain.MessageRoleTool &&
				metadata["tool_call_id"] == claim.ToolCallID && strings.Contains(message.Content, "original OS failure")
		}
		if !found {
			t.Error("original worker lost the failed call/result pair", messages)
		}
		return "", nil, nil, false, providerFailure
	}
	resumed, err := s.ResumeReadyToolContinuation(context.Background(), time.Minute)
	if !resumed || !errors.Is(err, providerFailure) || foreground != 1 {
		t.Fatal("executed failure did not reach original provider continuation", resumed, foreground, err)
	}
}

func TestAgentHookClientFailureWitnessPreservesContinuationAndReplayBoundary(t *testing.T) {
	for _, started := range []bool{false, true} {
		t.Run(map[bool]string{false: "before-execution", true: "executed"}[started], func(t *testing.T) {
			f := newToolDispatchFixture(t)
			f.propose(t, "client-failure-witness")
			envelope := f.pullSingleEnvelope(t)
			prepared := receiptForEnvelope(envelope, 1, model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_PREPARED)
			if response, err := f.service.SubmitReceipt(context.Background(), f.actorID, f.deviceID,
				f.signedReceiptRequest(t, prepared)); err != nil || !response.GetAccepted() {
				t.Fatal(response, err)
			}
			receipt := receiptForEnvelope(envelope, 2, model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_FAILED)
			receipt.ResultId, receipt.ErrorCode = "original-failure-result", "original_failure"
			receipt.BoundedResult, receipt.ExecutionStarted = []byte(`{"ok":false,"error":"original failure"}`), started
			response, err := f.service.SubmitReceipt(context.Background(), f.actorID, f.deviceID, f.signedReceiptRequest(t, receipt))
			if err != nil || !response.GetAccepted() || (response.GetContinuationId() != "") != started {
				t.Fatal("client execution witness lost its continuation semantics", response, err)
			}
			var batch persistence.ToolBatch
			var result persistence.ToolResult
			f.db.First(&batch, "id = ?", envelope.ToolBatchId)
			f.db.First(&result, "id = ?", receipt.ResultId)
			if batch.AppliedCallCount != 0 || result.ExecutionStarted != started ||
				(batch.Status == persistence.ToolBatchStatusReadyForContinuation) != started {
				t.Fatal("failure was misreported as success", batch, result)
			}
			replayed, err := f.service.SubmitReceipt(context.Background(), f.actorID, f.deviceID, f.signedReceiptRequest(t, receipt))
			if err != nil || !replayed.GetAccepted() || !replayed.GetReplayed() ||
				replayed.GetResultId() != response.GetResultId() {
				t.Fatal("original signed failure replay changed result", replayed, err)
			}
			receipt.ExecutionStarted = !started
			changedRequest := &model.SubmitClientCapabilityReceiptRequest{Receipt: receipt}
			f.signRequest(t, changedRequest, model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_SUBMIT_ACTIVE_RECEIPT,
				"changed-witness", 90)
			changed, err := f.service.SubmitReceipt(context.Background(), f.actorID, f.deviceID, changedRequest)
			var conflict *errcode.BizError
			if !errors.As(err, &conflict) || conflict.Code != errcode.AgentIdempotencyConflict || changed.GetAccepted() {
				t.Fatal("replay changed the original execution witness", changed, err)
			}
		})
	}
}
