package service

import (
	"context"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/event"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
)

func TestEventStreamIsolatesSharedAgentWorkByActorAndTask(t *testing.T) {
	db := openAgentServiceTestDB(t, t.Name())
	if err := db.AutoMigrate(&persistence.TaskRun{}, &persistence.CollaborationTask{}, &persistence.CollaborationTaskNode{}); err != nil {
		t.Fatal(err)
	}
	agent := seedAgentServiceTestAgent(t, db)
	if err := db.Model(&agent).Update("visibility", "workspace").Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.Conversation{
		ID: "conversation-1", AgentID: agent.ID, ActorPTID: agent.OwnerActorPTID, Title: "Task",
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.TaskRun{
		TaskID: "task-1", ConversationID: "conversation-1", OwnerActorPTID: agent.OwnerActorPTID,
	}).Error; err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	svc := NewEventStreamService(event.NewMemoryEventBus())
	owner, err := svc.Subscribe(ctx, agent.OwnerActorPTID, agent.ID, "task-1")
	if err != nil {
		t.Fatal(err)
	}
	defer owner.Close()
	other, err := svc.Subscribe(ctx, "ptid:person:other", agent.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	defer other.Close()
	if _, err := svc.Subscribe(ctx, "", agent.ID, ""); err == nil {
		t.Fatal("anonymous subscription admitted")
	}
	if _, err := svc.Subscribe(ctx, other.ActorPTID, agent.ID, "task-1"); err == nil {
		t.Fatal("foreign task admitted")
	}
	svc.dispatch(domain.DomainEvent{
		EventID: "original-event", AgentID: agent.ID,
		Metadata: map[string]string{"task_id": "task-1"},
	})
	select {
	case received := <-owner.Events():
		if received.EventID != "original-event" || received.ActorPTID != agent.OwnerActorPTID {
			t.Fatalf("identity changed: %+v", received)
		}
	default:
		t.Fatal("owned original task event was not delivered")
	}
	select {
	case received := <-other.Events():
		t.Fatalf("foreign event leaked: %+v", received)
	default:
	}
	svc.dispatch(domain.DomainEvent{
		EventID: "other-task", ActorPTID: agent.OwnerActorPTID, AgentID: agent.ID,
		Metadata: map[string]string{"task_id": "task-2"},
	})
	select {
	case received := <-owner.Events():
		t.Fatalf("task filter ignored: %+v", received)
	default:
	}
	// Merely supplying a visible Agent and an owned task is insufficient if
	// the task's canonical Conversation belongs to a different Agent.
	if err := db.Model(&persistence.Conversation{}).Where("id = ?", "conversation-1").Update("agent_id", "agent-2").Error; err != nil {
		t.Fatal(err)
	}
	if err := authorizeEventTask(ctx, db, agent.OwnerActorPTID, agent.ID, "task-1"); err == nil {
		t.Fatal("unrelated Agent admitted for task replay")
	}
}

func TestDirectoryStreamCoversOriginalAgentsWithoutForeignEvents(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	service := NewEventStreamService(event.NewMemoryEventBus())
	owner, err := service.SubscribeDirectory(ctx, "actor")
	if err != nil {
		t.Fatal(err)
	}
	defer owner.Close()
	foreign, err := service.SubscribeDirectory(ctx, "other")
	if err != nil {
		t.Fatal(err)
	}
	defer foreign.Close()
	for _, agent := range []string{"first", "seventh"} {
		service.dispatch(domain.DomainEvent{
			EventID: "original-" + agent, ActorPTID: "actor", AgentID: agent,
			EventType: string(domain.EventTypeConversationInvalidated),
			Metadata:  map[string]string{"conversation_id": "conversation-" + agent},
		})
		select {
		case received := <-owner.Events():
			if received.EventID != "original-"+agent || received.AgentID != agent || received.ActorPTID != "actor" {
				t.Fatalf("original identity changed: %+v", received)
			}
		default:
			t.Fatal("cross-Agent notification missing")
		}
		select {
		case received := <-foreign.Events():
			t.Fatalf("foreign actor event disclosed: %+v", received)
		default:
		}
	}
	if _, err := service.SubscribeDirectory(ctx, " "); err == nil {
		t.Fatal("anonymous directory subscription admitted")
	}
	for count := 1; count < 4; count++ {
		stream, err := service.SubscribeDirectory(ctx, "actor")
		if err != nil {
			t.Fatal(err)
		}
		defer stream.Close()
	}
	if _, err := service.SubscribeDirectory(ctx, "actor"); err == nil {
		t.Fatal("directory capacity exceeded")
	}
}
