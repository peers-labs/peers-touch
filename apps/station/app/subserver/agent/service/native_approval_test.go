package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestNativeApprovalUsesOriginalDecisionAndNeverDispatchesAnotherTool(t *testing.T) {
	for _, approved := range []bool{true, false} {
		t.Run(map[bool]string{true: "allow", false: "deny"}[approved], func(t *testing.T) {
			f, turns, config := nativeApprovalFixture(t)
			request := nativeApprovalTestRequest()
			result := make(chan error, 1)
			go func() {
				actual, err := turns.dispatchExternalRuntimeApproval(context.Background(), config, request)
				if err == nil && actual != approved {
					err = errors.New("native approval changed the original decision")
				}
				result <- err
			}()
			call := awaitNativeApprovalRecord(t, f)
			if call.ExecutionOwner != persistence.ToolOwnerNativeAgent || call.ExecutionAttemptCount != 0 {
				t.Fatal("native permission created a Station execution", call.ExecutionOwner)
			}
			if worker, err := f.service.ClaimReadyStationTool(context.Background()); err != nil || worker != nil {
				t.Fatal("Station worker claimed native permission", err)
			}
			decision := &model.SubmitToolApprovalDecisionRequest{
				ToolCallId: call.ToolCallID, ApprovalId: call.ApprovalID,
				DecisionId: "native-decision", Approved: approved, IdempotencyKey: "native-decision",
				ExpectedRevision: call.DecisionRevision,
			}
			decision.PayloadHash = decisionPayloadHash(decision)
			response, err := f.service.SubmitDecision(context.Background(), f.actorID, decision)
			if err != nil || !response.GetAccepted() || response.GetApproved() != approved {
				t.Fatal("original decision was not accepted", response, err)
			}
			replay, err := f.service.SubmitDecision(context.Background(), f.actorID, decision)
			if err != nil || replay.GetDecisionRevision() != response.GetDecisionRevision() {
				t.Fatal("original decision replay changed", replay, err)
			}
			select {
			case err := <-result:
				if err != nil {
					t.Fatal(err)
				}
			case <-time.After(3 * time.Second):
				t.Fatal("native request did not receive the original decision")
			}
			if worker, err := f.service.ClaimReadyStationTool(context.Background()); err != nil || worker != nil {
				t.Fatal("approved native request was executed by Station", err)
			}
			if _, err := f.service.ClaimReadyContinuation(context.Background(), time.Minute); !errors.Is(err, gorm.ErrRecordNotFound) {
				t.Fatal("native permission created a model continuation", err)
			}
			var outboxCount, receiptCount int64
			f.db.Model(&persistence.ToolDispatchOutbox{}).Count(&outboxCount)
			f.db.Model(&persistence.ToolResult{}).Count(&receiptCount)
			if outboxCount != 0 || receiptCount != 0 {
				t.Fatal("permission fabricated execution or success", outboxCount, receiptCount)
			}
		})
	}
}

