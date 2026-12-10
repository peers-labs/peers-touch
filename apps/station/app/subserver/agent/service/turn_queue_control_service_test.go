package service

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

type queueCancelProbe struct {
	db    *gorm.DB
	calls []string
	fail  bool
}

func (p *queueCancelProbe) RequestCancelTurn(_ context.Context, actorID string, request *model.CancelTurnRequest) (*model.CancelTurnResponse, error) {
	turnID := request.GetTurnId()
	p.calls = append(p.calls, actorID+":"+turnID)
	if p.fail {
		return nil, errors.New("cancellation acknowledgement unavailable")
	}
	err := p.db.Model(&persistence.AgentTurn{}).Where("id = ? AND status = ?", turnID, "running").
		Update("status", string(domain.TurnStatusCancelled)).Error
	return &model.CancelTurnResponse{
		Turn:        &model.AgentTurn{TurnId: turnID, Status: model.AgentTurnStatus_AGENT_TURN_STATUS_CANCELLED},
		Disposition: model.TurnCancellationDisposition_TURN_CANCELLATION_DISPOSITION_CANCELLED,
	}, err
}

func queueControlInput(t *testing.T, s *TurnAdmissionService, action model.TurnQueueControlAction, key string) *model.ControlTurnQueueRequest {
	t.Helper()
	queue, err := s.List(context.Background(), "ptid:actor-1", "conversation-1")
	if err != nil {
		t.Fatal(err)
	}
	return &model.ControlTurnQueueRequest{
		ConversationId: "conversation-1", IdempotencyKey: key, Action: action,
		ExpectedConversationVersion: queue.ConversationVersion,
	}
}

func TestQueueControlPauseEnqueueResumeAndCAS(t *testing.T) {
	db, s, active, queued := queueEditFixture(t)
	ctx := context.Background()
	pause := queueControlInput(t, s, model.TurnQueueControlAction_TURN_QUEUE_CONTROL_ACTION_PAUSE, "pause")
	result, err := s.Control(ctx, "ptid:actor-1", pause)
	if err != nil || !result.GetQueue().GetPaused() {
		t.Fatalf("pause: %v %v", result, err)
	}
	db.Model(&persistence.AgentTurn{}).Where("id = ?", active.TurnId).Update("status", "completed")
	next, err := s.AdmitNext(ctx, "ptid:actor-1", "conversation-1")
	if err != nil || next != nil {
		t.Fatalf("paused queue promoted: %v %v", next, err)
	}
	input := admissionRequest("while-paused", "retained")
	input.AdmissionIntent = model.TurnAdmissionIntent_TURN_ADMISSION_INTENT_QUEUE_ONLY
	admitted, err := s.Admit(ctx, "ptid:actor-1", input)
	if err != nil || admitted.GetStatus() != model.TurnAdmissionStatus_TURN_ADMISSION_STATUS_QUEUED {
		t.Fatalf("paused idle submission started: %v %v", admitted, err)
	}
	stale := proto.Clone(pause).(*model.ControlTurnQueueRequest)
	stale.IdempotencyKey, stale.Action = "stale-resume", model.TurnQueueControlAction_TURN_QUEUE_CONTROL_ACTION_RESUME
	_, err = s.Control(ctx, "ptid:actor-1", stale)
	requireQueueErrorCode(t, err, errcode.AgentLifecycleStaleVersion)
	resume := queueControlInput(t, s, model.TurnQueueControlAction_TURN_QUEUE_CONTROL_ACTION_RESUME, "resume")
	if _, err := s.Control(ctx, "ptid:actor-1", resume); err != nil {
		t.Fatal(err)
	}
	next, err = s.AdmitNext(ctx, "ptid:actor-1", "conversation-1")
	if err != nil || next == nil || next.Admission.TurnId != queued.TurnId {
		t.Fatalf("resume lost FIFO: %v %v", next, err)
	}
	replay, err := s.Control(ctx, "ptid:actor-1", pause)
	if err != nil || !replay.GetReplayed() || !replay.GetQueue().GetPaused() {
		t.Fatalf("original receipt changed: %v %v", replay, err)
	}
}

