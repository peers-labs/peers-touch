package service

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

func originalCancelFixture(t *testing.T) (*gorm.DB, *TurnService, *model.CancelTurnRequest) {
	t.Helper()
	db := openTurnEvidenceDB(t, t.Name())
	if err := db.AutoMigrate(&persistence.ToolBatch{}, &persistence.ToolDispatchOutbox{},
		&persistence.ReceiptRecoveryCredential{}, &persistence.ExecutionStep{}); err != nil {
		t.Fatal(err)
	}
	seedTurnEvidence(t, db, time.Now().UTC().Truncate(time.Millisecond))
	return db, &TurnService{convService: NewConversationService()}, &model.CancelTurnRequest{
		TurnId: "turn-1", ExpectedAttempt: &model.CancelTurnExpectedAttempt{
			ConversationId: "conversation-1", AttemptId: "attempt-1",
		},
	}
}

func originalCancelRows(t *testing.T, db *gorm.DB) []byte {
	t.Helper()
	var turn persistence.AgentTurn
	var attempts []persistence.TurnAttempt
	var events []persistence.TurnEvent
	var messages []persistence.AgentMessage
	for _, read := range []*gorm.DB{
		db.First(&turn, "id = ?", "turn-1"), db.Order("attempt_index").Find(&attempts),
		db.Order("event_seq").Find(&events), db.Order("seq").Find(&messages),
	} {
		if read.Error != nil {
			t.Fatal(read.Error)
		}
	}
	value, err := json.Marshal([]interface{}{turn, attempts, events, messages})
	if err != nil {
		t.Fatal(err)
	}
	return value
}

func TestExactCancelReplaysOriginalEventWithoutMutationOrSignal(t *testing.T) {
	db, svc, request := originalCancelFixture(t)
	original, release := svc.RegisterTurn(context.Background(), request.TurnId)
	defer release()
	if _, err := svc.bindTurnExecutionAttempt(original, request.TurnId, request.ExpectedAttempt.AttemptId); err != nil {
		t.Fatal(err)
	}
	first, err := svc.RequestCancelTurn(context.Background(), "actor-1", request)
	if err != nil {
		t.Fatal(err)
	}
	if first.GetDisposition() != model.TurnCancellationDisposition_TURN_CANCELLATION_DISPOSITION_CANCELLED ||
		first.GetTurn().GetStatus() != model.AgentTurnStatus_AGENT_TURN_STATUS_CANCELLED ||
		first.GetTurn().GetConversationId() != request.ExpectedAttempt.ConversationId ||
		first.GetAttemptId() != request.ExpectedAttempt.AttemptId ||
		first.GetCancellationEventSeq() <= 0 || context.Cause(original) != errExplicitUserCancellation {
		t.Fatalf("first acknowledgement: %v, cause: %v", first, context.Cause(original))
	}
	before := originalCancelRows(t, db)
	// A replacement registration is intentionally installed after the durable
	// cancellation. Exact readback must not signal it or write another event.
	replacement, releaseReplacement := svc.RegisterTurn(context.Background(), request.TurnId)
	defer releaseReplacement()
	for i := 0; i < 2; i++ {
		replay, err := svc.RequestCancelTurn(context.Background(), "actor-1", request)
		if err != nil || !proto.Equal(first, replay) {
			t.Fatalf("replay %d: %v %v", i, replay, err)
		}
	}
	if context.Cause(replacement) != nil || !reflect.DeepEqual(before, originalCancelRows(t, db)) {
		t.Fatal("replay signalled a replacement or mutated original rows")
	}
}

func TestExactCancelRejectsForeignOrIncompleteScopeBeforeWrites(t *testing.T) {
	for _, test := range []struct{ name, actor, conversation, attempt string }{
		{"actor", "another", "conversation-1", "attempt-1"},
		{"conversation", "actor-1", "another", "attempt-1"},
		{"attempt", "actor-1", "conversation-1", "another"},
		{"missing-conversation", "actor-1", "", "attempt-1"},
		{"missing-attempt", "actor-1", "conversation-1", ""},
	} {
		t.Run(test.name, func(t *testing.T) {
			db, svc, request := originalCancelFixture(t)
			before := originalCancelRows(t, db)
			request.ExpectedAttempt.ConversationId = test.conversation
			request.ExpectedAttempt.AttemptId = test.attempt
			execution, release := svc.RegisterTurn(context.Background(), request.TurnId)
			defer release()
			if response, err := svc.RequestCancelTurn(context.Background(), test.actor, request); err == nil || response != nil {
				t.Fatalf("foreign scope accepted: %v %v", response, err)
			}
			if context.Cause(execution) != nil || !reflect.DeepEqual(before, originalCancelRows(t, db)) {
				t.Fatal("rejected cancellation changed original rows or execution")
			}
		})
	}
}

