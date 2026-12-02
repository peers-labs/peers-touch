package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
)

func TestContextOverflowRetainsCommittedContinuationInput(t *testing.T) {
	for _, state := range []string{"committed-input", "emitted-request"} {
		t.Run(state, func(t *testing.T) {
			s, config, db := setupPinnedProviderExecution(t, "committed_overflow_"+state)
			if err := db.AutoMigrate(&persistence.Credential{}); err != nil {
				t.Fatal(err)
			}
			now := time.Now().UTC()
			if err := db.Create(&persistence.Credential{
				ID: "credential-overflow", ActorPTID: config.ActorID, Provider: config.Provider,
				AuthType: "api_key", Source: "test", Status: string(domain.CredentialStatusActive),
				Version: 1, CreatedAt: now, UpdatedAt: now,
			}).Error; err != nil {
				t.Fatal(err)
			}
			input := []domain.Message{{MessageID: "receipt", Role: domain.MessageRoleUser, Content: "immutable direction and original receipt"}}
			if state == "committed-input" {
				config.continuationInput = input
			} else {
				config.toolContinuation = &persistence.ToolContinuation{ProviderRequestEmitted: true}
			}
			s.credentialPool = NewCredentialPoolService()
			s.errorClassifier = NewErrorClassifierService()
			s.compression = NewCompressionService()
			cause := &ProviderHTTPError{StatusCode: http.StatusBadRequest, Body: "context length exceeded", Provider: config.Provider}
			calls := 0
			s.providerCall = func(ctx context.Context, request *ProviderCallRequest) (*ProviderCallResponse, error) {
				if err := request.BeforeDispatch(ctx); err != nil {
					return nil, err
				}
				calls++
				if !reflect.DeepEqual(request.Messages, input) {
					t.Fatalf("Provider input replaced: %+v", request.Messages)
				}
				return nil, cause
			}
			trace := &domain.TurnTrace{}
			_, _, records, _, err := s.providerCallWithRetry(context.Background(), config, config.TurnID, trace, "", input)
			if !errors.Is(err, cause) || calls != 1 || len(records) != 1 || trace.CompressionTriggered {
				t.Fatalf("committed overflow entered replacement/retry: err=%v calls=%d records=%d compression=%v",
					err, calls, len(records), trace.CompressionTriggered)
			}
			var typed *errcode.BizError
			if errors.As(err, &typed) {
				t.Fatalf("original Provider overflow replaced by %s", typed.Code)
			}
		})
	}
}

func contextWindowFixture(t *testing.T) (*TurnService, *gorm.DB, *TurnConfig) {
	t.Helper()
	db := openConversationAuthorityDB(t, "context_window_"+strings.ReplaceAll(t.Name(), "/", "_"))
	if err := db.AutoMigrate(&persistence.ContextWindow{}); err != nil {
		t.Fatal(err)
	}
	conversation := persistence.Conversation{
		ID: "topic", AgentID: "agent", ActorPTID: "ptid:person:owner",
		Title: "Context", Status: "active", Version: 1, ActiveBranchMessageID: "m8",
	}
	if err := db.Create(&conversation).Error; err != nil {
		t.Fatal(err)
	}
	turn := persistence.AgentTurn{
		ID: "current", AgentID: conversation.AgentID,
		ConversationID: conversation.ID, Status: "running",
	}
	if err := db.Create(&turn).Error; err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	for i := 0; i < 9; i++ {
		id, previous, owner := fmt.Sprintf("m%d", i), "", "history"
		if i > 0 {
			previous = fmt.Sprintf("m%d", i-1)
		}
		if i >= 7 {
			owner = turn.ID
		}
		body := fmt.Sprintf("original-%d ", i) + strings.Repeat("immutable original context ", 80)
		role := "user"
		if i%2 == 1 {
			role = "assistant"
		}
		row := persistence.AgentMessage{
			ID: id, ConversationID: conversation.ID, TurnID: &owner,
			Role: role, Content: &body, Status: "completed", Seq: int64(i + 1),
			ParentMessageID: optionalString(previous), CreatedAt: now, UpdatedAt: now,
		}
		if err := db.Create(&row).Error; err != nil {
			t.Fatal(err)
		}
	}
	return &TurnService{contextWindowsEnabled: true, compression: NewCompressionService()}, db, &TurnConfig{
		TurnID: turn.ID, AgentID: conversation.AgentID, ActorID: conversation.ActorPTID,
		ConversationID: conversation.ID, ContextWindowSize: 4096,
		RuntimeKind: model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL,
	}
}

