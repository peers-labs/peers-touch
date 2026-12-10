package handler

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service"
	coreauth "github.com/peers-labs/peers-touch/station/frame/core/auth"
	"google.golang.org/protobuf/proto"
)

func TestRevisionConversationPreservesIndependentExecutionSelection(t *testing.T) {
	for _, selection := range []*model.ExecutionSelection{
		nil,
		{Kind: model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_MODEL, RecordId: "model-record", ModelId: "model"},
		{Kind: model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI, RecordId: "cli-record", TargetId: "native-target"},
	} {
		t.Run(selection.GetKind().String(), func(t *testing.T) {
			conversation := &domain.Conversation{
				ConversationID: "conversation-1", ExecutionSelection: selection,
			}
			response := revisionConversationToProto(conversation)
			if !proto.Equal(response.GetExecutionSelection(), selection) {
				t.Fatal("revision response lost the authoritative execution selection")
			}
			if selection != nil {
				response.ExecutionSelection.RecordId = "response-only"
				if selection.RecordId == "response-only" {
					t.Fatal("response mutation changed the domain execution selection")
				}
			}
		})
	}
}

func TestMessagesToJSONIncludesPersistedAttachments(t *testing.T) {
	attachments := json.RawMessage(`[{"attachment_id":"attachment-1","object_ref":"oss:cas/01/object","mime_type":"image/png","size_bytes":8,"checksum":"sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","filename":"image.png","authorization_scope":"conversation:conversation-1"}]`)
	items, err := messagesToJSON([]*domain.Message{{
		MessageID:       "message-1",
		ConversationID:  "conversation-1",
		Role:            domain.MessageRoleUser,
		AttachmentsJSON: attachments,
	}})
	if err != nil {
		t.Fatalf("messagesToJSON: %v", err)
	}
	encoded, err := json.Marshal(items)
	if err != nil {
		t.Fatalf("marshal message response: %v", err)
	}
	if string(encoded) == "" || !json.Valid(encoded) {
		t.Fatalf("invalid message response: %s", encoded)
	}
	var response []struct {
		Attachments []struct {
			AttachmentID string `json:"attachment_id"`
			ObjectRef    string `json:"object_ref"`
		} `json:"attachments"`
	}
	if err := json.Unmarshal(encoded, &response); err != nil {
		t.Fatalf("decode message response: %v", err)
	}
	if len(response) != 1 || len(response[0].Attachments) != 1 ||
		response[0].Attachments[0].AttachmentID != "attachment-1" ||
		response[0].Attachments[0].ObjectRef != "oss:cas/01/object" {
		t.Fatalf("attachments missing from message response: %s", encoded)
	}
}

