package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
)

func TestReviewAnthropicNativeToolCallsPreserveOriginalExecutionAndLinkage(t *testing.T) {
	for _, cached := range []bool{false, true} {
		for _, mode := range []string{"learning", "disallowed", "duplicate", "malformed",
			"numeric-id", "missing-id", "wrong-content", "invalid-json", "padded-id", "colliding-id",
			"missing-block-type", "null-block-type", "empty-block-type", "null-block",
			"only-missing-block-type", "only-null-block-type", "only-empty-block-type", "only-null-block",
			"learning-nontool"} {
			t.Run(fmt.Sprintf("cache_%t_%s", cached, mode), func(t *testing.T) {
				defer setupTestCatalog()()
				db := openAdmissionTestDB(t, fmt.Sprintf("review_anthropic_%t_%s", cached, mode))
				if err := db.AutoMigrate(
					&persistence.Review{}, &persistence.Agent{}, &persistence.Skill{},
					&persistence.SkillVersion{}, &persistence.SkillResource{},
					&persistence.ImmutableContentBlob{}, &persistence.CapabilityManifest{},
					&persistence.Memory{},
				); err != nil {
					t.Fatal(err)
				}
				memories := NewMemoryService(nil)
				skills := NewSkillService(NewSkillsGuardService(), nil)
				registry := NewToolRegistryService(memories, skills)
				executions := 0
				for _, name := range []string{"memory", "skill_manage"} {
					definition := *registry.Definitions([]string{name})[0]
					handler := definition.Handler
					definition.Handler = func(ctx context.Context, meta *domain.ToolCallMeta, args json.RawMessage) (*domain.ToolResult, error) {
						executions++
						if meta.ActorID != "actor-a" || meta.AgentID != "agent-review" ||
							meta.TurnID != "turn-review" || meta.ConversationID != "conversation-review" {
							t.Errorf("native Review changed execution identity: %+v", meta)
						}
						return handler(ctx, meta, args)
					}
					registry.Register(&definition)
				}
				calls := []map[string]any{
					{"type": "tool_use", "id": "memory-original", "name": "memory",
						"input": map[string]any{"action": "add", "target": "memory", "content": "Verify original results before continuing."}},
					{"type": "tool_use", "id": "skill-original", "name": "skill_manage",
						"input": map[string]any{"action": "create", "name": "verified-rule",
							"description": "Verified procedure", "content": "Read the original output before reporting success."}},
				}
				switch mode {
				case "disallowed":
					calls[1]["name"] = "local_shell_exec"
				case "duplicate":
					calls[1]["id"] = "memory-original"
				case "malformed":
					calls[1]["input"] = []any{}
				case "numeric-id":
					calls[1]["id"] = 42
				case "missing-id":
					delete(calls[1], "id")
				case "padded-id":
					calls[1]["id"] = " skill-original "
				case "colliding-id":
					calls[1]["id"] = " memory-original "
				}
				switch strings.TrimPrefix(mode, "only-") {
				case "missing-block-type":
					delete(calls[1], "type")
				case "null-block-type":
					calls[1]["type"] = nil
				case "empty-block-type":
					calls[1]["type"] = ""
				case "null-block":
					calls[1] = nil
				}
				content := []any{calls[0], calls[1]}
				if strings.HasPrefix(mode, "only-") {
					content = content[1:]
				}
				if mode == "learning-nontool" {
					content = append(content,
						map[string]any{"type": "thinking", "thinking": "internal reasoning"},
						map[string]any{"type": "future_documented_block", "data": "opaque"})
				}
				var hits atomic.Int32
				upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					hit := hits.Add(1)
					if r.URL.Path != "/v1/messages" || r.Header.Get("x-api-key") != "review-test-key" ||
						r.Header.Get("anthropic-version") != anthropicAPIVersion {
						t.Errorf("native request lost endpoint or authorized credential")
					}
					var request struct {
						Model string `json:"model"`
						Tools []struct {
							Name   string          `json:"name"`
							Schema json.RawMessage `json:"input_schema"`
						} `json:"tools"`
						Messages []struct {
							Role    string                       `json:"role"`
							Content []map[string]json.RawMessage `json:"content"`
						} `json:"messages"`
					}
					if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
						t.Error(err)
					}
					if request.Model != "test-model" || len(request.Tools) != 2 {
						t.Errorf("native Review changed its model or exposed tools: %+v", request)
					}
					for _, tool := range request.Tools {
						definitions := registry.Definitions([]string{tool.Name})
						if len(definitions) != 1 || tool.Name != "memory" && tool.Name != "skill_manage" {
							t.Errorf("unexpected native schema: %s", tool.Name)
							continue
						}
						var got, want any
						_ = json.Unmarshal(tool.Schema, &got)
						_ = json.Unmarshal(definitions[0].JSONSchema, &want)
						gotJSON, _ := json.Marshal(got)
						wantJSON, _ := json.Marshal(want)
						if string(gotJSON) != string(wantJSON) {
							t.Error("native Review did not use the original registered schema")
						}
					}
					w.Header().Set("Content-Type", "application/json")
					if hit == 1 {
						if mode == "invalid-json" {
							_, _ = w.Write([]byte(`{"content":invalid}`))
							return
						}
						if mode == "wrong-content" {
							_, _ = w.Write([]byte(`{"content":{"type":"tool_use"}}`))
							return
						}
						_ = json.NewEncoder(w).Encode(map[string]any{
							"content": content, "model": "test-model", "stop_reason": "tool_use",
							"usage": map[string]int{"input_tokens": 10, "output_tokens": 4},
						})
						return
					}
					if len(request.Messages) < 2 {
						t.Error("native continuation lost original tool history")
					} else {
						assistant := request.Messages[len(request.Messages)-2]
						results := request.Messages[len(request.Messages)-1]
						if assistant.Role != "assistant" || results.Role != "user" ||
							len(assistant.Content) != 2 || len(results.Content) != 2 {
							t.Errorf("native continuation changed tool batch: %+v", request.Messages)
						} else {
							for index, id := range []string{"memory-original", "skill-original"} {
								if string(assistant.Content[index]["id"]) != fmt.Sprintf("%q", id) ||
									string(results.Content[index]["tool_use_id"]) != fmt.Sprintf("%q", id) ||
									!json.Valid(assistant.Content[index]["input"]) {
									t.Error("native continuation lost exact request/result linkage")
								}
							}
							if !strings.Contains(string(results.Content[0]["content"]), "Memory added") ||
								!strings.Contains(string(results.Content[1]["content"]), "created") {
								t.Error("native continuation did not receive real Memory/Skill results")
							}
							_, hasCache := results.Content[1]["cache_control"]
							if hasCache != cached {
								t.Error("native cache path lost its result breakpoint")
							}
						}
					}
					_, _ = w.Write([]byte(`{"content":[{"type":"text","text":"review complete"}],"stop_reason":"end_turn"}`))
				}))
				defer upstream.Close()
				ctx := context.Background()
				providers := NewProviderConfigService()
				record, err := providers.Create(ctx, ProviderCreateRequest{
					Scope: ProviderScopeStation, ProviderID: "test-provider",
					Protocol: "anthropic", BaseURL: upstream.URL,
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
				var cache *PromptCachingService
				if cached {
					cache = NewPromptCachingService()
				}
				adapter := NewProviderService(cache)
				adapter.SetAdmissionResolver(NewRuntimeAdmissionResolver(providers, NewModelConfigService()))
				review := NewReviewService(NewCredentialPoolService(), NewErrorClassifierService(), adapter, memories, skills, registry, nil)
				reservations := 0
				review.SetAuxiliaryDispatchReserver(func(context.Context, string) error { reservations++; return nil })
				review.runReview("turn-review", "conversation-review", "agent-review", "actor-a",
					record.Name, "test-model", domain.ReviewTypeSkill,
					[]domain.Message{{Role: domain.MessageRoleUser, Content: "Review the verified procedure"}},
					&domain.NudgeState{}, false, true)
				var outcome persistence.Review
				if err := db.First(&outcome, "turn_id = ?", "turn-review").Error; err != nil {
					t.Fatal(err)
				}
				var memoryRows []persistence.Memory
				var skillRows []persistence.Skill
				_ = db.Find(&memoryRows).Error
				_ = db.Find(&skillRows).Error
				if strings.HasPrefix(mode, "learning") {
					if executions != 2 || len(memoryRows) != 1 || len(skillRows) != 1 ||
						hits.Load() != 2 || reservations != 2 || outcome.ErrorReason != nil {
						t.Fatalf("native Review lost learning: executions=%d memory=%+v skills=%+v outcome=%+v",
							executions, memoryRows, skillRows, outcome)
					}
					memory := memoryRows[0]
					if memory.AgentID != "agent-review" || memory.Source != "review" ||
						memory.TrustScore != 0.4 || memory.SourceTurnID == nil || *memory.SourceTurnID != "turn-review" ||
						memory.SourceReviewID == nil || *memory.SourceReviewID != outcome.ID ||
						skillRows[0].AgentID != "agent-review" || skillRows[0].Version != 1 {
						t.Fatalf("native Review changed learning ownership/provenance: memory=%+v skills=%+v", memory, skillRows)
					}
				} else if executions != 0 || len(memoryRows) != 0 || len(skillRows) != 0 ||
					hits.Load() != 1 || reservations != 1 || outcome.ErrorReason == nil || outcome.RetryAttempted {
					t.Fatalf("invalid native batch performed a side effect: mode=%s executions=%d outcome=%+v", mode, executions, outcome)
				}
			})
		}
	}
}

