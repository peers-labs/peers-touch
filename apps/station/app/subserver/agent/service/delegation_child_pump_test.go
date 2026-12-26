package service

import (
	"context"
	"encoding/json"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

const delegationPumpToolName = "station_test_tool"

// setupDelegationPumpService wires the smallest TurnService that can run a
// real delegated child through ExecuteTurn and then the inline child pump,
// backed by the shared sqlite fixture and a scripted provider seam.
func setupDelegationPumpService(t *testing.T) (*TurnService, toolDispatchFixture, *atomic.Int32, *atomic.Int32, *atomic.Bool) {
	t.Helper()
	restoreCatalog := setupTestCatalog()
	t.Cleanup(restoreCatalog)

	f := newToolDispatchFixture(t)
	if err := f.db.AutoMigrate(persistence.AllModels()...); err != nil {
		t.Fatalf("migrate all agent models: %v", err)
	}
	db := f.db
	now := f.now

	seedAgent := &persistence.Agent{
		ID:             "agent-1",
		Name:           "Delegation Pump Agent",
		OwnerActorPTID: f.actorID,
		Version:        1,
		CreatedAt:      now,
		UpdatedAt:      now,
	}
	if err := db.Create(seedAgent).Error; err != nil {
		t.Fatalf("seed agent: %v", err)
	}
	if err := db.Create(&persistence.Conversation{
		ID:         "parent-conv-delegation-pump",
		AgentID:    "agent-1",
		ActorPTID:  f.actorID,
		Title:      "Parent delegation",
		ProviderID: "test-provider",
		Status:     "active",
		Version:    1,
		CreatedAt:  now,
		UpdatedAt:  now,
	}).Error; err != nil {
		t.Fatalf("seed parent conversation: %v", err)
	}
	seedTestProvider(t, db, f.actorID, "test-provider", true, `{"api_key":"test-key"}`)
	var provider persistence.AgentProvider
	if err := db.Where("name = ? AND actor_ptid = ?", "test-provider", f.actorID).First(&provider).Error; err != nil {
		t.Fatalf("load seeded provider: %v", err)
	}
	seedTestModel(t, db, f.actorID, provider.ID, "test-model", true, 128000, `{"native-tools":true,"streaming":true}`)
	if err := db.Create(&persistence.Credential{
		ID:        "delegation-pump-credential",
		ActorPTID: f.actorID,
		Provider:  "test-provider",
		Status:    string(domain.CredentialStatusActive),
		AuthType:  "api_key",
		Source:    "test",
		Version:   1,
		CreatedAt: now,
		UpdatedAt: now,
	}).Error; err != nil {
		t.Fatalf("seed credential: %v", err)
	}

	// Seeds the STATION-owned manifest + auto-approval binding + readiness
	// snapshot for the exact tool name the scripted child will call.
	f.authorizedProposalForOwner(
		t,
		"delegation-pump",
		model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO,
		model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY,
		true,
		model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION,
	)

	var toolExecutions atomic.Int32
	registry := NewToolRegistryService(nil, nil)
	registry.Register(&domain.ToolDefinition{
		Name:       delegationPumpToolName,
		JSONSchema: []byte(`{"type":"object","properties":{"value":{"type":"string"}}}`),
		Handler: func(_ context.Context, _ *domain.ToolCallMeta, _ json.RawMessage) (*domain.ToolResult, error) {
			toolExecutions.Add(1)
			// A recoverable tool-level error result: the model must receive
			// it as tool content and still produce the final answer.
			return &domain.ToolResult{Content: "tool failed: deliberate station error", IsError: true}, nil
		},
	})

	admissionResolver := NewRuntimeAdmissionResolver(NewProviderConfigService(), NewModelConfigService())
	readiness := NewCapabilityAuthorityReadinessService(
		NewCapabilityAuthorityService(db),
		NewAgentService(),
		admissionResolver,
	)
	memory := NewMemoryService(nil)
	service := NewTurnService(
		NewErrorClassifierService(),
		memory,
		nil,
		NewPromptAssemblyService(memory, nil),
		NewCompressionService(),
		nil,
		NewCredentialPoolService(),
		NewDelegationService(),
		registry,
		nil,
		nil,
		NewConversationService(),
	)
	service.SetAdmissionResolver(admissionResolver)
	service.SetCapabilityReadiness(readiness)
	service.SetAttachmentAdmissionService(NewAttachmentAdmissionService(nil))
	service.SetToolDispatch(f.service)

	var providerCalls atomic.Int32
	var continuationSawToolError atomic.Bool
	service.providerCall = func(ctx context.Context, request *ProviderCallRequest) (*ProviderCallResponse, error) {
		if err := request.BeforeDispatch(ctx); err != nil {
			return nil, err
		}
		call := providerCalls.Add(1)
		if call == 1 {
			return &ProviderCallResponse{
				Content: "",
				ToolCalls: []ProviderToolCall{{
					ID:        "delegation-tool-call-1",
					Name:      delegationPumpToolName,
					Arguments: `{"value":"ping"}`,
				}},
				Model: "test-model",
			}, nil
		}
		for _, msg := range request.Messages {
			if strings.Contains(msg.Content, "deliberate station error") {
				continuationSawToolError.Store(true)
			}
		}
		return &ProviderCallResponse{Content: "CHILD_FINAL_SUMMARY", Model: "test-model"}, nil
	}

	return service, f, &toolExecutions, &providerCalls, &continuationSawToolError
}

func delegationPumpParentConfig(actorID string) *TurnConfig {
	return &TurnConfig{
		ActorID:           actorID,
		AgentID:           "agent-1",
		ConversationID:    "parent-conv-delegation-pump",
		Identity:          "delegation-pump-identity",
		AgentConfigPrompt: "parent instructions",
		AvailableTools:    []string{delegationPumpToolName},
		ContextWindowSize: 128000,
		MaxRetries:        1,
		Provider:          "test-provider",
		Model:             "test-model",
		ThinkingMode:      domain.ThinkingModeDisabled,
		RuntimeBudget:     &model.RuntimeBudget{MaxAttempts: 3, MaxAgentSteps: 50, MaxInputTokens: 32000, MaxOutputTokens: 8000, MaxToolCalls: 7, MaxIdenticalToolCalls: 2},
		MemoryDisabled:    true,
		Depth:             0,
	}
}

// TestDelegationChildPumpSettlesErrorToolAndReturnsSummary proves the core
// convergence fix end to end through executeDelegation: the paused child's
// station tool (returning an error result) is drained inline, the scripted
// continuation provider call settles the child completed, and the parent
// receives the real summary with exactly one tool execution and two provider
// calls (initial + one continuation, no duplicate invocation).
func TestDelegationChildPumpSettlesErrorToolAndReturnsSummary(t *testing.T) {
	service, f, toolExecutions, providerCalls, sawToolError := setupDelegationPumpService(t)

	taskJSON := `{"TaskID":"delegate-pump-1","Description":"run the probe tool and summarize","RequestedTools":["` + delegationPumpToolName + `"]}`
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	output, err := service.executeDelegation(ctx, "parent-turn-pump", toolCallEntry{
		ToolName:  "delegate_task",
		Arguments: taskJSON,
	}, delegationPumpParentConfig(f.actorID))
	if err != nil {
		t.Fatalf("executeDelegation: %v", err)
	}

	var results []domain.DelegationResult
	if err := json.Unmarshal([]byte(output), &results); err != nil {
		t.Fatalf("unmarshal delegation results: %v\noutput=%s", err, output)
	}
	if len(results) != 1 {
		t.Fatalf("delegation results = %d, want 1", len(results))
	}
	result := results[0]
	if result.Status != domain.DelegationStatusCompleted {
		t.Fatalf("delegation status = %q, want completed; summary=%q", result.Status, result.ResultSummary)
	}
	if result.ResultSummary != "CHILD_FINAL_SUMMARY" {
		t.Fatalf("result summary = %q, want CHILD_FINAL_SUMMARY", result.ResultSummary)
	}
	if result.ChildTurnID == "" || result.ChildConversationID == "" {
		t.Fatalf("child identity missing: %+v", result)
	}
	if result.ToolIterations < 1 {
		t.Fatalf("tool iterations = %d, want >= 1", result.ToolIterations)
	}
	if got := toolExecutions.Load(); got != 1 {
		t.Fatalf("station tool executions = %d, want exactly 1", got)
	}
	if got := providerCalls.Load(); got != 2 {
		t.Fatalf("provider calls = %d, want exactly 2 (initial + one continuation)", got)
	}
	if !sawToolError.Load() {
		t.Fatal("continuation provider request did not contain the station tool error result")
	}

	var childTurn persistence.AgentTurn
	if err := f.db.First(&childTurn, "id = ?", result.ChildTurnID).Error; err != nil {
		t.Fatalf("load child turn: %v", err)
	}
	if childTurn.Status != string(domain.TurnStatusCompleted) {
		t.Fatalf("child turn status = %s, want completed", childTurn.Status)
	}
	if stringValue(childTurn.FinalResponse) != "CHILD_FINAL_SUMMARY" {
		t.Fatalf("child final response = %q", stringValue(childTurn.FinalResponse))
	}
	var waiting int64
	if err := f.db.Model(&persistence.AgentTurn{}).
		Where("id = ? AND status = ?", result.ChildTurnID, string(domain.TurnStatusWaitingLocalTool)).
		Count(&waiting).Error; err != nil {
		t.Fatalf("count waiting child turns: %v", err)
	}
	if waiting != 0 {
		t.Fatal("child turn left in waiting_local_tool after delegation completed")
	}

	// Re-pumping the terminal child must not invoke the provider again or
	// settle the turn a second time.
	pumped, err := service.pumpDelegatedChildTurn(context.Background(), &domain.Turn{
		TurnID: result.ChildTurnID, Status: domain.TurnStatusCompleted,
	})
	if err != nil {
		t.Fatalf("re-pump terminal child: %v", err)
	}
	if pumped.Status != domain.TurnStatusCompleted {
		t.Fatalf("re-pump status = %s, want completed", pumped.Status)
	}
	if got := providerCalls.Load(); got != 2 {
		t.Fatalf("provider calls after re-pump = %d, want still 2", got)
	}
	var continuations int64
	if err := f.db.Model(&persistence.ToolContinuation{}).
		Where("turn_id = ?", result.ChildTurnID).Count(&continuations).Error; err != nil {
		t.Fatalf("count continuations: %v", err)
	}
	if continuations != 1 {
		t.Fatalf("continuation rows = %d, want exactly 1", continuations)
	}
}

// TestDelegationChildPumpUnsettledSettlesFailedWithoutWaitingRow proves that a
// child which cannot make progress inline (no station claim, no continuation)
// is forced to a terminal failed state instead of lingering waiting_local_tool.
func TestDelegationChildPumpUnsettledSettlesFailedWithoutWaitingRow(t *testing.T) {
	f := newToolDispatchFixture(t)
	service := &TurnService{
		toolDispatch: f.service,
		nudgeState:   domain.NewNudgeState(),
		convService:  NewConversationService(),
	}
	now := f.now
	if err := f.db.Create(&persistence.Conversation{
		ID: "pump-stuck-conv", AgentID: "agent-1", ActorPTID: f.actorID,
		Status: "active", Version: 1, CreatedAt: now, UpdatedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.Create(&persistence.AgentTurn{
		ID: "pump-stuck-turn", ConversationID: "pump-stuck-conv", AgentID: "agent-1",
		Status: string(domain.TurnStatusWaitingLocalTool), StartedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.Create(&persistence.TurnAttempt{
		ID: "pump-stuck-attempt", TurnID: "pump-stuck-turn", AttemptIndex: 1,
		Status: string(domain.TurnStatusWaitingLocalTool), StartedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}

	pumped, err := service.pumpDelegatedChildTurn(context.Background(), &domain.Turn{
		TurnID: "pump-stuck-turn", Status: domain.TurnStatusWaitingLocalTool,
	})
	if err != nil {
		t.Fatalf("pump unsettled child: %v", err)
	}
	if pumped.Status != domain.TurnStatusFailed {
		t.Fatalf("pumped status = %s, want failed", pumped.Status)
	}
	if pumped.FinalResponse != "delegation_child_unsettled" {
		t.Fatalf("failure reason = %q, want delegation_child_unsettled", pumped.FinalResponse)
	}

	var turn persistence.AgentTurn
	if err := f.db.First(&turn, "id = ?", "pump-stuck-turn").Error; err != nil {
		t.Fatal(err)
	}
	if turn.Status != string(domain.TurnStatusFailed) || turn.EndedAt == nil {
		t.Fatalf("turn not terminally settled: status=%s ended=%v", turn.Status, turn.EndedAt)
	}
	firstEndedAt := *turn.EndedAt

	// A second pump must be a no-op on the terminal turn (no duplicate settle).
	if _, err := service.pumpDelegatedChildTurn(context.Background(), &domain.Turn{
		TurnID: "pump-stuck-turn", Status: domain.TurnStatusFailed,
	}); err != nil {
		t.Fatalf("second pump: %v", err)
	}
	if err := f.db.First(&turn, "id = ?", "pump-stuck-turn").Error; err != nil {
		t.Fatal(err)
	}
	if turn.Status != string(domain.TurnStatusFailed) || turn.EndedAt == nil || !turn.EndedAt.Equal(firstEndedAt) {
		t.Fatalf("terminal settlement was duplicated: ended_at changed %v -> %v", firstEndedAt, turn.EndedAt)
	}

	status, summary := delegationChildOutcome(pumped, context.Background())
	if status != domain.DelegationStatusFailed {
		t.Fatalf("outcome = %s, want failed (summary=%q)", status, summary)
	}
}

// TestDelegationChildPumpDeadlineMapsToTimeout proves an already-expired pump
// context settles the child and maps to DelegationStatusTimeout without leaving
// a waiting_local_tool row.
func TestDelegationChildPumpDeadlineMapsToTimeout(t *testing.T) {
	f := newToolDispatchFixture(t)
	service := &TurnService{
		toolDispatch: f.service,
		nudgeState:   domain.NewNudgeState(),
		convService:  NewConversationService(),
	}
	now := f.now
	if err := f.db.Create(&persistence.Conversation{
		ID: "pump-timeout-conv", AgentID: "agent-1", ActorPTID: f.actorID,
		Status: "active", Version: 1, CreatedAt: now, UpdatedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.Create(&persistence.AgentTurn{
		ID: "pump-timeout-turn", ConversationID: "pump-timeout-conv", AgentID: "agent-1",
		Status: string(domain.TurnStatusWaitingLocalTool), StartedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.Create(&persistence.TurnAttempt{
		ID: "pump-timeout-attempt", TurnID: "pump-timeout-turn", AttemptIndex: 1,
		Status: string(domain.TurnStatusWaitingLocalTool), StartedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), time.Millisecond)
	defer cancel()
	time.Sleep(5 * time.Millisecond)

	pumped, err := service.pumpDelegatedChildTurn(ctx, &domain.Turn{
		TurnID: "pump-timeout-turn", Status: domain.TurnStatusWaitingLocalTool,
	})
	if err != nil {
		t.Fatalf("pump with deadline: %v", err)
	}
	if pumped.Status != domain.TurnStatusFailed {
		t.Fatalf("pumped status = %s, want failed", pumped.Status)
	}
	status, _ := delegationChildOutcome(pumped, ctx)
	if status != domain.DelegationStatusTimeout {
		t.Fatalf("outcome = %s, want timeout", status)
	}
	var waiting int64
	if err := f.db.Model(&persistence.AgentTurn{}).
		Where("id = ? AND status = ?", "pump-timeout-turn", string(domain.TurnStatusWaitingLocalTool)).
		Count(&waiting).Error; err != nil {
		t.Fatal(err)
	}
	if waiting != 0 {
		t.Fatal("timed-out child left waiting_local_tool row")
	}
}
