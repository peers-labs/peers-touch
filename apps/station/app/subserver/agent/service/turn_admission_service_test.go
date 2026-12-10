package service

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"testing"
	"time"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

func openTurnAdmissionDB(t *testing.T, name string) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open("file:"+name+"?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open admission db: %v", err)
	}
	if err := db.AutoMigrate(
		&persistence.Conversation{},
		&persistence.AgentMessage{},
		&persistence.AgentTurn{},
		&persistence.TurnAttempt{},
		&persistence.TurnQueueEntry{},
		&persistence.AgentTurnAmendment{},
		&persistence.RevisionCommand{},
		&persistence.BrowserSession{},
	); err != nil {
		t.Fatalf("migrate admission db: %v", err)
	}
	return db
}

func seedAdmissionConversation(t *testing.T, db *gorm.DB) {
	t.Helper()
	if err := db.Create(&persistence.Conversation{
		ID:         "conversation-1",
		AgentID:    "agent-1",
		ActorPTID:  "ptid:actor-1",
		Title:      "Queue",
		ProviderID: "provider-1",
		Status:     "active",
		Version:    1,
		CreatedAt:  time.Now().UTC(),
		UpdatedAt:  time.Now().UTC(),
	}).Error; err != nil {
		t.Fatalf("seed conversation: %v", err)
	}
}

func admissionRequest(key string, input string) *model.ExecuteTurnRequest {
	return &model.ExecuteTurnRequest{
		ConversationId:       "conversation-1",
		AgentId:              "agent-1",
		UserInput:            input,
		ClientIdempotencyKey: key,
		Provider:             stringPointerValue("provider-1"),
		Model:                stringPointerValue("model-1"),
	}
}

func testAdmissionSelection(request *model.ExecuteTurnRequest) *TurnModelSelection {
	provider, modelID := request.GetProvider(), request.GetModel()
	if provider == "" && modelID == "" {
		provider, modelID = "provider-1", "model-1"
	}
	return &TurnModelSelection{ProviderID: provider, ModelID: modelID, Source: modelSelectionExplicit}
}

func newTurnAdmissionServiceWithDB(db *gorm.DB) *TurnAdmissionService {
	s := NewTurnAdmissionService()
	s.db = db
	s.setTestRequestPreflight(func(context.Context, string, *model.ExecuteTurnRequest) error { return nil })
	return s
}

func (s *TurnAdmissionService) setTestRequestPreflight(
	validate func(context.Context, string, *model.ExecuteTurnRequest) error,
) {
	s.SetRequestPreflight(func(ctx context.Context, actorID string, request *model.ExecuteTurnRequest) (*TurnModelSelection, error) {
		if err := validate(ctx, actorID, request); err != nil {
			return nil, err
		}
		return testAdmissionSelection(request), nil
	})
}

func TestTurnAdmissionStartsOneAndQueuesFIFO(t *testing.T) {
	db := openTurnAdmissionDB(t, "turn_admission_fifo")
	seedAdmissionConversation(t, db)
	svc := newTurnAdmissionServiceWithDB(db)

	first, err := svc.Admit(
		context.Background(),
		"ptid:actor-1",
		admissionRequest("first", "one"),
	)
	if err != nil {
		t.Fatalf("admit first: %v", err)
	}
	if first.GetStatus() != model.TurnAdmissionStatus_TURN_ADMISSION_STATUS_STARTED ||
		first.GetTurnId() == "" {
		t.Fatalf("first turn was not started: %+v", first)
	}

	// Cross the irreversible dispatch fence; subsequent admissions queue.
	if _, err := svc.ClaimTurnAmendments(
		context.Background(),
		"ptid:actor-1",
		"agent-1",
		"conversation-1",
		first.GetTurnId(),
	); err != nil {
		t.Fatalf("claim first turn amendments: %v", err)
	}

	second, err := svc.Admit(
		context.Background(),
		"ptid:actor-1",
		admissionRequest("second", "two"),
	)
	if err != nil {
		t.Fatalf("queue second: %v", err)
	}
	if second.GetStatus() != model.TurnAdmissionStatus_TURN_ADMISSION_STATUS_QUEUED ||
		second.GetQueueEntry().GetQueuePosition() != 1 {
		t.Fatalf("second turn was not queued first: %+v", second)
	}

	third, err := svc.Admit(
		context.Background(),
		"ptid:actor-1",
		admissionRequest("third", "three"),
	)
	if err != nil {
		t.Fatalf("queue third: %v", err)
	}
	if third.GetQueueEntry().GetQueuePosition() != 2 ||
		third.GetQueueEntry().GetQueueSequence() <= second.GetQueueEntry().GetQueueSequence() {
		t.Fatalf("queue order is not monotonic: second=%+v third=%+v", second, third)
	}

	listed, err := svc.List(context.Background(), "ptid:actor-1", "conversation-1")
	if err != nil {
		t.Fatalf("list queue: %v", err)
	}
	if len(listed.GetEntries()) != 2 ||
		listed.GetEntries()[0].GetQueueEntryId() != second.GetQueueEntry().GetQueueEntryId() ||
		listed.GetEntries()[1].GetQueueEntryId() != third.GetQueueEntry().GetQueueEntryId() {
		t.Fatalf("unexpected FIFO projection: %+v", listed)
	}
}