func TestQueueControlStopAllSurvivesLostAcknowledgementAndRestart(t *testing.T) {
	db, s, active, queued := queueEditFixture(t)
	ctx := context.Background()
	probe := &queueCancelProbe{db: db, fail: true}
	s.SetQueueTurnCanceller(probe)
	request := queueControlInput(t, s, model.TurnQueueControlAction_TURN_QUEUE_CONTROL_ACTION_STOP_ALL, "stop-all")
	request.CurrentTurnId = active.TurnId
	result, err := s.Control(ctx, "ptid:actor-1", request)
	if err != nil || result.GetStatus() != model.TurnQueueControlStatus_TURN_QUEUE_CONTROL_STATUS_PENDING ||
		result.GetQueue().GetPendingControlCommandId() != result.GetCommandId() {
		t.Fatalf("accepted barrier lost: %v %v", result, err)
	}
	// New submissions can append, but editing/resuming/promotion cannot bypass.
	extra := admissionRequest("after-stop", "next draft")
	extra.AdmissionIntent = model.TurnAdmissionIntent_TURN_ADMISSION_INTENT_QUEUE_ONLY
	if _, err := s.Admit(ctx, "ptid:actor-1", extra); err != nil {
		t.Fatal(err)
	}
	resume := queueControlInput(t, s, model.TurnQueueControlAction_TURN_QUEUE_CONTROL_ACTION_RESUME, "bypass")
	_, err = s.Control(ctx, "ptid:actor-1", resume)
	requireQueueErrorCode(t, err, errcode.AgentInvalidSourceState)
	edit := editQueueRequest(queued)
	edit.ExpectedConversationVersion = resume.ExpectedConversationVersion
	_, err = s.Edit(ctx, "ptid:actor-1", edit)
	requireQueueErrorCode(t, err, errcode.AgentInvalidSourceState)
	if next, err := s.AdmitNext(ctx, "ptid:actor-1", "conversation-1"); err != nil || next != nil {
		t.Fatalf("barrier bypassed: %v %v", next, err)
	}
	restarted := newTurnAdmissionServiceWithDB(db)
	probe.fail = false
	restarted.SetQueueTurnCanceller(probe)
	if err := restarted.ReconcilePendingQueueControls(ctx); err != nil {
		t.Fatal(err)
	}
	queue, err := restarted.List(ctx, "ptid:actor-1", "conversation-1")
	if err != nil || !queue.Paused || len(queue.Entries) != 2 || queue.PendingControlCommandId != "" {
		t.Fatalf("stop-all discarded work: %v %v", queue, err)
	}
	replay, err := restarted.Control(ctx, "ptid:actor-1", request)
	if err != nil || !replay.Replayed || replay.StoppedTurnId != active.TurnId ||
		replay.StoppedTurnStatus != "cancelled" || replay.Status != model.TurnQueueControlStatus_TURN_QUEUE_CONTROL_STATUS_APPLIED {
		t.Fatalf("stop receipt not recoverable: %v %v", replay, err)
	}
	if len(probe.calls) != 2 {
		t.Fatalf("replay cancelled again: %v", probe.calls)
	}
}

