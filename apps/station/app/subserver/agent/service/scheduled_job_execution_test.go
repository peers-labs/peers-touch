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

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

// Source integration: the original FIFO worker, Turn kernel, HTTP model
// transport, history reader and terminal persistence execute together.
// This does not substitute for the selected native Desktop Journey.
func TestScheduledJobOriginalWorkerExecutesModelAndRetainsConversationHistory(t *testing.T) {
	db, original, admission := modelSelectionFixture(t)
	if err := db.AutoMigrate(persistence.AllModels()...); err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.SetMaxOpenConns(1)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if err := db.Create(&persistence.Conversation{ID: "conversation-1", AgentID: "agent-1",
		ActorPTID: selectionTestActor, Title: "Original work", Status: "active", Version: 1,
		ActiveBranchMessageID: "previous-answer"}).Error; err != nil {
		t.Fatal(err)
	}
	for _, message := range []persistence.AgentMessage{
		{ID: "previous-question", ConversationID: "conversation-1", Role: "user", Seq: 1,
			Status: "completed", Content: stringPointerValue("Keep track of the original branch.")},
		{ID: "previous-answer", ConversationID: "conversation-1", Role: "assistant", Seq: 2,
			Status: "completed", Content: stringPointerValue("The original branch is release/example."),
			ParentMessageID: stringPointerValue("previous-question")},
	} {
		if err := db.Create(&message).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := db.Model(&persistence.Agent{}).Where("id = ?", "agent-1").
		Update("config_json", `{"tools":[]}`).Error; err != nil {
		t.Fatal(err)
	}
	var requests atomic.Int32
	var input atomic.Value
	endpoint := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body json.RawMessage
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Error(err)
		}
		var wire struct {
			Stream   bool              `json:"stream"`
			Messages []json.RawMessage `json:"messages"`
		}
		if err := json.Unmarshal(body, &wire); err != nil {
			t.Error(err)
		}
		// Count the exact original user message, excluding title generation.
		foreground := false
		for _, raw := range wire.Messages {
			var message struct {
				Role    string `json:"role"`
				Content string `json:"content"`
			}
			if json.Unmarshal(raw, &message) == nil && message.Role == "user" &&
				message.Content == "Continue the original branch check now." {
				foreground = true
			}
		}
		if foreground {
			requests.Add(1)
			input.Store(string(body))
		}
		if wire.Stream {
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = w.Write([]byte("data: {\"id\":\"scheduled-original-answer\",\"model\":\"shared-model\",\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":\"Scheduled check completed for release/example.\"},\"finish_reason\":null}]}\n\n"))
			_, _ = w.Write([]byte("data: {\"id\":\"scheduled-original-answer\",\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"stop\"}],\"usage\":{\"prompt_tokens\":30,\"completion_tokens\":10}}\n\ndata: [DONE]\n\n"))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"id": "scheduled-original-answer", "model": "shared-model",
			"choices": []any{map[string]any{"index": 0, "message": map[string]any{
				"role": "assistant", "content": "Scheduled check completed for release/example.",
			}, "finish_reason": "stop"}},
			"usage": map[string]int{"prompt_tokens": 30, "completion_tokens": 10},
		})
	}))
	defer endpoint.Close()
	if err := db.Model(&persistence.AgentProvider{}).
		Where("actor_ptid = ? AND name = ?", selectionTestActor, "provider-a").
		Update("base_url", endpoint.URL).Error; err != nil {
		t.Fatal(err)
	}
	var provider persistence.AgentProvider
	if err := db.First(&provider, "actor_ptid = ? AND name = ?", selectionTestActor, "provider-a").Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.Credential{ID: provider.ID, ActorPTID: selectionTestActor,
		Provider: "provider-a", AuthType: "api_key", Source: "test", Status: "active", Version: 1}).Error; err != nil {
		t.Fatal(err)
	}
	models := NewProviderService(nil)
	models.SetAdmissionResolver(original.admissionResolver)
	memory := NewMemoryService(nil)
	turns := NewTurnService(NewErrorClassifierService(), memory, nil, NewPromptAssemblyService(memory, nil),
		NewCompressionService(), models, NewCredentialPoolService(), nil,
		NewToolRegistryService(nil, nil), nil, nil, NewConversationService())
	turns.SetAdmissionResolver(original.admissionResolver)
	turns.SetCapabilityReadiness(NewCapabilityAuthorityReadinessService(
		NewCapabilityAuthorityService(db), NewAgentService(), original.admissionResolver))
	turns.SetAttachmentAdmissionService(NewAttachmentAdmissionService(nil))
	turns.SetTurnAdmissionService(admission)
	admission.SetRequestPreflight(turns.ResolveTurnAdmission)
	turns.SetExecutionLifecycle(ctx)
	t.Cleanup(func() {
		stopCtx, stopCancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer stopCancel()
		if err := turns.StopExecutionLifecycle(stopCtx); err != nil {
			t.Error(err)
		}
	})
	scheduler := NewScheduledJobServiceWithDB(admission, db)
	mode := model.ScheduledJobConversationMode_SCHEDULED_JOB_CONVERSATION_MODE_ATTACH_EXISTING
	conversationID := "conversation-1"
	job, _, err := scheduler.CreateScheduledJob(ctx, selectionTestActor, &model.CreateScheduledJobRequest{
		AgentId: "agent-1", Name: "Check branch", Prompt: "Continue the original branch check now.",
		IntervalSec: 60, Enabled: true,
		ScheduleKind:     model.ScheduledJobScheduleKind_SCHEDULED_JOB_SCHEDULE_KIND_INTERVAL,
		ConversationMode: &mode, TargetConversationId: &conversationID})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&persistence.ScheduledJob{}).Where("id = ?", job.JobId).
		Update("next_due_at", time.Now().UTC().Add(-time.Minute)).Error; err != nil {
		t.Fatal(err)
	}
	scheduler.sweepDueJobs(ctx)
	var run persistence.ScheduledJobRun
	if err := db.First(&run, "job_id = ?", job.JobId).Error; err != nil || run.TurnID == "" {
		t.Fatal("scheduled input was not admitted", run, err)
	}
	if err := turns.drainQueuedTurns(ctx); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(10 * time.Second)
	var turn persistence.AgentTurn
	for {
		if err := db.First(&turn, "id = ?", run.TurnID).Error; err != nil {
			t.Fatal(err)
		}
		if turn.Status == "completed" || turn.Status == "failed" {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("original queue worker did not settle", turn)
		}
		time.Sleep(10 * time.Millisecond)
	}
	if turn.Status != "completed" || requests.Load() != 1 {
		t.Fatal("scheduled Turn did not execute the original HTTP model once", turn, requests.Load())
	}
	sent, _ := input.Load().(string)
	for _, expected := range []string{"Keep track of the original branch.", "release/example", job.Prompt} {
		if !strings.Contains(sent, expected) {
			t.Fatal("original model input lost conversation history", expected, sent)
		}
	}
	scheduler.recoverScheduledRuns(ctx)
	if err := db.First(&run, "id = ?", run.ID).Error; err != nil || run.Status != scheduledRunStatusSuccess ||
		run.TurnID != turn.ID || run.ConversationID != conversationID {
		t.Fatal("original execution was not reconciled to its occurrence", run, err)
	}
	var answer persistence.AgentMessage
	if err := db.Where("turn_id = ? AND role = ? AND content = ?", turn.ID, "assistant",
		"Scheduled check completed for release/example.").First(&answer).Error; err != nil {
		t.Fatal("original Turn has no persisted answer", err)
	}
	if answer.ConversationID != conversationID {
		t.Fatal("scheduled answer moved to another conversation")
	}
	scheduler.recoverScheduledRuns(ctx)
	if requests.Load() != 1 {
		t.Fatal("reconciliation dispatched the model again")
	}
}