func TestTurnAdmissionRejectsAttachmentBeforePersistence(t *testing.T) {
	db := openTurnAdmissionDB(t, "turn_admission_attachment_preflight")
	seedAdmissionConversation(t, db)
	svc := newTurnAdmissionServiceWithDB(db)
	svc.setTestRequestPreflight(func(context.Context, string, *model.ExecuteTurnRequest) error {
		return attachmentRejected("attachment-1", "attachment checksum mismatch")
	})
	request := admissionRequest("attachment-rejected", "inspect")
	request.Attachments = []*model.AgentAttachmentRef{{
		AttachmentId: "attachment-1",
		ObjectRef:    "oss:cas/01/object",
	}}

	_, err := svc.Admit(context.Background(), "ptid:actor-1", request)
	if err == nil {
		t.Fatal("expected attachment preflight rejection")
	}
	var bizErr *errcode.BizError
	if !errors.As(err, &bizErr) ||
		bizErr.Code != errcode.AgentAttachmentRejected ||
		bizErr.Payload == nil ||
		bizErr.Payload.GetDetails()["attachment_id"] != "attachment-1" ||
		bizErr.Payload.GetDetails()["reason_code"] != "attachment_checksum_mismatch" {
		t.Fatalf("attachment preflight rejection lost typed details: %T %v", err, err)
	}
	var turnCount int64
	if err := db.Model(&persistence.AgentTurn{}).Count(&turnCount).Error; err != nil {
		t.Fatalf("count turns: %v", err)
	}
	var attemptCount int64
	if err := db.Model(&persistence.TurnAttempt{}).Count(&attemptCount).Error; err != nil {
		t.Fatalf("count attempts: %v", err)
	}
	var queueEntryCount int64
	if err := db.Model(&persistence.TurnQueueEntry{}).Count(&queueEntryCount).Error; err != nil {
		t.Fatalf("count queue entries: %v", err)
	}
	var messageCount int64
	if err := db.Model(&persistence.AgentMessage{}).Count(&messageCount).Error; err != nil {
		t.Fatalf("count messages: %v", err)
	}
	var conversation persistence.Conversation
	if err := db.First(&conversation, "id = ?", "conversation-1").Error; err != nil {
		t.Fatalf("read conversation: %v", err)
	}
	if turnCount != 0 ||
		attemptCount != 0 ||
		queueEntryCount != 0 ||
		messageCount != 0 ||
		conversation.Version != 1 {
		t.Fatalf(
			"rejected attachment produced persistence side effects: turns=%d attempts=%d queue=%d messages=%d conversation_version=%d",
			turnCount,
			attemptCount,
			queueEntryCount,
			messageCount,
			conversation.Version,
		)
	}
}