func TestExactCancelCannotCancelSuccessorEvenIfTerminal(t *testing.T) {
	for _, status := range []string{"running", "cancelled", "completed", "interrupted"} {
		t.Run(status, func(t *testing.T) {
			db, svc, request := originalCancelFixture(t)
			if _, err := svc.RequestCancelTurn(context.Background(), "actor-1", request); err != nil {
				t.Fatal(err)
			}
			now := time.Now()
			successor := persistence.TurnAttempt{ID: "attempt-2", TurnID: request.TurnId,
				AttemptIndex: 2, Status: status, StartedAt: now}
			if status != "running" {
				successor.EndedAt = &now
			}
			if err := db.Create(&successor).Error; err != nil {
				t.Fatal(err)
			}
			if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", request.TurnId).
				Update("status", status).Error; err != nil {
				t.Fatal(err)
			}
			before := originalCancelRows(t, db)
			execution, release := svc.RegisterTurn(context.Background(), request.TurnId)
			defer release()
			if response, err := svc.RequestCancelTurn(context.Background(), "actor-1", request); err == nil || response != nil {
				t.Fatalf("old attempt accepted against %s successor: %v %v", status, response, err)
			}
			if context.Cause(execution) != nil || !reflect.DeepEqual(before, originalCancelRows(t, db)) {
				t.Fatal("old cancellation changed successor or original history")
			}
		})
	}
}

