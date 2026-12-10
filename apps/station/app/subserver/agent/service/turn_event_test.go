package service

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

func TestEmitTurnEventAppliesTurnContext(t *testing.T) {
	var captured TurnEvent
	config := &TurnConfig{
		AgentID:        "agent_1",
		ConversationID: "conv_1",
		EventSink: func(ctx context.Context, event TurnEvent) {
			captured = event
		},
	}

	var svc TurnService
	svc.emitTurnEvent(context.Background(), config, "turn_1", TurnEvent{
		Type:  "tool_call",
		Stage: "dispatch",
	})

	if captured.Type != "tool_call" {
		t.Fatalf("expected tool_call event, got %q", captured.Type)
	}
	if captured.TurnID != "turn_1" {
		t.Fatalf("expected turn id to be applied, got %q", captured.TurnID)
	}
	if captured.AgentID != "agent_1" {
		t.Fatalf("expected agent id to be applied, got %q", captured.AgentID)
	}
	if captured.ConversationID != "conv_1" {
		t.Fatalf("expected conversation id to be applied, got %q", captured.ConversationID)
	}
}

func TestEmitTurnEventPersistsWithoutLiveSink(t *testing.T) {
	db := openConversationAuthorityDB(t, "turn_event_without_sink")
	now := time.Now()
	if err := db.Create(&persistence.Conversation{
		ID:        "conv_persisted",
		AgentID:   "agent_1",
		ActorPTID: "actor_1",
		Title:     "Persisted events",
		Status:    "active",
		CreatedAt: now,
		UpdatedAt: now,
	}).Error; err != nil {
		t.Fatalf("seed conversation: %v", err)
	}
	if err := db.Create(&persistence.AgentTurn{
		ID:             "turn_persisted",
		ConversationID: "conv_persisted",
		AgentID:        "agent_1",
		Status:         string(domain.TurnStatusWaitingLocalTool),
		StartedAt:      now,
	}).Error; err != nil {
		t.Fatalf("seed turn: %v", err)
	}

	svc := TurnService{convService: NewConversationService()}
	svc.emitTurnEvent(context.Background(), &TurnConfig{
		AgentID:        "agent_1",
		ConversationID: "conv_persisted",
	}, "turn_persisted", TurnEvent{
		Type:  "progress",
		Stage: "waiting_local_tool",
	})

	var event persistence.TurnEvent
	if err := db.First(&event, "turn_id = ?", "turn_persisted").Error; err != nil {
		t.Fatalf("load persisted turn event: %v", err)
	}
	if event.EventType != "progress" {
		t.Fatalf("expected progress event, got %q", event.EventType)
	}
}

func TestEmitTurnEventPreservesApprovalRevisionAcrossLiveAndPersistedJSON(t *testing.T) {
	db := openConversationAuthorityDB(t, "turn_event_revision")
	now := time.Now()
	if err := db.Create(&persistence.Conversation{
		ID: "conv_revision", AgentID: "agent_1", ActorPTID: "actor_1",
		Title: "Approval revision", Status: "active", CreatedAt: now, UpdatedAt: now,
	}).Error; err != nil {
		t.Fatalf("seed conversation: %v", err)
	}
	if err := db.Create(&persistence.AgentTurn{
		ID: "turn_revision", ConversationID: "conv_revision", AgentID: "agent_1",
		Status: string(domain.TurnStatusWaitingLocalTool), StartedAt: now,
	}).Error; err != nil {
		t.Fatalf("seed turn: %v", err)
	}
	var live TurnEvent
	svc := TurnService{convService: NewConversationService()}
	for _, revision := range []uint64{9007199254740993, ^uint64(0)} {
		if err := svc.emitTurnEvent(context.Background(), &TurnConfig{
			AgentID: "agent_1", ConversationID: "conv_revision",
			EventSink: func(_ context.Context, event TurnEvent) { live = event },
		}, "turn_revision", TurnEvent{
			Type: "tool_approval_required", ToolCallID: "tool_1",
			ApprovalID: "approval_1", DecisionRevision: revision,
		}); err != nil {
			t.Fatalf("publish approval: %v", err)
		}
		var stored persistence.TurnEvent
		if err := db.Order("event_seq DESC").First(&stored, "turn_id = ?", "turn_revision").Error; err != nil {
			t.Fatalf("read original event: %v", err)
		}
		liveJSON, err := json.Marshal(live)
		if err != nil {
			t.Fatalf("encode live event: %v", err)
		}
		for _, payload := range [][]byte{liveJSON, []byte(stored.Payload)} {
			var decoded map[string]any
			if err := json.Unmarshal(payload, &decoded); err != nil {
				t.Fatalf("decode event: %v", err)
			}
			var restored TurnEvent
			if err := json.Unmarshal(payload, &restored); err != nil {
				t.Fatalf("restore original event: %v", err)
			}
			if _, ok := decoded["decisionRevision"].(string); !ok || restored.DecisionRevision != revision {
				t.Fatalf("approval revision lost: decoded=%v restored=%d expected=%d", decoded["decisionRevision"], restored.DecisionRevision, revision)
			}
		}
	}
}

func TestTurnServiceSaveTurnTraceUpsertsByTurn(t *testing.T) {
	db := openConversationAuthorityDB(t, "turn_trace_upsert")
	if err := db.AutoMigrate(&persistence.TurnTrace{}); err != nil {
		t.Fatalf("migrate turn trace: %v", err)
	}
	now := time.Now()
	if err := db.Create(&persistence.Conversation{
		ID:        "conv_trace",
		AgentID:   "agent_1",
		ActorPTID: "actor_1",
		Title:     "Trace",
		Status:    "active",
		CreatedAt: now,
		UpdatedAt: now,
	}).Error; err != nil {
		t.Fatalf("seed conversation: %v", err)
	}
	if err := db.Create(&persistence.AgentTurn{
		ID:             "turn_trace",
		ConversationID: "conv_trace",
		AgentID:        "agent_1",
		Status:         string(domain.TurnStatusWaitingLocalTool),
		StartedAt:      now,
	}).Error; err != nil {
		t.Fatalf("seed turn: %v", err)
	}

	svc := TurnService{}
	trace := &domain.TurnTrace{
		TraceID: "trace_1",
		TurnID:  "turn_trace",
		ProviderCalls: []domain.ProviderCallRecord{{
			Provider: "provider_1",
			Model:    "model_1",
		}},
	}
	if err := svc.saveTurnTrace(context.Background(), trace); err != nil {
		t.Fatalf("save paused trace: %v", err)
	}
	trace.ProviderCalls = append(trace.ProviderCalls, domain.ProviderCallRecord{
		Provider: "provider_1",
		Model:    "model_2",
	})
	if err := svc.saveTurnTrace(context.Background(), trace); err != nil {
		t.Fatalf("update resumed trace: %v", err)
	}

	var count int64
	if err := db.Model(&persistence.TurnTrace{}).Where("turn_id = ?", trace.TurnID).Count(&count).Error; err != nil {
		t.Fatalf("count turn traces: %v", err)
	}
	if count != 1 {
		t.Fatalf("expected one trace row after resume, got %d", count)
	}
	loaded, err := svc.loadTurnTraceForResume(context.Background(), trace.TurnID)
	if err != nil {
		t.Fatalf("load resumed trace: %v", err)
	}
	if len(loaded.ProviderCalls) != 2 || loaded.ProviderCalls[1].Model != "model_2" {
		t.Fatalf("expected resumed trace update, got %+v", loaded.ProviderCalls)
	}
}

func TestToolProcessingFailurePersistsProviderTraceAndTypedError(t *testing.T) {
	db := openConversationAuthorityDB(t, "tool_processing_failure_trace")
	if err := db.AutoMigrate(&persistence.TurnTrace{}); err != nil {
		t.Fatalf("migrate turn trace: %v", err)
	}
	now := time.Now()
	if err := db.Create(&persistence.Conversation{
		ID:        "conv_unknown_tool",
		AgentID:   "agent_1",
		ActorPTID: "actor_1",
		Title:     "Unknown Tool",
		Status:    "active",
		CreatedAt: now,
		UpdatedAt: now,
	}).Error; err != nil {
		t.Fatalf("seed conversation: %v", err)
	}
	if err := db.Create(&persistence.AgentTurn{
		ID:             "turn_unknown_tool",
		ConversationID: "conv_unknown_tool",
		AgentID:        "agent_1",
		Status:         string(domain.TurnStatusRunning),
		StartedAt:      now,
	}).Error; err != nil {
		t.Fatalf("seed turn: %v", err)
	}
	service := TurnService{}
	trace := &domain.TurnTrace{
		TraceID: "trace_unknown_tool",
		TurnID:  "turn_unknown_tool",
		ProviderCalls: []domain.ProviderCallRecord{{
			Provider: "provider_1",
			Model:    "model_1",
		}},
	}
	processingErr := errcode.NewToolUnknown(
		"foundation_unknown_tool",
		unregisteredProviderToolVersion,
	)

	err := service.persistToolProcessingFailureTrace(
		context.Background(),
		trace,
		processingErr,
	)
	var typedErr *errcode.BizError
	if !errors.As(err, &typedErr) || typedErr.Code != errcode.AgentToolUnknown {
		t.Fatalf("typed Tool error was not preserved: %T %v", err, err)
	}
	loaded, err := service.loadTurnTraceForResume(
		context.Background(),
		trace.TurnID,
	)
	if err != nil {
		t.Fatalf("load failed Tool trace: %v", err)
	}
	if len(loaded.ProviderCalls) != 1 ||
		loaded.ProviderCalls[0].Provider != "provider_1" ||
		loaded.ProviderCalls[0].Model != "model_1" {
		t.Fatalf("failed Tool trace lost Provider attempt: %+v", loaded.ProviderCalls)
	}
}

func TestToolDecisionTurnEventCarriesManualApprovalProjection(t *testing.T) {
	expiresAt := time.Date(2026, 8, 29, 12, 30, 0, 123456789, time.UTC)
	event := toolDecisionTurnEvent(ProposalDecision{
		ToolCallID:       "tool-call-1",
		ToolName:         "local_shell_safe",
		Arguments:        `{"command_ref":"command-1"}`,
		ApprovalID:       "approval-1",
		DecisionRevision: 0,
		ExpiresAt:        expiresAt,
		Status:           persistence.ToolCallStatusWaitingApproval,
	}, 2)

	if event.Type != "tool_approval_required" ||
		event.ToolCallID != "tool-call-1" ||
		event.ToolName != "local_shell_safe" ||
		event.Arguments != `{"command_ref":"command-1"}` ||
		event.ApprovalID != "approval-1" ||
		event.DecisionRevision != 0 ||
		event.ExpiresAt != canonicalToolDeadline(expiresAt).Format(time.RFC3339Nano) ||
		event.Iteration != 2 {
		t.Fatalf("unexpected approval projection: %+v", event)
	}
}

