package service

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func seedContinuationBatch(t *testing.T, db *gorm.DB, id string) persistence.ToolBatch {
	t.Helper()
	now := time.Now().UTC()
	batch := persistence.ToolBatch{
		ID: id, ActorID: proofTestActorID, TurnID: "turn-" + id,
		AttemptID: "attempt-" + id, ConversationID: "conversation-" + id,
		AgentID: "agent-1", Provider: "provider-1", Model: "model-1",
		ExpectedCallCount: 1, TerminalCallCount: 1, AppliedCallCount: 1,
		Status:    persistence.ToolBatchStatusReadyForContinuation,
		CreatedAt: now, UpdatedAt: now,
	}
	if err := db.Create(&batch).Error; err != nil {
		t.Fatal(err)
	}
	return batch
}

func seedBatchContinuation(t *testing.T, db *gorm.DB, batch persistence.ToolBatch, status string) {
	t.Helper()
	if err := db.Create(&persistence.ToolContinuation{
		ID: "continuation-" + batch.ID, TurnID: batch.TurnID,
		AttemptID: batch.AttemptID, ToolBatchID: batch.ID, Status: status,
		CreatedAt: batch.CreatedAt, UpdatedAt: batch.UpdatedAt,
	}).Error; err != nil {
		t.Fatal(err)
	}
}

func TestContinuationRecoveryExcludesExistingHistory(t *testing.T) {
	fixture := newToolDispatchFixture(t)
	// Match the observed history size, including every durable queue state.
	states := []string{
		persistence.ToolContinuationStatusCompleted, persistence.ToolContinuationStatusReady,
		persistence.ToolContinuationStatusClaimed, persistence.ToolContinuationStatusReconciliationRequired,
	}
	for i := range 535 {
		batch := seedContinuationBatch(t, fixture.db, fmt.Sprintf("history-%03d", i))
		seedBatchContinuation(t, fixture.db, batch, states[i%len(states)])
	}
	queries := 0
	if err := fixture.db.Callback().Query().After("gorm:query").
		Register("test:continuation-recovery-queries", func(tx *gorm.DB) { queries++ }); err != nil {
		t.Fatal(err)
	}
	for range 3 {
		queries = 0
		affected, err := fixture.service.ReconcileReadyContinuations(context.Background())
		if err != nil || affected != 0 || queries != 1 {
			t.Fatalf("idle recovery: affected=%d queries=%d err=%v; want 0, 1, nil", affected, queries, err)
		}
	}
	queries = 0
	missing := seedContinuationBatch(t, fixture.db, "missing")
	affected, err := fixture.service.ReconcileReadyContinuations(context.Background())
	if err != nil || affected != 1 {
		t.Fatalf("recover missing continuation: affected=%d err=%v", affected, err)
	}
	var continuation persistence.ToolContinuation
	if err := fixture.db.Where("tool_batch_id = ?", missing.ID).First(&continuation).Error; err != nil {
		t.Fatal(err)
	}
	if continuation.Status != persistence.ToolContinuationStatusReady ||
		continuation.TurnID != missing.TurnID || continuation.AttemptID != missing.AttemptID {
		t.Fatalf("recovered wrong continuation: %+v", continuation)
	}
	queries = 0
	affected, err = fixture.service.ReconcileReadyContinuations(context.Background())
	if err != nil || affected != 0 || queries != 1 {
		t.Fatalf("next idle recovery: affected=%d queries=%d err=%v", affected, queries, err)
	}
}

func TestContinuationRecoveryBoundsEachPass(t *testing.T) {
	fixture := newToolDispatchFixture(t)
	for i := range 150 {
		seedContinuationBatch(t, fixture.db, fmt.Sprintf("missing-%03d", i))
	}
	for _, want := range []int64{100, 50, 0} {
		affected, err := fixture.service.ReconcileReadyContinuations(context.Background())
		if err != nil || affected != want {
			t.Fatalf("recovery pass: affected=%d err=%v, want %d", affected, err, want)
		}
	}
}

