package service

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

func pinLifecycleHookRules(t *testing.T, s *TurnService, config *TurnConfig, db *gorm.DB, rules ...*model.AgentHookRule) {
	t.Helper()
	if err := db.AutoMigrate(&persistence.AgentHook{}, &persistence.AgentHookRun{}); err != nil {
		t.Fatal(err)
	}
	if err := s.validatePinnedRuntimeAuthority(context.Background(), config); err != nil {
		t.Fatal(err)
	}
	snapshot := proto.Clone(config.reviewRuntimeSnapshot).(*model.RuntimeSnapshot)
	snapshot.HookSnapshot = &model.AgentHookSnapshot{AgentId: config.AgentID, AgentVersion: 11, Rules: rules}
	body, _ := persistence.MarshalRuntimeSnapshot(snapshot)
	digest, _ := runtimeSnapshotHash(snapshot)
	if err := db.Model(&persistence.TurnAttempt{}).Where("id = ?", config.AttemptID).
		Updates(map[string]any{"runtime_snapshot": body, "runtime_snapshot_hash": digest}).Error; err != nil {
		t.Fatal(err)
	}
	if isNativeCLISnapshot(snapshot) {
		binding := loadExternalRuntimeBinding(t, db, config.ConversationID)
		slot := nativeBindingSlot(binding, binding.ActiveNativeBindingKey)
		if slot == nil || slot.SourceAttemptId != config.AttemptID {
			t.Fatal("fixture has no original active native slot")
		}
		slot.RuntimeSnapshot.HookSnapshot = proto.Clone(snapshot.HookSnapshot).(*model.AgentHookSnapshot)
		encoded, _ := persistence.MarshalConversationRuntimeBinding(binding)
		if err := db.Model(&persistence.Conversation{}).Where("id = ?", config.ConversationID).
			Update("runtime_binding", encoded).Error; err != nil {
			t.Fatal(err)
		}
	}
	config.reviewRuntimeSnapshot = snapshot
}

func lifecycleModelHook(config *TurnConfig, event string) *model.AgentHookRule {
	failurePolicy := "deny"
	if !agentHookCanBlock(event) {
		failurePolicy = "continue"
	}
	return &model.AgentHookRule{HookId: "lifecycle-" + event, OwnerKind: "actor",
		OwnerPtid: config.ActorID, Version: 1, Definition: &model.AgentHookDefinition{
			Name: event, Enabled: true, Event: event, FailurePolicy: failurePolicy,
			Actions: []*model.AgentHookAction{{Kind: "model", Prompt: "Judge this event.",
				ModelSelection: config.reviewRuntimeSnapshot.ExecutionSelection, TimeoutMs: 5000}},
		}}
}

func lifecycleModelEndpoint(t *testing.T, db *gorm.DB, config *TurnConfig, decision func() string) {
	t.Helper()
	endpoint := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request map[string]json.RawMessage
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Error(err)
		}
		if _, exists := request["tools"]; exists {
			t.Error("Hook judgement acquired tools")
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"id": "hook-response", "model": config.Model,
			"choices": []any{map[string]any{"index": 0, "message": map[string]any{
				"role": "assistant", "content": decision(),
			}, "finish_reason": "stop"}},
		})
	}))
	t.Cleanup(endpoint.Close)
	if err := db.Model(&persistence.AgentProvider{}).Where("actor_ptid = ? AND name = ?", config.ActorID, config.Provider).
		Update("base_url", endpoint.URL).Error; err != nil {
		t.Fatal(err)
	}
}

