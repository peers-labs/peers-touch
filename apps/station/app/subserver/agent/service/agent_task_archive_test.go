package service

import (
	"context"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func newAgentTaskArchiveTestService(t *testing.T) *AgentTaskService {
	t.Helper()
	db, err := gorm.Open(sqlite.Open("file:agent_task_archive_test?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open archive test db: %v", err)
	}
	if err := db.AutoMigrate(&persistence.AgentTask{}); err != nil {
		t.Fatalf("migrate agent_tasks: %v", err)
	}
	injectOrchestrationServiceTestStore(t, db)
	return NewAgentTaskService()
}

func TestAgentTaskArchiveSoftHidesAndRestores(t *testing.T) {
	svc := newAgentTaskArchiveTestService(t)
	ctx := context.Background()
	owner := "ptid:owner-archive"

	first, err := svc.CreateTask(ctx, owner, "first task", "d", "agent-1", "medium", "")
	if err != nil {
		t.Fatalf("create first: %v", err)
	}
	if _, err := svc.CreateTask(ctx, owner, "second task", "d", "agent-1", "medium", ""); err != nil {
		t.Fatalf("create second: %v", err)
	}

	active, err := svc.ListTasks(ctx, owner, "", false)
	if err != nil {
		t.Fatalf("list active: %v", err)
	}
	if len(active) != 2 {
		t.Fatalf("active count before archive = %d, want 2", len(active))
	}

	// Archive is independent of execution status: the task keeps its pending
	// lifecycle status while only the archived_at marker is set.
	archived, err := svc.ArchiveTask(ctx, owner, first.ID)
	if err != nil {
		t.Fatalf("archive: %v", err)
	}
	if archived.ArchivedAt == nil {
		t.Fatal("archived task must carry archived_at")
	}
	if archived.Status != "pending" {
		t.Fatalf("archive must not change status, got %q", archived.Status)
	}

	active, err = svc.ListTasks(ctx, owner, "", false)
	if err != nil {
		t.Fatalf("list active after archive: %v", err)
	}
	if len(active) != 1 {
		t.Fatalf("active count after archive = %d, want 1", len(active))
	}
	if active[0].ID == first.ID {
		t.Fatal("archived task leaked into active list")
	}

	all, err := svc.ListTasks(ctx, owner, "", true)
	if err != nil {
		t.Fatalf("list including archived: %v", err)
	}
	if len(all) != 2 {
		t.Fatalf("include_archived count = %d, want 2", len(all))
	}

	// Archiving again is idempotent and keeps the marker.
	again, err := svc.ArchiveTask(ctx, owner, first.ID)
	if err != nil {
		t.Fatalf("re-archive must be idempotent: %v", err)
	}
	if again.ArchivedAt == nil {
		t.Fatal("re-archived task must keep archived_at")
	}

	restored, err := svc.RestoreTask(ctx, owner, first.ID)
	if err != nil {
		t.Fatalf("restore: %v", err)
	}
	if restored.ArchivedAt != nil {
		t.Fatal("restored task must clear archived_at")
	}
	if restored.Status != "pending" {
		t.Fatalf("restore must preserve execution status, got %q", restored.Status)
	}
	active, err = svc.ListTasks(ctx, owner, "", false)
	if err != nil {
		t.Fatalf("list active after restore: %v", err)
	}
	if len(active) != 2 {
		t.Fatalf("active count after restore = %d, want 2", len(active))
	}

	// Restoring an already-active task is idempotent.
	if _, err := svc.RestoreTask(ctx, owner, first.ID); err != nil {
		t.Fatalf("re-restore must be idempotent: %v", err)
	}
}

func TestAgentTaskArchiveEnforcesOwner(t *testing.T) {
	svc := newAgentTaskArchiveTestService(t)
	ctx := context.Background()
	owner := "ptid:owner-a"
	other := "ptid:owner-b"

	task, err := svc.CreateTask(ctx, owner, "owned task", "d", "agent-1", "medium", "")
	if err != nil {
		t.Fatalf("create: %v", err)
	}

	if _, err := svc.ArchiveTask(ctx, other, task.ID); err == nil {
		t.Fatal("foreign actor must not archive another owner's task")
	}
	if _, err := svc.RestoreTask(ctx, other, task.ID); err == nil {
		t.Fatal("foreign actor must not restore another owner's task")
	}

	// The owner's task stays active and unarchived after the rejected calls.
	rows, err := svc.ListTasks(ctx, owner, "", false)
	if err != nil {
		t.Fatalf("owner list: %v", err)
	}
	if len(rows) != 1 || rows[0].ID != task.ID || rows[0].ArchivedAt != nil {
		t.Fatalf("owner task changed by foreign call: %+v", rows)
	}

	// A missing id is a bad request rather than a silent success.
	if _, err := svc.ArchiveTask(ctx, owner, ""); err == nil {
		t.Fatal("empty id must fail")
	}
}