func TestAnthropicStreamNativeToolCalls(t *testing.T) {
	events := []string{
		`{"type":"message_start","message":{"model":"original-model","usage":{"input_tokens":12}}}`,
		`{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"original-a","name":"memory","input":{}}}`,
		`{"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"original-b","name":"skill_manage","input":{}}}`,
		`{"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\"action\":"}}`,
		`{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\"action\":\"add\"}"}}`,
		`{"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"\"create\"}"}}`,
		`{"type":"content_block_stop","index":1}`,
		`{"type":"content_block_stop","index":0}`,
		`{"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":7}}`,
		`{"type":"message_stop"}`,
	}
	for _, mode := range []string{"complete", "incomplete", "error", "cancel",
		"early-stop", "active-stop", "duplicate-stop", "late-start", "late-delta", "late-block-stop",
		"missing-block-stop", "numeric-type", "missing-type",
		"missing-block-type", "null-block-type", "empty-block-type", "null-block", "missing-block",
		"complete-nontool"} {
		t.Run(mode, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "text/event-stream")
				if mode == "cancel" {
					fmt.Fprint(w, "data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"stop\"}}\n\n")
					return
				}
				selected := events
				if mode == "incomplete" {
					selected = events[:len(events)-1]
				}
				switch mode {
				case "early-stop":
					selected = append([]string{`{"type":"message_stop"}`}, events...)
				case "active-stop":
					selected = append(append([]string(nil), events[:3]...), `{"type":"message_stop"}`)
					selected = append(selected, events[3:]...)
				case "duplicate-stop":
					selected = append(append([]string(nil), events...), `{"type":"message_stop"}`)
				case "late-start":
					selected = append(append([]string(nil), events...), `{"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"late","name":"memory","input":{}}}`)
				case "late-delta":
					selected = append(append([]string(nil), events...), events[4])
				case "late-block-stop":
					selected = append(append([]string(nil), events...), events[7])
				case "missing-block-stop":
					selected = append(append([]string(nil), events[:7]...), events[8:]...)
				case "numeric-type":
					selected = append(append([]string(nil), events...), `{"type":42}`)
				case "missing-type":
					selected = append(append([]string(nil), events...), `{}`)
				case "missing-block-type", "null-block-type", "empty-block-type", "null-block", "missing-block":
					var start map[string]any
					if err := json.Unmarshal([]byte(events[2]), &start); err != nil {
						t.Error(err)
					}
					block := start["content_block"].(map[string]any)
					switch mode {
					case "missing-block-type":
						delete(block, "type")
					case "null-block-type":
						block["type"] = nil
					case "empty-block-type":
						block["type"] = ""
					case "null-block":
						start["content_block"] = nil
					case "missing-block":
						delete(start, "content_block")
					}
					encoded, err := json.Marshal(start)
					if err != nil {
						t.Error(err)
					}
					// Stop the malformed block without any input delta: a later
					// delta's missing-call error must not conceal this bypass.
					selected = []string{events[0], events[1], string(encoded), events[4],
						events[6], events[7], events[8], events[9]}
				case "complete-nontool":
					selected = append(append([]string(nil), events[:9]...),
						`{"type":"content_block_start","index":2,"content_block":{"type":"future_documented_block","data":"opaque"}}`,
						`{"type":"content_block_stop","index":2}`, events[9])
				}
				for _, event := range selected {
					fmt.Fprintf(w, "data: %s\n\n", event)
				}
				if mode == "error" {
					fmt.Fprint(w, "data: {\"type\":\"error\",\"error\":{\"message\":\"private upstream detail\"}}\n\n")
				}
			}))
			defer upstream.Close()
			cancelled := errors.New("consumer stopped")
			result, err := NewProviderService(nil).callAnthropicStream(context.Background(), upstream.URL, "key", map[string]any{},
				func(context.Context, ProviderDelta) error {
					if mode == "cancel" {
						return cancelled
					}
					t.Error("tool input fragments must not be emitted as executable deltas")
					return nil
				}, nil)
			if strings.HasPrefix(mode, "complete") {
				if err != nil || len(result.ToolCalls) != 2 || result.ToolCalls[0].ID != "original-a" ||
					result.ToolCalls[1].ID != "original-b" || result.ToolCalls[1].Arguments != `{"action":"create"}` ||
					result.Model != "original-model" || result.InputTokens != 12 || result.OutputTokens != 7 {
					t.Fatalf("native stream lost correlation or usage: result=%+v err=%v", result, err)
				}
			} else if err == nil || result != nil || mode == "cancel" && !errors.Is(err, cancelled) ||
				strings.Contains(err.Error(), "private upstream detail") {
				t.Fatalf("failed native stream became success or leaked diagnostics: result=%+v err=%v", result, err)
			}
			if strings.HasSuffix(mode, "block-type") || mode == "null-block" || mode == "missing-block" {
				var format *providerResponseFormatError
				if !errors.As(err, &format) {
					t.Fatalf("malformed content block lost its format verdict: %v", err)
				}
			}
		})
	}
}

