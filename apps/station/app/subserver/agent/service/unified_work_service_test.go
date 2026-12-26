package service

import (
	"context"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

type unifiedAgentStub struct {
	agents []domain.Agent
}

func (s unifiedAgentStub) ListAgents(context.Context, domain.AgentListOptions) ([]domain.Agent, int64, error) {
	return s.agents, int64(len(s.agents)), nil
}

type unifiedConvStub struct {
	byAgent map[string][]*domain.Conversation
}

func (s unifiedConvStub) ListConversations(_ context.Context, agentID, _ string, _ string, _, _ int) ([]*domain.Conversation, int64, error) {
	return s.byAgent[agentID], int64(len(s.byAgent[agentID])), nil
}

func newUnifiedWorkTestService(t *testing.T, convs map[string][]*domain.Conversation) (*UnifiedWorkService, *gorm.DB) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open("file:unified_work_test?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	if err := db.AutoMigrate(&persistence.AgentTask{}); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	injectOrchestrationServiceTestStore(t, db)
	agents := []domain.Agent{{AgentID: "agent-a"}, {AgentID: "agent-b"}}
	svc := NewUnifiedWorkService(unifiedAgentStub{agents: agents}, unifiedConvStub{byAgent: convs}, NewAgentTaskService())
	return svc, db
}

func TestUnifiedWorkAggregatesTasksAndConversationsAcrossAgents(t *testing.T) {
	now := time.Now().UTC()
	convs := map[string][]*domain.Conversation{
		"agent-a": {{ConversationID: "c1", AgentID: "agent-a", Title: "A topic", Status: domain.ConversationStatusActive, UpdatedAt: now}},
		"agent-b": {{ConversationID: "c2", AgentID: "agent-b", Title: "B topic", Status: domain.ConversationStatusActive, UpdatedAt: now.Add(-time.Hour)}},
	}
	svc, _ := newUnifiedWorkTestService(t, convs)
	ctx := context.Background()
	owner := "ptid:unified-owner"

	taskSvc := NewAgentTaskService()
	if _, err := taskSvc.CreateTask(ctx, owner, "Owner task", "d", "agent-a", "high", ""); err != nil {
		t.Fatalf("create owner task: %v", err)
	}
	if _, err := taskSvc.CreateTask(ctx, "ptid:other", "Other task", "d", "agent-a", "medium", ""); err != nil {
		t.Fatalf("create other task: %v", err)
	}

	items, err := svc.ListUnifiedWorkItems(ctx, owner, false, 0)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	var keys []string
	var kinds []string
	for _, it := range items {
		keys = append(keys, it.Key)
		kinds = append(kinds, it.Kind)
		if it.Key == "task:other" {
			t.Fatalf("foreign owner task leaked: %+v", it)
		}
	}
	if len(items) != 3 { // 1 owner task + 2 conversations
		t.Fatalf("len(items)=%d keys=%v, want 3", len(items), keys)
	}
	foundTask, foundC1, foundC2 := false, false, false
	for _, it := range items {
		if it.Kind == "task" && it.Title == "Owner task" {
			foundTask = true
			if it.AgentID != "agent-a" || it.Rank != 2 {
				t.Fatalf("bad task mapping: %+v", it)
			}
		}
		if it.Key == "topic:c1" {
			foundC1 = true
		}
		if it.Key == "topic:c2" {
			foundC2 = true
		}
	}
	if !foundTask || !foundC1 || !foundC2 {
		t.Fatalf("missing rows task=%v c1=%v c2=%v keys=%v", foundTask, foundC1, foundC2, keys)
	}
	if len(kinds) != 3 {
		t.Fatalf("kinds=%v", kinds)
	}
}

func TestUnifiedWorkArchiveFilterAndEmptyActor(t *testing.T) {
	svc, _ := newUnifiedWorkTestService(t, nil)
	ctx := context.Background()
	owner := "ptid:unified-archive"
	task, err := NewAgentTaskService().CreateTask(ctx, owner, "to archive", "d", "agent-a", "medium", "")
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	if _, err := NewAgentTaskService().ArchiveTask(ctx, owner, task.ID); err != nil {
		t.Fatalf("archive: %v", err)
	}

	active, err := svc.ListUnifiedWorkItems(ctx, owner, false, 0)
	if err != nil {
		t.Fatalf("active list: %v", err)
	}
	for _, it := range active {
		if it.ID == task.ID {
			t.Fatal("archived task must be excluded from active feed")
		}
	}
	all, err := svc.ListUnifiedWorkItems(ctx, owner, true, 0)
	if err != nil {
		t.Fatalf("all list: %v", err)
	}
	var archivedRow *UnifiedWorkItemView
	for i := range all {
		if all[i].ID == task.ID {
			archivedRow = &all[i]
		}
	}
	if archivedRow == nil || !archivedRow.Archived {
		t.Fatalf("archived task missing or flagged: %+v", archivedRow)
	}

	empty, err := svc.ListUnifiedWorkItems(ctx, "", true, 0)
	if err != nil {
		t.Fatalf("empty actor: %v", err)
	}
	if len(empty) != 0 {
		t.Fatalf("empty actor must yield no rows, got %d", len(empty))
	}
}

func TestUnifiedWorkSortRankThenRecency(t *testing.T) {
	older := time.Now().Add(-2 * time.Hour)
	now := time.Now()
	items := []UnifiedWorkItemView{
		{Key: "topic:old-active", Kind: "topic", Rank: 2, UpdatedAtMS: older.UnixMilli()},
		{Key: "task:failed", Kind: "task", Rank: 0, UpdatedAtMS: now.UnixMilli()},
		{Key: "topic:new-active", Kind: "topic", Rank: 2, UpdatedAtMS: now.UnixMilli()},
	}
	sortUnifiedWorkItems(items)
	if items[0].Key != "task:failed" {
		t.Fatalf("rank-0 row must sort first, got %s", items[0].Key)
	}
	if items[1].Key != "topic:new-active" || items[2].Key != "topic:old-active" {
		t.Fatalf("recency order wrong: %s before %s", items[1].Key, items[2].Key)
	}
}

type unifiedEmptyTaskStub struct{}

func (unifiedEmptyTaskStub) ListTasks(context.Context, string, string, bool) ([]*persistence.AgentTask, error) {
	return nil, nil
}

func newUnifiedExecutionTestService(t *testing.T, convs map[string][]*domain.Conversation) (*UnifiedWorkService, *gorm.DB) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open("file:unified_execution_test?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	if err := db.AutoMigrate(
		&persistence.TaskRun{},
		&persistence.ExecutionStep{},
		&persistence.Conversation{},
	); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	agents := []domain.Agent{{AgentID: "agent-a"}}
	svc := NewUnifiedWorkServiceWithExecution(
		unifiedAgentStub{agents: agents},
		unifiedConvStub{byAgent: convs},
		unifiedEmptyTaskStub{},
		NewGORMUnifiedWorkExecutionReader(db),
	)
	return svc, db
}

