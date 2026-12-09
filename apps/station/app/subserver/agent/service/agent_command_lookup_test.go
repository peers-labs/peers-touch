package service

import (
	"context"
	"crypto/sha256"
	"testing"

	"google.golang.org/protobuf/proto"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

func lookupAgentCommand(t *testing.T, s *TurnAdmissionService, command *model.AgentCommand) *model.LookupAgentCommandResponse {
	t.Helper()
	result, err := s.LookupCommand(context.Background(), "ptid:actor-1", &model.LookupAgentCommandRequest{Command: command})
	if err != nil {
		t.Fatal(err)
	}
	bytes, _ := proto.MarshalOptions{Deterministic: true}.Marshal(command)
	hash := sha256.Sum256(bytes)
	if result.CommandId != command.CommandId || string(result.CommandPayloadSha256) != string(hash[:]) ||
		!proto.Equal(result.Command, command) {
		t.Fatal("lookup did not bind exact command and hash")
	}
	return result
}

func TestAgentCommandLookupSubmitIdentitySurvivesQueueEditAndPromotion(t *testing.T) {
	db, svc, active, queued := queueEditFixture(t)
	request := admissionRequest("queued", "original")
	request.AdmissionIntent = model.TurnAdmissionIntent_TURN_ADMISSION_INTENT_QUEUE_ONLY
	request.ClientCapabilitySessionId = proto.String("lease-1")
	request.Attachments = []*model.AgentAttachmentRef{{AttachmentId: "attachment-1", ObjectRef: "oss:original"}}
	command := &model.AgentCommand{CommandId: "queued", Request: &model.AgentCommand_Submit{Submit: request}}
	if result := lookupAgentCommand(t, svc, command); result.GetSubmit().GetTurnId() != queued.TurnId ||
		result.State != model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_COMMITTED {
		t.Fatalf("original receipt: %v", result)
	}
	if _, err := svc.Edit(context.Background(), "ptid:actor-1", editQueueRequest(queued)); err != nil {
		t.Fatal(err)
	}
	db.Model(&persistence.AgentTurn{}).Where("id = ?", active.TurnId).Update("status", "completed")
	if _, err := svc.AdmitNext(context.Background(), "ptid:actor-1", "conversation-1"); err != nil {
		t.Fatal(err)
	}
	if result := lookupAgentCommand(t, svc, command); result.GetSubmit().GetTurnId() != queued.TurnId {
		t.Fatalf("promoted identity lost: %v", result)
	}
	changed := proto.Clone(command).(*model.AgentCommand)
	changed.GetSubmit().UserInput = "different"
	if result := lookupAgentCommand(t, svc, changed); result.State != model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_CONFLICT ||
		result.Receipt != nil {
		t.Fatalf("different request recovered original acceptance: %v", result)
	}
}

func TestAgentCommandLookupAbsenceScopeAndKeyValidation(t *testing.T) {
	db, svc, _, _ := queueEditFixture(t)
	command := &model.AgentCommand{CommandId: "missing", Request: &model.AgentCommand_Submit{Submit: admissionRequest("missing", "text")}}
	var before, after int64
	db.Model(&persistence.AgentTurn{}).Count(&before)
	if result := lookupAgentCommand(t, svc, command); result.State != model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_NOT_FOUND {
		t.Fatalf("absence: %v", result)
	}
	db.Model(&persistence.AgentTurn{}).Count(&after)
	if before != after {
		t.Fatal("lookup dispatched an absent command")
	}
	_, err := svc.LookupCommand(context.Background(), "ptid:other", &model.LookupAgentCommandRequest{Command: command})
	requireQueueErrorCode(t, err, errcode.AgentNotFound)
	command.CommandId = "another"
	_, err = svc.LookupCommand(context.Background(), "ptid:actor-1", &model.LookupAgentCommandRequest{Command: command})
	requireQueueErrorCode(t, err, errcode.AgentInvalidRequest)
}

func TestAgentCommandCancelExactReceiptSurvivesArchiveAndRejectsChangedCAS(t *testing.T) {
	db, svc, _, queued := queueEditFixture(t)
	request := &model.CancelQueuedTurnRequest{ConversationId: "conversation-1",
		QueueEntryId: queued.QueueEntry.QueueEntryId, IdempotencyKey: "cancel-exact",
		ExpectedConversationVersion: queued.ConversationVersion}
	receipt, err := svc.Cancel(context.Background(), "ptid:actor-1", request)
	if err != nil {
		t.Fatal(err)
	}
	db.Model(&persistence.Conversation{}).Where("id = ?", "conversation-1").
		Updates(map[string]interface{}{"status": "archived", "version": 99})
	command := &model.AgentCommand{CommandId: request.IdempotencyKey, Request: &model.AgentCommand_Cancel{Cancel: request}}
	if result := lookupAgentCommand(t, svc, command); !proto.Equal(result.GetCancel(), receipt) {
		t.Fatalf("exact receipt replaced by current conversation: %v", result)
	}
	replay, err := svc.Cancel(context.Background(), "ptid:actor-1", request)
	if err != nil || !replay.Replayed || replay.ConversationVersion != receipt.ConversationVersion {
		t.Fatalf("archive blocked exact replay: %v %v", replay, err)
	}
	changed := proto.Clone(command).(*model.AgentCommand)
	changed.GetCancel().ExpectedConversationVersion++
	if result := lookupAgentCommand(t, svc, changed); result.State != model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_CONFLICT {
		t.Fatalf("changed cancellation hash accepted: %v", result)
	}
	_, err = svc.Cancel(context.Background(), "ptid:actor-1", changed.GetCancel())
	requireQueueErrorCode(t, err, errcode.AgentIdempotencyConflict)
}

func TestAgentCommandLookupEditAndPendingControlOriginalOwners(t *testing.T) {
	db, svc, active, queued := queueEditFixture(t)
	edit := editQueueRequest(queued)
	receipt, err := svc.Edit(context.Background(), "ptid:actor-1", edit)
	if err != nil {
		t.Fatal(err)
	}
	command := &model.AgentCommand{CommandId: edit.IdempotencyKey, Request: &model.AgentCommand_Edit{Edit: edit}}
	if result := lookupAgentCommand(t, svc, command); !proto.Equal(result.GetEdit(), receipt) {
		t.Fatalf("edit receipt changed: %v", result)
	}
	probe := &queueCancelProbe{db: db, fail: true}
	svc.SetQueueTurnCanceller(probe)
	control := queueControlInput(t, svc, model.TurnQueueControlAction_TURN_QUEUE_CONTROL_ACTION_STOP_ALL, "stop-lookup")
	control.CurrentTurnId = active.TurnId
	if _, err := svc.Control(context.Background(), "ptid:actor-1", control); err != nil {
		t.Fatal(err)
	}
	command = &model.AgentCommand{CommandId: control.IdempotencyKey, Request: &model.AgentCommand_Control{Control: control}}
	if result := lookupAgentCommand(t, svc, command); result.State != model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_ACCEPTED_PENDING ||
		result.GetControl().GetStatus() != model.TurnQueueControlStatus_TURN_QUEUE_CONTROL_STATUS_PENDING {
		t.Fatalf("pending barrier lost: %v", result)
	}
	restarted := newTurnAdmissionServiceWithDB(db)
	probe.fail = false
	restarted.SetQueueTurnCanceller(probe)
	if err := restarted.ReconcilePendingQueueControls(context.Background()); err != nil {
		t.Fatal(err)
	}
	if result := lookupAgentCommand(t, restarted, command); result.State != model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_COMMITTED ||
		result.GetControl().GetStoppedTurnStatus() != "cancelled" {
		t.Fatalf("worker result not recovered: %v", result)
	}
}

func TestAgentCommandCancelReceiptFailureRollsBackTurnAndQueue(t *testing.T) {
	db, svc, _, queued := queueEditFixture(t)
	if err := db.Exec(`CREATE TRIGGER reject_cancel_receipt BEFORE INSERT ON agent_revision_commands
		BEGIN SELECT RAISE(ABORT, 'receipt unavailable'); END`).Error; err != nil {
		t.Fatal(err)
	}
	request := &model.CancelQueuedTurnRequest{ConversationId: "conversation-1",
		QueueEntryId: queued.QueueEntry.QueueEntryId, IdempotencyKey: "failed-cancel",
		ExpectedConversationVersion: queued.ConversationVersion}
	if _, err := svc.Cancel(context.Background(), "ptid:actor-1", request); err == nil {
		t.Fatal("receipt storage failure returned success")
	}
	var entry persistence.TurnQueueEntry
	var turn persistence.AgentTurn
	db.First(&entry, "id = ?", request.QueueEntryId)
	db.First(&turn, "id = ?", queued.TurnId)
	if entry.Status != queueStatusPending || turn.Status != "queued" || entry.CancelIdempotencyKey != "" {
		t.Fatal("receipt failure committed cancellation")
	}
}
