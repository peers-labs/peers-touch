package service

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

// Uses the original native consumer and Station effect/receipt owners. This is
// callback source evidence, not a vendor CLI or native-page Journey.
func nativeBrowserBoundaryFixture(t *testing.T, ctx context.Context) (toolDispatchFixture, *TurnService, *TurnConfig,
	ToolBatchProposal, *persistence.ToolContinuation, *domain.ToolResult, string, func() error,
) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "browser-native.db")), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&persistence.Agent{}, &persistence.AgentMessage{}, &persistence.TurnQueueEntry{}); err != nil {
		t.Fatal(err)
	}
	migrateActorSessionLiveness(t, db)
	injectOrchestrationServiceTestStore(t, db)
	f := newToolDispatchFixtureWithDB(t, db)
	connection, err := f.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	connection.SetMaxOpenConns(1)
	connection.SetMaxIdleConns(1)
	p := nativeToolProposal(t, f, model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO)
	p.Iteration = 1
	addHandoffQuestionAuthority(t, f, p)
	f.seedContinuationToolInput(t, p)
	if _, err := f.service.ProposeAuthorizedBatch(ctx, p); err != nil {
		t.Fatal(err)
	}
	execution, err := f.service.ClaimReadyStationTool(ctx)
	if err != nil || execution == nil {
		t.Fatalf("native B claim: %+v %v", execution, err)
	}
	if err := f.service.BeginStationToolEffect(ctx, execution); err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.CompleteStationToolExecution(ctx, execution, `{"actual":"native original bytes"}`, nil); err != nil {
		t.Fatal(err)
	}
	claim, result, err := f.service.AwaitNativeToolResult(ctx, p, time.Minute)
	if err != nil || claim == nil || result == nil {
		t.Fatalf("native B receipt: %+v %v", result, err)
	}
	var attempt persistence.TurnAttempt
	if err := f.db.First(&attempt, "id = ?", p.AttemptID).Error; err != nil {
		t.Fatal(err)
	}
	snapshot, err := persistence.UnmarshalRuntimeSnapshot(attempt.RuntimeSnapshot)
	if err != nil {
		t.Fatal(err)
	}
	config := &TurnConfig{ActorID: f.actorID, AgentID: p.AgentID, ConversationID: p.ConversationID,
		TurnID: p.TurnID, AttemptID: p.AttemptID, Provider: p.Provider, Model: p.Model,
		PinnedRuntimeSnapshot: snapshot, RuntimeKind: snapshot.RuntimeKind,
		RuntimeBudget: defaultRuntimeBudget(128000)}
	browser := NewBrowserSessionService()
	browser.SetDB(f.db)
	browser.SetCapabilityProofService(f.service.capabilityProof)
	browser.now = f.service.now
	s := &TurnService{convService: NewConversationService()}
	s.SetToolDispatch(f.service)
	s.SetBrowserSessionService(browser)
	browser.SetTurnService(s)
	wireID := "original-native-request"
	release, err := s.registerNativeBrowserCallback(ctx, config, wireID, p.ToolBatchID)
	if err != nil {
		t.Fatal(err)
	}
	sessionID := "brows-01ARZ3NDEKTSV4RRFFQ69G5FAV"
	row := &persistence.BrowserSession{ID: sessionID, ConversationID: p.ConversationID,
		ActorPTID: f.actorID, DeviceID: f.deviceID, Status: browserStatusActive, Lease: browserLeaseAgent,
		IntentGeneration: 1, TabsJSON: `[{"tabId":"tab-1","generation":1,"url":"https://fixture.invalid/login"}]`}
	if err := f.db.Create(row).Error; err != nil {
		t.Fatal(err)
	}
	intent := &model.BrowserHandoffIntent{IntentId: "bhi:0:" + strings.Repeat("d", 32), Revision: 1,
		ConversationId: p.ConversationID, SessionId: sessionID, CanonicalSessionId: sessionID, TabId: "tab-1",
		RuntimeSnapshotHash: attempt.RuntimeSnapshotHash, ResultConsumer: persistence.ToolResultConsumerNative,
		SourceToolBatchId: p.ToolBatchID,
		NativeCallbackId:  wireID, DecisionOwner: model.BrowserHandoffDecisionOwner_BROWSER_HANDOFF_DECISION_OWNER_NATIVE_CALLBACK,
		Source: &model.BrowserHandoffSource{Source: &model.BrowserHandoffSource_Active{
			Active: &model.ActiveBrowserHandoffSource{TurnId: p.TurnID, AttemptId: p.AttemptID}}},
		State:      model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_PENDING,
		AcceptedAt: timestamppb.New(f.now), ConsumeDeadline: timestamppb.New(f.now.Add(time.Minute))}
	if err := f.db.Transaction(func(tx *gorm.DB) error { return persistBrowserIntentTx(tx, row, intent) }); err != nil {
		t.Fatal(err)
	}
	return f, s, config, p, claim, result, sessionID, release
}

