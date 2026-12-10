package service

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func postgresScheduledService(t *testing.T) (*gorm.DB, *ScheduledJobService) {
	t.Helper()
	db := openTerminalPostgres(t)
	if err := db.AutoMigrate(&persistence.ScheduledJob{}, &persistence.ScheduledJobRun{},
		&persistence.AgentTurnAmendment{}); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.Agent{ID: "agent-1", Name: "Reminder", OwnerActorPTID: "ptid:person:test", Version: 1}).Error; err != nil {
		t.Fatal(err)
	}
	return db, NewScheduledJobServiceWithDB(newTurnAdmissionServiceWithDB(db), db)
}

func TestPostgresScheduledConcurrentClaimsAndRecovery(t *testing.T) {
	db, svc := postgresScheduledService(t)
	job := dueScheduledJob(t, db, svc)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	ready := make(chan struct{})
	results := make(chan *persistence.ScheduledJobRun, 2)
	failures := make(chan error, 2)
	for i := 0; i < 2; i++ {
		go func() {
			<-ready
			run, err := svc.prepareDueRun(ctx, db, &job)
			results <- run
			failures <- err
		}()
	}
	close(ready)
	var claimed *persistence.ScheduledJobRun
	for i := 0; i < 2; i++ {
		select {
		case run := <-results:
			if run != nil {
				if claimed != nil {
					t.Fatal("two workers claimed the same occurrence")
				}
				claimed = run
			}
		case <-ctx.Done():
			t.Fatal("concurrent claim did not release")
		}
		if err := <-failures; err != nil {
			t.Fatal(err)
		}
	}
	if claimed == nil {
		t.Fatal("neither worker claimed the due occurrence")
	}
	// Two recovering Station workers consume the same persisted original run.
	var workers sync.WaitGroup
	for i := 0; i < 2; i++ {
		workers.Add(1)
		go func() {
			defer workers.Done()
			copy := *claimed
			failures <- svc.admitScheduledRun(ctx, db, &copy)
		}()
	}
	workers.Wait()
	for i := 0; i < 2; i++ {
		if err := <-failures; err != nil {
			t.Fatal(err)
		}
	}
	if scheduledTurnCount(t, db) != 1 || readScheduledRun(t, db, claimed.ID).TurnID == "" {
		t.Fatal("concurrent restart produced duplicate or unassociated Turns")
	}
}

func TestPostgresScheduledPauseFencesWaitingClaim(t *testing.T) {
	db, svc := postgresScheduledService(t)
	job := dueScheduledJob(t, db, svc)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	reachedJob := make(chan struct{})
	var signal sync.Once
	callback := "test:scheduled-job-wait"
	if err := db.Callback().Query().Before("gorm:query").Register(callback, func(tx *gorm.DB) {
		if tx.Statement.Table == (persistence.Agent{}).TableName() && tx.Statement.Context.Value(callback) == true {
			signal.Do(func() { close(reachedJob) })
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Callback().Query().Remove(callback) })
	done := make(chan error, 1)
	err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var agent persistence.Agent
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", job.AgentID).First(&agent).Error; err != nil {
			return err
		}
		go func() {
			run, err := svc.prepareDueRun(context.WithValue(ctx, callback, true), db, &job)
			if run != nil {
				done <- gorm.ErrInvalidTransaction
			} else {
				done <- err
			}
		}()
		select {
		case <-reachedJob:
		case <-ctx.Done():
			return ctx.Err()
		}
		owner := NewScheduledJobServiceWithDB(svc.admission, tx)
		_, err := owner.ToggleScheduledJob(ctx, job.ActorPTID, job.ID, false)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("stale sweep claimed after pause: %v", err)
		}
	case <-ctx.Done():
		t.Fatal("waiting sweep did not release after pause")
	}
	if scheduledTurnCount(t, db) != 0 {
		t.Fatal("paused occurrence executed")
	}
}