func TestAgentHookStopContinuesOriginalLoopWithoutAnotherInputOrAttempt(t *testing.T) {
	s, config, db := setupPinnedProviderExecution(t, "hook_stop_original_loop")
	if err := db.AutoMigrate(&persistence.Credential{}); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.Credential{ID: "loop-credential", ActorPTID: config.ActorID,
		Provider: config.Provider, Status: string(domain.CredentialStatusActive), AuthType: "api_key",
		Source: "test", Version: 1, CreatedAt: time.Now(), UpdatedAt: time.Now()}).Error; err != nil {
		t.Fatal(err)
	}
	var judgements atomic.Int32
	lifecycleModelEndpoint(t, db, config, func() string {
		if judgements.Add(1) == 1 {
			return `{"decision":"deny","reason":"complete the missing check","additionalContext":"same task"}`
		}
		return `{"decision":"allow"}`
	})
	if err := s.validatePinnedRuntimeAuthority(context.Background(), config); err != nil {
		t.Fatal(err)
	}
	pinLifecycleHookRules(t, s, config, db, lifecycleModelHook(config, "Stop"))
	s.providerService = NewProviderService(nil)
	s.providerService.SetAdmissionResolver(s.admissionResolver)
	s.credentialPool, s.compression = NewCredentialPoolService(), NewCompressionService()
	initializeHookContextLedger(t, s, config)
	if err := db.AutoMigrate(&persistence.BrowserSession{}); err != nil {
		t.Fatal(err)
	}
	browser := NewBrowserSessionService()
	browser.SetDB(db)
	s.SetBrowserSessionService(browser)
	row := &persistence.BrowserSession{ID: "original-zero-tool-browser", ActorPTID: config.ActorID,
		ConversationID: config.ConversationID, DeviceID: "original-device", Status: browserStatusActive, Lease: browserLeaseAgent}
	if err := db.Create(row).Error; err != nil {
		t.Fatal(err)
	}
	intent := &model.BrowserHandoffIntent{IntentId: "original-zero-tool-intent", Revision: 1,
		SessionId: row.ID, CanonicalSessionId: row.ID, ConversationId: config.ConversationID,
		State: model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_PENDING,
		Source: &model.BrowserHandoffSource{Source: &model.BrowserHandoffSource_Active{
			Active: &model.ActiveBrowserHandoffSource{TurnId: config.TurnID, AttemptId: config.AttemptID}}}}
	if err := persistBrowserIntentTx(db, row, intent); err != nil {
		t.Fatal(err)
	}
	var foreground int
	s.providerCall = func(ctx context.Context, request *ProviderCallRequest) (*ProviderCallResponse, error) {
		var current persistence.BrowserSession
		if err := db.First(&current, "id = ?", row.ID).Error; err != nil || current.IntentJSON != "" {
			t.Fatal("zero-tool Hook denial emitted Provider before closing the original intent", err)
		}
		if err := request.BeforeDispatch(ctx); err != nil {
			return nil, err
		}
		foreground++
		if len(request.Messages) != 3 || request.Messages[1].Role != domain.MessageRoleSystem ||
			!strings.Contains(request.Messages[1].Content, "complete the missing check") ||
			request.Messages[2].Content != "same task" {
			t.Fatal("Stop denial was not returned to the original loop", request.Messages)
		}
		return &ProviderCallResponse{Content: "finished", Model: config.Model}, nil
	}
	response := "initial answer"
	trace := &domain.TurnTrace{TurnID: config.TurnID}
	iterations, paused, err := s.processToolCalls(context.Background(), config, config.TurnID, trace,
		"original instructions", nil, &response, nil, 0)
	if err != nil || paused || iterations != 0 || foreground != 1 || response != "finished" || judgements.Load() != 2 {
		t.Fatal("Stop did not continue exactly once", iterations, paused, foreground, response, judgements.Load(), err)
	}
	var turn persistence.AgentTurn
	if err := db.First(&turn, "id = ?", config.TurnID).Error; err != nil ||
		turn.ProviderContinuationCount != 1 || turn.ProviderAuxiliaryCount != 2 {
		t.Fatal("Stop changed original budget ownership", turn, err)
	}
	var attempts, submissions int64
	db.Model(&persistence.TurnAttempt{}).Where("turn_id = ?", config.TurnID).Count(&attempts)
	db.Model(&persistence.AgentHookRun{}).Where("event = ?", "UserPromptSubmit").Count(&submissions)
	if attempts != 1 || submissions != 0 {
		t.Fatal("Stop created an attempt or repeated input submission", attempts, submissions)
	}
}