func TestMessagesToJSONPreservesCapturedAttachmentSource(t *testing.T) {
	for _, side := range []model.AgentAttachmentSourceSide{
		model.AgentAttachmentSourceSide_AGENT_ATTACHMENT_SOURCE_SIDE_WORKTREE,
		model.AgentAttachmentSourceSide_AGENT_ATTACHMENT_SOURCE_SIDE_BASE,
		model.AgentAttachmentSourceSide_AGENT_ATTACHMENT_SOURCE_SIDE_BEFORE,
		model.AgentAttachmentSourceSide_AGENT_ATTACHMENT_SOURCE_SIDE_AFTER,
	} {
		t.Run(side.String(), func(t *testing.T) {
			source := &model.AgentAttachmentSource{
				WorkspaceRelativePath: "src/name with spaces.md",
				SourceSha256:          strings.Repeat("b", 64),
				Side:                  side,
			}
			switch side {
			case model.AgentAttachmentSourceSide_AGENT_ATTACHMENT_SOURCE_SIDE_BASE:
				source.SourceRevision = strings.Repeat("c", 40)
				source.StartLine, source.EndLine = 3, 4
			case model.AgentAttachmentSourceSide_AGENT_ATTACHMENT_SOURCE_SIDE_BEFORE,
				model.AgentAttachmentSourceSide_AGENT_ATTACHMENT_SOURCE_SIDE_AFTER:
				source.SourceArtifactId = "immutable-snapshot"
				source.StartLine, source.EndLine = 3, 3
			}
			attachments, err := json.Marshal([]*model.AgentAttachmentRef{{
				AttachmentId: "selected-input",
				ObjectRef:    "oss:cas/01/selection",
				Checksum:     "sha256:" + strings.Repeat("a", 64),
				Source:       source,
			}, {
				AttachmentId: "ordinary-input",
			}})
			if err != nil {
				t.Fatal(err)
			}
			items, err := messagesToJSON([]*domain.Message{{
				MessageID: "message-1", AttachmentsJSON: attachments,
			}})
			if err != nil {
				t.Fatal(err)
			}
			encoded, err := json.Marshal(items)
			if err != nil {
				t.Fatal(err)
			}
			var response []struct {
				Attachments []struct {
					Checksum string `json:"checksum"`
					Source   *struct {
						WorkspaceRelativePath string `json:"workspace_relative_path"`
						SourceSha256          string `json:"source_sha256"`
						Side                  string `json:"side"`
						SourceRevision        string `json:"source_revision"`
						SourceArtifactID      string `json:"source_artifact_id"`
						StartLine             uint32 `json:"start_line"`
						EndLine               uint32 `json:"end_line"`
					} `json:"source"`
				} `json:"attachments"`
			}
			if err := json.Unmarshal(encoded, &response); err != nil {
				t.Fatal(err)
			}
			if len(response) != 1 || len(response[0].Attachments) != 2 {
				t.Fatalf("attachment collection changed: %s", encoded)
			}
			selected := response[0].Attachments[0]
			got := selected.Source
			if got == nil || got.WorkspaceRelativePath != source.WorkspaceRelativePath ||
				got.SourceSha256 != source.SourceSha256 || got.Side != side.String() ||
				got.SourceRevision != source.SourceRevision || got.SourceArtifactID != source.SourceArtifactId ||
				got.StartLine != source.StartLine || got.EndLine != source.EndLine ||
				selected.Checksum != "sha256:"+strings.Repeat("a", 64) {
				t.Fatalf("captured source or admitted checksum changed: %s", encoded)
			}
			if response[0].Attachments[1].Source != nil {
				t.Fatalf("ordinary input acquired a fabricated source: %s", encoded)
			}
		})
	}
}

func TestConversationToJSONIncludesPersistedMeta(t *testing.T) {
	projected := conversationToJSON(&domain.Conversation{
		ConversationID: "conversation-1",
		Meta: map[string]string{
			"favorite": "false",
			"pinned":   "true",
		},
	})

	meta, ok := projected["meta"].(map[string]string)
	if !ok || meta["pinned"] != "true" || meta["favorite"] != "false" {
		t.Fatalf("conversation metadata missing from response: %+v", projected)
	}
}

func TestMessagesToJSONIncludesPersistedLineage(t *testing.T) {
	items, err := messagesToJSON([]*domain.Message{{
		MessageID:         "message-1",
		ConversationID:    "conversation-1",
		Role:              domain.MessageRoleAssistant,
		BranchID:          "branch-1",
		ParentMessageID:   "message-parent",
		ReplacesMessageID: "message-replaced",
	}})
	if err != nil {
		t.Fatalf("messagesToJSON: %v", err)
	}
	if len(items) != 1 ||
		items[0]["branch_id"] != "branch-1" ||
		items[0]["parent_message_id"] != "message-parent" ||
		items[0]["replaces_message_id"] != "message-replaced" {
		t.Fatalf("message lineage missing from response: %+v", items)
	}
}

