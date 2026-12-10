package service

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

func scheduledToolFixture(t *testing.T) (*ScheduledJobService, *gorm.DB, *ToolRegistryService) {
	t.Helper()
	authority, registry := capabilityToolFixture(t)
	db := authority.db
	if err := db.AutoMigrate(&persistence.ScheduledJob{}, &persistence.ScheduledJobRun{},
		&persistence.Conversation{}, &persistence.AgentTurn{}); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.Conversation{ID: "management-topic", AgentID: "agent-1",
		ActorPTID: "ptid:person:owner", Status: string(domain.ConversationStatusActive), Version: 1}).Error; err != nil {
		t.Fatal(err)
	}
	svc := NewScheduledJobServiceWithDB(newTurnAdmissionServiceWithDB(db), db)
	svc.SetClockForTest(func() time.Time { return time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC) })
	registry.RegisterScheduledJobManagementTools(svc)
	return svc, db, registry
}

func seedScheduledTool(t *testing.T, svc *ScheduledJobService, enabled bool) *model.ScheduledJob {
	t.Helper()
	job, _, err := svc.CreateScheduledJob(context.Background(), "ptid:person:owner", &model.CreateScheduledJobRequest{
		AgentId: "agent-1", Name: "Morning", Prompt: "Summarize actual work",
		ScheduleKind: model.ScheduledJobScheduleKind_SCHEDULED_JOB_SCHEDULE_KIND_CRON,
		CronExpr:     "0 9 * * *", Timezone: "Asia/Shanghai", Enabled: enabled,
	})
	if err != nil {
		t.Fatal(err)
	}
	return job
}

func scheduledToolReadback(t *testing.T, result *domain.ToolResult) *model.ScheduledJob {
	t.Helper()
	var envelope struct {
		Job json.RawMessage `json:"job"`
	}
	if result.IsError || json.Unmarshal([]byte(result.Content), &envelope) != nil || len(envelope.Job) == 0 {
		t.Fatalf("original schedule readback failed: %+v", result)
	}
	job := &model.ScheduledJob{}
	if err := protojson.Unmarshal(envelope.Job, job); err != nil {
		t.Fatal(err)
	}
	return job
}

func scheduledControlArgs(job *model.ScheduledJob) string {
	return fmt.Sprintf(`{"job_id":%q,"expected_revision":%d}`, job.JobId, job.Revision)
}

