package service

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
)

const rejectReasonText = "do not write outside the workspace root; use platform_file"

func TestToolDecisionRecoveryPersistsReasonIntoDenialNote(t *testing.T) {
	fixture, proposal, runtime, request := newToolRecoveryFixture(t)
	ctx := context.Background()
	request.Answer = rejectReasonText
	request.PayloadHash = decisionPayloadHash(request)

	response, err := fixture.service.SubmitDecision(ctx, fixture.actorID, request)
	if err != nil || !response.GetAccepted() || response.GetApproved() {
		t.Fatalf("reasoned recovery decision: response=%v err=%v", response, err)
	}
	if response.GetRecovery() == nil || response.GetRecovery().GetAttemptId() == "" {
		t.Fatalf("reasoned rejection lost recovery: %v", response)
	}

	var call persistence.ToolCall
	if err := fixture.db.Where("tool_call_id = ?", request.ToolCallId).First(&call).Error; err != nil {
		t.Fatal(err)
	}
	if call.Status != persistence.ToolCallStatusDenied || call.Approved {
		t.Fatalf("call not denied: %+v", call)
	}
	if call.DenialReason != rejectReasonText {
		t.Fatalf("denial reason not persisted: %q", call.DenialReason)
	}

	var feedback persistence.AgentMessage
	// The feedback message id is bound to the recovery snapshot, not the
	// continuation id; read it from the admitted snapshot.
	var attempt persistence.TurnAttempt
	if err := fixture.db.First(&attempt, "id = ?", response.GetRecovery().GetAttemptId()).Error; err != nil {
		t.Fatal(err)
	}
	snapshot, err := persistence.UnmarshalRuntimeSnapshot(attempt.RuntimeSnapshot)
	if err != nil {
		t.Fatal(err)
	}
	feedbackIDs := snapshot.GetToolApprovalRecovery().GetFeedbackMessageIds()
	if len(feedbackIDs) != 1 {
		t.Fatalf("want one feedback message, got %v", feedbackIDs)
	}
	if err := fixture.db.First(&feedback, "id = ?", feedbackIDs[0]).Error; err != nil {
		t.Fatal(err)
	}
	if feedback.Content == nil || !strings.Contains(*feedback.Content, rejectReasonText) {
		t.Fatalf("reason missing from denial note: %v", feedback.Content)
	}
	// The base sentence must remain byte-identical to the plain-denial oracle.
	base := "[local_file_read] Tool execution denied by the user. Continue answering without this tool; do not invoke it again in this attempt."
	if !strings.HasPrefix(*feedback.Content, base) {
		t.Fatalf("denial note changed base contract: %q", *feedback.Content)
	}

	// Restart worker as after a pre-emission restart and verify the reason is
	// present in the exact model input and passes recovery feedback validation.
	runtime = &TurnService{toolDispatch: fixture.service, admissionResolver: runtime.admissionResolver,
		nudgeState: domain.NewNudgeState(), toolRegistry: NewToolRegistryService(nil, nil), memoryService: NewMemoryService(nil)}
	claim, err := fixture.service.ClaimReadyContinuation(ctx, time.Second)
	if err != nil || claim == nil || claim.ProviderRequestEmitted {
		t.Fatalf("claim fresh continuation: %+v err=%v", claim, err)
	}
	fixture.setNow(fixture.now.Add(2 * time.Second))
	calls := 0
	runtime.resumeProviderCall = func(_ context.Context, config *TurnConfig, _ string, _ *domain.TurnTrace, _ string,
		messages []domain.Message) (string, []ProviderToolCall, []domain.ProviderCallRecord, bool, error) {
		calls++
		if err := validateToolRecoveryFeedbackTx(fixture.db, snapshot.GetToolApprovalRecovery(), config, messages); err != nil {
			t.Fatal(err)
		}
		foundReason := false
		for _, message := range messages {
			if strings.Contains(message.Content, rejectReasonText) {
				foundReason = true
			}
		}
		if !foundReason {
			t.Fatalf("model input omitted rejection reason: %+v", messages)
		}
		return "Continued without the rejected tool.", nil, nil, false, nil
	}
	if resumed, err := runtime.ResumeReadyToolContinuation(ctx, time.Minute); err != nil || !resumed {
		t.Fatalf("resume recovery: resumed=%v err=%v", resumed, err)
	}
	if calls != 1 {
		t.Fatalf("provider dispatch count=%d", calls)
	}

	var denied persistence.ToolCall
	if err := fixture.db.Where("tool_call_id = ?", request.ToolCallId).First(&denied).Error; err != nil {
		t.Fatal(err)
	}
	if denied.ExecutionAttemptCount != 0 || denied.ResultPersisted || denied.ResultID != "" {
		t.Fatalf("reasoned denial executed or produced a result: %+v", denied)
	}
	assertToolRecoveryCounts(t, fixture, proposal, 2, 1)
	var grants int64
	if err := fixture.db.Model(&persistence.AgentToolGrant{}).
		Where("actor_id = ?", fixture.actorID).Count(&grants).Error; err != nil {
		t.Fatal(err)
	}
	if grants != 0 {
		t.Fatalf("denied reason created %d grants", grants)
	}
}