func TestTurnAdmissionRejectsRetiredContextReferenceBeforePersistence(t *testing.T) {
	db := openTurnAdmissionDB(t, "turn_admission_invalid_reference_preflight")
	seedAdmissionConversation(t, db)
	svc := newTurnAdmissionServiceWithDB(db)
	turnService := &TurnService{}
	svc.SetRequestPreflight(turnService.ResolveTurnAdmission)
	const token = "@file:private/notes.txt"

	_, err := svc.Admit(
		context.Background(),
		"ptid:actor-1",
		admissionRequest("invalid-reference", "Inspect "+token),
	)
	assertContextInvalidReferenceError(t, err, "file", token)

	for name, record := range map[string]interface{}{
		"turn":        &persistence.AgentTurn{},
		"attempt":     &persistence.TurnAttempt{},
		"queue entry": &persistence.TurnQueueEntry{},
		"message":     &persistence.AgentMessage{},
	} {
		var count int64
		if err := db.Model(record).Count(&count).Error; err != nil {
			t.Fatalf("count %s rows: %v", name, err)
		}
		if count != 0 {
			t.Fatalf("invalid reference persisted %d %s rows", count, name)
		}
	}
	var conversation persistence.Conversation
	if err := db.First(&conversation, "id = ?", "conversation-1").Error; err != nil {
		t.Fatalf("read conversation: %v", err)
	}
	if conversation.Version != 1 {
		t.Fatalf(
			"invalid reference changed conversation version to %d",
			conversation.Version,
		)
	}
}

func TestTurnAdmissionRejectsInputOverflowBeforePersistence(t *testing.T) {
	db := openTurnAdmissionDB(t, "turn_admission_input_overflow")
	seedAdmissionConversation(t, db)
	svc := newTurnAdmissionServiceWithDB(db)
	svc.setTestRequestPreflight(func(
		context.Context,
		string,
		*model.ExecuteTurnRequest,
	) error {
		return errcode.NewContextOverflow(1, 2)
	})

	_, err := svc.Admit(
		context.Background(),
		"ptid:actor-1",
		admissionRequest("input-overflow", "oversized"),
	)
	if err == nil {
		t.Fatal("expected input overflow rejection")
	}
	var bizErr *errcode.BizError
	if !errors.As(err, &bizErr) ||
		bizErr.Code != errcode.AgentContextOverflow ||
		bizErr.Payload == nil ||
		bizErr.Payload.GetLocaleKey() != errcode.AgentContextOverflowLocaleKey ||
		bizErr.Payload.GetRetryable() ||
		!bizErr.Payload.GetTerminal() ||
		len(bizErr.Payload.GetDetails()) != 2 ||
		bizErr.Payload.GetDetails()["limit_tokens"] != "1" ||
		bizErr.Payload.GetDetails()["actual_tokens"] != "2" {
		t.Fatalf("input overflow rejection lost typed details: %T %v", err, err)
	}
	for name, record := range map[string]interface{}{
		"turn":        &persistence.AgentTurn{},
		"attempt":     &persistence.TurnAttempt{},
		"queue entry": &persistence.TurnQueueEntry{},
		"message":     &persistence.AgentMessage{},
	} {
		var count int64
		if err := db.Model(record).Count(&count).Error; err != nil {
			t.Fatalf("count %s rows: %v", name, err)
		}
		if count != 0 {
			t.Fatalf("input overflow persisted %d %s rows", count, name)
		}
	}
	var conversation persistence.Conversation
	if err := db.First(&conversation, "id = ?", "conversation-1").Error; err != nil {
		t.Fatalf("read conversation: %v", err)
	}
	if conversation.Version != 1 {
		t.Fatalf(
			"input overflow changed conversation version to %d",
			conversation.Version,
		)
	}
}

func TestTurnAdmissionReplaysBeforeAttachmentRevalidation(t *testing.T) {
	db := openTurnAdmissionDB(t, "turn_admission_attachment_replay")
	seedAdmissionConversation(t, db)
	svc := newTurnAdmissionServiceWithDB(db)
	preflightCalls := 0
	svc.setTestRequestPreflight(func(context.Context, string, *model.ExecuteTurnRequest) error {
		preflightCalls++
		if preflightCalls > 1 {
			return attachmentRejected("attachment-1", "attachment expired after admission")
		}
		return nil
	})
	request := admissionRequest("attachment-replay", "inspect")
	request.Attachments = []*model.AgentAttachmentRef{{
		AttachmentId: "attachment-1",
		ObjectRef:    "oss:cas/01/object",
	}}

	first, err := svc.Admit(context.Background(), "ptid:actor-1", request)
	if err != nil {
		t.Fatalf("initial attachment admission: %v", err)
	}
	replayed, err := svc.Admit(context.Background(), "ptid:actor-1", request)
	if err != nil {
		t.Fatalf("replay must not depend on mutable attachment state: %v", err)
	}
	if replayed.GetStatus() != model.TurnAdmissionStatus_TURN_ADMISSION_STATUS_REPLAYED ||
		replayed.GetTurnId() != first.GetTurnId() ||
		preflightCalls != 1 {
		t.Fatalf("unexpected attachment replay: first=%+v replay=%+v preflights=%d", first, replayed, preflightCalls)
	}
}