func TestBrowserHandoffDecisionEventOmitsAbsentExpiry(t *testing.T) {
	event := toolDecisionTurnEvent(ProposalDecision{
		ToolCallID: "handoff-1", ToolName: "ask_user", ApprovalID: "approval-1",
		Status: persistence.ToolCallStatusWaitingApproval,
	}, 1)
	raw, err := json.Marshal(event)
	if err != nil {
		t.Fatal(err)
	}
	var projected map[string]any
	if err := json.Unmarshal(raw, &projected); err != nil {
		t.Fatal(err)
	}
	if event.ExpiresAt != "" || projected["expiresAt"] != nil {
		t.Fatalf("durable human wait received a fabricated expiry: %s", raw)
	}
}

func TestCancelTurnCancelsRegisteredExecution(t *testing.T) {
	svc := TurnService{}
	lifecycleCtx, stopLifecycle := context.WithCancel(context.Background())
	svc.SetExecutionLifecycle(lifecycleCtx)
	transportCtx, cancelTransport := context.WithCancel(context.Background())
	ctx, release := svc.RegisterTurn(transportCtx, "turn_1")
	defer release()

	cancelTransport()
	select {
	case <-ctx.Done():
		t.Fatal("transport cancellation must not cancel the semantic turn")
	case <-time.After(25 * time.Millisecond):
	}

	if !svc.cancelActiveTurn("turn_1") {
		t.Fatal("expected active turn cancellation to be accepted")
	}
	select {
	case <-ctx.Done():
	case <-time.After(time.Second):
		t.Fatal("registered turn context was not cancelled")
	}
	if !errors.Is(context.Cause(ctx), errExplicitUserCancellation) {
		t.Fatalf("explicit cancellation cause = %v", context.Cause(ctx))
	}
	if svc.cancelActiveTurn("missing") {
		t.Fatal("missing turn must not report cancellation success")
	}

	lifecycleTurn, releaseLifecycleTurn := svc.RegisterTurn(context.Background(), "turn_2")
	defer releaseLifecycleTurn()
	stopLifecycle()
	select {
	case <-lifecycleTurn.Done():
	case <-time.After(time.Second):
		t.Fatal("Station lifecycle cancellation did not stop detached turn")
	}
	if !errors.Is(context.Cause(lifecycleTurn), context.Canceled) ||
		errors.Is(context.Cause(lifecycleTurn), errExplicitUserCancellation) {
		t.Fatalf("lifecycle cancellation cause = %v", context.Cause(lifecycleTurn))
	}
}

func TestRegisterTurnFencesSupersededRelease(t *testing.T) {
	svc := TurnService{}
	svc.SetExecutionLifecycle(context.Background())

	first, releaseFirst := svc.RegisterTurn(context.Background(), "turn-reused")
	second, releaseSecond := svc.RegisterTurn(context.Background(), "turn-reused")
	defer releaseSecond()

	select {
	case <-first.Done():
	case <-time.After(time.Second):
		t.Fatal("superseded turn registration remained active")
	}
	if !errors.Is(context.Cause(first), errTurnExecutionSuperseded) {
		t.Fatalf("superseded registration cause = %v", context.Cause(first))
	}

	releaseFirst()
	if !svc.cancelActiveTurn("turn-reused") {
		t.Fatal("superseded release deleted the current registration")
	}
	select {
	case <-second.Done():
	case <-time.After(time.Second):
		t.Fatal("current registration did not receive explicit cancellation")
	}
	if !errors.Is(context.Cause(second), errExplicitUserCancellation) {
		t.Fatalf("current registration cause = %v", context.Cause(second))
	}
}