func TestMessagesToJSONIncludesPersistedStatusAndTypedError(t *testing.T) {
	errorJSON := json.RawMessage(`{"error":"agent.errors.lifecycleCancelled","error_type":"LIFECYCLE_CANCELLED","locale_key":"agent.errors.lifecycleCancelled","retryable":false,"terminal":true,"details":{"resource_kind":"turn","resource_id":"turn-1"}}`)
	items, err := messagesToJSON([]*domain.Message{{
		MessageID:      "message-1",
		ConversationID: "conversation-1",
		TurnID:         "turn-1",
		Role:           domain.MessageRoleAssistant,
		Status:         "cancelled",
		ErrorJSON:      errorJSON,
	}})
	if err != nil {
		t.Fatalf("messagesToJSON: %v", err)
	}
	if len(items) != 1 ||
		items[0]["status"] != "cancelled" ||
		items[0]["error_json"] != string(errorJSON) {
		t.Fatalf("message terminal outcome missing from response: %+v", items)
	}
}

func TestMessagesToJSONRejectsCorruptAttachmentMetadata(t *testing.T) {
	_, err := messagesToJSON([]*domain.Message{{
		MessageID:       "message-1",
		ConversationID:  "conversation-1",
		Role:            domain.MessageRoleUser,
		AttachmentsJSON: json.RawMessage(`{`),
	}})
	if err == nil {
		t.Fatal("expected corrupt attachment metadata to fail closed")
	}
}

func TestDecodeStreamTurnEventsRequestAcceptsProtoAndJSONFieldNames(t *testing.T) {
	for name, body := range map[string]string{
		"proto field name": `{
			"conversation_id":"conversation-1",
			"turn_id":"turn-1",
			"after_sequence":"17",
			"attempt_id":"attempt-1",
			"replay_only":true
		}`,
		"JSON field name": `{
			"conversationId":"conversation-1",
			"turnId":"turn-1",
			"afterSequence":"17",
			"attemptId":"attempt-1",
			"replayOnly":true
		}`,
	} {
		t.Run(name, func(t *testing.T) {
			var request model.StreamTurnEventsRequest
			if err := decodeStreamTurnEventsRequest([]byte(body), &request); err != nil {
				t.Fatalf("decode stream request: %v", err)
			}
			if request.GetConversationId() != "conversation-1" ||
				request.GetTurnId() != "turn-1" ||
				request.GetAfterSequence() != 17 ||
				request.GetAttemptId() != "attempt-1" || !request.GetReplayOnly() {
				t.Fatalf("unexpected stream request: %+v", &request)
			}
		})
	}
}

func TestDecodeStreamTurnEventsRequestRejectsUnknownField(t *testing.T) {
	var request model.StreamTurnEventsRequest
	if err := decodeStreamTurnEventsRequest([]byte(`{"after_seq":"17"}`), &request); err == nil {
		t.Fatal("after_seq must be rejected instead of silently discarded")
	}
}

func TestInitialReplayUsesCurrentSnapshotToFenceHistoricalTerminalEvents(t *testing.T) {
	if shouldCloseInitialTurnReplay(false, string(domain.TurnStatusRunning)) {
		t.Fatal("running current attempt closed without a current terminal event")
	}
	if !shouldCloseInitialTurnReplay(true, string(domain.TurnStatusRunning)) {
		t.Fatal("current-attempt terminal event did not close replay")
	}
	if !shouldCloseInitialTurnReplay(false, string(domain.TurnStatusCompleted)) {
		t.Fatal("current terminal snapshot did not close initial replay")
	}
}

func TestTurnReplayFailureUsesRecoveryEventInsteadOfTurnError(t *testing.T) {
	resp := &fakeStreamResponse{}
	writeTurnReplayFailure(resp, "replay_failed", errors.New("database unavailable"))
	body := resp.body.String()
	if !strings.Contains(body, "event: recovery_failed\n") {
		t.Fatalf("missing recovery failure frame: %q", body)
	}
	if strings.Contains(body, "event: error\n") {
		t.Fatalf("replay infrastructure failure became authoritative Turn error: %q", body)
	}
}