func TestQueueControlRunNowConsumesOnlyPinnedRequestAndPreservesPause(t *testing.T) {
	db, s, active, first := queueEditFixture(t)
	ctx := context.Background()
	secondInput := admissionRequest("second", "selected second")
	secondInput.AdmissionIntent = model.TurnAdmissionIntent_TURN_ADMISSION_INTENT_QUEUE_ONLY
	second, err := s.Admit(ctx, "ptid:actor-1", secondInput)
	if err != nil {
		t.Fatal(err)
	}
	pause := queueControlInput(t, s, model.TurnQueueControlAction_TURN_QUEUE_CONTROL_ACTION_PAUSE, "pause")
	if _, err := s.Control(ctx, "ptid:actor-1", pause); err != nil {
		t.Fatal(err)
	}
	probe := &queueCancelProbe{db: db}
	s.SetQueueTurnCanceller(probe)
	run := queueControlInput(t, s, model.TurnQueueControlAction_TURN_QUEUE_CONTROL_ACTION_RUN_NOW, "run-now")
	run.CurrentTurnId, run.QueueEntryId, run.ExpectedEntryRevision = active.TurnId, second.QueueEntry.QueueEntryId, second.QueueEntry.Revision
	result, err := s.Control(ctx, "ptid:actor-1", run)
	if err != nil || result.GetQueue().GetRunNextQueueEntryId() != run.QueueEntryId || !result.Queue.Paused {
		t.Fatalf("run-now pin: %v %v", result, err)
	}
	next, err := s.AdmitNext(ctx, "ptid:actor-1", "conversation-1")
	if err != nil || next == nil || next.Admission.TurnId != second.TurnId ||
		next.Request.UserInput != "selected second" {
		t.Fatalf("wrong entry promoted: %v %v", next, err)
	}
	db.Model(&persistence.AgentTurn{}).Where("id = ?", second.TurnId).Update("status", "completed")
	if next, err := s.AdmitNext(ctx, "ptid:actor-1", "conversation-1"); err != nil || next != nil {
		t.Fatalf("run-now lost previous pause: %v %v", next, err)
	}
	queue, err := s.List(ctx, "ptid:actor-1", "conversation-1")
	if err != nil || len(queue.Entries) != 1 || queue.Entries[0].AdmittedTurnId != first.TurnId || queue.RunNextQueueEntryId != "" {
		t.Fatalf("remaining queue changed: %v %v", queue, err)
	}
	replay, err := s.Control(ctx, "ptid:actor-1", run)
	if err != nil || !replay.GetReplayed() || len(probe.calls) != 1 {
		t.Fatalf("late replay touched next Turn: %v %v", replay, err)
	}
}

func TestQueueControlRejectsIncompleteOrderAndForeignOrStaleTurns(t *testing.T) {
	db, s, active, first := queueEditFixture(t)
	ctx := context.Background()
	input := admissionRequest("second", "two")
	input.AdmissionIntent = model.TurnAdmissionIntent_TURN_ADMISSION_INTENT_QUEUE_ONLY
	second, _ := s.Admit(ctx, "ptid:actor-1", input)
	order := queueControlInput(t, s, model.TurnQueueControlAction_TURN_QUEUE_CONTROL_ACTION_REORDER, "order")
	order.OrderedQueueEntryIds = []string{second.QueueEntry.QueueEntryId}
	_, err := s.Control(ctx, "ptid:actor-1", order)
	requireQueueErrorCode(t, err, errcode.AgentInvalidRequest)
	order.OrderedQueueEntryIds = []string{second.QueueEntry.QueueEntryId, second.QueueEntry.QueueEntryId}
	_, err = s.Control(ctx, "ptid:actor-1", order)
	requireQueueErrorCode(t, err, errcode.AgentInvalidRequest)
	queue, _ := s.List(ctx, "ptid:actor-1", "conversation-1")
	if queue.Entries[0].AdmittedTurnId != first.TurnId {
		t.Fatal("invalid order partially mutated queue")
	}
	order.OrderedQueueEntryIds = []string{second.QueueEntry.QueueEntryId, first.QueueEntry.QueueEntryId}
	result, err := s.Control(ctx, "ptid:actor-1", order)
	if err != nil || result.Queue.Entries[0].AdmittedTurnId != second.TurnId {
		t.Fatalf("complete stable order: %v %v", result, err)
	}
	_, err = s.Control(ctx, "ptid:actor-2", order)
	requireQueueErrorCode(t, err, errcode.AgentNotFound)
	db.Model(&persistence.AgentTurn{}).Where("id = ?", active.TurnId).Update("status", "completed")
	next, err := s.AdmitNext(ctx, "ptid:actor-1", "conversation-1")
	if err != nil || next == nil {
		t.Fatal(err)
	}
	probe := &queueCancelProbe{db: db}
	s.SetQueueTurnCanceller(probe)
	stop := queueControlInput(t, s, model.TurnQueueControlAction_TURN_QUEUE_CONTROL_ACTION_STOP_CURRENT, "stale-turn")
	stop.CurrentTurnId = active.TurnId
	_, err = s.Control(ctx, "ptid:actor-1", stop)
	requireQueueErrorCode(t, err, errcode.AgentInvalidSourceState)
	if len(probe.calls) != 0 {
		t.Fatal("stale Turn stopped later execution")
	}
}