func TestNativeApprovalBlacklistRefusesBeforeCreatingProposal(t *testing.T) {
	f, turns, config := nativeApprovalFixture(t)
	request := nativeApprovalTestRequest()
	request.Params = json.RawMessage(`{"threadId":"original-session","turnId":"native-turn","itemId":"native-item","command":"rm -rf /"}`)

	approved, err := turns.dispatchExternalRuntimeApproval(context.Background(), config, request)
	if err != nil || approved {
		t.Fatalf("blacklisted native approval must be a business refusal: approved=%v err=%v", approved, err)
	}
	var count int64
	if err := f.db.Model(&persistence.ToolCall{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("blacklisted native approval created %d ToolCalls: %v", count, err)
	}
}

func TestNativeApprovalBlacklistReadsVendorFileChangeShapes(t *testing.T) {
	request := cli.NativeApprovalRequest{
		Method:   "item/fileChange/requestApproval",
		ThreadID: "original-session", TurnID: "native-turn", ItemID: "native-item",
		Params: json.RawMessage(`{"threadId":"original-session","turnId":"native-turn","itemId":"native-item","item":{"changes":[{"path":".ssh/id_rsa"}]}}`),
	}
	if rule := nativeApprovalBlacklistRule(request, "native_file_change"); rule != "credential_file" {
		t.Fatalf("credential file change was not classified: %q", rule)
	}

	request.Params = json.RawMessage(fmt.Sprintf(
		`{"threadId":"original-session","turnId":"native-turn","itemId":"native-item","changes":[{"path":"%s/.ssh/config"}]}`,
		t.TempDir(),
	))
	if rule := nativeApprovalBlacklistRule(request, "native_file_change"); rule != "credential_file" {
		t.Fatalf("top-level credential file change was not classified: %q", rule)
	}
}

func TestNativeApprovalCurrentAuthorityRejectsChangedAttemptOrConfiguration(t *testing.T) {
	for _, change := range []string{"configuration", "attempt", "session", "actor"} {
		t.Run(change, func(t *testing.T) {
			f, turns, config := nativeApprovalFixture(t)
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			// Commit the original proposal before mutation. No polling reader
			// holds a SQLite table lock while this test changes its source.
			proposal := nativeApprovalTestProposal(config)
			if _, err := turns.toolDispatch.ProposeAuthorizedBatch(ctx, proposal); err != nil {
				t.Fatal(err)
			}
			call := awaitNativeApprovalRecord(t, f)
			var mutation *gorm.DB
			switch change {
			case "configuration":
				mutation = f.db.Model(&persistence.AgentProvider{}).Where("id = ?", config.ExecutionSelection.RecordId).
					Update("version", gorm.Expr("version + 1"))
			case "attempt":
				now := time.Now()
				mutation = f.db.Model(&persistence.TurnAttempt{}).Where("id = ?", config.AttemptID).Update("ended_at", now)
			case "session":
				binding := loadExternalRuntimeBinding(t, f.db, config.ConversationID)
				binding.ExternalSessionId = "replacement-session"
				body, _ := persistence.MarshalConversationRuntimeBinding(binding)
				mutation = f.db.Model(&persistence.Conversation{}).Where("id = ?", config.ConversationID).Update("runtime_binding", body)
			case "actor":
				call.ActorID = "foreign-actor"
			}
			if mutation != nil && (mutation.Error != nil || mutation.RowsAffected != 1) {
				t.Fatal("source mutation did not commit", mutation.Error)
			}
			decision := &model.SubmitToolApprovalDecisionRequest{
				ToolCallId: call.ToolCallID, ApprovalId: call.ApprovalID, DecisionId: "changed-decision",
				Approved: true, IdempotencyKey: "changed-decision",
			}
			decision.PayloadHash = decisionPayloadHash(decision)
			response, err := f.service.SubmitDecision(ctx, call.ActorID, decision)
			if err == nil && response.GetAccepted() {
				t.Fatal("changed native authority approved the old request")
			}
		})
	}
}

func TestNativeApprovalCancellationWithdrawsOriginalPendingRequest(t *testing.T) {
	f, turns, config := nativeApprovalFixture(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() {
		_, err := turns.dispatchExternalRuntimeApproval(ctx, config, nativeApprovalTestRequest())
		done <- err
	}()
	call := awaitNativeApprovalRecord(t, f)
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatal("native request did not preserve cancellation", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("native cancellation did not join")
	}
	var stored persistence.ToolCall
	if err := f.db.Where("id = ?", call.ID).First(&stored).Error; err != nil ||
		stored.Status != persistence.ToolCallStatusCancelled || stored.ExecutionAttemptCount != 0 {
		t.Fatal("cancelled native request remained actionable", stored.Status, err)
	}
	decision := &model.SubmitToolApprovalDecisionRequest{
		ToolCallId: call.ToolCallID, ApprovalId: call.ApprovalID, DecisionId: "late-native-decision",
		Approved: true, IdempotencyKey: "late-native-decision",
	}
	decision.PayloadHash = decisionPayloadHash(decision)
	response, err := f.service.SubmitDecision(context.Background(), f.actorID, decision)
	if err == nil && response.GetAccepted() {
		t.Fatal("late approval revived an abandoned native request")
	}
}

func TestNativeAdmissionTransactionRetainsModelAndActorAuthority(t *testing.T) {
	f, turns, config := nativeApprovalFixture(t)
	selection := cloneExecutionSelection(config.ExecutionSelection)
	selection.ModelId = "transaction-model"
	row := &persistence.AgentModel{ID: "transaction-model", Scope: ProviderScopeActor,
		ActorPTID: f.actorID, ProviderID: config.Provider, ModelID: selection.ModelId, Enabled: true}
	if err := f.db.Create(row).Error; err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	rollback := errors.New("rollback model restriction")
	err := f.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		resolver := turns.admissionResolver.withDB(tx)
		if _, err := resolver.ResolveSelection(ctx, f.actorID, selection); err != nil {
			t.Fatal("native model selection did not reuse the held connection", err)
		}
		if _, err := resolver.ResolveSelection(ctx, "foreign-actor", selection); err == nil {
			t.Fatal("transaction binding bypassed original actor authority")
		}
		if err := tx.Model(row).Update("enabled", false).Error; err != nil {
			return err
		}
		if _, err := resolver.ResolveSelection(ctx, f.actorID, selection); err == nil {
			t.Fatal("native admission ignored the transaction's model restriction")
		}
		return rollback
	})
	if !errors.Is(err, rollback) {
		t.Fatal("original model transaction did not roll back", err)
	}
	if turns.admissionResolver.providers.db != nil || turns.admissionResolver.models.db != nil {
		t.Fatal("transaction changed the shared admission owners")
	}
	if _, err := turns.admissionResolver.ResolveSelection(ctx, f.actorID, selection); err != nil {
		t.Fatal("rolled-back restriction leaked into later admission", err)
	}
}

