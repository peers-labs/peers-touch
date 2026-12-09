package service

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

func TestScheduledJobAttachRetainsOriginalConversation(t *testing.T) {
	db, scheduler := newScheduledJobDB(t, t.Name())
	original := persistence.Conversation{
		ID: "original", ActorPTID: "ptid:person:test", AgentID: "agent-1",
		Title: "Original context", Status: "active", Version: 7,
	}
	if err := db.Create(&original).Error; err != nil {
		t.Fatal(err)
	}
	mode := model.ScheduledJobConversationMode_SCHEDULED_JOB_CONVERSATION_MODE_ATTACH_EXISTING
	request := &model.CreateScheduledJobRequest{
		AgentId: "agent-1", Name: "Follow up", Prompt: "Continue the original work",
		ScheduleKind: model.ScheduledJobScheduleKind_SCHEDULED_JOB_SCHEDULE_KIND_INTERVAL,
		IntervalSec:  60, Enabled: true, ConversationMode: &mode, TargetConversationId: &original.ID,
		IdempotencyKey: "same-follow-up",
	}
	job, id, err := scheduler.CreateScheduledJob(context.Background(), original.ActorPTID, request)
	if err != nil || id != original.ID || job.ConversationId != original.ID {
		t.Fatal("scheduled task did not attach to original conversation", job, id, err)
	}
	replay, _, err := scheduler.CreateScheduledJob(context.Background(), original.ActorPTID, request)
	if err != nil || replay.JobId != job.JobId {
		t.Fatal("create replay did not retain original task", replay, err)
	}
	var count int64
	if err := db.Model(&persistence.Conversation{}).Count(&count).Error; err != nil || count != 1 {
		t.Fatal("attach created another conversation", count, err)
	}
	var unchanged persistence.Conversation
	if err := db.First(&unchanged, "id = ?", original.ID).Error; err != nil ||
		unchanged.Title != original.Title || unchanged.Version != original.Version {
		t.Fatal("scheduling changed original conversation context", unchanged, err)
	}
}

func TestScheduledJobAttachRejectsForeignOrInactiveConversation(t *testing.T) {
	for _, test := range []struct{ actor, agent, status string }{
		{"ptid:person:foreign", "agent-1", "active"},
		{"ptid:person:test", "other-agent", "active"},
		{"ptid:person:test", "agent-1", "archived"},
	} {
		t.Run(test.actor+test.agent+test.status, func(t *testing.T) {
			db, scheduler := newScheduledJobDB(t, t.Name())
			target := persistence.Conversation{ID: "foreign-target", ActorPTID: test.actor,
				AgentID: test.agent, Status: test.status}
			if err := db.Create(&target).Error; err != nil {
				t.Fatal(err)
			}
			mode := model.ScheduledJobConversationMode_SCHEDULED_JOB_CONVERSATION_MODE_ATTACH_EXISTING
			_, _, err := scheduler.CreateScheduledJob(context.Background(), "ptid:person:test",
				&model.CreateScheduledJobRequest{
					AgentId: "agent-1", Name: "Follow up", Prompt: "Continue",
					ScheduleKind: model.ScheduledJobScheduleKind_SCHEDULED_JOB_SCHEDULE_KIND_INTERVAL,
					IntervalSec:  60, Enabled: true, ConversationMode: &mode, TargetConversationId: &target.ID,
				})
			if err == nil {
				t.Fatal("unowned or inactive target was accepted")
			}
			var jobs int64
			if err := db.Model(&persistence.ScheduledJob{}).Count(&jobs).Error; err != nil || jobs != 0 {
				t.Fatal("rejected target produced a job", jobs, err)
			}
		})
	}
}