func TestExactCancelReplaysLatestAttemptAndPreservesEarlierCancellation(t *testing.T) {
	db, svc, request := originalCancelFixture(t)
	first, err := svc.RequestCancelTurn(context.Background(), "actor-1", request)
	if err != nil {
		t.Fatal(err)
	}
	var originalEvent persistence.TurnEvent
	if err := db.First(&originalEvent, "turn_id = ? AND attempt_id = ?", request.TurnId,
		request.ExpectedAttempt.AttemptId).Error; err != nil {
		t.Fatal(err)
	}
	// Supply the persisted successor boundary of the original retry owner.
	// This source test does not invoke a provider or claim a native retry.
	now := time.Now()
	if err := db.Create(&persistence.TurnAttempt{
		ID: "attempt-2", TurnID: request.TurnId, AttemptIndex: 2, Status: "running", StartedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", request.TurnId).
		Updates(map[string]interface{}{"status": "running", "ended_at": nil, "terminal_reason": ""}).Error; err != nil {
		t.Fatal(err)
	}
	request.ExpectedAttempt.AttemptId = "attempt-2"
	second, err := svc.RequestCancelTurn(context.Background(), "actor-1", request)
	if err != nil || second.GetCancellationEventSeq() <= first.GetCancellationEventSeq() {
		t.Fatalf("latest cancellation: %v %v", second, err)
	}
	before := originalCancelRows(t, db)
	replay, err := svc.RequestCancelTurn(context.Background(), "actor-1", request)
	if err != nil || !proto.Equal(second, replay) || !reflect.DeepEqual(before, originalCancelRows(t, db)) {
		t.Fatalf("latest replay alongside original history: %v %v", replay, err)
	}
	var retainedEvent persistence.TurnEvent
	if err := db.First(&retainedEvent, "id = ?", originalEvent.ID).Error; err != nil ||
		!reflect.DeepEqual(originalEvent, retainedEvent) {
		t.Fatalf("earlier cancellation changed: %v %v", retainedEvent, err)
	}
	var duplicate persistence.TurnEvent
	if err := db.First(&duplicate, "turn_id = ? AND attempt_id = ?", request.TurnId, "attempt-2").Error; err != nil {
		t.Fatal(err)
	}
	duplicate.ID = "duplicate-latest-cancellation"
	duplicate.EventSeq++
	if err := db.Create(&duplicate).Error; err != nil {
		t.Fatal(err)
	}
	before = originalCancelRows(t, db)
	if response, err := svc.RequestCancelTurn(context.Background(), "actor-1", request); err == nil || response != nil ||
		!reflect.DeepEqual(before, originalCancelRows(t, db)) {
		t.Fatalf("duplicate latest acknowledgement accepted: %v %v", response, err)
	}
}

func TestExactCancelRequiresUnambiguousOriginalDurableEvent(t *testing.T) {
	for _, corruption := range []string{"missing", "payload", "row-attempt", "zero-sequence", "outcome", "duplicate"} {
		t.Run(corruption, func(t *testing.T) {
			db, svc, request := originalCancelFixture(t)
			if _, err := svc.RequestCancelTurn(context.Background(), "actor-1", request); err != nil {
				t.Fatal(err)
			}
			var row persistence.TurnEvent
			if err := db.First(&row, "turn_id = ? AND event_type = ?", request.TurnId, "cancelled").Error; err != nil {
				t.Fatal(err)
			}
			var mutation *gorm.DB
			switch corruption {
			case "missing":
				mutation = db.Delete(&row)
			case "payload":
				mutation = db.Model(&row).Update("payload", "{}")
			case "row-attempt":
				mutation = db.Model(&row).Update("attempt_id", "another")
			case "zero-sequence":
				mutation = db.Model(&row).Update("event_seq", 0)
			case "outcome":
				var event TurnEvent
				if err := json.Unmarshal([]byte(row.Payload), &event); err != nil {
					t.Fatal(err)
				}
				event.OutcomeError = []byte(`{"terminal":true}`)
				payload, err := json.Marshal(event)
				if err != nil {
					t.Fatal(err)
				}
				mutation = db.Model(&row).Update("payload", string(payload))
			case "duplicate":
				row.ID = "second-cancelled-event"
				row.EventSeq++
				mutation = db.Create(&row)
			}
			if mutation.Error != nil {
				t.Fatal(mutation.Error)
			}
			before := originalCancelRows(t, db)
			if response, err := svc.RequestCancelTurn(context.Background(), "actor-1", request); err == nil || response != nil {
				t.Fatalf("corrupt acknowledgement accepted: %v %v", response, err)
			}
			if !reflect.DeepEqual(before, originalCancelRows(t, db)) {
				t.Fatal("failed readback mutated original rows")
			}
		})
	}
}

func TestGeneralQueuedCancellationRemainsUnchanged(t *testing.T) {
	db, svc, request := originalCancelFixture(t)
	if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", request.TurnId).
		Update("status", string(domain.TurnStatusQueued)).Error; err != nil {
		t.Fatal(err)
	}
	request.ExpectedAttempt = nil
	before := originalCancelRows(t, db)
	response, err := svc.RequestCancelTurn(context.Background(), "actor-1", request)
	if err != nil || response.GetDisposition() != model.TurnCancellationDisposition_TURN_CANCELLATION_DISPOSITION_UNCHANGED ||
		response.GetCancellationEventSeq() != 0 || response.GetTurn().GetStatus() != model.AgentTurnStatus_AGENT_TURN_STATUS_QUEUED {
		t.Fatalf("queued cancellation: %v %v", response, err)
	}
	if !reflect.DeepEqual(before, originalCancelRows(t, db)) {
		t.Fatal("queued request changed original rows")
	}
}

type cancellationBoundaryContext struct {
	context.Context
	reached chan struct{}
	proceed chan struct{}
	once    sync.Once
}

func (c *cancellationBoundaryContext) Value(key interface{}) interface{} {
	if _, owned := key.(turnExecutionOwnershipContextKey); owned {
		c.once.Do(func() { close(c.reached) })
		<-c.proceed
	}
	return c.Context.Value(key)
}

type cancellationPublicationBus struct {
	domain.EventBus
	publish func(context.Context, domain.DomainEvent) error
}

func (b cancellationPublicationBus) Publish(ctx context.Context, event domain.DomainEvent) error {
	return b.publish(ctx, event)
}

type cancellationRequestResult struct {
	response *model.CancelTurnResponse
	err      error
}

func awaitCancellationBoundary(t *testing.T, reached <-chan struct{}) {
	t.Helper()
	select {
	case <-reached:
	case <-time.After(3 * time.Second):
		t.Fatal("original cancellation boundary did not complete")
	}
}

func awaitCancellationResult(t *testing.T, results <-chan cancellationRequestResult) cancellationRequestResult {
	t.Helper()
	select {
	case result := <-results:
		return result
	case <-time.After(3 * time.Second):
		t.Fatal("original cancellation did not complete")
		return cancellationRequestResult{}
	}
}

func seedCancellationSuccessor(t *testing.T, db *gorm.DB, turnID string) {
	t.Helper()
	now := time.Now()
	if err := db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&persistence.TurnAttempt{}).Where("turn_id = ? AND ended_at IS NULL", turnID).
			Updates(map[string]interface{}{"status": "failed", "ended_at": now}).Error; err != nil {
			return err
		}
		if err := tx.Create(&persistence.TurnAttempt{
			ID: "attempt-2", TurnID: turnID, AttemptIndex: 2, Status: "running", StartedAt: now,
		}).Error; err != nil {
			return err
		}
		return tx.Model(&persistence.AgentTurn{}).Where("id = ?", turnID).
			Updates(map[string]interface{}{"status": "running", "ended_at": nil, "terminal_reason": ""}).Error
	}); err != nil {
		t.Fatal(err)
	}
}

