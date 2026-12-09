package service

import (
	"context"
	"errors"
	"testing"

	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

func queueEditFixture(t *testing.T) (*gorm.DB, *TurnAdmissionService, *model.TurnAdmission, *model.TurnAdmission) {
	t.Helper()
	db := openTurnAdmissionDB(t, t.Name())
	seedAdmissionConversation(t, db)
	svc := newTurnAdmissionServiceWithDB(db)
	active, err := svc.Admit(context.Background(), "ptid:actor-1", admissionRequest("active", "active"))
	if err != nil {
		t.Fatal(err)
	}
	input := admissionRequest("queued", "original")
	input.AdmissionIntent = model.TurnAdmissionIntent_TURN_ADMISSION_INTENT_QUEUE_ONLY
	input.ClientCapabilitySessionId = proto.String("lease-1")
	input.Attachments = []*model.AgentAttachmentRef{{AttachmentId: "attachment-1", ObjectRef: "oss:original"}}
	queued, err := svc.Admit(context.Background(), "ptid:actor-1", input)
	if err != nil {
		t.Fatal(err)
	}
	if queued.GetStatus() != model.TurnAdmissionStatus_TURN_ADMISSION_STATUS_QUEUED {
		t.Fatalf("queue-only amended an active Turn: %v", queued)
	}
	return db, svc, active, queued
}

func editQueueRequest(admission *model.TurnAdmission) *model.EditQueuedTurnRequest {
	return &model.EditQueuedTurnRequest{
		ConversationId: "conversation-1", QueueEntryId: admission.GetQueueEntry().GetQueueEntryId(),
		UserInput: "edited exact input", IdempotencyKey: "edit-1",
		ExpectedEntryRevision:       admission.GetQueueEntry().GetRevision(),
		ExpectedConversationVersion: admission.GetConversationVersion(),
	}
}

func requireQueueErrorCode(t *testing.T, err error, code errcode.Code) {
	t.Helper()
	var business *errcode.BizError
	if !errors.As(err, &business) || business.Code != code {
		t.Fatalf("wanted %s, got %v", code, err)
	}
}

func TestQueuedTurnEditPreservesEnqueueIdentityAndPromotesEditedBytes(t *testing.T) {
	db, svc, active, queued := queueEditFixture(t)
	ctx := context.Background()
	var before persistence.TurnQueueEntry
	db.First(&before, "id = ?", queued.GetQueueEntry().GetQueueEntryId())
	request := editQueueRequest(queued)
	edited, err := svc.Edit(ctx, "ptid:actor-1", request)
	if err != nil {
		t.Fatal(err)
	}
	if edited.GetEntry().GetRevision() != 2 || edited.GetEntry().GetQueuePosition() != 1 ||
		edited.GetEntry().GetAdmittedTurnId() != queued.GetTurnId() {
		t.Fatalf("edited identity changed: %v", edited)
	}
	var after persistence.TurnQueueEntry
	if err := db.First(&after, "id = ?", before.ID).Error; err != nil {
		t.Fatal(err)
	}
	if after.AdmissionPayloadHash != before.AdmissionPayloadHash ||
		after.ClientIdempotencyKey != before.ClientIdempotencyKey ||
		after.QueueSequence != before.QueueSequence ||
		after.ClientCapabilitySessionID != before.ClientCapabilitySessionID {
		t.Fatal("edit changed original admission identity or authority")
	}
	var original, changed model.ExecuteTurnRequest
	proto.Unmarshal(before.RequestPayload, &original)
	proto.Unmarshal(after.RequestPayload, &changed)
	original.UserInput = request.GetUserInput()
	if !proto.Equal(&original, &changed) {
		t.Fatalf("edit changed more than user_input: %v", &changed)
	}
	var turn persistence.AgentTurn
	db.First(&turn, "id = ?", queued.GetTurnId())
	if turn.UserInput == nil || *turn.UserInput != request.GetUserInput() {
		t.Fatal("bound Turn retained the old input")
	}
	// Original enqueue still replays its existing identity after an edit.
	enqueue := proto.Clone(&original).(*model.ExecuteTurnRequest)
	enqueue.UserInput = "original"
	replayed, err := svc.Admit(ctx, "ptid:actor-1", enqueue)
	if err != nil || replayed.GetTurnId() != queued.GetTurnId() ||
		replayed.GetQueueEntry().GetUserInput() != request.GetUserInput() {
		t.Fatalf("original enqueue replay broke: %v %v", replayed, err)
	}
	if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", active.GetTurnId()).
		Update("status", string(domain.TurnStatusCompleted)).Error; err != nil {
		t.Fatal(err)
	}
	var preflightInput string
	svc.setTestRequestPreflight(func(_ context.Context, _ string, req *model.ExecuteTurnRequest) error {
		preflightInput = req.GetUserInput()
		return nil
	})
	promoted, err := svc.AdmitNext(ctx, "ptid:actor-1", "conversation-1")
	if err != nil || promoted == nil || promoted.Admission.GetTurnId() != queued.GetTurnId() ||
		preflightInput != request.GetUserInput() || !proto.Equal(promoted.Request, &changed) {
		t.Fatalf("promotion did not consume the committed payload: %v %v", promoted, err)
	}
	// Replay checks the durable edit command before the now-admitted status/CAS.
	replay, err := svc.Edit(ctx, "ptid:actor-1", request)
	if err != nil || !replay.GetReplayed() {
		t.Fatalf("lost edit response cannot be recovered: %v %v", replay, err)
	}
	replay.Replayed = false
	if !proto.Equal(edited, replay) {
		t.Fatalf("edit replay changed its original response: %v %v", edited, replay)
	}
	again, err := svc.AdmitNext(ctx, "ptid:actor-1", "conversation-1")
	if err != nil || again != nil {
		t.Fatalf("queue promoted twice: %v %v", again, err)
	}
	var commands int64
	db.Model(&persistence.RevisionCommand{}).Count(&commands)
	if commands != 1 {
		t.Fatalf("edit replay wrote %d commands", commands)
	}
}

func TestQueuedTurnEditRejectsStaleConflictingAndForeignWrites(t *testing.T) {
	db, svc, _, queued := queueEditFixture(t)
	ctx := context.Background()
	request := editQueueRequest(queued)
	edited, err := svc.Edit(ctx, "ptid:actor-1", request)
	if err != nil {
		t.Fatal(err)
	}
	conflict := proto.Clone(request).(*model.EditQueuedTurnRequest)
	conflict.UserInput = "different bytes under same key"
	_, err = svc.Edit(ctx, "ptid:actor-1", conflict)
	requireQueueErrorCode(t, err, errcode.AgentIdempotencyConflict)
	stale := proto.Clone(conflict).(*model.EditQueuedTurnRequest)
	stale.IdempotencyKey = "edit-2"
	_, err = svc.Edit(ctx, "ptid:actor-1", stale)
	requireQueueErrorCode(t, err, errcode.AgentLifecycleStaleVersion)
	stale.ExpectedEntryRevision = edited.GetEntry().GetRevision()
	_, err = svc.Edit(ctx, "ptid:actor-1", stale)
	requireQueueErrorCode(t, err, errcode.AgentLifecycleStaleVersion)
	_, err = svc.Edit(ctx, "ptid:actor-2", request)
	requireQueueErrorCode(t, err, errcode.AgentNotFound)
	list, err := svc.List(ctx, "ptid:actor-1", "conversation-1")
	if err != nil || list.GetConversationVersion() != edited.GetConversationVersion() ||
		len(list.GetEntries()) != 1 || !proto.Equal(list.GetEntries()[0], edited.GetEntry()) {
		t.Fatalf("rejected edit mutated queue: %v %v", list, err)
	}
	var count int64
	db.Model(&persistence.RevisionCommand{}).Count(&count)
	if count != 1 {
		t.Fatal("rejected write stored a command")
	}
}

func TestQueuedTurnEditLosesToCancellationAndPromotion(t *testing.T) {
	for _, settle := range []string{"cancel", "promote"} {
		t.Run(settle, func(t *testing.T) {
			db, svc, active, queued := queueEditFixture(t)
			ctx := context.Background()
			if settle == "cancel" {
				_, err := svc.Cancel(ctx, "ptid:actor-1", &model.CancelQueuedTurnRequest{
					ConversationId: "conversation-1", QueueEntryId: queued.GetQueueEntry().GetQueueEntryId(),
					IdempotencyKey: "cancel-1", ExpectedConversationVersion: queued.GetConversationVersion(),
				})
				if err != nil {
					t.Fatal(err)
				}
			} else {
				db.Model(&persistence.AgentTurn{}).Where("id = ?", active.GetTurnId()).
					Update("status", string(domain.TurnStatusCompleted))
				if _, err := svc.AdmitNext(ctx, "ptid:actor-1", "conversation-1"); err != nil {
					t.Fatal(err)
				}
			}
			_, err := svc.Edit(ctx, "ptid:actor-1", editQueueRequest(queued))
			requireQueueErrorCode(t, err, errcode.AgentLifecycleTerminalMutation)
			var turn persistence.AgentTurn
			db.First(&turn, "id = ?", queued.GetTurnId())
			if turn.UserInput == nil || *turn.UserInput != "original" {
				t.Fatal("late edit replaced a settled input")
			}
		})
	}
}

func TestQueuedTurnEditedPayloadRevalidatesAuthorityBeforePromotion(t *testing.T) {
	db, svc, active, queued := queueEditFixture(t)
	ctx := context.Background()
	request := editQueueRequest(queued)
	if _, err := svc.Edit(ctx, "ptid:actor-1", request); err != nil {
		t.Fatal(err)
	}
	db.Model(&persistence.AgentTurn{}).Where("id = ?", active.GetTurnId()).
		Update("status", string(domain.TurnStatusCompleted))
	svc.setTestRequestPreflight(func(_ context.Context, _ string, req *model.ExecuteTurnRequest) error {
		if req.GetUserInput() != request.GetUserInput() || req.GetClientCapabilitySessionId() != "lease-1" {
			t.Fatal("revalidation did not receive edited input and original lease")
		}
		return errcode.New(errcode.AgentInvalidSourceState, 409, "revoked authority", nil)
	})
	promoted, err := svc.AdmitNext(ctx, "ptid:actor-1", "conversation-1")
	if promoted != nil || err == nil {
		t.Fatal("revoked queue dispatched")
	}
	var turn persistence.AgentTurn
	db.First(&turn, "id = ?", queued.GetTurnId())
	if turn.Status != string(domain.TurnStatusQueued) {
		t.Fatalf("rejected request was consumed: %s", turn.Status)
	}
	queue, err := svc.List(ctx, "ptid:actor-1", "conversation-1")
	if err != nil || !queue.Paused || len(queue.Entries) != 1 || queue.Entries[0].AdmissionErrorCode == "" {
		t.Fatalf("rejected queue was not retained and paused: %v %v", queue, err)
	}
	var attempts int64
	db.Model(&persistence.TurnAttempt{}).Where("turn_id = ?", queued.GetTurnId()).Count(&attempts)
	if attempts != 0 {
		t.Fatal("rejected queue acquired an execution attempt")
	}
}

func TestQueueOnlyIdleStartsAndUnknownIntentRejectsWithoutMutation(t *testing.T) {
	db := openTurnAdmissionDB(t, t.Name())
	seedAdmissionConversation(t, db)
	svc := newTurnAdmissionServiceWithDB(db)
	request := admissionRequest("invalid", "input")
	request.AdmissionIntent = model.TurnAdmissionIntent(99)
	_, err := svc.Admit(context.Background(), "ptid:actor-1", request)
	requireQueueErrorCode(t, err, errcode.AgentInvalidRequest)
	request.AdmissionIntent = model.TurnAdmissionIntent_TURN_ADMISSION_INTENT_QUEUE_ONLY
	admission, err := svc.Admit(context.Background(), "ptid:actor-1", request)
	if err != nil || admission.GetStatus() != model.TurnAdmissionStatus_TURN_ADMISSION_STATUS_STARTED {
		t.Fatalf("idle queue-only did not return actual STARTED: %v %v", admission, err)
	}
}

func TestQueueOnlyDoesNotJumpPendingWorkBetweenTurns(t *testing.T) {
	db, svc, active, queued := queueEditFixture(t)
	db.Model(&persistence.AgentTurn{}).Where("id = ?", active.GetTurnId()).
		Update("status", string(domain.TurnStatusCompleted))
	request := admissionRequest("next", "next queued input")
	request.AdmissionIntent = model.TurnAdmissionIntent_TURN_ADMISSION_INTENT_QUEUE_ONLY
	next, err := svc.Admit(context.Background(), "ptid:actor-1", request)
	if err != nil || next.GetStatus() != model.TurnAdmissionStatus_TURN_ADMISSION_STATUS_QUEUED ||
		next.GetQueueEntry().GetQueuePosition() != 2 ||
		next.GetQueueEntry().GetQueueSequence() <= queued.GetQueueEntry().GetQueueSequence() {
		t.Fatalf("queue-only jumped existing pending work: %v %v", next, err)
	}
}

func TestQueuedTurnEditRollsBackWhenCommandPersistenceFails(t *testing.T) {
	db, svc, _, queued := queueEditFixture(t)
	if err := db.Callback().Create().Before("gorm:create").Register("reject-queue-edit-command", func(tx *gorm.DB) {
		if tx.Statement.Table == "agent_revision_commands" {
			tx.AddError(errors.New("injected edit command persistence failure"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Edit(context.Background(), "ptid:actor-1", editQueueRequest(queued)); err == nil {
		t.Fatal("edit committed without its replay command")
	}
	list, err := svc.List(context.Background(), "ptid:actor-1", "conversation-1")
	if err != nil || list.GetConversationVersion() != queued.GetConversationVersion() ||
		list.GetEntries()[0].GetRevision() != 1 || list.GetEntries()[0].GetUserInput() != "original" {
		t.Fatalf("partial edit persisted: %v %v", list, err)
	}
	var turn persistence.AgentTurn
	db.First(&turn, "id = ?", queued.GetTurnId())
	if turn.UserInput == nil || *turn.UserInput != "original" {
		t.Fatal("bound Turn input escaped transaction rollback")
	}
}