func scheduledApprovalFixture(t *testing.T, policy model.CapabilityApprovalPolicy) (
	toolDispatchFixture, *ScheduledJobService, *TurnService, ToolBatchProposal,
) {
	t.Helper()
	fixture := newToolDispatchFixture(t)
	t.Cleanup(setupTestCatalog())
	if err := fixture.db.AutoMigrate(persistence.AllModels()...); err != nil {
		t.Fatal(err)
	}
	if err := fixture.db.Create(&persistence.Agent{
		ID: "agent-1", OwnerActorPTID: fixture.actorID, Name: "Scheduler", Version: 1,
	}).Error; err != nil {
		t.Fatal(err)
	}
	proposal := fixture.authorizedProposalForOwner(t, "schedule", policy,
		model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY, true,
		model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION)
	proposal.Calls[0].ToolName = "scheduled_job_create"
	proposal.Calls[0].Arguments = []byte(`{"agent_id":"agent-1","name":"Follow up","schedule_kind":"interval","interval_sec":60,"prompt":"Continue this work","timezone":"UTC","enabled":true}`)
	if err := fixture.db.Model(&persistence.CapabilityManifest{}).
		Where("capability_id = ?", proposal.Calls[0].CapabilityID).
		Update("source_instance_id", proposal.Calls[0].ToolName).Error; err != nil {
		t.Fatal(err)
	}
	proposal.Provider, proposal.Model = "test-provider", "test-model"
	resolver := fixture.seedPinnedRuntimeAuthority(t, proposal, 0)
	scheduler := NewScheduledJobServiceWithDB(newTurnAdmissionServiceWithDB(fixture.db), fixture.db)
	registry := NewToolRegistryService(nil, nil)
	registry.RegisterScheduledJobManagementTools(scheduler)
	turns := &TurnService{toolDispatch: fixture.service, toolRegistry: registry, admissionResolver: resolver}
	return fixture, scheduler, turns, proposal
}