func observeCancellationSignal(svc *TurnService, turnID string) *atomic.Int64 {
	count := &atomic.Int64{}
	svc.activeTurns.Lock()
	registration := svc.activeTurnCancel[turnID]
	cancel := registration.cancel
	registration.cancel = func(cause error) {
		if errors.Is(cause, errExplicitUserCancellation) {
			count.Add(1)
		}
		cancel(cause)
	}
	svc.activeTurnCancel[turnID] = registration
	svc.activeTurns.Unlock()
	return count
}

func TestGeneralCancelBindsSignalToAttemptAdmittedBeforeTransaction(t *testing.T) {
	db, svc, request := originalCancelFixture(t)
	first, releaseFirst := svc.RegisterTurn(context.Background(), request.TurnId)
	defer releaseFirst()
	if _, err := svc.bindTurnExecutionAttempt(first, request.TurnId, "attempt-1"); err != nil {
		t.Fatal(err)
	}
	firstSignals := observeCancellationSignal(svc, request.TurnId)
	boundary := &cancellationBoundaryContext{
		Context: context.Background(), reached: make(chan struct{}), proceed: make(chan struct{}),
	}
	var releaseBoundary sync.Once
	unblock := func() { releaseBoundary.Do(func() { close(boundary.proceed) }) }
	defer unblock()
	results := make(chan cancellationRequestResult, 1)
	request.ExpectedAttempt = nil
	go func() {
		response, err := svc.RequestCancelTurn(boundary, "actor-1", request)
		results <- cancellationRequestResult{response, err}
	}()
	awaitCancellationBoundary(t, boundary.reached)
	// Original retry's durable boundary wins before cancellation acquires its
	// transaction. Its registered successor must receive the committed signal.
	seedCancellationSuccessor(t, db, request.TurnId)
	second, releaseSecond := svc.RegisterTurn(context.Background(), request.TurnId)
	defer releaseSecond()
	if _, err := svc.bindTurnExecutionAttempt(second, request.TurnId, "attempt-2"); err != nil {
		t.Fatal(err)
	}
	secondSignals := observeCancellationSignal(svc, request.TurnId)
	unblock()
	result := awaitCancellationResult(t, results)
	if result.err != nil || result.response.GetAttemptId() != "attempt-2" ||
		result.response.GetDisposition() != model.TurnCancellationDisposition_TURN_CANCELLATION_DISPOSITION_CANCELLED ||
		context.Cause(second) != errExplicitUserCancellation ||
		firstSignals.Load() != 0 || secondSignals.Load() != 1 {
		t.Fatalf("successor cancellation: %v %v, first=%d second=%d cause=%v",
			result.response, result.err, firstSignals.Load(), secondSignals.Load(), context.Cause(second))
	}
	var event persistence.TurnEvent
	if err := db.First(&event, "turn_id = ? AND event_type = ?", request.TurnId, "cancelled").Error; err != nil ||
		event.AttemptID != "attempt-2" || event.EventSeq != result.response.GetCancellationEventSeq() {
		t.Fatalf("committed successor event: %+v %v", event, err)
	}
}