func publishTestContextWindow(t *testing.T, s *TurnService, config *TurnConfig) ([]domain.Message, persistence.ContextWindow) {
	t.Helper()
	input, err := s.loadTurnContextMessages(context.Background(), config)
	if err != nil {
		t.Fatal(err)
	}
	head, tail, err := s.compression.splitEffectiveWindow(input, config.ContextWindowSize, config.TurnID)
	if err != nil || len(head) == 0 {
		t.Fatalf("split head=%d err=%v", len(head), err)
	}
	got, err := s.commitContextWindow(context.Background(), config, "summary preserving original rule", head, tail)
	if err != nil {
		t.Fatal(err)
	}
	db, _ := s.getDB(context.Background())
	var window persistence.ContextWindow
	if err := db.First(&window).Error; err != nil {
		t.Fatal(err)
	}
	return got, window
}

func TestContextWindowReusesEpochWithoutLoadingCoveredBodies(t *testing.T) {
	s, db, config := contextWindowFixture(t)
	got, window := publishTestContextWindow(t, s, config)
	if len(got) >= 9 || got[0].Role != domain.MessageRoleSystem {
		t.Fatalf("effective input=%+v", got)
	}
	var queries []string
	callback := "context-test-observe-covered-read"
	if err := db.Callback().Query().After("gorm:query").Register(callback, func(tx *gorm.DB) {
		queries = append(queries, tx.Statement.SQL.String())
	}); err != nil {
		t.Fatal(err)
	}
	defer db.Callback().Query().Remove(callback)
	// A fresh owner/config represents another Station process's first read.
	restarted := &TurnService{contextWindowsEnabled: true, compression: NewCompressionService()}
	recovered, err := restarted.loadTurnContextMessages(context.Background(), &TurnConfig{
		TurnID: config.TurnID, AgentID: config.AgentID,
		ActorID: config.ActorID, ConversationID: config.ConversationID,
		RuntimeKind: model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL,
	})
	if err != nil || !reflect.DeepEqual(got, recovered) {
		t.Fatalf("restart input differs: %+v err=%v", recovered, err)
	}
	for _, query := range queries {
		if strings.Contains(query, "agent_messages") &&
			strings.Contains(query, "SELECT *") && !strings.Contains(query, "id IN") {
			t.Fatalf("effective read reloaded every original body: %s", query)
		}
	}
	var after persistence.ContextWindow
	if err := db.First(&after).Error; err != nil || !reflect.DeepEqual(window, after) {
		t.Fatalf("read mutated epoch: %+v err=%v", after, err)
	}
	var originals []persistence.AgentMessage
	if err := db.Order("seq ASC").Find(&originals).Error; err != nil || len(originals) != 9 {
		t.Fatal("compression changed original history", err)
	}
	for i, row := range originals {
		if !strings.HasPrefix(revisionStringValue(row.Content), fmt.Sprintf("original-%d ", i)) {
			t.Fatal("compression changed original bytes")
		}
	}
}

func TestContextWindowPublicationRaceAndFailureRetainPreviousEpoch(t *testing.T) {
	for _, failure := range []string{"topic-version", "selected-head", "source-content", "epoch-race", "write-failure"} {
		t.Run(failure, func(t *testing.T) {
			s, db, config := contextWindowFixture(t)
			messages, before := publishTestContextWindow(t, s, config)
			// Use the loaded effective snapshot to publish a newer epoch.
			head, tail := messages[:2], messages[2:]
			switch failure {
			case "topic-version":
				if err := db.Model(&persistence.Conversation{}).Where("id = ?", config.ConversationID).
					Update("version", gorm.Expr("version + 1")).Error; err != nil {
					t.Fatal(err)
				}
			case "selected-head":
				if err := db.Model(&persistence.Conversation{}).Where("id = ?", config.ConversationID).
					Update("active_branch_message_id", "other-branch").Error; err != nil {
					t.Fatal(err)
				}
			case "source-content":
				if err := db.Model(&persistence.AgentMessage{}).Where("id = ?", tail[0].MessageID).
					Updates(map[string]interface{}{"content": "mutated", "updated_at": time.Now()}).Error; err != nil {
					t.Fatal(err)
				}
			case "epoch-race":
				if err := db.Model(&persistence.ContextWindow{}).Where("id = ?", before.ID).
					Update("epoch", gorm.Expr("epoch + 1")).Error; err != nil {
					t.Fatal(err)
				}
				if err := db.First(&before, "id = ?", before.ID).Error; err != nil {
					t.Fatal(err)
				}
			case "write-failure":
				if err := db.Exec(`CREATE TRIGGER fail_context_epoch BEFORE UPDATE ON agent_context_windows
					BEGIN SELECT RAISE(ABORT, 'exact window publication failure'); END`).Error; err != nil {
					t.Fatal(err)
				}
			}
			if _, err := s.commitContextWindow(context.Background(), config, "must not publish", head, tail); err == nil {
				t.Fatal("publication accepted a raced or failed snapshot")
			}
			var after persistence.ContextWindow
			if err := db.First(&after).Error; err != nil || !reflect.DeepEqual(before, after) {
				t.Fatalf("failure changed epoch: %+v err=%v", after, err)
			}
		})
	}
}

