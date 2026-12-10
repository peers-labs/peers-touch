package handler

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service"
	coreauth "github.com/peers-labs/peers-touch/station/frame/core/auth"
	"github.com/peers-labs/peers-touch/station/frame/core/server"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

type typedCancellationRequest struct {
	fakeTurnRequest
	headers map[string]string
}

func (r *typedCancellationRequest) Header() map[string]string { return r.headers }
func (r *typedCancellationRequest) Path() string              { return "/agent/turn/cancel" }

func TestOriginalCancelEndpointBindsJSONAndProtobufExpectation(t *testing.T) {
	for _, encoding := range []string{"application/json", "application/protobuf"} {
		t.Run(encoding, func(t *testing.T) {
			db := openTurnHandlerTestDB(t, t.Name())
			if err := db.AutoMigrate(&persistence.TurnAttempt{}, &persistence.TurnEvent{},
				&persistence.ExecutionStep{}, &persistence.ToolBatch{}, &persistence.ToolCall{},
				&persistence.ToolDispatchOutbox{}, &persistence.ReceiptRecoveryCredential{},
				&persistence.ToolContinuation{}); err != nil {
				t.Fatal(err)
			}
			now := time.Now()
			for _, record := range []interface{}{
				&persistence.Conversation{ID: "conversation", AgentID: "agent-1",
					ActorPTID: "ptid:person:owner", Status: "active", CreatedAt: now, UpdatedAt: now},
				&persistence.AgentTurn{ID: "turn", ConversationID: "conversation", AgentID: "agent-1",
					Status: "running", StartedAt: now},
				&persistence.TurnAttempt{ID: "attempt", TurnID: "turn", AttemptIndex: 1,
					Status: "running", StartedAt: now},
			} {
				if err := db.Create(record).Error; err != nil {
					t.Fatal(err)
				}
			}
			ctx := coreauth.WithSubject(context.Background(), &coreauth.Subject{ID: "ptid:person:owner"})
			handlers := NewTurnHandlers(&service.TurnService{}, nil, nil, nil)
			route := server.NewTypedHandler("agent-turn-cancel", "/agent/turn/cancel",
				server.POST, handlers.HandleCancelTurn)
			send := func(request *model.CancelTurnRequest) (*model.CancelTurnResponse, int) {
				t.Helper()
				var body []byte
				var err error
				if encoding == "application/protobuf" {
					body, err = proto.Marshal(request)
				} else {
					body, err = protojson.Marshal(request)
				}
				if err != nil {
					t.Fatal(err)
				}
				response := &fakeStreamResponse{}
				if err := route.Handler()(ctx, &typedCancellationRequest{
					fakeTurnRequest: fakeTurnRequest{body: body},
					headers:         map[string]string{"Content-Type": encoding, "Accept": encoding},
				}, response); err != nil {
					t.Fatalf("typed route escaped error mapping: %v", err)
				}
				if response.status != http.StatusOK {
					return nil, response.status
				}
				ack := &model.CancelTurnResponse{}
				if encoding == "application/protobuf" {
					err = proto.Unmarshal(response.body.Bytes(), ack)
				} else {
					err = protojson.Unmarshal(response.body.Bytes(), ack)
				}
				if err != nil {
					t.Fatalf("actual endpoint response: %v", err)
				}
				return ack, response.status
			}
			request := &model.CancelTurnRequest{TurnId: "turn", ExpectedAttempt: &model.CancelTurnExpectedAttempt{
				ConversationId: "conversation", AttemptId: "foreign",
			}}
			if _, status := send(request); status != http.StatusConflict {
				t.Fatalf("foreign expected attempt was ignored: %d", status)
			}
			request.ExpectedAttempt.AttemptId = ""
			if _, status := send(request); status != http.StatusBadRequest {
				t.Fatalf("incomplete expected attempt fell back to current-Turn intent: %d", status)
			}
			request.ExpectedAttempt.AttemptId = "attempt"
			first, status := send(request)
			if status != http.StatusOK || first.GetTurn().GetTurnId() != "turn" ||
				first.GetTurn().GetConversationId() != "conversation" || first.GetAttemptId() != "attempt" ||
				first.GetDisposition() != model.TurnCancellationDisposition_TURN_CANCELLATION_DISPOSITION_CANCELLED ||
				first.GetCancellationEventSeq() <= 0 {
				t.Fatalf("first exact endpoint acknowledgement: %v %d", first, status)
			}
			replay, status := send(request)
			if status != http.StatusOK || !proto.Equal(first, replay) {
				t.Fatalf("endpoint replay: %v %d", replay, status)
			}
			var count int64
			if err := db.Model(&persistence.TurnEvent{}).Where("turn_id = ?", "turn").Count(&count).Error; err != nil || count != 1 {
				t.Fatalf("original event count: %d %v", count, err)
			}
		})
	}
}