func TestAgentHookNativeSupportRefusesRequiredAndRecordsOptionalWithoutToolExecution(t *testing.T) {
	for _, required := range []bool{true, false} {
		t.Run(map[bool]string{true: "required", false: "optional"}[required], func(t *testing.T) {
			f, s, config := nativeApprovalFixture(t)
			if err := s.validatePinnedRuntimeAuthority(context.Background(), config); err != nil {
				t.Fatal(err)
			}
			def := agentHookTestDefinition("before native tool", "PreToolUse")
			def.Required, def.Global = required, required
			def.Matcher = &model.AgentHookMatcher{ToolNames: []string{"native_command"}}
			rule := &model.AgentHookRule{HookId: "unsupported-native", Version: 1, OwnerKind: "actor",
				OwnerPtid: config.ActorID, Definition: def}
			if required {
				rule.OwnerKind, rule.OwnerPtid = "station", ""
			}
			pinLifecycleHookRules(t, s, config, f.db, rule)
			err := s.admitAgentHookSupport(context.Background(), config)
			if (err != nil) != required {
				t.Fatal("native support admission is incorrect", err)
			}
			var runs []persistence.AgentHookRun
			f.db.Find(&runs)
			if required && len(runs) != 0 {
				t.Fatal("required unsupported rule executed a judgement", runs)
			}
			if !required {
				if len(runs) != 1 || runs[0].Status != "not_executed" || runs[0].ErrorCode != "hook_event_unsupported" {
					t.Fatal("optional unsupported rule was not recorded", runs)
				}
				payload := &model.AgentHookPayload{}
				if proto.Unmarshal(runs[0].Payload, payload) != nil || payload.ToolCallId != "" || payload.ToolName != "" {
					t.Fatal("support admission invented a native tool event", payload)
				}
				if err := s.admitAgentHookSupport(context.Background(), config); err != nil {
					t.Fatal("support projection replay failed", err)
				}
			}
			assertNoPersistedToolExecution(t, f.db)
		})
	}
}

func TestAgentHookPermissionDenialPrecedesOriginalApprovalRequest(t *testing.T) {
	f, s, config := nativeApprovalFixture(t)
	rule := &model.AgentHookRule{HookId: "permission-guard", OwnerKind: "actor",
		OwnerPtid: config.ActorID, Version: 1, Definition: agentHookTestDefinition("permission", "PermissionRequest")}
	rule.Definition.FailurePolicy = "deny"
	pinLifecycleHookRules(t, s, config, f.db, rule)
	approved, err := s.dispatchExternalRuntimeApproval(context.Background(), config, nativeApprovalTestRequest())
	if err != nil || approved {
		t.Fatal("Hook denial admitted an approval request", approved, err)
	}
	assertNoPersistedToolExecution(t, f.db)
	var runs []persistence.AgentHookRun
	if err := f.db.Find(&runs).Error; err != nil || len(runs) != 1 ||
		runs[0].Event != "PermissionRequest" || runs[0].Status != "not_executed" {
		t.Fatal("permission Hook failure lost its original status", runs, err)
	}
}

func TestAgentHookPublicProjectionCannotExposeJudgementOutput(t *testing.T) {
	body, _ := proto.Marshal(&model.AgentHookOutcome{Decision: "deny",
		Reason: "private event content", AdditionalContext: "private command output"})
	projection, err := agentHookRunProjection(&persistence.AgentHookRun{
		ID: "original", Event: "Stop", Status: "denied", Outcome: body, StartedAt: time.Now(),
	})
	if err != nil || projection.Outcome.AdditionalContext != "" ||
		strings.Contains(projection.Outcome.Reason, "private") {
		t.Fatal("public Hook record exposed private judgement bytes", projection, err)
	}
}