func TestCancelRetainsCommittedAttemptAcrossPostCommitReplacement(t *testing.T) {
	db, svc, request := originalCancelFixture(t)
	first, releaseFirst := svc.RegisterTurn(context.Background(), request.TurnId)
	defer releaseFirst()
	if _, err := svc.bindTurnExecutionAttempt(first, request.TurnId, "attempt-1"); err != nil {
		t.Fatal(err)
	}
	firstSignals := observeCancellationSignal(svc, request.TurnId)
	published, proceed := make(chan struct{}), make(chan struct{})
	var releasePublication sync.Once
	unblock := func() { releasePublication.Do(func() { close(proceed) }) }
	defer unblock()
	svc.eventBus = cancellationPublicationBus{publish: func(context.Context, domain.DomainEvent) error {
		close(published)
		<-proceed
		return nil
	}}
	results := make(chan cancellationRequestResult, 1)
	go func() {
		response, err := svc.RequestCancelTurn(context.Background(), "actor-1", request)
		results <- cancellationRequestResult{response, err}
	}()
	awaitCancellationBoundary(t, published)
	var committed persistence.TurnAttempt
	if err := db.First(&committed, "id = ?", "attempt-1").Error; err != nil ||
		committed.Status != "cancelled" || committed.EndedAt == nil || firstSignals.Load() != 0 {
		t.Fatalf("original commit-before-signal: %+v %v", committed, err)
	}
	// Registration and binding during original post-commit publication also
	// prove that no registry mutex remains held across notification callbacks.
	seedCancellationSuccessor(t, db, request.TurnId)
	second, releaseSecond := svc.RegisterTurn(context.Background(), request.TurnId)
	defer releaseSecond()
	if _, err := svc.bindTurnExecutionAttempt(second, request.TurnId, "attempt-2"); err != nil {
		t.Fatal(err)
	}
	secondSignals := observeCancellationSignal(svc, request.TurnId)
	unblock()
	result := awaitCancellationResult(t, results)
	if result.err != nil || result.response.GetAttemptId() != "attempt-1" ||
		firstSignals.Load() != 1 || secondSignals.Load() != 0 || context.Cause(second) != nil {
		t.Fatalf("replacement received original cancellation: %v %v, first=%d second=%d cause=%v",
			result.response, result.err, firstSignals.Load(), secondSignals.Load(), context.Cause(second))
	}
}

func TestCancelOwnedContextAcquiresRegistryOnceAndRejectsSupersededExecution(t *testing.T) {
	for _, superseded := range []bool{false, true} {
		t.Run(strconv.FormatBool(superseded), func(t *testing.T) {
			db, svc, request := originalCancelFixture(t)
			execution, release := svc.RegisterTurn(context.Background(), request.TurnId)
			defer release()
			if _, err := svc.bindTurnExecutionAttempt(execution, request.TurnId, "attempt-1"); err != nil {
				t.Fatal(err)
			}
			if superseded {
				_, releaseReplacement := svc.RegisterTurn(context.Background(), request.TurnId)
				defer releaseReplacement()
			}
			before := originalCancelRows(t, db)
			results := make(chan cancellationRequestResult, 1)
			go func() {
				response, err := svc.RequestCancelTurn(execution, "actor-1", request)
				results <- cancellationRequestResult{response, err}
			}()
			result := awaitCancellationResult(t, results)
			if superseded {
				if !errors.Is(result.err, errTurnExecutionSuperseded) || result.response != nil ||
					!reflect.DeepEqual(before, originalCancelRows(t, db)) {
					t.Fatalf("superseded ownership accepted: %v %v", result.response, result.err)
				}
			} else if result.err != nil || context.Cause(execution) != errExplicitUserCancellation ||
				result.response.GetCancellationEventSeq() <= 0 {
				t.Fatalf("owned cancellation: %v %v cause=%v", result.response, result.err, context.Cause(execution))
			}
		})
	}
}