func TestSupersededExecutionCannotRaceNewOwnerTerminalCommit(t *testing.T) {
	db := openConversationAuthorityDB(t, "superseded_execution_terminal_race")
	now := time.Now().UTC()
	if err := db.Create(&persistence.Conversation{
		ID: "conv_generation_race", AgentID: "agent_1", ActorPTID: "actor_1",
		Title: "Generation race", Status: "active", CreatedAt: now, UpdatedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.AgentTurn{
		ID: "turn_generation_race", ConversationID: "conv_generation_race",
		AgentID: "agent_1", Status: string(domain.TurnStatusRunning), StartedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.TurnAttempt{
		ID: "attempt_generation_race", TurnID: "turn_generation_race", AttemptIndex: 1,
		Status: string(domain.TurnStatusRunning), StartedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}

	svc := TurnService{convService: NewConversationService()}
	firstCtx, releaseFirst := svc.RegisterTurn(context.Background(), "turn_generation_race")
	defer releaseFirst()
	secondCtx, releaseSecond := svc.RegisterTurn(context.Background(), "turn_generation_race")
	defer releaseSecond()

	config := &TurnConfig{
		AgentID:        "agent_1",
		ConversationID: "conv_generation_race",
		AttemptID:      "attempt_generation_race",
		Model:          "model-1",
	}
	start := make(chan struct{})
	oldResult := make(chan error, 1)
	newResult := make(chan error, 1)
	go func() {
		<-start
		oldResult <- svc.settleAdmittedTurnAfterError(
			firstCtx,
			config,
			"turn_generation_race",
			"old execution failed",
			errors.New("old provider failure"),
		)
	}()
	go func() {
		<-start
		newResult <- svc.completeTurn(
			secondCtx,
			config,
			"turn_generation_race",
			"new owner answer",
			0,
		)
	}()
	close(start)

	if err := <-oldResult; !errors.Is(err, errTurnExecutionSuperseded) {
		t.Fatalf("old execution result = %v, want superseded", err)
	}
	if err := <-newResult; err != nil {
		t.Fatalf("new owner completion failed: %v", err)
	}

	var turn persistence.AgentTurn
	if err := db.First(&turn, "id = ?", "turn_generation_race").Error; err != nil {
		t.Fatal(err)
	}
	if turn.Status != string(domain.TurnStatusCompleted) ||
		stringValue(turn.FinalResponse) != "new owner answer" {
		t.Fatalf("superseded execution overwrote new owner: %+v", turn)
	}
	var failedEvents int64
	if err := db.Model(&persistence.TurnEvent{}).
		Where("turn_id = ? AND event_type = ?", turn.ID, "error").
		Count(&failedEvents).Error; err != nil {
		t.Fatal(err)
	}
	if failedEvents != 0 {
		t.Fatalf("superseded execution persisted %d failure events", failedEvents)
	}
}

func TestExecutionLifecycleShutdownWaitsForActiveTurnAndWorker(t *testing.T) {
	svc := TurnService{}
	svc.SetExecutionLifecycle(context.Background())

	_, releaseTurn := svc.RegisterTurn(context.Background(), "turn-active-at-shutdown")
	workerRelease := make(chan struct{})
	workerExited := make(chan struct{})
	if !svc.RunExecutionWorker(func(context.Context) {
		defer close(workerExited)
		<-workerRelease
	}) {
		t.Fatal("execution worker was rejected before shutdown")
	}

	timeoutCtx, cancelTimeout := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancelTimeout()
	if err := svc.StopExecutionLifecycle(timeoutCtx); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("shutdown barrier error = %v, want deadline exceeded while work is active", err)
	}

	releaseTurn()
	close(workerRelease)
	select {
	case <-workerExited:
	case <-time.After(time.Second):
		t.Fatal("execution worker did not exit")
	}
	if err := svc.StopExecutionLifecycle(context.Background()); err != nil {
		t.Fatalf("shutdown barrier did not drain: %v", err)
	}
}

func TestLifecycleCancellationInterruptsDirectTurnForRetry(t *testing.T) {
	db := openConversationAuthorityDB(t, "lifecycle_interrupts_direct_turn")
	if err := db.AutoMigrate(
		&persistence.TurnAttempt{},
		&persistence.ToolBatch{},
		&persistence.ToolCall{},
		&persistence.ToolDispatchOutbox{},
		&persistence.ReceiptRecoveryCredential{},
		&persistence.ToolContinuation{},
	); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	if err := db.Create(&persistence.Conversation{
		ID: "conv_lifecycle", AgentID: "agent_1", ActorPTID: "actor_1",
		Title: "Lifecycle", Status: "active", CreatedAt: now, UpdatedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.AgentTurn{
		ID: "turn_lifecycle", ConversationID: "conv_lifecycle", AgentID: "agent_1",
		Status: string(domain.TurnStatusRunning), StartedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.TurnAttempt{
		ID: "attempt_lifecycle", TurnID: "turn_lifecycle", AttemptIndex: 1,
		Status: string(domain.TurnStatusRunning), StartedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	pendingContent := "partial"
	if err := db.Create(&persistence.AgentMessage{
		ID: "message_lifecycle", ConversationID: "conv_lifecycle",
		TurnID: optionalString("turn_lifecycle"), Role: string(domain.MessageRoleAssistant),
		Status: "pending", Content: &pendingContent, Seq: 1,
		CreatedAt: now, UpdatedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}

	lifecycleCtx, stopLifecycle := context.WithCancel(context.Background())
	stopLifecycle()
	svc := TurnService{convService: NewConversationService()}
	err := svc.interruptTurnAfterError(
		lifecycleCtx,
		&TurnConfig{AgentID: "agent_1", ConversationID: "conv_lifecycle"},
		"turn_lifecycle",
		"station_lifecycle_interrupted",
		context.Canceled,
	)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("interrupt result = %v, want context cancellation", err)
	}

	var turn persistence.AgentTurn
	if err := db.First(&turn, "id = ?", "turn_lifecycle").Error; err != nil {
		t.Fatal(err)
	}
	if turn.Status != string(domain.TurnStatusInterrupted) ||
		turn.TerminalReason != "station_lifecycle_interrupted" {
		t.Fatalf("lifecycle cancellation persisted wrong terminal state: %+v", turn)
	}
	if turn.TerminalReason == "cancelled_by_user" {
		t.Fatal("Station lifecycle cancellation was persisted as user cancellation")
	}

	var message persistence.AgentMessage
	if err := db.First(&message, "id = ?", "message_lifecycle").Error; err != nil {
		t.Fatal(err)
	}
	if message.Status != string(domain.TurnStatusInterrupted) {
		t.Fatalf("assistant message status = %q, want interrupted", message.Status)
	}
	var messageError model.ErrorPayload
	if err := json.Unmarshal(message.ErrorJSON, &messageError); err != nil {
		t.Fatalf("decode interrupted assistant error: %v", err)
	}
	assertLifecycleInterruptedJSON(t, message.ErrorJSON)
	assertLifecycleInterruptedPayload(
		t,
		&messageError,
		"turn_lifecycle",
		"station_lifecycle_interrupted",
	)

	var event persistence.TurnEvent
	if err := db.First(
		&event,
		"turn_id = ? AND attempt_id = ? AND event_type = ?",
		"turn_lifecycle",
		"attempt_lifecycle",
		"error",
	).Error; err != nil {
		t.Fatal(err)
	}
	var eventPayload TurnEvent
	if err := json.Unmarshal([]byte(event.Payload), &eventPayload); err != nil {
		t.Fatalf("decode interrupted terminal event: %v", err)
	}
	var eventError model.ErrorPayload
	if err := json.Unmarshal(eventPayload.OutcomeError, &eventError); err != nil {
		t.Fatalf("decode interrupted event outcome: %v", err)
	}
	assertLifecycleInterruptedJSON(t, eventPayload.OutcomeError)
	assertLifecycleInterruptedPayload(
		t,
		&eventError,
		"turn_lifecycle",
		"station_lifecycle_interrupted",
	)
	repeatedEvent, err := svc.interruptTurnWithEvent(
		context.Background(),
		"agent_1",
		"turn_lifecycle",
		"conv_lifecycle",
		"",
		"",
		"must_not_replace_terminal_reason",
	)
	if err != nil {
		t.Fatalf("repeat lifecycle interruption: %v", err)
	}
	if repeatedEvent.Seq != 0 {
		t.Fatalf("repeat lifecycle interruption emitted event: %+v", repeatedEvent)
	}
	var terminalEventCount int64
	if err := db.Model(&persistence.TurnEvent{}).
		Where("turn_id = ? AND event_type = ?", "turn_lifecycle", "error").
		Count(&terminalEventCount).Error; err != nil {
		t.Fatal(err)
	}
	if terminalEventCount != 1 {
		t.Fatalf("repeat lifecycle interruption created %d terminal events", terminalEventCount)
	}
	if err := db.First(&turn, "id = ?", "turn_lifecycle").Error; err != nil {
		t.Fatal(err)
	}
	if turn.TerminalReason != "station_lifecycle_interrupted" {
		t.Fatalf("repeat lifecycle interruption replaced terminal reason: %+v", turn)
	}
}

func TestInterruptTurnEnforcesActorOwnershipAndFencesLateExecution(t *testing.T) {
	db := openConversationAuthorityDB(t, "turn_actor_owned_interrupt")
	if err := db.AutoMigrate(
		&persistence.ToolBatch{},
		&persistence.ToolCall{},
		&persistence.ToolDispatchOutbox{},
		&persistence.ReceiptRecoveryCredential{},
		&persistence.ToolContinuation{},
	); err != nil {
		t.Fatalf("migrate Turn fence models: %v", err)
	}
	now := time.Now().UTC()
	turnID := "turn-owned-interrupt"
	attemptID := "attempt-owned-interrupt"
	batchID := "batch-owned-interrupt"
	records := []interface{}{
		&persistence.Conversation{
			ID:        "conversation-owned-interrupt",
			AgentID:   "agent-1",
			ActorPTID: "ptid:person:owner",
			Title:     "Interrupt",
			Status:    "active",
			CreatedAt: now,
			UpdatedAt: now,
		},
		&persistence.AgentTurn{
			ID:             turnID,
			ConversationID: "conversation-owned-interrupt",
			AgentID:        "agent-1",
			Status:         string(domain.TurnStatusWaitingLocalTool),
			StartedAt:      now,
		},
		&persistence.TurnAttempt{
			ID:           attemptID,
			TurnID:       turnID,
			AttemptIndex: 1,
			Status:       string(domain.TurnStatusWaitingLocalTool),
			StartedAt:    now,
		},
		&persistence.ToolBatch{
			ID: batchID, ActorID: "ptid:person:owner", TurnID: turnID,
			AttemptID: attemptID, ConversationID: "conversation-owned-interrupt",
			AgentID: "agent-1", Provider: "provider", Model: "model",
			SystemPrompt: "system", Iteration: 1, MaxRetries: 1,
			ContextWindowSize: 1024, ExpectedCallCount: 3,
			Status:    persistence.ToolBatchStatusOpen,
			CreatedAt: now, UpdatedAt: now,
		},
		&persistence.ToolCall{
			ID: "call-approved", ActorID: "ptid:person:owner", TurnID: turnID,
			AttemptID: attemptID, ToolBatchID: batchID, ToolName: "tool-ready",
			ToolCallID: "tool-call-approved", CapabilityID: "tool-ready",
			BoundedArguments: []byte(`{}`), ResourceRefs: []byte(`{}`),
			Status:    persistence.ToolCallStatusApproved,
			CreatedAt: now, UpdatedAt: now,
		},
		&persistence.ToolCall{
			ID: "call-dispatched", ActorID: "ptid:person:owner", TurnID: turnID,
			AttemptID: attemptID, ToolBatchID: batchID, ToolName: "tool-a",
			ToolCallID: "tool-call-dispatched", CapabilityID: "tool-a",
			BoundedArguments: []byte(`{}`), ResourceRefs: []byte(`{}`),
			Status:    persistence.ToolCallStatusDispatchCommitted,
			CreatedAt: now, UpdatedAt: now,
		},
		&persistence.ToolCall{
			ID: "call-prepared", ActorID: "ptid:person:owner", TurnID: turnID,
			AttemptID: attemptID, ToolBatchID: batchID, ToolName: "tool-b",
			ToolCallID: "tool-call-prepared", CapabilityID: "tool-b",
			BoundedArguments: []byte(`{}`), ResourceRefs: []byte(`{}`),
			Status:    persistence.ToolCallStatusPrepared,
			CreatedAt: now, UpdatedAt: now,
		},
		&persistence.ToolContinuation{
			ID: "continuation-owned-interrupt", TurnID: turnID,
			AttemptID: attemptID, ToolBatchID: batchID,
			Status:  persistence.ToolContinuationStatusClaimed,
			LeaseID: "continuation-lease", FencingToken: 1,
			CreatedAt: now, UpdatedAt: now,
		},
	}
	for _, record := range records {
		if err := db.Create(record).Error; err != nil {
			t.Fatalf("seed Turn fence record %T: %v", record, err)
		}
	}
	for index, toolCallID := range []string{
		"tool-call-dispatched",
		"tool-call-prepared",
	} {
		if err := db.Create(&persistence.ToolDispatchOutbox{
			RequestID: "request-" + toolCallID,
			ActorID:   "ptid:person:owner", CapabilitySessionID: "session-1",
			TargetDeviceID: "device-1", DispatchSequence: uint64(index + 1),
			ToolCallID: toolCallID, FencingToken: 1,
			PayloadHash: "payload", Envelope: []byte{1},
			ExecutionDeadline:      now.Add(time.Minute),
			ReconciliationDeadline: now.Add(2 * time.Minute),
			CreatedAt:              now,
		}).Error; err != nil {
			t.Fatalf("seed dispatch outbox: %v", err)
		}
		if err := db.Create(&persistence.ReceiptRecoveryCredential{
			ID: "recovery-" + toolCallID, ActorID: "ptid:person:owner",
			DeviceID: "device-1", DeviceSigningKeyID: "key-1",
			RequestID: "request-" + toolCallID, ToolCallID: toolCallID,
			ExecutionClaimID:        "claim-" + toolCallID,
			CapabilityLeaseRevision: 1, FencingToken: 1,
			PayloadHash: "payload", ScopeHash: "scope",
			NonceHash:              "nonce-" + toolCallID,
			ExecutionDeadline:      now.Add(time.Minute),
			ReconciliationDeadline: now.Add(2 * time.Minute),
			IssuedAt:               now, ExpiresAt: now.Add(2 * time.Minute),
		}).Error; err != nil {
			t.Fatalf("seed recovery credential: %v", err)
		}
	}

	svc := TurnService{convService: NewConversationService()}
	executionCtx, release := svc.RegisterTurn(context.Background(), turnID)
	defer release()
	if err := svc.InterruptTurn(
		context.Background(),
		"ptid:person:other",
		turnID,
		"evaluation_cancel_ack_timeout",
	); !isAgentServiceError(err, errcode.AgentNotFound) {
		t.Fatalf("foreign actor interrupt error = %v", err)
	}
	select {
	case <-executionCtx.Done():
		t.Fatal("foreign actor fenced the live Turn")
	default:
	}

	if err := svc.InterruptTurn(
		context.Background(),
		"ptid:person:owner",
		turnID,
		"evaluation_cancel_ack_timeout",
	); err != nil {
		t.Fatalf("interrupt actor-owned Turn: %v", err)
	}
	select {
	case <-executionCtx.Done():
	default:
		t.Fatal("durable interruption did not fence the live execution")
	}
	var turn persistence.AgentTurn
	if err := db.First(&turn, "id = ?", turnID).Error; err != nil {
		t.Fatalf("load interrupted Turn: %v", err)
	}
	if turn.Status != string(domain.TurnStatusInterrupted) ||
		turn.TerminalReason != "evaluation_cancel_ack_timeout" {
		t.Fatalf("Turn was not durably interrupted: %+v", turn)
	}
	var calls []persistence.ToolCall
	if err := db.Order("id ASC").Find(&calls, "turn_id = ?", turnID).Error; err != nil {
		t.Fatalf("load fenced tool calls: %v", err)
	}
	if len(calls) != 3 ||
		calls[0].Status != persistence.ToolCallStatusCancelled ||
		calls[1].Status != persistence.ToolCallStatusUnknownSideEffect ||
		calls[2].Status != persistence.ToolCallStatusUnknownSideEffect {
		t.Fatalf("tool calls were not fenced: %+v", calls)
	}
	if calls[1].ErrorCode != "evaluation_cancel_ack_timeout_after_prepare" ||
		calls[2].ErrorCode != "evaluation_cancel_ack_timeout_after_prepare" {
		t.Fatalf("side-effect-capable calls lost UNKNOWN visibility: %+v", calls)
	}
	var pendingOutbox int64
	if err := db.Model(&persistence.ToolDispatchOutbox{}).
		Where("acknowledged_at IS NULL").
		Count(&pendingOutbox).Error; err != nil {
		t.Fatalf("count pending outbox rows: %v", err)
	}
	if pendingOutbox != 0 {
		t.Fatalf("interruption left %d dispatch envelopes deliverable", pendingOutbox)
	}
	var activeRecovery int64
	if err := db.Model(&persistence.ReceiptRecoveryCredential{}).
		Where("invalidated_at IS NULL").
		Count(&activeRecovery).Error; err != nil {
		t.Fatalf("count active recovery credentials: %v", err)
	}
	if activeRecovery != 0 {
		t.Fatalf("interruption left %d recovery credentials active", activeRecovery)
	}
	var continuation persistence.ToolContinuation
	if err := db.First(
		&continuation,
		"id = ?",
		"continuation-owned-interrupt",
	).Error; err != nil {
		t.Fatalf("load fenced continuation: %v", err)
	}
	if continuation.Status != persistence.ToolContinuationStatusCompleted {
		t.Fatalf("continuation remained executable: %+v", continuation)
	}
	if err := svc.completeTurn(
		context.Background(),
		&TurnConfig{
			AgentID:        "agent-1",
			ConversationID: "conversation-owned-interrupt",
			AttemptID:      attemptID,
		},
		turnID,
		"late result",
		0,
	); err == nil {
		t.Fatal("late Turn result committed after interruption fence")
	}
}

func TestInterruptTurnFailsClosedWhenDurableFenceFails(t *testing.T) {
	db := openConversationAuthorityDB(t, "turn_interrupt_durable_failure")
	if err := db.AutoMigrate(
		&persistence.ToolBatch{},
		&persistence.ToolCall{},
		&persistence.ToolDispatchOutbox{},
		&persistence.ReceiptRecoveryCredential{},
		&persistence.ToolContinuation{},
	); err != nil {
		t.Fatalf("migrate Turn fence models: %v", err)
	}
	now := time.Now().UTC()
	turnID := "turn-interrupt-failure"
	if err := db.Create(&persistence.Conversation{
		ID:        "conversation-interrupt-failure",
		AgentID:   "agent-1",
		ActorPTID: "ptid:person:owner",
		Title:     "Interrupt failure",
		Status:    "active",
		CreatedAt: now,
		UpdatedAt: now,
	}).Error; err != nil {
		t.Fatalf("seed conversation: %v", err)
	}
	if err := db.Create(&persistence.AgentTurn{
		ID:             turnID,
		ConversationID: "conversation-interrupt-failure",
		AgentID:        "agent-1",
		Status:         string(domain.TurnStatusRunning),
		StartedAt:      now,
	}).Error; err != nil {
		t.Fatalf("seed Turn: %v", err)
	}
	if err := db.Create(&persistence.TurnAttempt{
		ID:           "attempt-interrupt-failure",
		TurnID:       turnID,
		AttemptIndex: 1,
		Status:       string(domain.TurnStatusRunning),
		StartedAt:    now,
	}).Error; err != nil {
		t.Fatalf("seed Turn attempt: %v", err)
	}

	svc := TurnService{convService: NewConversationService()}
	executionCtx, release := svc.RegisterTurn(context.Background(), turnID)
	defer release()
	if err := db.Migrator().DropTable(&persistence.TurnEvent{}); err != nil {
		t.Fatalf("remove durable event table: %v", err)
	}
	if err := svc.InterruptTurn(
		context.Background(),
		"ptid:person:owner",
		turnID,
		"evaluation_cancel_ack_timeout",
	); err == nil {
		t.Fatal("interruption succeeded without durable terminal event")
	}
	select {
	case <-executionCtx.Done():
	default:
		t.Fatal("failed durable interruption left live execution unfenced")
	}
	var turn persistence.AgentTurn
	if err := db.First(&turn, "id = ?", turnID).Error; err != nil {
		t.Fatalf("reload rolled-back Turn: %v", err)
	}
	if turn.Status != string(domain.TurnStatusRunning) || turn.EndedAt != nil {
		t.Fatalf("failed durable interruption partially committed: %+v", turn)
	}
}

func TestTerminalPersistenceErrorRemainsClassifiableThroughWrapping(t *testing.T) {
	err := errors.Join(
		errors.New("provider failed"),
		turnTerminalPersistenceError("test terminal transaction", errors.New("database unavailable")),
	)
	if !IsTurnEventPersistenceError(err) {
		t.Fatalf("terminal persistence ownership was lost through wrapping: %v", err)
	}
}

func TestEmitTurnEventFailsClosedWhenPersistenceFails(t *testing.T) {
	db := openConversationAuthorityDB(t, "turn_event_persistence_failure")
	now := time.Now()
	if err := db.Create(&persistence.Conversation{
		ID:        "conv_failure",
		AgentID:   "agent_1",
		ActorPTID: "actor_1",
		Title:     "Persistence failure",
		Status:    "active",
		CreatedAt: now,
		UpdatedAt: now,
	}).Error; err != nil {
		t.Fatalf("seed conversation: %v", err)
	}
	if err := db.Create(&persistence.AgentTurn{
		ID:             "turn_failure",
		ConversationID: "conv_failure",
		AgentID:        "agent_1",
		Status:         string(domain.TurnStatusRunning),
		StartedAt:      now,
	}).Error; err != nil {
		t.Fatalf("seed turn: %v", err)
	}
	if err := db.Migrator().DropTable(&persistence.TurnEvent{}); err != nil {
		t.Fatalf("drop turn event table: %v", err)
	}

	deliveries := 0
	svc := TurnService{convService: NewConversationService()}
	err := svc.emitTurnEvent(context.Background(), &TurnConfig{
		AgentID:        "agent_1",
		ConversationID: "conv_failure",
		EventSink: func(context.Context, TurnEvent) {
			deliveries++
		},
	}, "turn_failure", TurnEvent{Type: "text", Text: "unreplayable"})
	if err == nil {
		t.Fatal("turn event persistence failure must be returned")
	}
	if deliveries != 0 {
		t.Fatalf("persistence failure emitted %d unreplayable live frames", deliveries)
	}
}

func TestCompleteTurnRollsBackAllTerminalStateWhenEventPersistenceFails(t *testing.T) {
	db := openConversationAuthorityDB(t, "turn_terminal_atomicity")
	if err := db.AutoMigrate(&persistence.TurnAttempt{}); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	if err := db.Create(&persistence.Conversation{
		ID: "conv_atomic", AgentID: "agent_1", ActorPTID: "actor_1",
		Title: "Atomic", Status: "active", CreatedAt: now, UpdatedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.AgentTurn{
		ID: "turn_atomic", ConversationID: "conv_atomic", AgentID: "agent_1",
		Status: string(domain.TurnStatusRunning), StartedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.TurnAttempt{
		ID: "attempt_atomic", TurnID: "turn_atomic", AttemptIndex: 1,
		Status: string(domain.TurnStatusRunning), StartedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Migrator().DropTable(&persistence.TurnEvent{}); err != nil {
		t.Fatal(err)
	}

	svc := TurnService{convService: NewConversationService()}
	err := svc.completeTurn(context.Background(), &TurnConfig{
		ConversationID: "conv_atomic",
		AgentID:        "agent_1",
		Model:          "model-1",
	}, "turn_atomic", "answer", 0)
	if err == nil {
		t.Fatal("terminal event failure must abort completion")
	}
	var turn persistence.AgentTurn
	if err := db.First(&turn, "id = ?", "turn_atomic").Error; err != nil {
		t.Fatal(err)
	}
	if turn.Status != string(domain.TurnStatusRunning) || turn.EndedAt != nil {
		t.Fatalf("turn escaped rolled-back terminal transaction: %+v", turn)
	}
	var assistantCount int64
	if err := db.Model(&persistence.AgentMessage{}).
		Where("turn_id = ? AND role = ?", "turn_atomic", string(domain.MessageRoleAssistant)).
		Count(&assistantCount).Error; err != nil {
		t.Fatal(err)
	}
	if assistantCount != 0 {
		t.Fatalf("assistant message escaped rolled-back terminal transaction: %d", assistantCount)
	}
}

func TestCompleteTurnDeliversCommittedTerminalSequence(t *testing.T) {
	db := openConversationAuthorityDB(t, "turn_terminal_live_sequence")
	now := time.Now()
	if err := db.Create(&persistence.Conversation{
		ID: "conv_terminal_live", AgentID: "agent_1", ActorPTID: "actor_1",
		Title: "Terminal live", Status: "active", CreatedAt: now, UpdatedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.AgentTurn{
		ID: "turn_terminal_live", ConversationID: "conv_terminal_live", AgentID: "agent_1",
		Status: string(domain.TurnStatusRunning), StartedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.TurnAttempt{
		ID: "attempt_terminal_live", TurnID: "turn_terminal_live", AttemptIndex: 1,
		Status: string(domain.TurnStatusRunning), StartedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}

	var delivered TurnEvent
	svc := TurnService{convService: NewConversationService()}
	config := &TurnConfig{
		ConversationID: "conv_terminal_live",
		AgentID:        "agent_1",
		AttemptID:      "attempt_terminal_live",
		Model:          "model-1",
		EventSink: func(_ context.Context, event TurnEvent) {
			delivered = event
		},
	}
	if err := svc.completeTurn(context.Background(), config, "turn_terminal_live", "answer", 2); err != nil {
		t.Fatalf("complete turn: %v", err)
	}

	var persisted persistence.TurnEvent
	if err := db.Where("turn_id = ? AND event_type = ?", "turn_terminal_live", "done").
		First(&persisted).Error; err != nil {
		t.Fatal(err)
	}
	if delivered.Type != "done" ||
		delivered.Seq != persisted.EventSeq ||
		delivered.AttemptID != persisted.AttemptID ||
		delivered.Seq == 0 {
		t.Fatalf("live terminal does not match committed sequence: delivered=%+v persisted=%+v", delivered, persisted)
	}
}

func TestFailedTurnDeliversCommittedTerminalSequence(t *testing.T) {
	db := openConversationAuthorityDB(t, "turn_failed_live_sequence")
	now := time.Now()
	if err := db.Create(&persistence.Conversation{
		ID: "conv_failed_live", AgentID: "agent_1", ActorPTID: "actor_1",
		Title: "Failed live", Status: "active", CreatedAt: now, UpdatedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.AgentTurn{
		ID: "turn_failed_live", ConversationID: "conv_failed_live", AgentID: "agent_1",
		Status: string(domain.TurnStatusRunning), StartedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.TurnAttempt{
		ID: "attempt_failed_live", TurnID: "turn_failed_live", AttemptIndex: 1,
		Status: string(domain.TurnStatusRunning), StartedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}

	var delivered TurnEvent
	cause := errors.New("provider failed")
	svc := TurnService{convService: NewConversationService()}
	config := &TurnConfig{
		ConversationID: "conv_failed_live",
		AgentID:        "agent_1",
		AttemptID:      "attempt_failed_live",
		EventSink: func(_ context.Context, event TurnEvent) {
			delivered = event
		},
	}
	if err := svc.failTurnAfterError(
		context.Background(),
		config,
		"turn_failed_live",
		"provider failed",
		cause,
	); !errors.Is(err, cause) {
		t.Fatalf("failure cause changed: %v", err)
	}

	var persisted persistence.TurnEvent
	if err := db.Where("turn_id = ? AND event_type = ?", "turn_failed_live", "error").
		First(&persisted).Error; err != nil {
		t.Fatal(err)
	}
	if delivered.Type != "error" ||
		delivered.Seq != persisted.EventSeq ||
		delivered.AttemptID != persisted.AttemptID ||
		delivered.Seq == 0 {
		t.Fatalf("live failure does not match committed sequence: delivered=%+v persisted=%+v", delivered, persisted)
	}
}

func TestCreateOrReopenTurnRecordRequiresAtomicRetryAdmission(t *testing.T) {
	db := openConversationAuthorityDB(t, "reopen_interrupted_turn")
	now := time.Now().UTC()
	if err := db.Create(&persistence.Conversation{
		ID:        "conv_interrupted",
		AgentID:   "agent_1",
		ActorPTID: "ptid:person:owner",
		Title:     "Interrupted retry",
		Status:    "active",
		CreatedAt: now,
		UpdatedAt: now,
	}).Error; err != nil {
		t.Fatalf("seed conversation: %v", err)
	}
	if err := db.Create(&persistence.AgentTurn{
		ID:             "turn_interrupted",
		ConversationID: "conv_interrupted",
		AgentID:        "agent_1",
		Status:         string(domain.TurnStatusRunning),
		StartedAt:      now,
	}).Error; err != nil {
		t.Fatalf("seed admitted retry turn: %v", err)
	}
	if err := db.Create(&persistence.TurnAttempt{
		ID:           "attempt_interrupted_retry",
		TurnID:       "turn_interrupted",
		AttemptIndex: 2,
		Status:       string(domain.TurnStatusRunning),
		StartedAt:    now,
	}).Error; err != nil {
		t.Fatalf("seed admitted retry attempt: %v", err)
	}

	svc := TurnService{}
	record, err := svc.createOrReopenTurnRecord(context.Background(), &TurnConfig{
		ExistingTurnID: "turn_interrupted",
		ConversationID: "conv_interrupted",
		AttemptID:      "attempt_interrupted_retry",
	}, "question")
	if err != nil {
		t.Fatalf("accept admitted retry turn: %v", err)
	}
	if record.Status != string(domain.TurnStatusRunning) ||
		record.EndedAt != nil ||
		record.TerminalReason != "" {
		t.Fatalf("atomic retry admission was not preserved: %+v", record)
	}
}

func TestExistingRetryAdmissionSettlesEarlyExecutionFailure(t *testing.T) {
	db := openConversationAuthorityDB(t, "retry_early_execution_failure")
	if err := db.AutoMigrate(
		&persistence.ExecutionStep{},
		&persistence.ExecutorLease{},
		&persistence.ToolBatch{},
		&persistence.ToolCall{},
	); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	if err := db.Create(&persistence.Conversation{
		ID: "conv_retry_early_failure", AgentID: "agent_1", ActorPTID: "ptid:person:owner",
		Title: "Retry early failure", Status: "active", CreatedAt: now, UpdatedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.AgentTurn{
		ID: "turn_retry_early_failure", ConversationID: "conv_retry_early_failure",
		AgentID: "agent_1", Status: string(domain.TurnStatusRunning), StartedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.TurnAttempt{
		ID: "attempt_retry_early_failure", TurnID: "turn_retry_early_failure",
		AttemptIndex: 2, Status: string(domain.TurnStatusRunning), StartedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}

	svc := TurnService{convService: NewConversationService()}
	_, err := svc.ExecuteTurn(context.Background(), &TurnConfig{
		ExistingTurnID: "turn_retry_early_failure",
		AttemptID:      "attempt_retry_early_failure",
		AgentID:        "agent_1",
		ActorID:        "ptid:person:owner",
		ConversationID: "conv_retry_early_failure",
		ThinkingMode:   domain.ThinkingModeDisabled,
	}, "question")
	if err == nil {
		t.Fatal("missing runtime admission authority must fail execution")
	}

	var turn persistence.AgentTurn
	if err := db.First(&turn, "id = ?", "turn_retry_early_failure").Error; err != nil {
		t.Fatal(err)
	}
	var attempt persistence.TurnAttempt
	if err := db.First(&attempt, "id = ?", "attempt_retry_early_failure").Error; err != nil {
		t.Fatal(err)
	}
	if turn.Status != string(domain.TurnStatusFailed) ||
		attempt.Status != string(domain.TurnStatusFailed) ||
		turn.EndedAt == nil ||
		attempt.EndedAt == nil {
		t.Fatalf("early retry failure remained active: turn=%+v attempt=%+v", turn, attempt)
	}
	var terminalEvents int64
	if err := db.Model(&persistence.TurnEvent{}).
		Where("turn_id = ? AND attempt_id = ? AND event_type = ?", turn.ID, attempt.ID, "error").
		Count(&terminalEvents).Error; err != nil {
		t.Fatal(err)
	}
	if terminalEvents != 1 {
		t.Fatalf("early retry failure terminal events = %d, want 1", terminalEvents)
	}
}

// This regression matrix proves post-admission preparation failures cannot
// bypass TurnService's durable lifecycle settlement or typed terminal causes.
func TestSettleAdmittedTurnAfterPostAdmissionFailure(t *testing.T) {
	eventPersistenceCause := errors.Join(
		errTurnEventPersistence,
		errors.New("persist progress event"),
	)
	schemaCause := errcode.New(
		errcode.AgentInvalidSourceState,
		http.StatusConflict,
		"build authorized Tool schema context",
		errors.New("schema mismatch"),
	)
	tests := []struct {
		name           string
		context        func() context.Context
		cause          error
		reason         string
		wantStatus     domain.TurnStatus
		wantReason     string
		wantEventType  string
		assertReturned func(*testing.T, error)
	}{
		{
			name:          "turn_event_persistence",
			context:       context.Background,
			cause:         eventPersistenceCause,
			reason:        "failed to persist provider start event",
			wantStatus:    domain.TurnStatusFailed,
			wantReason:    "failed to persist provider start event",
			wantEventType: "error",
			assertReturned: func(t *testing.T, err error) {
				t.Helper()
				if !errors.Is(err, eventPersistenceCause) ||
					!IsTurnEventPersistenceError(err) {
					t.Fatalf("event persistence cause was weakened: %v", err)
				}
			},
		},
		{
			name:          "schema_context",
			context:       context.Background,
			cause:         schemaCause,
			reason:        "failed to build authorized Tool schema context",
			wantStatus:    domain.TurnStatusFailed,
			wantReason:    "failed to build authorized Tool schema context",
			wantEventType: "error",
			assertReturned: func(t *testing.T, err error) {
				t.Helper()
				var bizErr *errcode.BizError
				if !errors.As(err, &bizErr) || bizErr.Code != errcode.AgentInvalidSourceState {
					t.Fatalf("schema-context error lost its typed code: %v", err)
				}
			},
		},
		{
			name: "explicit_cancellation_wins",
			context: func() context.Context {
				ctx, cancel := context.WithCancelCause(context.Background())
				cancel(errExplicitUserCancellation)
				return ctx
			},
			cause:         eventPersistenceCause,
			reason:        "failed to persist provider start event",
			wantStatus:    domain.TurnStatusCancelled,
			wantReason:    "cancelled_by_user",
			wantEventType: "cancelled",
			assertReturned: func(t *testing.T, err error) {
				t.Helper()
				if !errors.Is(err, errExplicitUserCancellation) {
					t.Fatalf("explicit cancellation cause was lost: %v", err)
				}
			},
		},
		{
			name: "station_interruption_wins",
			context: func() context.Context {
				ctx, cancel := context.WithCancel(context.Background())
				cancel()
				return ctx
			},
			cause:         eventPersistenceCause,
			reason:        "failed to persist provider start event",
			wantStatus:    domain.TurnStatusInterrupted,
			wantReason:    "station_lifecycle_interrupted",
			wantEventType: "error",
			assertReturned: func(t *testing.T, err error) {
				t.Helper()
				if !errors.Is(err, context.Canceled) {
					t.Fatalf("Station interruption cause was lost: %v", err)
				}
			},
		},
		{
			name: "runtime_budget_wins",
			context: func() context.Context {
				ctx, cancel := context.WithDeadlineCause(
					context.Background(),
					time.Now().Add(-time.Second),
					wallTimeBudgetExhausted("turn_runtime_budget_wins", 25),
				)
				t.Cleanup(cancel)
				return ctx
			},
			cause:         eventPersistenceCause,
			reason:        "failed to persist provider start event",
			wantStatus:    domain.TurnStatusFailed,
			wantReason:    wallTimeExhaustedReason,
			wantEventType: "error",
			assertReturned: func(t *testing.T, err error) {
				t.Helper()
				var budgetErr *errcode.BizError
				if !errors.As(err, &budgetErr) ||
					budgetErr.Code != errcode.AgentToolBudgetExhausted {
					t.Fatalf("runtime budget error lost its typed code: %v", err)
				}
			},
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			db := openConversationAuthorityDB(t, "post_admission_"+test.name)
			if err := db.AutoMigrate(persistence.AllModels()...); err != nil {
				t.Fatalf("migrate Agent models: %v", err)
			}
			now := time.Now().UTC()
			turnID := "turn_" + test.name
			attemptID := "attempt_" + test.name
			taskID := "task_" + test.name
			stepID := "step_" + test.name
			pendingContent := ""
			assistantStatus := "pending"
			if test.name == "runtime_budget_wins" {
				assistantStatus = "completed"
			}
			records := []struct {
				name  string
				value interface{}
			}{
				{name: "conversation", value: &persistence.Conversation{
					ID: "conv_" + test.name, AgentID: "agent_1", ActorPTID: "actor_1",
					Title: "Post-admission settlement", Status: "active",
					CreatedAt: now, UpdatedAt: now,
				}},
				{name: "turn", value: &persistence.AgentTurn{
					ID: turnID, ConversationID: "conv_" + test.name, AgentID: "agent_1",
					Status: string(domain.TurnStatusRunning), StartedAt: now,
				}},
				{name: "attempt", value: &persistence.TurnAttempt{
					ID: attemptID, TurnID: turnID, AttemptIndex: 1,
					Status: string(domain.TurnStatusRunning), StartedAt: now,
				}},
				{name: "user message", value: &persistence.AgentMessage{
					ID: "user_message_" + test.name, ConversationID: "conv_" + test.name,
					TurnID: &turnID, Role: string(domain.MessageRoleUser),
					Status: "completed", Content: &pendingContent, Seq: 1,
					CreatedAt: now, UpdatedAt: now,
				}},
				{name: "assistant message", value: &persistence.AgentMessage{
					ID: "message_" + test.name, ConversationID: "conv_" + test.name,
					TurnID: &turnID, Role: string(domain.MessageRoleAssistant),
					Status: assistantStatus, Content: &pendingContent, Seq: 2,
					CreatedAt: now, UpdatedAt: now,
				}},
				{name: "task", value: &persistence.TaskRun{
					TaskID: taskID, Title: "Post-admission settlement",
					Surface:        int32(model.TaskSurface_TASK_SURFACE_CHAT),
					Status:         int32(model.CollaborationTaskStatus_COLLABORATION_TASK_STATUS_RUNNING),
					OwnerActorPTID: "actor_1", ConversationID: "conv_" + test.name,
					CreatedAt: now, StartedAt: now, UpdatedAt: now,
				}},
				{name: "step", value: &persistence.ExecutionStep{
					StepID: stepID, TaskID: taskID, AgentID: "agent_1", TurnID: turnID,
					Status:  int32(model.TaskNodeStatus_TASK_NODE_STATUS_RUNNING),
					Attempt: 1, StartedAt: now,
				}},
				{name: "lease", value: &persistence.ExecutorLease{
					LeaseID: "lease_" + test.name, TaskID: taskID, StepID: stepID,
					ExecutorID: "node-test/incarnation-test", ExecutorKind: int32(model.ExecutorKind_EXECUTOR_KIND_STATION_HOSTED),
					OwnerNodeID: "node-test", OwnerIncarnation: "incarnation-test",
					FencingToken: 1, Status: executorLeaseStatusActive, AcquiredAt: now,
					HeartbeatAt: now, ExpiresAt: time.Now().UTC().Add(time.Minute),
				}},
			}
			for _, record := range records {
				if err := db.Create(record.value).Error; err != nil {
					t.Fatalf("seed %s: %v", record.name, err)
				}
			}

			config := &TurnConfig{
				AgentID: "agent_1", ConversationID: "conv_" + test.name,
				TaskID: taskID, StepID: stepID, AttemptID: attemptID,
				ExecutorLeaseID:   "lease_" + test.name,
				LeaseFencingToken: 1,
			}
			err := (&TurnService{
				convService: NewConversationService(),
				chatTaskService: NewChatTaskService(nil, ChatTaskExecutorIdentity{
					NodeID:      "node-test",
					Incarnation: "incarnation-test",
				}),
			}).
				settleAdmittedTurnAfterError(
					test.context(),
					config,
					turnID,
					test.reason,
					test.cause,
				)
			test.assertReturned(t, err)

			var turn persistence.AgentTurn
			if err := db.First(&turn, "id = ?", turnID).Error; err != nil {
				t.Fatal(err)
			}
			var attempt persistence.TurnAttempt
			if err := db.First(&attempt, "id = ?", attemptID).Error; err != nil {
				t.Fatal(err)
			}
			var message persistence.AgentMessage
			if err := db.First(&message, "id = ?", "message_"+test.name).Error; err != nil {
				t.Fatal(err)
			}
			if turn.Status != string(test.wantStatus) || turn.TerminalReason != test.wantReason ||
				turn.EndedAt == nil {
				t.Fatalf("turn remained nonterminal: %+v", turn)
			}
			if attempt.Status != string(test.wantStatus) || attempt.EndedAt == nil {
				t.Fatalf("attempt remained nonterminal: %+v", attempt)
			}
			if test.name != "runtime_budget_wins" &&
				message.Status != string(test.wantStatus) {
				t.Fatalf("assistant message remained nonterminal: %+v", message)
			}
			if test.name == "runtime_budget_wins" {
				if message.Status != "completed" {
					t.Fatalf("completed tool projection was rewritten: %+v", message)
				}
				message = persistence.AgentMessage{}
				if err := db.Where(
					"turn_id = ? AND role = ? AND status = ?",
					turnID,
					string(domain.MessageRoleAssistant),
					string(domain.TurnStatusFailed),
				).Order("seq DESC").First(&message).Error; err != nil {
					t.Fatalf("load runtime-budget assistant outcome: %v", err)
				}
				var messageError model.ErrorPayload
				if err := json.Unmarshal(message.ErrorJSON, &messageError); err != nil {
					t.Fatalf("decode runtime-budget assistant error: %v", err)
				}
				if messageError.GetErrorType() != string(errcode.AgentToolBudgetExhausted) ||
					messageError.GetLocaleKey() != errcode.AgentToolBudgetExhaustedLocaleKey ||
					len(messageError.GetDetails()) != 3 ||
					messageError.GetDetails()["turn_id"] != turnID ||
					messageError.GetDetails()["budget_kind"] != "wall_time" ||
					messageError.GetDetails()["limit"] != "25" {
					t.Fatalf("assistant message lost canonical budget error: %+v", messageError)
				}
			}
			var terminalSteps int64
			if err := db.Model(&persistence.ExecutionStep{}).
				Where(
					"step_id = ? AND status = ? AND ended_at IS NOT NULL",
					stepID,
					int32(model.TaskNodeStatus_TASK_NODE_STATUS_FAILED),
				).
				Count(&terminalSteps).Error; err != nil {
				t.Fatal(err)
			}
			if terminalSteps != 1 {
				t.Fatalf("task step remained nonterminal: count=%d", terminalSteps)
			}
			var releasedLeases int64
			if err := db.Model(&persistence.ExecutorLease{}).
				Where("lease_id = ? AND status = ?", "lease_"+test.name, executorLeaseStatusReleased).
				Count(&releasedLeases).Error; err != nil {
				t.Fatal(err)
			}
			if releasedLeases != 1 {
				t.Fatalf("task lease remained active: count=%d", releasedLeases)
			}
			var event persistence.TurnEvent
			if err := db.First(
				&event,
				"turn_id = ? AND attempt_id = ? AND event_type = ?",
				turnID,
				attemptID,
				test.wantEventType,
			).Error; err != nil {
				t.Fatalf("load terminal TurnEvent: %v", err)
			}
			if test.name == "runtime_budget_wins" {
				var payload TurnEvent
				if err := json.Unmarshal([]byte(event.Payload), &payload); err != nil {
					t.Fatalf("decode runtime-budget TurnEvent: %v", err)
				}
				if payload.ErrorType != string(errcode.AgentToolBudgetExhausted) ||
					payload.LocaleKey != errcode.AgentToolBudgetExhaustedLocaleKey ||
					payload.Retryable == nil ||
					*payload.Retryable ||
					payload.Terminal == nil ||
					!*payload.Terminal ||
					len(payload.Details) != 3 ||
					payload.Details["turn_id"] != turnID ||
					payload.Details["budget_kind"] != "wall_time" ||
					payload.Details["limit"] != "25" {
					t.Fatalf("runtime-budget TurnEvent lost canonical payload: %+v", payload)
				}
			}
		})
	}
}

func TestRequestCancelWaitingToolPersistsCancelledEvent(t *testing.T) {
	db := openConversationAuthorityDB(t, "cancel_waiting_tool_event")
	if err := db.AutoMigrate(
		&persistence.TurnAttempt{},
		&persistence.ToolCall{},
		&persistence.ToolBatch{},
		&persistence.ToolDispatchOutbox{},
		&persistence.ReceiptRecoveryCredential{},
		&persistence.ToolContinuation{},
	); err != nil {
		t.Fatalf("migrate cancellation dependencies: %v", err)
	}
	now := time.Now()
	if err := db.Create(&persistence.Conversation{
		ID:        "conv_cancel",
		AgentID:   "agent_1",
		ActorPTID: "actor_1",
		Title:     "Cancel waiting tool",
		Status:    "active",
		CreatedAt: now,
		UpdatedAt: now,
	}).Error; err != nil {
		t.Fatalf("seed conversation: %v", err)
	}
	if err := db.Create(&persistence.AgentTurn{
		ID:             "turn_cancel",
		ConversationID: "conv_cancel",
		AgentID:        "agent_1",
		Status:         string(domain.TurnStatusWaitingLocalTool),
		StartedAt:      now,
	}).Error; err != nil {
		t.Fatalf("seed turn: %v", err)
	}
	if err := db.Create(&persistence.TurnAttempt{
		ID:           "attempt_cancel",
		TurnID:       "turn_cancel",
		AttemptIndex: 1,
		Status:       string(domain.TurnStatusWaitingLocalTool),
		StartedAt:    now,
	}).Error; err != nil {
		t.Fatalf("seed turn attempt: %v", err)
	}
	if err := db.Create(&persistence.AgentMessage{
		ID:             "message_cancel",
		ConversationID: "conv_cancel",
		TurnID:         optionalString("turn_cancel"),
		Role:           string(domain.MessageRoleAssistant),
		Status:         "pending",
		Content:        optionalString("partial"),
		Seq:            1,
		CreatedAt:      now,
		UpdatedAt:      now,
	}).Error; err != nil {
		t.Fatalf("seed assistant message: %v", err)
	}
	if err := db.Create(&persistence.ToolBatch{
		ID: "batch_cancel", ActorID: "actor_1", TurnID: "turn_cancel",
		AttemptID: "attempt_cancel", ConversationID: "conv_cancel",
		AgentID: "agent_1", Provider: "provider", Model: "model",
		SystemPrompt: "system", Iteration: 1, MaxRetries: 1,
		ContextWindowSize: 1024, ExpectedCallCount: 1,
		Status:    persistence.ToolBatchStatusOpen,
		CreatedAt: now, UpdatedAt: now,
	}).Error; err != nil {
		t.Fatalf("seed tool batch: %v", err)
	}
	if err := db.Create(&persistence.ToolCall{
		ID: "call_cancel", ActorID: "actor_1", TurnID: "turn_cancel",
		AttemptID: "attempt_cancel", ToolBatchID: "batch_cancel",
		ToolName: "tool-a", ToolCallID: "tool-call-cancel",
		CapabilityID: "tool-a", BoundedArguments: []byte(`{}`),
		ResourceRefs: []byte(`{}`),
		Status:       persistence.ToolCallStatusDispatchCommitted,
		CreatedAt:    now, UpdatedAt: now,
	}).Error; err != nil {
		t.Fatalf("seed dispatched tool call: %v", err)
	}
	if err := db.Create(&persistence.ToolDispatchOutbox{
		RequestID: "request-tool-call-cancel",
		ActorID:   "actor_1", CapabilitySessionID: "session-1",
		TargetDeviceID: "device-1", DispatchSequence: 1,
		ToolCallID: "tool-call-cancel", FencingToken: 1,
		PayloadHash: "payload", Envelope: []byte{1},
		ExecutionDeadline:      now.Add(time.Minute),
		ReconciliationDeadline: now.Add(2 * time.Minute),
		CreatedAt:              now,
	}).Error; err != nil {
		t.Fatalf("seed dispatch outbox: %v", err)
	}
	if err := db.Create(&persistence.ReceiptRecoveryCredential{
		ID: "recovery-tool-call-cancel", ActorID: "actor_1",
		DeviceID: "device-1", DeviceSigningKeyID: "key-1",
		RequestID: "request-tool-call-cancel", ToolCallID: "tool-call-cancel",
		ExecutionClaimID:        "claim-tool-call-cancel",
		CapabilityLeaseRevision: 1, FencingToken: 1,
		PayloadHash: "payload", ScopeHash: "scope",
		NonceHash:              "nonce-tool-call-cancel",
		ExecutionDeadline:      now.Add(time.Minute),
		ReconciliationDeadline: now.Add(2 * time.Minute),
		IssuedAt:               now, ExpiresAt: now.Add(2 * time.Minute),
	}).Error; err != nil {
		t.Fatalf("seed recovery credential: %v", err)
	}

	svc := TurnService{convService: NewConversationService()}
	response, err := svc.RequestCancelTurn(context.Background(), "actor_1", &model.CancelTurnRequest{TurnId: "turn_cancel"})
	if err != nil {
		t.Fatalf("cancel waiting turn: %v", err)
	}
	if response.GetTurn().GetStatus() != model.AgentTurnStatus_AGENT_TURN_STATUS_CANCELLED ||
		response.GetDisposition() != model.TurnCancellationDisposition_TURN_CANCELLATION_DISPOSITION_CANCELLED {
		t.Fatalf("cancel response = %v, want cancelled", response)
	}

	var event persistence.TurnEvent
	if err := db.First(&event, "turn_id = ? AND event_type = ?", "turn_cancel", "cancelled").Error; err != nil {
		t.Fatalf("load cancelled event: %v", err)
	}
	if event.EventSeq != 1 {
		t.Fatalf("cancelled event sequence = %d, want 1", event.EventSeq)
	}
	var payload TurnEvent
	if err := json.Unmarshal([]byte(event.Payload), &payload); err != nil {
		t.Fatalf("decode cancelled event payload: %v", err)
	}
	var eventError model.ErrorPayload
	if err := json.Unmarshal(payload.OutcomeError, &eventError); err != nil {
		t.Fatalf("decode cancelled event outcome: %v", err)
	}
	assertLifecycleCancelledJSON(t, payload.OutcomeError)
	assertLifecycleCancelledPayload(t, &eventError, "turn_cancel")

	var message persistence.AgentMessage
	if err := db.First(&message, "id = ?", "message_cancel").Error; err != nil {
		t.Fatalf("load cancelled assistant message: %v", err)
	}
	if message.Status != string(domain.TurnStatusCancelled) {
		t.Fatalf("assistant message status = %q, want cancelled", message.Status)
	}
	var messageError model.ErrorPayload
	if err := json.Unmarshal(message.ErrorJSON, &messageError); err != nil {
		t.Fatalf("decode cancelled assistant error: %v", err)
	}
	assertLifecycleCancelledJSON(t, message.ErrorJSON)
	assertLifecycleCancelledPayload(t, &messageError, "turn_cancel")
	var call persistence.ToolCall
	if err := db.First(&call, "id = ?", "call_cancel").Error; err != nil {
		t.Fatalf("load fenced tool call: %v", err)
	}
	if call.Status != persistence.ToolCallStatusUnknownSideEffect {
		t.Fatalf("dispatch-committed call status = %q", call.Status)
	}
	var pendingOutbox int64
	if err := db.Model(&persistence.ToolDispatchOutbox{}).
		Where("request_id = ? AND acknowledged_at IS NULL", "request-tool-call-cancel").
		Count(&pendingOutbox).Error; err != nil {
		t.Fatalf("count pending cancellation outbox: %v", err)
	}
	if pendingOutbox != 0 {
		t.Fatalf("cancel left %d dispatch envelopes deliverable", pendingOutbox)
	}
	var activeRecovery int64
	if err := db.Model(&persistence.ReceiptRecoveryCredential{}).
		Where("id = ? AND invalidated_at IS NULL", "recovery-tool-call-cancel").
		Count(&activeRecovery).Error; err != nil {
		t.Fatalf("count active cancellation recovery credential: %v", err)
	}
	if activeRecovery != 0 {
		t.Fatalf("cancel left %d recovery credentials active", activeRecovery)
	}
}

func assertLifecycleCancelledJSON(t *testing.T, encoded []byte) {
	t.Helper()
	var payload map[string]interface{}
	if err := json.Unmarshal(encoded, &payload); err != nil {
		t.Fatalf("decode lifecycle cancellation JSON: %v", err)
	}
	retryable, retryablePresent := payload["retryable"]
	terminal, terminalPresent := payload["terminal"]
	if !retryablePresent || retryable != false || !terminalPresent || terminal != true {
		t.Fatalf("lifecycle cancellation booleans are incomplete: %+v", payload)
	}
}

func assertLifecycleCancelledPayload(
	t *testing.T,
	payload *model.ErrorPayload,
	turnID string,
) {
	t.Helper()
	if payload == nil ||
		payload.GetError() != errcode.AgentLifecycleCancelledLocaleKey ||
		payload.GetErrorType() != string(errcode.AgentLifecycleCancelled) ||
		payload.GetLocaleKey() != errcode.AgentLifecycleCancelledLocaleKey ||
		payload.GetRetryable() ||
		!payload.GetTerminal() ||
		len(payload.GetDetails()) != 2 ||
		payload.GetDetails()["resource_kind"] != "turn" ||
		payload.GetDetails()["resource_id"] != turnID {
		t.Fatalf("lifecycle cancellation payload = %+v", payload)
	}
}

func assertLifecycleInterruptedJSON(t *testing.T, encoded []byte) {
	t.Helper()
	var payload map[string]interface{}
	if err := json.Unmarshal(encoded, &payload); err != nil {
		t.Fatalf("decode lifecycle interruption JSON: %v", err)
	}
	retryable, retryablePresent := payload["retryable"]
	terminal, terminalPresent := payload["terminal"]
	if !retryablePresent || retryable != true || !terminalPresent || terminal != true {
		t.Fatalf("lifecycle interruption booleans are incomplete: %+v", payload)
	}
}

func assertLifecycleInterruptedPayload(
	t *testing.T,
	payload *model.ErrorPayload,
	turnID string,
	reasonCode string,
) {
	t.Helper()
	if payload == nil ||
		payload.GetError() != errcode.AgentLifecycleInterruptedLocaleKey ||
		payload.GetErrorType() != string(errcode.AgentLifecycleInterrupted) ||
		payload.GetLocaleKey() != errcode.AgentLifecycleInterruptedLocaleKey ||
		!payload.GetRetryable() ||
		!payload.GetTerminal() ||
		len(payload.GetDetails()) != 2 ||
		payload.GetDetails()["turn_id"] != turnID ||
		payload.GetDetails()["reason_code"] != reasonCode {
		t.Fatalf("lifecycle interruption payload = %+v", payload)
	}
}

func TestRequestCancelMissingTurnReturnsTypedNotFound(t *testing.T) {
	openConversationAuthorityDB(t, "cancel_missing_turn")
	svc := TurnService{convService: NewConversationService()}

	_, err := svc.RequestCancelTurn(
		context.Background(),
		"actor_1",
		&model.CancelTurnRequest{TurnId: "missing_turn"},
	)
	var businessError *errcode.BizError
	if !errors.As(err, &businessError) {
		t.Fatalf("cancel missing turn error = %T %v, want BizError", err, err)
	}
	if businessError.Code != errcode.AgentNotFound ||
		businessError.HTTPStatus != http.StatusNotFound {
		t.Fatalf("cancel missing turn error = %+v, want typed not found", businessError)
	}
}

func TestRequestCancelDoesNotSignalBeforeDurableCommit(t *testing.T) {
	db := openConversationAuthorityDB(t, "cancel_crash_order")
	now := time.Now()
	if err := db.Create(&persistence.Conversation{
		ID: "conv_cancel_crash", AgentID: "agent_1", ActorPTID: "actor_1",
		Title: "Cancel crash order", Status: "active", CreatedAt: now, UpdatedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.AgentTurn{
		ID: "turn_cancel_crash", ConversationID: "conv_cancel_crash",
		AgentID: "agent_1", Status: string(domain.TurnStatusRunning), StartedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}

	svc := TurnService{convService: NewConversationService()}
	executionCtx, release := svc.RegisterTurn(context.Background(), "turn_cancel_crash")
	defer release()
	if _, err := svc.bindTurnExecutionAttempt(executionCtx, "turn_cancel_crash", ""); err != nil {
		t.Fatal(err)
	}
	if err := db.Migrator().DropTable(&persistence.TurnEvent{}); err != nil {
		t.Fatal(err)
	}

	if _, err := svc.RequestCancelTurn(context.Background(), "actor_1", &model.CancelTurnRequest{TurnId: "turn_cancel_crash"}); err == nil {
		t.Fatal("cancellation must fail when durable terminal event cannot commit")
	}
	select {
	case <-executionCtx.Done():
		t.Fatal("live execution was signalled before durable cancellation committed")
	default:
	}
	var turn persistence.AgentTurn
	if err := db.First(&turn, "id = ?", "turn_cancel_crash").Error; err != nil {
		t.Fatal(err)
	}
	if turn.Status != string(domain.TurnStatusRunning) {
		t.Fatalf("failed cancellation transaction changed turn status to %q", turn.Status)
	}
}

func TestRequestCancelRejectsDurableTerminalWinnerWithoutMutation(t *testing.T) {
	for _, terminalStatus := range []domain.TurnStatus{
		domain.TurnStatusCompleted,
		domain.TurnStatusFailed,
		domain.TurnStatusCancelled,
		domain.TurnStatusInterrupted,
	} {
		t.Run(string(terminalStatus), func(t *testing.T) {
			db := openConversationAuthorityDB(t, "cancel_terminal_winner_"+string(terminalStatus))
			now := time.Now()
			conversationID := "conv_cancel_winner_" + string(terminalStatus)
			turnID := "turn_cancel_winner_" + string(terminalStatus)
			if err := db.Create(&persistence.Conversation{
				ID: conversationID, AgentID: "agent_1", ActorPTID: "actor_1",
				Title: "Cancel terminal winner", Status: "active", CreatedAt: now, UpdatedAt: now,
			}).Error; err != nil {
				t.Fatal(err)
			}
			turn := persistence.AgentTurn{
				ID: turnID, ConversationID: conversationID,
				AgentID: "agent_1", Status: string(terminalStatus), StartedAt: now, EndedAt: &now,
			}
			if err := db.Create(&turn).Error; err != nil {
				t.Fatal(err)
			}
			before, err := json.Marshal(turn)
			if err != nil {
				t.Fatal(err)
			}

			svc := TurnService{convService: NewConversationService()}
			executionCtx, release := svc.RegisterTurn(context.Background(), turnID)
			defer release()

			_, err = svc.RequestCancelTurn(context.Background(), "actor_1", &model.CancelTurnRequest{TurnId: turnID})
			var businessError *errcode.BizError
			if !errors.As(err, &businessError) {
				t.Fatalf("request cancellation error = %T %v, want BizError", err, err)
			}
			if businessError.Code != errcode.AgentLifecycleTerminalMutation {
				t.Fatalf("error code = %q, want %q", businessError.Code, errcode.AgentLifecycleTerminalMutation)
			}
			if businessError.Payload == nil ||
				businessError.Payload.GetErrorType() != string(errcode.AgentLifecycleTerminalMutation) ||
				businessError.Payload.GetLocaleKey() != errcode.AgentLifecycleTerminalMutationLocaleKey ||
				businessError.Payload.GetRetryable() ||
				!businessError.Payload.GetTerminal() ||
				businessError.Payload.GetDetails()["resource_id"] != turnID ||
				businessError.Payload.GetDetails()["terminal_status"] != string(terminalStatus) {
				t.Fatalf("terminal mutation payload = %+v", businessError.Payload)
			}
			select {
			case <-executionCtx.Done():
				t.Fatalf("terminal winner was signalled as cancelled: %v", context.Cause(executionCtx))
			default:
			}

			var reloaded persistence.AgentTurn
			if err := db.First(&reloaded, "id = ?", turnID).Error; err != nil {
				t.Fatal(err)
			}
			after, err := json.Marshal(reloaded)
			if err != nil {
				t.Fatal(err)
			}
			if string(after) != string(before) {
				t.Fatalf("terminal turn mutated:\nbefore=%s\nafter=%s", before, after)
			}
			var cancellationEvents int64
			if err := db.Model(&persistence.TurnEvent{}).
				Where("turn_id = ?", turnID).
				Count(&cancellationEvents).Error; err != nil {
				t.Fatal(err)
			}
			if cancellationEvents != 0 {
				t.Fatalf("terminal winner produced %d events", cancellationEvents)
			}
		})
	}
}

func TestRequestCancelAllowsCurrentExecutionToFinalizeUsageAndTrace(t *testing.T) {
	db := openConversationAuthorityDB(t, "cancelled_execution_usage_trace")
	if err := db.AutoMigrate(
		&persistence.ToolCall{},
		&persistence.ToolBatch{},
		&persistence.ToolDispatchOutbox{},
		&persistence.ReceiptRecoveryCredential{},
		&persistence.ToolContinuation{},
		&persistence.TurnTrace{},
	); err != nil {
		t.Fatalf("migrate cancellation finalization dependencies: %v", err)
	}
	now := time.Now().UTC()
	if err := db.Create(&persistence.Conversation{
		ID: "conv_cancel_usage", AgentID: "agent_1", ActorPTID: "actor_1",
		Title: "Cancelled usage", Status: "active", CreatedAt: now, UpdatedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.AgentTurn{
		ID: "turn_cancel_usage", ConversationID: "conv_cancel_usage",
		AgentID: "agent_1", Status: string(domain.TurnStatusRunning), StartedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.TurnAttempt{
		ID: "attempt_cancel_usage", TurnID: "turn_cancel_usage", AttemptIndex: 1,
		Status: string(domain.TurnStatusRunning), StartedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}

	svc := TurnService{convService: NewConversationService()}
	executionCtx, release := svc.RegisterTurn(context.Background(), "turn_cancel_usage")
	defer release()
	if _, err := svc.bindTurnExecutionAttempt(executionCtx, "turn_cancel_usage", "attempt_cancel_usage"); err != nil {
		t.Fatal(err)
	}

	response, err := svc.RequestCancelTurn(context.Background(), "actor_1", &model.CancelTurnRequest{TurnId: "turn_cancel_usage"})
	if err != nil {
		t.Fatalf("request cancellation: %v", err)
	}
	if response.GetTurn().GetStatus() != model.AgentTurnStatus_AGENT_TURN_STATUS_CANCELLED ||
		response.GetDisposition() != model.TurnCancellationDisposition_TURN_CANCELLATION_DISPOSITION_CANCELLED {
		t.Fatalf("cancel response = %v, want cancelled", response)
	}
	if !errors.Is(context.Cause(executionCtx), errExplicitUserCancellation) {
		t.Fatalf("execution cancellation cause = %v", context.Cause(executionCtx))
	}

	trace := &domain.TurnTrace{
		TraceID: "trace_cancel_usage",
		TurnID:  "turn_cancel_usage",
		ProviderCalls: []domain.ProviderCallRecord{{
			Provider:     "provider_1",
			Model:        "model_1",
			InputTokens:  13,
			OutputTokens: 5,
		}},
	}
	terminalCtx := context.WithoutCancel(executionCtx)
	if err := svc.persistAttemptUsage(
		terminalCtx,
		"turn_cancel_usage",
		"attempt_cancel_usage",
		trace,
	); err != nil {
		t.Fatalf("finalize cancelled attempt usage: %v", err)
	}
	if err := svc.saveTurnTrace(terminalCtx, trace); err != nil {
		t.Fatalf("persist cancelled turn trace: %v", err)
	}

	var turn persistence.AgentTurn
	if err := db.First(&turn, "id = ?", "turn_cancel_usage").Error; err != nil {
		t.Fatal(err)
	}
	if turn.Status != string(domain.TurnStatusCancelled) || turn.EndedAt == nil {
		t.Fatalf("turn cancellation was not durable: %+v", turn)
	}
	var attempt persistence.TurnAttempt
	if err := db.First(&attempt, "id = ?", "attempt_cancel_usage").Error; err != nil {
		t.Fatal(err)
	}
	if attempt.Status != string(domain.TurnStatusCancelled) || attempt.EndedAt == nil {
		t.Fatalf("attempt cancellation was not durable: %+v", attempt)
	}
	var usage domain.TurnUsage
	if err := json.Unmarshal(attempt.UsageJSON, &usage); err != nil {
		t.Fatalf("decode cancelled attempt usage: %v", err)
	}
	if usage.InputTokens != 13 || usage.OutputTokens != 5 || usage.ProviderCallCount != 1 {
		t.Fatalf("cancelled attempt usage = %+v", usage)
	}
	var cancelledEvents int64
	if err := db.Model(&persistence.TurnEvent{}).
		Where(
			"turn_id = ? AND attempt_id = ? AND event_type = ?",
			turn.ID,
			attempt.ID,
			"cancelled",
		).
		Count(&cancelledEvents).Error; err != nil {
		t.Fatal(err)
	}
	if cancelledEvents != 1 {
		t.Fatalf("cancelled event count = %d, want 1", cancelledEvents)
	}
	var traces int64
	if err := db.Model(&persistence.TurnTrace{}).
		Where("turn_id = ?", turn.ID).
		Count(&traces).Error; err != nil {
		t.Fatal(err)
	}
	if traces != 1 {
		t.Fatalf("turn trace count = %d, want 1", traces)
	}

	_, releaseReplacement := svc.RegisterTurn(context.Background(), turn.ID)
	defer releaseReplacement()
	staleTrace := &domain.TurnTrace{
		TurnID: turn.ID,
		ProviderCalls: []domain.ProviderCallRecord{{
			InputTokens: 999,
		}},
	}
	if err := svc.persistAttemptUsage(
		terminalCtx,
		turn.ID,
		attempt.ID,
		staleTrace,
	); !errors.Is(err, errTurnExecutionSuperseded) {
		t.Fatalf("superseded usage finalization error = %v, want generation fence", err)
	}
	if err := db.First(&attempt, "id = ?", attempt.ID).Error; err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(attempt.UsageJSON, &usage); err != nil {
		t.Fatalf("decode usage after superseded write: %v", err)
	}
	if usage.InputTokens != 13 {
		t.Fatalf("superseded execution overwrote usage: %+v", usage)
	}
}
