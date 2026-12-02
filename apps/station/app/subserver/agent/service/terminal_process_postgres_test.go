package service

import (
	"context"
	"encoding/json"
	"sync"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func TestPostgresProcessDuplicateExitSerializesFreshAdmission(t *testing.T) {
	db := openTerminalPostgres(t)
	f := newProcessFixtureWithDispatch(t, newToolDispatchFixtureWithDB(t, db))
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	start := make(chan struct{})
	done := make(chan error, 2)
	for i := 0; i < 2; i++ {
		go func() {
			<-start
			controls, err := f.terminal.ObserveProcesses(ctx, f.actorID, f.deviceID,
				f.identity.CapabilitySessionId, []*model.TerminalProcessObservation{f.exit()})
			if err == nil && (len(controls) != 1 || controls[0].NotificationDisposition != "admitted") {
				err = invalidToolState("concurrent duplicate lost original admitted control")
			}
			done <- err
		}()
	}
	close(start)
	for i := 0; i < 2; i++ {
		select {
		case err := <-done:
			if err != nil {
				t.Fatal(err)
			}
		case <-ctx.Done():
			t.Fatal("concurrent process observation did not release")
		}
	}
	var entries []persistence.TurnQueueEntry
	if err := db.Find(&entries).Error; err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 {
		t.Fatalf("concurrent duplicate admitted %d fresh Turns", len(entries))
	}
	var result persistence.ToolResult
	var continuation persistence.ToolContinuation
	db.First(&result, "id = ?", f.result.ID)
	db.First(&continuation, "id = ?", f.continuation.ID)
	if string(result.BoundedResult) != string(f.result.BoundedResult) ||
		string(continuation.ProviderResponse) != string(f.continuation.ProviderResponse) ||
		continuation.Status != f.continuation.Status {
		t.Fatal("observation changed original terminal records")
	}
}

func TestPostgresProcessStopFencesConcurrentExit(t *testing.T) {
	db := openTerminalPostgres(t)
	f := newProcessFixtureWithDispatch(t, newToolDispatchFixtureWithDB(t, db))
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	reached := make(chan struct{})
	var once sync.Once
	const callback = "test:process-origin-lock"
	if err := db.Callback().Query().Before("gorm:query").Register(callback, func(tx *gorm.DB) {
		if tx.Statement.Table == "agent_turns" && tx.Statement.Context.Value(callback) == true {
			once.Do(func() { close(reached) })
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Callback().Query().Remove(callback) })
	done := make(chan error, 1)
	err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Stop dispatch and observation both consume the original Turn before
		// lease/resource writes. Hold that real PostgreSQL row while the exit
		// arrives, then commit the original stop fence.
		var origin persistence.AgentTurn
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&origin, "id = ?", f.origin.ID).Error; err != nil {
			return err
		}
		go func() {
			controls, err := f.terminal.ObserveProcesses(context.WithValue(ctx, callback, true),
				f.actorID, f.deviceID, f.identity.CapabilitySessionId, []*model.TerminalProcessObservation{f.exit()})
			if err == nil && (len(controls) != 1 || controls[0].NotificationDisposition != "suppressed") {
				err = invalidToolState("late exit bypassed committed stop suppression")
			}
			done <- err
		}()
		select {
		case <-reached:
		case <-ctx.Done():
			return ctx.Err()
		}
		var call persistence.ToolCall
		if err := tx.First(&call, "tool_call_id = ?", f.identity.ToolCallId).Error; err != nil {
			return err
		}
		call.ToolName = "local_process_stop"
		call.BoundedArguments, _ = json.Marshal(map[string]string{"session_id": f.identity.SessionId})
		return suppressProcessStopTx(tx, &call, f.now)
	})
	if err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-ctx.Done():
		t.Fatal("exit deadlocked after stop")
	}
	var count int64
	db.Model(&persistence.TurnQueueEntry{}).Count(&count)
	if count != 0 {
		t.Fatal("stopped process admitted a notification")
	}
}

func TestPostgresProcessObservationDoesNotInvertFIFOLeaseLock(t *testing.T) {
	db := openTerminalPostgres(t)
	f := newProcessFixtureWithDispatch(t, newToolDispatchFixtureWithDB(t, db))
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	done := make(chan error, 1)
	err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var topic persistence.Conversation
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			First(&topic, "id = ?", f.origin.ConversationID).Error; err != nil {
			return err
		}
		go func() {
			controls, err := f.terminal.ObserveProcesses(ctx, f.actorID, f.deviceID,
				f.identity.CapabilitySessionId, []*model.TerminalProcessObservation{f.exit()})
			if err == nil && (len(controls) != 1 || controls[0].NotificationDisposition != "pending") {
				err = invalidToolState("contended FIFO must retain pending observation")
			}
			done <- err
		}()
		select {
		case err := <-done:
			if err != nil {
				return err
			}
		case <-ctx.Done():
			return ctx.Err()
		}
		// This is the original FIFO's next lock. The notifier must already
		// have released it instead of waiting for our Conversation lock.
		_, err := loadActiveCapabilityLeaseTx(tx, f.actorID, f.identity.CapabilitySessionId, f.now)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	var row persistence.TerminalSession
	if err := db.First(&row, "id = ?", f.identity.SessionId).Error; err != nil {
		t.Fatal(err)
	}
	if row.NotificationRetryAt == nil {
		t.Fatal("contended observation lost bounded retry")
	}
	f.now = row.NotificationRetryAt.Add(time.Millisecond)
	if err := f.terminal.ReconcileProcessNotifications(ctx); err != nil {
		t.Fatal(err)
	}
	if err := db.First(&row, "id = ?", f.identity.SessionId).Error; err != nil {
		t.Fatal(err)
	}
	if row.NotificationDisposition != "admitted" {
		t.Fatal("released FIFO did not admit original observation")
	}
}