func TestUnifiedWorkProjectsExecutionProgressAndDelegationLineage(t *testing.T) {
	now := time.Now().UTC()
	parentID := "conv-parent"
	childID := "conv-child"
	convs := map[string][]*domain.Conversation{
		"agent-a": {
			{ConversationID: parentID, AgentID: "agent-a", Title: "Parent", Status: domain.ConversationStatusActive, UpdatedAt: now},
			{ConversationID: childID, AgentID: "agent-a", Title: "Child", Status: domain.ConversationStatusActive, UpdatedAt: now, ParentID: parentID},
		},
	}
	svc, db := newUnifiedExecutionTestService(t, convs)
	owner := "ptid:unified-exec"

	// Parent chat task with one completed + one running step -> 50% and running.
	parentTask := "chat-parent"
	if err := db.Create(&persistence.TaskRun{
		TaskID: parentTask, Surface: 1, OwnerActorPTID: owner, ConversationID: parentID,
	}).Error; err != nil {
		t.Fatalf("create parent run: %v", err)
	}
	if err := db.Create(&persistence.ExecutionStep{StepID: "step-p1", TaskID: parentTask, AgentID: "agent-a", Status: 3, StartedAt: now}).Error; err != nil {
		t.Fatalf("create completed step: %v", err)
	}
	if err := db.Create(&persistence.ExecutionStep{StepID: "step-p2", TaskID: parentTask, AgentID: "agent-a", Status: 2, StartedAt: now}).Error; err != nil {
		t.Fatalf("create running step: %v", err)
	}
	// Child conversation row so the parent child-count aggregation sees it.
	parentRef := parentID
	if err := db.Create(&persistence.Conversation{ID: childID, AgentID: "agent-a", ActorPTID: owner, Status: "active", ParentID: &parentRef}).Error; err != nil {
		t.Fatalf("create child conversation: %v", err)
	}

	items, err := svc.ListUnifiedWorkItems(context.Background(), owner, false, 0)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	byID := map[string]UnifiedWorkItemView{}
	for _, item := range items {
		byID[item.ID] = item
	}
	parent, ok := byID[parentID]
	if !ok {
		t.Fatalf("parent topic missing: %+v", items)
	}
	if parent.ChildCount != 1 {
		t.Fatalf("parent child_count=%d want 1", parent.ChildCount)
	}
	if parent.StepCount != 2 || parent.CompletedSteps != 1 || parent.RunningSteps != 1 {
		t.Fatalf("parent step stats wrong: %+v", parent)
	}
	if parent.ExecutionState != unifiedExecutionRunning {
		t.Fatalf("parent execution_state=%q want running", parent.ExecutionState)
	}
	if parent.Progress != 50 {
		t.Fatalf("parent progress=%d want 50", parent.Progress)
	}
	child, ok := byID[childID]
	if !ok {
		t.Fatalf("child topic missing: %+v", items)
	}
	if child.ParentID != parentID {
		t.Fatalf("child parent_id=%q want %q", child.ParentID, parentID)
	}
	if child.ExecutionState != unifiedExecutionIdle {
		t.Fatalf("child without steps should be idle, got %q", child.ExecutionState)
	}
}

