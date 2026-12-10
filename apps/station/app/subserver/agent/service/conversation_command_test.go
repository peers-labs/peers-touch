package service

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

func conversationCommandFixture(t *testing.T) (*gorm.DB, *ConversationService, string) {
	t.Helper()
	db := openConversationAuthorityDB(t, t.Name())
	if err := db.AutoMigrate(&persistence.RevisionCommand{}, &persistence.TaskRun{}); err != nil {
		t.Fatal(err)
	}
	actor := "ptid:alice"
	if err := db.Create(&persistence.Agent{ID: "original-agent", Name: "Original",
		OwnerActorPTID: actor, Visibility: "private", Version: 1}).Error; err != nil {
		t.Fatal(err)
	}
	return db, NewConversationService(), actor
}

func creationConversationCommand() *model.ConversationCommand {
	return &model.ConversationCommand{IdempotencyKey: "create-topic",
		Request: &model.ConversationCommand_Create{Create: &model.CreateConversationRequest{
			AgentId: "original-agent", Title: "Original topic",
		}}}
}

func TestConversationCommandImmutableReceiptAndActorIsolation(t *testing.T) {
	db, service, actor := conversationCommandFixture(t)
	ctx := context.Background()
	command := creationConversationCommand()
	created, err := service.ExecuteConversationCommand(ctx, actor, command, nil)
	if err != nil || len(created.GetConversations()) != 1 {
		t.Fatalf("create: %v %v", created, err)
	}
	conversation := created.Conversations[0]
	update := &model.ConversationCommand{IdempotencyKey: "rename",
		Request: &model.ConversationCommand_Update{Update: &model.UpdateConversationRequest{
			ConversationId: conversation.ConversationId, ExpectedVersion: 1, Title: proto.String("Renamed"),
			ModelName: proto.String("model"), ProviderId: proto.String("provider"),
		}}}
	if err := db.Create(&persistence.TaskRun{TaskID: "original-task", ConversationID: conversation.ConversationId,
		OwnerActorPTID: actor, Surface: int32(model.TaskSurface_TASK_SURFACE_CHAT)}).Error; err != nil {
		t.Fatal(err)
	}
	updated, err := service.ExecuteConversationCommand(ctx, actor, update, nil)
	if err != nil || updated.Conversations[0].TaskId != "original-task" ||
		updated.Conversations[0].Version != 2 || updated.Conversations[0].ProviderId != "provider" {
		t.Fatalf("update: %v %v", updated, err)
	}
	db.Model(&persistence.Conversation{}).Where("id = ?", conversation.ConversationId).
		Updates(map[string]any{"title": "Later", "version": 3})
	replayed, err := service.ExecuteConversationCommand(ctx, actor, command, nil)
	if err != nil || !proto.Equal(created, replayed) {
		t.Fatalf("creation receipt replaced: %v %v", replayed, err)
	}
	wrapped := &model.AgentCommand{CommandId: update.IdempotencyKey,
		Request: &model.AgentCommand_Conversation{Conversation: update}}
	found, err := NewTurnAdmissionService().LookupCommand(ctx, actor,
		&model.LookupAgentCommandRequest{Command: wrapped})
	if err != nil || !proto.Equal(updated, found.GetConversation()) {
		t.Fatalf("original lookup: %v %v", found, err)
	}
	foreign, err := lookupConversationCommand(ctx, db, "ptid:bob", wrapped)
	if err != nil || foreign.Receipt != nil || foreign.State != model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_NOT_FOUND {
		t.Fatalf("foreign receipt disclosed: %v %v", foreign, err)
	}
	changed := proto.Clone(wrapped).(*model.AgentCommand)
	changed.GetConversation().GetUpdate().Title = proto.String("Different")
	conflict, err := lookupConversationCommand(ctx, db, actor, changed)
	if err != nil || conflict.Receipt != nil || conflict.State != model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_CONFLICT {
		t.Fatalf("payload conflict: %v %v", conflict, err)
	}
}