func TestQueuedTurnFullEditFreezesModelMaterialsAndRejectsAuthorityChanges(t *testing.T) {
	db, s, active, queued := queueEditFixture(t)
	ctx := context.Background()
	snapshot := proto.Clone(queued.QueueEntry.RequestSnapshot).(*model.ExecuteTurnRequest)
	snapshot.UserInput = "edited with materials"
	snapshot.Provider, snapshot.Model = proto.String("provider-2"), proto.String("model-2")
	snapshot.Attachments = []*model.AgentAttachmentRef{{AttachmentId: "attachment-2", ObjectRef: "oss:edited"}}
	snapshot.ThinkingMode = "auto"
	request := editQueueRequest(queued)
	request.RequestSnapshot = snapshot
	result, err := s.Edit(ctx, "ptid:actor-1", request)
	if err != nil || !proto.Equal(result.GetEntry().GetRequestSnapshot(), snapshot) {
		t.Fatalf("full edit not frozen: %v %v", result, err)
	}
	db.Model(&persistence.AgentTurn{}).Where("id = ?", active.TurnId).Update("status", "completed")
	next, err := s.AdmitNext(ctx, "ptid:actor-1", "conversation-1")
	if err != nil || next == nil || !proto.Equal(next.Request, snapshot) {
		t.Fatalf("promotion lost edited model/materials: %v %v", next, err)
	}
	s.setTestRequestPreflight(func(context.Context, string, *model.ExecuteTurnRequest) error {
		return errors.New("model grant revoked")
	})
	replay, err := s.Edit(ctx, "ptid:actor-1", request)
	if err != nil || !replay.GetReplayed() {
		t.Fatalf("accepted edit lost response after revocation: %v %v", replay, err)
	}
	// A separate pending entry cannot swap the original device authority.
	db.Model(&persistence.AgentTurn{}).Where("id = ?", queued.TurnId).Update("status", "completed")
	s.setTestRequestPreflight(func(context.Context, string, *model.ExecuteTurnRequest) error { return nil })
	activeAgain, err := s.Admit(ctx, "ptid:actor-1", admissionRequest("active-again", "active again"))
	if err != nil || activeAgain == nil {
		t.Fatal(err)
	}
	pendingInput := admissionRequest("new-pending", "new")
	pendingInput.AdmissionIntent = model.TurnAdmissionIntent_TURN_ADMISSION_INTENT_QUEUE_ONLY
	pending, _ := s.Admit(ctx, "ptid:actor-1", pendingInput)
	illegal := editQueueRequest(pending)
	illegal.IdempotencyKey = "edit-new-authority"
	illegal.RequestSnapshot = proto.Clone(pending.QueueEntry.RequestSnapshot).(*model.ExecuteTurnRequest)
	illegal.RequestSnapshot.ClientCapabilitySessionId = proto.String("different-device")
	_, err = s.Edit(ctx, "ptid:actor-1", illegal)
	requireQueueErrorCode(t, err, errcode.AgentInvalidRequest)
}

