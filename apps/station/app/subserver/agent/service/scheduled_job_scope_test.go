package service

import (
	"context"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/sandbox"
)

func TestScheduledSandboxRetainsOriginalAllocationAndRejectsReplacement(t *testing.T) {
	db, scheduler := newScheduledJobDB(t, t.Name())
	if err := db.AutoMigrate(persistence.AllModels()...); err != nil {
		t.Fatal(err)
	}
	actor := "ptid:person:test"
	if err := db.Create(&persistence.AgentCapabilityBinding{
		BindingID: "sandbox-binding", Ptid: actor, AgentID: "agent-1",
		CapabilityID: sandbox.SandboxExecuteCapability, CapabilityVersion: "1", Revision: 1, Enabled: true,
	}).Error; err != nil {
		t.Fatal(err)
	}
	request := &model.CreateScheduledJobRequest{
		AgentId: "agent-1", Name: "Sandbox follow-up", Prompt: "Continue in the original workspace",
		ScheduleKind: model.ScheduledJobScheduleKind_SCHEDULED_JOB_SCHEDULE_KIND_INTERVAL,
		IntervalSec:  60, Enabled: true,
	}
	if _, _, err := scheduler.CreateScheduledJob(context.Background(), actor, request); err == nil {
		t.Fatal("scheduling allocated an absent workspace")
	}
	allocation := persistence.AgentWorkspaceSandbox{
		SandboxRef: "original-sandbox", ActorPtid: actor, AgentID: "agent-1",
		WorkspaceRoot: sandbox.SandboxWorkspaceRoot, VolumeRef: "original-volume",
		State: string(sandbox.StateAllocated), Revision: 1, CreatedAt: time.Now(),
	}
	if err := db.Create(&allocation).Error; err != nil {
		t.Fatal(err)
	}
	job, _, err := scheduler.CreateScheduledJob(context.Background(), actor, request)
	if err != nil || job.GetExecutionLocation().GetSandboxRef() != allocation.SandboxRef {
		t.Fatal("scheduled location lost original sandbox", job, err)
	}
	var stored persistence.ScheduledJob
	if err := db.First(&stored, "id = ?", job.JobId).Error; err != nil {
		t.Fatal(err)
	}
	// Container recreation retains the exact persistent workspace.
	if err := db.Model(&allocation).Updates(map[string]any{"state": string(sandbox.StateDormant), "revision": 2}).Error; err != nil {
		t.Fatal(err)
	}
	if err := validateScheduledBindings(db, actor, "agent-1", stored.BindingAuthority); err != nil {
		t.Fatal("original dormant workspace was rejected", err)
	}
	if err := db.Create(&persistence.TurnQueueEntry{
		ID: "scheduled-queue", ConversationID: job.ConversationId, AgentID: "agent-1", Ptid: actor,
		ClientIdempotencyKey: "scheduled-input", AdmittedTurnID: "scheduled-turn",
		RequestPayload:            []byte("original-input"),
		ScheduledBindingAuthority: stored.BindingAuthority, QueueSequence: 1, Status: queueStatusPending,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&allocation).Update("state", string(sandbox.StateReleased)).Error; err != nil {
		t.Fatal(err)
	}
	replacement := allocation
	replacement.SandboxRef, replacement.VolumeRef = "replacement-sandbox", "replacement-volume"
	replacement.CreatedAt = allocation.CreatedAt.Add(time.Minute)
	if err := db.Create(&replacement).Error; err != nil {
		t.Fatal(err)
	}
	if err := validateScheduledBindings(db, actor, "agent-1", stored.BindingAuthority); err == nil {
		t.Fatal("scheduled work adopted a replacement allocation")
	}
	if err := validateScheduledTurnScope(db, actor, "agent-1", "scheduled-turn"); err == nil {
		t.Fatal("admitted scheduled Turn adopted a replacement before tool dispatch")
	}
}