func TestAnthropicNativeHistoryRejectsUnlinkedResultsAndPreservesInputs(t *testing.T) {
	calls := json.RawMessage(`[{"id":"original-id","type":"function","function":{"name":"memory","arguments":"{\"action\":\"add\"}"}}]`)
	messages := []domain.Message{
		{Role: domain.MessageRoleUser, Content: "original input"},
		{Role: domain.MessageRoleAssistant, ToolCallsJSON: calls},
		{Role: domain.MessageRoleTool, Content: "original result", MetadataJSON: json.RawMessage(`{"tool_call_id":"original-id"}`)},
	}
	before, _ := json.Marshal(messages)
	plain, err := toAnthropicMessages(messages)
	if err != nil {
		t.Fatal(err)
	}
	cached, err := NewPromptCachingService().Apply(context.Background(), "original system", messages, "anthropic")
	if err != nil || cached.BreakpointCount != 4 {
		t.Fatalf("native caching lost original breakpoints: %+v %v", cached, err)
	}
	for _, message := range cached.Messages {
		for _, block := range message["content"].([]any) {
			delete(block.(map[string]any), "cache_control")
		}
	}
	got, _ := json.Marshal(cached.Messages)
	want, _ := json.Marshal(plain)
	after, _ := json.Marshal(messages)
	if string(got) != string(want) || string(before) != string(after) {
		t.Fatal("caching changed native pairs or mutated original messages")
	}
	for _, metadata := range []string{`{}`, `{"tool_call_id":"foreign-id"}`} {
		messages[2].MetadataJSON = json.RawMessage(metadata)
		if _, err := toAnthropicMessages(messages); err == nil {
			t.Fatal("unlinked native result was accepted")
		}
	}
	if _, err := toAnthropicMessages(messages[:2]); err == nil {
		t.Fatal("unanswered native tool call was accepted")
	}
	padded := []domain.Message{
		{Role: domain.MessageRoleAssistant, ToolCallsJSON: json.RawMessage(`[{"id":" original-id ","type":"function","function":{"name":"memory","arguments":"{}"}}]`)},
		{Role: domain.MessageRoleTool, Content: "original result", MetadataJSON: json.RawMessage(`{"tool_call_id":" original-id "}`)},
	}
	if _, err := toAnthropicMessages(padded); err == nil {
		t.Fatal("history silently normalized a malformed original identity")
	}
	classified := NewErrorClassifierService().Classify(
		fmt.Errorf("wrapped: %w", &providerResponseFormatError{message: "invalid native input"}), "original", "model", 0, 0)
	if classified.Reason != domain.FailoverReasonFormatError || classified.Retryable ||
		classified.ShouldRotateCredential || classified.ShouldFallback {
		t.Fatalf("native format failure changed credential or retry authority: %+v", classified)
	}
}

