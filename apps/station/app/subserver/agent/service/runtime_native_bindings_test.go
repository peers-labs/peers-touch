package service

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

const nativeSlotRecordA = "11111111-1111-4111-8111-111111111111"
const nativeSlotRecordB = "22222222-2222-4222-8222-222222222222"

func nativeSlotAdmission(provider, record string) *AdmissionSnapshot {
	admission := runtimeAuthorityAdmission(provider, "", 1)
	admission.RuntimeKind = model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT
	admission.RuntimeProfileID = modernChatAgentProfileID
	admission.ProviderRuntimeKind = providerRuntimeCLI
	admission.ProviderRecordID = record
	admission.ProviderAdapterVersion = "adapter-1"
	admission.ExecutionSelection = &model.ExecutionSelection{
		Kind: model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI, RecordId: record, TargetId: "default",
	}
	admission.Capabilities.Runtime.ExternalResume = true
	return admission
}

func nativeSlotTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db := openRuntimeAuthorityDB(t, t.Name())
	if err := db.AutoMigrate(&persistence.ExternalRuntimeResetCommand{}, &persistence.ToolCall{}); err != nil {
		t.Fatal(err)
	}
	seedRuntimeAuthorityRows(t, db, "turn-1", "attempt-1")
	return db
}

func prepareNativeSlotTurn(t *testing.T, db *gorm.DB, index int, admission *AdmissionSnapshot) *TurnConfig {
	t.Helper()
	turn, attempt := fmt.Sprintf("turn-%d", index), fmt.Sprintf("attempt-%d", index)
	if index != 1 {
		seedRuntimeAuthorityAttempt(t, db, turn, attempt)
	}
	selection, err := persistence.MarshalExecutionSelection(admission.ExecutionSelection)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", turn).Updates(map[string]any{
		"admission_payload_hash": "owned-admission", "admitted_provider_id": admission.ProviderID,
		"admitted_model_id": admission.ModelID, "admitted_selection_source": modelSelectionTopic,
		"admitted_execution_selection": selection,
	}).Error; err != nil {
		t.Fatal(err)
	}
	config := runtimeAuthorityConfig(turn, attempt)
	config.PrecreatedTurnID = turn
	config.Provider, config.Model = admission.ProviderID, admission.ModelID
	config.ExecutionSelection = cloneExecutionSelection(admission.ExecutionSelection)
	config.RuntimeBudget = cloneRuntimeBudget(admission.Budget)
	return config
}

func persistNativeSlotTurn(t *testing.T, db *gorm.DB, index int, admission *AdmissionSnapshot) (*TurnConfig, *model.RuntimeSnapshot) {
	t.Helper()
	config := prepareNativeSlotTurn(t, db, index, admission)
	if err := (&TurnService{}).persistRuntimeAuthority(context.Background(), config, admission,
		runtimeAuthorityReadiness(config, admission), 11); err != nil {
		t.Fatal(err)
	}
	attempt := readConnectionTestAttempt(t, db, config.AttemptID)
	snapshot, err := checkedAttemptRuntimeSnapshot(&attempt)
	if err != nil {
		t.Fatal(err)
	}
	return config, snapshot
}

func completeNativeSlotTurn(t *testing.T, db *gorm.DB, config *TurnConfig) {
	t.Helper()
	if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", config.TurnID).Update("status", "completed").Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&persistence.TurnAttempt{}).Where("id = ?", config.AttemptID).Update("status", "completed").Error; err != nil {
		t.Fatal(err)
	}
}

func attachNativeSlotSession(t *testing.T, db *gorm.DB, config *TurnConfig, id string) externalRuntimeBindingTuple {
	t.Helper()
	if err := (&TurnService{}).pinNativeExecutionLocation(context.Background(), config, nil); err != nil {
		t.Fatal(err)
	}
	external := NewExternalRuntimeService(db, &externalRuntimeManagerStub{available: true}, nil, nil)
	tuple := bindingTuple(loadExternalRuntimeBinding(t, db, config.ConversationID))
	if err := external.persistCreatedSession(context.Background(), ExternalRuntimeTurnRequest{
		ActorPTID: config.ActorID, AgentID: config.AgentID, ConversationID: config.ConversationID,
		TurnID: config.TurnID, AttemptID: config.AttemptID,
	}, tuple, id); err != nil {
		t.Fatal(err)
	}
	return tuple
}