func TestScheduledManagementLifecycleOriginalReadbackAndReplay(t *testing.T) {
	_, db, registry := scheduledToolFixture(t)
	ctx := context.Background()
	raw := `{"agent_id":"agent-1","name":"Morning","prompt":"Summarize actual work","schedule_kind":"cron","cron_expr":"0 9 * * *","timezone":"Asia/Shanghai","enabled":true}`
	meta := approvedSkillTool(t, db, "scheduled_job_create", "create", raw)
	createdResult := registry.Dispatch(ctx, meta, "scheduled_job_create", raw)
	created := scheduledToolReadback(t, createdResult)
	if created.Revision != 1 || !created.Enabled || created.NextDueAt == nil ||
		!created.NextDueAt.AsTime().Equal(time.Date(2026, 12, 7, 1, 0, 0, 0, time.UTC)) {
		t.Fatal("original wall clock or due time was lost")
	}
	read := func(job *model.ScheduledJob, result *domain.ToolResult) {
		t.Helper()
		stored := scheduledToolReadback(t, registry.Dispatch(ctx, meta, "scheduled_job_get",
			fmt.Sprintf(`{"job_id":%q}`, job.JobId)))
		if !proto.Equal(stored, job) {
			t.Fatalf("original schedule readback differs: %s != %s", stored, job)
		}
		var call persistence.ToolCall
		if err := db.Where("station_receipt_result = ?", []byte(result.Content)).First(&call).Error; err != nil {
			t.Fatal(err)
		}
		if call.Status != persistence.ToolCallStatusPrepared || call.ResultPersisted ||
			call.StationReceiptStatus != persistence.ToolReceiptStatusApplied {
			t.Fatal("schedule owner settled ToolCall instead of its effect receipt")
		}
	}
	read(created, createdResult)
	replays := []struct {
		name, raw, result string
		meta              *domain.ToolCallMeta
	}{{"scheduled_job_create", raw, createdResult.Content, meta}}
	current := created
	for _, op := range []struct {
		name, change string
		enabled      bool
		hour, minute int
	}{
		{"scheduled_job_pause", "", false, 0, 0},
		{"scheduled_job_update", `,"cron_expr":"30 10 * * *"`, false, 0, 0},
		{"scheduled_job_resume", "", true, 2, 30},
		{"scheduled_job_update", `,"prompt":"Read original Tasks and summarize","name":"Later"`, true, 2, 30},
	} {
		opRaw := strings.TrimSuffix(scheduledControlArgs(current), "}") + op.change + "}"
		opMeta := approvedSkillTool(t, db, op.name, fmt.Sprintf("op-%d", current.Revision), opRaw)
		result := registry.Dispatch(ctx, opMeta, op.name, opRaw)
		next := scheduledToolReadback(t, result)
		if next.JobId != created.JobId || next.ConversationId != created.ConversationId ||
			next.Revision != current.Revision+1 || next.Enabled != op.enabled {
			t.Fatal("reminder identity or original revision changed")
		}
		if !op.enabled && next.NextDueAt != nil {
			t.Fatal("paused reminder advertised a next occurrence")
		}
		if op.enabled && (next.NextDueAt == nil ||
			!next.NextDueAt.AsTime().Equal(time.Date(2026, 12, 7, op.hour, op.minute, 0, 0, time.UTC))) {
			t.Fatal("resume did not read back the exact saved wall clock")
		}
		read(next, result)
		replays = append(replays, struct {
			name, raw, result string
			meta              *domain.ToolCallMeta
		}{op.name, opRaw, result.Content, opMeta})
		current = next
	}
	cancelRaw := scheduledControlArgs(current)
	cancelMeta := approvedSkillTool(t, db, "scheduled_job_cancel", "cancel", cancelRaw)
	cancelResult := registry.Dispatch(ctx, cancelMeta, "scheduled_job_cancel", cancelRaw)
	deleted := scheduledToolReadback(t, cancelResult)
	if deleted.JobId != current.JobId || deleted.ConversationId != current.ConversationId ||
		deleted.Revision != current.Revision+1 || deleted.Enabled || deleted.NextDueAt != nil ||
		!strings.Contains(cancelResult.Content, `"conversationRetained":true`) ||
		!strings.Contains(cancelResult.Content, `"deleted":true`) {
		t.Fatal("cancellation did not retain the exact deleted object in its receipt")
	}
	replays = append(replays, struct {
		name, raw, result string
		meta              *domain.ToolCallMeta
	}{"scheduled_job_cancel", cancelRaw, cancelResult.Content, cancelMeta})
	for _, replay := range replays {
		again := registry.Dispatch(ctx, replay.meta, replay.name, replay.raw)
		if again.IsError || again.Content != replay.result {
			t.Fatal("retry reapplied an old mutation or changed its receipt")
		}
		if err := db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", replay.meta.ToolCallID).
			Update("approved", false).Error; err != nil {
			t.Fatal(err)
		}
		if denied := registry.Dispatch(ctx, replay.meta, replay.name, replay.raw); !denied.IsError {
			t.Fatal("revoked approval recovered original mutation output")
		}
	}
	var conversation persistence.Conversation
	if err := db.First(&conversation, "id = ?", current.ConversationId).Error; err != nil {
		t.Fatal("cancel removed original conversation")
	}
	var jobs int64
	if err := db.Model(&persistence.ScheduledJob{}).Where("deleted_at IS NULL").Count(&jobs).Error; err != nil || jobs != 0 {
		t.Fatal("old receipt resurrected the canceled reminder")
	}
}