func TestTurnAdmissionIdempotencyAndCapacity(t *testing.T) {
	db := openTurnAdmissionDB(t, "turn_admission_capacity")
	seedAdmissionConversation(t, db)
	svc := newTurnAdmissionServiceWithDB(db)
	first, err := svc.Admit(
		context.Background(),
		"ptid:actor-1",
		admissionRequest("active", "active"),
	)
	if err != nil {
		t.Fatalf("admit active: %v", err)
	}
	_, err = svc.Admit(
		context.Background(),
		"ptid:actor-1",
		admissionRequest("active", "different"),
	)
	requireAdmissionDuplicateConflict(t, err, "active", first.GetTurnId())

	// After the dispatch fence, follow-up admissions must reach the queue.
	if _, err := svc.ClaimTurnAmendments(
		context.Background(),
		"ptid:actor-1",
		"agent-1",
		"conversation-1",
		first.GetTurnId(),
	); err != nil {
		t.Fatalf("cross active dispatch fence: %v", err)
	}

	var firstQueued *model.TurnAdmission
	for index := uint32(0); index < turnQueueCapacity; index++ {
		key := fmt.Sprintf("queued-%d", index)
		admission, err := svc.Admit(
			context.Background(),
			"ptid:actor-1",
			admissionRequest(key, key),
		)
		if err != nil {
			t.Fatalf("queue %d: %v", index, err)
		}
		if index == 0 {
			firstQueued = admission
		}
	}

	if firstQueued == nil || firstQueued.GetQueueEntry() == nil {
		t.Fatal("first queued admission is missing")
	}

	replayed, err := svc.Admit(
		context.Background(),
		"ptid:actor-1",
		admissionRequest("queued-0", "queued-0"),
	)
	if err != nil ||
		replayed.GetStatus() != model.TurnAdmissionStatus_TURN_ADMISSION_STATUS_QUEUED ||
		replayed.GetTurnId() != firstQueued.GetTurnId() ||
		replayed.GetQueueEntry().GetQueuePosition() != 1 {
		t.Fatalf("same-payload resubmit must resolve to the queued turn: admission=%+v err=%v", replayed, err)
	}
	_, err = svc.Admit(
		context.Background(),
		"ptid:actor-1",
		admissionRequest("queued-0", "different"),
	)
	requireAdmissionDuplicateConflict(
		t,
		err,
		"queued-0",
		firstQueued.GetQueueEntry().GetQueueEntryId(),
	)
	_, err = svc.Admit(
		context.Background(),
		"ptid:actor-1",
		admissionRequest("overflow", "overflow"),
	)
	if !hasAdmissionCode(err, errcode.AgentQueueFull) {
		t.Fatalf("queue overflow did not fail with queue-full: %v", err)
	}
	var queueFull *errcode.BizError
	if !errors.As(err, &queueFull) || queueFull.Payload == nil {
		t.Fatalf("queue overflow did not preserve typed payload: %v", err)
	}
	if queueFull.Payload.GetError() != errcode.AgentQueueFullLocaleKey ||
		queueFull.Payload.GetErrorType() != string(errcode.AgentQueueFull) ||
		queueFull.Payload.GetLocaleKey() != errcode.AgentQueueFullLocaleKey ||
		!queueFull.Payload.GetRetryable() ||
		!queueFull.Payload.GetTerminal() ||
		len(queueFull.Payload.GetDetails()) != 2 ||
		queueFull.Payload.GetDetails()["conversation_id"] != "conversation-1" ||
		queueFull.Payload.GetDetails()["capacity"] != fmt.Sprint(turnQueueCapacity) {
		t.Fatalf("queue overflow typed payload = %+v", queueFull.Payload)
	}
}