func TestConversationCommandStatusAndDeletionDoNotReplay(t *testing.T) {
	db, service, actor := conversationCommandFixture(t)
	ctx := context.Background()
	created, err := service.ExecuteConversationCommand(ctx, actor, creationConversationCommand(), nil)
	if err != nil {
		t.Fatal(err)
	}
	id := created.Conversations[0].ConversationId
	commands := []*model.ConversationCommand{
		{IdempotencyKey: "archive", Request: &model.ConversationCommand_Archive{Archive: &model.ArchiveConversationRequest{ConversationId: id, ExpectedVersion: 1}}},
		{IdempotencyKey: "restore", Request: &model.ConversationCommand_Restore{Restore: &model.RestoreConversationRequest{ConversationId: id, ExpectedVersion: 2}}},
		{IdempotencyKey: "delete", Request: &model.ConversationCommand_Delete{Delete: &model.DeleteConversationsRequest{Targets: []*model.ConversationDeletionTarget{{ConversationId: id, ExpectedVersion: 3}}}}},
	}
	for i, command := range commands {
		result, err := service.ExecuteConversationCommand(ctx, actor, command, nil)
		if err != nil || result.Conversations[0].Version != uint64(i+2) ||
			result.Conversations[0].Status != []string{"archived", "active", "deleted"}[i] {
			t.Fatalf("status %d: %v %v", i, result, err)
		}
		replayed, err := service.ExecuteConversationCommand(ctx, actor, command, nil)
		if err != nil || !proto.Equal(result, replayed) {
			t.Fatalf("status replay: %v %v", replayed, err)
		}
	}
	var row persistence.Conversation
	db.First(&row, "id = ?", id)
	if row.Version != 4 || row.Status != "deleted" {
		t.Fatalf("replay mutated tombstone: %+v", row)
	}
}

func TestConversationCommandReceiptFailureRollsBackMutation(t *testing.T) {
	db, service, actor := conversationCommandFixture(t)
	const callback = "fail_conversation_receipt"
	db.Callback().Update().Before("gorm:update").Register(callback, func(tx *gorm.DB) {
		if tx.Statement.Table == "agent_revision_commands" {
			tx.AddError(errors.New("receipt storage failed"))
		}
	})
	defer db.Callback().Update().Remove(callback)
	if _, err := service.ExecuteConversationCommand(context.Background(), actor, creationConversationCommand(), nil); err == nil {
		t.Fatal("unreceipted creation succeeded")
	}
	var count int64
	db.Model(&persistence.Conversation{}).Count(&count)
	if count != 0 {
		t.Fatal("creation escaped receipt rollback")
	}
}

func TestConversationCommandConcurrentCreationKeepsOneIdentity(t *testing.T) {
	db, service, actor := conversationCommandFixture(t)
	connection, _ := db.DB()
	connection.SetMaxOpenConns(1)
	var workers sync.WaitGroup
	results := make(chan *model.ConversationCommandReceipt, 8)
	for range 8 {
		workers.Add(1)
		go func() {
			defer workers.Done()
			result, err := service.ExecuteConversationCommand(context.Background(), actor, creationConversationCommand(), nil)
			if err != nil {
				t.Error(err)
			}
			results <- result
		}()
	}
	workers.Wait()
	close(results)
	var first *model.ConversationCommandReceipt
	for result := range results {
		if first == nil {
			first = result
		}
		if result == nil || !proto.Equal(first, result) {
			t.Fatal("one command produced different conversations")
		}
	}
	var count int64
	db.Model(&persistence.Conversation{}).Count(&count)
	if count != 1 {
		t.Fatalf("duplicate creation: %d", count)
	}
}

