package service

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

func TestTerminalTurnContinuationDoesNotStarveNextTask(t *testing.T) {
	for _, status := range []domain.TurnStatus{
		domain.TurnStatusCompleted, domain.TurnStatusFailed,
		domain.TurnStatusCancelled, domain.TurnStatusInterrupted,
	} {
		t.Run(string(status), func(t *testing.T) {
			f := newTurnDirectionFixture(t)
			direction, err := f.service.SubmitTurnDirection(context.Background(), f.config.ActorID, f.request)
			if err != nil {
				t.Fatal(err)
			}
			claim := f.settle(t)
			if err := f.db.Model(claim).Updates(map[string]interface{}{
				"status":   persistence.ToolContinuationStatusReady,
				"lease_id": "", "lease_expires_at": nil,
			}).Error; err != nil {
				t.Fatal(err)
			}
			if err := f.db.Model(&persistence.AgentTurn{}).Where("id = ?", "turn").
				Update("status", string(status)).Error; err != nil {
				t.Fatal(err)
			}
			next := &persistence.ToolContinuation{
				ID: "next-continuation", TurnID: "next-turn", AttemptID: "next-attempt",
				ToolBatchID: "next-batch", Status: persistence.ToolContinuationStatusReady,
				CreatedAt: claim.CreatedAt.Add(time.Second), UpdatedAt: claim.UpdatedAt,
			}
			if err := f.db.Create(next).Error; err != nil {
				t.Fatal(err)
			}
			service := &TurnService{toolDispatch: f.service}
			resumed, err := service.ResumeReadyToolContinuation(context.Background(), time.Minute)
			if err != nil || !resumed {
				t.Fatalf("terminal continuation was released back to the head: resumed=%v err=%v", resumed, err)
			}
			var completed persistence.ToolContinuation
			if err := f.db.First(&completed, "id = ?", claim.ID).Error; err != nil {
				t.Fatal(err)
			}
			if completed.Status != persistence.ToolContinuationStatusCompleted ||
				completed.ProviderRequestEmitted || completed.CompletedAt == nil {
				t.Fatalf("terminal claim was not closed without provider execution: %+v", completed)
			}
			var turn persistence.AgentTurn
			if err := f.db.First(&turn, "id = ?", "turn").Error; err != nil {
				t.Fatal(err)
			}
			var retained persistence.AgentTurnDirection
			if err := f.db.First(&retained, "id = ?", direction.Direction.DirectionId).Error; err != nil {
				t.Fatal(err)
			}
			if turn.Status != string(status) || retained.Status != persistence.TurnDirectionPending ||
				retained.Text != f.request.Text || retained.AppliedAt != nil {
				t.Fatalf("closing stale execution mutated the terminal task or its retained draft: %+v %+v", turn, retained)
			}
			selected, err := f.service.ClaimReadyContinuation(context.Background(), time.Minute)
			if err != nil || selected.ID != next.ID {
				t.Fatalf("old terminal task still starves the next task: %+v err=%v", selected, err)
			}
		})
	}
}

func turnContinuationCancellationFixture(t *testing.T) (toolDispatchFixture, *TurnService, ToolBatchProposal) {
	t.Helper()
	t.Cleanup(setupTestCatalog())
	f := newToolDispatchFixture(t)
	connection, err := f.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	connection.SetMaxOpenConns(1)
	p := f.authorizedProposal(t, "continuation-cancel",
		model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO,
		model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY, true)
	p.Provider, p.Model = "test-provider", "test-model"
	resolver := f.seedPinnedRuntimeAuthority(t, p, 0)
	f.seedContinuationToolInput(t, p)
	if _, err := f.service.ProposeAuthorizedBatch(context.Background(), p); err != nil {
		t.Fatal(err)
	}
	envelope := f.pullSingleEnvelope(t)
	for index, status := range []model.ClientCapabilityReceiptStatus{
		model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_PREPARED,
		model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_APPLIED,
	} {
		receipt := receiptForEnvelope(envelope, uint64(index+1), status)
		if index == 1 {
			receipt.ResultId = "original-continuation-result"
			receipt.BoundedResult = []byte(`{"ok":true,"original":"unchanged"}`)
		}
		if response, err := f.service.SubmitReceipt(context.Background(), f.actorID, f.deviceID,
			f.signedReceiptRequest(t, receipt)); err != nil || !response.GetAccepted() {
			t.Fatalf("original receipt settlement: %+v %v", response, err)
		}
	}
	return f, &TurnService{toolDispatch: f.service, convService: NewConversationService(),
		nudgeState: domain.NewNudgeState(), admissionResolver: resolver}, p
}