func TestTerminalTurnEventClassification(t *testing.T) {
	if !isTerminalTurnEvent("done") ||
		!isTerminalTurnEvent("error") ||
		!isTerminalTurnEvent("cancelled") ||
		isTerminalTurnEvent("text") {
		t.Fatal("terminal event classification is incorrect")
	}
}

type queueCancellationStreamResponse struct {
	fakeStreamResponse
	afterCatchup func()
}

func (r *queueCancellationStreamResponse) Flush() error {
	err := r.fakeStreamResponse.Flush()
	if err == nil && r.afterCatchup != nil && strings.Contains(r.body.String(), "event: catchup_done\n") {
		callback := r.afterCatchup
		r.afterCatchup = nil
		callback()
	}
	return err
}

func TestTurnReplayTailsEventlessQueuedCancellation(t *testing.T) {
	db := openTurnHandlerTestDB(t, t.Name())
	if err := db.AutoMigrate(&persistence.TurnAttempt{}, &persistence.TurnEvent{}, &persistence.ToolCall{}, &persistence.RevisionCommand{}); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	conversation := persistence.Conversation{
		ID: "conversation-queue", AgentID: "agent-1", ActorPTID: "ptid:person:owner",
		Status: "active", Version: 1, QueuedTurnCount: 1,
		CreatedAt: now, UpdatedAt: now,
	}
	turn := persistence.AgentTurn{
		ID: "turn-queue", ConversationID: conversation.ID, AgentID: conversation.AgentID,
		Status: "queued", StartedAt: now,
	}
	entry := persistence.TurnQueueEntry{
		ID: "queue-1", ConversationID: conversation.ID, AgentID: conversation.AgentID,
		Ptid: conversation.ActorPTID, AdmittedTurnID: turn.ID, Status: "pending",
		ClientIdempotencyKey: "queue-input", RequestPayload: []byte(`{}`),
		CreatedAt: now, UpdatedAt: now,
	}
	for _, row := range []any{&conversation, &turn, &entry} {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	ctx, cancel := context.WithTimeout(coreauth.WithSubject(context.Background(),
		&coreauth.Subject{ID: conversation.ActorPTID}), 2500*time.Millisecond)
	defer cancel()
	var cancellationErr error
	response := &queueCancellationStreamResponse{afterCatchup: func() {
		_, cancellationErr = service.NewTurnAdmissionService().Cancel(ctx, conversation.ActorPTID,
			&model.CancelQueuedTurnRequest{
				ConversationId: conversation.ID, QueueEntryId: entry.ID,
				IdempotencyKey: "cancel-queue", ExpectedConversationVersion: 1,
			})
	}}
	if err := NewConversationHandlers(service.NewConversationService(), nil, nil).
		HandleStreamConversationEvents(ctx, &fakeTurnRequest{
			body: []byte(`{"conversation_id":"conversation-queue","turn_id":"turn-queue"}`),
		}, response); err != nil {
		t.Fatal(err)
	}
	if cancellationErr != nil {
		t.Fatal(cancellationErr)
	}
	body := response.body.String()
	catchup := strings.Index(body, "event: catchup_done\n")
	terminal := strings.LastIndex(body, `"status":"cancelled"`)
	if catchup < 0 || terminal < catchup || !strings.Contains(body, `"terminal_reason":"queued turn cancelled by actor"`) {
		t.Fatalf("live queued replay did not settle after cancellation: %s", body)
	}
	if strings.Contains(body, "event: cancelled\n") || strings.Contains(body, "event: error\n") ||
		strings.Contains(body, "event: recovery_failed\n") {
		t.Fatalf("snapshot cancellation fabricated an execution event: %s", body)
	}
	if ctx.Err() != nil {
		t.Fatal("terminal replay stayed open until timeout")
	}
}

func TestBoundedTurnReplayReleasesSubscriptionWithoutTerminatingTurn(t *testing.T) {
	db := openTurnHandlerTestDB(t, t.Name())
	if err := db.AutoMigrate(&persistence.TurnAttempt{}, &persistence.TurnEvent{}, &persistence.ToolCall{}); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	conversation := persistence.Conversation{
		ID: "conversation-bounded", AgentID: "agent-1", ActorPTID: "ptid:person:owner",
		Status: "active", Version: 1, CreatedAt: now, UpdatedAt: now,
	}
	turn := persistence.AgentTurn{
		ID: "turn-bounded", ConversationID: conversation.ID, AgentID: conversation.AgentID,
		Status: "waiting_local_tool", StartedAt: now,
	}
	attempt := persistence.TurnAttempt{
		ID: "attempt-bounded", TurnID: turn.ID, AttemptIndex: 1,
		Status: turn.Status, StartedAt: now,
	}
	event := persistence.TurnEvent{
		ID: "event-bounded", ConversationID: conversation.ID, TurnID: turn.ID, AttemptID: attempt.ID,
		EventSeq: 5, EventType: "text", Payload: `{"text":"original bytes","seq":5}`, CreatedAt: now,
	}
	for _, row := range []any{&conversation, &turn, &attempt, &event} {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	ownerCtx := coreauth.WithSubject(context.Background(), &coreauth.Subject{ID: conversation.ActorPTID})
	conversations := service.NewConversationService()
	// Keep a real live subscriber while repeated history reads use the same owner.
	_, _, _, unsubscribe, err := conversations.SubscribeTurnEvents(ownerCtx, conversation.ActorPTID, conversation.ID, turn.ID)
	if err != nil {
		t.Fatal(err)
	}
	defer unsubscribe()
	handler := NewConversationHandlers(conversations, nil, nil)
	for i := 0; i < 24; i++ {
		ctx, cancel := context.WithTimeout(ownerCtx, 100*time.Millisecond)
		response := &fakeStreamResponse{}
		err := handler.HandleStreamConversationEvents(ctx, &fakeTurnRequest{
			body: []byte(`{"conversation_id":"conversation-bounded","turn_id":"turn-bounded","replay_only":true}`),
		}, response)
		deadlineErr := ctx.Err()
		cancel()
		body := response.body.String()
		if err != nil || deadlineErr != nil || !strings.Contains(body, "event: snapshot\n") ||
			!strings.Contains(body, `"status":"waiting_local_tool"`) || !strings.Contains(body, "event: catchup_done\n") ||
			!strings.Contains(body, `"text":"original bytes"`) || !strings.Contains(body, `"attemptId":"attempt-bounded"`) ||
			!strings.Contains(body, `"firstSequence":5`) || !strings.Contains(body, `"eventCount":1`) {
			t.Fatalf("bounded read %d did not finish at its running snapshot: err=%v deadline=%v body=%s", i, err, deadlineErr, body)
		}
		if strings.Contains(body, "event: done\n") || strings.Contains(body, "event: error\n") ||
			strings.Contains(body, "event: recovery_failed\n") {
			t.Fatalf("bounded read %d fabricated a terminal or failed result: %s", i, body)
		}
	}
	// All seven remaining per-Turn slots must still be usable.
	for i := 0; i < 7; i++ {
		_, _, _, release, err := conversations.SubscribeTurnEvents(ownerCtx, conversation.ActorPTID, conversation.ID, turn.ID)
		if err != nil {
			t.Fatalf("history reads retained subscriber quota: %v", err)
		}
		defer release()
	}
	var retained persistence.AgentTurn
	if err := db.First(&retained, "id = ?", turn.ID).Error; err != nil || retained.Status != turn.Status {
		t.Fatalf("bounded reads changed execution: turn=%+v err=%v", retained, err)
	}
}