func TestTurnAdmissionCancelAndAdmitNext(t *testing.T) {
	db := openTurnAdmissionDB(t, "turn_admission_cancel_dequeue")
	seedAdmissionConversation(t, db)
	svc := newTurnAdmissionServiceWithDB(db)
	active, err := svc.Admit(
		context.Background(),
		"ptid:actor-1",
		admissionRequest("active", "active"),
	)
	if err != nil {
		t.Fatalf("admit active: %v", err)
	}
	if _, err := svc.ClaimTurnAmendments(
		context.Background(),
		"ptid:actor-1",
		"agent-1",
		"conversation-1",
		active.GetTurnId(),
	); err != nil {
		t.Fatalf("cross active dispatch fence: %v", err)
	}
	queued, err := svc.Admit(
		context.Background(),
		"ptid:actor-1",
		admissionRequest("queued", "queued"),
	)
	if err != nil {
		t.Fatalf("queue turn: %v", err)
	}
	if queued.GetStatus() != model.TurnAdmissionStatus_TURN_ADMISSION_STATUS_QUEUED ||
		queued.GetTurnId() == "" ||
		queued.GetTurnId() != queued.GetQueueEntry().GetAdmittedTurnId() {
		t.Fatalf("queued admission must carry the pre-bound turn id: %+v", queued)
	}
	var preBoundTurn persistence.AgentTurn
	if err := db.First(&preBoundTurn, "id = ?", queued.GetTurnId()).Error; err != nil {
		t.Fatalf("pre-bound queued turn not created at enqueue: %v", err)
	}
	if preBoundTurn.Status != string(domain.TurnStatusQueued) {
		t.Fatalf("pre-bound turn status = %q, want queued", preBoundTurn.Status)
	}
	var conversation persistence.Conversation
	if err := db.First(&conversation, "id = ?", "conversation-1").Error; err != nil {
		t.Fatalf("load conversation: %v", err)
	}
	cancelled, err := svc.Cancel(
		context.Background(),
		"ptid:actor-1",
		&model.CancelQueuedTurnRequest{
			ConversationId:              "conversation-1",
			QueueEntryId:                queued.GetQueueEntry().GetQueueEntryId(),
			IdempotencyKey:              "cancel-1",
			ExpectedConversationVersion: conversation.Version,
		},
	)
	if err != nil || cancelled.GetEntry().GetStatus() != model.TurnQueueStatus_TURN_QUEUE_STATUS_CANCELLED {
		t.Fatalf("cancel queued turn: response=%+v err=%v", cancelled, err)
	}
	replayedCancel, err := svc.Cancel(
		context.Background(),
		"ptid:actor-1",
		&model.CancelQueuedTurnRequest{
			ConversationId:              "conversation-1",
			QueueEntryId:                queued.GetQueueEntry().GetQueueEntryId(),
			IdempotencyKey:              "cancel-1",
			ExpectedConversationVersion: conversation.Version,
		},
	)
	if err != nil || !replayedCancel.GetReplayed() {
		t.Fatalf("cancel replay must ignore the advanced version: response=%+v err=%v", replayedCancel, err)
	}
	if err := db.First(&preBoundTurn, "id = ?", queued.GetTurnId()).Error; err != nil {
		t.Fatalf("reload cancelled pre-bound turn: %v", err)
	}
	if preBoundTurn.Status != string(domain.TurnStatusCancelled) || preBoundTurn.EndedAt == nil {
		t.Fatalf("cancelled pre-bound turn = status %q ended %v, want cancelled with ended_at",
			preBoundTurn.Status, preBoundTurn.EndedAt)
	}

	nextQueued, err := svc.Admit(
		context.Background(),
		"ptid:actor-1",
		admissionRequest("next", "next"),
	)
	if err != nil {
		t.Fatalf("queue next turn: %v", err)
	}
	if err := db.Model(&persistence.AgentTurn{}).
		Where("id = ?", active.GetTurnId()).
		Updates(map[string]interface{}{
			"status":   "completed",
			"ended_at": time.Now().UTC(),
		}).Error; err != nil {
		t.Fatalf("complete active turn: %v", err)
	}
	next, err := svc.AdmitNext(
		context.Background(),
		"ptid:actor-1",
		"conversation-1",
	)
	if err != nil {
		t.Fatalf("admit next: %v", err)
	}
	if next == nil ||
		next.Admission.GetTurnId() == "" ||
		next.Admission.GetTurnId() != nextQueued.GetTurnId() ||
		next.Admission.GetQueueEntry().GetQueueEntryId() != nextQueued.GetQueueEntry().GetQueueEntryId() ||
		next.Request.GetUserInput() != "next" {
		t.Fatalf("unexpected next admission: %+v", next)
	}
	var promotedTurn persistence.AgentTurn
	if err := db.First(&promotedTurn, "id = ?", next.Admission.GetTurnId()).Error; err != nil {
		t.Fatalf("load promoted turn: %v", err)
	}
	if promotedTurn.Status != string(domain.TurnStatusRunning) {
		t.Fatalf("promoted pre-bound turn status = %q, want running", promotedTurn.Status)
	}
}

