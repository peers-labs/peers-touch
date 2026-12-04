package service

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
)

func TestReviewNativeToolCallsPreserveOriginalExecutionAndLinkage(t *testing.T) {
	for _, test := range []struct {
		name           string
		callNames      []string
		duplicateBatch bool
		duplicateRound bool
		wantExecutions int
		wantRequests   int32
		wantError      string
	}{
		{name: "empty_content", callNames: []string{"skill_manage"}, wantExecutions: 1, wantRequests: 2},
		{name: "restricted_batch", callNames: []string{"skill_manage", "local_shell_exec"}, wantRequests: 1, wantError: "disallowed"},
		{name: "duplicate_batch", callNames: []string{"skill_manage", "skill_manage"}, duplicateBatch: true, wantRequests: 1, wantError: "duplicate"},
		{name: "duplicate_round", callNames: []string{"skill_manage"}, duplicateRound: true, wantExecutions: 1, wantRequests: 2, wantError: "duplicate"},
	} {
		t.Run(test.name, func(t *testing.T) {
			defer setupTestCatalog()()
			db := openAdmissionTestDB(t, "review_native_"+test.name)
			if err := db.AutoMigrate(
				&persistence.Review{}, &persistence.Agent{}, &persistence.Skill{},
				&persistence.SkillVersion{}, &persistence.SkillResource{},
				&persistence.ImmutableContentBlob{}, &persistence.CapabilityManifest{},
				&persistence.Memory{},
			); err != nil {
				t.Fatal(err)
			}
			ctx := context.Background()
			skills := NewSkillService(NewSkillsGuardService(), nil)
			registry := NewToolRegistryService(nil, skills)
			definition := *registry.Definitions([]string{"skill_manage"})[0]
			originalHandler := definition.Handler
			executions := 0
			definition.Handler = func(ctx context.Context, meta *domain.ToolCallMeta, args json.RawMessage) (*domain.ToolResult, error) {
				executions++
				if meta.ActorID != "actor-a" || meta.AgentID != "agent-review" ||
					meta.ConversationID != "conversation-review" || meta.TurnID != "turn-review" {
					t.Errorf("Review lost its original actor/Agent/Turn: %+v", meta)
				}
				return originalHandler(ctx, meta, args)
			}
			registry.Register(&definition)
			var hits atomic.Int32
			var calls []openAIToolCall
			for index, name := range test.callNames {
				id := "review-call-" + string(rune('a'+index))
				if test.duplicateBatch {
					id = "review-call-a"
				}
				calls = append(calls, openAIToolCall{
					ID: id, Type: "function",
					Function: openAIFunctionCall{
						Name:      name,
						Arguments: `{"action":"create","name":"review-rule","description":"Retain the verified procedure","content":"Check the original result before continuing."}`,
					},
				})
			}
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				hit := hits.Add(1)
				if r.Header.Get("Authorization") != "Bearer review-test-key" {
					t.Error("Review lost its original authorized credential")
				}
				var request struct {
					Messages []openAIMessage `json:"messages"`
					Tools    []struct {
						Function struct {
							Name       string          `json:"name"`
							Parameters json.RawMessage `json:"parameters"`
						} `json:"function"`
					} `json:"tools"`
				}
				if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
					t.Error(err)
				}
				advertised := make(map[string]bool)
				for _, tool := range request.Tools {
					advertised[tool.Function.Name] = true
					defs := registry.Definitions([]string{tool.Function.Name})
					if len(defs) != 1 || !json.Valid(tool.Function.Parameters) {
						t.Errorf("Review advertised an unknown or malformed tool: %+v", tool.Function)
						continue
					}
					var got, want interface{}
					_ = json.Unmarshal(tool.Function.Parameters, &got)
					_ = json.Unmarshal(defs[0].JSONSchema, &want)
					gotJSON, _ := json.Marshal(got)
					wantJSON, _ := json.Marshal(want)
					if string(gotJSON) != string(wantJSON) {
						t.Error("Review did not use the original registered schema")
					}
				}
				if len(request.Tools) != 2 || !advertised["memory"] || !advertised["skill_manage"] {
					t.Errorf("Review tool exposure is not restricted: %+v", advertised)
				}
				w.Header().Set("Content-Type", "application/json")
				if hit > 1 {
					messages := request.Messages
					if len(messages) < 2 {
						t.Error("Review continuation has no native tool history")
					} else {
						assistant, result := messages[len(messages)-2], messages[len(messages)-1]
						resultText, resultIsText := result.Content.(string)
						if assistant.Role != "assistant" || len(assistant.ToolCalls) != 1 ||
							assistant.ToolCalls[0].ID != "review-call-a" ||
							assistant.ToolCalls[0].Function.Name != "skill_manage" ||
							assistant.ToolCalls[0].Function.Arguments != calls[0].Function.Arguments ||
							result.Role != "tool" || result.ToolCallID != "review-call-a" ||
							!resultIsText || !strings.Contains(resultText, "created") {
							t.Errorf("Review lost native assistant/result linkage: %+v", messages)
						}
					}
					if !test.duplicateRound {
						_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"review complete"},"finish_reason":"stop"}]}`))
						return
					}
				}
				_ = json.NewEncoder(w).Encode(map[string]interface{}{
					"choices": []interface{}{map[string]interface{}{
						"message":       map[string]interface{}{"content": "", "tool_calls": calls},
						"finish_reason": "tool_calls",
					}},
				})
			}))
			defer upstream.Close()
			providers := NewProviderConfigService()
			record, err := providers.Create(ctx, ProviderCreateRequest{
				Scope: ProviderScopeStation, ProviderID: "test-provider", BaseURL: upstream.URL,
			})
			if err != nil {
				t.Fatal(err)
			}
			if _, err := NewCredentialConfigService().Set(ctx, CredentialSetRequest{
				Scope: ProviderScopeStation, ProviderID: record.Name, APIKey: "review-test-key",
			}); err != nil {
				t.Fatal(err)
			}
			if _, err := providers.SetAccess(ctx, record.Name, 0,
				[]persistence.ProviderAccessGrant{{ActorPTID: "actor-a", ModelID: "test-model"}}); err != nil {
				t.Fatal(err)
			}
			adapter := NewProviderService(nil)
			adapter.SetAdmissionResolver(NewRuntimeAdmissionResolver(providers, NewModelConfigService()))
			review := NewReviewService(NewCredentialPoolService(), NewErrorClassifierService(), adapter, nil, skills, registry, nil)
			reservations := 0
			review.SetAuxiliaryDispatchReserver(func(context.Context, string) error {
				reservations++
				return nil
			})
			review.runReview("turn-review", "conversation-review", "agent-review", "actor-a",
				record.Name, "test-model", domain.ReviewTypeSkill,
				[]domain.Message{{Role: domain.MessageRoleUser, Content: "review the verified procedure"}},
				&domain.NudgeState{}, false, true)

			var outcome persistence.Review
			if err := db.First(&outcome, "turn_id = ?", "turn-review").Error; err != nil {
				t.Fatal(err)
			}
			var saved []persistence.Skill
			if err := db.Find(&saved).Error; err != nil {
				t.Fatal(err)
			}
			var versions int64
			if err := db.Model(&persistence.SkillVersion{}).Count(&versions).Error; err != nil {
				t.Fatal(err)
			}
			if executions != test.wantExecutions || len(saved) != test.wantExecutions ||
				versions != int64(test.wantExecutions) || hits.Load() != test.wantRequests ||
				reservations != int(test.wantRequests) || outcome.RetryAttempted {
				t.Fatalf("Review repeated or dropped execution: executions=%d skills=%d versions=%d requests=%d reservations=%d outcome=%+v",
					executions, len(saved), versions, hits.Load(), reservations, outcome)
			}
			if test.wantError == "" {
				if outcome.ErrorReason != nil {
					t.Fatalf("successful native tool Review failed: %+v", outcome)
				}
			} else if outcome.ErrorReason == nil || !strings.Contains(*outcome.ErrorReason, test.wantError) {
				t.Fatalf("Review hid the protocol refusal: %+v", outcome)
			}
			if len(saved) == 1 && (saved[0].AgentID != "agent-review" || saved[0].Version != 1) {
				t.Fatalf("Review crossed its original skill owner: %+v", saved)
			}
		})
	}
}

func TestReviewRateLimitPreservesCredentialForNextAuthorizedCall(t *testing.T) {
	defer setupTestCatalog()()
	db := openAdmissionTestDB(t, "review_rate_limit_credential")
	if err := db.AutoMigrate(&persistence.Review{}); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	providers := NewProviderConfigService()
	var hits atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer review-test-key" {
			t.Error("review lost the original owner-bound credential")
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		if hits.Add(1) == 1 {
			w.Header().Set("Retry-After", "60")
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte(`{"error":{"code":"RateLimitExceeded.EndpointTPMExceeded","message":"Tokens Per Minute limit exceeded"}}`))
			return
		}
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"next-call-ok"},"finish_reason":"stop"}]}`))
	}))
	defer upstream.Close()
	record, err := providers.Create(ctx, ProviderCreateRequest{
		Scope: ProviderScopeStation, ProviderID: "test-provider", BaseURL: upstream.URL,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := NewCredentialConfigService().Set(ctx, CredentialSetRequest{
		Scope: ProviderScopeStation, ProviderID: record.Name, APIKey: "review-test-key",
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := providers.SetAccess(ctx, record.Name, 0,
		[]persistence.ProviderAccessGrant{{ActorPTID: "actor-a", ModelID: "test-model"}}); err != nil {
		t.Fatal(err)
	}
	adapter := NewProviderService(nil)
	adapter.SetAdmissionResolver(NewRuntimeAdmissionResolver(providers, NewModelConfigService()))
	pool := NewCredentialPoolService()
	review := NewReviewService(pool, NewErrorClassifierService(), adapter, nil, nil, nil, nil)
	review.runReview("turn-review", "conversation-review", "agent-review", "actor-a",
		record.Name, "test-model", domain.ReviewTypeMemory,
		[]domain.Message{{Role: domain.MessageRoleUser, Content: "review this"}},
		&domain.NudgeState{}, true, false)

	var outcome persistence.Review
	if err := db.First(&outcome, "turn_id = ?", "turn-review").Error; err != nil {
		t.Fatal(err)
	}
	if outcome.ErrorReason == nil || !strings.Contains(*outcome.ErrorReason, "429") ||
		outcome.RetryAttempted || hits.Load() != 1 {
		t.Fatalf("rate-limited background review was retried or hidden: %+v hits=%d", outcome, hits.Load())
	}
	credential, err := pool.Lease(ctx, "actor-a", record.Name, "test-model", domain.RotationRoundRobin)
	if err != nil || credential.CredentialID != record.ID {
		t.Fatalf("transient review rate limit poisoned the original credential: %v %v", credential, err)
	}
	response, err := adapter.Call(ctx, &ProviderCallRequest{
		UserID: "actor-a", ProviderID: credential.CredentialID, ProviderType: record.Name,
		Model: "test-model", Messages: []domain.Message{{Role: domain.MessageRoleUser, Content: "next call"}},
	})
	if err != nil || response == nil || response.Content != "next-call-ok" || hits.Load() != 2 {
		t.Fatalf("next authorized call lost the original credential: %v %v", response, err)
	}
}