func nativeApprovalTestProposal(config *TurnConfig) ToolBatchProposal {
	request := nativeApprovalTestRequest()
	key, _ := cli.NativeRPCRequestIdentity(request.ID)
	body, _ := json.Marshal(request)
	return ToolBatchProposal{
		ActorID: config.ActorID, AgentID: config.AgentID, ConversationID: config.ConversationID,
		TurnID: config.TurnID, AttemptID: config.AttemptID, ToolBatchID: "original-native-approval",
		Provider: config.Provider, Model: config.Model, Iteration: 1, ResultConsumer: persistence.ToolResultConsumerNative,
		Calls: []AuthorizedToolProposal{{
			ToolCallID: "native_approval_" + hashString(config.AttemptID + "\x00" + key)[:32],
			ToolName:   "native_command", CapabilityID: "native.approval", SchemaVersion: "app-server-v2",
			BindingID: config.ExecutionSelection.RecordId, BindingRevision: 1,
			ExecutionOwner: model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_NATIVE_AGENT, Arguments: body,
		}},
	}
}

func nativeApprovalTestRequest() cli.NativeApprovalRequest {
	return cli.NativeApprovalRequest{ID: json.RawMessage(`9007199254740993`),
		Method: "item/commandExecution/requestApproval", ThreadID: "original-session", TurnID: "native-turn", ItemID: "native-item",
		Params: json.RawMessage(`{"threadId":"original-session","turnId":"native-turn","itemId":"native-item","command":"write file","startedAtMs":1}`)}
}

func awaitNativeApprovalRecord(t *testing.T, f toolDispatchFixture) persistence.ToolCall {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	ticker := time.NewTicker(10 * time.Millisecond)
	defer ticker.Stop()
	for {
		var call persistence.ToolCall
		if err := f.db.Where("execution_owner = ? AND status = ?", persistence.ToolOwnerNativeAgent,
			persistence.ToolCallStatusWaitingApproval).First(&call).Error; err == nil {
			return call
		}
		select {
		case <-ctx.Done():
			t.Fatal("original native approval was not persisted")
		case <-ticker.C:
		}
	}
}

func nativeApprovalFixture(t *testing.T) (toolDispatchFixture, *TurnService, *TurnConfig) {
	t.Helper()
	return nativeApprovalFixtureForCLI(t, "codex")
}