func TestNativeBindingSlotsRestoreExactSessionThroughOtherCLIAndHTTP(t *testing.T) {
	db := nativeSlotTestDB(t)
	a, b := nativeSlotAdmission("cli-a", nativeSlotRecordA), nativeSlotAdmission("cli-b", nativeSlotRecordB)
	configA, _ := persistNativeSlotTurn(t, db, 1, a)
	oldTuple := attachNativeSlotSession(t, db, configA, "session-a")
	original := readConnectionTestAttempt(t, db, configA.AttemptID)
	homeA := loadExternalRuntimeBinding(t, db, configA.ConversationID).RuntimeHomeRef
	completeNativeSlotTurn(t, db, configA)

	configB, _ := persistNativeSlotTurn(t, db, 2, b)
	attachNativeSlotSession(t, db, configB, "session-b")
	completeNativeSlotTurn(t, db, configB)
	http := runtimeAuthorityAdmission("http", "http-model", 1)
	http.ExecutionSelection = &model.ExecutionSelection{
		Kind:     model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_MODEL,
		RecordId: "33333333-3333-4333-8333-333333333333", ModelId: "http-model",
	}
	configHTTP, _ := persistNativeSlotTurn(t, db, 3, http)
	direct := loadExternalRuntimeBinding(t, db, configA.ConversationID)
	if len(direct.NativeBindings) != 2 || direct.ExternalSessionId != "" || direct.ActiveNativeBindingKey != "" {
		t.Fatal("HTTP activation lost native slots or adopted their session")
	}
	completeNativeSlotTurn(t, db, configHTTP)
	resumedConfig, resumed := persistNativeSlotTurn(t, db, 4, a)
	resumedBinding := loadExternalRuntimeBinding(t, db, configA.ConversationID)
	if resumed.ExternalSessionId != "session-a" || resumed.ExternalSessionEpoch != 4 ||
		resumedBinding.RuntimeHomeRef != homeA || len(resumedBinding.NativeBindings) != 2 {
		t.Fatalf("A did not restore its original session/home in a new activation: %+v", resumedBinding)
	}
	beforeReplay := readConnectionTestAttempt(t, db, resumedConfig.AttemptID)
	if err := (&TurnService{}).persistRuntimeAuthority(context.Background(), resumedConfig, a,
		runtimeAuthorityReadiness(resumedConfig, a), 11); err != nil {
		t.Fatal("same-attempt replay failed", err)
	}
	if after := loadExternalRuntimeBinding(t, db, configA.ConversationID); after.ExternalSessionEpoch != 4 {
		t.Fatal("same-attempt replay activated another epoch")
	}
	afterReplay := readConnectionTestAttempt(t, db, resumedConfig.AttemptID)
	if !bytes.Equal(beforeReplay.RuntimeSnapshot, afterReplay.RuntimeSnapshot) {
		t.Fatal("same-attempt replay rewrote its snapshot")
	}
	external := NewExternalRuntimeService(db, &externalRuntimeManagerStub{available: true}, nil, nil)
	if err := external.persistCreatedSession(context.Background(), ExternalRuntimeTurnRequest{
		ActorPTID: configA.ActorID, ConversationID: configA.ConversationID, AttemptID: configA.AttemptID,
	}, oldTuple, "late-session"); err == nil {
		t.Fatal("old activation wrote into the resumed slot")
	}
	if err := external.persistBindingUnavailable(context.Background(), configA.ActorID, configA.ConversationID, oldTuple, "resume_unavailable"); err == nil {
		t.Fatal("old resume failure marked the current activation unavailable")
	}
	after := readConnectionTestAttempt(t, db, configA.AttemptID)
	if !bytes.Equal(original.RuntimeSnapshot, after.RuntimeSnapshot) || original.RuntimeSnapshotHash != after.RuntimeSnapshotHash {
		t.Fatal("switching rewrote historical attempt authority")
	}
}

