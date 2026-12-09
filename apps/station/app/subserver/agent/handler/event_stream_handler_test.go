package handler

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/event"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service"
	coreauth "github.com/peers-labs/peers-touch/station/frame/core/auth"
)

func TestAgentSubscribeFlushesConnectionAndOriginalTurnEvents(t *testing.T) {
	openTurnHandlerTestDB(t, t.Name())
	ctx, cancel := context.WithCancel(coreauth.WithSubject(context.Background(), &coreauth.Subject{ID: "ptid:person:owner"}))
	bus := event.NewMemoryEventBus()
	handler := NewEventStreamHandlers(service.NewEventStreamService(bus))
	response := &fakeStreamResponse{flushSignal: make(chan struct{}, 4)}
	done := make(chan error, 1)
	stopped := false
	go func() {
		done <- handler.HandleSubscribe(ctx, &fakeTurnRequest{
			body: []byte(`{"agent_id":"agent-1"}`),
		}, response)
	}()
	t.Cleanup(func() {
		cancel()
		if stopped {
			return
		}
		select {
		case err := <-done:
			if err != nil {
				t.Errorf("subscribe returned error: %v", err)
			}
		case <-time.After(2 * time.Second):
			t.Error("subscribe did not release on cancellation")
		}
	})
	awaitFlush := func(description string) {
		t.Helper()
		select {
		case <-response.flushSignal:
		case <-time.After(2 * time.Second):
			t.Fatalf("%s remained buffered while the subscription was open", description)
		}
	}
	awaitFlush("connected")

	for _, eventType := range []domain.EventType{
		domain.EventTypeAgentTurnStarted,
		domain.EventTypeAgentTurnCompleted,
	} {
		if err := bus.Publish(ctx, domain.DomainEvent{
			EventID:   "event-" + string(eventType),
			EventType: string(eventType),
			ActorPTID: "ptid:person:owner",
			AgentID:   "agent-1",
			Payload: map[string]any{
				"turn_id":         "original-turn-1",
				"conversation_id": "original-conversation-1",
			},
			Metadata: map[string]string{"agent_id": "agent-1"},
		}); err != nil {
			t.Fatal(err)
		}
		awaitFlush(string(eventType))
	}
	cancel()
	select {
	case err := <-done:
		stopped = true
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("subscribe did not release on cancellation")
	}
	body := response.body.String()
	if !strings.HasPrefix(body, "event: connected\n") {
		t.Errorf("missing connected frame: %q", body)
	}
	for _, eventType := range []string{
		string(domain.EventTypeAgentTurnStarted),
		string(domain.EventTypeAgentTurnCompleted),
	} {
		frame := "event: " + eventType + "\n"
		if strings.Count(body, frame) != 1 {
			t.Errorf("expected one original %s frame: %q", eventType, body)
		}
	}
	for _, line := range strings.Split(body, "\n") {
		if !strings.HasPrefix(line, "data: ") || !strings.Contains(line, `"event_id"`) {
			continue
		}
		var envelope struct {
			ActorPTID string            `json:"actor_ptid"`
			AgentID   string            `json:"agent_id"`
			Payload   map[string]string `json:"payload"`
		}
		if err := json.Unmarshal([]byte(strings.TrimPrefix(line, "data: ")), &envelope); err != nil {
			t.Errorf("decode original event: %v", err)
			continue
		}
		if envelope.ActorPTID != "ptid:person:owner" || envelope.AgentID != "agent-1" ||
			envelope.Payload["turn_id"] != "original-turn-1" ||
			envelope.Payload["conversation_id"] != "original-conversation-1" {
			t.Errorf("original event identity changed: %+v", envelope)
		}
	}
}

func TestAgentSubscribeFlushesInvalidRequestErrors(t *testing.T) {
	for _, body := range []string{`{`, `{}`} {
		t.Run(body, func(t *testing.T) {
			handler := NewEventStreamHandlers(service.NewEventStreamService(event.NewMemoryEventBus()))
			response := &fakeStreamResponse{}
			if err := handler.HandleSubscribe(context.Background(), &fakeTurnRequest{
				body: []byte(body),
			}, response); err != nil {
				t.Fatal(err)
			}
			if !response.flushed || !strings.HasPrefix(response.body.String(), "event: error\n") {
				t.Fatalf("invalid request error remained buffered: %q", response.body.String())
			}
		})
	}
}

func TestAgentSubscribeReturnsDisconnectedTransportError(t *testing.T) {
	openTurnHandlerTestDB(t, t.Name())
	disconnected := errors.New("client disconnected")
	for _, response := range []*fakeStreamResponse{
		{writeErr: disconnected},
		{flushErr: disconnected},
	} {
		ctx, cancel := context.WithTimeout(coreauth.WithSubject(context.Background(), &coreauth.Subject{ID: "ptid:person:owner"}), 150*time.Millisecond)
		handler := NewEventStreamHandlers(service.NewEventStreamService(event.NewMemoryEventBus()))
		err := handler.HandleSubscribe(ctx, &fakeTurnRequest{
			body: []byte(`{"agent_id":"agent-1"}`),
		}, response)
		cancel()
		if !errors.Is(err, disconnected) {
			t.Fatalf("disconnected transport error = %v, want %v", err, disconnected)
		}
	}
}