func nativeApprovalFixtureForCLI(t *testing.T, name string) (toolDispatchFixture, *TurnService, *TurnConfig) {
	t.Helper()
	// Match production's durable single-connection SQLite. Cancelling a query
	// may close its connection; an in-memory DB would lose all fixture tables.
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "native.db")), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&persistence.Agent{}, &persistence.AgentMessage{}, &persistence.TurnQueueEntry{}); err != nil {
		t.Fatal(err)
	}
	migrateActorSessionLiveness(t, db)
	injectOrchestrationServiceTestStore(t, db)
	f := newToolDispatchFixtureWithDB(t, db)
	if err := f.db.AutoMigrate(&persistence.AgentProvider{}, &persistence.AgentModel{}, &persistence.Credential{}); err != nil {
		t.Fatal(err)
	}
	injectOrchestrationServiceTestStore(t, f.db)
	root := t.TempDir()
	binary := filepath.Join(root, name)
	if err := os.WriteFile(binary, []byte("#!/bin/sh\nexit 0\n"), 0700); err != nil {
		t.Fatal(err)
	}
	showKey := false
	catalog.SetForTesting([]catalog.CatalogProvider{{
		ID: "native-test", Name: "Native", Enabled: true, RuntimeKind: "cli", Protocol: "cli",
		ShowAPIKey: &showKey, CLIArgv: []string{binary}, Configurable: []string{"timeout"},
	}})
	t.Cleanup(catalog.RestoreForTesting)
	record := newProviderRecord(ProviderCreateRequest{ActorPTID: f.actorID, ProviderID: "native-test"})
	if err := f.db.Create(record).Error; err != nil {
		t.Fatal(err)
	}
	resolver := NewRuntimeAdmissionResolver(NewProviderConfigService(), NewModelConfigService())
	admission, err := resolver.Resolve(context.Background(), f.actorID, record.Name, "")
	if err != nil {
		t.Fatal(err)
	}
	snapshot := newRuntimeSnapshot(admission, "1", "disabled")
	p := ToolBatchProposal{ActorID: f.actorID, AgentID: "agent-native", ConversationID: "conversation-native",
		TurnID: "turn-native", AttemptID: "attempt-native", Provider: record.Name}
	f.seedTurnAuthority(t, p)
	if err := f.db.Model(&persistence.AgentTurn{}).Where("id = ?", p.TurnID).Update("status", "running").Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.Model(&persistence.TurnAttempt{}).Where("id = ?", p.AttemptID).Update("status", "running").Error; err != nil {
		t.Fatal(err)
	}
	binding, err := newConversationRuntimeBinding(snapshot, f.actorID, p.ConversationID, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	body, _ := persistence.MarshalConversationRuntimeBinding(binding)
	if err := f.db.Model(&persistence.Conversation{}).Where("id = ?", p.ConversationID).Update("runtime_binding", body).Error; err != nil {
		t.Fatal(err)
	}
	snapshotBody, _ := persistence.MarshalRuntimeSnapshot(snapshot)
	digest, _ := runtimeSnapshotHash(snapshot)
	if err := f.db.Model(&persistence.TurnAttempt{}).Where("id = ?", p.AttemptID).
		Updates(map[string]any{"runtime_snapshot": snapshotBody, "runtime_snapshot_hash": digest}).Error; err != nil {
		t.Fatal(err)
	}
	external := NewExternalRuntimeService(f.db, nil, nil, nil)
	executor := cli.NewExecutor()
	executor.RuntimeBaseDir = root
	external.SetCLIExecutor(executor, resolver)
	request := ExternalRuntimeTurnRequest{ActorPTID: f.actorID, AgentID: p.AgentID, ConversationID: p.ConversationID,
		TurnID: p.TurnID, AttemptID: p.AttemptID, Snapshot: snapshot}
	bindNativeTestLocation(t, f.db, request)
	tuple := bindingTuple(loadExternalRuntimeBinding(t, f.db, p.ConversationID))
	if err := external.persistCreatedSession(context.Background(), request, tuple, "original-session"); err != nil {
		t.Fatal(err)
	}
	turns := &TurnService{admissionResolver: resolver, externalRuntime: external, convService: NewConversationService()}
	turns.SetToolDispatch(f.service)
	config := &TurnConfig{ActorID: f.actorID, AgentID: p.AgentID, ConversationID: p.ConversationID,
		TurnID: p.TurnID, AttemptID: p.AttemptID, Provider: record.Name, RuntimeProfileID: snapshot.RuntimeProfileId,
		ExecutionSelection: admission.ExecutionSelection, RuntimeBudget: snapshot.Budget}
	sqlDB, err := f.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.SetMaxOpenConns(1)
	sqlDB.SetMaxIdleConns(1)
	return f, turns, config
}
