package service

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
)

func TestPostgresQueueRejectionSettlesBoundTurn(t *testing.T) {
	for _, message := range []string{
		"queued device or workspace authority is unavailable",
		strings.Repeat("工作区授权已撤回", 30),
	} {
		t.Run(message[:6], func(t *testing.T) {
			db := openTerminalPostgres(t)
			if err := db.AutoMigrate(&persistence.AgentTurnAmendment{}, &persistence.TurnAttempt{}); err != nil {
				t.Fatal(err)
			}
			seedAdmissionConversation(t, db)
			svc := newTurnAdmissionServiceWithDB(db)
			ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
			defer cancel()
			active, err := svc.Admit(ctx, "ptid:actor-1", admissionRequest("active", "active"))
			if err != nil {
				t.Fatal(err)
			}
			input := admissionRequest("queued", "retained original input")
			input.AdmissionIntent = model.TurnAdmissionIntent_TURN_ADMISSION_INTENT_QUEUE_ONLY
			queued, err := svc.Admit(ctx, "ptid:actor-1", input)
			if err != nil {
				t.Fatal(err)
			}
			if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", active.GetTurnId()).
				Update("status", string(domain.TurnStatusCompleted)).Error; err != nil {
				t.Fatal(err)
			}
			rejection := invalidToolState(message)
			svc.setTestRequestPreflight(func(context.Context, string, *model.ExecuteTurnRequest) error {
				return rejection
			})
			admitted, err := svc.AdmitNext(ctx, "ptid:actor-1", "conversation-1")
			if admitted != nil || err != rejection {
				t.Fatalf("original rejection did not commit: admitted=%v err=%v", admitted, err)
			}
			var turn persistence.AgentTurn
			if err := db.First(&turn, "id = ?", queued.GetTurnId()).Error; err != nil {
				t.Fatal(err)
			}
			if turn.Status != string(domain.TurnStatusCancelled) || turn.EndedAt == nil ||
				turn.UserInput == nil || *turn.UserInput != input.GetUserInput() ||
				!utf8.ValidString(turn.TerminalReason) || utf8.RuneCountInString(turn.TerminalReason) > 100 ||
				!strings.HasPrefix(turn.TerminalReason, "queued turn rejected at admission: ") {
				t.Fatalf("rejected Turn lost its original facts: %+v", turn)
			}
			var entry persistence.TurnQueueEntry
			if err := db.First(&entry, "id = ?", queued.GetQueueEntry().GetQueueEntryId()).Error; err != nil {
				t.Fatal(err)
			}
			var conversation persistence.Conversation
			if err := db.First(&conversation, "id = ?", "conversation-1").Error; err != nil {
				t.Fatal(err)
			}
			var attempts int64
			if err := db.Model(&persistence.TurnAttempt{}).Where("turn_id = ?", turn.ID).Count(&attempts).Error; err != nil {
				t.Fatal(err)
			}
			if entry.Status != queueStatusCancelled || entry.CancelledAt == nil ||
				conversation.QueuedTurnCount != 0 || attempts != 0 {
				t.Fatalf("rejection left pending work or an attempt: entry=%+v count=%d attempts=%d",
					entry, conversation.QueuedTurnCount, attempts)
			}
			if again, err := svc.AdmitNext(ctx, "ptid:actor-1", "conversation-1"); err != nil || again != nil {
				t.Fatalf("rejected queue was revisited: %v %v", again, err)
			}
		})
	}
}

