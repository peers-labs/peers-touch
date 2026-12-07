package service

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
)

func TestAgentHookModelUsesOneAuthorizedCallWithoutToolsAndReplaysOriginalOutcome(t *testing.T) {
	turns, config, db := setupPinnedProviderExecution(t, "agent_hook_real_model")
	if err := db.AutoMigrate(&persistence.AgentHookRun{}); err != nil {
		t.Fatal(err)
	}
	var requests atomic.Int32
	endpoint := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
		requests.Add(1)
		var body map[string]json.RawMessage
		if json.NewDecoder(request.Body).Decode(&body) != nil {
			t.Error("model request is invalid")
		}
		if _, exists := body["tools"]; exists {
			t.Error("Hook model received tool authority")
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"id": "original-hook-response", "model": config.Model,
			"choices": []any{map[string]any{"index": 0, "message": map[string]any{
				"role": "assistant", "content": `{"decision":"allow","additionalContext":"original judgement"}`,
			}, "finish_reason": "stop"}},
			"usage": map[string]int{"prompt_tokens": 10, "completion_tokens": 10},
		})
	}))
	defer endpoint.Close()
	if err := db.Model(&persistence.AgentProvider{}).Where("actor_ptid = ? AND name = ?", config.ActorID, config.Provider).
		Update("base_url", endpoint.URL).Error; err != nil {
		t.Fatal(err)
	}
	if err := turns.validatePinnedRuntimeAuthority(context.Background(), config); err != nil {
		t.Fatal(err)
	}
	snapshot := proto.Clone(config.reviewRuntimeSnapshot).(*model.RuntimeSnapshot)
	def := &model.AgentHookDefinition{Name: "judge", Enabled: true, Event: "UserPromptSubmit",
		FailurePolicy: "deny", Actions: []*model.AgentHookAction{{
			Kind: "model", ModelSelection: proto.Clone(snapshot.ExecutionSelection).(*model.ExecutionSelection),
			Prompt: "Judge the submitted input.", TimeoutMs: 5000,
		}}}
	rule := &model.AgentHookRule{HookId: "original-model-rule", OwnerKind: "actor", OwnerPtid: config.ActorID,
		Version: 1, Definition: def}
	snapshot.HookSnapshot = &model.AgentHookSnapshot{AgentId: config.AgentID, AgentVersion: 11,
		Rules: []*model.AgentHookRule{rule}}
	encoded, _ := persistence.MarshalRuntimeSnapshot(snapshot)
	digest, _ := runtimeSnapshotHash(snapshot)
	if err := db.Model(&persistence.TurnAttempt{}).Where("id = ?", config.AttemptID).
		Updates(map[string]any{"runtime_snapshot": encoded, "runtime_snapshot_hash": digest}).Error; err != nil {
		t.Fatal(err)
	}
	config.reviewRuntimeSnapshot = snapshot
	turns.providerService = NewProviderService(nil)
	turns.providerService.SetAdmissionResolver(turns.admissionResolver)
	payload := &model.AgentHookPayload{ProtocolVersion: agentHookProtocol, Event: "UserPromptSubmit",
		EventId: "original-input", Ptid: config.ActorID, AgentId: config.AgentID,
		ConversationId: config.ConversationID, SessionId: config.ConversationID,
		TurnId: config.TurnID, AttemptId: config.AttemptID,
		ExecutionSelection: snapshot.ExecutionSelection, Input: "input"}
	for count := 0; count < 2; count++ {
		outcome, err := turns.dispatchAgentHookEvent(context.Background(), config, payload)
		if err != nil || outcome.Decision != "allow" || outcome.AdditionalContext != "original judgement" {
			t.Fatal(outcome, err)
		}
	}
	if requests.Load() != 1 {
		t.Fatal("replay invoked the model again", requests.Load())
	}
	var turn persistence.AgentTurn
	if err := db.First(&turn, "id = ?", config.TurnID).Error; err != nil {
		t.Fatal(err)
	}
	if turn.ProviderAuxiliaryCount != 1 {
		t.Fatal("Hook model did not consume the original shared auxiliary budget", turn.ProviderAuxiliaryCount)
	}
	var runs []persistence.AgentHookRun
	if err := db.Find(&runs).Error; err != nil || len(runs) != 1 || runs[0].Status != "completed" {
		t.Fatal("model judgement did not retain one original outcome", runs, err)
	}
}