func TestAnthropicCompleteMalformedInputIsNotRetryable(t *testing.T) {
	assertFormat := func(t *testing.T, err error) {
		t.Helper()
		var format *providerResponseFormatError
		if !errors.As(err, &format) {
			t.Fatalf("complete malformed input lost its format identity: %v", err)
		}
		result := NewErrorClassifierService().Classify(err, "anthropic", "model", 90, 100)
		if result.Reason != domain.FailoverReasonFormatError || result.Retryable ||
			result.ShouldRotateCredential || result.ShouldFallback || result.ShouldCompress {
			t.Fatalf("complete format failure can spend another request: %+v", result)
		}
	}
	for _, events := range [][]string{
		{`{"type":"content_block_start","content_block":{"type":"tool_use"}}`},
		{`{"type":"content_block_start","index":-1,"content_block":{"type":"tool_use"}}`},
		{`{"type":"content_block_start","index":0,"content_block":{"type":"text"}}`,
			`{"type":"content_block_start","index":0,"content_block":{"type":"text"}}`},
		{`{"type":"content_block_start","index":0,"content_block":{"type":"text"}}`,
			`{"type":"content_block_stop","index":0}`,
			`{"type":"content_block_start","index":0,"content_block":{"type":"text"}}`},
		{`{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{}"}}`},
		{`{"type":"content_block_stop","index":0}`},
	} {
		t.Run(strings.Join(events, "/"), func(t *testing.T) {
			var stream anthropicStreamTools
			var err error
			for _, event := range events {
				if err = stream.consume(event); err != nil {
					break
				}
			}
			assertFormat(t, err)
		})
	}
	for _, calls := range []string{
		`{`, `[]`, `null`,
		`[{"id":"id","type":"unsupported","function":{"name":"memory","arguments":"{}"}}]`,
		`[{"id":"id","function":{"name":"memory","arguments":"[]"}}]`,
		`[{"id":" id ","function":{"name":"memory","arguments":"{}"}}]`,
	} {
		t.Run(calls, func(t *testing.T) {
			_, err := toAnthropicMessages([]domain.Message{{
				Role: domain.MessageRoleAssistant, ToolCallsJSON: json.RawMessage(calls),
			}})
			assertFormat(t, err)
		})
	}
	call := domain.Message{Role: domain.MessageRoleAssistant,
		ToolCallsJSON: json.RawMessage(`[{"id":"id","function":{"name":"memory","arguments":"{}"}}]`)}
	for _, messages := range [][]domain.Message{
		{call},
		{call, {Role: domain.MessageRoleAssistant, Content: "premature"}},
		{call, {Role: domain.MessageRoleUser, Content: "premature"}},
		{call, {Role: domain.MessageRoleTool, MetadataJSON: json.RawMessage(`{"tool_call_id":"other"}`)}},
		{{Role: domain.MessageRoleTool, MetadataJSON: json.RawMessage(`{"tool_call_id":"id"}`)}},
	} {
		_, err := toAnthropicMessages(messages)
		assertFormat(t, err)
	}
	var incomplete anthropicStreamTools
	if _, err := incomplete.result(); err == nil {
		t.Fatal("truncated stream became a completed response")
	} else {
		var format *providerResponseFormatError
		if errors.As(err, &format) {
			t.Fatal("transport truncation was relabelled as complete malformed input")
		}
	}
}

