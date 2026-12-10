package service

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

// Builds a separate executable using only the public SDK, then uses the normal
// installation, configuration, Turn, binding and Artifact owners.
func nativePluginArtifactFixture(t *testing.T) (toolDispatchFixture, *TurnService, *TurnConfig,
	ExternalRuntimeTurnRequest, *nativeArtifactTestStorage, string,
) {
	t.Helper()
	// WAL keeps original approval/authority reads available. Acquire SQLite's
	// write reservation at transaction start: a deferred read snapshot cannot
	// safely promote to a writer after a concurrent approval poll commits.
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "native-plugin.db")+
		"?_journal_mode=WAL&_busy_timeout=5000&_txlock=immediate"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	connection, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { connection.Close() })
	if err := db.AutoMigrate(&persistence.Agent{}, &persistence.AgentMessage{}, &persistence.TurnQueueEntry{}); err != nil {
		t.Fatal(err)
	}
	migrateActorSessionLiveness(t, db)
	injectOrchestrationServiceTestStore(t, db)
	f := newToolDispatchFixtureWithDB(t, db)
	if err := f.db.AutoMigrate(&persistence.AgentProvider{}, &persistence.AgentModel{}, &persistence.Credential{},
		&persistence.TurnArtifact{}); err != nil {
		t.Fatal(err)
	}
	plugin, err := LoadProviderPlugin(context.Background(), ProviderPluginConfig{
		Kind: "runtime", PluginID: "native-review-test", Version: "1", ExecPath: buildNativeReviewProvider(t),
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { plugin.Close(context.Background()) })
	providers := NewProviderConfigService()
	record, err := providers.Create(context.Background(), ProviderCreateRequest{ActorPTID: f.actorID, ProviderID: plugin.id})
	if err != nil {
		t.Fatal(err)
	}
	resolver := NewRuntimeAdmissionResolver(providers, NewModelConfigService())
	admission, err := resolver.Resolve(context.Background(), f.actorID, record.Name, "")
	if err != nil {
		t.Fatal(err)
	}
	snapshot := newRuntimeSnapshot(admission, "1", "disabled")
	proposal := ToolBatchProposal{ActorID: f.actorID, AgentID: "agent-native", ConversationID: "conversation-native",
		TurnID: "turn-native", AttemptID: "attempt-native", Provider: record.Name}
	f.seedTurnAuthority(t, proposal)
	f.db.Model(&persistence.AgentTurn{}).Where("id = ?", proposal.TurnID).Update("status", "running")
	f.db.Model(&persistence.TurnAttempt{}).Where("id = ?", proposal.AttemptID).Update("status", "running")
	binding, err := newConversationRuntimeBinding(snapshot, f.actorID, proposal.ConversationID, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	bindingBody, _ := persistence.MarshalConversationRuntimeBinding(binding)
	snapshotBody, _ := persistence.MarshalRuntimeSnapshot(snapshot)
	digest, _ := runtimeSnapshotHash(snapshot)
	if err := f.db.Model(&persistence.Conversation{}).Where("id = ?", proposal.ConversationID).
		Update("runtime_binding", bindingBody).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.Model(&persistence.TurnAttempt{}).Where("id = ?", proposal.AttemptID).
		Updates(map[string]any{"runtime_snapshot": snapshotBody, "runtime_snapshot_hash": digest}).Error; err != nil {
		t.Fatal(err)
	}
	external := NewExternalRuntimeService(f.db, nil, nil, nil)
	executor := cli.NewExecutor()
	executor.RuntimeBaseDir = t.TempDir()
	external.SetCLIExecutor(executor, resolver)
	request := ExternalRuntimeTurnRequest{ActorPTID: f.actorID, AgentID: proposal.AgentID,
		ConversationID: proposal.ConversationID, TurnID: proposal.TurnID, AttemptID: proposal.AttemptID,
		RuntimeProfileID: modernChatAgentProfileID, Snapshot: snapshot}
	bindNativeTestLocation(t, f.db, request)
	turns := &TurnService{admissionResolver: resolver, externalRuntime: external, convService: NewConversationService()}
	turns.SetToolDispatch(f.service)
	config := &TurnConfig{ActorID: f.actorID, AgentID: proposal.AgentID, ConversationID: proposal.ConversationID,
		TurnID: proposal.TurnID, AttemptID: proposal.AttemptID, Provider: record.Name,
		ExecutionSelection: admission.ExecutionSelection, RuntimeBudget: snapshot.Budget, RuntimeProfileID: snapshot.RuntimeProfileId}
	storage := &nativeArtifactTestStorage{metas: map[string]*ossmodel.FileMeta{}, files: map[string][]byte{}}
	turns.SetNativeArtifactStorageResolver(func() NativeArtifactStorage { return storage })
	home := filepath.Join(executor.RuntimeBaseDir, "native-runtimes", binding.RuntimeHomeRef)
	return f, turns, config, request, storage, home
}

func TestRuntimePluginOriginalOutputAndLateReadUseSameArtifactOwner(t *testing.T) {
	for _, late := range []bool{false, true} {
		t.Run(map[bool]string{false: "immediate", true: "late"}[late], func(t *testing.T) {
			defer setupTestCatalog()()
			f, turns, config, request, storage, home := nativePluginArtifactFixture(t)
			request.UserInput = "native-output"
			if late {
				request.UserInput = "native-output-late"
			}
			out, err := turns.externalRuntime.ExecuteTurn(context.Background(), request,
				func(ctx context.Context, delta externalruntime.Delta) error {
					if delta.Activity != nil && delta.Activity.NativeItem != nil && len(delta.Activity.NativeItem.Outputs) != 0 {
						return turns.persistNativeArtifacts(ctx, config, delta.Activity)
					}
					return nil
				})
			if err != nil || out == nil {
				t.Fatal("independent plugin did not produce its original activity", out, err)
			}
			var event persistence.TurnEvent
			if err := f.db.First(&event, "turn_id = ? AND event_type = ?", config.TurnID, "external_activity").Error; err != nil {
				t.Fatal(err)
			}
			initial := event.Payload
			if late {
				if storage.saves != 0 {
					t.Fatal("missing native output created an empty artifact")
				}
				if err := os.WriteFile(filepath.Join(home, "result.md"), []byte("# independent original\n"), 0600); err != nil {
					t.Fatal(err)
				}
				for _, row := range []any{&persistence.AgentTurn{}, &persistence.TurnAttempt{}} {
					id := config.TurnID
					if _, ok := row.(*persistence.TurnAttempt); ok {
						id = config.AttemptID
					}
					if err := f.db.Model(row).Where("id = ?", id).
						Updates(map[string]any{"status": "completed", "ended_at": time.Now().UTC()}).Error; err != nil {
						t.Fatal(err)
					}
				}
				retry := &model.RetryNativeArtifactCaptureRequest{ConversationId: config.ConversationID,
					TurnId: config.TurnID, AttemptId: config.AttemptID, OriginalEventSeq: uint64(event.EventSeq)}
				for repeat := 0; repeat < 2; repeat++ {
					result, err := turns.RetryNativeArtifactCapture(context.Background(), config.ActorID, retry)
					if err != nil || result.Pending || len(result.Artifacts) != 1 {
						t.Fatal("independent late output read failed", result, err)
					}
				}
				if err := f.db.First(&event, "turn_id = ? AND event_seq = ?", config.TurnID, event.EventSeq).Error; err != nil ||
					event.Payload != initial {
					t.Fatal("late output read rewrote its original failed observation", err)
				}
			}
			var row persistence.TurnArtifact
			if err := f.db.First(&row, "turn_id = ?", config.TurnID).Error; err != nil || storage.saves != 1 {
				t.Fatal("output did not enter the original artifact owner exactly once", err, storage.saves)
			}
			artifact := turnArtifactToProto(&row)
			if _, err := resolveNativeArtifactSourceTx(f.db, config.ActorID, config.ConversationID, artifact); err != nil ||
				!bytes.Equal(storage.files[artifact.Locator.StationObjectRef], []byte("# independent original\n")) {
				t.Fatal("original plugin bytes or source were lost", err)
			}
			marker, err := os.ReadFile(filepath.Join(home, "execution-marker"))
			if err != nil || string(marker) != config.AttemptID+"\n" {
				t.Fatal("output read replaced its original native execution", err)
			}
			var observed TurnEvent
			var activity externalruntime.Activity
			if json.Unmarshal([]byte(initial), &observed) != nil || json.Unmarshal([]byte(observed.Result), &activity) != nil ||
				bytes.Contains(activity.NativeItem.Params, []byte("# independent original")) {
				t.Fatal("output activity became another body store")
			}
			for _, table := range []any{&persistence.ToolCall{}, &persistence.ToolDispatchOutbox{}, &persistence.ToolContinuation{}} {
				var count int64
				if err := f.db.Model(table).Count(&count).Error; err != nil || count != 0 {
					t.Fatal("native output reader created another execution", count, err)
				}
			}
		})
	}
}

func TestRuntimePluginNativeApprovalUsesOriginalDecisionAndDoesNotDispatch(t *testing.T) {
	for _, allowed := range []bool{true, false} {
		t.Run(map[bool]string{true: "allow", false: "deny"}[allowed], func(t *testing.T) {
			defer setupTestCatalog()()
			f, turns, config, request, _, home := nativePluginArtifactFixture(t)
			request.UserInput = "native-approval"
			request.ApprovalDispatch = func(ctx context.Context, approval cli.NativeApprovalRequest) (bool, error) {
				return turns.dispatchExternalRuntimeApproval(ctx, config, approval)
			}
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			done := make(chan error, 1)
			go func() {
				_, err := turns.externalRuntime.ExecuteTurn(ctx, request, func(ctx context.Context, delta externalruntime.Delta) error {
					if delta.Activity != nil && delta.Activity.NativeItem != nil {
						return turns.persistNativeItemResult(ctx, config, delta.Activity.NativeItem)
					}
					return nil
				})
				done <- err
			}()
			call := awaitNativeApprovalRecord(t, f)
			if call.ExecutionOwner != persistence.ToolOwnerNativeAgent || call.ExecutionAttemptCount != 0 ||
				call.SchemaVersion != "runtime-v1" {
				t.Fatal("SDK approval did not enter its original decision owner")
			}
			var approval cli.NativeApprovalRequest
			if json.Unmarshal(call.BoundedArguments, &approval) != nil || approval.Kind != "command_execution" ||
				string(approval.ID) != "9007199254740993" || string(approval.Params) != "{  \"nativeCommand\": \"write marker\" }" {
				t.Fatal("SDK approval lost its original vendor bytes")
			}
			if _, err := os.Stat(filepath.Join(home, "approved-marker")); !os.IsNotExist(err) {
				t.Fatal("native command executed before its original decision", err)
			}
			decision := &model.SubmitToolApprovalDecisionRequest{
				ToolCallId: call.ToolCallID, ApprovalId: call.ApprovalID, DecisionId: "native-plugin-decision",
				Approved: allowed, IdempotencyKey: "native-plugin-decision", ExpectedRevision: call.DecisionRevision,
			}
			decision.PayloadHash = decisionPayloadHash(decision)
			if _, err := f.service.SubmitDecision(context.Background(), f.actorID, decision); err != nil {
				t.Fatal(err)
			}
			if err := <-done; err != nil {
				t.Fatal("independent native approval did not complete", err)
			}
			_, markerErr := os.Stat(filepath.Join(home, "approved-marker"))
			if (allowed && markerErr != nil) || (!allowed && !os.IsNotExist(markerErr)) {
				t.Fatal("native action ignored the original approval result", markerErr)
			}
			var stored persistence.ToolCall
			if err := f.db.First(&stored, "id = ?", call.ID).Error; err != nil {
				t.Fatal(err)
			}
			if stored.ExecutionAttemptCount != 0 ||
				(allowed && stored.Status != persistence.ToolCallStatusUnknownSideEffect) ||
				(!allowed && stored.Approved) {
				t.Fatal("SDK parent observation fabricated execution or callback success", stored.Status)
			}
			for _, table := range []any{&persistence.ToolDispatchOutbox{}, &persistence.ToolContinuation{}} {
				var count int64
				if err := f.db.Model(table).Count(&count).Error; err != nil || count != 0 {
					t.Fatal("native approval created another execution", count, err)
				}
			}
		})
	}
}
