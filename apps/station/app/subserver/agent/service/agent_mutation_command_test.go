package service

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

func mutationFixture(t *testing.T) (*gorm.DB, *AgentService, *persistence.Agent) {
	t.Helper()
	db := openAgentServiceTestDB(t, t.Name())
	migrateDeletionPreviewTestDB(t, db)
	if err := db.AutoMigrate(&persistence.RevisionCommand{}, &persistence.ToolCall{}); err != nil {
		t.Fatal(err)
	}
	agent := seedAgentServiceTestAgent(t, db)
	if err := db.Model(&agent).Updates(map[string]interface{}{
		"identity_prompt": "Original identity", "agent_config_prompt": "Original instructions",
		"provider_id": "original-provider", "model_name": "original-model", "config_json": `{"enabled":true}`,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.First(&agent, "id = ?", agent.ID).Error; err != nil {
		t.Fatal(err)
	}
	return db, NewAgentService(), &agent
}

func detailsCommand(agent *persistence.Agent, key string) *model.AgentMutationCommand {
	name := "Changed"
	return &model.AgentMutationCommand{IdempotencyKey: key, Request: &model.AgentMutationCommand_Details{
		Details: &model.AgentDetailsPatch{AgentId: agent.ID, ExpectedVersion: agent.Version, Name: &name},
	}}
}

func TestAgentMutationDetailsPreserveConfigAndImmutableReceipt(t *testing.T) {
	db, svc, agent := mutationFixture(t)
	command := detailsCommand(agent, "details-exact")
	ctx := context.Background()
	result, err := svc.MutateAgentCommand(ctx, agent.OwnerActorPTID, command)
	if err != nil {
		t.Fatal(err)
	}
	value := result.GetUpdate().GetAgent()
	if value.Name != "Changed" || value.Title != "Changed" || value.Version != 2 ||
		value.IdentityPrompt != agent.IdentityPrompt || value.AgentConfigPrompt != agent.AgentConfigPrompt ||
		value.ConfigJson != agent.ConfigJSON || value.ProviderId != agent.ProviderID || value.ModelName != agent.ModelName {
		t.Fatalf("sparse update replaced unapproved fields: %v", value)
	}
	if err := db.Model(agent).Updates(map[string]interface{}{"name": "Later", "version": 3}).Error; err != nil {
		t.Fatal(err)
	}
	replay, err := svc.MutateAgentCommand(ctx, agent.OwnerActorPTID, command)
	if err != nil || !proto.Equal(result, replay) {
		t.Fatalf("immutable receipt lost: %v %v", replay, err)
	}
	wrapper := &model.AgentCommand{CommandId: command.IdempotencyKey, Request: &model.AgentCommand_Mutate{Mutate: command}}
	lookup, err := lookupAgentMutationCommand(ctx, db, agent.OwnerActorPTID, wrapper)
	if err != nil || !proto.Equal(result, lookup.GetMutate()) {
		t.Fatalf("lookup read current object: %v %v", lookup, err)
	}
	changed := proto.Clone(wrapper).(*model.AgentCommand)
	*changed.GetMutate().GetDetails().Name = "Other"
	conflict, err := lookupAgentMutationCommand(ctx, db, agent.OwnerActorPTID, changed)
	if err != nil || conflict.State != model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_CONFLICT || conflict.Receipt != nil {
		t.Fatalf("different payload inherited receipt: %v %v", conflict, err)
	}
	other, err := lookupAgentMutationCommand(ctx, db, "ptid:other", wrapper)
	if err != nil || other.State != model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_NOT_FOUND || other.Receipt != nil {
		t.Fatalf("foreign receipt disclosed: %v %v", other, err)
	}
}

func TestAgentMutationConcurrentDetailsReturnOneRevision(t *testing.T) {
	db, svc, agent := mutationFixture(t)
	connection, _ := db.DB()
	connection.SetMaxOpenConns(1)
	command := detailsCommand(agent, "one-update")
	var workers sync.WaitGroup
	for range 10 {
		workers.Add(1)
		go func() {
			defer workers.Done()
			result, err := svc.MutateAgentCommand(context.Background(), agent.OwnerActorPTID, command)
			if err != nil || result.GetUpdate().GetAgent().GetVersion() != 2 {
				t.Errorf("update replay: %v %v", result, err)
			}
		}()
	}
	workers.Wait()
	var stored persistence.Agent
	db.First(&stored, "id = ?", agent.ID)
	if stored.Version != 2 {
		t.Fatalf("multiple updates: %d", stored.Version)
	}
}

func TestAgentMutationReceiptFailureRollsBackOriginalOwners(t *testing.T) {
	for _, deletion := range []bool{false, true} {
		t.Run(map[bool]string{false: "update", true: "delete"}[deletion], func(t *testing.T) {
			db, svc, agent := mutationFixture(t)
			command := detailsCommand(agent, "rollback")
			if deletion {
				preview, err := svc.PreviewAgentDeletion(context.Background(), agent.OwnerActorPTID, agent.ID)
				if err != nil {
					t.Fatal(err)
				}
				command.Request = &model.AgentMutationCommand_Delete{Delete: &model.DeleteAgentRequest{
					AgentId: agent.ID, ExpectedScopeHash: preview.ScopeHash,
				}}
			}
			const callback = "fail_mutation_receipt"
			db.Callback().Create().Before("gorm:create").Register(callback, func(tx *gorm.DB) {
				if tx.Statement.Table == "agent_revision_commands" {
					tx.AddError(errors.New("receipt unavailable"))
				}
			})
			defer db.Callback().Create().Remove(callback)
			if _, err := svc.MutateAgentCommand(context.Background(), agent.OwnerActorPTID, command); err == nil {
				t.Fatal("receipt failure hidden")
			}
			var stored persistence.Agent
			if err := db.First(&stored, "id = ?", agent.ID).Error; err != nil || stored.Version != agent.Version || stored.Name != agent.Name {
				t.Fatalf("unreceipted mutation escaped: %v %v", stored, err)
			}
		})
	}
}

func TestAgentMutationDeletionReplayAfterOriginalObjectIsGone(t *testing.T) {
	db, svc, agent := mutationFixture(t)
	events := &recordingAgentEventBus{}
	svc.SetEventBus(events)
	ctx := context.Background()
	preview, err := svc.PreviewAgentDeletion(ctx, agent.OwnerActorPTID, agent.ID)
	if err != nil {
		t.Fatal(err)
	}
	command := &model.AgentMutationCommand{IdempotencyKey: "delete-exact", Request: &model.AgentMutationCommand_Delete{
		Delete: &model.DeleteAgentRequest{AgentId: agent.ID, ExpectedScopeHash: preview.ScopeHash},
	}}
	result, err := svc.MutateAgentCommand(ctx, agent.OwnerActorPTID, command)
	if err != nil || !result.GetDelete().GetSuccess() {
		t.Fatalf("delete: %v %v", result, err)
	}
	for range 2 {
		replay, err := svc.MutateAgentCommand(ctx, agent.OwnerActorPTID, command)
		if err != nil || !proto.Equal(result, replay) {
			t.Fatalf("deleted replay: %v %v", replay, err)
		}
	}
	var count int64
	db.Model(&persistence.Agent{}).Where("id = ?", agent.ID).Count(&count)
	if count != 0 {
		t.Fatal("deleted object recreated")
	}
	wrapper := &model.AgentCommand{CommandId: command.IdempotencyKey, Request: &model.AgentCommand_Mutate{Mutate: command}}
	lookup, err := lookupAgentMutationCommand(ctx, db, agent.OwnerActorPTID, wrapper)
	if err != nil || !proto.Equal(result, lookup.GetMutate()) {
		t.Fatalf("lookup required deleted object: %v %v", lookup, err)
	}
	if len(events.snapshot()) != 1 || events.snapshot()[0].EventType != string(domain.EventTypeAgentDeleted) {
		t.Fatal("lookup or replay republished object deletion")
	}
}

func TestAgentMutationToolUpdateRequiresExactApprovalAndPreservesReplay(t *testing.T) {
	db, svc, agent := mutationFixture(t)
	registry := NewToolRegistryService(nil, nil)
	registry.RegisterAgentManagementTools(svc)
	raw := `{"agent_id":"agent-1","expected_version":1,"name":"Changed"}`
	metaCopy := domain.ToolCallMeta{ActorID: agent.OwnerActorPTID, ConversationID: "c1", TurnID: "t1", ToolCallID: "update-tool"}
	result := registry.Dispatch(context.Background(), &metaCopy, "agent_update", raw)
	if !result.IsError {
		t.Fatal("missing approval accepted")
	}
	deadline := time.Now().Add(time.Minute)
	call := persistence.ToolCall{ID: "update-call", ActorID: metaCopy.ActorID, ToolCallID: metaCopy.ToolCallID,
		ConversationID: metaCopy.ConversationID, TurnID: metaCopy.TurnID, ToolName: "agent_update",
		Approved: true, ApprovalPolicy: "manual", ExecutionOwner: persistence.ToolOwnerStation,
		Status: persistence.ToolCallStatusPrepared, BoundedArguments: []byte(raw), ResourceRefs: []byte("[]"), ExecutionDeadline: &deadline}
	if err := db.Create(&call).Error; err != nil {
		t.Fatal(err)
	}
	result = registry.Dispatch(context.Background(), &metaCopy, "agent_update", raw)
	if result.IsError {
		t.Fatal(result.Content)
	}
	db.Delete(&persistence.Agent{}, "id = ?", agent.ID)
	replay := registry.Dispatch(context.Background(), &metaCopy, "agent_update", raw)
	if replay.IsError || replay.Content != result.Content {
		t.Fatal("tool replay depended on current Agent")
	}
	changed := registry.Dispatch(context.Background(), &metaCopy, "agent_update",
		`{"agent_id":"agent-1","expected_version":1,"name":"Other"}`)
	if !changed.IsError {
		t.Fatal("changed approval inherited receipt")
	}
}

func TestAgentMutationDeletionRevalidatesApprovalAfterCleanup(t *testing.T) {
	db := openExternalRuntimeServiceDB(t, t.Name())
	injectOrchestrationServiceTestStore(t, db)
	migrateDeletionPreviewTestDB(t, db)
	db.AutoMigrate(&persistence.RevisionCommand{}, &persistence.ToolCall{})
	agent := seedAgentServiceTestAgent(t, db)
	seedExternalRuntimeConversation(t, db, "mutation-topic", "mutation-session", 1, 3)
	ctx := context.Background()
	svc := NewAgentService()
	cleanups := 0
	manager := &externalRuntimeManagerStub{available: true}
	manager.cleanup = func(context.Context, externalruntime.CleanupRequest) error {
		cleanups++
		return db.Model(&persistence.ToolCall{}).Where("id = ?", "delete-call").Update("approved", false).Error
	}
	svc.SetConversationDeletion(NewConversationService(), NewExternalRuntimeService(db, manager, nil, nil))
	preview, err := svc.PreviewAgentDeletion(ctx, agent.OwnerActorPTID, agent.ID)
	if err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(time.Minute)
	raw := []byte(`{"agent_id":"agent-1","expected_scope_hash":"` + preview.ScopeHash + `"}`)
	meta := domain.ToolCallMeta{ActorID: agent.OwnerActorPTID, ConversationID: "c1", TurnID: "t1", ToolCallID: "delete-tool"}
	call := persistence.ToolCall{ID: "delete-call", ActorID: meta.ActorID, ConversationID: meta.ConversationID,
		TurnID: meta.TurnID, ToolCallID: meta.ToolCallID, ToolName: "agent_delete", Approved: true,
		ApprovalPolicy: "manual", ExecutionOwner: persistence.ToolOwnerStation, Status: persistence.ToolCallStatusPrepared,
		BoundedArguments: raw, ResourceRefs: []byte("[]"), ExecutionDeadline: &deadline}
	if err := db.Create(&call).Error; err != nil {
		t.Fatal(err)
	}
	command := &model.AgentMutationCommand{IdempotencyKey: "tool:" + meta.ToolCallID,
		Request: &model.AgentMutationCommand_Delete{Delete: &model.DeleteAgentRequest{AgentId: agent.ID, ExpectedScopeHash: preview.ScopeHash}}}
	if _, err := svc.mutateAgentCommand(ctx, agent.OwnerActorPTID, command, approvedAgentToolGuard(&meta, "agent_delete", raw)); err == nil || cleanups != 1 {
		t.Fatalf("stale approval deleted after cleanup: %v calls=%d", err, cleanups)
	}
	var stored persistence.Agent
	if err := db.First(&stored, "id = ?", agent.ID).Error; err != nil {
		t.Fatal("Agent removed without current approval")
	}
	db.Model(&persistence.ToolCall{}).Where("id = ?", call.ID).Update("approved", true)
	if _, err := svc.mutateAgentCommand(ctx, agent.OwnerActorPTID, command, approvedAgentToolGuard(&meta, "agent_delete", raw)); err != nil || cleanups != 1 {
		t.Fatalf("recovery repeated external cleanup: %v calls=%d", err, cleanups)
	}
}