func TestScheduledManagementTriggerReplaysReceiptAfterCancellation(t *testing.T) {
	svc, db, registry := scheduledToolFixture(t)
	if err := db.AutoMigrate(persistence.AllModels()...); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	job := seedScheduledTool(t, svc, true)
	raw := fmt.Sprintf(`{"job_id":%q}`, job.JobId)
	meta := approvedSkillTool(t, db, "scheduled_job_trigger", "trigger", raw)
	first := registry.Dispatch(ctx, meta, "scheduled_job_trigger", raw)
	if first.IsError {
		t.Fatalf("original trigger failed: %s", first.Content)
	}
	if _, err := svc.DeleteScheduledJob(ctx, "ptid:person:owner", job.JobId); err != nil {
		t.Fatal(err)
	}
	again := registry.Dispatch(ctx, meta, "scheduled_job_trigger", raw)
	if again.IsError || again.Content != first.Content {
		t.Fatal("cancellation prevented recovery of the original trigger receipt")
	}
	var runs, liveJobs int64
	if err := db.Model(&persistence.ScheduledJobRun{}).Where("job_id = ?", job.JobId).
		Count(&runs).Error; err != nil || runs != 1 {
		t.Fatal("trigger replay created another occurrence")
	}
	if err := db.Model(&persistence.ScheduledJob{}).Where("id = ? AND deleted_at IS NULL", job.JobId).
		Count(&liveJobs).Error; err != nil || liveJobs != 0 {
		t.Fatal("trigger replay resurrected the canceled reminder")
	}
	if err := db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", meta.ToolCallID).
		Update("approved", false).Error; err != nil {
		t.Fatal(err)
	}
	if denied := registry.Dispatch(ctx, meta, "scheduled_job_trigger", raw); !denied.IsError {
		t.Fatal("revoked approval recovered the original trigger receipt")
	}
}

func TestScheduledManagementPausedCreateAndExpiredOnce(t *testing.T) {
	svc, db, registry := scheduledToolFixture(t)
	raw := `{"agent_id":"agent-1","name":"Once","prompt":"Remind me","schedule_kind":"once","run_at":"2026-12-07T09:00:00+08:00","timezone":"Asia/Shanghai","enabled":false}`
	meta := approvedSkillTool(t, db, "scheduled_job_create", "once", raw)
	result := registry.Dispatch(context.Background(), meta, "scheduled_job_create", raw)
	created := scheduledToolReadback(t, result)
	if created.Enabled || created.NextDueAt != nil {
		t.Fatal("paused creation retained a due time or inherited the ORM true default")
	}
	stored := scheduledToolReadback(t, registry.Dispatch(context.Background(), meta, "scheduled_job_get",
		fmt.Sprintf(`{"job_id":%q}`, created.JobId)))
	if !proto.Equal(stored, created) {
		t.Fatal("paused creation timestamps or state differ from actual storage")
	}
	svc.SetClockForTest(func() time.Time { return time.Date(2026, 12, 8, 0, 0, 0, 0, time.UTC) })
	again := registry.Dispatch(context.Background(), meta, "scheduled_job_create", raw)
	if again.IsError || again.Content != result.Content {
		t.Fatal("expired original once timestamp prevented exact receipt recovery")
	}
	resumeRaw := scheduledControlArgs(created)
	resumeMeta := approvedSkillTool(t, db, "scheduled_job_resume", "expired", resumeRaw)
	if resumed := registry.Dispatch(context.Background(), resumeMeta, "scheduled_job_resume", resumeRaw); !resumed.IsError {
		t.Fatal("expired one-shot was advertised as resumed")
	}
	live := scheduledToolReadback(t, registry.Dispatch(context.Background(), meta, "scheduled_job_get",
		fmt.Sprintf(`{"job_id":%q}`, created.JobId)))
	if !proto.Equal(live, created) {
		t.Fatal("failed expired resume changed original reminder")
	}
}