func TestNativeBindingSlotsRejectUnadmittedSelectionAndCorruptSource(t *testing.T) {
	for _, failure := range []string{"admission", "source", "identity", "home", "resume"} {
		t.Run(failure, func(t *testing.T) {
			db := nativeSlotTestDB(t)
			a, b := nativeSlotAdmission("cli-a", nativeSlotRecordA), nativeSlotAdmission("cli-b", nativeSlotRecordB)
			configA, _ := persistNativeSlotTurn(t, db, 1, a)
			attachNativeSlotSession(t, db, configA, "session-a")
			completeNativeSlotTurn(t, db, configA)
			configB, _ := persistNativeSlotTurn(t, db, 2, b)
			completeNativeSlotTurn(t, db, configB)
			if failure == "source" {
				if err := db.Model(&persistence.TurnAttempt{}).Where("id = ?", configA.AttemptID).
					Update("runtime_snapshot_hash", "corrupt").Error; err != nil {
					t.Fatal(err)
				}
			}
			if failure == "resume" {
				a.Capabilities.Runtime.ExternalResume = false
			}
			if failure == "identity" || failure == "home" {
				binding := loadExternalRuntimeBinding(t, db, configA.ConversationID)
				keyA, _ := nativeBindingKey(newRuntimeSnapshot(a, "11", configA.ThinkingMode))
				slotA, slotB := nativeBindingSlot(binding, keyA), nativeBindingSlot(binding, binding.ActiveNativeBindingKey)
				if failure == "identity" {
					slotA.RuntimeSnapshot = proto.Clone(slotB.RuntimeSnapshot).(*model.RuntimeSnapshot)
					slotA.SourceAttemptId = slotB.SourceAttemptId
				} else {
					slotA.RuntimeHomeRef = slotB.RuntimeHomeRef
				}
				encoded, err := persistence.MarshalConversationRuntimeBinding(binding)
				if err != nil {
					t.Fatal(err)
				}
				if err := db.Model(&persistence.Conversation{}).Where("id = ?", configA.ConversationID).
					Update("runtime_binding", encoded).Error; err != nil {
					t.Fatal(err)
				}
			}
			config := prepareNativeSlotTurn(t, db, 3, a)
			if failure == "admission" {
				if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", config.TurnID).
					Update("admitted_execution_selection", []byte{0xff}).Error; err != nil {
					t.Fatal(err)
				}
			}
			original := loadExternalRuntimeBinding(t, db, config.ConversationID)
			if err := (&TurnService{}).persistRuntimeAuthority(context.Background(), config, a,
				runtimeAuthorityReadiness(config, a), 11); err == nil {
				t.Fatal("invalid slot activation was admitted")
			}
			if after := loadExternalRuntimeBinding(t, db, config.ConversationID); !proto.Equal(original, after) {
				t.Fatal("failed activation changed existing slots")
			}
			if rejected := readConnectionTestAttempt(t, db, config.AttemptID); len(rejected.RuntimeSnapshot) != 0 {
				t.Fatal("failed activation left partial attempt authority")
			}
		})
	}
}

func TestNativeBindingSlotsResetOnlyActiveSlotAndPreserveTaskHome(t *testing.T) {
	db := nativeSlotTestDB(t)
	a, b := nativeSlotAdmission("cli-a", nativeSlotRecordA), nativeSlotAdmission("cli-b", nativeSlotRecordB)
	configA, _ := persistNativeSlotTurn(t, db, 1, a)
	attachNativeSlotSession(t, db, configA, "session-a")
	completeNativeSlotTurn(t, db, configA)
	configB, _ := persistNativeSlotTurn(t, db, 2, b)
	attachNativeSlotSession(t, db, configB, "session-b")
	completeNativeSlotTurn(t, db, configB)
	binding := loadExternalRuntimeBinding(t, db, configA.ConversationID)
	keyA, _ := nativeBindingKey(newRuntimeSnapshot(a, "11", configA.ThinkingMode))
	originalA := proto.Clone(nativeBindingSlot(binding, keyA))
	var row persistence.Conversation
	if err := db.First(&row, "id = ?", configA.ConversationID).Error; err != nil {
		t.Fatal(err)
	}
	selection, err := persistence.MarshalExecutionSelection(b.ExecutionSelection)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&row).Update("execution_selection", selection).Error; err != nil {
		t.Fatal(err)
	}
	manager := &externalRuntimeManagerStub{available: true}
	external := NewExternalRuntimeService(db, manager, nil, nil)
	request := &model.ResetConversationRuntimeRequest{
		ConversationId: row.ID, ExpectedConversationVersion: row.Version,
		ClientIdempotencyKey: "chosen-reset", DestructiveConfirmed: true,
	}
	reset, err := external.ResetConversationRuntime(context.Background(), configA.ActorID, request)
	if err != nil {
		t.Fatal(err)
	}
	updated := reset.Conversation.RuntimeBinding
	if !proto.Equal(reset.Conversation.ExecutionSelection, b.ExecutionSelection) ||
		updated.ExternalSessionId != "" || updated.ExternalSessionEpoch != 3 ||
		updated.RuntimeHomeRef != binding.RuntimeHomeRef ||
		!proto.Equal(nativeBindingSlot(updated, keyA), originalA) {
		t.Fatal("reset changed another slot or discarded the selected task HOME")
	}
	if len(manager.cleanupCalls) != 1 || !manager.cleanupCalls[0].Native ||
		manager.cleanupCalls[0].Ephemeral || manager.cleanupCalls[0].SessionID != "session-b" {
		t.Fatal("reset did not clean the original selected native account state")
	}
	if replay, err := external.ResetConversationRuntime(context.Background(), configA.ActorID, request); err != nil ||
		!replay.Replayed || !proto.Equal(replay.Conversation.ExecutionSelection, b.ExecutionSelection) {
		t.Fatal("reset lost its exact replay", err)
	}
	configNext, next := persistNativeSlotTurn(t, db, 3, b)
	if next.ExternalSessionId != "" || next.ExternalSessionEpoch != 4 {
		t.Fatal("post-reset activation did not preserve the durable reset source")
	}
	completeNativeSlotTurn(t, db, configNext)
}