func TestTurnAdmissionRetainsQueuedEntryWhenAttachmentExpiresBeforeDequeue(t *testing.T) {
	db := openTurnAdmissionDB(t, "turn_admission_attachment_expiry")
	seedAdmissionConversation(t, db)
	svc := newTurnAdmissionServiceWithDB(db)
	reject := false
	svc.setTestRequestPreflight(func(context.Context, string, *model.ExecuteTurnRequest) error {
		if reject {
			return attachmentRejected("attachment-1", "attachment expired before dequeue")
		}
		return nil
	})

	active, err := svc.Admit(context.Background(), "ptid:actor-1", admissionRequest("active", "active"))
	if err != nil {
		t.Fatalf("admit active: %v", err)
	}
	if _, err := svc.ClaimTurnAmendments(
		context.Background(),
		"ptid:actor-1",
		"agent-1",
		"conversation-1",
		active.GetTurnId(),
	); err != nil {
		t.Fatalf("cross active dispatch fence: %v", err)
	}
	queuedRequest := admissionRequest("queued-attachment", "inspect")
	queuedRequest.Attachments = []*model.AgentAttachmentRef{{
		AttachmentId: "attachment-1",
		ObjectRef:    "oss:cas/01/object",
	}}
	queued, err := svc.Admit(context.Background(), "ptid:actor-1", queuedRequest)
	if err != nil {
		t.Fatalf("queue attachment turn: %v", err)
	}
	if err := db.Model(&persistence.AgentTurn{}).
		Where("id = ?", active.GetTurnId()).
		Updates(map[string]interface{}{
			"status":   string(domain.TurnStatusCompleted),
			"ended_at": time.Now().UTC(),
		}).Error; err != nil {
		t.Fatalf("complete active turn: %v", err)
	}

	reject = true
	if _, err := svc.AdmitNext(context.Background(), "ptid:actor-1", "conversation-1"); err == nil {
		t.Fatal("expected expired queued attachment to be rejected")
	}
	var entry persistence.TurnQueueEntry
	if err := db.First(&entry, "id = ?", queued.GetQueueEntry().GetQueueEntryId()).Error; err != nil {
		t.Fatalf("load rejected queue entry: %v", err)
	}
	if entry.Status != queueStatusPending || entry.AdmissionErrorCode == "" {
		t.Fatalf("queue status = %q, want retained pending error", entry.Status)
	}
	var rejectedTurn persistence.AgentTurn
	if err := db.First(&rejectedTurn, "id = ?", queued.GetTurnId()).Error; err != nil {
		t.Fatalf("load rejected pre-bound turn: %v", err)
	}
	if rejectedTurn.Status != string(domain.TurnStatusQueued) || rejectedTurn.EndedAt != nil {
		t.Fatalf("rejected pre-bound turn = status %q ended %v, want queued without ended_at",
			rejectedTurn.Status, rejectedTurn.EndedAt)
	}
	var runningCount int64
	if err := db.Model(&persistence.AgentTurn{}).
		Where("status IN ?", []string{
			string(domain.TurnStatusRunning),
			string(domain.TurnStatusWaitingLocalTool),
		}).
		Count(&runningCount).Error; err != nil {
		t.Fatalf("count active turns: %v", err)
	}
	if runningCount != 0 {
		t.Fatalf("rejected queued attachment left active turns: %d", runningCount)
	}
	var conversation persistence.Conversation
	if err := db.First(&conversation, "id = ?", "conversation-1").Error; err != nil {
		t.Fatalf("load conversation: %v", err)
	}
	if conversation.QueuedTurnCount != 1 || !conversation.QueuePaused {
		t.Fatalf("queued turn count = %d, want 1 in paused queue", conversation.QueuedTurnCount)
	}
}

func hasAdmissionCode(err error, code errcode.Code) bool {
	var biz *errcode.BizError
	return errors.As(err, &biz) && biz.Code == code
}