func TestPostgresQueueEditSerializesPromotionAndCancellation(t *testing.T) {
	for _, winner := range []string{"edit", "promote", "cancel"} {
		t.Run(winner, func(t *testing.T) {
			db := openTerminalPostgres(t)
			if err := db.AutoMigrate(&persistence.AgentTurnAmendment{}, &persistence.RevisionCommand{}); err != nil {
				t.Fatal(err)
			}
			seedAdmissionConversation(t, db)
			svc := newTurnAdmissionServiceWithDB(db)
			ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
			defer cancel()
			active, err := svc.Admit(ctx, "ptid:actor-1", admissionRequest("active", "active"))
			if err != nil {
				t.Fatal(err)
			}
			input := admissionRequest("queued", "original")
			input.AdmissionIntent = model.TurnAdmissionIntent_TURN_ADMISSION_INTENT_QUEUE_ONLY
			queued, err := svc.Admit(ctx, "ptid:actor-1", input)
			if err != nil {
				t.Fatal(err)
			}
			if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", active.GetTurnId()).
				Update("status", string(domain.TurnStatusCompleted)).Error; err != nil {
				t.Fatal(err)
			}
			request := editQueueRequest(queued)
			svc.setTestRequestPreflight(func(context.Context, string, *model.ExecuteTurnRequest) error { return nil })

			// Hold the winner after its Conversation FOR UPDATE query, then
			// observe the other PostgreSQL backend blocked by the actual lock.
			callback := "test:queue-conversation-lock"
			locked, waiterPID, release := make(chan struct{}), make(chan int, 1), make(chan struct{})
			var signalLocked, signalWaiter, signalRelease sync.Once
			releaseWinner := func() { signalRelease.Do(func() { close(release) }) }
			defer releaseWinner()
			isConversation := func(tx *gorm.DB) bool { return tx.Statement.Table == "agent_conversations" }
			if err := db.Callback().Query().Before("gorm:query").Register(callback, func(tx *gorm.DB) {
				if !isConversation(tx) || tx.Statement.Context.Value(callback) != "waiter" {
					return
				}
				signalWaiter.Do(func() {
					var pid int
					if err := tx.Session(&gorm.Session{NewDB: true}).Raw("SELECT pg_backend_pid()").Scan(&pid).Error; err != nil {
						tx.AddError(err)
						return
					}
					waiterPID <- pid
				})
			}); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = db.Callback().Query().Remove(callback) })
			afterCallback := callback + ":held"
			if err := db.Callback().Query().After("gorm:after_query").Register(afterCallback, func(tx *gorm.DB) {
				if !isConversation(tx) || tx.Statement.Context.Value(callback) != "winner" {
					return
				}
				signalLocked.Do(func() {
					close(locked)
					select {
					case <-release:
					case <-ctx.Done():
						tx.AddError(ctx.Err())
					}
				})
			}); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = db.Callback().Query().Remove(afterCallback) })

			type result struct {
				edit     *model.EditQueuedTurnResponse
				promoted *AdmittedTurn
				err      error
			}
			run := func(role, action string, done chan<- result) {
				commandCtx := context.WithValue(ctx, callback, role)
				var value result
				switch action {
				case "edit":
					value.edit, value.err = svc.Edit(commandCtx, "ptid:actor-1", request)
				case "promote":
					value.promoted, value.err = svc.AdmitNext(commandCtx, "ptid:actor-1", "conversation-1")
				case "cancel":
					_, value.err = svc.Cancel(commandCtx, "ptid:actor-1", &model.CancelQueuedTurnRequest{
						ConversationId: "conversation-1", QueueEntryId: queued.GetQueueEntry().GetQueueEntryId(),
						IdempotencyKey: "cancel-1", ExpectedConversationVersion: queued.GetConversationVersion(),
					})
				}
				done <- value
			}
			firstDone, secondDone := make(chan result, 1), make(chan result, 1)
			go run("winner", winner, firstDone)
			select {
			case <-locked:
			case <-ctx.Done():
				t.Fatal("winner never acquired the Conversation lock")
			}
			loser := "edit"
			if winner == "edit" {
				loser = "promote"
			}
			go run("waiter", loser, secondDone)
			var pid int
			select {
			case pid = <-waiterPID:
			case <-ctx.Done():
				t.Fatal("contender never reached the Conversation lock")
			}
			blocked := false
			ticker := time.NewTicker(5 * time.Millisecond)
			defer ticker.Stop()
			for !blocked {
				if err := db.WithContext(ctx).Raw("SELECT cardinality(pg_blocking_pids(?)) > 0", pid).
					Scan(&blocked).Error; err != nil {
					t.Fatal(err)
				}
				if !blocked {
					select {
					case <-ticker.C:
					case <-ctx.Done():
						t.Fatal("PostgreSQL never observed the forced lock contention")
					}
				}
			}
			t.Logf("observed PostgreSQL lock contention for %s before releasing %s", loser, winner)
			releaseWinner()
			receive := func(done <-chan result) result {
				select {
				case value := <-done:
					return value
				case <-ctx.Done():
					t.Fatal("queue command did not settle after the lock release")
					return result{err: ctx.Err()}
				}
			}
			first, second := receive(firstDone), receive(secondDone)
			if first.err != nil {
				t.Fatalf("winning %s failed: %v", winner, first.err)
			}
			expectedText, expectedCommands := "original", int64(0)
			if winner == "edit" {
				expectedText, expectedCommands = request.GetUserInput(), 1
				if second.err != nil || second.promoted == nil ||
					second.promoted.Admission.GetTurnId() != queued.GetTurnId() ||
					second.promoted.Request.GetUserInput() != expectedText {
					t.Fatalf("promotion did not read the winning edit: %+v", second)
				}
				replay, err := svc.Edit(ctx, "ptid:actor-1", request)
				if err != nil || !replay.GetReplayed() {
					t.Fatalf("lost edit response cannot replay after promotion: %v", err)
				}
			} else {
				requireQueueErrorCode(t, second.err, errcode.AgentLifecycleTerminalMutation)
				if winner == "promote" && (first.promoted == nil ||
					first.promoted.Request.GetUserInput() != expectedText) {
					t.Fatal("promotion changed the original pending input")
				}
			}
			var turn persistence.AgentTurn
			if err := db.First(&turn, "id = ?", queued.GetTurnId()).Error; err != nil {
				t.Fatal(err)
			}
			if turn.UserInput == nil || *turn.UserInput != expectedText {
				t.Fatalf("settled Turn retained incorrect input: %+v", turn)
			}
			var commands int64
			if err := db.Model(&persistence.RevisionCommand{}).
				Where("command_kind = ?", editQueuedTurnCommand).Count(&commands).Error; err != nil {
				t.Fatal(err)
			}
			if commands != expectedCommands {
				t.Fatalf("expected %d durable edits, got %d", expectedCommands, commands)
			}
			again, err := svc.AdmitNext(ctx, "ptid:actor-1", "conversation-1")
			if err != nil || again != nil {
				t.Fatalf("settled queue was promoted again: %v %v", again, err)
			}
		})
	}
}