func TestConversationCommandBatchRefusesStaleForeignOrRunningMember(t *testing.T) {
	for _, failure := range []string{"stale", "foreign", "running"} {
		t.Run(failure, func(t *testing.T) {
			db, service, actor := conversationCommandFixture(t)
			rows := []persistence.Conversation{
				{ID: "a", AgentID: "original-agent", ActorPTID: actor, Status: "active", Version: 1},
				{ID: "b", AgentID: "original-agent", ActorPTID: actor, Status: "active", Version: 1},
			}
			if failure == "foreign" {
				rows[1].ActorPTID = "ptid:bob"
			}
			db.Create(&rows)
			targets := []*model.ConversationDeletionTarget{{ConversationId: "a", ExpectedVersion: 1}, {ConversationId: "b", ExpectedVersion: 1}}
			if failure == "stale" {
				targets[1].ExpectedVersion = 2
			}
			if failure == "running" {
				db.Create(&persistence.AgentTurn{ID: "running", ConversationID: "b", Status: "running", StartedAt: time.Now()})
			}
			command := &model.ConversationCommand{IdempotencyKey: "batch", Request: &model.ConversationCommand_Delete{
				Delete: &model.DeleteConversationsRequest{Targets: targets},
			}}
			if _, err := service.ExecuteConversationCommand(context.Background(), actor, command, nil); err == nil {
				t.Fatal("invalid batch committed")
			}
			var count int64
			db.Model(&persistence.Conversation{}).Where("status = ?", "deleted").Count(&count)
			if count != 0 {
				t.Fatal("partial deletion")
			}
		})
	}
}

func TestConversationCommandCleanupPinsPayloadAndResumesExactBatch(t *testing.T) {
	db := openExternalRuntimeServiceDB(t, t.Name())
	injectOrchestrationServiceTestStore(t, db)
	if err := db.AutoMigrate(&persistence.RevisionCommand{}, &persistence.TaskRun{}); err != nil {
		t.Fatal(err)
	}
	seedExternalRuntimeConversation(t, db, "a", "session-a", 1, 3)
	seedExternalRuntimeConversation(t, db, "b", "session-b", 1, 3)
	failed := true
	calls := map[string]int{}
	manager := &externalRuntimeManagerStub{available: true, cleanup: func(_ context.Context, request externalruntime.CleanupRequest) error {
		calls[request.SessionID]++
		if request.SessionID == "session-b" && failed {
			return errors.New("cleanup interrupted")
		}
		return nil
	}}
	runtime := NewExternalRuntimeService(db, manager, nil, nil)
	command := &model.ConversationCommand{IdempotencyKey: "delete-external", Request: &model.ConversationCommand_Delete{
		Delete: &model.DeleteConversationsRequest{Targets: []*model.ConversationDeletionTarget{
			{ConversationId: "a", ExpectedVersion: 3}, {ConversationId: "b", ExpectedVersion: 3},
		}},
	}}
	service, actor := NewConversationService(), "ptid:person:owner"
	if _, err := service.ExecuteConversationCommand(context.Background(), actor, command, runtime); err == nil {
		t.Fatal("cleanup failure committed deletion")
	}
	changed := proto.Clone(command).(*model.ConversationCommand)
	changed.GetDelete().Targets = changed.GetDelete().Targets[:1]
	if _, err := service.ExecuteConversationCommand(context.Background(), actor, changed, runtime); !isAgentServiceError(err, errcode.AgentIdempotencyConflict) {
		t.Fatalf("prepared key accepted another scope: %v", err)
	}
	failed = false
	result, err := service.ExecuteConversationCommand(context.Background(), actor, command, runtime)
	if err != nil || len(result.GetConversations()) != 2 {
		t.Fatalf("exact cleanup resume: %v %v", result, err)
	}
	if calls["session-a"] != 1 || calls["session-b"] != 2 {
		t.Fatalf("completed cleanup repeated: %v", calls)
	}
	replayed, err := service.ExecuteConversationCommand(context.Background(), actor, command, runtime)
	if err != nil || !proto.Equal(result, replayed) || calls["session-b"] != 2 {
		t.Fatalf("deleted receipt replay: %v %v %v", replayed, err, calls)
	}
}