func waitNativeBrowserQuestion(t *testing.T, f toolDispatchFixture, sessionID string) *model.BrowserHandoffIntent {
	t.Helper()
	deadline := time.NewTimer(3 * time.Second)
	defer deadline.Stop()
	ticker := time.NewTicker(10 * time.Millisecond)
	defer ticker.Stop()
	for {
		var row persistence.BrowserSession
		if err := f.db.First(&row, "id = ?", sessionID).Error; err != nil {
			t.Fatal(err)
		}
		intent, err := browserIntent(&row)
		if err != nil {
			t.Fatal(err)
		}
		if intent != nil && intent.QuestionToolCallId != "" {
			return intent
		}
		select {
		case <-deadline.C:
			t.Fatal("original callback did not materialize a question")
		case <-ticker.C:
		}
	}
}

func TestBrowserNativeCallbackWaitConsumesRealAnswerAndPreservesOriginalResult(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	f, s, config, p, claim, result, sessionID, release := nativeBrowserBoundaryFixture(t, ctx)
	defer func() {
		if err := release(); err != nil {
			t.Error(err)
		}
	}()
	before, err := json.Marshal(result)
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() {
		held, err := s.awaitBrowserHandoffForNativeCallback(ctx, config, "original-native-request", p, claim)
		if err == nil && !held {
			err = errors.New("original callback did not hold its result")
		}
		done <- err
	}()
	intent := waitNativeBrowserQuestion(t, f, sessionID)
	select {
	case err := <-done:
		t.Fatalf("callback returned before the real answer: %v", err)
	default:
	}
	take := &model.UpdateBrowserSessionRequest{SessionId: sessionID, ControlAction: "takeover",
		HandoffRequestId: intent.QuestionToolCallId, HandoffIntentId: intent.IntentId,
		ExpectedIntentRevision: intent.Revision, TabId: intent.TabId}
	taken, err := s.browserSessions.Update(ctx, f.actorID, take)
	if err != nil {
		t.Fatal(err)
	}
	current, err := browserIntent(taken)
	if err != nil {
		t.Fatal(err)
	}
	returned, err := s.browserSessions.Update(ctx, f.actorID, &model.UpdateBrowserSessionRequest{
		SessionId: sessionID, ControlAction: "return", HandoffRequestId: intent.QuestionToolCallId,
		HandoffIntentId: intent.IntentId, ExpectedIntentRevision: current.Revision,
		ExpectedLeaseVersion: taken.LeaseVersion, TabId: intent.TabId,
		Tabs: []*model.BrowserTab{{TabId: intent.TabId, Generation: 2, Url: "https://fixture.invalid/home"}}})
	if err != nil {
		t.Fatal(err)
	}
	current, err = browserIntent(returned)
	if err != nil {
		t.Fatal(err)
	}
	confirmation := &model.ConfirmBrowserHandoffControlRequest{
		ConversationId: p.ConversationID, SourceSessionId: sessionID, SessionId: sessionID,
		IntentId: intent.IntentId, TabId: intent.TabId, ExpectedIntentRevision: current.Revision,
		LeaseVersion: returned.LeaseVersion, DecisionOwner: intent.DecisionOwner,
		HandoffRequestId: intent.QuestionToolCallId, Action: "return", TabGeneration: 2,
		CapabilitySessionId: f.session.CapabilitySessionId}
	f.signRequest(t, confirmation, model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_CONFIRM_BROWSER_HANDOFF_CONTROL, "native-return", 101)
	if _, err := s.browserSessions.ConfirmHandoffControl(ctx, f.actorID, f.deviceID, confirmation); err != nil {
		t.Fatal(err)
	}
	var question persistence.ToolCall
	if err := f.db.First(&question, "tool_call_id = ?", intent.QuestionToolCallId).Error; err != nil {
		t.Fatal(err)
	}
	answer := &model.SubmitToolApprovalDecisionRequest{ApprovalId: intent.ApprovalId,
		ToolCallId: intent.QuestionToolCallId, ExpectedRevision: question.DecisionRevision, DecisionId: "native-browser-answer",
		IdempotencyKey: "native-browser-answer", Approved: true, Answer: "browser_returned"}
	answer.PayloadHash = decisionPayloadHash(answer)
	if response, err := f.service.SubmitDecision(ctx, f.actorID, answer); err != nil || !response.GetAccepted() {
		t.Fatalf("original browser decision = %+v %v", response, err)
	}
	questionExecution, err := f.service.ClaimReadyStationTool(ctx)
	if err != nil || questionExecution == nil || questionExecution.ToolCallID != intent.QuestionToolCallId {
		t.Fatalf("original question execution = %+v %v", questionExecution, err)
	}
	if err := f.service.BeginStationToolEffect(ctx, questionExecution); err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.CompleteStationToolExecution(ctx, questionExecution, questionExecution.ClarificationAnswer, nil); err != nil {
		t.Fatal(err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	after, err := json.Marshal(result)
	if err != nil || string(before) != string(after) {
		t.Fatalf("callback replaced original B bytes: %s %v", after, err)
	}
	for _, batchID := range []string{claim.ToolBatchID, intent.QuestionToolBatchId} {
		var continuation persistence.ToolContinuation
		if err := f.db.First(&continuation, "tool_batch_id = ?", batchID).Error; err != nil ||
			continuation.Status != persistence.ToolContinuationStatusCompleted || continuation.ProviderRequestEmitted {
			t.Fatalf("native question did not retain original consumer: %+v %v", continuation, err)
		}
	}
	if _, err := f.service.ClaimReadyContinuation(ctx, time.Minute); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("direct claimant acquired native Q: %v", err)
	}
}

func TestBrowserNativeCallbackCancellationClosesIntentWithoutReplacingReceipt(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	f, s, config, p, claim, _, sessionID, release := nativeBrowserBoundaryFixture(t, ctx)
	done := make(chan error, 1)
	go func() {
		_, err := s.awaitBrowserHandoffForNativeCallback(ctx, config, "original-native-request", p, claim)
		done <- err
	}()
	waitNativeBrowserQuestion(t, f, sessionID)
	cancel()
	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled callback = %v", err)
	}
	if err := release(); err != nil {
		t.Fatal(err)
	}
	var row persistence.BrowserSession
	if err := f.db.First(&row, "id = ?", sessionID).Error; err != nil || row.IntentJSON != "" || row.Lease != browserLeaseAgent {
		t.Fatalf("callback cancellation left active authority: %+v %v", row, err)
	}
	var count int64
	if err := f.db.Model(&persistence.ToolResult{}).Count(&count).Error; err != nil || count != 1 {
		t.Fatalf("cancellation fabricated a question receipt: %d %v", count, err)
	}
}