func TestContextWindowRejectsChangedCoveredAndRetainedSources(t *testing.T) {
	for _, target := range []string{"covered", "retained", "tombstoned", "checksum", "deleted-topic"} {
		t.Run(target, func(t *testing.T) {
			s, db, config := contextWindowFixture(t)
			_, window := publishTestContextWindow(t, s, config)
			var refs []contextMessageRef
			raw := window.CoveredRefsJSON
			if target == "retained" {
				raw = window.RetainedRefsJSON
			}
			if err := json.Unmarshal(raw, &refs); err != nil || len(refs) == 0 {
				t.Fatal(err)
			}
			var err error
			switch target {
			case "deleted-topic":
				err = db.Model(&persistence.Conversation{}).Where("id = ?", config.ConversationID).
					Update("status", "deleted").Error
			case "checksum":
				err = db.Model(&persistence.ContextWindow{}).Where("id = ?", window.ID).Update("summary", "unverified summary").Error
			case "tombstoned":
				err = db.Model(&persistence.AgentMessage{}).Where("id = ?", refs[0].ID).Update("tombstoned_at", time.Now()).Error
			default:
				err = db.Model(&persistence.AgentMessage{}).Where("id = ?", refs[0].ID).
					Updates(map[string]interface{}{"content": "unverified body", "updated_at": time.Now()}).Error
			}
			if err != nil {
				t.Fatal(err)
			}
			if _, err := s.loadTurnContextMessages(context.Background(), config); err == nil {
				t.Fatal("invalid source was consumed by an execution")
			}
		})
	}
}

func TestContextWindowOptInIsLimitedToDirectExecution(t *testing.T) {
	s, _, config := contextWindowFixture(t)
	s.contextWindowsEnabled = false
	if s.contextWindowsForTurn(config) {
		t.Fatal("unselected deployment enabled context windows")
	}
	s.SetContextWindowsEnabled(true)
	config.RuntimeKind = model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT
	if s.contextWindowsForTurn(config) {
		t.Fatal("Direct context window replaced external runtime authority")
	}
	config.RuntimeKind = model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL
	if !s.contextWindowsForTurn(config) || s.contextWindowsForTurn(nil) {
		t.Fatal("Direct opt-in predicate lost its selected scope")
	}
}

