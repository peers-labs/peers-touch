package service

import (
	"context"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
)

// TestBeginChildChatStepRecordsParentLinkage pins the delegation lineage
// contract: a delegated child turn's ExecutionStep carries the parent step id
// and starts in RUNNING, so the unified work tree can project nested progress.
func TestBeginChildChatStepRecordsParentLinkage(t *testing.T) {
	db := openConversationAuthorityDB(t, "chat_child_step")
	if err := db.AutoMigrate(persistence.AllModels()...); err != nil {
		t.Fatalf("migrate agent models: %v", err)
	}
	svc := NewChatTaskService(nil)
	ctx := context.Background()

	const actorPTID = "ptid:person:child-step"
	const parentConv = "conv-parent-step"
	const childConv = "conv-child-step"

	parentTaskID, err := svc.EnsureChatTask(ctx, actorPTID, "agent-1", parentConv, "parent goal", "parent goal")
	if err != nil {
		t.Fatalf("ensure parent task: %v", err)
	}
	parentAuthority, err := svc.BeginChatStep(ctx, parentTaskID, "agent-1", "parent turn")
	if err != nil {
		t.Fatalf("begin parent step: %v", err)
	}

	childTaskID, err := svc.EnsureChatTask(ctx, actorPTID, "agent-1", childConv, "child goal", "child goal")
	if err != nil {
		t.Fatalf("ensure child task: %v", err)
	}
	childAuthority, err := svc.BeginChildChatStep(ctx, childTaskID, "agent-1", "delegated work", parentAuthority.StepID)
	if err != nil {
		t.Fatalf("begin child step: %v", err)
	}
	if childAuthority.StepID == parentAuthority.StepID || childAuthority.StepID == "" {
		t.Fatalf("child step id must be distinct and non-empty: %+v", childAuthority)
	}

	var childStep persistence.ExecutionStep
	if err := db.Where("step_id = ?", childAuthority.StepID).First(&childStep).Error; err != nil {
		t.Fatalf("load child step: %v", err)
	}
	if childStep.ParentStepID != parentAuthority.StepID {
		t.Fatalf("child parent_step_id=%q want %q", childStep.ParentStepID, parentAuthority.StepID)
	}
	if childStep.TaskID != childTaskID {
		t.Fatalf("child task_id=%q want %q", childStep.TaskID, childTaskID)
	}
	if childStep.Status != 2 { // TASK_NODE_STATUS_RUNNING
		t.Fatalf("new child step status=%d want RUNNING(2)", childStep.Status)
	}

	// A root step without an explicit parent keeps an empty parent linkage.
	rootAuthority, err := svc.BeginChatStep(ctx, parentTaskID, "agent-1", "another root turn")
	if err != nil {
		t.Fatalf("begin root step: %v", err)
	}
	var rootStep persistence.ExecutionStep
	if err := db.Where("step_id = ?", rootAuthority.StepID).First(&rootStep).Error; err != nil {
		t.Fatalf("load root step: %v", err)
	}
	if rootStep.ParentStepID != "" {
		t.Fatalf("root step must not inherit a parent, got %q", rootStep.ParentStepID)
	}
}