func TestNativeBindingSlotsResetInactiveSlotKeepsCurrentProjectionAndReplayIdentity(t *testing.T) {
	db := nativeSlotTestDB(t)
	a, b := nativeSlotAdmission("cli-a", nativeSlotRecordA), nativeSlotAdmission("cli-b", nativeSlotRecordB)
	configA, _ := persistNativeSlotTurn(t, db, 1, a)
	attachNativeSlotSession(t, db, configA, "session-a")
	completeNativeSlotTurn(t, db, configA)
	configB, _ := persistNativeSlotTurn(t, db, 2, b)
	attachNativeSlotSession(t, db, configB, "session-b")
	completeNativeSlotTurn(t, db, configB)
	binding := loadExternalRuntimeBinding(t, db, configA.ConversationID)
	keyA, _ := nativeBindingKey(newRuntimeSnapshot(a, "11", configA.ThinkingMode))
	originalB := proto.Clone(nativeBindingSlot(binding, binding.ActiveNativeBindingKey))
	var row persistence.Conversation
	if err := db.First(&row, "id = ?", configA.ConversationID).Error; err != nil {
		t.Fatal(err)
	}
	manager := &externalRuntimeManagerStub{available: true}
	external := NewExternalRuntimeService(db, manager, nil, nil)
	request := &model.ResetConversationRuntimeRequest{
		ConversationId: row.ID, ExpectedConversationVersion: row.Version,
		ClientIdempotencyKey: "inactive-reset", DestructiveConfirmed: true, NativeBindingKey: keyA,
	}
	reset, err := external.ResetConversationRuntime(context.Background(), configA.ActorID, request)
	if err != nil {
		t.Fatal(err)
	}
	updated := reset.Conversation.RuntimeBinding
	if updated.ActiveNativeBindingKey != binding.ActiveNativeBindingKey ||
		updated.ExternalSessionId != binding.ExternalSessionId ||
		!proto.Equal(nativeBindingSlot(updated, binding.ActiveNativeBindingKey), originalB) ||
		nativeBindingSlot(updated, keyA).RuntimeSnapshot.ExternalSessionId != "" ||
		len(manager.cleanupCalls) != 1 || manager.cleanupCalls[0].SessionID != "session-a" {
		t.Fatal("inactive reset changed the selected runtime or cleaned another slot")
	}
	conflicting := proto.Clone(request).(*model.ResetConversationRuntimeRequest)
	conflicting.NativeBindingKey = binding.ActiveNativeBindingKey
	if _, err := external.ResetConversationRuntime(context.Background(), configA.ActorID, conflicting); err == nil {
		t.Fatal("same idempotency key reset another slot")
	}
	second := proto.Clone(request).(*model.ResetConversationRuntimeRequest)
	second.ClientIdempotencyKey = "inactive-reset-again"
	second.ExpectedConversationVersion = reset.Conversation.Version
	if _, err := external.ResetConversationRuntime(context.Background(), configA.ActorID, second); err != nil {
		t.Fatal("second reset before the next Turn failed", err)
	}
	configNext, resumed := persistNativeSlotTurn(t, db, 3, a)
	if resumed.ExternalSessionId != "" || resumed.ExternalSessionEpoch != 5 {
		t.Fatal("inactive reset's durable source did not permit a fresh activation")
	}
	completeNativeSlotTurn(t, db, configNext)
}