func TestScheduledManagementExactApprovalRefusals(t *testing.T) {
	for _, name := range []string{"scheduled_job_create", "scheduled_job_update", "scheduled_job_pause",
		"scheduled_job_resume", "scheduled_job_cancel"} {
		for _, denial := range []string{"actor", "topic", "turn", "arguments", "expired", "unapproved",
			"policy", "status", "owner", "missing", "claim", "fence", "payload", "agent"} {
			t.Run(name+"/"+denial, func(t *testing.T) {
				svc, db, registry := scheduledToolFixture(t)
				job := seedScheduledTool(t, svc, true)
				raw := scheduledControlArgs(job)
				if name == "scheduled_job_update" {
					raw = strings.TrimSuffix(raw, "}") + `,"name":"Changed"}`
				}
				if name == "scheduled_job_create" {
					raw = `{"agent_id":"agent-1","name":"New","prompt":"Work","schedule_kind":"interval","interval_sec":900,"timezone":"UTC","enabled":true}`
				}
				meta := approvedSkillTool(t, db, name, "denied", raw)
				updates := map[string]interface{}{}
				switch denial {
				case "actor":
					meta.ActorID = "ptid:person:other"
				case "topic":
					meta.ConversationID = "other"
				case "turn":
					meta.TurnID = "other"
				case "agent":
					meta.AgentID = "foreign"
				case "arguments":
					raw += " "
				case "expired":
					updates["execution_deadline"] = time.Now().Add(-time.Second)
				case "unapproved":
					updates["approved"] = false
				case "policy":
					updates["approval_policy"] = "auto"
				case "status":
					updates["status"] = persistence.ToolCallStatusSucceeded
				case "owner":
					updates["execution_owner"] = persistence.ToolOwnerClientCapability
				case "missing":
					if err := db.Delete(&persistence.ToolCall{}, "tool_call_id = ?", meta.ToolCallID).Error; err != nil {
						t.Fatal(err)
					}
				case "claim":
					updates["execution_claim_id"] = ""
				case "fence":
					updates["fencing_token"] = 0
				case "payload":
					updates["payload_hash"] = ""
				}
				if len(updates) > 0 {
					if err := db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", meta.ToolCallID).
						Updates(updates).Error; err != nil {
						t.Fatal(err)
					}
				}
				if result := registry.Dispatch(context.Background(), meta, name, raw); !result.IsError {
					t.Fatal("inexact approved reminder mutation was accepted")
				}
				var row persistence.ScheduledJob
				if err := db.First(&row, "id = ?", job.JobId).Error; err != nil || !proto.Equal(scheduledJobModel(&row), job) {
					t.Fatal("refused mutation changed original reminder")
				}
				for _, table := range []interface{}{&persistence.ScheduledJob{}, &persistence.Conversation{}} {
					var count int64
					expected := int64(1)
					if _, ok := table.(*persistence.Conversation); ok {
						expected = 2
					}
					if err := db.Model(table).Count(&count).Error; err != nil || count != expected {
						t.Fatal("refusal created or removed original state")
					}
				}
			})
		}
	}
}

func TestScheduledManagementReceiptFailureRollsBackOriginal(t *testing.T) {
	for _, name := range []string{"scheduled_job_create", "scheduled_job_update", "scheduled_job_pause",
		"scheduled_job_resume", "scheduled_job_cancel"} {
		t.Run(name, func(t *testing.T) {
			svc, db, registry := scheduledToolFixture(t)
			job := seedScheduledTool(t, svc, name != "scheduled_job_resume")
			raw := scheduledControlArgs(job)
			if name == "scheduled_job_update" {
				raw = strings.TrimSuffix(raw, "}") + `,"name":"Changed"}`
			}
			if name == "scheduled_job_create" {
				raw = `{"agent_id":"agent-1","name":"New","prompt":"Work","schedule_kind":"interval","interval_sec":900,"timezone":"UTC","enabled":true}`
			}
			meta := approvedSkillTool(t, db, name, "fail", raw)
			if err := db.Exec("CREATE TRIGGER deny_receipt BEFORE UPDATE ON agent_tool_calls WHEN NEW.station_receipt_status = 'applied' BEGIN SELECT RAISE(FAIL, 'receipt denied'); END").Error; err != nil {
				t.Fatal(err)
			}
			if result := registry.Dispatch(context.Background(), meta, name, raw); !result.IsError {
				t.Fatal("receipt failure was reported as applied")
			}
			var row persistence.ScheduledJob
			if err := db.First(&row, "id = ?", job.JobId).Error; err != nil || !proto.Equal(scheduledJobModel(&row), job) {
				t.Fatal("receipt failure partially changed original reminder")
			}
			for _, table := range []interface{}{&persistence.ScheduledJob{}, &persistence.Conversation{}} {
				var count int64
				expected := int64(1)
				if _, ok := table.(*persistence.Conversation); ok {
					expected = 2
				}
				if err := db.Model(table).Count(&count).Error; err != nil || count != expected {
					t.Fatal("receipt failure leaked job or conversation creation")
				}
			}
		})
	}
}

