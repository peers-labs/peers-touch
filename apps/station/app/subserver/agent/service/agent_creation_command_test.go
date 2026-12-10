package service

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

func creationFixture(t *testing.T) (*gorm.DB, *AgentService, *model.AgentCreationCommand) {
	t.Helper()
	db := openAgentServiceTestDB(t, t.Name())
	if err := db.AutoMigrate(&persistence.RevisionCommand{}, &persistence.ToolCall{}); err != nil {
		t.Fatal(err)
	}
	return db, NewAgentService(), &model.AgentCreationCommand{
		IdempotencyKey: "create-exact", Request: &model.CreateAgentRequest{
			Name: "Research", Title: "Research", Description: "Read evidence", AgentConfigPrompt: "Cite sources",
		},
	}
}

func TestAgentCreationCommandExactReceiptIsolationAndNoReplay(t *testing.T) {
	db, svc, input := creationFixture(t)
	ctx := context.Background()
	result, err := svc.CreateAgentCommand(ctx, "ptid:alice", input)
	if err != nil {
		t.Fatal(err)
	}
	if result.Agent.OwnerActorPtid != "ptid:alice" || result.Agent.BuiltinKey != "" || result.Agent.Version != 1 {
		t.Fatalf("ordinary original identity: %v", result)
	}
	db.Model(&persistence.Agent{}).Where("id = ?", result.Agent.AgentId).Updates(map[string]interface{}{"name": "Changed", "version": 2})
	replay, err := svc.CreateAgentCommand(ctx, "ptid:alice", input)
	if err != nil || !proto.Equal(result, replay) {
		t.Fatalf("exact immutable receipt lost: %v %v", replay, err)
	}
	command := &model.AgentCommand{CommandId: input.IdempotencyKey, Request: &model.AgentCommand_Create{Create: input}}
	lookup, err := lookupAgentCreationCommand(ctx, db, "ptid:alice", command)
	if err != nil || !proto.Equal(lookup.GetCreate(), result) {
		t.Fatalf("lookup substituted current object: %v %v", lookup, err)
	}
	other, err := lookupAgentCreationCommand(ctx, db, "ptid:bob", command)
	if err != nil || other.State != model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_NOT_FOUND || other.Receipt != nil {
		t.Fatalf("foreign actor disclosed receipt: %v %v", other, err)
	}
	changed := proto.Clone(command).(*model.AgentCommand)
	changed.GetCreate().Request.AgentConfigPrompt = "Different instructions"
	conflict, err := lookupAgentCreationCommand(ctx, db, "ptid:alice", changed)
	if err != nil || conflict.State != model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_CONFLICT || conflict.Receipt != nil {
		t.Fatalf("changed payload recovered creation: %v %v", conflict, err)
	}
	_, err = svc.CreateAgentCommand(ctx, "ptid:alice", changed.GetCreate())
	if !isAgentServiceError(err, errcode.AgentIdempotencyConflict) {
		t.Fatalf("changed payload dispatched: %v", err)
	}
	var count int64
	db.Model(&persistence.Agent{}).Count(&count)
	if count != 1 {
		t.Fatalf("replay created another object: %d", count)
	}
}

func TestAgentCreationCommandReceiptFailureRollsBackObject(t *testing.T) {
	db, svc, input := creationFixture(t)
	const callback = "fail_agent_creation_receipt"
	db.Callback().Create().Before("gorm:create").Register(callback, func(tx *gorm.DB) {
		if tx.Statement.Table == "agent_revision_commands" {
			tx.AddError(errors.New("receipt disk failure"))
		}
	})
	defer db.Callback().Create().Remove(callback)
	if _, err := svc.CreateAgentCommand(context.Background(), "ptid:alice", input); err == nil {
		t.Fatal("receipt failure was hidden")
	}
	var count int64
	db.Model(&persistence.Agent{}).Count(&count)
	if count != 0 {
		t.Fatalf("unreceipted Agent escaped rollback: %d", count)
	}
}

func TestAgentCreationCommandConcurrentOriginalIdentity(t *testing.T) {
	db, svc, input := creationFixture(t)
	connection, _ := db.DB()
	connection.SetMaxOpenConns(1)
	var workers sync.WaitGroup
	results := make(chan *model.CreateAgentResponse, 12)
	for range 12 {
		workers.Add(1)
		go func() {
			defer workers.Done()
			result, err := svc.CreateAgentCommand(context.Background(), "ptid:alice", input)
			if err != nil {
				t.Error(err)
			}
			results <- result
		}()
	}
	workers.Wait()
	close(results)
	var first *model.CreateAgentResponse
	for result := range results {
		if first == nil {
			first = result
		}
		if result == nil || !proto.Equal(first, result) {
			t.Fatal("one key did not return one original object")
		}
	}
}

func TestAgentCreationToolRequiresOriginalExactApproval(t *testing.T) {
	db, _, _ := creationFixture(t)
	registry := NewToolRegistryService(nil, nil)
	raw := `{"name":"Research","description":"Read evidence","agent_config_prompt":"Cite sources"}`
	meta := &domain.ToolCallMeta{ActorID: "ptid:alice", ConversationID: "c1", TurnID: "t1", ToolCallID: "call1"}
	result := registry.Dispatch(context.Background(), meta, "agent_create", raw)
	if !result.IsError {
		t.Fatal("no original approval accepted")
	}
	deadline := time.Now().Add(time.Minute)
	call := persistence.ToolCall{
		ID: "stored-call1", ActorID: meta.ActorID, ConversationID: meta.ConversationID, TurnID: meta.TurnID,
		ToolCallID: meta.ToolCallID, ToolName: "agent_create", BoundedArguments: []byte(raw),
		ResourceRefs: []byte("[]"),
		Approved:     true, ApprovalPolicy: "manual", ExecutionOwner: persistence.ToolOwnerStation,
		Status: persistence.ToolCallStatusPrepared, ExecutionDeadline: &deadline,
	}
	if err := db.Create(&call).Error; err != nil {
		t.Fatal(err)
	}
	result = registry.Dispatch(context.Background(), meta, "agent_create", raw)
	if result.IsError {
		t.Fatal(result.Content)
	}
	replay := registry.Dispatch(context.Background(), meta, "agent_create", raw)
	if replay.IsError || replay.Content != result.Content {
		t.Fatal("original ToolCall retry changed its result")
	}
	changed := registry.Dispatch(context.Background(), meta, "agent_create",
		`{"name":"Research","description":"Read evidence","agent_config_prompt":"Other"}`)
	if !changed.IsError {
		t.Fatal("different approved arguments created another Agent")
	}
	manifest := capabilityToolManifestSeed(registry.Definitions([]string{"agent_create"})[0]).manifest
	if manifest.DefaultApprovalPolicy != model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL ||
		manifest.ExecutionOwner != model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION {
		t.Fatalf("manual original Station authority: %v", manifest)
	}
}