func requireAdmissionDuplicateConflict(
	t *testing.T,
	err error,
	idempotencyKey string,
	existingCommandID string,
) {
	t.Helper()
	var biz *errcode.BizError
	if !errors.As(err, &biz) {
		t.Fatalf("expected duplicate conflict, got %v", err)
	}
	idempotencyKeyHash := fmt.Sprintf(
		"%x",
		sha256.Sum256([]byte(idempotencyKey)),
	)
	if biz.Code != errcode.AgentIdempotencyConflict ||
		biz.Payload == nil ||
		biz.Payload.GetError() != errcode.AgentAdmissionDuplicateConflictLocaleKey ||
		biz.Payload.GetErrorType() != string(errcode.AgentAdmissionDuplicateConflict) ||
		biz.Payload.GetLocaleKey() != errcode.AgentAdmissionDuplicateConflictLocaleKey ||
		biz.Payload.GetRetryable() ||
		!biz.Payload.GetTerminal() ||
		len(biz.Payload.GetDetails()) != 2 ||
		biz.Payload.GetDetails()["idempotency_key_hash"] != idempotencyKeyHash ||
		biz.Payload.GetDetails()["existing_command_id"] != existingCommandID {
		t.Fatalf("unexpected duplicate conflict: %+v", biz)
	}
}

func admissionRequestWithAttachment(key, input, objectRef string) *model.ExecuteTurnRequest {
	request := admissionRequest(key, input)
	request.Attachments = []*model.AgentAttachmentRef{{
		AttachmentId: "attachment-" + key,
		ObjectRef:    objectRef,
	}}
	return request
}

func TestTurnAdmissionAmendsBeforeDispatchFence(t *testing.T) {
	db := openTurnAdmissionDB(t, "turn_admission_amend")
	seedAdmissionConversation(t, db)
	svc := newTurnAdmissionServiceWithDB(db)

	first, err := svc.Admit(
		context.Background(),
		"ptid:actor-1",
		admissionRequest("first", "one"),
	)
	if err != nil || first.GetStatus() != model.TurnAdmissionStatus_TURN_ADMISSION_STATUS_STARTED {
		t.Fatalf("first admission = %+v err=%v", first, err)
	}

	second, err := svc.Admit(
		context.Background(),
		"ptid:actor-1",
		admissionRequestWithAttachment("second", "two", "oss:cas/amend-2"),
	)
	if err != nil {
		t.Fatalf("amend second: %v", err)
	}
	if second.GetStatus() != model.TurnAdmissionStatus_TURN_ADMISSION_STATUS_AMENDED ||
		second.GetTurnId() != first.GetTurnId() ||
		second.GetAmendedCount() != 1 {
		t.Fatalf("second admission was not amended into the running turn: %+v", second)
	}

	third, err := svc.Admit(
		context.Background(),
		"ptid:actor-1",
		admissionRequest("third", "three"),
	)
	if err != nil || third.GetStatus() != model.TurnAdmissionStatus_TURN_ADMISSION_STATUS_AMENDED ||
		third.GetAmendedCount() != 2 {
		t.Fatalf("third admission = %+v err=%v", third, err)
	}

	// Idempotent replay of the amendment key resolves to AMENDED.
	replayed, err := svc.Admit(
		context.Background(),
		"ptid:actor-1",
		admissionRequestWithAttachment("second", "two", "oss:cas/amend-2"),
	)
	if err != nil || replayed.GetStatus() != model.TurnAdmissionStatus_TURN_ADMISSION_STATUS_AMENDED ||
		replayed.GetTurnId() != first.GetTurnId() {
		t.Fatalf("amendment replay = %+v err=%v", replayed, err)
	}

	claimed, err := svc.ClaimTurnAmendments(
		context.Background(),
		"ptid:actor-1",
		"agent-1",
		"conversation-1",
		first.GetTurnId(),
	)
	if err != nil {
		t.Fatalf("claim amendments: %v", err)
	}
	if len(claimed) != 2 {
		t.Fatalf("claimed %d amendments, want 2", len(claimed))
	}
	if claimed[0].GetUserInput() != "two" ||
		len(claimed[0].GetAttachments()) != 1 ||
		claimed[0].GetAttachments()[0].GetObjectRef() != "oss:cas/amend-2" {
		t.Fatalf("first claimed amendment payload mismatch: %+v", claimed[0])
	}
	if claimed[1].GetUserInput() != "three" {
		t.Fatalf("second claimed amendment payload mismatch: %+v", claimed[1])
	}

	// Claim is idempotent: the fence stays crossed for the turn's lifetime.
	reclaimed, err := svc.ClaimTurnAmendments(
		context.Background(),
		"ptid:actor-1",
		"agent-1",
		"conversation-1",
		first.GetTurnId(),
	)
	if err != nil || len(reclaimed) != 0 {
		t.Fatalf("second claim must return no amendments: %+v err=%v", reclaimed, err)
	}

	// After the fence, a new admission queues FIFO.
	queued, err := svc.Admit(
		context.Background(),
		"ptid:actor-1",
		admissionRequest("fourth", "four"),
	)
	if err != nil || queued.GetStatus() != model.TurnAdmissionStatus_TURN_ADMISSION_STATUS_QUEUED {
		t.Fatalf("post-fence admission must queue: %+v err=%v", queued, err)
	}
}