func TestScheduledManagementStaleAndForeignTargets(t *testing.T) {
	for _, name := range []string{"scheduled_job_update", "scheduled_job_pause", "scheduled_job_resume", "scheduled_job_cancel"} {
		for _, target := range []string{"stale", "foreign", "agent-revoked"} {
			t.Run(name+"/"+target, func(t *testing.T) {
				svc, db, registry := scheduledToolFixture(t)
				job := seedScheduledTool(t, svc, true)
				raw := scheduledControlArgs(job)
				if name == "scheduled_job_update" {
					raw = strings.TrimSuffix(raw, "}") + `,"name":"Changed"}`
				}
				meta := approvedSkillTool(t, db, name, "target", raw)
				switch target {
				case "stale":
					if err := db.Model(&persistence.ScheduledJob{}).Where("id = ?", job.JobId).
						Update("revision", job.Revision+1).Error; err != nil {
						t.Fatal(err)
					}
				case "foreign":
					if err := db.Model(&persistence.ScheduledJob{}).Where("id = ?", job.JobId).
						Update("actor_ptid", "ptid:person:other").Error; err != nil {
						t.Fatal(err)
					}
				case "agent-revoked":
					if err := db.Model(&persistence.Agent{}).Where("id = ?", "agent-1").
						Update("owner_actor_ptid", "ptid:person:other").Error; err != nil {
						t.Fatal(err)
					}
				}
				var before persistence.ScheduledJob
				if err := db.First(&before, "id = ?", job.JobId).Error; err != nil {
					t.Fatal(err)
				}
				if result := registry.Dispatch(context.Background(), meta, name, raw); !result.IsError {
					t.Fatal("stale or foreign reminder target was mutated")
				}
				var after persistence.ScheduledJob
				if err := db.First(&after, "id = ?", job.JobId).Error; err != nil ||
					!proto.Equal(scheduledJobModel(&before), scheduledJobModel(&after)) {
					t.Fatal("denied target was changed")
				}
			})
		}
	}
}