func TestAnthropicResponseTransportTruncationPreservesCause(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Length", "200")
		_, _ = w.Write([]byte(`{"content":[`))
	}))
	defer upstream.Close()
	result, err := NewProviderService(nil).callAnthropic(context.Background(), upstream.URL, "", "test-model",
		"", nil, nil, nil, nil, 64, nil)
	var format *providerResponseFormatError
	if result != nil || !errors.Is(err, io.ErrUnexpectedEOF) || errors.As(err, &format) {
		t.Fatalf("truncated transport changed error identity: result=%+v err=%v", result, err)
	}
}

func TestAnthropicStreamTransportTruncationPreservesCause(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.Header().Set("Content-Length", "200")
		_, _ = w.Write([]byte(`data: {"type":"content_block_start"`))
	}))
	defer upstream.Close()
	result, err := NewProviderService(nil).callAnthropicStream(context.Background(), upstream.URL, "",
		map[string]any{}, func(context.Context, ProviderDelta) error { return nil }, nil)
	var format *providerResponseFormatError
	if result != nil || !errors.Is(err, io.ErrUnexpectedEOF) || errors.As(err, &format) {
		t.Fatalf("truncated SSE transport changed error identity: result=%+v err=%v", result, err)
	}
	classification := NewErrorClassifierService().Classify(err, "anthropic", "model", 0, 0)
	if classification.Reason == domain.FailoverReasonFormatError || !classification.Retryable {
		t.Fatalf("truncated transport lost recovery semantics: %+v", classification)
	}
}

func TestAnthropicStreamCompleteMalformedFrameIsFormatFailureDespiteLaterTransportError(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.Header().Set("Content-Length", "200")
		_, _ = w.Write([]byte("data: {\"type\":\n\n"))
	}))
	defer upstream.Close()
	result, err := NewProviderService(nil).callAnthropicStream(context.Background(), upstream.URL, "",
		map[string]any{}, func(context.Context, ProviderDelta) error { return nil }, nil)
	var format *providerResponseFormatError
	if result != nil || !errors.As(err, &format) {
		t.Fatalf("complete malformed SSE frame lost format identity: result=%+v err=%v", result, err)
	}
	classification := NewErrorClassifierService().Classify(err, "anthropic", "model", 0, 0)
	if classification.Reason != domain.FailoverReasonFormatError || classification.Retryable ||
		classification.ShouldRotateCredential || classification.ShouldFallback {
		t.Fatalf("complete malformed frame gained transport recovery: %+v", classification)
	}
}