func TestAgentHookActualRuntimeSessionUsesFrozenTurnAndDoesNotRedispatch(t *testing.T) {
	f, s, config := nativeApprovalFixture(t)
	rule := &model.AgentHookRule{HookId: "actual-runtime-session", Version: 1, OwnerKind: "actor",
		OwnerPtid: config.ActorID, Definition: agentHookTestDefinition("actual resume", "SessionStart")}
	pinLifecycleHookRules(t, s, config, f.db, rule)
	for count := 0; count < 2; count++ {
		if err := s.startExternalRuntimeSessionHooks(context.Background(), config, "original-session"); err != nil {
			t.Fatal(err)
		}
	}
	var runs []persistence.AgentHookRun
	if err := f.db.Find(&runs).Error; err != nil || len(runs) != 1 {
		t.Fatal("original runtime session was lost or redispatched", runs, err)
	}
	run := &runs[0]
	payload, frozen := &model.AgentHookPayload{}, &model.AgentHookRule{}
	if proto.Unmarshal(run.Payload, payload) != nil || proto.Unmarshal(run.RuleSnapshot, frozen) != nil ||
		run.TurnID != config.TurnID || run.AttemptID != config.AttemptID ||
		run.NativeInvocationID != "" || run.Event != "SessionStart" ||
		payload.EventId != "runtime-session:"+config.AttemptID+":"+hashString("original-session") ||
		payload.SessionId != config.ConversationID || !proto.Equal(frozen, rule) ||
		run.Status != "not_executed" {
		t.Fatal("runtime observation invented identity or substituted mutable rules", run, payload, frozen)
	}
	assertNoPersistedToolExecution(t, f.db)
	if err := s.startExternalRuntimeSessionHooks(context.Background(), config, "foreign-session"); err == nil {
		t.Fatal("foreign runtime session reached original lifecycle owner")
	}
	if err := f.db.Model(&persistence.AgentProvider{}).Where("id = ?", config.ExecutionSelection.RecordId).
		Update("enabled", false).Error; err != nil {
		t.Fatal(err)
	}
	if err := s.startExternalRuntimeSessionHooks(context.Background(), config, "original-session"); err == nil {
		t.Fatal("revoked original executor admitted a new lifecycle observation")
	}
}