func TestFinalReceiptContinuationFailureRollsBackResult(t *testing.T) {
	fixture := newToolDispatchFixture(t)
	fixture.propose(t, "atomic-continuation")
	envelope := fixture.pullSingleEnvelope(t)
	prepared := receiptForEnvelope(envelope, 1, model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_PREPARED)
	if response, err := fixture.service.SubmitReceipt(context.Background(), fixture.actorID,
		fixture.deviceID, fixture.signedReceiptRequest(t, prepared)); err != nil || !response.GetAccepted() {
		t.Fatalf("prepare: response=%+v err=%v", response, err)
	}
	injected := errors.New("continuation insert failed")
	if err := fixture.db.Callback().Create().Before("gorm:create").
		Register("test:fail-continuation-insert", func(tx *gorm.DB) {
			if tx.Statement.Table == (persistence.ToolContinuation{}).TableName() {
				tx.AddError(injected)
			}
		}); err != nil {
		t.Fatal(err)
	}
	applied := receiptForEnvelope(envelope, 2, model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_APPLIED)
	applied.ResultId = "atomic-result"
	applied.BoundedResult = []byte(`{"ok":true}`)
	if _, err := fixture.service.SubmitReceipt(context.Background(), fixture.actorID,
		fixture.deviceID, fixture.signedReceiptRequest(t, applied)); err == nil {
		t.Fatal("continuation insertion failure must reject the result transaction")
	}
	var resultCount int64
	if err := fixture.db.Model(&persistence.ToolResult{}).Count(&resultCount).Error; err != nil {
		t.Fatal(err)
	}
	if resultCount != 0 {
		t.Fatalf("result committed without continuation: %d", resultCount)
	}
	var batch persistence.ToolBatch
	if err := fixture.db.Where("id = ?", envelope.ToolBatchId).First(&batch).Error; err != nil {
		t.Fatal(err)
	}
	if batch.Status != persistence.ToolBatchStatusOpen || batch.TerminalCallCount != 0 {
		t.Fatalf("batch settlement escaped rollback: %+v", batch)
	}
	if err := fixture.db.Callback().Create().Remove("test:fail-continuation-insert"); err != nil {
		t.Fatal(err)
	}
	response, err := fixture.service.SubmitReceipt(context.Background(), fixture.actorID,
		fixture.deviceID, fixture.signedReceiptRequest(t, applied))
	if err != nil || !response.GetAccepted() || response.GetContinuationId() == "" {
		t.Fatalf("retry after rollback: response=%+v err=%v", response, err)
	}
}

func TestPostgresContinuationRecoverySkipsLockedBatches(t *testing.T) {
	db := openTerminalPostgres(t)
	if err := db.AutoMigrate(&persistence.ToolBatch{}, &persistence.ToolContinuation{}); err != nil {
		t.Fatal(err)
	}
	service := NewToolDispatchService()
	history := seedContinuationBatch(t, db, "history")
	seedBatchContinuation(t, db, history, persistence.ToolContinuationStatusCompleted)
	lockedIDs := []string{history.ID}
	for i := range 100 {
		batch := seedContinuationBatch(t, db, fmt.Sprintf("locked-missing-%03d", i))
		lockedIDs = append(lockedIDs, batch.ID)
	}
	available := seedContinuationBatch(t, db, "available-missing")
	tx := db.Begin()
	if tx.Error != nil {
		t.Fatal(tx.Error)
	}
	defer tx.Rollback()
	var rows []persistence.ToolBatch
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id IN ?", lockedIDs).Find(&rows).Error; err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	affected, err := service.ReconcileReadyContinuations(ctx)
	cancel()
	if err != nil || affected != 1 {
		t.Fatalf("recovery behind held batch locks: affected=%d err=%v", affected, err)
	}
	var continuation persistence.ToolContinuation
	if err := db.Where("tool_batch_id = ?", available.ID).First(&continuation).Error; err != nil {
		t.Fatal(err)
	}
	if err := tx.Rollback().Error; err != nil {
		t.Fatal(err)
	}
	// The held-lock probe above keeps its two-second progress bound. This
	// separate phase performs 100 serial writes over the real Profile transport.
	recoveryCtx, recoveryCancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer recoveryCancel()
	started := time.Now()
	affected, err = service.ReconcileReadyContinuations(recoveryCtx)
	t.Logf("released batch recovery duration: %s", time.Since(started))
	if err != nil || affected != 100 {
		t.Fatalf("recover released batch: affected=%d err=%v", affected, err)
	}
	var recovered []persistence.ToolContinuation
	if err := db.Where("tool_batch_id IN ?", lockedIDs[1:]).Find(&recovered).Error; err != nil {
		t.Fatal(err)
	}
	if len(recovered) != 100 {
		t.Fatalf("durable recovered continuations = %d, want 100", len(recovered))
	}
	seen := make(map[string]bool)
	for _, row := range recovered {
		if seen[row.ToolBatchID] || row.TurnID != "turn-"+row.ToolBatchID ||
			row.AttemptID != "attempt-"+row.ToolBatchID ||
			row.Status != persistence.ToolContinuationStatusReady {
			t.Fatalf("wrong or duplicate recovered tuple: %+v", row)
		}
		seen[row.ToolBatchID] = true
	}
	var retained persistence.ToolContinuation
	if err := db.Where("tool_batch_id = ?", history.ID).First(&retained).Error; err != nil {
		t.Fatal(err)
	}
	if retained.ID != "continuation-"+history.ID || retained.Status != persistence.ToolContinuationStatusCompleted {
		t.Fatalf("completed history changed: %+v", retained)
	}
	idleCtx, idleCancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer idleCancel()
	if affected, err := service.ReconcileReadyContinuations(idleCtx); err != nil || affected != 0 {
		t.Fatalf("idle recovery: affected=%d err=%v, want 0, nil", affected, err)
	}
}