func TestUnifiedWorkProjectsMessageCounts(t *testing.T) {
	now := time.Now().UTC()
	convID := "conv-msgs"
	convs := map[string][]*domain.Conversation{
		"agent-a": {
			{ConversationID: convID, AgentID: "agent-a", Title: "Chat", Status: domain.ConversationStatusActive, UpdatedAt: now},
		},
	}
	db, err := gorm.Open(sqlite.Open("file:unified_message_count_test?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	if err := db.AutoMigrate(
		&persistence.TaskRun{},
		&persistence.ExecutionStep{},
		&persistence.Conversation{},
		&persistence.AgentMessage{},
	); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	svc := NewUnifiedWorkServiceWithExecution(
		unifiedAgentStub{agents: []domain.Agent{{AgentID: "agent-a"}}},
		unifiedConvStub{byAgent: convs},
		unifiedEmptyTaskStub{},
		NewGORMUnifiedWorkExecutionReader(db),
	)

	for i, role := range []string{"user", "assistant", "user", "assistant"} {
		msg := persistence.AgentMessage{
			ID:             "msg-" + string(rune('a'+i)),
			ConversationID: convID,
			Role:           role,
			Status:         "completed",
			Seq:            int64(i + 1),
		}
		if i == 3 {
			tombstone := now
			msg.TombstonedAt = &tombstone
		}
		if err := db.Create(&msg).Error; err != nil {
			t.Fatalf("create message %d: %v", i, err)
		}
	}

	items, err := svc.ListUnifiedWorkItems(context.Background(), "ptid:unified-msgs", false, 0)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(items) != 1 {
		t.Fatalf("items=%d want 1", len(items))
	}
	if items[0].MessageCount != 3 {
		t.Fatalf("message_count=%d want 3 (tombstoned excluded)", items[0].MessageCount)
	}
}

func TestUnifiedWorkProgressStateDerivation(t *testing.T) {
	cases := []struct {
		name  string
		stats ConversationExecutionStats
		state string
	}{
		{name: "no steps", stats: ConversationExecutionStats{}, state: unifiedExecutionIdle},
		{name: "running", stats: ConversationExecutionStats{StepTotal: 1, StepRunning: 1}, state: unifiedExecutionRunning},
		{name: "completed", stats: ConversationExecutionStats{StepTotal: 2, StepCompleted: 2}, state: unifiedExecutionCompleted},
		{name: "failed only", stats: ConversationExecutionStats{StepTotal: 1, StepFailed: 1}, state: unifiedExecutionFailed},
		{name: "running overrides failed", stats: ConversationExecutionStats{StepTotal: 2, StepFailed: 1, StepRunning: 1}, state: unifiedExecutionRunning},
	}
	for _, tc := range cases {
		if got := deriveUnifiedExecutionState(tc.stats); got != tc.state {
			t.Errorf("%s: state=%q want %q", tc.name, got, tc.state)
		}
	}
	if got := deriveUnifiedProgress(ConversationExecutionStats{StepTotal: 2, StepCompleted: 2}); got != 100 {
		t.Fatalf("completed progress=%d want 100", got)
	}
	if got := deriveUnifiedProgress(ConversationExecutionStats{StepTotal: 2, StepCompleted: 1}); got != 50 {
		t.Fatalf("half progress=%d want 50", got)
	}
	if got := deriveUnifiedProgress(ConversationExecutionStats{StepTotal: 1, StepRunning: 1}); got != 1 {
		t.Fatalf("in-flight progress=%d want coarse 1", got)
	}
}
