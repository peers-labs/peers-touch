package service

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

func TestScheduledJobReadPagesAndLiveOwnership(t *testing.T) {
	db, svc := newScheduledJobDB(t, "sched_read_pages")
	ctx := context.Background()
	actor := "ptid:person:test"
	now := time.Now().UTC()
	for i := 0; i < 5; i++ {
		if err := db.Create(&persistence.ScheduledJob{
			ID: fmt.Sprintf("job-%d", i), AgentID: "agent-1", ActorPTID: actor,
			ConversationID: fmt.Sprintf("conv-%d", i), Name: "reminder", Prompt: "hello",
			Enabled: true, Revision: 7, CreatedAt: now, UpdatedAt: now,
		}).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := db.Model(&persistence.ScheduledJob{}).Where("id = ?", "job-4").Update("enabled", false).Error; err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	req := &model.ListScheduledJobsRequest{IncludePaused: true, PageSize: 2}
	for {
		result, err := svc.ListScheduledJobs(ctx, actor, req)
		if err != nil || len(result.GetJobs()) > 2 {
			t.Fatalf("page = %v, error = %v", result, err)
		}
		for _, job := range result.Jobs {
			if seen[job.JobId] || job.Revision != 7 {
				t.Fatalf("duplicate or changed original job %v", job)
			}
			seen[job.JobId] = true
		}
		if result.NextPage == 0 {
			break
		}
		req.Page = result.NextPage
	}
	if len(seen) != 5 {
		t.Fatalf("read %d jobs, want 5", len(seen))
	}
	active, err := svc.ListScheduledJobs(ctx, actor, &model.ListScheduledJobsRequest{})
	if err != nil || len(active.Jobs) != 4 {
		t.Fatalf("active-only list = %v, error = %v", active, err)
	}
	job, err := svc.GetScheduledJob(ctx, actor, "job-4")
	if err != nil || job.Enabled || job.Revision != 7 {
		t.Fatalf("paused original read = %v, error = %v", job, err)
	}
	for _, bad := range []*model.ListScheduledJobsRequest{{Page: -1}, {PageSize: 101}, {Page: 100001}} {
		if _, err := svc.ListScheduledJobs(ctx, actor, bad); err == nil {
			t.Fatalf("accepted unbounded page %v", bad)
		}
	}
	if _, err := svc.GetScheduledJob(ctx, "ptid:person:other", "job-0"); err == nil {
		t.Fatal("foreign actor read the original reminder")
	}
	if err := db.Model(&persistence.Agent{}).Where("id = ?", "agent-1").
		Update("owner_actor_ptid", "ptid:person:other").Error; err != nil {
		t.Fatal(err)
	}
	if _, err := svc.GetScheduledJob(ctx, actor, "job-0"); err == nil {
		t.Fatal("former owner read after original Agent changed ownership")
	}
	result, err := svc.ListScheduledJobs(ctx, actor, &model.ListScheduledJobsRequest{IncludePaused: true})
	if err != nil || len(result.Jobs) != 0 {
		t.Fatalf("former owner list = %v, error = %v", result, err)
	}
}

func TestScheduledJobRunReadPagesAndResourceBoundary(t *testing.T) {
	db, svc := newScheduledJobDB(t, "sched_run_read_pages")
	ctx := context.Background()
	actor := "ptid:person:test"
	now := time.Now().UTC()
	job, _, err := svc.CreateScheduledJob(ctx, actor, &model.CreateScheduledJobRequest{
		AgentId: "agent-1", Name: "reminder", Prompt: "hello",
		ScheduleKind: model.ScheduledJobScheduleKind_SCHEDULED_JOB_SCHEDULE_KIND_INTERVAL,
		IntervalSec:  60, Timezone: "UTC", Enabled: true, IdempotencyKey: "run-read-job",
	})
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 6; i++ {
		conversation := job.ConversationId
		if i == 5 {
			conversation = "foreign-conversation"
		}
		if err := db.Create(&persistence.ScheduledJobRun{
			ID: fmt.Sprintf("run-%d", i), JobID: job.JobId, AgentID: job.AgentId,
			ConversationID: conversation, OccurrenceKey: fmt.Sprintf("read-occurrence-%d", i),
			Status: scheduledRunStatusSuccess, CreatedAt: now,
		}).Error; err != nil {
			t.Fatal(err)
		}
	}
	seen := map[string]bool{}
	req := &model.ListScheduledJobRunsRequest{JobId: job.JobId, PageSize: 2}
	for {
		result, err := svc.ListScheduledJobRuns(ctx, actor, req)
		if err != nil || len(result.GetRuns()) > 2 {
			t.Fatalf("history page = %v, error = %v", result, err)
		}
		for _, run := range result.Runs {
			if seen[run.RunId] || run.ConversationId != job.ConversationId {
				t.Fatalf("duplicate or mismatched original run %v", run)
			}
			seen[run.RunId] = true
		}
		if result.NextPage == 0 {
			break
		}
		req.Page = result.NextPage
	}
	if len(seen) != 5 {
		t.Fatalf("read %d runs, want 5", len(seen))
	}
	if _, err := svc.ListScheduledJobRuns(ctx, "ptid:person:other", req); err == nil {
		t.Fatal("foreign actor read history")
	}
	if _, err := svc.DeleteScheduledJob(ctx, actor, job.JobId); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.ListScheduledJobRuns(ctx, actor, req); err == nil {
		t.Fatal("cancelled job history remained exposed through deleted owner")
	}
}
