package service

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/gorm"
)

func browserClarificationFixture(t *testing.T, suffix string) (toolDispatchFixture, ToolBatchProposal, ProposalDecision, *BrowserSessionService, string) {
	t.Helper()
	fixture := newToolDispatchFixture(t)
	if err := fixture.db.AutoMigrate(&persistence.BrowserSession{}); err != nil {
		t.Fatal(err)
	}
	proposal := fixture.authorizedProposalForOwner(t, suffix,
		model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO,
		model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY,
		true, model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION)
	sessionID := "brows-01ARZ3NDEKTSV4RRFFQ69G5FAV"
	proposal.Calls[0].ToolName = clarificationToolName
	proposal.Calls[0].Arguments = []byte(`{"prompt":"Please sign in on this page.","browser":{"session_id":"` + sessionID + `","tab_id":"login-tab"}}`)
	if err := fixture.db.Model(&persistence.CapabilityManifest{}).
		Where("capability_id = ?", proposal.Calls[0].CapabilityID).
		Update("source_instance_id", clarificationToolName).Error; err != nil {
		t.Fatal(err)
	}
	if err := fixture.db.Create(&persistence.AgentTurn{ID: proposal.TurnID,
		ConversationID: proposal.ConversationID, AgentID: proposal.AgentID, Status: "running"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := fixture.db.Create(&persistence.TurnAttempt{ID: proposal.AttemptID,
		TurnID: proposal.TurnID, AttemptIndex: 1, Status: "running", StartedAt: fixture.now}).Error; err != nil {
		t.Fatal(err)
	}
	if err := fixture.db.Create(&persistence.BrowserSession{ID: sessionID,
		ActorPTID: fixture.actorID, ConversationID: proposal.ConversationID,
		DeviceID: fixture.deviceID, Status: browserStatusActive, Lease: browserLeaseAgent,
		TabsJSON:  `[{"tabId":"login-tab","generation":5,"url":"https://fixture.invalid/login","title":"Login"}]`,
		CreatedAt: fixture.now}).Error; err != nil {
		t.Fatal(err)
	}
	decisions, err := fixture.service.ProposeAuthorizedBatch(context.Background(), proposal)
	if err != nil || len(decisions) != 1 {
		t.Fatalf("propose browser wait: %+v %v", decisions, err)
	}
	browser := NewBrowserSessionService()
	browser.SetDB(fixture.db)
	return fixture, proposal, decisions[0], browser, sessionID
}

func TestBrowserHandoffDurableWaitReturnAndDecisionReplay(t *testing.T) {
	fixture, proposal, decision, browser, sessionID := browserClarificationFixture(t, "handoff")
	ctx := context.Background()
	if err := fixture.db.Model(&persistence.AgentTurn{}).Where("id = ?", proposal.TurnID).
		Update("status", string(domain.TurnStatusWaitingLocalTool)).Error; err != nil {
		t.Fatal(err)
	}
	var call persistence.ToolCall
	fixture.db.First(&call, "tool_call_id = ?", proposal.Calls[0].ToolCallID)
	if call.ExecutionDeadline != nil || call.ReconciliationDeadline != nil {
		t.Fatal("human browser wait must survive the tool execution deadline")
	}
	take := &model.UpdateBrowserSessionRequest{SessionId: sessionID, ControlAction: "takeover",
		HandoffRequestId: call.ToolCallID, TabId: "login-tab"}
	taken, err := browser.Update(ctx, fixture.actorID, take)
	if err != nil || taken.Lease != browserLeaseHuman || taken.LeaseVersion != 1 {
		t.Fatalf("take control: %+v %v", taken, err)
	}
	repeated, err := browser.Update(ctx, fixture.actorID, take)
	if err != nil || repeated.LeaseVersion != 1 {
		t.Fatalf("duplicate takeover advanced the lease: %+v %v", repeated, err)
	}
	answer := &model.SubmitToolApprovalDecisionRequest{ApprovalId: decision.ApprovalID,
		ToolCallId: call.ToolCallID, DecisionId: "return-decision", IdempotencyKey: "return-decision",
		Approved: true, Answer: "browser_returned"}
	answer.PayloadHash = decisionPayloadHash(answer)
	if _, err := fixture.service.SubmitDecision(ctx, fixture.actorID, answer); err == nil {
		t.Fatal("approved browser wait before the user returned control")
	}
	if _, err := browser.Update(ctx, fixture.actorID, &model.UpdateBrowserSessionRequest{
		SessionId: sessionID, Lease: model.BrowserControlLease_BROWSER_CONTROL_LEASE_AGENT,
		Status: model.BrowserSessionStatus_BROWSER_SESSION_STATUS_ACTIVE}); err == nil {
		t.Fatal("stale lifecycle report released the human lease")
	}
	// A fresh owner reads the original durable wait after Station restart.
	restarted := NewBrowserSessionService()
	restarted.SetDB(fixture.db)
	returnRequest := &model.UpdateBrowserSessionRequest{
		SessionId: sessionID, ControlAction: "return", HandoffRequestId: call.ToolCallID,
		TabId: "login-tab", ExpectedLeaseVersion: 1,
		Tabs: []*model.BrowserTab{{TabId: "login-tab", Generation: 7, Url: "https://fixture.invalid/home"}}}
	returned, err := restarted.Update(ctx, fixture.actorID, returnRequest)
	if err != nil || returned.LeaseVersion != 2 || returned.Lease != browserLeaseAgent {
		t.Fatalf("return: %+v %v", returned, err)
	}
	response, err := fixture.service.SubmitDecision(ctx, fixture.actorID, answer)
	if err != nil || !response.GetAccepted() {
		t.Fatalf("resume original decision: %+v %v", response, err)
	}
	replay, err := fixture.service.SubmitDecision(ctx, fixture.actorID, answer)
	if err != nil || !proto.Equal(response, replay) {
		t.Fatalf("decision replay changed: %+v %v", replay, err)
	}
	fixture.db.First(&call, "tool_call_id = ?", call.ToolCallID)
	var result map[string]interface{}
	if json.Unmarshal([]byte(call.ClarificationAnswer), &result) != nil ||
		result["session_id"] != sessionID || result["tab_id"] != "login-tab" ||
		result["screenshot_required"] != true || call.ExecutionDeadline == nil ||
		call.TurnID != proposal.TurnID || call.AttemptID != proposal.AttemptID {
		t.Fatalf("original continuation lost its browser scope: %+v", call)
	}
	// The decision has already resumed; a transport retry only reads its
	// original committed return and must not require another pending wait.
	if err := fixture.db.Model(&persistence.AgentTurn{}).Where("id = ?", proposal.TurnID).
		Update("status", string(domain.TurnStatusCompleted)).Error; err != nil {
		t.Fatal(err)
	}
	controlReplay, err := restarted.Update(ctx, fixture.actorID, returnRequest)
	if err != nil || controlReplay.LeaseVersion != returned.LeaseVersion ||
		controlReplay.Lease != returned.Lease || controlReplay.TabsJSON != returned.TabsJSON {
		t.Fatalf("settled return replay changed its committed lease: %+v %v", controlReplay, err)
	}
	for _, action := range []string{"takeover", "return", "replace", "end"} {
		changed := proto.Clone(returnRequest).(*model.UpdateBrowserSessionRequest)
		changed.ControlAction = action
		changed.ExpectedLeaseVersion = returned.LeaseVersion
		if _, err := restarted.Update(ctx, fixture.actorID, changed); err == nil {
			t.Fatalf("terminal task accepted a new %s action", action)
		}
	}
	wrongTab := proto.Clone(returnRequest).(*model.UpdateBrowserSessionRequest)
	wrongTab.TabId = "another-tab"
	if _, err := restarted.Update(ctx, fixture.actorID, wrongTab); err == nil {
		t.Fatal("settled replay accepted another tab")
	}
	if _, err := restarted.Update(ctx, "foreign-actor", returnRequest); err == nil {
		t.Fatal("foreign actor replayed the return")
	}
	if err := fixture.db.Create(&persistence.TurnAttempt{ID: "replay-new-attempt",
		TurnID: proposal.TurnID, AttemptIndex: 2, Status: "running", StartedAt: fixture.now}).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := restarted.Update(ctx, fixture.actorID, returnRequest); err == nil {
		t.Fatal("older attempt replayed the return")
	}
	var unchanged persistence.BrowserSession
	if err := fixture.db.First(&unchanged, "id = ?", sessionID).Error; err != nil {
		t.Fatal(err)
	}
	if unchanged.LeaseVersion != returned.LeaseVersion || unchanged.Lease != returned.Lease ||
		unchanged.TabsJSON != returned.TabsJSON {
		t.Fatal("a rejected replay changed the browser")
	}
}

func TestBrowserHandoffRejectsTerminalAndQueuedTurn(t *testing.T) {
	for _, status := range []domain.TurnStatus{
		domain.TurnStatusQueued, domain.TurnStatusCompleted, domain.TurnStatusFailed,
		domain.TurnStatusCancelled, domain.TurnStatusInterrupted,
	} {
		t.Run(string(status), func(t *testing.T) {
			fixture, proposal, decision, browser, sessionID := browserClarificationFixture(t, "lifecycle")
			if err := fixture.db.Model(&persistence.AgentTurn{}).Where("id = ?", proposal.TurnID).
				Update("status", string(status)).Error; err != nil {
				t.Fatal(err)
			}
			if _, err := browser.Update(context.Background(), fixture.actorID, &model.UpdateBrowserSessionRequest{
				SessionId: sessionID, ControlAction: "takeover",
				HandoffRequestId: decision.ToolCallID, TabId: "login-tab",
			}); err == nil {
				t.Fatal("non-executing task acquired browser control")
			}
			var row persistence.BrowserSession
			if err := fixture.db.First(&row, "id = ?", sessionID).Error; err != nil {
				t.Fatal(err)
			}
			if row.LeaseVersion != 0 || row.Lease != browserLeaseAgent {
				t.Fatal("rejected control request mutated its lease")
			}
		})
	}
}

func TestBrowserHandoffLostTabRetainsWaitAndSameOriginReplacement(t *testing.T) {
	fixture, proposal, _, browser, sessionID := browserClarificationFixture(t, "lost")
	ctx := context.Background()
	if err := browser.Remove(ctx, fixture.actorID, sessionID); err != nil {
		t.Fatal(err)
	}
	rows, err := browser.List(ctx, fixture.actorID, proposal.ConversationID)
	if err != nil || len(rows) != 1 || rows[0].Status != browserStatusClosed ||
		browserHandoff(&rows[0]).State != "waiting" {
		t.Fatalf("lost browser erased the original wait: %+v %v", rows, err)
	}
	newID := "brows-01ARZ3NDEKTSV4RRFFQ69G5FAW"
	replacement := persistence.BrowserSession{ID: newID, ActorPTID: fixture.actorID,
		ConversationID: proposal.ConversationID, DeviceID: fixture.deviceID, Status: browserStatusActive,
		Lease: browserLeaseAgent, TabsJSON: `[{"tabId":"new-tab","generation":1,"url":"https://other.invalid/login"}]`}
	if err := fixture.db.Create(&replacement).Error; err != nil {
		t.Fatal(err)
	}
	request := &model.UpdateBrowserSessionRequest{SessionId: sessionID, ControlAction: "replace",
		HandoffRequestId: proposal.Calls[0].ToolCallID, ReplacementSessionId: newID, TabId: "new-tab"}
	if _, err := browser.Update(ctx, fixture.actorID, request); err == nil {
		t.Fatal("accepted replacement from a different site")
	}
	fixture.db.Model(&replacement).Update("tabs_json", strings.ReplaceAll(replacement.TabsJSON, "other.invalid", "fixture.invalid"))
	replaced, err := browser.Update(ctx, fixture.actorID, request)
	if err != nil || replaced.ID != newID || replaced.Lease != browserLeaseHuman ||
		browserHandoff(replaced).RequestId != proposal.Calls[0].ToolCallID ||
		browserHandoff(replaced).TabId != "new-tab" {
		t.Fatalf("explicit same-task replacement failed: %+v %v", replaced, err)
	}
	// The first committed response can be lost before the target worker
	// confirms it. An exact old-source replay must survive service restart
	// and another original-session removal without advancing either clock.
	restarted := NewBrowserSessionService()
	restarted.SetDB(fixture.db)
	if err := restarted.Remove(ctx, fixture.actorID, sessionID); err != nil {
		t.Fatal(err)
	}
	replay, err := restarted.Update(ctx, fixture.actorID, request)
	if err != nil || !proto.Equal(BrowserSessionProto(replay), BrowserSessionProto(replaced)) {
		t.Fatalf("replacement lost its exact source receipt: %+v %v", replay, err)
	}
	for _, change := range []func(*model.UpdateBrowserSessionRequest){
		func(req *model.UpdateBrowserSessionRequest) { req.TabId = "another-tab" },
		func(req *model.UpdateBrowserSessionRequest) { req.ReplacementSessionId = sessionID },
		func(req *model.UpdateBrowserSessionRequest) { req.ExpectedLeaseVersion++ },
		func(req *model.UpdateBrowserSessionRequest) { req.ReplacementExpectedLeaseVersion++ },
	} {
		conflict := proto.Clone(request).(*model.UpdateBrowserSessionRequest)
		change(conflict)
		if _, err := restarted.Update(ctx, fixture.actorID, conflict); err == nil {
			t.Fatal("conflicting replacement replay was accepted")
		}
	}
	if _, err := restarted.Update(ctx, "foreign-actor", request); err == nil {
		t.Fatal("foreign actor replayed the original replacement")
	}
	if _, err := browser.Update(ctx, fixture.actorID, &model.UpdateBrowserSessionRequest{
		SessionId: sessionID, ControlAction: "takeover", HandoffRequestId: proposal.Calls[0].ToolCallID,
		TabId: "login-tab"}); err == nil {
		t.Fatal("old session resumed after replacement")
	}
}

func TestBrowserReplacementKeepsTargetClockAndRejectsSupersededReplay(t *testing.T) {
	fixture, proposal, _, browser, sourceID := browserClarificationFixture(t, "replacement-clock")
	targetID := "brows-01ARZ3NDEKTSV4RRFFQ69G5FAW"
	target := persistence.BrowserSession{ID: targetID, ActorPTID: fixture.actorID,
		ConversationID: proposal.ConversationID, DeviceID: fixture.deviceID,
		Status: browserStatusActive, Lease: browserLeaseAgent, LeaseVersion: 9,
		TabsJSON: `[{"tabId":"new-tab","url":"https://fixture.invalid/login"}]`}
	if err := fixture.db.Create(&target).Error; err != nil {
		t.Fatal(err)
	}
	request := &model.UpdateBrowserSessionRequest{SessionId: sourceID, ControlAction: "replace",
		HandoffRequestId: proposal.Calls[0].ToolCallID, ReplacementSessionId: targetID,
		TabId: "new-tab", ReplacementExpectedLeaseVersion: 9}
	replaced, err := browser.Update(context.Background(), fixture.actorID, request)
	if err != nil || replaced.LeaseVersion != 10 {
		t.Fatalf("replacement reset the target clock: %+v %v", replaced, err)
	}
	if _, err := browser.Update(context.Background(), fixture.actorID, &model.UpdateBrowserSessionRequest{
		SessionId: targetID, ControlAction: "return", HandoffRequestId: request.HandoffRequestId,
		TabId: "new-tab", ExpectedLeaseVersion: 10,
		Tabs: []*model.BrowserTab{{TabId: "new-tab", Url: "https://fixture.invalid/home", Generation: 7}},
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := browser.Update(context.Background(), fixture.actorID, request); err == nil {
		t.Fatal("superseded replacement restored a previous human lease")
	}
}

func TestBrowserReplacementUsesImmutableClocksExactlyOnce(t *testing.T) {
	for _, test := range []struct {
		name   string
		source uint64
		target uint64
		same   bool
		reject bool
	}{
		{"source-higher", 2, 1, false, false},
		{"equal", 2, 2, false, false},
		{"same-session", 2, 2, true, false},
		{"source-exhausted", ^uint64(0), 1, false, true},
		{"target-exhausted", 1, ^uint64(0), false, true},
	} {
		t.Run(test.name, func(t *testing.T) {
			fixture, proposal, _, browser, sourceID := browserClarificationFixture(t, "immutable-clock")
			ctx := context.Background()
			if test.source > uint64(^uint64(0)>>1) || test.target > uint64(^uint64(0)>>1) {
				// SQLite's INTEGER is signed. Exercise the exact checked owner
				// arithmetic rather than claiming a uint64 SQL scheduling test.
				if _, err := nextBrowserControlLeaseVersion(test.source, test.target); err == nil {
					t.Fatal("exhausted version was accepted")
				}
				return
			}
			if err := fixture.db.Model(&persistence.BrowserSession{}).Where("id = ?", sourceID).
				Update("lease_version", test.source).Error; err != nil {
				t.Fatal(err)
			}
			targetID, tabID := sourceID, "login-tab"
			if !test.same {
				targetID, tabID = "brows-01ARZ3NDEKTSV4RRFFQ69G5FB1", "new-tab"
				if err := fixture.db.Create(&persistence.BrowserSession{
					ID: targetID, ActorPTID: fixture.actorID, ConversationID: proposal.ConversationID,
					DeviceID: fixture.deviceID, Engine: "fixture", Status: browserStatusActive,
					Lease: browserLeaseAgent, LeaseVersion: test.target,
					TabsJSON: `[{"tabId":"new-tab","generation":1,"url":"https://fixture.invalid/login"}]`,
				}).Error; err != nil {
					t.Fatal(err)
				}
			}
			request := &model.UpdateBrowserSessionRequest{
				SessionId: sourceID, ControlAction: "replace", TabId: tabID,
				HandoffRequestId: proposal.Calls[0].ToolCallID, ExpectedLeaseVersion: test.source,
				ReplacementSessionId: targetID, ReplacementExpectedLeaseVersion: test.target,
			}
			result, err := browser.Update(ctx, fixture.actorID, request)
			expected := max(test.source, test.target) + 1
			if err != nil || result.LeaseVersion != expected || result.ID != targetID {
				t.Fatalf("first CAS = %+v, %v; want exact version %d", result, err, expected)
			}
			replay, err := browser.Update(ctx, fixture.actorID, request)
			if err != nil || replay.LeaseVersion != expected || replay.ID != targetID {
				t.Fatalf("replay advanced or changed target: %+v %v", replay, err)
			}
		})
	}
}

func TestBrowserControlReceiptRetentionAndClosedSourceExpiry(t *testing.T) {
	fixture, _, _, browser, sessionID := browserClarificationFixture(t, "receipt-retention")
	now := time.Now().UTC()
	browser.now = func() time.Time { return now }
	var source persistence.BrowserSession
	if err := fixture.db.First(&source, "id = ?", sessionID).Error; err != nil {
		t.Fatal(err)
	}
	var receipts []*model.BrowserControlReceipt
	for i := 0; i < browserControlReceiptLimit+1; i++ {
		receipts = append(receipts, &model.BrowserControlReceipt{SourceSessionId: sessionID,
			ExpectedLeaseVersion: uint64(i), CommittedAt: timestamppb.New(now)})
	}
	if err := fixture.db.Transaction(func(tx *gorm.DB) error {
		return persistBrowserControlReceiptsTx(tx, &source, receipts)
	}); err != nil {
		t.Fatal(err)
	}
	kept, err := browserControlReceipts(&source, now)
	if err != nil || len(kept) != browserControlReceiptLimit || kept[0].ExpectedLeaseVersion != 1 {
		t.Fatalf("receipt inventory was not bounded: %+v %v", kept, err)
	}
	if err := fixture.db.Model(&source).Updates(map[string]interface{}{
		"status": browserStatusClosed, "handoff_request_id": "", "handoff_json": "",
	}).Error; err != nil {
		t.Fatal(err)
	}
	now = now.Add(browserControlReceiptLifetime)
	rows, err := browser.Reconcile(context.Background(), fixture.actorID,
		&model.ReconcileBrowserSessionsRequest{DeviceId: fixture.deviceID})
	if err != nil || len(rows) != 0 {
		t.Fatalf("expired closed source was retained: %+v %v", rows, err)
	}
}

func TestBrowserHandoffRejectsForeignActorAndOldAttempt(t *testing.T) {
	fixture, proposal, _, browser, sessionID := browserClarificationFixture(t, "scope")
	request := &model.UpdateBrowserSessionRequest{SessionId: sessionID, ControlAction: "takeover",
		HandoffRequestId: proposal.Calls[0].ToolCallID, TabId: "login-tab"}
	if _, err := browser.Update(context.Background(), "foreign-actor", request); err == nil {
		t.Fatal("foreign actor obtained the browser")
	}
	if err := fixture.db.Create(&persistence.TurnAttempt{ID: "new-attempt",
		TurnID: proposal.TurnID, AttemptIndex: 2, Status: "running", StartedAt: fixture.now}).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := browser.Update(context.Background(), fixture.actorID, request); err == nil {
		t.Fatal("old attempt obtained the browser")
	}
}

func TestBrowserHandoffReturnedLeaseCannotOverwritePendingDecision(t *testing.T) {
	fixture, proposal, _, browser, sessionID := browserClarificationFixture(t, "pending-return")
	ctx := context.Background()
	if _, err := browser.Update(ctx, fixture.actorID, &model.UpdateBrowserSessionRequest{
		SessionId: sessionID, ControlAction: "takeover", TabId: "login-tab",
		HandoffRequestId: proposal.Calls[0].ToolCallID,
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := browser.Update(ctx, fixture.actorID, &model.UpdateBrowserSessionRequest{
		SessionId: sessionID, ControlAction: "return", TabId: "login-tab", ExpectedLeaseVersion: 1,
		HandoffRequestId: proposal.Calls[0].ToolCallID,
		Tabs:             []*model.BrowserTab{{TabId: "login-tab", Url: "https://fixture.invalid/home", Generation: 7}},
	}); err != nil {
		t.Fatal(err)
	}
	var original persistence.ToolCall
	if err := fixture.db.First(&original, "tool_call_id = ?", proposal.Calls[0].ToolCallID).Error; err != nil {
		t.Fatal(err)
	}
	next := original
	next.ToolCallID = "next-browser-wait"
	if err := fixture.db.Transaction(func(tx *gorm.DB) error { return prepareBrowserHandoffTx(tx, &next) }); err == nil {
		t.Fatal("returned lease allowed an unresolved decision to be overwritten")
	}
	rows, err := browser.List(ctx, fixture.actorID, proposal.ConversationID)
	if err != nil || len(rows) != 1 || browserHandoff(&rows[0]).RequestId != original.ToolCallID {
		t.Fatalf("original browser wait changed: %+v %v", rows, err)
	}
}

func TestClarificationDecisionPersistsAnswerAndRejectsConflictingReplay(t *testing.T) {
	fixture := newToolDispatchFixture(t)
	proposal := fixture.authorizedProposalForOwner(t, "clarification",
		model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO,
		model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY,
		true, model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION)
	proposal.Calls[0].ToolName = clarificationToolName
	proposal.Calls[0].Arguments = []byte(`{"prompt":"Which environment?","choices":["Test","Production"]}`)
	if err := fixture.db.Model(&persistence.CapabilityManifest{}).
		Where("capability_id = ?", proposal.Calls[0].CapabilityID).
		Update("source_instance_id", clarificationToolName).Error; err != nil {
		t.Fatal(err)
	}
	decisions, err := fixture.service.ProposeAuthorizedBatch(context.Background(), proposal)
	if err != nil {
		t.Fatal(err)
	}
	if decisions[0].Status != persistence.ToolCallStatusWaitingApproval {
		t.Fatalf("question did not wait for human: %+v", decisions)
	}
	request := &model.SubmitToolApprovalDecisionRequest{
		ApprovalId: decisions[0].ApprovalID, ToolCallId: proposal.Calls[0].ToolCallID,
		DecisionId: "answer-1", IdempotencyKey: "answer-1", Approved: true, Answer: "My isolated environment",
	}
	request.PayloadHash = decisionPayloadHash(request)
	response, err := fixture.service.SubmitDecision(context.Background(), fixture.actorID, request)
	if err != nil || !response.GetAccepted() {
		t.Fatalf("submit: %+v %v", response, err)
	}
	replay, err := fixture.service.SubmitDecision(context.Background(), fixture.actorID, request)
	if err != nil || !proto.Equal(response, replay) {
		t.Fatalf("replay: %+v %v", replay, err)
	}
	conflict := proto.Clone(request).(*model.SubmitToolApprovalDecisionRequest)
	conflict.Answer = "Different answer"
	conflict.PayloadHash = decisionPayloadHash(conflict)
	rejected, err := fixture.service.SubmitDecision(context.Background(), fixture.actorID, conflict)
	if err != nil || rejected.GetAccepted() {
		t.Fatalf("conflicting replay: %+v %v", rejected, err)
	}
	var call persistence.ToolCall
	if err := fixture.db.Where("tool_call_id = ?", request.ToolCallId).First(&call).Error; err != nil {
		t.Fatal(err)
	}
	if call.ClarificationAnswer != request.Answer || call.DecisionRevision != 1 || call.TurnID != proposal.TurnID {
		t.Fatalf("answer authority changed: %+v", call)
	}
	// A fresh dispatch service must recover the same durable answer.
	restarted := NewToolDispatchService()
	claim, err := restarted.ClaimReadyStationTool(context.Background())
	if err != nil || claim == nil || claim.ClarificationAnswer != request.Answer {
		t.Fatalf("recover answer execution: %+v %v", claim, err)
	}
}

func TestClarificationAnswerRequiresBoundedNonEmptyInput(t *testing.T) {
	question := []byte(`{"prompt":"Choose","choices":["A"]}`)
	if validateClarificationAnswer(question, " ", true) == nil {
		t.Fatal("accepted empty answer")
	}
	if validateClarificationAnswer(question, "custom", true) != nil {
		t.Fatal("rejected Other answer")
	}
	if validateClarificationAnswer(question, "custom", false) == nil {
		t.Fatal("accepted answer on denial")
	}
}