func TestScheduledJobToolAlwaysWaitsForHumanAndWritesOnce(t *testing.T) {
	fixture, scheduler, turns, proposal := scheduledApprovalFixture(t,
		model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO)
	ctx := context.Background()
	decisions, err := fixture.service.ProposeAuthorizedBatch(ctx, proposal)
	if err != nil || len(decisions) != 1 {
		t.Fatal("schedule proposal failed", decisions, err)
	}
	var call persistence.ToolCall
	if err := fixture.db.First(&call, "tool_call_id = ?", proposal.Calls[0].ToolCallID).Error; err != nil {
		t.Fatal(err)
	}
	if call.Status != persistence.ToolCallStatusWaitingApproval || call.Approved ||
		call.ExecutionDeadline == nil || !call.ExecutionDeadline.Equal(fixture.now.Add(24*time.Hour)) {
		t.Fatal("AUTO policy bypassed the mandatory 24h human confirmation", call)
	}
	meta := &domain.ToolCallMeta{ActorID: fixture.actorID, AgentID: proposal.AgentID,
		ConversationID: proposal.ConversationID, TurnID: proposal.TurnID, ToolCallID: call.ToolCallID}
	if _, err := scheduler.executeScheduledJobManagementTool(ctx, meta, call.ToolName, call.BoundedArguments); err == nil {
		t.Fatal("direct handler dispatch bypassed approval")
	}
	if err := turns.executeReadyStationTools(ctx); err != nil {
		t.Fatal(err)
	}
	var count int64
	if err := fixture.db.Model(&persistence.ScheduledJob{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatal("task was persisted before user approval", count, err)
	}
	decision := &model.SubmitToolApprovalDecisionRequest{
		ApprovalId: decisions[0].ApprovalID, ToolCallId: call.ToolCallID, DecisionId: "schedule-human",
		ExpectedRevision: decisions[0].DecisionRevision, Approved: true, IdempotencyKey: "schedule-human",
	}
	decision.PayloadHash = decisionPayloadHash(decision)
	for i := 0; i < 2; i++ {
		if _, err := fixture.service.SubmitDecision(ctx, fixture.actorID, decision); err != nil {
			t.Fatal("approval or replay failed", err)
		}
		if err := turns.executeReadyStationTools(ctx); err != nil {
			t.Fatal("approved task did not execute through original worker", err)
		}
	}
	var job persistence.ScheduledJob
	if err := fixture.db.First(&job).Error; err != nil {
		t.Fatal("approved tool did not persist task", err)
	}
	if err := fixture.db.Model(&persistence.ScheduledJob{}).Count(&count).Error; err != nil || count != 1 ||
		job.ConversationID != proposal.ConversationID || job.Origin != "agent" {
		t.Fatal("approval did not produce exactly one attached Agent task", count, job, err)
	}
	if err := fixture.db.First(&call, "tool_call_id = ?", call.ToolCallID).Error; err != nil ||
		call.Status != persistence.ToolCallStatusSucceeded || !call.ResultPersisted {
		t.Fatal("task result did not use the original ToolCall receipt", call, err)
	}
}

func TestScheduledJobToolDenyAndExpiryWriteNothing(t *testing.T) {
	for _, expire := range []bool{false, true} {
		t.Run(map[bool]string{false: "deny", true: "expiry"}[expire], func(t *testing.T) {
			policy := model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_DENY
			if expire {
				policy = model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO
			}
			fixture, _, turns, proposal := scheduledApprovalFixture(t, policy)
			if _, err := fixture.service.ProposeAuthorizedBatch(context.Background(), proposal); err != nil {
				t.Fatal(err)
			}
			if expire {
				fixture.service.now = func() time.Time { return fixture.now.Add(24*time.Hour + time.Second) }
				if _, err := fixture.service.SettleExpiredToolCalls(context.Background()); err != nil {
					t.Fatal(err)
				}
			}
			if err := turns.executeReadyStationTools(context.Background()); err != nil {
				t.Fatal(err)
			}
			var count int64
			if err := fixture.db.Model(&persistence.ScheduledJob{}).Count(&count).Error; err != nil || count != 0 {
				t.Fatal("denied/expired proposal produced a task", count, err)
			}
		})
	}
}

func TestScheduledJobQueueKeepsPendingAndOriginalTurnAcrossRecovery(t *testing.T) {
	db, scheduler := newScheduledJobDB(t, t.Name())
	ctx := context.Background()
	job, conversationID, err := scheduler.CreateScheduledJob(ctx, "ptid:person:test", &model.CreateScheduledJobRequest{
		AgentId: "agent-1", Name: "Queued follow-up", Prompt: "Continue later", Enabled: true,
		ScheduleKind: model.ScheduledJobScheduleKind_SCHEDULED_JOB_SCHEDULE_KIND_INTERVAL, IntervalSec: 60,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.AgentTurn{ID: "busy", ConversationID: conversationID,
		AgentID: job.AgentId, Status: string(domain.TurnStatusRunning), StartedAt: time.Now()}).Error; err != nil {
		t.Fatal(err)
	}
	run, err := scheduler.TriggerScheduledJob(ctx, "ptid:person:test",
		&model.TriggerScheduledJobRequest{JobId: job.JobId, IdempotencyKey: "queued-occurrence"})
	if err != nil || run.Status != model.ScheduledJobRunStatus_SCHEDULED_JOB_RUN_STATUS_PENDING ||
		run.TurnId == "" || run.StartedAt != nil {
		t.Fatal("queued scheduled task was reported as running", run, err)
	}
	var queued persistence.AgentTurn
	if err := db.First(&queued, "id = ?", run.TurnId).Error; err != nil ||
		queued.Status != string(domain.TurnStatusQueued) || queued.ConversationID != conversationID {
		t.Fatal("queued task lost its original Turn", queued, err)
	}
	restarted := NewScheduledJobServiceWithDB(scheduler.admission, db)
	restarted.recoverScheduledRuns(ctx)
	if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", "busy").
		Update("status", string(domain.TurnStatusCompleted)).Error; err != nil {
		t.Fatal(err)
	}
	promoted, err := scheduler.admission.AdmitNext(ctx, "ptid:person:test", conversationID)
	if err != nil || promoted == nil || promoted.Admission.TurnId != run.TurnId {
		t.Fatal("FIFO promotion replaced scheduled Turn", promoted, err)
	}
	restarted.recoverScheduledRuns(ctx)
	var stored persistence.ScheduledJobRun
	if err := db.First(&stored, "id = ?", run.RunId).Error; err != nil ||
		stored.Status != scheduledRunStatusRunning || stored.StartedAt == nil {
		t.Fatal("recovery did not observe original queue promotion", stored, err)
	}
	ended := time.Now().UTC()
	if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", run.TurnId).
		Updates(map[string]any{"status": string(domain.TurnStatusCompleted), "ended_at": ended}).Error; err != nil {
		t.Fatal(err)
	}
	restarted.recoverScheduledRuns(ctx)
	if err := db.First(&stored, "id = ?", run.RunId).Error; err != nil || stored.Status != scheduledRunStatusSuccess {
		t.Fatal("recovery did not settle original scheduled Turn", stored, err)
	}
}

func TestScheduledJobToolDecodeRejectsUnknownContract(t *testing.T) {
	for _, raw := range []string{`null`, `[]`, `{"schedule_kind":"bad"}`, `{"unknown_field":true}`} {
		if err := decodeScheduledTool(json.RawMessage(raw), &model.CreateScheduledJobRequest{}); err == nil {
			t.Fatal("invalid scheduled contract was accepted", raw)
		}
	}
}