func TestCancelledTurnCannotCreateOrBindDelayedExecutionAttempt(t *testing.T) {
	for _, registrationState := range []string{"unbound", "not-registered", "initial-without-attempt"} {
		t.Run(registrationState, func(t *testing.T) {
			db, svc, request := originalCancelFixture(t)
			if registrationState == "initial-without-attempt" {
				if err := db.Delete(&persistence.TurnAttempt{}, "turn_id = ?", request.TurnId).Error; err != nil {
					t.Fatal(err)
				}
			}
			var execution context.Context
			if registrationState != "not-registered" {
				var release func()
				execution, release = svc.RegisterTurn(context.Background(), request.TurnId)
				defer release()
			}
			request.ExpectedAttempt = nil
			if _, err := svc.RequestCancelTurn(context.Background(), "actor-1", request); err != nil {
				t.Fatal(err)
			}
			if execution == nil {
				var release func()
				execution, release = svc.RegisterTurn(context.Background(), request.TurnId)
				defer release()
			}
			before := originalCancelRows(t, db)
			if attemptID, err := svc.bindTurnExecutionAttempt(execution, request.TurnId, ""); err == nil || attemptID != "" {
				t.Fatalf("cancelled execution bound: %q %v", attemptID, err)
			}
			if context.Cause(execution) != nil || !reflect.DeepEqual(before, originalCancelRows(t, db)) {
				t.Fatal("delayed binding signalled an unbound execution or mutated cancelled state")
			}
		})
	}
}

func TestTurnExecutionBindingCannotRebindGenerationToSuccessor(t *testing.T) {
	db, svc, request := originalCancelFixture(t)
	execution, release := svc.RegisterTurn(context.Background(), request.TurnId)
	defer release()
	if _, err := svc.bindTurnExecutionAttempt(execution, request.TurnId, "attempt-1"); err != nil {
		t.Fatal(err)
	}
	seedCancellationSuccessor(t, db, request.TurnId)
	before := originalCancelRows(t, db)
	if attemptID, err := svc.bindTurnExecutionAttempt(execution, request.TurnId, "attempt-2"); err == nil || attemptID != "" ||
		!reflect.DeepEqual(before, originalCancelRows(t, db)) {
		t.Fatalf("one generation rebound to successor: %q %v", attemptID, err)
	}
	request.ExpectedAttempt = nil
	if response, err := svc.RequestCancelTurn(context.Background(), "actor-1", request); err != nil ||
		response.GetAttemptId() != "attempt-2" || context.Cause(execution) != nil {
		t.Fatalf("unbound successor signalled predecessor: %v %v cause=%v", response, err, context.Cause(execution))
	}
}

func TestConcurrentExactCancellationHasOneCommitSignalAndPublication(t *testing.T) {
	db, svc, request := originalCancelFixture(t)
	execution, release := svc.RegisterTurn(context.Background(), request.TurnId)
	defer release()
	if _, err := svc.bindTurnExecutionAttempt(execution, request.TurnId, "attempt-1"); err != nil {
		t.Fatal(err)
	}
	signals := observeCancellationSignal(svc, request.TurnId)
	var publications atomic.Int64
	svc.eventBus = cancellationPublicationBus{publish: func(context.Context, domain.DomainEvent) error {
		publications.Add(1)
		return nil
	}}
	results := make(chan cancellationRequestResult, 8)
	for i := 0; i < cap(results); i++ {
		go func() {
			response, err := svc.RequestCancelTurn(context.Background(), "actor-1", request)
			results <- cancellationRequestResult{response, err}
		}()
	}
	var first *model.CancelTurnResponse
	for i := 0; i < cap(results); i++ {
		result := awaitCancellationResult(t, results)
		if first == nil {
			first = result.response
		}
		if result.err != nil || first == nil || !proto.Equal(first, result.response) {
			t.Fatalf("concurrent original acknowledgement: %v %v", result.response, result.err)
		}
	}
	var events int64
	if err := db.Model(&persistence.TurnEvent{}).Where("turn_id = ? AND event_type = ?", request.TurnId, "cancelled").
		Count(&events).Error; err != nil || events != 1 || signals.Load() != 1 || publications.Load() != 1 {
		t.Fatalf("duplicate cancellation effects: events=%d signal=%d publication=%d err=%v",
			events, signals.Load(), publications.Load(), err)
	}
}
