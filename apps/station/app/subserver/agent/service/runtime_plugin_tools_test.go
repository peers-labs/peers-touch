package service

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	providercli "github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"gorm.io/gorm"
)

// The executable is compiled in an independent module with only the public
// Runtime SDK and official MCP client. It uses the installed plugin entrypoint,
// original Turn dispatcher, approval commands and Station execution worker.
func TestRuntimePluginForegroundUsesOriginalTurnToolsAndWorker(t *testing.T) {
	defer setupTestCatalog()()
	db := openExternalRuntimeServiceDB(t, t.Name())
	if err := db.AutoMigrate(&persistence.AgentProvider{}, &persistence.AgentModel{},
		&persistence.Credential{}, &persistence.AgentMessage{}); err != nil {
		t.Fatal(err)
	}
	injectOrchestrationServiceTestStore(t, db)
	migrateActorSessionLiveness(t, db)
	fixture := newToolDispatchFixtureWithDB(t, db)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	plugin, err := LoadProviderPlugin(ctx, ProviderPluginConfig{
		Kind: "runtime", PluginID: "native-review-test", Version: "1", ExecPath: buildNativeReviewProvider(t),
	})
	if err != nil {
		t.Fatal(err)
	}
	defer plugin.Close(context.Background())
	providers := NewProviderConfigService()
	record, err := providers.Create(ctx, ProviderCreateRequest{ActorPTID: fixture.actorID, ProviderID: plugin.id})
	if err != nil {
		t.Fatal(err)
	}
	resolver := NewRuntimeAdmissionResolver(providers, NewModelConfigService())
	admission, err := resolver.Resolve(ctx, fixture.actorID, record.Name, "")
	if err != nil {
		t.Fatal(err)
	}
	snapshot := newRuntimeSnapshot(admission, "1", "disabled")
	proposal := fixture.authorizedProposalForOwner(t, "native-plugin-tools",
		model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL,
		model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY, true,
		model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION)
	proposal.Provider, proposal.Model = record.Name, ""
	fixture.seedTurnAuthority(t, proposal)
	if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", proposal.TurnID).
		Update("status", string(domain.TurnStatusRunning)).Error; err != nil {
		t.Fatal(err)
	}
	binding, err := newConversationRuntimeBinding(snapshot, fixture.actorID, proposal.ConversationID, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if err := installNativeBindingSnapshot(binding, snapshot, proposal.AttemptID); err != nil {
		t.Fatal(err)
	}
	bindingBody, err := persistence.MarshalConversationRuntimeBinding(binding)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&persistence.Conversation{}).Where("id = ?", proposal.ConversationID).
		Update("runtime_binding", bindingBody).Error; err != nil {
		t.Fatal(err)
	}
	snapshotBody, _ := persistence.MarshalRuntimeSnapshot(snapshot)
	hash, _ := runtimeSnapshotHash(snapshot)
	if err := db.Model(&persistence.TurnAttempt{}).Where("id = ?", proposal.AttemptID).
		Updates(map[string]any{"runtime_snapshot": snapshotBody, "runtime_snapshot_hash": hash,
			"readiness_snapshot_id": proposal.ReadinessSnapshotID, "status": string(domain.TurnStatusRunning)}).Error; err != nil {
		t.Fatal(err)
	}
	native := NewExternalRuntimeService(db, nil, nil, nil)
	executor := providercli.NewExecutor()
	executor.RuntimeBaseDir = t.TempDir()
	native.SetCLIExecutor(executor, resolver)
	var effects atomic.Int32
	registry := NewToolRegistryService(nil, nil)
	registry.Register(&domain.ToolDefinition{
		Name: "station_test_tool", JSONSchema: []byte(`{"type":"object","properties":{"value":{"type":"string"}},"required":["value"]}`),
		Handler: func(_ context.Context, meta *domain.ToolCallMeta, arguments json.RawMessage) (*domain.ToolResult, error) {
			if meta.ActorID != fixture.actorID || meta.AgentID != proposal.AgentID ||
				meta.ConversationID != proposal.ConversationID || meta.TurnID != proposal.TurnID {
				return nil, errors.New("original execution identity changed")
			}
			var input struct{ Value string }
			if err := json.Unmarshal(arguments, &input); err != nil || input.Value != "second" {
				return nil, errors.New("denied native request reached the worker")
			}
			effects.Add(1)
			return &domain.ToolResult{Content: "original worker:second"}, nil
		},
	})
	turns := &TurnService{toolDispatch: fixture.service, toolRegistry: registry,
		admissionResolver: resolver, externalRuntime: native, convService: NewConversationService()}
	config := &TurnConfig{ActorID: fixture.actorID, AgentID: proposal.AgentID,
		ConversationID: proposal.ConversationID, TurnID: proposal.TurnID, AttemptID: proposal.AttemptID,
		Provider: record.Name, ExecutionSelection: admission.ExecutionSelection,
		RuntimeBudget: cloneRuntimeBudget(snapshot.Budget), RuntimeCapabilities: snapshot.Capabilities,
		RuntimeKind: snapshot.RuntimeKind, RuntimeProfileID: snapshot.RuntimeProfileId,
		ThinkingMode: domain.ThinkingModeDisabled}
	config.AuthorizedCapabilities, err = LoadAuthorizedCapabilitySet(ctx, db, config)
	if err != nil {
		t.Fatal(err)
	}
	config.AvailableTools = config.AuthorizedCapabilities.ToolNamesForSelection(config.ExecutionSelection)
	ledger, err := buildContextLedger(config, proposal.TurnID, &PromptAssemblyResult{}, 0)
	if err != nil {
		t.Fatal(err)
	}
	if err := turns.persistContextLedger(ctx, ledger); err != nil {
		t.Fatal(err)
	}
	workerDone := make(chan error, 1)
	go func() {
		ticker := time.NewTicker(10 * time.Millisecond)
		defer ticker.Stop()
		for decisions := 0; decisions < 2; {
			select {
			case <-ctx.Done():
				workerDone <- ctx.Err()
				return
			case <-ticker.C:
			}
			var call persistence.ToolCall
			err := db.WithContext(ctx).Where("turn_id = ? AND status = ?", proposal.TurnID,
				persistence.ToolCallStatusWaitingApproval).First(&call).Error
			if errors.Is(err, gorm.ErrRecordNotFound) {
				continue
			}
			if err != nil {
				workerDone <- err
				return
			}
			decision := &model.SubmitToolApprovalDecisionRequest{
				ApprovalId: call.ApprovalID, ToolCallId: call.ToolCallID, DecisionId: call.ToolCallID,
				IdempotencyKey: call.ToolCallID, ExpectedRevision: call.DecisionRevision, Approved: decisions == 1,
			}
			decision.PayloadHash = decisionPayloadHash(decision)
			reply, err := fixture.service.SubmitDecision(ctx, fixture.actorID, decision)
			if err == nil && !reply.GetAccepted() {
				err = errors.New("original approval decision was not accepted")
			}
			if err == nil {
				err = turns.executeReadyStationTools(ctx)
			}
			if err != nil {
				workerDone <- err
				return
			}
			decisions++
		}
		workerDone <- nil
	}()
	output, _, _, err := turns.executeExternalRuntimeTurn(ctx, config, proposal.TurnID, "", "foreground tools")
	if err != nil {
		cancel()
		t.Fatalf("installed runtime original tools: %v; worker: %v", err, <-workerDone)
	}
	if err := <-workerDone; err != nil {
		t.Fatal("original Station worker", err)
	}
	if effects.Load() != 1 || !strings.Contains(output, "original worker:second") {
		t.Fatalf("native loop lost real result or duplicated effect: effects=%d output=%q", effects.Load(), output)
	}
	var calls []persistence.ToolCall
	if err := db.Where("turn_id = ?", proposal.TurnID).Order("created_at, tool_call_id").Find(&calls).Error; err != nil ||
		len(calls) != 2 {
		t.Fatalf("original call lineage: %+v %v", calls, err)
	}
	var denied, succeeded *persistence.ToolCall
	for i := range calls {
		switch calls[i].Status {
		case persistence.ToolCallStatusDenied:
			denied = &calls[i]
		case persistence.ToolCallStatusSucceeded:
			succeeded = &calls[i]
		}
	}
	if denied == nil || denied.ExecutionAttemptCount != 0 || denied.ResultID != "" ||
		succeeded == nil || succeeded.ExecutionAttemptCount != 1 || succeeded.ResultID == "" {
		t.Fatalf("approval/execution receipt lineage lost: %+v", calls)
	}
	if !strings.Contains(output, denied.ErrorCode) || denied.ErrorCode == "" {
		t.Fatalf("native refusal differs from the original decision: %q %+v", output, denied)
	}
	var receipt persistence.ToolResult
	if err := db.First(&receipt, "id = ?", succeeded.ResultID).Error; err != nil ||
		!strings.Contains(output, string(receipt.BoundedResult)) {
		t.Fatalf("native result differs from original receipt: %+v %v", receipt, err)
	}
	if _, err := fixture.service.ClaimReadyContinuation(ctx, time.Minute); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("model worker claimed the native result: %v", err)
	}
	if err := turns.executeReadyStationTools(ctx); err != nil || effects.Load() != 1 {
		t.Fatal("repeated worker duplicated original execution", err)
	}
	var pending int64
	if err := db.Model(&persistence.ToolContinuation{}).Where("turn_id = ? AND status <> ?",
		proposal.TurnID, persistence.ToolContinuationStatusCompleted).Count(&pending).Error; err != nil || pending != 0 {
		t.Fatalf("native result left a pending model continuation: %d %v", pending, err)
	}
	var toolEvents int64
	if err := db.Model(&persistence.TurnEvent{}).Where("turn_id = ? AND event_type = ?",
		proposal.TurnID, "tool_call").Count(&toolEvents).Error; err != nil || toolEvents != 2 {
		t.Fatalf("native activity became a third Peers ToolCall: %d %v", toolEvents, err)
	}
	current := loadExternalRuntimeBinding(t, db, proposal.ConversationID)
	if current.GetExternalSessionId() != "original-native-session" {
		t.Fatal("late native session was lost after original tool execution")
	}
}