func TestAgentHookSubmittedInputUsesProductionTurnBeforeForegroundDispatch(t *testing.T) {
	original, pinned, db := setupPinnedProviderExecution(t, "hook_input_production_turn")
	if err := db.AutoMigrate(persistence.AllModels()...); err != nil {
		t.Fatal(err)
	}
	if err := original.validatePinnedRuntimeAuthority(context.Background(), pinned); err != nil {
		t.Fatal(err)
	}
	var judgements atomic.Int32
	lifecycleModelEndpoint(t, db, pinned, func() string {
		judgements.Add(1)
		return `{"decision":"deny","reason":"blocked input"}`
	})
	def := lifecycleModelHook(pinned, "UserPromptSubmit").Definition
	rule := putAgentHookFixture(t, db, pinned.ActorID, false, def)
	agentConfig, _ := json.Marshal(map[string]any{"tools": []string{},
		"hook_selection": map[string]any{"hook_ids": []string{rule.HookId}}})
	if err := db.Model(&persistence.Agent{}).Where("id = ?", pinned.AgentID).
		Updates(map[string]any{"provider_id": pinned.Provider, "model_name": pinned.Model,
			"config_json": string(agentConfig), "visibility": "private"}).Error; err != nil {
		t.Fatal(err)
	}
	models := NewProviderService(nil)
	models.SetAdmissionResolver(original.admissionResolver)
	memory := NewMemoryService(nil)
	s := NewTurnService(NewErrorClassifierService(), memory, nil, NewPromptAssemblyService(memory, nil),
		NewCompressionService(), models, NewCredentialPoolService(), nil,
		NewToolRegistryService(nil, nil), nil, nil, NewConversationService())
	s.SetAdmissionResolver(original.admissionResolver)
	s.SetCapabilityReadiness(NewCapabilityAuthorityReadinessService(
		NewCapabilityAuthorityService(db), NewAgentService(), original.admissionResolver))
	s.SetAttachmentAdmissionService(NewAttachmentAdmissionService(nil))
	foreground := 0
	s.providerCall = func(context.Context, *ProviderCallRequest) (*ProviderCallResponse, error) {
		foreground++
		return &ProviderCallResponse{Content: "unexpected"}, nil
	}
	config := &TurnConfig{ActorID: pinned.ActorID, AgentID: pinned.AgentID, ConversationID: pinned.ConversationID,
		Provider: pinned.Provider, Model: pinned.Model, ThinkingMode: domain.ThinkingModeDisabled,
		ContextWindowSize: 128000, MemoryDisabled: true}
	_, err := s.ExecuteTurn(context.Background(), config, "original submitted input")
	if err == nil || judgements.Load() != 1 || foreground != 0 {
		t.Fatal("production Turn did not reject input before foreground work", judgements.Load(), foreground, err)
	}
	var run persistence.AgentHookRun
	if err := db.Where("turn_id = ? AND event = ?", config.TurnID, "UserPromptSubmit").First(&run).Error; err != nil ||
		run.Status != "denied" {
		t.Fatal("production input has no original denied action", run, err)
	}
	payload := &model.AgentHookPayload{}
	if proto.Unmarshal(run.Payload, payload) != nil || payload.Input != "original submitted input" ||
		payload.TurnId != config.TurnID || payload.AttemptId != config.AttemptID {
		t.Fatal("input Hook changed its original submission", payload)
	}
	var turn persistence.AgentTurn
	if err := db.First(&turn, "id = ?", config.TurnID).Error; err != nil ||
		turn.ProviderContinuationCount != 0 || turn.ProviderAuxiliaryCount != 1 || turn.Status != "failed" {
		t.Fatal("denied input dispatched foreground work or lost terminal state", turn, err)
	}
}

func TestAgentHookPreCompactDenialPreservesValidOriginalMessages(t *testing.T) {
	s, config, db := setupPinnedProviderExecution(t, "hook_compact_original_input")
	lifecycleModelEndpoint(t, db, config, func() string { return `{"decision":"deny","reason":"keep original rows"}` })
	if err := s.validatePinnedRuntimeAuthority(context.Background(), config); err != nil {
		t.Fatal(err)
	}
	pinLifecycleHookRules(t, s, config, db, lifecycleModelHook(config, "PreCompact"))
	s.providerService = NewProviderService(nil)
	s.providerService.SetAdmissionResolver(s.admissionResolver)
	s.compression = NewCompressionService()
	initializeHookContextLedger(t, s, config)
	messages := []domain.Message{{MessageID: "original-user", Role: domain.MessageRoleUser, Content: "short input"}}
	trace := &domain.TurnTrace{TurnID: config.TurnID}
	original, call, err := s.runCompression(context.Background(), config, config.TurnID, trace,
		&PromptAssemblyResult{SystemPrompt: "original policy"}, messages, "short input")
	if err != nil || call != nil || len(original) != 1 || original[0].MessageID != "original-user" ||
		original[0].Content != messages[0].Content {
		t.Fatal("refused optional compression changed original rows or invoked summary", original, call, err)
	}
	var run persistence.AgentHookRun
	if err := db.Where("event = ?", "PreCompact").First(&run).Error; err != nil || run.Status != "denied" {
		t.Fatal("compression denial was not retained", run, err)
	}
}