func TestNativeBindingSlotsSessionReceiptReplaysOnlyOriginalAttempt(t *testing.T) {
	db := nativeSlotTestDB(t)
	a := nativeSlotAdmission("cli-a", nativeSlotRecordA)
	config, _ := persistNativeSlotTurn(t, db, 1, a)
	tuple := attachNativeSlotSession(t, db, config, "session-a")
	external := NewExternalRuntimeService(db, &externalRuntimeManagerStub{available: true}, nil, nil)
	request := ExternalRuntimeTurnRequest{
		ActorPTID: config.ActorID, AgentID: config.AgentID, ConversationID: config.ConversationID,
		TurnID: config.TurnID, AttemptID: config.AttemptID,
	}
	before := readConnectionTestAttempt(t, db, config.AttemptID)
	if err := external.persistCreatedSession(context.Background(), request, tuple, "session-a"); err != nil {
		t.Fatal("original repeated session receipt was rejected", err)
	}
	request.AttemptID = "foreign-attempt"
	if err := external.persistCreatedSession(context.Background(), request, tuple, "session-a"); err == nil {
		t.Fatal("matching session ID authorized a foreign attempt receipt")
	}
	if after := readConnectionTestAttempt(t, db, config.AttemptID); !bytes.Equal(before.RuntimeSnapshot, after.RuntimeSnapshot) {
		t.Fatal("repeated receipt rewrote original attempt")
	}
}

func TestNativeBindingSlotsRebindRetainsNativeHistory(t *testing.T) {
	db := nativeSlotTestDB(t)
	a := nativeSlotAdmission("cli-a", nativeSlotRecordA)
	configA, _ := persistNativeSlotTurn(t, db, 1, a)
	attachNativeSlotSession(t, db, configA, "session-a")
	completeNativeSlotTurn(t, db, configA)
	configHTTP, _ := persistNativeSlotTurn(t, db, 2, runtimeAuthorityAdmission("http", "http-model", 1))
	completeNativeSlotTurn(t, db, configHTTP)
	var row persistence.Conversation
	if err := db.First(&row, "id = ?", configA.ConversationID).Error; err != nil {
		t.Fatal(err)
	}
	before := loadExternalRuntimeBinding(t, db, row.ID)
	rebound, err := NewConversationService().RebindConversationRuntime(context.Background(), configA.ActorID, row.ID, row.Version)
	if err != nil {
		t.Fatal(err)
	}
	after := rebound.Conversation.RuntimeBinding
	if after == nil || after.RuntimeKind != model.RuntimeKind_RUNTIME_KIND_UNSPECIFIED ||
		len(after.NativeBindings) != 1 || !proto.Equal(after.NativeBindings[0], before.NativeBindings[0]) {
		t.Fatal("direct-model rebind lost native binding resources")
	}
	configNext, resumed := persistNativeSlotTurn(t, db, 3, a)
	if resumed.ExternalSessionId != "session-a" || resumed.ExternalSessionEpoch != 3 {
		t.Fatal("rebind could not recover original native session")
	}
	completeNativeSlotTurn(t, db, configNext)
}

func TestNativeBindingSlotsModelChangeKeepsSlotAndConfigurationChangeInvalidatesOldSlot(t *testing.T) {
	db := nativeSlotTestDB(t)
	a := nativeSlotAdmission("cli-a", nativeSlotRecordA)
	configA, _ := persistNativeSlotTurn(t, db, 1, a)
	attachNativeSlotSession(t, db, configA, "session-a")
	home := loadExternalRuntimeBinding(t, db, configA.ConversationID).RuntimeHomeRef
	completeNativeSlotTurn(t, db, configA)
	next := *a
	next.ExecutionSelection = cloneExecutionSelection(a.ExecutionSelection)
	next.ExecutionSelection.ModelId, next.ModelID = "native-model", "native-model"
	configNext, snapshot := persistNativeSlotTurn(t, db, 2, &next)
	binding := loadExternalRuntimeBinding(t, db, configA.ConversationID)
	if len(binding.NativeBindings) != 1 || binding.RuntimeHomeRef != home || snapshot.ExternalSessionId != "session-a" {
		t.Fatal("native model option created another slot or discarded original task HOME")
	}
	completeNativeSlotTurn(t, db, configNext)
	next.ProviderConfigVersion = "8"
	configUpdated, updated := persistNativeSlotTurn(t, db, 3, &next)
	binding = loadExternalRuntimeBinding(t, db, configA.ConversationID)
	if len(binding.NativeBindings) != 2 || updated.ExternalSessionId != "" || binding.RuntimeHomeRef == home {
		t.Fatal("changed native configuration reused old session authority")
	}
	for _, slot := range binding.NativeBindings {
		if slot.RuntimeSnapshot.ProviderConfigVersion == "7" &&
			(slot.State != model.ExternalRuntimeBindingState_EXTERNAL_RUNTIME_BINDING_STATE_RESUME_UNAVAILABLE ||
				slot.LastErrorCode != "NATIVE_CONFIGURATION_CHANGED") {
			t.Fatal("old configuration slot was not explicitly invalidated")
		}
	}
	completeNativeSlotTurn(t, db, configUpdated)
}

