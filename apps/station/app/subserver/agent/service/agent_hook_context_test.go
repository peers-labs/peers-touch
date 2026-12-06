package service

import (
	"context"
	"reflect"
	"strings"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

func initializeHookContextLedger(t *testing.T, s *TurnService, config *TurnConfig) {
	t.Helper()
	ledger, err := buildContextLedger(config, config.TurnID, &PromptAssemblyResult{}, 0)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.persistContextLedger(context.Background(), ledger); err != nil {
		t.Fatal(err)
	}
}

func contextHookFixture(t *testing.T, name string) (*TurnService, *TurnConfig) {
	t.Helper()
	s, config, db := setupPinnedProviderExecution(t, name)
	s.compression = NewCompressionService()
	lifecycleModelEndpoint(t, db, config, func() string {
		return `{"decision":"allow","additionalContext":"verified observation"}`
	})
	if err := s.validatePinnedRuntimeAuthority(context.Background(), config); err != nil {
		t.Fatal(err)
	}
	pinLifecycleHookRules(t, s, config, db, lifecycleModelHook(config, "UserPromptSubmit"),
		lifecycleModelHook(config, "Stop"))
	s.providerService = NewProviderService(nil)
	s.providerService.SetAdmissionResolver(s.admissionResolver)
	initializeHookContextLedger(t, s, config)
	if _, err := s.submitAgentHookInput(context.Background(), config, "original input"); err != nil {
		t.Fatal(err)
	}
	return s, config
}

func TestAgentHookContextReassemblyAndLaterProviderRequestsUseOriginalSourceOnce(t *testing.T) {
	s, config := contextHookFixture(t, "hook_context_dynamic")
	ctx := context.Background()
	assembly := &PromptAssemblyResult{SystemPrompt: "original instructions", InjectedTokens: 10,
		Segments: []ContextSegment{{Type: model.ContextSegmentType_CONTEXT_SEGMENT_TYPE_IDENTITY,
			Content: "original instructions", EstimatedTokens: 10}}}
	for count := 0; count < 2; count++ {
		if err := s.appendAgentHookContext(ctx, config, assembly); err != nil {
			t.Fatal(err)
		}
		if len(assembly.Segments) != 2 || assembly.SystemPrompt != "original instructions" ||
			assembly.InjectedTokens != 10+estimateTokens("verified observation") {
			t.Fatal("reassembly duplicated or replaced original instructions", assembly)
		}
	}
	s.providerCall = func(callCtx context.Context, request *ProviderCallRequest) (*ProviderCallResponse, error) {
		if err := request.BeforeDispatch(callCtx); err != nil {
			return nil, err
		}
		return &ProviderCallResponse{Content: "answer", Model: config.Model}, nil
	}
	request := &ProviderCallRequest{SystemPrompt: assembly.SystemPrompt,
		Messages:      []domain.Message{{Role: domain.MessageRoleUser, Content: "original input"}},
		DispatchClass: providerDispatchContinuation}
	for count := 0; count < 2; count++ {
		if _, err := s.callProviderWithRuntimeAuthority(ctx, config, request); err != nil {
			t.Fatal(err)
		}
		if len(request.Messages) != 2 || request.Messages[1].Content != "verified observation" ||
			strings.Contains(request.SystemPrompt, "verified observation") {
			t.Fatal("model input duplicated or omitted the current observation", request)
		}
	}
	if _, err := s.agentHookCompletion(ctx, config); err != nil {
		t.Fatal(err)
	}
	request.DispatchClass = providerDispatchContinuation
	if _, err := s.callProviderWithRuntimeAuthority(ctx, config, request); err != nil {
		t.Fatal(err)
	}
	if len(request.Messages) != 2 || request.Messages[1].Content != "verified observation\n\nverified observation" {
		t.Fatal("later model boundary lost the new original run or repeated an old projection", request.Messages)
	}
	db, _ := s.getDB(ctx)
	var attempt persistence.TurnAttempt
	if err := db.First(&attempt, "id = ?", config.AttemptID).Error; err != nil {
		t.Fatal(err)
	}
	var ledger model.ContextLedger
	if err := protojson.Unmarshal([]byte(attempt.ContextLedger), &ledger); err != nil || len(ledger.Segments) != 2 {
		t.Fatal("original ledger lost per-run context provenance", &ledger, err)
	}
	for _, segment := range ledger.Segments {
		if segment.GetContentHash() != sha256Hex("verified observation") || len(segment.SourceRefs) != 1 ||
			!strings.HasPrefix(segment.SourceRefs[0], "agent-hook:lifecycle-") {
			t.Fatal("ledger has no original context hash and source", segment)
		}
	}
	var messages int64
	db.Model(&persistence.AgentMessage{}).Where("turn_id = ?", config.TurnID).Count(&messages)
	if messages != 0 {
		t.Fatal("Hook observation manufactured durable chat rows", messages)
	}
}

func TestAgentHookContextRejectsCorruptedOrRetiredOriginalSource(t *testing.T) {
	for _, change := range []string{"payload", "payload-hash", "rule-version", "run-id", "event-id", "session",
		"sequence", "missing-end", "unknown-status", "snapshot", "latest-attempt", "ended-attempt"} {
		t.Run(change, func(t *testing.T) {
			s, config := contextHookFixture(t, "hook_context_"+change)
			db, _ := s.getDB(context.Background())
			var run persistence.AgentHookRun
			db.First(&run)
			switch change {
			case "payload":
				db.Model(&run).Update("payload", []byte("changed"))
			case "payload-hash":
				db.Model(&run).Update("payload_hash", "changed")
			case "rule-version":
				db.Model(&run).Update("hook_version", 2)
			case "run-id":
				db.Model(&run).Update("id", "changed")
			case "event-id":
				db.Model(&run).Update("event_id", "changed")
			case "session":
				db.Model(&run).Update("session_id", "changed")
			case "sequence":
				db.Model(&run).Update("sequence", 3)
			case "missing-end":
				db.Model(&run).Update("ended_at", nil)
			case "unknown-status":
				db.Model(&run).Update("status", "not_a_status")
			case "snapshot":
				db.Model(&persistence.TurnAttempt{}).Where("id = ?", config.AttemptID).
					Update("runtime_snapshot_hash", "changed")
			case "latest-attempt":
				var next persistence.TurnAttempt
				db.First(&next, "id = ?", config.AttemptID)
				next.ID += "-next"
				next.AttemptIndex++
				db.Create(&next)
			case "ended-attempt":
				db.Model(&persistence.TurnAttempt{}).Where("id = ?", config.AttemptID).
					Update("ended_at", run.EndedAt)
			}
			assembly := &PromptAssemblyResult{SystemPrompt: "preserved", InjectedTokens: 5}
			if err := s.appendAgentHookContext(context.Background(), config, assembly); err == nil ||
				assembly.SystemPrompt != "preserved" || len(assembly.Segments) != 0 || assembly.InjectedTokens != 5 {
				t.Fatal("changed source was injected or partially changed the assembly", change, assembly, err)
			}
		})
	}
}

func TestAgentHookContextNativeReassemblyRetainsOneOriginalPolicyProjection(t *testing.T) {
	f, s, config := nativeApprovalFixture(t)
	rule := &model.AgentHookRule{HookId: "native-context", Version: 1, OwnerKind: "actor",
		OwnerPtid: config.ActorID, Definition: agentHookTestDefinition("native context", "UserPromptSubmit")}
	pinLifecycleHookRules(t, s, config, f.db, rule)
	payload := agentTurnHookPayload(config, "UserPromptSubmit", "native-input")
	run, _, err := claimAgentHookActionTx(f.db, rule, payload, 0, "station", "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := settleAgentHookActionTx(f.db, run, "completed", "",
		&model.AgentHookOutcome{Decision: "allow", AdditionalContext: "original native context"}); err != nil {
		t.Fatal(err)
	}
	assembly := &PromptAssemblyResult{SystemPrompt: "original native instructions"}
	for count := 0; count < 2; count++ {
		if err := s.appendAgentHookContext(context.Background(), config, assembly); err != nil {
			t.Fatal(err)
		}
		if assembly.SystemPrompt != "original native instructions\n\noriginal native context" ||
			len(assembly.Segments) != 1 {
			t.Fatal("native context duplicated during reassembly", assembly)
		}
	}
	if err := s.prepareExternalRuntimeInputs(config, assembly); err != nil ||
		len(config.nativeContexts) != 1 || config.nativeContexts[0].Sha256 != sha256Hex("original native context") ||
		!proto.Equal(config.reviewRuntimeSnapshot.HookSnapshot.Rules[0], rule) {
		t.Fatal("native input lost original context source", config.nativeContexts, err)
	}
}

func TestAgentHookContextCommittedContinuationDoesNotReplaceEmittedInput(t *testing.T) {
	s, config := contextHookFixture(t, "hook_context_emitted")
	request := &ProviderCallRequest{Messages: []domain.Message{{Role: domain.MessageRoleUser, Content: "input"}}}
	if err := s.projectAgentHookInput(context.Background(), config, request); err != nil {
		t.Fatal(err)
	}
	original := append([]domain.Message(nil), request.Messages...)
	if _, err := s.agentHookCompletion(context.Background(), config); err != nil {
		t.Fatal(err)
	}
	config.toolContinuation = &persistence.ToolContinuation{ProviderRequestEmitted: true}
	if err := s.projectAgentHookInput(context.Background(), config, request); err != nil ||
		!reflect.DeepEqual(request.Messages, original) {
		t.Fatal("retry replaced its already-emitted context", request.Messages, err)
	}
}

func TestAgentHookPreCompactDenialChecksBudgetIncludingNewContext(t *testing.T) {
	s, config, db := setupPinnedProviderExecution(t, "hook_compact_new_context_budget")
	s.compression = NewCompressionService()
	lifecycleModelEndpoint(t, db, config, func() string {
		return `{"decision":"deny","reason":"retain history","additionalContext":"` + strings.Repeat("context ", 500) + `"}`
	})
	if err := s.validatePinnedRuntimeAuthority(context.Background(), config); err != nil {
		t.Fatal(err)
	}
	pinLifecycleHookRules(t, s, config, db, lifecycleModelHook(config, "PreCompact"))
	s.providerService = NewProviderService(nil)
	s.providerService.SetAdmissionResolver(s.admissionResolver)
	initializeHookContextLedger(t, s, config)
	snapshot := proto.Clone(config.reviewRuntimeSnapshot).(*model.RuntimeSnapshot)
	snapshot.Budget.MaxInputTokens = 100
	config.RuntimeBudget = cloneRuntimeBudget(snapshot.Budget)
	body, _ := persistence.MarshalRuntimeSnapshot(snapshot)
	digest, _ := runtimeSnapshotHash(snapshot)
	if err := db.Model(&persistence.TurnAttempt{}).Where("id = ?", config.AttemptID).
		Updates(map[string]any{"runtime_snapshot": body, "runtime_snapshot_hash": digest}).Error; err != nil {
		t.Fatal(err)
	}
	messages := []domain.Message{{MessageID: "original", Role: domain.MessageRoleUser, Content: "short input"}}
	result, call, err := s.runCompression(context.Background(), config, config.TurnID,
		&domain.TurnTrace{TurnID: config.TurnID}, &PromptAssemblyResult{}, messages, "short input")
	if err == nil || call != nil || len(result) != 0 {
		t.Fatal("refused compression ignored its new context input cost", result, call, err)
	}
	var run persistence.AgentHookRun
	if err := db.First(&run).Error; err != nil || run.Status != "denied" {
		t.Fatal("budget failure replaced original Hook denial", run, err)
	}
}