func TestScheduledManagementBoundedInventoryAndOriginalHistory(t *testing.T) {
	svc, db, registry := scheduledToolFixture(t)
	ctx := context.Background()
	first := seedScheduledTool(t, svc, true)
	seedScheduledTool(t, svc, false)
	seedScheduledTool(t, svc, true)
	meta := &domain.ToolCallMeta{ActorID: "ptid:person:owner", AgentID: "agent-1", ToolCallID: "read"}
	var ids []string
	for page := 1; page <= 3; page++ {
		result := registry.Dispatch(ctx, meta, "scheduled_job_list",
			fmt.Sprintf(`{"include_paused":true,"page":%d,"page_size":1}`, page))
		var envelope struct {
			Jobs     []json.RawMessage `json:"jobs"`
			NextPage int               `json:"nextPage"`
		}
		if result.IsError || json.Unmarshal([]byte(result.Content), &envelope) != nil || len(envelope.Jobs) != 1 ||
			(page < 3 && envelope.NextPage != page+1) || (page == 3 && envelope.NextPage != 0) {
			t.Fatalf("bounded original inventory failed: %+v", result)
		}
		job := &model.ScheduledJob{}
		if err := protojson.Unmarshal(envelope.Jobs[0], job); err != nil {
			t.Fatal(err)
		}
		ids = append(ids, job.JobId)
	}
	if ids[0] == ids[1] || ids[1] == ids[2] || ids[0] == ids[2] {
		t.Fatal("stable inventory duplicated original jobs")
	}
	for i, status := range []string{scheduledRunStatusRunning, scheduledRunStatusSuccess, scheduledRunStatusFailed} {
		if err := db.Create(&persistence.ScheduledJobRun{
			ID: fmt.Sprintf("run-%d", i), JobID: first.JobId, AgentID: first.AgentId,
			ConversationID: first.ConversationId, TurnID: fmt.Sprintf("turn-%d", i),
			Status: status, Trigger: "schedule", OccurrenceKey: fmt.Sprintf("key-%d", i),
			CreatedAt: svc.now().Add(time.Duration(i) * time.Minute),
		}).Error; err != nil {
			t.Fatal(err)
		}
	}
	result := registry.Dispatch(ctx, meta, "scheduled_job_runs",
		fmt.Sprintf(`{"job_id":%q,"page_size":2}`, first.JobId))
	var history struct {
		Runs     []json.RawMessage `json:"runs"`
		NextPage int               `json:"nextPage"`
	}
	if result.IsError || json.Unmarshal([]byte(result.Content), &history) != nil || len(history.Runs) != 2 || history.NextPage != 2 {
		t.Fatal("history omitted original bounds")
	}
	run := &model.ScheduledJobRun{}
	if err := protojson.Unmarshal(history.Runs[0], run); err != nil || run.RunId != "run-2" ||
		run.TurnId != "turn-2" || run.ConversationId != first.ConversationId ||
		run.Status != model.ScheduledJobRunStatus_SCHEDULED_JOB_RUN_STATUS_FAILED {
		t.Fatal("history fabricated status or lost original Turn reference")
	}
	for _, name := range []string{"scheduled_job_get", "scheduled_job_runs", "scheduled_job_list"} {
		foreign := *meta
		foreign.ActorID = "ptid:person:other"
		args := fmt.Sprintf(`{"job_id":%q}`, first.JobId)
		if name == "scheduled_job_list" {
			args = `{"agent_id":"agent-1"}`
		}
		if denied := registry.Dispatch(ctx, &foreign, name, args); !denied.IsError {
			t.Fatal("foreign account read original reminder state")
		}
	}
	for _, args := range []string{`{"page_size":101}`, `{"page":100001}`, `{"agent_id":"foreign"}`,
		`{"include_paused":true,"expected_revision":1}`} {
		if denied := registry.Dispatch(ctx, meta, "scheduled_job_list", args); !denied.IsError {
			t.Fatal("invalid inventory query was accepted")
		}
	}
}

func TestScheduledManagementCorruptReceiptAndOutputBound(t *testing.T) {
	for _, scenario := range []string{"corrupt", "oversized"} {
		t.Run(scenario, func(t *testing.T) {
			svc, db, registry := scheduledToolFixture(t)
			job := seedScheduledTool(t, svc, true)
			raw := scheduledControlArgs(job)
			meta := approvedSkillTool(t, db, "scheduled_job_pause", "receipt", raw)
			if scenario == "corrupt" {
				if result := registry.Dispatch(context.Background(), meta, "scheduled_job_pause", raw); result.IsError {
					t.Fatal(result.Content)
				}
				if err := db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", meta.ToolCallID).
					Update("station_receipt_payload_hash", "corrupt").Error; err != nil {
					t.Fatal(err)
				}
			} else {
				if err := db.Model(&persistence.ScheduledJob{}).Where("id = ?", job.JobId).
					Update("description", strings.Repeat("x", maxManagementToolResultBytes)).Error; err != nil {
					t.Fatal(err)
				}
			}
			var before persistence.ScheduledJob
			if err := db.First(&before, "id = ?", job.JobId).Error; err != nil {
				t.Fatal(err)
			}
			if result := registry.Dispatch(context.Background(), meta, "scheduled_job_pause", raw); !result.IsError {
				t.Fatal("corrupt or oversized readback was accepted")
			}
			var after persistence.ScheduledJob
			if err := db.First(&after, "id = ?", job.JobId).Error; err != nil ||
				!proto.Equal(scheduledJobModel(&before), scheduledJobModel(&after)) {
				t.Fatal("unavailable receipt changed live original state")
			}
		})
	}
}