func TestToolDecisionPlainDenialWithReasonPersistsWithoutContinuation(t *testing.T) {
	fixture, proposal, _, request := newToolRecoveryFixture(t)
	ctx := context.Background()
	request.Recovery = nil
	request.Answer = rejectReasonText
	request.PayloadHash = decisionPayloadHash(request)

	response, err := fixture.service.SubmitDecision(ctx, fixture.actorID, request)
	if err != nil || !response.GetAccepted() || response.GetApproved() || response.GetRecovery() != nil {
		t.Fatalf("plain reasoned denial: response=%v err=%v", response, err)
	}

	var call persistence.ToolCall
	if err := fixture.db.Where("tool_call_id = ?", request.ToolCallId).First(&call).Error; err != nil {
		t.Fatal(err)
	}
	if call.Status != persistence.ToolCallStatusDenied || call.DenialReason != rejectReasonText {
		t.Fatalf("reasoned plain denial not persisted: %+v", call)
	}

	var attempts int64
	if err := fixture.db.Model(&persistence.TurnAttempt{}).
		Where("turn_id = ?", proposal.TurnID).Count(&attempts).Error; err != nil {
		t.Fatal(err)
	}
	if attempts != 1 {
		t.Fatalf("ordinary denial must not admit a recovery attempt, got %d", attempts)
	}
	var feedback int64
	if err := fixture.db.Model(&persistence.AgentMessage{}).
		Where("turn_id = ? AND role = ?", proposal.TurnID, "tool").Count(&feedback).Error; err != nil {
		t.Fatal(err)
	}
	if feedback != 0 {
		t.Fatalf("ordinary denial created %d recovery feedback messages", feedback)
	}

	// The same command replays the same acknowledgement via idempotency.
	replay, err := fixture.service.SubmitDecision(ctx, fixture.actorID, request)
	if err != nil || !proto.Equal(response, replay) {
		t.Fatalf("reasoned denial replay changed: first=%v replay=%v err=%v", response, replay, err)
	}
}

func TestToolDecisionRejectsBlankReasonForNonClarificationDenial(t *testing.T) {
	fixture, _, _, request := newToolRecoveryFixture(t)
	request.Answer = "   "
	request.PayloadHash = decisionPayloadHash(request)

	response, err := fixture.service.SubmitDecision(context.Background(), fixture.actorID, request)
	if err == nil {
		t.Fatalf("blank reason accepted: %+v", response)
	}
	if !strings.Contains(err.Error(), "must not be blank") {
		t.Fatalf("unexpected error: %v", err)
	}
	var call persistence.ToolCall
	if err := fixture.db.Where("tool_call_id = ?", request.ToolCallId).First(&call).Error; err != nil {
		t.Fatal(err)
	}
	if call.Status != persistence.ToolCallStatusWaitingApproval || call.DecisionRevision != 0 {
		t.Fatalf("rejected reason rolled back the decision: %+v", call)
	}
}

func TestToolDecisionRejectsAnswerOnApprovedNonClarification(t *testing.T) {
	fixture := newToolDispatchFixture(t)
	proposal := fixture.authorizedProposal(
		t, "answer-on-approval",
		model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL,
		model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY, true,
	)
	decisions, err := fixture.service.ProposeAuthorizedBatch(context.Background(), proposal)
	if err != nil {
		t.Fatal(err)
	}
	request := &model.SubmitToolApprovalDecisionRequest{
		ApprovalId: decisions[0].ApprovalID, ToolCallId: proposal.Calls[0].ToolCallID,
		DecisionId: "approval-with-answer", IdempotencyKey: "approval-with-answer",
		Approved: true, Answer: "not a clarification answer",
	}
	request.PayloadHash = decisionPayloadHash(request)

	response, err := fixture.service.SubmitDecision(context.Background(), fixture.actorID, request)
	if err == nil {
		t.Fatalf("approval with free-form answer accepted: %+v", response)
	}
	if !strings.Contains(err.Error(), "only clarification decisions accept an answer") {
		t.Fatalf("unexpected error: %v", err)
	}
}

func TestDecisionPayloadHashDenialReasonCompatibility(t *testing.T) {
	base := &model.SubmitToolApprovalDecisionRequest{
		ApprovalId: "a", ToolCallId: "c", DecisionId: "d", ExpectedRevision: 0,
		Approved: false, IdempotencyKey: "k",
		Recovery: &model.ToolApprovalRecoveryIntent{
			ConversationId: "conv", TurnId: "turn", SourceAttemptId: "attempt",
			ExpectedConversationVersion: 1,
		},
	}
	// Golden canonical hashes pin the Station/Rust cross-language contract.
	// Old clients omit answer entirely; their hash must stay unchanged.
	const legacyGolden = "a19e328d9ad56b5c407a4ac5e29d87b78fdb6788d2340a552d9e927e634d054b"
	const reasonGolden = "46f29625f913dfc5c23c321a3c8309ecce0e111a4b7ccf3070faabd7134b9944"

	if got := decisionPayloadHash(base); got != legacyGolden {
		t.Fatalf("legacy recovery hash changed: got=%s want=%s", got, legacyGolden)
	}
	reasoned := proto.Clone(base).(*model.SubmitToolApprovalDecisionRequest)
	reasoned.Answer = "only src"
	if got := decisionPayloadHash(reasoned); got != reasonGolden {
		t.Fatalf("reasoned recovery hash changed: got=%s want=%s", got, reasonGolden)
	}
	// Distinct reasons bind distinct idempotency payloads.
	other := proto.Clone(base).(*model.SubmitToolApprovalDecisionRequest)
	other.Answer = "use platform_file"
	if decisionPayloadHash(other) == reasonGolden {
		t.Fatal("different reasons produced the same payload hash")
	}
}