func TestNativeBindingSlotsDeletionCleansAllSlotsWhileHTTPSelectedAndRetries(t *testing.T) {
	db := nativeSlotTestDB(t)
	a, b := nativeSlotAdmission("cli-a", nativeSlotRecordA), nativeSlotAdmission("cli-b", nativeSlotRecordB)
	configA, _ := persistNativeSlotTurn(t, db, 1, a)
	attachNativeSlotSession(t, db, configA, "session-a")
	completeNativeSlotTurn(t, db, configA)
	configB, _ := persistNativeSlotTurn(t, db, 2, b)
	attachNativeSlotSession(t, db, configB, "session-b")
	completeNativeSlotTurn(t, db, configB)
	http := runtimeAuthorityAdmission("http", "http-model", 1)
	configHTTP, _ := persistNativeSlotTurn(t, db, 3, http)
	completeNativeSlotTurn(t, db, configHTTP)
	var row persistence.Conversation
	if err := db.First(&row, "id = ?", configA.ConversationID).Error; err != nil {
		t.Fatal(err)
	}
	original := loadExternalRuntimeBinding(t, db, row.ID)
	calls := map[string]int{}
	fail := true
	manager := &externalRuntimeManagerStub{available: true}
	manager.cleanup = func(_ context.Context, request externalruntime.CleanupRequest) error {
		calls[request.RuntimeHomeRef]++
		if !request.Native || !request.Ephemeral {
			t.Fatal("deletion did not release the original native execution HOME")
		}
		if len(calls) == 2 && fail {
			return errors.New("second slot cleanup failed")
		}
		return nil
	}
	external := NewExternalRuntimeService(db, manager, nil, nil)
	targets := []ConversationDeletionTarget{{ConversationID: row.ID, ExpectedVersion: row.Version}}
	conversations := NewConversationService()
	if err := conversations.DeleteConversations(context.Background(), configA.ActorID, targets, external); err == nil {
		t.Fatal("partially cleaned native slots committed deletion")
	}
	for _, slot := range loadExternalRuntimeBinding(t, db, row.ID).NativeBindings {
		if slot.State != model.ExternalRuntimeBindingState_EXTERNAL_RUNTIME_BINDING_STATE_CLEANUP_FAILED {
			t.Fatal("partial deletion lost a native slot fence")
		}
	}
	if err := rejectNativeBindingDeletionFenceTx(db, row.ID); err == nil {
		t.Fatal("HTTP-selected deletion did not fence later activation")
	}
	if err := external.RecoverPendingResets(context.Background()); err != nil {
		t.Fatal(err)
	}
	fail = false
	if err := conversations.DeleteConversations(context.Background(), configA.ActorID, targets, external); err != nil {
		t.Fatal("native all-slot deletion retry failed", err)
	}
	total := 0
	for _, slot := range original.NativeBindings {
		total += calls[slot.RuntimeHomeRef]
	}
	if len(calls) != 2 || total != 3 {
		t.Fatalf("retry lost a slot or repeated completed cleanup: %v", calls)
	}
	if err := db.First(&row, "id = ?", row.ID).Error; err != nil || row.Status != "deleted" {
		t.Fatal("all-slot deletion did not commit", err)
	}
}