func TestContextWindowBranchSelectionKeepsOnlyOriginalPairs(t *testing.T) {
	pointer := func(value string) *string { return &value }
	rows := []contextMessageMetadata{
		{ID: "root", TurnID: pointer("root-turn"), Seq: 1, Role: "user"},
		{ID: "left-call", TurnID: pointer("left"), Seq: 2, Role: "assistant", BranchID: pointer("left"),
			ParentMessageID: pointer("root"), ToolCallsJSON: json.RawMessage(`[{"id":"left-tool"}]`)},
		{ID: "left-result", TurnID: pointer("left"), Seq: 3, Role: "tool", MetadataJSON: json.RawMessage(`{"tool_call_id":"left-tool"}`)},
		{ID: "left-end", TurnID: pointer("left"), Seq: 4, Role: "assistant", BranchID: pointer("left"), ParentMessageID: pointer("left-call")},
		{ID: "right-call", TurnID: pointer("right"), Seq: 5, Role: "assistant", BranchID: pointer("right"),
			ParentMessageID: pointer("root"), ToolCallsJSON: json.RawMessage(`[{"id":"right-tool"}]`)},
		{ID: "right-result", TurnID: pointer("right"), Seq: 6, Role: "tool", MetadataJSON: json.RawMessage(`{"tool_call_id":"right-tool"}`)},
		{ID: "next-user", TurnID: pointer("next"), Seq: 7, Role: "user", ParentMessageID: pointer("left-end")},
		{ID: "current-call", TurnID: pointer("next"), Seq: 8, Role: "assistant",
			ToolCallsJSON: json.RawMessage(`[{"id":"current-tool"}]`), ParentMessageID: pointer("next-user")},
		{ID: "current-result", TurnID: pointer("next"), Seq: 9, Role: "tool", MetadataJSON: json.RawMessage(`{"tool_call_id":"current-tool"}`)},
	}
	selected, branch, err := contextBranchSelection(rows, "next-user", "next")
	var ids []string
	for _, row := range selected {
		ids = append(ids, row.ID)
	}
	want := []string{"root", "left-call", "left-result", "left-end", "next-user", "current-call", "current-result"}
	if err != nil || branch != "left" || !reflect.DeepEqual(ids, want) {
		t.Fatalf("branch=%s rows=%v err=%v", branch, ids, err)
	}
	turn := persistence.AgentTurn{ID: "next", ContextInputAnchored: true, ContextInputHeadID: "next-user", ContextInputBranchID: "left"}
	if _, _, err := resolveContextAnchor(rows, turn, &TurnConfig{ContextBranchHeadID: "right-call"}); err == nil {
		t.Fatal("page-selected sibling replaced the admission anchor")
	}
	// Failed terminal settlement can parent the terminal row to a parentless
	// original receipt. Its call bridges the original admitted ancestor chain.
	rows[3].ParentMessageID = pointer("left-result")
	selected, branch, err = contextBranchSelection(rows, "next-user", "next")
	ids = nil
	for _, row := range selected {
		ids = append(ids, row.ID)
	}
	if err != nil || branch != "left" || !reflect.DeepEqual(ids, want) {
		t.Fatalf("terminal receipt bridge lost admitted lineage: %s %v %v", branch, ids, err)
	}
	rows[3].ParentMessageID = pointer("left-call")
	rows[0].ParentMessageID = pointer("next-user")
	if _, _, err := contextBranchSelection(rows, "next-user", "next"); err == nil {
		t.Fatal("cyclic lineage accepted")
	}
}

func TestContextWindowSplitProtectsCurrentTurnAndUnresolvedCalls(t *testing.T) {
	messages := []domain.Message{
		{MessageID: "old-user", Role: domain.MessageRoleUser, Content: strings.Repeat("history", 2000)},
		{MessageID: "unresolved", Role: domain.MessageRoleAssistant, ToolCallsJSON: json.RawMessage(`[{"id":"pending-a"},{"id":"pending-b"}]`)},
		{MessageID: "settled-a", Role: domain.MessageRoleTool, Content: "exact result", MetadataJSON: json.RawMessage(`{"tool_call_id":"pending-a"}`)},
		{MessageID: "current-user", TurnID: "current", Role: domain.MessageRoleUser, Content: strings.Repeat("current", 2000)},
		{MessageID: "current-call", TurnID: "current", Role: domain.MessageRoleAssistant, ToolCallsJSON: json.RawMessage(`[{"id":"c"}]`)},
		{MessageID: "current-result", TurnID: "current", Role: domain.MessageRoleTool, Content: "keep exact", MetadataJSON: json.RawMessage(`{"tool_call_id":"c"}`)},
	}
	head, tail, err := NewCompressionService().splitEffectiveWindow(messages, 4096, "current")
	if err != nil || len(head) != 1 || !reflect.DeepEqual(tail, messages[1:]) {
		t.Fatalf("split lost original unresolved pair/current Turn: head=%+v tail=%+v err=%v", head, tail, err)
	}
}