func TestScheduledManagementPostWriteRevocationRollsBack(t *testing.T) {
	svc, db, registry := scheduledToolFixture(t)
	job := seedScheduledTool(t, svc, true)
	raw := scheduledControlArgs(job)
	meta := approvedSkillTool(t, db, "scheduled_job_pause", "revoke", raw)
	if err := db.Exec("CREATE TRIGGER revoke_after_schedule AFTER UPDATE ON agent_scheduled_jobs BEGIN UPDATE agent_tool_calls SET approved = 0 WHERE tool_call_id = 'revoke'; END").Error; err != nil {
		t.Fatal(err)
	}
	if result := registry.Dispatch(context.Background(), meta, "scheduled_job_pause", raw); !result.IsError {
		t.Fatal("post-write revocation committed schedule or receipt")
	}
	var live persistence.ScheduledJob
	if err := db.First(&live, "id = ?", job.JobId).Error; err != nil || !proto.Equal(scheduledJobModel(&live), job) {
		t.Fatal("post-write authority refusal failed to roll back original schedule")
	}
}

func TestScheduledManagementCancelPreservesAdmittedWork(t *testing.T) {
	svc, db, registry := scheduledToolFixture(t)
	job := seedScheduledTool(t, svc, true)
	turn := &persistence.AgentTurn{ID: "working", AgentID: "agent-1", ConversationID: job.ConversationId,
		Status: string(domain.TurnStatusRunning)}
	if err := db.Create(turn).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.ScheduledJobRun{ID: "running", JobID: job.JobId, AgentID: job.AgentId,
		ConversationID: job.ConversationId, TurnID: turn.ID, Status: scheduledRunStatusRunning, OccurrenceKey: "original"}).Error; err != nil {
		t.Fatal(err)
	}
	raw := scheduledControlArgs(job)
	meta := approvedSkillTool(t, db, "scheduled_job_cancel", "cancel", raw)
	if result := registry.Dispatch(context.Background(), meta, "scheduled_job_cancel", raw); result.IsError {
		t.Fatal(result.Content)
	}
	var retained persistence.AgentTurn
	if err := db.First(&retained, "id = ?", turn.ID).Error; err != nil ||
		retained.Status != string(domain.TurnStatusRunning) {
		t.Fatal("cancel silently stopped or removed already admitted work")
	}
	var runs int64
	if err := db.Model(&persistence.ScheduledJobRun{}).Where("job_id = ? AND turn_id = ?", job.JobId, turn.ID).Count(&runs).Error; err != nil || runs != 1 {
		t.Fatal("cancel lost original admitted run history")
	}
}

func TestScheduledJobRevisionSaveCannotResurrectOrOverwrite(t *testing.T) {
	svc, db, _ := scheduledToolFixture(t)
	job := seedScheduledTool(t, svc, true)
	var stale persistence.ScheduledJob
	if err := db.First(&stale, "id = ?", job.JobId).Error; err != nil {
		t.Fatal(err)
	}
	stale.Name, stale.Revision = "Stale", stale.Revision+1
	if err := db.Model(&persistence.ScheduledJob{}).Where("id = ?", job.JobId).Update("revision", 2).Error; err != nil {
		t.Fatal(err)
	}
	if err := saveScheduledJobRevision(db, &stale, 1); err == nil {
		t.Fatal("stale revision overwrote a concurrent update")
	}
	if err := db.Delete(&persistence.ScheduledJob{}, "id = ?", job.JobId).Error; err != nil {
		t.Fatal(err)
	}
	if err := saveScheduledJobRevision(db, &stale, 2); err == nil {
		t.Fatal("schedule revision save resurrected deleted original")
	}
}
