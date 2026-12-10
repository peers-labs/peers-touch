package service

import (
	"context"
	"errors"
	"reflect"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

type turnDirectionFixture struct {
	db      *gorm.DB
	service *ToolDispatchService
	config  *TurnConfig
	request *model.SubmitTurnDirectionRequest
}

func newTurnDirectionFixture(t *testing.T) turnDirectionFixture {
	t.Helper()
	db := openConversationAuthorityDB(t, t.Name())
	if err := db.AutoMigrate(&persistence.AgentTurnDirection{}, &persistence.ToolCall{},
		&persistence.ToolBatch{}, &persistence.ToolContinuation{}, &persistence.BrowserSession{}); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	pinned, err := proto.Marshal(&model.RuntimeSnapshot{RuntimeKind: model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL})
	if err != nil {
		t.Fatal(err)
	}
	for _, row := range []interface{}{
		&persistence.Conversation{ID: "topic", AgentID: "agent", ActorPTID: "ptid:person:owner", Status: "active"},
		&persistence.AgentTurn{ID: "turn", ConversationID: "topic", AgentID: "agent", Status: "waiting_local_tool", StartedAt: now},
		&persistence.TurnAttempt{ID: "attempt", TurnID: "turn", AttemptIndex: 1, Status: "waiting_local_tool", RuntimeSnapshot: pinned, StartedAt: now},
		&persistence.ToolBatch{ID: "batch", ActorID: "ptid:person:owner", ConversationID: "topic", TurnID: "turn", AttemptID: "attempt",
			AgentID: "agent", Iteration: 1, Status: persistence.ToolBatchStatusOpen, CreatedAt: now, UpdatedAt: now},
	} {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	dispatch := NewToolDispatchService()
	dispatch.SetConversationService(NewConversationService())
	return turnDirectionFixture{db: db, service: dispatch,
		config: &TurnConfig{ActorID: "ptid:person:owner", ConversationID: "topic", TurnID: "turn", AttemptID: "attempt"},
		request: &model.SubmitTurnDirectionRequest{ConversationId: "topic", TurnId: "turn", AttemptId: "attempt",
			ToolBatchId: "batch", BoundaryIteration: 1, ClientIdempotencyKey: "direction-key", Text: "Use the new rule for B; leave A unchanged."}}
}

func (f turnDirectionFixture) settle(t *testing.T) *persistence.ToolContinuation {
	t.Helper()
	if err := f.db.Model(&persistence.ToolBatch{}).Where("id = ?", "batch").
		Update("status", persistence.ToolBatchStatusReadyForContinuation).Error; err != nil {
		t.Fatal(err)
	}
	expires := time.Now().UTC().Add(time.Minute)
	claim := &persistence.ToolContinuation{ID: "continuation", TurnID: "turn", AttemptID: "attempt", ToolBatchID: "batch",
		Status: persistence.ToolContinuationStatusClaimed, LeaseID: "lease", FencingToken: 1, LeaseExpiresAt: &expires,
		CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC()}
	if err := f.db.Create(claim).Error; err != nil {
		t.Fatal(err)
	}
	return claim
}

func TestTurnDirectionRunningAndSettledInputsReachOneOriginalDispatch(t *testing.T) {
	for _, submitAfterSettlement := range []bool{false, true} {
		t.Run(map[bool]string{false: "running", true: "settled"}[submitAfterSettlement], func(t *testing.T) {
			f := newTurnDirectionFixture(t)
			var claim *persistence.ToolContinuation
			if submitAfterSettlement {
				claim = f.settle(t)
			}
			first, err := f.service.SubmitTurnDirection(context.Background(), f.config.ActorID, f.request)
			if err != nil {
				t.Fatal(err)
			}
			replay, err := f.service.SubmitTurnDirection(context.Background(), f.config.ActorID, proto.Clone(f.request).(*model.SubmitTurnDirectionRequest))
			if err != nil || !proto.Equal(first, replay) {
				t.Fatalf("duplicate created another direction: %v, %v", replay, err)
			}
			if claim == nil {
				claim = f.settle(t)
			}
			original := []domain.Message{{MessageID: "original-receipt", Role: domain.MessageRoleTool, Content: "A applied original parameters"}}
			got, err := f.service.commitContinuationDirections(context.Background(), f.config, claim, original,
				func(_ *gorm.DB, input []domain.Message) error {
					if len(input) != 2 || !reflect.DeepEqual(input[0], original[0]) || input[1].Content != f.request.Text {
						t.Fatalf("real model input lost receipt or direction: %+v", input)
					}
					return nil
				})
			if err != nil || len(got) != 2 {
				t.Fatalf("commit dispatch: %+v, %v", got, err)
			}
			read, err := f.service.ListTurnDirections(context.Background(), f.config.ActorID,
				&model.ListTurnDirectionsRequest{ConversationId: "topic", TurnId: "turn"})
			if err != nil || read.BoundaryState != "unavailable" || len(read.Directions) != 1 ||
				read.Directions[0].Status != "applied" || read.Directions[0].ConsumedContinuationId != claim.ID {
				t.Fatalf("cold readback: %v, %v", read, err)
			}
			var messages []persistence.AgentMessage
			if err := f.db.Where("turn_id = ?", "turn").Find(&messages).Error; err != nil || len(messages) != 1 ||
				messages[0].Content == nil || *messages[0].Content != f.request.Text {
				t.Fatalf("next continuation cannot read exact input: %+v, %v", messages, err)
			}
			late := proto.Clone(f.request).(*model.SubmitTurnDirectionRequest)
			late.ClientIdempotencyKey = "late"
			if _, err := f.service.SubmitTurnDirection(context.Background(), f.config.ActorID, late); err == nil {
				t.Fatal("late direction crossed consumed boundary")
			}
			replayed, err := f.service.SubmitTurnDirection(context.Background(), f.config.ActorID, f.request)
			if err != nil || replayed.Direction.DirectionId != first.Direction.DirectionId || replayed.Direction.Status != "applied" {
				t.Fatalf("lost original acknowledgement after dispatch: %v, %v", replayed, err)
			}
		})
	}
}

func TestTurnDirectionSettledResultPrecedesContinuationCreation(t *testing.T) {
	f := newTurnDirectionFixture(t)
	if err := f.db.Model(&persistence.ToolBatch{}).Where("id = ?", "batch").
		Update("status", persistence.ToolBatchStatusReadyForContinuation).Error; err != nil {
		t.Fatal(err)
	}
	read, err := f.service.ListTurnDirections(context.Background(), f.config.ActorID,
		&model.ListTurnDirectionsRequest{ConversationId: "topic", TurnId: "turn"})
	if err != nil || read.BoundaryState != "settled" {
		t.Fatalf("settled original result became unavailable before claim: %v, %v", read, err)
	}
	submitted, err := f.service.SubmitTurnDirection(context.Background(), f.config.ActorID, f.request)
	if err != nil || submitted.Direction.Status != "pending" {
		t.Fatalf("settled boundary did not retain the new direction: %v, %v", submitted, err)
	}
	claim := f.settle(t)
	input, err := f.service.commitContinuationDirections(context.Background(), f.config, claim,
		[]domain.Message{{Role: domain.MessageRoleTool, Content: "original A result"}},
		func(_ *gorm.DB, _ []domain.Message) error { return nil })
	if err != nil || len(input) != 2 || input[1].Content != f.request.Text {
		t.Fatalf("later original claim did not consume the accepted direction: %v, %v", input, err)
	}
}

func TestTurnDirectionWithdrawalAndRejectedDispatchPreservePendingText(t *testing.T) {
	f := newTurnDirectionFixture(t)
	first, err := f.service.SubmitTurnDirection(context.Background(), f.config.ActorID, f.request)
	if err != nil {
		t.Fatal(err)
	}
	cancel := &model.CancelTurnDirectionRequest{ConversationId: "topic", TurnId: "turn", DirectionId: first.Direction.DirectionId}
	for i := 0; i < 2; i++ {
		response, err := f.service.CancelTurnDirection(context.Background(), f.config.ActorID, cancel)
		if err != nil || response.Direction.Status != "cancelled" || response.Direction.Text != f.request.Text {
			t.Fatalf("withdrawal lost text or identity: %v, %v", response, err)
		}
	}
	next := proto.Clone(f.request).(*model.SubmitTurnDirectionRequest)
	next.ClientIdempotencyKey, next.Text = "pending-2", "Second accepted direction"
	if _, err := f.service.SubmitTurnDirection(context.Background(), f.config.ActorID, next); err != nil {
		t.Fatal(err)
	}
	claim := f.settle(t)
	denied := errors.New("revoked execution authority")
	if _, err := f.service.commitContinuationDirections(context.Background(), f.config, claim, nil,
		func(_ *gorm.DB, input []domain.Message) error {
			if len(input) != 1 || input[0].Content != next.Text {
				t.Fatalf("withdrawn direction entered model input: %+v", input)
			}
			return denied
		}); !errors.Is(err, denied) {
		t.Fatalf("dispatch denial: %v", err)
	}
	var pending persistence.AgentTurnDirection
	if err := f.db.First(&pending, "client_idempotency_key = ?", next.ClientIdempotencyKey).Error; err != nil ||
		pending.Status != "pending" || pending.AppliedAt != nil || pending.ConsumedContinuationID != "" {
		t.Fatalf("failed admission consumed pending direction: %+v, %v", pending, err)
	}
	var emitted persistence.ToolContinuation
	if err := f.db.First(&emitted, "id = ?", claim.ID).Error; err != nil || emitted.ProviderRequestEmitted {
		t.Fatalf("failed admission fenced provider: %+v, %v", emitted, err)
	}
}

func TestTurnDirectionRejectsWrongOwnerAttemptAndUnknownEffects(t *testing.T) {
	for _, test := range []string{"owner", "attempt", "boundary", "duplicate", "unknown", "cancelled", "external"} {
		t.Run(test, func(t *testing.T) {
			f := newTurnDirectionFixture(t)
			actor := f.config.ActorID
			request := proto.Clone(f.request).(*model.SubmitTurnDirectionRequest)
			switch test {
			case "owner":
				actor = "ptid:person:other"
			case "attempt":
				request.AttemptId = "another-attempt"
			case "boundary":
				request.BoundaryIteration++
			case "duplicate":
				if _, err := f.service.SubmitTurnDirection(context.Background(), actor, f.request); err != nil {
					t.Fatal(err)
				}
				request.Text = "different bytes under old key"
			case "unknown":
				if err := f.db.Create(&persistence.ToolCall{ID: "call", ToolCallID: "call", ToolBatchID: "batch", TurnID: "turn",
					AttemptID: "attempt", BoundedArguments: []byte(`{}`), ResourceRefs: []byte(`[]`), Status: persistence.ToolCallStatusUnknownSideEffect}).Error; err != nil {
					t.Fatal(err)
				}
			case "cancelled":
				if err := f.db.Model(&persistence.AgentTurn{}).Where("id = ?", "turn").Update("status", "cancelled").Error; err != nil {
					t.Fatal(err)
				}
			case "external":
				payload, err := proto.Marshal(&model.RuntimeSnapshot{RuntimeKind: model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT})
				if err != nil {
					t.Fatal(err)
				}
				if err := f.db.Model(&persistence.TurnAttempt{}).Where("id = ?", "attempt").Update("runtime_snapshot", payload).Error; err != nil {
					t.Fatal(err)
				}
			}
			if _, err := f.service.SubmitTurnDirection(context.Background(), actor, request); err == nil {
				t.Fatal("accepted invalid original boundary or ownership")
			}
		})
	}
}