func TestContextWindowHashSurvivesJSONBKeyNormalization(t *testing.T) {
	original := persistence.ContextWindow{ID: "w", Epoch: 1,
		CoveredRefsJSON: json.RawMessage(`[{"id":"m","seq":1}]`), RetainedRefsJSON: json.RawMessage(`[]`)}
	normalized := original
	normalized.CoveredRefsJSON = json.RawMessage(`[{"seq": 1, "id": "m"}]`)
	a, err := contextWindowHash(original)
	if err != nil {
		t.Fatal(err)
	}
	b, err := contextWindowHash(normalized)
	if err != nil || a != b {
		t.Fatalf("jsonb formatting changed hash: %s %s %v", a, b, err)
	}
}

func TestContextWindowRetainedPendingAssistantCanComplete(t *testing.T) {
	s, db, config := contextWindowFixture(t)
	if err := db.Model(&persistence.AgentMessage{}).Where("id = ?", "m7").
		Update("status", "pending").Error; err != nil {
		t.Fatal(err)
	}
	_, window := publishTestContextWindow(t, s, config)
	if err := db.Model(&persistence.AgentMessage{}).Where("id = ?", "m7").
		Updates(map[string]interface{}{"status": "completed", "content": "original final answer"}).Error; err != nil {
		t.Fatal(err)
	}
	got, err := s.loadTurnContextMessages(context.Background(), config)
	if err != nil {
		t.Fatalf("retained pending assistant could not complete: %v", err)
	}
	found := false
	for _, message := range got {
		if message.MessageID == "m7" {
			found = message.Content == "original final answer" && message.Status == "completed"
		}
	}
	if !found || got[0].MessageID != contextWindowSummary(&window).MessageID {
		t.Fatalf("completion changed summary or original row identity: %+v", got)
	}
}

func TestContextWindowDescendantTurnReusesAndExtendsOriginalWindow(t *testing.T) {
	s, db, config := contextWindowFixture(t)
	_, first := publishTestContextWindow(t, s, config)
	nextTurn := persistence.AgentTurn{ID: "next", ConversationID: config.ConversationID,
		AgentID: config.AgentID, Status: "running"}
	if err := db.Create(&nextTurn).Error; err != nil {
		t.Fatal(err)
	}
	body := "next admitted input"
	row := persistence.AgentMessage{ID: "m9", ConversationID: config.ConversationID,
		TurnID: &nextTurn.ID, Role: "user", Status: "completed", Content: &body,
		Seq: 10, ParentMessageID: optionalString("m8")}
	if err := db.Create(&row).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&persistence.Conversation{}).Where("id = ?", config.ConversationID).
		Updates(map[string]interface{}{"active_branch_message_id": row.ID, "version": gorm.Expr("version + 1")}).Error; err != nil {
		t.Fatal(err)
	}
	nextConfig := &TurnConfig{TurnID: nextTurn.ID, AgentID: config.AgentID, ActorID: config.ActorID,
		ConversationID: config.ConversationID, RuntimeKind: model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL}
	input, err := s.loadTurnContextMessages(context.Background(), nextConfig)
	if err != nil || len(input) == 0 || input[0].MessageID != contextWindowSummary(&first).MessageID {
		t.Fatalf("descendant did not reuse original epoch: %+v %v", input, err)
	}
	if input[len(input)-1].MessageID != row.ID || input[len(input)-1].Content != body {
		t.Fatal("descendant lost its admitted input")
	}
	// Recompression consumes the previous summary and only the next uncovered
	// original row, not the covered historical bodies.
	extended, err := s.commitContextWindow(context.Background(), nextConfig,
		"merged original rule and new context", input[:2], input[2:])
	if err != nil {
		t.Fatal(err)
	}
	var second persistence.ContextWindow
	if err := db.First(&second).Error; err != nil {
		t.Fatal(err)
	}
	if second.ID != first.ID || second.Epoch != first.Epoch+1 ||
		extended[0].MessageID != contextWindowSummary(&second).MessageID {
		t.Fatalf("recompression replaced the window identity: %+v %+v", first, second)
	}
	var oldRefs, newRefs []contextMessageRef
	if err := json.Unmarshal(first.CoveredRefsJSON, &oldRefs); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(second.CoveredRefsJSON, &newRefs); err != nil {
		t.Fatal(err)
	}
	if len(newRefs) != len(oldRefs)+1 || !reflect.DeepEqual(oldRefs, newRefs[:len(oldRefs)]) {
		t.Fatalf("second epoch rewrote original covered refs: %+v %+v", oldRefs, newRefs)
	}
}
