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
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

func newToolRecoveryFixture(t *testing.T, database ...*gorm.DB) (toolDispatchFixture, ToolBatchProposal, *TurnService, *model.SubmitToolApprovalDecisionRequest) {
	t.Helper()
	restore := setupTestCatalog()
	t.Cleanup(restore)
	var fixture toolDispatchFixture
	if len(database) == 0 {
		fixture = newToolDispatchFixture(t)
	} else {
		fixture = newToolDispatchFixtureWithDB(t, database[0])
	}
	fixture.setNow(fixture.now.Truncate(time.Microsecond))
	proposal := fixture.authorizedProposal(
		t, "explicit-recovery",
		model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL,
		model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY, true,
	)
	proposal.Provider, proposal.Model = "test-provider", "test-model"
	proposal.ThinkingMode = "disabled"
	proposal.Iteration = 1
	resolver := fixture.seedPinnedRuntimeAuthority(t, proposal, 0)
	var originalAttempt persistence.TurnAttempt
	if err := fixture.db.First(&originalAttempt, "id = ?", proposal.AttemptID).Error; err != nil {
		t.Fatal(err)
	}
	snapshot, err := persistence.UnmarshalRuntimeSnapshot(originalAttempt.RuntimeSnapshot)
	if err != nil {
		t.Fatal(err)
	}
	snapshot.Budget = defaultRuntimeBudget(8192)
	originalAttempt.RuntimeSnapshot, err = persistence.MarshalRuntimeSnapshot(snapshot)
	if err != nil {
		t.Fatal(err)
	}
	originalAttempt.RuntimeSnapshotHash, err = runtimeSnapshotHash(snapshot)
	if err != nil {
		t.Fatal(err)
	}
	if err := fixture.db.Save(&originalAttempt).Error; err != nil {
		t.Fatal(err)
	}
	runtime := &TurnService{admissionResolver: resolver, toolDispatch: fixture.service, nudgeState: domain.NewNudgeState()}
	fixture.service.SetRevisionService(NewRevisionService(NewConversationService(), runtime))
	if err := fixture.db.AutoMigrate(&persistence.RevisionCommand{}, &persistence.TurnQueueEntry{}); err != nil {
		t.Fatal(err)
	}
	toolCalls, err := json.Marshal([]map[string]interface{}{{
		"id": proposal.Calls[0].ToolCallID, "type": "function",
		"function": map[string]string{"name": proposal.Calls[0].ToolName, "arguments": string(proposal.Calls[0].Arguments)},
	}})
	if err != nil {
		t.Fatal(err)
	}
	if err := fixture.db.Create(&persistence.AgentMessage{
		ID: "recovery-assistant", ConversationID: proposal.ConversationID, TurnID: &proposal.TurnID,
		Role: "assistant", Status: "completed", Seq: 1, ToolCallsJSON: toolCalls,
		CreatedAt: fixture.now, UpdatedAt: fixture.now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := fixture.db.Model(&persistence.Conversation{}).
		Where("id = ?", proposal.ConversationID).Update("version", 1).Error; err != nil {
		t.Fatal(err)
	}
	decisions, err := fixture.service.ProposeAuthorizedBatch(context.Background(), proposal)
	if err != nil {
		t.Fatal(err)
	}
	wire, err := json.Marshal(map[string]interface{}{
		"approval_id":       decisions[0].ApprovalID,
		"tool_call_id":      proposal.Calls[0].ToolCallID,
		"decision_id":       "explicit-recovery-decision",
		"expected_revision": decisions[0].DecisionRevision,
		"approved":          false,
		"idempotency_key":   "explicit-recovery-command",
		"recovery": map[string]interface{}{
			"conversation_id":               proposal.ConversationID,
			"turn_id":                       proposal.TurnID,
			"source_attempt_id":             proposal.AttemptID,
			"expected_conversation_version": 1,
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	var request model.SubmitToolApprovalDecisionRequest
	// Older servers silently discard the newer intent. The semantic assertion
	// below detects that downgrade instead of treating a denial as recovery.
	if err := (protojson.UnmarshalOptions{DiscardUnknown: true}).Unmarshal(wire, &request); err != nil {
		t.Fatal(err)
	}
	request.PayloadHash = decisionPayloadHash(&request)
	return fixture, proposal, runtime, &request
}

func TestToolDecisionRecoveryMustAcknowledgeNewAttempt(t *testing.T) {
	fixture, proposal, _, request := newToolRecoveryFixture(t)
	response, err := fixture.service.SubmitDecision(context.Background(), fixture.actorID, request)
	if err != nil || !response.GetAccepted() || response.GetApproved() {
		t.Fatalf("explicit recovery decision: response=%v err=%v", response, err)
	}
	encoded, err := protojson.Marshal(response)
	if err != nil {
		t.Fatal(err)
	}
	var acknowledgement map[string]json.RawMessage
	if err := json.Unmarshal(encoded, &acknowledgement); err != nil {
		t.Fatal(err)
	}
	var attempts, continuations int64
	if err := fixture.db.Model(&persistence.TurnAttempt{}).
		Where("turn_id = ?", proposal.TurnID).Count(&attempts).Error; err != nil {
		t.Fatal(err)
	}
	if err := fixture.db.Model(&persistence.ToolContinuation{}).
		Where("turn_id = ?", proposal.TurnID).Count(&continuations).Error; err != nil {
		t.Fatal(err)
	}
	if len(acknowledgement["recovery"]) == 0 || attempts != 2 || continuations != 1 {
		t.Fatalf("denial lost explicit recovery: recovery=%s attempts=%d continuations=%d; want an acknowledged new attempt and one continuation",
			acknowledgement["recovery"], attempts, continuations)
	}
}

func TestToolDecisionRecoveryReadingRetainsOriginalEvents(t *testing.T) {
	fixture, proposal, _, request := newToolRecoveryFixture(t)
	ctx := context.Background()
	conversations := NewConversationService()
	if _, err := conversations.PersistTurnAttemptEvent(ctx, proposal.ConversationID, proposal.TurnID,
		proposal.AttemptID, "tool_call", map[string]interface{}{
			"toolName": proposal.Calls[0].ToolName, "toolCallId": proposal.Calls[0].ToolCallID,
		}); err != nil {
		t.Fatal(err)
	}
	if _, err := conversations.PersistTurnAttemptEvent(ctx, proposal.ConversationID, proposal.TurnID,
		proposal.AttemptID, "error", map[string]interface{}{"error": "tool_batch_blocked"}); err != nil {
		t.Fatal(err)
	}
	source, err := conversations.ReplayTurnEvents(ctx, fixture.actorID, proposal.ConversationID, proposal.TurnID, 0)
	if err != nil {
		t.Fatal(err)
	}
	response, err := fixture.service.SubmitDecision(ctx, fixture.actorID, request)
	if err != nil {
		t.Fatal(err)
	}
	attemptID := response.GetRecovery().GetAttemptId()
	if _, err := conversations.PersistTurnAttemptEvent(ctx, proposal.ConversationID, proposal.TurnID,
		attemptID, "text", map[string]interface{}{"text": "Continued answer"}); err != nil {
		t.Fatal(err)
	}
	replay, err := conversations.ReplayTurnEvents(ctx, fixture.actorID, proposal.ConversationID, proposal.TurnID, 0)
	if err != nil {
		t.Fatal(err)
	}
	for _, original := range source {
		found := false
		for _, retained := range replay {
			if retained.ID == original.ID && retained.AttemptID == original.AttemptID &&
				retained.EventSeq == original.EventSeq && retained.Payload == original.Payload {
				found = true
			}
		}
		if !found {
			t.Fatalf("recovery reading lost original %s event %s", original.EventType, original.ID)
		}
	}
	snapshot, err := conversations.GetTurnEventSnapshot(ctx, fixture.actorID, proposal.ConversationID, proposal.TurnID)
	if err != nil {
		t.Fatal(err)
	}
	if snapshot.AttemptID != attemptID || snapshot.Status != string(domain.TurnStatusWaitingLocalTool) ||
		snapshot.TerminalReason != "" || snapshot.Text != "Continued answer" ||
		snapshot.EventCount != int64(len(replay)) || snapshot.FirstSequence != source[0].EventSeq {
		t.Fatalf("source events changed current execution or completeness: %+v", snapshot)
	}
	if len(snapshot.SourceAttemptIDs) != 1 || snapshot.SourceAttemptIDs[0] != proposal.AttemptID {
		t.Fatalf("snapshot omitted authorized recovery source: %+v", snapshot)
	}
	_, _, fence, unsubscribe, err := conversations.SubscribeTurnAttemptEvents(
		ctx, fixture.actorID, proposal.ConversationID, proposal.TurnID, attemptID)
	if err != nil {
		t.Fatal(err)
	}
	defer unsubscribe()
	for _, event := range replay {
		if fence.IsCurrentEvent(event) != (event.AttemptID == attemptID) {
			t.Fatalf("source event acquired active stream authority: %+v", event)
		}
	}
	var attempt persistence.TurnAttempt
	if err := fixture.db.First(&attempt, "id = ?", attemptID).Error; err != nil {
		t.Fatal(err)
	}
	originalHash := attempt.RuntimeSnapshotHash
	attempt.RuntimeSnapshotHash = "corrupted"
	if err := fixture.db.Save(&attempt).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := conversations.ReplayTurnEvents(ctx, fixture.actorID, proposal.ConversationID, proposal.TurnID, 0); err == nil {
		t.Fatal("corrupt recovery snapshot authorized source events")
	}
	attempt.RuntimeSnapshotHash = originalHash
	pinned, err := persistence.UnmarshalRuntimeSnapshot(attempt.RuntimeSnapshot)
	if err != nil {
		t.Fatal(err)
	}
	pinned.ToolApprovalRecovery = nil
	attempt.ID = "ordinary-retry-after-recovery"
	attempt.AttemptIndex++
	attempt.RuntimeSnapshot, err = persistence.MarshalRuntimeSnapshot(pinned)
	if err != nil {
		t.Fatal(err)
	}
	attempt.RuntimeSnapshotHash, err = runtimeSnapshotHash(pinned)
	if err != nil {
		t.Fatal(err)
	}
	if err := fixture.db.Create(&attempt).Error; err != nil {
		t.Fatal(err)
	}
	retryReplay, err := conversations.ReplayTurnEvents(ctx, fixture.actorID, proposal.ConversationID, proposal.TurnID, 0)
	if err != nil || len(retryReplay) != 0 {
		t.Fatalf("ordinary Retry retained recovery history: events=%+v err=%v", retryReplay, err)
	}
}

func TestToolDecisionRecoverySnapshotAuthenticatesRecoveryFields(t *testing.T) {
	mutations := map[string]func(*model.ToolApprovalRecoverySnapshot){
		"source":     func(r *model.ToolApprovalRecoverySnapshot) { r.SourceAttemptId = "foreign-source" },
		"batch":      func(r *model.ToolApprovalRecoverySnapshot) { r.ToolBatchId = "foreign-batch" },
		"decision":   func(r *model.ToolApprovalRecoverySnapshot) { r.DecisionId = "foreign-decision" },
		"call":       func(r *model.ToolApprovalRecoverySnapshot) { r.DeniedTools[0].ToolCallId = "foreign-call" },
		"name":       func(r *model.ToolApprovalRecoverySnapshot) { r.DeniedTools[0].ToolName = "foreign-tool" },
		"capability": func(r *model.ToolApprovalRecoverySnapshot) { r.DeniedTools[0].CapabilityId = "foreign-capability" },
		"feedback":   func(r *model.ToolApprovalRecoverySnapshot) { r.FeedbackMessageIds[0] = "foreign-feedback" },
	}
	for name, mutate := range mutations {
		t.Run(name, func(t *testing.T) {
			fixture, proposal, runtime, request := newToolRecoveryFixture(t)
			ctx := context.Background()
			response, err := fixture.service.SubmitDecision(ctx, fixture.actorID, request)
			if err != nil {
				t.Fatal(err)
			}
			var attempt persistence.TurnAttempt
			if err := fixture.db.First(&attempt, "id = ?", response.GetRecovery().GetAttemptId()).Error; err != nil {
				t.Fatal(err)
			}
			snapshot, err := persistence.UnmarshalRuntimeSnapshot(attempt.RuntimeSnapshot)
			if err != nil {
				t.Fatal(err)
			}
			mutate(snapshot.ToolApprovalRecovery)
			hash, err := runtimeSnapshotHash(snapshot)
			if err != nil {
				t.Fatal(err)
			}
			if hash == attempt.RuntimeSnapshotHash {
				t.Error("recovery field mutation is not authenticated by the snapshot hash")
			}
			attempt.RuntimeSnapshot, err = persistence.MarshalRuntimeSnapshot(snapshot)
			if err != nil {
				t.Fatal(err)
			}
			// Keep the original hash: neither reading nor dispatch may trust
			// recovery fields that changed after the decision committed.
			if err := fixture.db.Save(&attempt).Error; err != nil {
				t.Fatal(err)
			}
			if _, err := NewConversationService().ReplayTurnEvents(ctx, fixture.actorID,
				proposal.ConversationID, proposal.TurnID, 0); err == nil {
				t.Error("mutated recovery snapshot authorized reading")
			}
			calls := 0
			runtime.resumeProviderCall = func(context.Context, *TurnConfig, string, *domain.TurnTrace, string, []domain.Message) (string, []ProviderToolCall, []domain.ProviderCallRecord, bool, error) {
				calls++
				return "unexpected", nil, nil, false, nil
			}
			_, _ = runtime.ResumeReadyToolContinuation(ctx, time.Minute)
			if calls != 0 {
				t.Fatal("mutated recovery snapshot dispatched its model")
			}
		})
	}
}

func TestToolDecisionRecoveryReplayRetainsOriginalAdmission(t *testing.T) {
	fixture, proposal, _, request := newToolRecoveryFixture(t)
	first, err := fixture.service.SubmitDecision(context.Background(), fixture.actorID, request)
	if err != nil {
		t.Fatal(err)
	}
	replayed, err := fixture.service.SubmitDecision(context.Background(), fixture.actorID, request)
	if err != nil || !proto.Equal(first, replayed) {
		t.Fatalf("recovery replay changed acknowledgement: first=%v replay=%v err=%v", first, replayed, err)
	}
	changed := proto.Clone(request).(*model.SubmitToolApprovalDecisionRequest)
	changed.Recovery.SourceAttemptId = first.GetRecovery().GetAttemptId()
	changed.PayloadHash = decisionPayloadHash(changed)
	if changed.PayloadHash == request.PayloadHash {
		t.Fatal("recovery source did not participate in decision hash")
	}
	conflict, err := fixture.service.SubmitDecision(context.Background(), fixture.actorID, changed)
	if err != nil || conflict.GetAccepted() ||
		conflict.GetErrorCode() != model.ToolApprovalDecisionErrorCode_TOOL_APPROVAL_DECISION_ERROR_CODE_IDEMPOTENCY_CONFLICT {
		t.Fatalf("changed recovery intent was replayed: %v %v", conflict, err)
	}
	assertToolRecoveryCounts(t, fixture, proposal, 2, 1)
	var batch persistence.ToolBatch
	if err := fixture.db.First(&batch, "id = ?", proposal.ToolBatchID).Error; err != nil {
		t.Fatal(err)
	}
	if batch.Status != persistence.ToolBatchStatusBlocked || batch.AttemptID != proposal.AttemptID {
		t.Fatalf("recovery mutated original blocked batch: %+v", batch)
	}
}

func TestToolDecisionRecoveryRejectsAndRollsBackInvalidAdmission(t *testing.T) {
	for _, name := range []string{"wrong_source", "stale_version", "stale_decision", "cancelled", "revoked_binding",
		"corrupt_snapshot", "queued_work", "unresolved_member", "unknown_side_effect", "queue_insert_failure", "budget_exhausted"} {
		t.Run(name, func(t *testing.T) {
			fixture, proposal, _, request := newToolRecoveryFixture(t)
			var err error
			switch name {
			case "wrong_source":
				request.Recovery.SourceAttemptId = "foreign-attempt"
			case "stale_version":
				request.Recovery.ExpectedConversationVersion++
			case "stale_decision":
				request.ExpectedRevision++
			case "cancelled":
				err = fixture.db.Model(&persistence.AgentTurn{}).Where("id = ?", proposal.TurnID).
					Update("status", string(domain.TurnStatusCancelled)).Error
			case "revoked_binding":
				err = fixture.db.Model(&persistence.AgentCapabilityBinding{}).Where("binding_id = ?", proposal.Calls[0].BindingID).
					Update("enabled", false).Error
			case "corrupt_snapshot":
				err = fixture.db.Model(&persistence.TurnAttempt{}).Where("id = ?", proposal.AttemptID).
					Update("runtime_snapshot_hash", strings.Repeat("0", 64)).Error
			case "budget_exhausted":
				err = fixture.db.Model(&persistence.AgentTurn{}).Where("id = ?", proposal.TurnID).
					Update("provider_continuation_count", 10000).Error
			case "queued_work":
				err = fixture.db.Create(&persistence.TurnQueueEntry{
					ID: "queued", ConversationID: proposal.ConversationID, AgentID: proposal.AgentID, Ptid: fixture.actorID,
					ClientIdempotencyKey: "queued", AdmissionPayloadHash: "queued", RequestPayload: []byte("{}"),
					QueueSequence: 1, Status: "pending", CreatedAt: fixture.now, UpdatedAt: fixture.now,
				}).Error
			case "unresolved_member", "unknown_side_effect":
				var sibling persistence.ToolCall
				if err = fixture.db.Where("tool_call_id = ?", proposal.Calls[0].ToolCallID).First(&sibling).Error; err == nil {
					sibling.ID, sibling.ToolCallID, sibling.ApprovalID = "sibling", "sibling", "sibling"
					if name == "unknown_side_effect" {
						sibling.Status = persistence.ToolCallStatusUnknownSideEffect
					}
					err = fixture.db.Create(&sibling).Error
					if err == nil {
						err = fixture.db.Model(&persistence.ToolBatch{}).Where("id = ?", proposal.ToolBatchID).
							Update("expected_call_count", 2).Error
					}
				}
			case "queue_insert_failure":
				err = fixture.db.Exec(`CREATE TRIGGER reject_recovery_queue BEFORE INSERT ON agent_tool_continuations BEGIN SELECT RAISE(ABORT, 'recovery queue unavailable'); END`).Error
			}
			if err != nil {
				t.Fatal(err)
			}
			request.PayloadHash = decisionPayloadHash(request)
			response, err := fixture.service.SubmitDecision(context.Background(), fixture.actorID, request)
			if err == nil && response.GetAccepted() {
				t.Fatalf("invalid recovery admitted: %v", response)
			}
			assertToolRecoveryCounts(t, fixture, proposal, 1, 0)
			var original persistence.ToolCall
			if err := fixture.db.Where("tool_call_id = ?", request.ToolCallId).First(&original).Error; err != nil {
				t.Fatal(err)
			}
			if original.Status != persistence.ToolCallStatusWaitingApproval || original.DecisionRevision != 0 {
				t.Fatalf("failed recovery retained a partial denial: %+v", original)
			}
			var feedback int64
			if err := fixture.db.Model(&persistence.AgentMessage{}).Where("turn_id = ? AND role = ?", proposal.TurnID, "tool").
				Count(&feedback).Error; err != nil || feedback != 0 {
				t.Fatalf("failed admission retained feedback: count=%d err=%v", feedback, err)
			}
		})
	}
}

func TestToolDecisionRecoveryWorkerConsumesDenialOnceWithoutExecution(t *testing.T) {
	fixture, proposal, runtime, request := newToolRecoveryFixture(t)
	response, err := fixture.service.SubmitDecision(context.Background(), fixture.actorID, request)
	if err != nil {
		t.Fatal(err)
	}
	ack := response.GetRecovery()
	var latest persistence.TurnAttempt
	if err := fixture.db.First(&latest, "id = ?", ack.GetAttemptId()).Error; err != nil {
		t.Fatal(err)
	}
	snapshot, err := persistence.UnmarshalRuntimeSnapshot(latest.RuntimeSnapshot)
	if err != nil {
		t.Fatal(err)
	}
	// Reconstruct a worker from persistence, as after a pre-emission restart.
	runtime = &TurnService{toolDispatch: fixture.service, admissionResolver: runtime.admissionResolver,
		nudgeState: domain.NewNudgeState(), toolRegistry: NewToolRegistryService(nil, nil), memoryService: NewMemoryService(nil)}
	claim, err := fixture.service.ClaimReadyContinuation(context.Background(), time.Second)
	if err != nil {
		t.Fatal(err)
	}
	if claim.ProviderRequestEmitted {
		t.Fatal("fresh recovery claim was already emitted")
	}
	fixture.setNow(fixture.now.Add(2 * time.Second))
	calls := 0
	runtime.resumeProviderCall = func(_ context.Context, config *TurnConfig, _ string, _ *domain.TurnTrace, _ string,
		messages []domain.Message) (string, []ProviderToolCall, []domain.ProviderCallRecord, bool, error) {
		calls++
		if config.AttemptID != ack.GetAttemptId() || containsStr(config.AvailableTools, proposal.Calls[0].ToolName) {
			t.Fatalf("worker lost new attempt restriction: %+v", config)
		}
		if err := validateToolRecoveryFeedbackTx(fixture.db, snapshot.GetToolApprovalRecovery(), config, messages); err != nil {
			t.Fatal(err)
		}
		return "Continued answer without the denied tool.", nil, nil, false, nil
	}
	if resumed, err := runtime.ResumeReadyToolContinuation(context.Background(), time.Minute); err != nil || !resumed {
		t.Fatalf("resume recovery: resumed=%v err=%v", resumed, err)
	}
	if resumed, err := runtime.ResumeReadyToolContinuation(context.Background(), time.Minute); err != nil || resumed {
		t.Fatalf("duplicate recovery dispatch: resumed=%v err=%v", resumed, err)
	}
	if calls != 1 {
		t.Fatalf("provider dispatch count=%d", calls)
	}
	var turn persistence.AgentTurn
	if err := fixture.db.First(&turn, "id = ?", proposal.TurnID).Error; err != nil {
		t.Fatal(err)
	}
	if turn.Status != string(domain.TurnStatusCompleted) || revisionStringValue(turn.FinalResponse) != "Continued answer without the denied tool." {
		t.Fatalf("recovery failed to complete original Turn: %+v", turn)
	}
	var denied persistence.ToolCall
	if err := fixture.db.Where("tool_call_id = ?", request.ToolCallId).First(&denied).Error; err != nil {
		t.Fatal(err)
	}
	if denied.Status != persistence.ToolCallStatusDenied || denied.ExecutionAttemptCount != 0 || denied.ResultPersisted {
		t.Fatalf("denied tool was executed or converted into a result: %+v", denied)
	}
	assertToolRecoveryCounts(t, fixture, proposal, 2, 1)
}

func TestToolDecisionRecoveryStaleBlockedSettlementCannotInterruptNewAttempt(t *testing.T) {
	fixture, proposal, runtime, request := newToolRecoveryFixture(t)
	if _, err := fixture.service.SubmitDecision(context.Background(), fixture.actorID, request); err != nil {
		t.Fatal(err)
	}
	if _, err := runtime.interruptTurnWithOutcomeErrorForActor(context.Background(), proposal.AgentID,
		proposal.TurnID, proposal.ConversationID, "", "", "tool_batch_blocked", nil, "", proposal.AttemptID); err != nil {
		t.Fatal(err)
	}
	var turn persistence.AgentTurn
	if err := fixture.db.First(&turn, "id = ?", proposal.TurnID).Error; err != nil {
		t.Fatal(err)
	}
	if turn.Status != string(domain.TurnStatusWaitingLocalTool) {
		t.Fatalf("stale source scan interrupted new recovery: %+v", turn)
	}
}

func TestToolDecisionRecoveryMissingFeedbackSettlesWithoutProviderDispatch(t *testing.T) {
	fixture, proposal, runtime, request := newToolRecoveryFixture(t)
	if _, err := fixture.service.SubmitDecision(context.Background(), fixture.actorID, request); err != nil {
		t.Fatal(err)
	}
	if err := fixture.db.Where("turn_id = ? AND role = ?", proposal.TurnID, "tool").
		Delete(&persistence.AgentMessage{}).Error; err != nil {
		t.Fatal(err)
	}
	calls := 0
	runtime.resumeProviderCall = func(context.Context, *TurnConfig, string, *domain.TurnTrace, string, []domain.Message) (string, []ProviderToolCall, []domain.ProviderCallRecord, bool, error) {
		calls++
		return "unexpected", nil, nil, false, nil
	}
	if _, err := runtime.ResumeReadyToolContinuation(context.Background(), time.Minute); err == nil {
		t.Fatal("missing original denial feedback was dispatched")
	}
	if resumed, err := runtime.ResumeReadyToolContinuation(context.Background(), time.Minute); err != nil || resumed {
		t.Fatalf("invalid recovery was released for another dispatch: resumed=%v err=%v", resumed, err)
	}
	if calls != 0 {
		t.Fatalf("invalid recovery made %d provider requests", calls)
	}
	var attempt persistence.TurnAttempt
	if err := fixture.db.Where("turn_id = ?", proposal.TurnID).Order("attempt_index DESC").First(&attempt).Error; err != nil {
		t.Fatal(err)
	}
	if attempt.EndedAt == nil || attempt.Status != string(domain.TurnStatusFailed) {
		t.Fatalf("invalid recovery remained running: %+v", attempt)
	}
}

func TestToolDecisionRecoveryRejectsProviderReproposalBeforePersistence(t *testing.T) {
	fixture, proposal, runtime, request := newToolRecoveryFixture(t)
	ack, err := fixture.service.SubmitDecision(context.Background(), fixture.actorID, request)
	if err != nil {
		t.Fatal(err)
	}
	batch := &persistence.ToolBatch{}
	if err := fixture.db.First(batch, "id = ?", proposal.ToolBatchID).Error; err != nil {
		t.Fatal(err)
	}
	batch.AttemptID = ack.GetRecovery().GetAttemptId()
	config, _, err := runtime.loadToolBatchRuntimeConfig(context.Background(), fixture.db, batch, false)
	if err != nil {
		t.Fatal(err)
	}
	if err := runtime.validateProviderToolCallsBeforePersistence(config, []toolCallEntry{{
		ProviderCallID: "provider-new-id", ToolName: proposal.Calls[0].ToolName, Arguments: "{}",
	}}); err == nil {
		t.Fatal("provider re-proposed the denied tool under a new call ID")
	}
	if !recoveryDeniesTool(config.ToolApprovalRecovery, "another-tool-alias", proposal.Calls[0].CapabilityID) {
		t.Fatal("capability alias escaped the denied identity")
	}
	assertToolRecoveryCounts(t, fixture, proposal, 2, 1)
}

func TestToolDecisionRecoveryCancellationBeforeEmissionNeverDispatches(t *testing.T) {
	fixture, proposal, runtime, request := newToolRecoveryFixture(t)
	if _, err := fixture.service.SubmitDecision(context.Background(), fixture.actorID, request); err != nil {
		t.Fatal(err)
	}
	if err := runtime.cancelTurn(context.Background(), proposal.AgentID, proposal.TurnID, "", ""); err != nil {
		t.Fatal(err)
	}
	runtime.resumeProviderCall = func(context.Context, *TurnConfig, string, *domain.TurnTrace, string, []domain.Message) (string, []ProviderToolCall, []domain.ProviderCallRecord, bool, error) {
		t.Fatal("cancelled recovery dispatched its model")
		return "", nil, nil, false, nil
	}
	if resumed, err := runtime.ResumeReadyToolContinuation(context.Background(), time.Minute); err != nil || resumed {
		t.Fatalf("cancelled recovery was claimed: resumed=%v err=%v", resumed, err)
	}
	var attempt persistence.TurnAttempt
	if err := fixture.db.Where("turn_id = ?", proposal.TurnID).Order("attempt_index DESC").First(&attempt).Error; err != nil {
		t.Fatal(err)
	}
	if attempt.Status != string(domain.TurnStatusCancelled) || attempt.EndedAt == nil {
		t.Fatalf("cancelled recovery lost terminal status: %+v", attempt)
	}
}

func TestToolDecisionRecoveryRechecksAuthorityBeforeEmission(t *testing.T) {
	fixture, proposal, runtime, request := newToolRecoveryFixture(t)
	if _, err := fixture.service.SubmitDecision(context.Background(), fixture.actorID, request); err != nil {
		t.Fatal(err)
	}
	if err := fixture.db.Model(&persistence.AgentCapabilityBinding{}).Where("binding_id = ?", proposal.Calls[0].BindingID).
		Update("enabled", false).Error; err != nil {
		t.Fatal(err)
	}
	runtime.resumeProviderCall = func(context.Context, *TurnConfig, string, *domain.TurnTrace, string, []domain.Message) (string, []ProviderToolCall, []domain.ProviderCallRecord, bool, error) {
		t.Fatal("revoked recovery dispatched its model")
		return "", nil, nil, false, nil
	}
	if _, err := runtime.ResumeReadyToolContinuation(context.Background(), time.Minute); err == nil {
		t.Fatal("recovery ignored authority revocation after admission")
	}
}

func TestToolDecisionRecoveryAppliedSiblingAndDirectionsReachModel(t *testing.T) {
	fixture, proposal, runtime, request := newToolRecoveryFixture(t)
	var sibling persistence.ToolCall
	if err := fixture.db.Where("tool_call_id = ?", request.ToolCallId).First(&sibling).Error; err != nil {
		t.Fatal(err)
	}
	sibling.ID, sibling.ToolCallID, sibling.ApprovalID = "applied-sibling", "applied-sibling", "applied-sibling"
	sibling.ToolName, sibling.Status = "original_applied", persistence.ToolCallStatusSucceeded
	sibling.ResultPersisted, sibling.ResultID = true, "applied-result"
	if err := fixture.db.Create(&sibling).Error; err != nil {
		t.Fatal(err)
	}
	if err := fixture.db.Model(&persistence.ToolBatch{}).Where("id = ?", proposal.ToolBatchID).
		Update("expected_call_count", 2).Error; err != nil {
		t.Fatal(err)
	}
	var assistant persistence.AgentMessage
	if err := fixture.db.First(&assistant, "id = ?", "recovery-assistant").Error; err != nil {
		t.Fatal(err)
	}
	var calls []openAIToolCall
	if err := json.Unmarshal(assistant.ToolCallsJSON, &calls); err != nil {
		t.Fatal(err)
	}
	appliedCall := calls[0]
	appliedCall.ID, appliedCall.Function.Name = sibling.ToolCallID, sibling.ToolName
	calls = append(calls, appliedCall)
	assistant.ToolCallsJSON, _ = json.Marshal(calls)
	if err := fixture.db.Save(&assistant).Error; err != nil {
		t.Fatal(err)
	}
	content := "[original_applied] original result bytes"
	metadata, _ := json.Marshal(map[string]string{"tool_call_id": sibling.ToolCallID})
	for _, row := range []interface{}{
		&persistence.AgentMessage{ID: "applied-message", ConversationID: proposal.ConversationID, TurnID: &proposal.TurnID,
			Role: "tool", Status: "completed", Content: &content, MetadataJSON: metadata, Seq: 2},
		&persistence.ToolResult{ID: sibling.ResultID, ToolCallID: sibling.ToolCallID, MessageID: "applied-message",
			ToolBatchID: proposal.ToolBatchID, TurnID: proposal.TurnID, AttemptID: proposal.AttemptID,
			Status: persistence.ToolReceiptStatusApplied, PayloadHash: "original", BoundedResult: []byte("original result bytes")},
	} {
		if err := fixture.db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	direction, err := fixture.service.SubmitTurnDirection(context.Background(), fixture.actorID, &model.SubmitTurnDirectionRequest{
		ConversationId: proposal.ConversationID, TurnId: proposal.TurnID, AttemptId: proposal.AttemptID,
		ToolBatchId: proposal.ToolBatchID, BoundaryIteration: proposal.Iteration,
		ClientIdempotencyKey: "original-direction", Text: "Preserve A; answer B without its denied tool.",
	})
	if err != nil {
		t.Fatal(err)
	}
	ack, err := fixture.service.SubmitDecision(context.Background(), fixture.actorID, request)
	if err != nil {
		t.Fatal(err)
	}
	runtime.toolRegistry, runtime.memoryService = NewToolRegistryService(nil, nil), NewMemoryService(nil)
	runtime.resumeProviderCall = func(_ context.Context, config *TurnConfig, _ string, _ *domain.TurnTrace, _ string, messages []domain.Message) (string, []ProviderToolCall, []domain.ProviderCallRecord, bool, error) {
		foundResult, foundDirection := false, false
		for _, message := range messages {
			foundResult = foundResult || message.MessageID == "applied-message" && message.Content == content
			foundDirection = foundDirection || message.Content == "Preserve A; answer B without its denied tool."
		}
		if !foundResult || !foundDirection || config.AttemptID != ack.GetRecovery().GetAttemptId() {
			t.Fatalf("model omitted original APPLIED result or direction: %+v", messages)
		}
		return "continued", nil, nil, false, nil
	}
	if resumed, err := runtime.ResumeReadyToolContinuation(context.Background(), time.Minute); err != nil || !resumed {
		t.Fatalf("mixed recovery: resumed=%v err=%v", resumed, err)
	}
	var stored persistence.AgentTurnDirection
	if err := fixture.db.First(&stored, "id = ?", direction.GetDirection().GetDirectionId()).Error; err != nil {
		t.Fatal(err)
	}
	if stored.Status != persistence.TurnDirectionApplied || stored.ConsumedContinuationID != ack.GetRecovery().GetContinuationId() {
		t.Fatalf("direction not consumed once by recovery: %+v", stored)
	}
	var applied persistence.ToolResult
	if err := fixture.db.First(&applied, "id = ?", sibling.ResultID).Error; err != nil || string(applied.BoundedResult) != "original result bytes" {
		t.Fatalf("recovery rewrote original APPLIED result: %+v err=%v", applied, err)
	}
}

func TestPostgresToolDecisionRecoveryConcurrentReplay(t *testing.T) {
	fixture, proposal, _, request := newToolRecoveryFixture(t, openTerminalPostgres(t))
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	type result struct {
		response *model.SubmitToolApprovalDecisionResponse
		err      error
	}
	done := make(chan result, 2)
	for range 2 {
		go func() {
			response, err := fixture.service.SubmitDecision(ctx, fixture.actorID,
				proto.Clone(request).(*model.SubmitToolApprovalDecisionRequest))
			done <- result{response, err}
		}()
	}
	first, second := <-done, <-done
	if first.err != nil || second.err != nil || !first.response.GetAccepted() ||
		!proto.Equal(first.response, second.response) {
		t.Fatalf("competing recovery did not replay one admission: %+v %+v", first, second)
	}
	assertToolRecoveryCounts(t, fixture, proposal, 2, 1)
}

func assertToolRecoveryCounts(t *testing.T, fixture toolDispatchFixture, proposal ToolBatchProposal, attempts, continuations int64) {
	t.Helper()
	for _, item := range []struct {
		value interface{}
		want  int64
	}{{&persistence.TurnAttempt{}, attempts}, {&persistence.ToolContinuation{}, continuations},
		{&persistence.ToolResult{}, 0}} {
		var count int64
		if err := fixture.db.Model(item.value).Where("turn_id = ?", proposal.TurnID).Count(&count).Error; err != nil || count != item.want {
			t.Fatalf("recovery %T count=%d want=%d err=%v", item.value, count, item.want, err)
		}
	}
	var outbox int64
	sourceCalls := fixture.db.Model(&persistence.ToolCall{}).Select("tool_call_id").Where("turn_id = ?", proposal.TurnID)
	if err := fixture.db.Model(&persistence.ToolDispatchOutbox{}).Where("tool_call_id IN (?)", sourceCalls).
		Count(&outbox).Error; err != nil || outbox != 0 {
		t.Fatalf("denial dispatched an outbox request: count=%d err=%v", outbox, err)
	}
}