func TestTurnAdmissionQueuesAmendmentWhenToolWaiting(t *testing.T) {
	db := openTurnAdmissionDB(t, "turn_admission_amend_guard_tool")
	seedAdmissionConversation(t, db)
	svc := newTurnAdmissionServiceWithDB(db)

	first, err := svc.Admit(
		context.Background(),
		"ptid:actor-1",
		admissionRequest("first", "one"),
	)
	if err != nil {
		t.Fatalf("admit first: %v", err)
	}

	// A waiting-local-tool turn has already issued an irreversible request.
	if err := db.Model(&persistence.AgentTurn{}).
		Where("id = ?", first.GetTurnId()).
		Update("status", string(domain.TurnStatusWaitingLocalTool)).Error; err != nil {
		t.Fatalf("mark waiting local tool: %v", err)
	}
	second, err := svc.Admit(
		context.Background(),
		"ptid:actor-1",
		admissionRequest("second", "two"),
	)
	if err != nil || second.GetStatus() != model.TurnAdmissionStatus_TURN_ADMISSION_STATUS_QUEUED {
		t.Fatalf("waiting-tool admission must queue: %+v err=%v", second, err)
	}
}

func TestTurnAdmissionNeverAmendsAheadOfQueuedTurn(t *testing.T) {
	db := openTurnAdmissionDB(t, "turn_admission_amend_guard_queue")
	seedAdmissionConversation(t, db)
	svc := newTurnAdmissionServiceWithDB(db)

	first, err := svc.Admit(
		context.Background(),
		"ptid:actor-1",
		admissionRequest("first", "one"),
	)
	if err != nil {
		t.Fatalf("admit first: %v", err)
	}
	// Seed one pending queue entry directly while the first turn is still
	// unfenced: amendment must never jump the FIFO queue.
	now := time.Now().UTC()
	if err := db.Create(&persistence.AgentTurn{
		ID:                   "queued-turn-seed",
		ConversationID:       "conversation-1",
		AgentID:              "agent-1",
		ClientIdempotencyKey: stringPointerValue("seed-queued"),
		UserInput:            stringPointerValue("seed"),
		Status:               string(domain.TurnStatusQueued),
		StartedAt:            now,
	}).Error; err != nil {
		t.Fatalf("seed queued turn: %v", err)
	}
	if err := db.Create(&persistence.TurnQueueEntry{
		ID:                   "queue-seed",
		ConversationID:       "conversation-1",
		AgentID:              "agent-1",
		Ptid:                 "ptid:actor-1",
		ClientIdempotencyKey: "seed-queued",
		RequestPayload:       []byte{0x0a},
		QueueSequence:        1,
		Status:               queueStatusPending,
		AdmittedTurnID:       "queued-turn-seed",
		CreatedAt:            now,
		UpdatedAt:            now,
	}).Error; err != nil {
		t.Fatalf("seed queue entry: %v", err)
	}

	second, err := svc.Admit(
		context.Background(),
		"ptid:actor-1",
		admissionRequest("second", "two"),
	)
	if err != nil || second.GetStatus() != model.TurnAdmissionStatus_TURN_ADMISSION_STATUS_QUEUED ||
		second.GetQueueEntry().GetQueuePosition() != 2 {
		t.Fatalf("admission ahead of queued turn must queue second: %+v err=%v", second, err)
	}
	var amendmentCount int64
	if err := db.Model(&persistence.AgentTurnAmendment{}).
		Where("turn_id = ?", first.GetTurnId()).Count(&amendmentCount).Error; err != nil {
		t.Fatalf("count amendments: %v", err)
	}
	if amendmentCount != 0 {
		t.Fatalf("unexpected amendment recorded ahead of queue: %d", amendmentCount)
	}
}