func continuationReceiptTruth(t *testing.T, f toolDispatchFixture) string {
	t.Helper()
	var calls []persistence.ToolCall
	var results []persistence.ToolResult
	var batches []persistence.ToolBatch
	var receipts []persistence.ToolReceiptAttempt
	for _, query := range []*gorm.DB{
		f.db.Order("id").Find(&calls), f.db.Order("id").Find(&results),
		f.db.Order("id").Find(&batches), f.db.Order("id").Find(&receipts),
	} {
		if query.Error != nil {
			t.Fatal(query.Error)
		}
	}
	data, err := json.Marshal([]interface{}{calls, results, batches, receipts})
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func continuationCancellationTruth(t *testing.T, f toolDispatchFixture) string {
	t.Helper()
	var turns []persistence.AgentTurn
	var attempts []persistence.TurnAttempt
	var continuations []persistence.ToolContinuation
	var events []persistence.TurnEvent
	var messages []persistence.AgentMessage
	for _, query := range []*gorm.DB{
		f.db.Order("id").Find(&turns), f.db.Order("id").Find(&attempts),
		f.db.Order("id").Find(&continuations), f.db.Order("id").Find(&events),
		f.db.Order("id").Find(&messages),
	} {
		if query.Error != nil {
			t.Fatal(query.Error)
		}
	}
	for index := range attempts {
		attempts[index].UsageJSON = nil
	}
	data, err := json.Marshal([]interface{}{turns, attempts, continuations, events, messages})
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func TestTurnContinuationCancelledCurrentGenerationPersistsProviderAccounting(t *testing.T) {
	for _, outcome := range []struct {
		name                        string
		providerReturnsCancellation bool
	}{
		{"provider_cancellation", true},
		{"late_provider_success", false},
	} {
		t.Run(outcome.name, func(t *testing.T) {
			testCancelledCurrentContinuationProviderAccounting(t, outcome.providerReturnsCancellation)
		})
	}
}

func testCancelledCurrentContinuationProviderAccounting(t *testing.T, providerReturnsCancellation bool) {
	t.Helper()
	f, s, p := turnContinuationCancellationFixture(t)
	initial, releaseInitial := s.RegisterTurn(context.Background(), p.TurnID)
	if _, err := s.bindTurnExecutionAttempt(initial, p.TurnID, p.AttemptID); err != nil {
		t.Fatal(err)
	}
	releaseInitial()
	receiptTruth := continuationReceiptTruth(t, f)
	records := []domain.ProviderCallRecord{
		{Provider: p.Provider, Model: p.Model, InputTokens: 13, OutputTokens: 5,
			Latency: 3 * time.Millisecond, CredentialID: "original-credential"},
		{Provider: p.Provider, Model: p.Model, InputTokens: 17, OutputTokens: 7,
			Latency: 5 * time.Millisecond, CacheHit: true, CredentialID: "original-credential"},
	}
	started := make(chan context.Context, 1)
	allowResponse := make(chan struct{})
	var responseOnce sync.Once
	unblock := func() { responseOnce.Do(func() { close(allowResponse) }) }
	defer unblock()
	var providerCalls atomic.Int32
	s.resumeProviderCall = func(ctx context.Context, config *TurnConfig, _ string,
		_ *domain.TurnTrace, _ string, _ []domain.Message,
	) (string, []ProviderToolCall, []domain.ProviderCallRecord, bool, error) {
		providerCalls.Add(1)
		if config.ExecutionContext != ctx || config.AttemptID != p.AttemptID {
			t.Error("continuation lost its original bound execution context")
		}
		started <- ctx
		<-ctx.Done()
		<-allowResponse
		var callErr error
		if providerReturnsCancellation {
			callErr = ctx.Err()
		}
		return "", nil, records, false, callErr
	}
	worker, cancelWorker := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancelWorker()
	done := make(chan error, 1)
	go func() {
		resumed, err := s.ResumeReadyToolContinuation(worker, time.Minute)
		if !resumed {
			err = errors.Join(err, errors.New("original continuation did not resume"))
		}
		done <- err
	}()
	var execution context.Context
	select {
	case execution = <-started:
	case err := <-done:
		t.Fatalf("continuation exited before provider admission: %v", err)
	case <-worker.Done():
		t.Fatal("continuation did not reach its provider")
	}
	ownership, ok := execution.Value(turnExecutionOwnershipContextKey{}).(turnExecutionOwnership)
	s.activeTurns.Lock()
	registration := s.activeTurnCancel[p.TurnID]
	s.activeTurns.Unlock()
	if !ok || registration.generation != ownership.generation || registration.attemptID != p.AttemptID {
		t.Fatal("continuation was not bound to the original current generation")
	}
	var claim persistence.ToolContinuation
	if err := f.db.First(&claim, "tool_batch_id = ?", p.ToolBatchID).Error; err != nil ||
		claim.Status != persistence.ToolContinuationStatusClaimed || !claim.ProviderRequestEmitted {
		t.Fatalf("original continuation was not emitted under its lease: %+v %v", claim, err)
	}
	request := &model.CancelTurnRequest{TurnId: p.TurnID, ExpectedAttempt: &model.CancelTurnExpectedAttempt{
		ConversationId: p.ConversationID, AttemptId: p.AttemptID}}
	cancelled, err := s.RequestCancelTurn(context.Background(), f.actorID, request)
	if err != nil || cancelled.GetDisposition() != model.TurnCancellationDisposition_TURN_CANCELLATION_DISPOSITION_CANCELLED ||
		cancelled.GetCancellationEventSeq() <= 0 || context.Cause(execution) != errExplicitUserCancellation {
		t.Fatalf("exact cancellation did not signal the original continuation: %+v %v", cancelled, err)
	}
	var terminalAttempt persistence.TurnAttempt
	if err := f.db.First(&terminalAttempt, "id = ?", p.AttemptID).Error; err != nil ||
		terminalAttempt.Status != string(domain.TurnStatusCancelled) || terminalAttempt.EndedAt == nil {
		t.Fatalf("original cancellation was not durable: %+v %v", terminalAttempt, err)
	}
	cancellationTruth := continuationCancellationTruth(t, f)
	unblock()
	if err := <-done; !errors.Is(err, errExplicitUserCancellation) || errors.Is(err, errTurnExecutionSuperseded) ||
		(providerReturnsCancellation && !errors.Is(err, context.Canceled)) {
		t.Fatalf("current continuation did not retain its original cancellation: %v", err)
	}
	var attempt persistence.TurnAttempt
	if err := f.db.First(&attempt, "id = ?", p.AttemptID).Error; err != nil {
		t.Fatal(err)
	}
	var usage domain.TurnUsage
	if err := json.Unmarshal(attempt.UsageJSON, &usage); err != nil {
		t.Fatalf("cancelled current continuation lost measured provider usage: %v", err)
	}
	if usage.TurnID != p.TurnID || usage.AttemptID != p.AttemptID || usage.ProviderCallCount != 2 ||
		usage.InputTokens != 30 || usage.OutputTokens != 12 || usage.ProviderLatency != 8*time.Millisecond ||
		usage.ProviderID != p.Provider || usage.ModelID != p.Model || usage.ToolCallCount != 1 ||
		len(usage.ToolCallIDs) != 1 {
		t.Fatalf("cancelled continuation accounting does not match its measured calls: %+v", usage)
	}
	var trace persistence.TurnTrace
	if err := f.db.First(&trace, "turn_id = ?", p.TurnID).Error; err != nil {
		t.Fatalf("cancelled current continuation lost its durable trace: %v", err)
	}
	expected, err := json.Marshal(records)
	if err != nil {
		t.Fatal(err)
	}
	if string(trace.ProviderCalls) != string(expected) {
		t.Fatalf("cancelled continuation provider trace = %s, want %s", trace.ProviderCalls, expected)
	}
	if continuationCancellationTruth(t, f) != cancellationTruth || continuationReceiptTruth(t, f) != receiptTruth {
		t.Fatal("accounting changed original terminal, event, message, continuation or receipt truth")
	}
	var settled persistence.ToolContinuation
	if err := f.db.First(&settled, "id = ?", claim.ID).Error; err != nil ||
		settled.Status != persistence.ToolContinuationStatusCompleted || settled.CompletedAt == nil ||
		settled.LeaseID != claim.LeaseID || settled.FencingToken != claim.FencingToken ||
		!settled.ProviderRequestEmitted || len(settled.ProviderResponse) != 0 {
		t.Fatalf("accounting changed original continuation lease truth: %+v %v", settled, err)
	}
	replay, err := s.RequestCancelTurn(context.Background(), f.actorID, request)
	if err != nil || !proto.Equal(cancelled, replay) {
		t.Fatalf("exact cancellation replay changed the original response: %+v %v", replay, err)
	}
	if resumed, err := s.ResumeReadyToolContinuation(context.Background(), time.Minute); err != nil || resumed {
		t.Fatalf("cancelled continuation was selected again: %v %v", resumed, err)
	}
	var afterReplay persistence.TurnAttempt
	var traceAfterReplay persistence.TurnTrace
	if err := f.db.First(&afterReplay, "id = ?", attempt.ID).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.First(&traceAfterReplay, "turn_id = ?", p.TurnID).Error; err != nil {
		t.Fatal(err)
	}
	before, _ := json.Marshal(trace)
	after, _ := json.Marshal(traceAfterReplay)
	if string(afterReplay.UsageJSON) != string(attempt.UsageJSON) || string(before) != string(after) ||
		continuationCancellationTruth(t, f) != cancellationTruth || continuationReceiptTruth(t, f) != receiptTruth ||
		providerCalls.Load() != 1 {
		t.Fatal("exact replay repeated the provider or mutated original accounting or cancellation truth")
	}
	s.activeTurns.Lock()
	remaining := len(s.activeTurnCancel)
	s.activeTurns.Unlock()
	if remaining != 0 {
		t.Fatal("cancelled current continuation leaked its original registration")
	}
}

func TestTurnContinuationExactCancellationSignalsBoundContextAndPreservesSuccessor(t *testing.T) {
	f, s, p := turnContinuationCancellationFixture(t)
	initial, releaseInitial := s.RegisterTurn(context.Background(), p.TurnID)
	if _, err := s.bindTurnExecutionAttempt(initial, p.TurnID, p.AttemptID); err != nil {
		t.Fatal(err)
	}
	releaseInitial()
	truth := continuationReceiptTruth(t, f)
	started := make(chan context.Context, 1)
	allowResponse := make(chan struct{})
	var responseOnce sync.Once
	unblock := func() { responseOnce.Do(func() { close(allowResponse) }) }
	defer unblock()
	var providerCalls atomic.Int32
	s.resumeProviderCall = func(ctx context.Context, config *TurnConfig, _ string,
		_ *domain.TurnTrace, _ string, _ []domain.Message,
	) (string, []ProviderToolCall, []domain.ProviderCallRecord, bool, error) {
		providerCalls.Add(1)
		if config.ExecutionContext != ctx || config.AttemptID != p.AttemptID {
			t.Error("continuation did not carry its original bound execution context")
		}
		started <- ctx
		<-ctx.Done()
		<-allowResponse
		return "", nil, []domain.ProviderCallRecord{{
			Provider: p.Provider, Model: p.Model, InputTokens: 999, OutputTokens: 999,
			Latency: time.Second,
		}}, false, ctx.Err()
	}
	worker, cancelWorker := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancelWorker()
	done := make(chan error, 1)
	go func() {
		resumed, err := s.ResumeReadyToolContinuation(worker, time.Minute)
		if !resumed {
			err = errors.Join(err, errors.New("original continuation did not resume"))
		}
		done <- err
	}()
	var execution context.Context
	select {
	case execution = <-started:
	case err := <-done:
		t.Fatalf("continuation exited before provider admission: %v", err)
	case <-worker.Done():
		t.Fatal("continuation did not reach its provider")
	}
	ownership, ok := execution.Value(turnExecutionOwnershipContextKey{}).(turnExecutionOwnership)
	s.activeTurns.Lock()
	registration := s.activeTurnCancel[p.TurnID]
	s.activeTurns.Unlock()
	if !ok || registration.generation != ownership.generation || registration.attemptID != p.AttemptID {
		t.Fatal("in-flight continuation is outside the original attempt registry")
	}
	var claim persistence.ToolContinuation
	if err := f.db.First(&claim, "tool_batch_id = ?", p.ToolBatchID).Error; err != nil ||
		claim.Status != persistence.ToolContinuationStatusClaimed || !claim.ProviderRequestEmitted {
		t.Fatalf("original continuation lease was not emitted: %+v %v", claim, err)
	}
	request := &model.CancelTurnRequest{TurnId: p.TurnID, ExpectedAttempt: &model.CancelTurnExpectedAttempt{
		ConversationId: p.ConversationID, AttemptId: p.AttemptID}}
	cancelled, err := s.RequestCancelTurn(context.Background(), f.actorID, request)
	if err != nil || cancelled.GetDisposition() != model.TurnCancellationDisposition_TURN_CANCELLATION_DISPOSITION_CANCELLED ||
		cancelled.GetCancellationEventSeq() <= 0 {
		t.Fatalf("exact original cancellation: %+v %v", cancelled, err)
	}
	select {
	case <-execution.Done():
	case <-worker.Done():
		t.Fatal("exact cancellation did not signal the actual continuation")
	}
	if context.Cause(execution) != errExplicitUserCancellation {
		t.Fatalf("continuation cancellation cause: %v", context.Cause(execution))
	}
	// Keep the cancelled provider callback in flight while a successor enters
	// the same registry. Old cleanup and exact replay must leave it untouched.
	successor, releaseSuccessor := s.RegisterTurn(context.Background(), p.TurnID)
	defer releaseSuccessor()
	sentinelUsage := []byte(`{"ProviderCallCount":7,"InputTokens":71,"OutputTokens":17}`)
	if err := f.db.Model(&persistence.TurnAttempt{}).Where("id = ?", p.AttemptID).
		Update("usage_json", sentinelUsage).Error; err != nil {
		t.Fatal(err)
	}
	sentinelTrace := persistence.TurnTrace{
		ID: "successor-trace", TurnID: p.TurnID,
		ProviderCalls: []byte(`[{"Provider":"successor","Model":"successor-model","InputTokens":71}]`),
	}
	if err := f.db.Create(&sentinelTrace).Error; err != nil {
		t.Fatal(err)
	}
	cancellationTruth := continuationCancellationTruth(t, f)
	replay, err := s.RequestCancelTurn(context.Background(), f.actorID, request)
	if err != nil || !proto.Equal(cancelled, replay) || context.Cause(successor) != nil {
		t.Fatalf("exact replay changed the successor: %+v %v", replay, err)
	}
	unblock()
	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatalf("original provider did not return cancellation: %v", err)
	}
	s.activeTurns.Lock()
	retained := s.activeTurnCancel[p.TurnID]
	s.activeTurns.Unlock()
	if retained.generation == registration.generation || retained.cancel == nil || context.Cause(successor) != nil {
		t.Fatal("old continuation release removed or cancelled the successor")
	}
	var settled persistence.ToolContinuation
	if err := f.db.First(&settled, "id = ?", claim.ID).Error; err != nil ||
		settled.Status != persistence.ToolContinuationStatusCompleted || settled.CompletedAt == nil ||
		settled.LeaseID != claim.LeaseID || settled.FencingToken != claim.FencingToken ||
		!settled.ProviderRequestEmitted || len(settled.ProviderResponse) != 0 {
		t.Fatalf("cancellation changed original continuation truth: %+v %v", settled, err)
	}
	if continuationReceiptTruth(t, f) != truth || providerCalls.Load() != 1 {
		t.Fatal("cancellation replayed the provider or changed the original receipt")
	}
	var retainedTrace persistence.TurnTrace
	var retainedAttempt persistence.TurnAttempt
	if err := f.db.First(&retainedTrace, "turn_id = ?", p.TurnID).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.First(&retainedAttempt, "id = ?", p.AttemptID).Error; err != nil {
		t.Fatal(err)
	}
	expectedTrace, _ := json.Marshal(sentinelTrace)
	actualTrace, _ := json.Marshal(retainedTrace)
	if string(retainedAttempt.UsageJSON) != string(sentinelUsage) || string(actualTrace) != string(expectedTrace) ||
		continuationCancellationTruth(t, f) != cancellationTruth {
		t.Fatal("superseded callback overwrote successor accounting, trace or original terminal truth")
	}
	var next persistence.TurnAttempt
	if err := f.db.First(&next, "id = ?", p.AttemptID).Error; err != nil {
		t.Fatal(err)
	}
	next.ID, next.AttemptIndex, next.Status, next.EndedAt = "successor-attempt", 2, "running", nil
	if err := f.db.Create(&next).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.Model(&persistence.AgentTurn{}).Where("id = ?", p.TurnID).
		Updates(map[string]interface{}{"status": "running", "ended_at": nil, "terminal_reason": ""}).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := s.bindTurnExecutionAttempt(successor, p.TurnID, next.ID); err != nil {
		t.Fatal(err)
	}
	if response, err := s.RequestCancelTurn(context.Background(), f.actorID, request); err == nil || response != nil ||
		context.Cause(successor) != nil {
		t.Fatal("old exact cancellation affected the new admitted attempt")
	}
	if resumed, err := s.ResumeReadyToolContinuation(context.Background(), time.Minute); err != nil || resumed {
		t.Fatalf("cancelled continuation was selected again: %v %v", resumed, err)
	}
	var current persistence.TurnAttempt
	if err := f.db.First(&current, "id = ?", next.ID).Error; err != nil || current.Status != "running" || current.EndedAt != nil {
		t.Fatalf("successor attempt was changed: %+v %v", current, err)
	}
	releaseSuccessor()
	s.activeTurns.Lock()
	remaining := len(s.activeTurnCancel)
	s.activeTurns.Unlock()
	if remaining != 0 {
		t.Fatal("original registry was not released")
	}
}

func TestTurnContinuationDoesNotReplaceActiveOriginalExecution(t *testing.T) {
	f, s, p := turnContinuationCancellationFixture(t)
	initial, release := s.RegisterTurn(context.Background(), p.TurnID)
	defer release()
	if _, err := s.bindTurnExecutionAttempt(initial, p.TurnID, p.AttemptID); err != nil {
		t.Fatal(err)
	}
	s.activeTurns.Lock()
	original := s.activeTurnCancel[p.TurnID]
	s.activeTurns.Unlock()
	truth := continuationReceiptTruth(t, f)
	s.resumeProviderCall = func(context.Context, *TurnConfig, string, *domain.TurnTrace, string,
		[]domain.Message) (string, []ProviderToolCall, []domain.ProviderCallRecord, bool, error) {
		t.Error("continuation replaced an active original execution")
		return "", nil, nil, false, errors.New("unexpected provider")
	}
	if resumed, err := s.ResumeReadyToolContinuation(context.Background(), time.Minute); err != nil || resumed {
		t.Fatalf("active original execution was not deferred: %v %v", resumed, err)
	}
	s.activeTurns.Lock()
	current := s.activeTurnCancel[p.TurnID]
	s.activeTurns.Unlock()
	if current.generation != original.generation || current.attemptID != original.attemptID || context.Cause(initial) != nil {
		t.Fatal("continuation superseded or rebound the original registration")
	}
	var claim persistence.ToolContinuation
	if err := f.db.First(&claim, "tool_batch_id = ?", p.ToolBatchID).Error; err != nil ||
		claim.Status != persistence.ToolContinuationStatusReady || claim.LeaseID != "" || claim.LeaseExpiresAt != nil ||
		claim.ProviderRequestEmitted || continuationReceiptTruth(t, f) != truth {
		t.Fatalf("deferred original lease/receipt was not released: %+v %v", claim, err)
	}
}

func TestTurnContinuationCancelledBeforeBindingDoesNotAdmitProvider(t *testing.T) {
	f, s, p := turnContinuationCancellationFixture(t)
	truth := continuationReceiptTruth(t, f)
	request := &model.CancelTurnRequest{TurnId: p.TurnID, ExpectedAttempt: &model.CancelTurnExpectedAttempt{
		ConversationId: p.ConversationID, AttemptId: p.AttemptID}}
	var cancelled atomic.Bool
	callback := "cancel-before-continuation-binding"
	if err := f.db.Callback().Query().After("gorm:query").Register(callback, func(tx *gorm.DB) {
		if tx.Statement.Table != "agent_turns" || !cancelled.CompareAndSwap(false, true) {
			return
		}
		if response, err := s.RequestCancelTurn(context.Background(), f.actorID, request); err != nil ||
			response.GetDisposition() != model.TurnCancellationDisposition_TURN_CANCELLATION_DISPOSITION_CANCELLED {
			t.Errorf("cancellation before binding: %+v %v", response, err)
		}
	}); err != nil {
		t.Fatal(err)
	}
	defer f.db.Callback().Query().Remove(callback)
	s.resumeProviderCall = func(context.Context, *TurnConfig, string, *domain.TurnTrace, string,
		[]domain.Message) (string, []ProviderToolCall, []domain.ProviderCallRecord, bool, error) {
		t.Error("cancelled delayed continuation reached provider admission")
		return "", nil, nil, false, errors.New("unexpected provider")
	}
	if resumed, err := s.ResumeReadyToolContinuation(context.Background(), time.Minute); !resumed || err == nil || !cancelled.Load() {
		t.Fatalf("delayed cancelled binding was admitted: %v %v", resumed, err)
	}
	s.activeTurns.Lock()
	remaining := len(s.activeTurnCancel)
	s.activeTurns.Unlock()
	var claim persistence.ToolContinuation
	if err := f.db.First(&claim, "tool_batch_id = ?", p.ToolBatchID).Error; err != nil ||
		claim.Status != persistence.ToolContinuationStatusCompleted || claim.ProviderRequestEmitted ||
		remaining != 0 || continuationReceiptTruth(t, f) != truth {
		t.Fatalf("cancelled admission changed original truth or leaked registry: %+v %v", claim, err)
	}
}