func TestPostgresConcurrentContinuationRecoveryCreatesOneJob(t *testing.T) {
	db := openTerminalPostgres(t)
	if err := db.AutoMigrate(&persistence.ToolBatch{}, &persistence.ToolContinuation{}); err != nil {
		t.Fatal(err)
	}
	batch := seedContinuationBatch(t, db, "concurrent")
	service := NewToolDispatchService()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	start := make(chan struct{})
	var workers sync.WaitGroup
	counts := make(chan int64, 12)
	errs := make(chan error, 12)
	for range 12 {
		workers.Add(1)
		go func() {
			defer workers.Done()
			<-start
			count, err := service.ReconcileReadyContinuations(ctx)
			counts <- count
			errs <- err
		}()
	}
	close(start)
	workers.Wait()
	close(counts)
	close(errs)
	var affected int64
	for count := range counts {
		affected += count
	}
	for err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	var count int64
	if err := db.Model(&persistence.ToolContinuation{}).Where("tool_batch_id = ?", batch.ID).Count(&count).Error; err != nil {
		t.Fatal(err)
	}
	if count != 1 || affected != 1 {
		t.Fatalf("concurrent recovery: jobs=%d affected=%d, want 1, 1", count, affected)
	}
}

func TestPostgresContinuationBarrierAllowsCancellation(t *testing.T) {
	db := openTerminalPostgres(t)
	if err := db.AutoMigrate(&persistence.ToolBatch{}, &persistence.ToolContinuation{}); err != nil {
		t.Fatal(err)
	}
	batch := seedContinuationBatch(t, db, "controlled-recovery")
	scenario := &capabilityAcceptanceScenario{
		handle: "continuation-barrier", actorPTID: batch.ActorID,
		family:         model.CapabilityAcceptanceScenarioFamily_CAPABILITY_ACCEPTANCE_SCENARIO_FAMILY_GOVERNED_TOOL_J03,
		runtimeProfile: model.CapabilityAcceptanceRuntimeProfile_CAPABILITY_ACCEPTANCE_RUNTIME_PROFILE_CLIENT_CAPABILITY_TURN,
		barrierName:    capabilityBarrierResultBeforeContinue, createdAt: batch.CreatedAt.Add(-time.Second),
		barrierReached: make(chan struct{}), barrierDecision: make(chan bool, 1), cleanup: make(chan struct{}),
	}
	service := NewToolDispatchService()
	service.SetAcceptanceScenarioService(&CapabilityAcceptanceScenarioService{
		byHandle: map[string]*capabilityAcceptanceScenario{scenario.handle: scenario},
		byActor:  map[string]string{batch.ActorID: scenario.handle},
	})
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	finished := make(chan error, 1)
	go func() {
		_, err := service.ReconcileReadyContinuations(ctx)
		finished <- err
	}()
	select {
	case <-scenario.barrierReached:
	case <-ctx.Done():
		t.Fatal("recovery did not reach its controlled boundary")
	}
	// Cancellation's existing batch settlement must commit before the external
	// driver releases the barrier. Waiting under the batch lock deadlocks it.
	cancelCtx, cancelDeadline := context.WithTimeout(context.Background(), 500*time.Millisecond)
	defer cancelDeadline()
	if err := db.WithContext(cancelCtx).Model(&persistence.ToolBatch{}).
		Where("id = ?", batch.ID).Update("status", persistence.ToolBatchStatusBlocked).Error; err != nil {
		t.Fatalf("controlled recovery prevented cancellation settlement: %v", err)
	}
	scenario.barrierDecision <- false
	select {
	case err := <-finished:
		if err != nil {
			t.Fatal(err)
		}
	case <-ctx.Done():
		t.Fatal("recovery did not finish after cancellation")
	}
	var count int64
	if err := db.Model(&persistence.ToolContinuation{}).Count(&count).Error; err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Fatal("cancelled controlled batch gained a continuation")
	}
}
