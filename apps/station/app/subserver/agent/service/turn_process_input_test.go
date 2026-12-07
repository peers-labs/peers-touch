package service

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
)

func TestProcessSourceProviderInputFollowsHistoryBeforeCurrentToolPairs(t *testing.T) {
	f := newProcessFixture(t)
	f.observe(t, f.exit())
	var entry persistence.TurnQueueEntry
	if err := f.db.First(&entry).Error; err != nil {
		t.Fatal(err)
	}
	var admitted model.ExecuteTurnRequest
	if err := proto.Unmarshal(entry.RequestPayload, &admitted); err != nil {
		t.Fatal(err)
	}
	svc := &TurnService{}
	config, err := svc.queuedTurnConfig(f.actorID, &admitted, entry.AdmittedTurnID)
	if err != nil {
		t.Fatal(err)
	}
	assembly := &PromptAssemblyResult{SystemPrompt: "original instructions"}
	if err := svc.applyProcessSourceContext(context.Background(), f.db, config, assembly); err != nil {
		t.Fatal(err)
	}
	history := []domain.Message{
		{MessageID: "original-user", TurnID: f.origin.ID, Role: domain.MessageRoleUser,
			Content: "start once and read the output on exit"},
		{MessageID: "original-waiting", TurnID: f.origin.ID, Role: domain.MessageRoleAssistant,
			Content: "Waiting for original process exit"},
	}
	for _, continuation := range []bool{false, true} {
		name := "initial"
		current := []domain.Message{{MessageID: "current-empty", TurnID: config.TurnID,
			Role: domain.MessageRoleAssistant}}
		if continuation {
			name = "tool-continuation"
			current = []domain.Message{
				{MessageID: "current-call", TurnID: config.TurnID, Role: domain.MessageRoleAssistant,
					ToolCallsJSON: json.RawMessage(`[{"id":"read-original","type":"function","function":{"name":"local_process_read","arguments":"{}"}}]`)},
				{MessageID: "current-result", TurnID: config.TurnID, Role: domain.MessageRoleTool,
					MetadataJSON: json.RawMessage(`{"tool_call_id":"read-original"}`), Content: "original process output"},
			}
		}
		t.Run(name, func(t *testing.T) {
			messages := append(append([]domain.Message(nil), history...), current...)
			original := append([]domain.Message(nil), messages...)
			projected, err := projectProcessSourceMessages(config.TurnID, config.processSource, messages)
			if err != nil {
				t.Fatal(err)
			}
			retried, err := projectProcessSourceMessages(config.TurnID, config.processSource, projected)
			if err != nil || !reflect.DeepEqual(projected, retried) || !reflect.DeepEqual(messages, original) {
				t.Fatalf("projection changed source or retry input: %v", err)
			}
			var payload struct {
				Messages []openAIMessage `json:"messages"`
			}
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
					t.Error(err)
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"done"},"finish_reason":"stop"}]}`))
			}))
			defer upstream.Close()
			_, err = NewProviderService(nil).callOpenAI(context.Background(), upstream.URL, "", "test-model",
				assembly.SystemPrompt, projected, nil, "", domain.ThinkingModeAuto, 64, nil, nil)
			if err != nil {
				t.Fatal(err)
			}
			wantRoles := []string{"system", "user", "assistant", "system"}
			if continuation {
				wantRoles = append(wantRoles, "assistant", "tool")
			}
			var roles []string
			for _, message := range payload.Messages {
				roles = append(roles, message.Role)
			}
			if !reflect.DeepEqual(roles, wantRoles) {
				t.Fatalf("current process source is out of order: roles=%v want=%v", roles, wantRoles)
			}
			event := payload.Messages[3]
			text, ok := event.Content.(string)
			if !ok || !strings.Contains(text, f.identity.SessionId) ||
				!strings.Contains(text, f.identity.ExecutionId) ||
				payload.Messages[0].Content != "original instructions" ||
				payload.Messages[2].Content != history[1].Content {
				t.Fatal("event lost original identity or rewrote historical/system input")
			}
			for _, cached := range []bool{false, true} {
				t.Run(map[bool]string{false: "anthropic-plain", true: "anthropic-cache"}[cached], func(t *testing.T) {
					var wire struct {
						System   json.RawMessage `json:"system"`
						Messages []struct {
							Role    string           `json:"role"`
							Content []map[string]any `json:"content"`
						} `json:"messages"`
					}
					server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
						if err := json.NewDecoder(r.Body).Decode(&wire); err != nil {
							t.Error(err)
						}
						_, _ = w.Write([]byte(`{"content":[{"type":"text","text":"done"}]}`))
					}))
					defer server.Close()
					var cache *PromptCachingResult
					if cached {
						cache, err = NewPromptCachingService().Apply(context.Background(), assembly.SystemPrompt, projected, "anthropic")
						if err != nil {
							t.Fatal(err)
						}
					}
					_, err := NewProviderService(nil).callAnthropic(context.Background(), server.URL, "", "test-model",
						assembly.SystemPrompt, projected, nil, nil, cache, 64, nil)
					if err != nil {
						t.Fatal(err)
					}
					want := []string{"user", "assistant", "user"}
					if continuation {
						want = append(want, "assistant", "user")
					}
					var got []string
					for _, message := range wire.Messages {
						got = append(got, message.Role)
					}
					if !reflect.DeepEqual(got, want) {
						t.Fatalf("Anthropic lost ordered process input: roles=%v want=%v", got, want)
					}
					observation := wire.Messages[2].Content[0]["text"]
					if observation != text || wire.Messages[1].Content[0]["text"] != history[1].Content ||
						strings.Contains(string(wire.System), f.identity.SessionId) || !strings.Contains(string(wire.System), "original instructions") {
						t.Fatal("Anthropic changed verified observation or moved it into opening instructions")
					}
					if continuation && (wire.Messages[3].Content[0]["id"] != "read-original" ||
						wire.Messages[4].Content[0]["tool_use_id"] != "read-original") {
						t.Fatal("Anthropic lost the current original read/result pair")
					}
				})
			}
		})
	}
	var stored persistence.AgentTurn
	if err := f.db.First(&stored, "id = ?", config.TurnID).Error; err != nil {
		t.Fatal(err)
	}
	var count int64
	if err := f.db.Model(&persistence.AgentMessage{}).Count(&count).Error; err != nil {
		t.Fatal(err)
	}
	if count != 0 || stored.UserInput != nil || !config.SkipUserMessage || config.currentInput != "" {
		t.Fatal("provider projection fabricated durable messages or user input")
	}
	// Resumed configs may have no cached source. Recover only the persisted
	// admitted observation, and reject a later suppression before projection.
	config.processSource = nil
	request := &ProviderCallRequest{Messages: history}
	if err := svc.projectProcessSourceInput(context.Background(), config, request); err != nil ||
		len(request.Messages) != len(history)+1 {
		t.Fatalf("resume failed to recover the verified source: %v", err)
	}
	if err := f.db.Model(&persistence.TerminalSession{}).
		Where("id = ?", f.identity.SessionId).
		Update("notification_disposition", "suppressed").Error; err != nil {
		t.Fatal(err)
	}
	rejected := &ProviderCallRequest{Messages: history}
	if err := svc.projectProcessSourceInput(context.Background(), config, rejected); err == nil ||
		!reflect.DeepEqual(rejected.Messages, history) {
		t.Fatal("suppressed source changed provider input")
	}
}
