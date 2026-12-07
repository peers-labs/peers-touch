package service

import (
	"bytes"
	"context"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

// Older execution fixtures seed the original runtime snapshot directly.
// Activate its existing Conversation slot, then use the production Turn
// location owner rather than constructing a successful location receipt.
func bindNativeTestLocation(t *testing.T, db *gorm.DB, request ExternalRuntimeTurnRequest) {
	t.Helper()
	binding := loadExternalRuntimeBinding(t, db, request.ConversationID)
	if binding.GetActiveNativeBindingKey() == "" {
		if err := installNativeBindingSnapshot(binding, request.Snapshot, request.AttemptID); err != nil {
			t.Fatal(err)
		}
		body, err := persistence.MarshalConversationRuntimeBinding(binding)
		if err != nil {
			t.Fatal(err)
		}
		if err := db.Model(&persistence.Conversation{}).Where("id = ?", request.ConversationID).
			Update("runtime_binding", body).Error; err != nil {
			t.Fatal(err)
		}
	}
	config := &TurnConfig{ActorID: request.ActorPTID, AgentID: request.AgentID,
		ConversationID: request.ConversationID, TurnID: request.TurnID, AttemptID: request.AttemptID,
		ExecutionSelection: request.Snapshot.GetExecutionSelection()}
	if err := (&TurnService{}).pinNativeExecutionLocation(context.Background(), config, request.Workspace); err != nil {
		t.Fatal(err)
	}
}

func nativeTestDeviceLocation(device, root string) *externalruntime.WorkspaceExecution {
	return &externalruntime.WorkspaceExecution{
		Placement: &model.ExecutionPlacement{Target: model.ExecutionTarget_EXECUTION_TARGET_DESKTOP_DEVICE},
		Lease:     &model.ClientCapabilityLease{DeviceId: device},
		Resources: []*model.ClientResourceRef{{DeviceId: device, IntegrityHash: root}},
	}
}

func nativeTestSandboxLocation(ref string) *externalruntime.WorkspaceExecution {
	return &externalruntime.WorkspaceExecution{Placement: &model.ExecutionPlacement{
		Target: model.ExecutionTarget_EXECUTION_TARGET_WORKSPACE_SANDBOX, SandboxRef: ref, WorkspaceRoot: "/workspace",
	}}
}

func TestNativeLocationUnconfirmedCleanupRetainsBindingAndRefusesDestructiveReset(t *testing.T) {
	db := nativeSlotTestDB(t)
	config, _ := persistNativeSlotTurn(t, db, 1, nativeSlotAdmission("cli-a", nativeSlotRecordA))
	attachNativeSlotSession(t, db, config, "original-session")
	tuple := bindingTuple(loadExternalRuntimeBinding(t, db, config.ConversationID))
	completeNativeSlotTurn(t, db, config)
	manager := &externalRuntimeManagerStub{available: true}
	external := NewExternalRuntimeService(db, manager, nil, nil)
	if err := external.persistBindingUnavailable(context.Background(), config.ActorID,
		config.ConversationID, tuple, nativeCleanupUnconfirmed); err != nil {
		t.Fatal(err)
	}
	binding := loadExternalRuntimeBinding(t, db, config.ConversationID)
	if binding.LastErrorCode != nativeCleanupUnconfirmed || binding.ExternalSessionId != "original-session" ||
		binding.State != model.ExternalRuntimeBindingState_EXTERNAL_RUNTIME_BINDING_STATE_RESUME_UNAVAILABLE {
		t.Fatal("unknown cleanup left resumable state or discarded the original session")
	}
	var row persistence.Conversation
	if err := db.First(&row, "id = ?", config.ConversationID).Error; err != nil {
		t.Fatal(err)
	}
	_, err := external.ResetConversationRuntime(context.Background(), config.ActorID,
		&model.ResetConversationRuntimeRequest{ConversationId: row.ID, ExpectedConversationVersion: row.Version,
			ClientIdempotencyKey: "unknown-cleanup-reset", DestructiveConfirmed: true})
	if err == nil || len(manager.cleanupCalls) != 0 {
		t.Fatal("unknown live native work was admitted for state deletion")
	}
}

func TestNativeLocationResetFreezesInactiveOriginalAllocationAndRejectsMissingLocation(t *testing.T) {
	db := nativeSlotTestDB(t)
	configA, snapshotA := persistNativeSlotTurn(t, db, 1, nativeSlotAdmission("cli-a", nativeSlotRecordA))
	workspace := nativeTestSandboxLocation("original-sandbox")
	request := ExternalRuntimeTurnRequest{ActorPTID: configA.ActorID, AgentID: configA.AgentID,
		ConversationID: configA.ConversationID, TurnID: configA.TurnID, AttemptID: configA.AttemptID,
		Snapshot: snapshotA, Workspace: workspace}
	bindNativeTestLocation(t, db, request)
	external := NewExternalRuntimeService(db, &externalRuntimeManagerStub{available: true}, nil, nil)
	tuple := bindingTuple(loadExternalRuntimeBinding(t, db, configA.ConversationID))
	if err := external.persistCreatedSession(context.Background(), request, tuple, "sandbox-session"); err != nil {
		t.Fatal(err)
	}
	completeNativeSlotTurn(t, db, configA)
	configB, _ := persistNativeSlotTurn(t, db, 2, nativeSlotAdmission("cli-b", nativeSlotRecordB))
	attachNativeSlotSession(t, db, configB, "station-session")
	completeNativeSlotTurn(t, db, configB)
	container := loadExternalRuntimeBinding(t, db, configA.ConversationID)
	var row persistence.Conversation
	if err := db.First(&row, "id = ?", configA.ConversationID).Error; err != nil {
		t.Fatal(err)
	}
	keyA, _ := nativeBindingKey(snapshotA)
	resetRequest := &model.ResetConversationRuntimeRequest{ConversationId: row.ID,
		ExpectedConversationVersion: row.Version, ClientIdempotencyKey: "original-location-reset",
		DestructiveConfirmed: true, NativeBindingKey: keyA}
	command, _, err := external.prepareReset(context.Background(), configA.ActorID, resetRequest)
	if err != nil {
		t.Fatal(err)
	}
	location, err := resetCommandNativeLocation(command)
	if err != nil || location.GetSandboxRef() != "original-sandbox" || command.AgentID != configA.AgentID {
		t.Fatal("inactive reset did not freeze its original actual allocation", err)
	}
	current := loadExternalRuntimeBinding(t, db, configA.ConversationID)
	if current.ActiveNativeBindingKey != container.ActiveNativeBindingKey || current.ExternalSessionId != "station-session" {
		t.Fatal("inactive reset changed the current CLI's identity")
	}
	originalBytes, originalHash := command.NativeExecutionLocation, command.NativeExecutionLocationHash
	for _, failure := range []string{"missing", "hash", "agent"} {
		copy := *command
		switch failure {
		case "missing":
			copy.NativeExecutionLocation, copy.NativeExecutionLocationHash = nil, ""
		case "hash":
			copy.NativeExecutionLocationHash = "corrupt"
		case "agent":
			copy.AgentID = "foreign-agent"
		}
		err := db.Transaction(func(tx *gorm.DB) error {
			_, _, _, err := loadResetBindingForUpdate(tx, &copy)
			return err
		})
		if err == nil {
			t.Fatal("reset lost location provenance and could fall back to Station", failure)
		}
	}
	command.NativeExecutionLocation, command.NativeExecutionLocationHash = originalBytes, originalHash
	manager := &externalRuntimeManagerStub{available: true}
	external.manager = manager
	if err := external.cleanupResetCommand(context.Background(), command); err != nil {
		t.Fatal(err)
	}
	if len(manager.cleanupCalls) != 1 || !proto.Equal(manager.cleanupCalls[0].Location, location) ||
		manager.cleanupCalls[0].ActorPTID != configA.ActorID || manager.cleanupCalls[0].AgentID != configA.AgentID {
		t.Fatal("cleanup did not consume the frozen original location")
	}
}

func TestNativeLocationRetainsOriginalDeviceAcrossActivationAndLeaseRenewal(t *testing.T) {
	db := nativeSlotTestDB(t)
	a, b := nativeSlotAdmission("cli-a", nativeSlotRecordA), nativeSlotAdmission("cli-b", nativeSlotRecordB)
	configA, snapshotA := persistNativeSlotTurn(t, db, 1, a)
	location := nativeTestDeviceLocation("device-a", "original-root-digest")
	request := ExternalRuntimeTurnRequest{ActorPTID: configA.ActorID, AgentID: configA.AgentID,
		ConversationID: configA.ConversationID, TurnID: configA.TurnID, AttemptID: configA.AttemptID,
		Snapshot: snapshotA, Workspace: location}
	bindNativeTestLocation(t, db, request)
	external := NewExternalRuntimeService(db, &externalRuntimeManagerStub{available: true}, nil, nil)
	tuple := bindingTuple(loadExternalRuntimeBinding(t, db, configA.ConversationID))
	if err := external.persistCreatedSession(context.Background(), request, tuple, "device-session"); err != nil {
		t.Fatal(err)
	}
	original := readConnectionTestAttempt(t, db, configA.AttemptID)
	completeNativeSlotTurn(t, db, configA)
	configB, _ := persistNativeSlotTurn(t, db, 2, b)
	attachNativeSlotSession(t, db, configB, "station-session")
	completeNativeSlotTurn(t, db, configB)
	resumed, _ := persistNativeSlotTurn(t, db, 3, a)
	renewed := nativeTestDeviceLocation("device-a", "original-root-digest")
	renewed.Lease.LeaseId, renewed.Lease.CapabilitySessionId = "renewed-lease", "renewed-capability-session"
	if err := (&TurnService{}).pinNativeExecutionLocation(context.Background(), resumed, renewed); err != nil {
		t.Fatal("same original device/root could not renew its lease", err)
	}
	current := loadExternalRuntimeBinding(t, db, resumed.ConversationID)
	slot := nativeBindingSlot(current, current.ActiveNativeBindingKey)
	if slot.LocationSourceAttemptId != configA.AttemptID || current.ExternalSessionId != "device-session" {
		t.Fatal("reactivation relocated the original session or replaced its location source")
	}
	for _, foreign := range []*externalruntime.WorkspaceExecution{
		nil, nativeTestDeviceLocation("device-b", "original-root-digest"),
		nativeTestDeviceLocation("device-a", "other-root"), nativeTestSandboxLocation("sandbox-a"),
	} {
		if err := (&TurnService{}).pinNativeExecutionLocation(context.Background(), resumed, foreign); err == nil {
			t.Fatal("existing native state was relocated")
		}
	}
	after := readConnectionTestAttempt(t, db, configA.AttemptID)
	if !bytes.Equal(original.RuntimeSnapshot, after.RuntimeSnapshot) ||
		!bytes.Equal(original.NativeExecutionLocation, after.NativeExecutionLocation) {
		t.Fatal("later activation rewrote original attempt provenance")
	}
}

func TestNativeLocationRejectsCorruptForeignAndUnprovenSources(t *testing.T) {
	for _, failure := range []string{"hash", "slot", "source", "foreign-turn", "unproven-session", "late-attempt"} {
		t.Run(failure, func(t *testing.T) {
			db := nativeSlotTestDB(t)
			config, snapshot := persistNativeSlotTurn(t, db, 1, nativeSlotAdmission("cli-a", nativeSlotRecordA))
			location := nativeTestSandboxLocation("sandbox-a")
			turns := &TurnService{}
			if failure == "unproven-session" {
				external := NewExternalRuntimeService(db, &externalRuntimeManagerStub{available: true}, nil, nil)
				tuple := bindingTuple(loadExternalRuntimeBinding(t, db, config.ConversationID))
				request := ExternalRuntimeTurnRequest{ActorPTID: config.ActorID, AgentID: config.AgentID,
					ConversationID: config.ConversationID, TurnID: config.TurnID, AttemptID: config.AttemptID}
				if err := external.persistCreatedSession(context.Background(), request, tuple, "unproven"); err == nil {
					t.Fatal("session receipt invented its filesystem owner")
				}
				return
			}
			if err := turns.pinNativeExecutionLocation(context.Background(), config, location); err != nil {
				t.Fatal(err)
			}
			binding := loadExternalRuntimeBinding(t, db, config.ConversationID)
			slot := nativeBindingSlot(binding, binding.ActiveNativeBindingKey)
			switch failure {
			case "hash":
				if err := db.Model(&persistence.TurnAttempt{}).Where("id = ?", config.AttemptID).
					Update("native_execution_location_hash", "corrupt").Error; err != nil {
					t.Fatal(err)
				}
			case "slot":
				slot.ExecutionLocation.SandboxRef = "sandbox-b"
			case "source":
				slot.LocationSourceAttemptId = "missing-attempt"
			case "foreign-turn":
				config.ActorID = "foreign-actor"
			case "late-attempt":
				completeNativeSlotTurn(t, db, config)
			}
			if failure == "slot" || failure == "source" {
				body, _ := persistence.MarshalConversationRuntimeBinding(binding)
				if err := db.Model(&persistence.Conversation{}).Where("id = ?", config.ConversationID).
					Update("runtime_binding", body).Error; err != nil {
					t.Fatal(err)
				}
			}
			before := readConnectionTestAttempt(t, db, config.AttemptID)
			if err := turns.pinNativeExecutionLocation(context.Background(), config, location); err == nil {
				t.Fatal("invalid native execution location was accepted")
			}
			after := readConnectionTestAttempt(t, db, config.AttemptID)
			if !bytes.Equal(before.NativeExecutionLocation, after.NativeExecutionLocation) ||
				!proto.Equal(snapshot.GetExecutionSelection(), config.ExecutionSelection) {
				t.Fatal("failed location binding changed original source")
			}
		})
	}
}

func TestNativeLocationSessionReceiptCannotUseStationForSandbox(t *testing.T) {
	db := nativeSlotTestDB(t)
	config, _ := persistNativeSlotTurn(t, db, 1, nativeSlotAdmission("cli-a", nativeSlotRecordA))
	workspace := nativeTestSandboxLocation("sandbox-a")
	if err := (&TurnService{}).pinNativeExecutionLocation(context.Background(), config, workspace); err != nil {
		t.Fatal(err)
	}
	external := NewExternalRuntimeService(db, &externalRuntimeManagerStub{available: true}, nil, nil)
	binding := bindingTuple(loadExternalRuntimeBinding(t, db, config.ConversationID))
	request := ExternalRuntimeTurnRequest{ActorPTID: config.ActorID, AgentID: config.AgentID,
		ConversationID: config.ConversationID, TurnID: config.TurnID, AttemptID: config.AttemptID}
	if err := external.persistCreatedSession(context.Background(), request, binding, "wrong-station-session"); err == nil {
		t.Fatal("Station session adopted sandbox private state")
	}
	request.Workspace = workspace
	if err := external.persistCreatedSession(context.Background(), request, binding, "actual-sandbox-session"); err != nil {
		t.Fatal("original sandbox session was rejected", err)
	}
}