func TestMigrateNativeRuntimeBindingsImportsOnlyOriginalSourceAndHome(t *testing.T) {
	for _, scenario := range []string{"proven", "corrupt", "foreign-home", "foreign-agent"} {
		t.Run(scenario, func(t *testing.T) {
			db := nativeSlotTestDB(t)
			admission := nativeSlotAdmission("cli-a", nativeSlotRecordA)
			config, _ := persistNativeSlotTurn(t, db, 1, admission)
			attachNativeSlotSession(t, db, config, "original-session")
			completeNativeSlotTurn(t, db, config)
			legacy := loadExternalRuntimeBinding(t, db, config.ConversationID)
			legacy.NativeBindings, legacy.ActiveNativeBindingKey = nil, ""
			switch scenario {
			case "corrupt":
				if err := db.Model(&persistence.TurnAttempt{}).Where("id = ?", config.AttemptID).
					Update("runtime_snapshot_hash", "corrupt").Error; err != nil {
					t.Fatal(err)
				}
			case "foreign-home":
				legacy.RuntimeHomeRef = "another-actors-home"
			case "foreign-agent":
				if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", config.TurnID).
					Update("agent_id", "foreign-agent").Error; err != nil {
					t.Fatal(err)
				}
			}
			encoded, err := persistence.MarshalConversationRuntimeBinding(legacy)
			if err != nil {
				t.Fatal(err)
			}
			if err := db.Model(&persistence.Conversation{}).Where("id = ?", config.ConversationID).
				Update("runtime_binding", encoded).Error; err != nil {
				t.Fatal(err)
			}
			before := readConnectionTestAttempt(t, db, config.AttemptID)
			if err := MigrateNativeRuntimeBindings(db); err != nil {
				t.Fatal(err)
			}
			migrated := loadExternalRuntimeBinding(t, db, config.ConversationID)
			if migrated.RuntimeHomeRef != legacy.RuntimeHomeRef || migrated.ExternalSessionId != legacy.ExternalSessionId ||
				!proto.Equal(migrated.ExecutionSelection, legacy.ExecutionSelection) {
				t.Fatal("migration rewrote the original singleton identity or files")
			}
			if scenario == "proven" {
				if len(migrated.NativeBindings) != 1 || migrated.NativeBindings[0].SourceAttemptId != config.AttemptID {
					t.Fatal("proven singleton did not become its original native slot")
				}
			} else if len(migrated.NativeBindings) != 0 ||
				migrated.State != model.ExternalRuntimeBindingState_EXTERNAL_RUNTIME_BINDING_STATE_RESUME_UNAVAILABLE ||
				migrated.LastErrorCode != nativeLegacySourceUnavailable {
				t.Fatal("unprovable singleton was not retained with explicit restore refusal")
			}
			if err := MigrateNativeRuntimeBindings(db); err != nil {
				t.Fatal(err)
			}
			if !proto.Equal(migrated, loadExternalRuntimeBinding(t, db, config.ConversationID)) {
				t.Fatal("repeated migration changed its prior result")
			}
			after := readConnectionTestAttempt(t, db, config.AttemptID)
			if !bytes.Equal(before.RuntimeSnapshot, after.RuntimeSnapshot) || before.RuntimeSnapshotHash != after.RuntimeSnapshotHash {
				t.Fatal("native binding migration rewrote historical attempt evidence")
			}
			if scenario != "proven" {
				var row persistence.Conversation
				if err := db.First(&row, "id = ?", config.ConversationID).Error; err != nil {
					t.Fatal(err)
				}
				manager := &externalRuntimeManagerStub{available: true}
				external := NewExternalRuntimeService(db, manager, nil, nil)
				if _, err := external.ResetConversationRuntime(context.Background(), config.ActorID,
					&model.ResetConversationRuntimeRequest{ConversationId: row.ID,
						ExpectedConversationVersion: row.Version, ClientIdempotencyKey: "unprovable-reset",
						DestructiveConfirmed: true}); err == nil {
					t.Fatal("unprovable binding authorized guessed reset cleanup")
				}
				if err := NewConversationService().DeleteConversations(context.Background(), config.ActorID,
					[]ConversationDeletionTarget{{ConversationID: row.ID, ExpectedVersion: row.Version}}, external); err == nil {
					t.Fatal("unprovable binding authorized guessed deletion cleanup")
				}
				if len(manager.cleanupCalls) != 0 || !proto.Equal(migrated, loadExternalRuntimeBinding(t, db, row.ID)) {
					t.Fatal("refused cleanup changed unprovable identity or touched its files")
				}
			}
		})
	}
}