func TestQueueControlUsesOriginalCancellationEventAndRetainsQueue(t *testing.T) {
	db := openConversationAuthorityDB(t, t.Name())
	if err := db.AutoMigrate(
		&persistence.AgentTurnAmendment{}, &persistence.RevisionCommand{},
		&persistence.ToolCall{}, &persistence.ToolBatch{}, &persistence.ToolContinuation{},
		&persistence.ExecutionStep{}, &persistence.BrowserSession{},
		&persistence.ToolDispatchOutbox{}, &persistence.ReceiptRecoveryCredential{},
	); err != nil {
		t.Fatal(err)
	}
	seedAdmissionConversation(t, db)
	s := newTurnAdmissionServiceWithDB(db)
	ctx := context.Background()
	active, err := s.Admit(ctx, "ptid:actor-1", admissionRequest("active", "original request"))
	if err != nil {
		t.Fatal(err)
	}
	input := admissionRequest("pending", "preserved next request")
	input.AdmissionIntent = model.TurnAdmissionIntent_TURN_ADMISSION_INTENT_QUEUE_ONLY
	queued, err := s.Admit(ctx, "ptid:actor-1", input)
	if err != nil {
		t.Fatal(err)
	}
	original := &TurnService{convService: NewConversationService()}
	execution, release := original.RegisterTurn(ctx, active.TurnId)
	defer release()
	if _, err := original.bindTurnExecutionAttempt(execution, active.TurnId, ""); err != nil {
		t.Fatal(err)
	}
	s.SetQueueTurnCanceller(original)
	stop := queueControlInput(t, s, model.TurnQueueControlAction_TURN_QUEUE_CONTROL_ACTION_STOP_ALL, "original-stop")
	stop.CurrentTurnId = active.TurnId
	result, err := s.Control(ctx, "ptid:actor-1", stop)
	if err != nil || result.GetStatus() != model.TurnQueueControlStatus_TURN_QUEUE_CONTROL_STATUS_APPLIED {
		t.Fatalf("original cancellation did not confirm: %v %v", result, err)
	}
	if execution.Err() == nil || result.StoppedTurnStatus != "cancelled" ||
		!result.Queue.Paused || len(result.Queue.Entries) != 1 || result.Queue.Entries[0].AdmittedTurnId != queued.TurnId {
		t.Fatalf("stop-all did not retain queue and cancel original execution: %v", result)
	}
	var eventCount int64
	db.Model(&persistence.TurnEvent{}).Where("turn_id = ? AND event_type = ?", active.TurnId, "cancelled").Count(&eventCount)
	if eventCount != 1 {
		t.Fatalf("wanted one original cancellation event, got %d", eventCount)
	}
	if _, err := s.Control(ctx, "ptid:actor-1", stop); err != nil {
		t.Fatal(err)
	}
	db.Model(&persistence.TurnEvent{}).Where("turn_id = ? AND event_type = ?", active.TurnId, "cancelled").Count(&eventCount)
	if eventCount != 1 {
		t.Fatal("replay repeated original cancellation")
	}
}

func TestQueueControlTerminalWinnerAndPendingBatchFairness(t *testing.T) {
	db, s, active, queued := queueEditFixture(t)
	ctx := context.Background()
	db.Model(&persistence.AgentTurn{}).Where("id = ?", active.TurnId).Update("status", "completed")
	probe := &queueCancelProbe{db: db}
	s.SetQueueTurnCanceller(probe)
	stop := queueControlInput(t, s, model.TurnQueueControlAction_TURN_QUEUE_CONTROL_ACTION_STOP_CURRENT, "completed-winner")
	stop.CurrentTurnId = active.TurnId
	result, err := s.Control(ctx, "ptid:actor-1", stop)
	if err != nil || result.GetStoppedTurnStatus() != "completed" || len(probe.calls) != 0 {
		t.Fatalf("completed winner was cancelled: %v %v", result, err)
	}
	if next, err := s.AdmitNext(ctx, "ptid:actor-1", "conversation-1"); err != nil || next == nil || next.Admission.TurnId != queued.TurnId {
		t.Fatalf("stop-current lost next request: %v %v", next, err)
	}
	updated := time.Now().UTC().Add(-time.Hour)
	// Unavailable original Turns stay pending; the bounded worker must rotate.
	for index := 0; index < 33; index++ {
		id := fmt.Sprintf("blocked-%02d", index)
		barrier, err := proto.Marshal(&model.TurnQueueControlBarrier{
			CommandId: id, Request: &model.ControlTurnQueueRequest{
				ConversationId: id, CurrentTurnId: "missing-original-turn",
				Action: model.TurnQueueControlAction_TURN_QUEUE_CONTROL_ACTION_STOP_ALL,
			},
		})
		if err != nil {
			t.Fatal(err)
		}
		if err := db.Create(&persistence.Conversation{
			ID: id, ActorPTID: "ptid:actor-1", AgentID: "agent-1", Title: id,
			Status: "active", QueuePaused: true, QueueControlBarrier: barrier,
			CreatedAt: updated, UpdatedAt: updated, Version: 1,
		}).Error; err != nil {
			t.Fatal(err)
		}
	}
	_ = s.ReconcilePendingQueueControls(ctx)
	_ = s.ReconcilePendingQueueControls(ctx)
	var last persistence.Conversation
	if err := db.First(&last, "id = ?", "blocked-32").Error; err != nil {
		t.Fatal(err)
	}
	if last.QueueControlCheckedAt == nil || last.Version != 1 || !last.UpdatedAt.Equal(updated) {
		t.Fatalf("pending batch starved or changed user activity: %+v", last)
	}
}