func TestBrowserNativeCallbackWithdrawalDrainsLatePendingAndRejectsDuplicateCustody(t *testing.T) {
	f, s, config, p, _, _, sessionID, release := nativeBrowserBoundaryFixture(t, context.Background())
	if _, err := s.registerNativeBrowserCallback(context.Background(), config, "original-native-request", p.ToolBatchID); err == nil {
		t.Fatal("duplicate callback overwrote original custody")
	}
	if err := release(); err != nil {
		t.Fatal(err)
	}
	if err := release(); err != nil {
		t.Fatal(err)
	}
	var row persistence.BrowserSession
	if err := f.db.First(&row, "id = ?", sessionID).Error; err != nil || row.IntentJSON != "" {
		t.Fatalf("withdrawn callback left a late pending intent: %+v %v", row, err)
	}
	receipts, err := browserIntentReceipts(&row, f.now)
	if err != nil || len(receipts) != 1 || receipts[0].Reason != "runtime_boundary_unavailable" {
		t.Fatalf("callback closure receipt = %+v %v", receipts, err)
	}
}

func TestBrowserNativeCallbackDefersUploadingMediaWithoutCompletingOriginalCustody(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	f, s, config, p, claim, result, sessionID, release := nativeBrowserBoundaryFixture(t, ctx)
	defer func() {
		if err := release(); err != nil {
			t.Error(err)
		}
	}()
	before, err := json.Marshal(result)
	if err != nil {
		t.Fatal(err)
	}
	artifact := &persistence.TurnArtifact{ID: "native-pending-image", ActorPTID: f.actorID,
		ConversationID: config.ConversationID, TurnID: config.TurnID,
		ToolCallID: p.Calls[0].ToolCallID, MIMEType: "image/png"}
	if err := f.db.Create(artifact).Error; err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() {
		_, err := s.awaitBrowserHandoffForNativeCallback(ctx, config, "original-native-request", p, claim)
		done <- err
	}()
	select {
	case err := <-done:
		t.Fatalf("uploading media released the native result: %v", err)
	case <-time.After(250 * time.Millisecond):
	}
	var stored persistence.ToolContinuation
	if err := f.db.First(&stored, "id = ?", claim.ID).Error; err != nil ||
		stored.Status != persistence.ToolContinuationStatusClaimed || stored.ProviderRequestEmitted {
		t.Fatalf("uploading media consumed original C: %+v %v", stored, err)
	}
	if err := f.db.Model(artifact).Update("station_object_ref", "original-uploaded-object").Error; err != nil {
		t.Fatal(err)
	}
	waitNativeBrowserQuestion(t, f, sessionID)
	cancel()
	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatalf("original callback cancellation = %v", err)
	}
	after, err := json.Marshal(result)
	if err != nil || string(after) != string(before) {
		t.Fatalf("media wait changed original result: %s %v", after, err)
	}
}
