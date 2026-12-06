package service

import (
	"bytes"
	"context"
	"errors"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
)

// This proves original source/fence enrollment and replay, not OS cleanup.
// The separate CLI/Docker tests must prove the actual process termination.
func TestNativeRecoveryOriginalAttemptAndResetFenceReplay(t *testing.T) {
	t.Setenv("PT_SECRET_KEK", "native-recovery-original-owner-test-material")
	db := nativeSlotTestDB(t)
	config, snapshot := persistNativeSlotTurn(t, db, 1, nativeSlotAdmission("cli-a", nativeSlotRecordA))
	request := ExternalRuntimeTurnRequest{ActorPTID: config.ActorID, AgentID: config.AgentID,
		ConversationID: config.ConversationID, TurnID: config.TurnID, AttemptID: config.AttemptID,
		Snapshot: snapshot}
	bindNativeTestLocation(t, db, request)
	binding := loadExternalRuntimeBinding(t, db, config.ConversationID)
	manager := &externalRuntimeManagerStub{available: true}
	service := NewExternalRuntimeService(db, manager, nil, nil)
	ticket, err := service.registerNativeRecovery(context.Background(), config.ActorID, config.AgentID,
		config.ConversationID, config.TurnID, config.AttemptID, binding.RuntimeHomeRef, snapshot, false)
	if err != nil {
		t.Fatal(err)
	}
	// Public binding bytes cannot expose this private recovery capability.
	public, err := persistence.MarshalConversationRuntimeBinding(binding)
	if err != nil || bytes.Contains(public, []byte(ticket.Key)) {
		t.Fatal("private recovery key entered the public binding")
	}
	completeNativeSlotTurn(t, db, config)
	reviewHome, _ := externalruntime.RuntimeHomeRef(config.ActorID, "review:original", 1)
	review, err := service.registerNativeRecovery(context.Background(), config.ActorID, config.AgentID,
		config.ConversationID, config.TurnID, config.AttemptID, reviewHome, snapshot, true)
	if err != nil {
		t.Fatal(err)
	}
	if err := service.persistBindingUnavailable(context.Background(), config.ActorID, config.ConversationID,
		bindingTuple(binding), nativeCleanupUnconfirmed); err != nil {
		t.Fatal(err)
	}
	var topic persistence.Conversation
	if err := db.First(&topic, "id = ?", config.ConversationID).Error; err != nil {
		t.Fatal(err)
	}
	calls := 0
	manager.cleanup = func(ctx context.Context, cleanup externalruntime.CleanupRequest) error {
		calls++
		if cleanup.RuntimeHomeRef != binding.RuntimeHomeRef || cleanup.ActorPTID != config.ActorID ||
			cleanup.AgentID != config.AgentID || len(cleanup.Recoveries) != 2 ||
			cleanup.Recoveries[0].ID != ticket.ID || cleanup.Recoveries[1].ID != review.ID ||
			cleanup.Location == nil {
			return errors.New("cleanup did not retain its original attempt/HOME/location")
		}
		for _, original := range cleanup.Recoveries {
			if calls == 1 {
				if original.ShutdownConfirmed {
					return errors.New("unproven process was treated as stopped")
				}
				if err := cleanup.RecoveryConfirmed(ctx, original.ID); err != nil {
					return err
				}
			} else if !original.ShutdownConfirmed {
				return errors.New("cleanup retry lost its durable shutdown confirmation")
			}
		}
		if calls == 1 {
			return errors.New("fixture interruption after proven shutdown and before state removal")
		}
		return nil
	}
	reset := &model.ResetConversationRuntimeRequest{ConversationId: config.ConversationID,
		ExpectedConversationVersion: topic.Version, ClientIdempotencyKey: "original-recovery-reset",
		DestructiveConfirmed: true}
	if _, err := service.ResetConversationRuntime(context.Background(), config.ActorID, reset); err == nil {
		t.Fatal("interrupted cleanup became reset success")
	}
	var attempt persistence.TurnAttempt
	if err := db.First(&attempt, "id = ?", config.AttemptID).Error; err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(attempt.NativeRecoveries, []byte(ticket.Key)) ||
		bytes.Contains(attempt.NativeRecoveries, []byte(review.Key)) {
		t.Fatal("original private recovery journal persisted an unencrypted capability")
	}
	var entries []nativeRecoveryEntry
	if err := decodeNativeRecoveries(attempt.NativeRecoveries, attempt.NativeRecoveriesHash, &entries); err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if !entry.ProcessStopped || entry.Completed {
			t.Fatal("shutdown receipt was confused with complete resource removal")
		}
	}
	if err := db.Model(&attempt).Update("native_execution_location_hash", "changed-original-location").Error; err != nil {
		t.Fatal(err)
	}
	if _, err := service.ResetConversationRuntime(context.Background(), config.ActorID, reset); err == nil || calls != 1 {
		t.Fatal("cleanup retry used recovery after its original location changed", err, calls)
	}
	if err := db.Model(&attempt).Update("native_execution_location_hash", ticket.LocationHash).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := service.ResetConversationRuntime(context.Background(), config.ActorID, reset); err != nil {
		t.Fatal("original reset did not recover and replay", err)
	}
	if calls != 2 {
		t.Fatal("reset repeated or skipped original cleanup", calls)
	}
	if err := db.First(&attempt, "id = ?", config.AttemptID).Error; err != nil {
		t.Fatal(err)
	}
	entries = nil
	if err := decodeNativeRecoveries(attempt.NativeRecoveries, attempt.NativeRecoveriesHash, &entries); err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if !entry.Completed {
			t.Fatal("successful cleanup retained an outstanding original recovery")
		}
	}
}

func TestNativeRecoveryJournalRejectsForeignSourceAndTampering(t *testing.T) {
	t.Setenv("PT_SECRET_KEK", "native-recovery-original-owner-test-material")
	db := nativeSlotTestDB(t)
	config, snapshot := persistNativeSlotTurn(t, db, 1, nativeSlotAdmission("cli-a", nativeSlotRecordA))
	bindNativeTestLocation(t, db, ExternalRuntimeTurnRequest{ActorPTID: config.ActorID, AgentID: config.AgentID,
		ConversationID: config.ConversationID, TurnID: config.TurnID, AttemptID: config.AttemptID, Snapshot: snapshot})
	binding := loadExternalRuntimeBinding(t, db, config.ConversationID)
	service := NewExternalRuntimeService(db, &externalRuntimeManagerStub{available: true}, nil, nil)
	if _, err := service.registerNativeRecovery(context.Background(), "foreign", config.AgentID,
		config.ConversationID, config.TurnID, config.AttemptID, binding.RuntimeHomeRef, snapshot, false); err == nil {
		t.Fatal("foreign Actor registered native cleanup authority")
	}
	ticket, err := service.registerNativeRecovery(context.Background(), config.ActorID, config.AgentID,
		config.ConversationID, config.TurnID, config.AttemptID, binding.RuntimeHomeRef, snapshot, false)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&persistence.TurnAttempt{}).Where("id = ?", config.AttemptID).
		Update("native_recoveries_hash", "corrupt").Error; err != nil {
		t.Fatal(err)
	}
	if err := service.completeNativeRecovery(context.Background(), ticket); err == nil {
		t.Fatal("corrupt journal accepted a cleanup confirmation")
	}
	foreign := *ticket
	foreign.Key = ""
	if err := foreign.Validate(); err == nil {
		t.Fatal("incomplete recovery capability was accepted")
	}
	if (*cli.NativeRecoveryTicket)(nil).Validate() == nil {
		t.Fatal("nil recovery capability was accepted")
	}
}
