package service

import (
	"context"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
)

// Execution state labels projected onto unified work tree nodes. They describe
// the derived live execution of a topic (conversation), not the durable
// conversation lifecycle: a thread stays "active" after a turn completes while
// its latest execution reads "completed".
const (
	unifiedExecutionIdle      = "idle"
	unifiedExecutionRunning   = "running"
	unifiedExecutionCompleted = "completed"
	unifiedExecutionFailed    = "failed"
)

// ConversationExecutionStats is the read-model projection of one conversation
// node's execution lineage. All values are derived from authoritative
// TaskRun/ExecutionStep/Conversation rows; the feed never invents progress.
type ConversationExecutionStats struct {
	ParentID       string
	ChildCount     int
	StepTotal      int
	StepCompleted  int
	StepRunning    int
	StepFailed     int
	ExecutionState string
	Progress       int
}

// unifiedWorkExecutionReader supplies batch execution stats for the topics in
// one unified feed page. Implementations must be owner-scoped by actorPTID.
type unifiedWorkExecutionReader interface {
	ConversationStats(ctx context.Context, actorPTID string, conversationIDs []string) (map[string]ConversationExecutionStats, error)
}

// unifiedWorkMessageCounter supplies visible message totals for feed topics.
// It is optional so test doubles that only model execution can omit counts.
type unifiedWorkMessageCounter interface {
	ConversationMessageCounts(ctx context.Context, conversationIDs []string) (map[string]int64, error)
}

// gormUnifiedWorkExecutionReader reads execution lineage with portable GORM
// queries so the same aggregation runs on SQLite (tests) and PostgreSQL.
type gormUnifiedWorkExecutionReader struct {
	db *gorm.DB
}

func NewGORMUnifiedWorkExecutionReader(db *gorm.DB) *gormUnifiedWorkExecutionReader {
	return &gormUnifiedWorkExecutionReader{db: db}
}

type unifiedChildCountRow struct {
	ParentID string `gorm:"column:parent_id"`
	Count    int    `gorm:"column:n"`
}

type unifiedMessageCountRow struct {
	ConversationID string `gorm:"column:conversation_id"`
	Count          int64  `gorm:"column:n"`
}

// ConversationMessageCounts batches visible (non-tombstoned) message counts
// per conversation for the unified rail hover card. Conversation IDs are
// owner-scoped by the caller (ListUnifiedWorkItems lists only the actor's
// conversations), so no actor column is required on agent_messages.
func (r *gormUnifiedWorkExecutionReader) ConversationMessageCounts(
	ctx context.Context,
	conversationIDs []string,
) (map[string]int64, error) {
	result := make(map[string]int64, len(conversationIDs))
	if r == nil || r.db == nil || len(conversationIDs) == 0 {
		return result, nil
	}
	var rows []unifiedMessageCountRow
	if err := r.db.WithContext(ctx).
		Model(&persistence.AgentMessage{}).
		Select("conversation_id AS conversation_id, count(*) AS n").
		Where("conversation_id IN ? AND tombstoned_at IS NULL", conversationIDs).
		Group("conversation_id").
		Scan(&rows).Error; err != nil {
		return nil, err
	}
	for _, row := range rows {
		result[row.ConversationID] = row.Count
	}
	return result, nil
}

func (r *gormUnifiedWorkExecutionReader) ConversationStats(
	ctx context.Context,
	actorPTID string,
	conversationIDs []string,
) (map[string]ConversationExecutionStats, error) {
	result := make(map[string]ConversationExecutionStats, len(conversationIDs))
	if r == nil || r.db == nil || len(conversationIDs) == 0 {
		return result, nil
	}
	actorPTID = strings.TrimSpace(actorPTID)

	// Child conversation counts keyed by parent conversation id. Only direct
	// children are counted; depth rendering is a client concern.
	var childRows []unifiedChildCountRow
	if err := r.db.WithContext(ctx).
		Model(&persistence.Conversation{}).
		Select("parent_id AS parent_id, count(*) AS n").
		Where("actor_ptid = ? AND parent_id IN ?", actorPTID, conversationIDs).
		Group("parent_id").
		Scan(&childRows).Error; err != nil {
		return nil, err
	}
	for _, row := range childRows {
		stats := result[row.ParentID]
		stats.ChildCount = row.Count
		result[row.ParentID] = stats
	}

	// One CHAT TaskRun owns each conversation; resolve conversation -> task.
	var runs []persistence.TaskRun
	if err := r.db.WithContext(ctx).
		Select("task_id", "conversation_id").
		Where(
			"surface = ? AND owner_actor_ptid = ? AND conversation_id IN ?",
			int32(model.TaskSurface_TASK_SURFACE_CHAT),
			actorPTID,
			conversationIDs,
		).
		Find(&runs).Error; err != nil {
		return nil, err
	}
	taskIDByConversation := make(map[string]string, len(runs))
	taskIDs := make([]string, 0, len(runs))
	for _, run := range runs {
		if run.ConversationID == "" || run.TaskID == "" {
			continue
		}
		taskIDByConversation[run.ConversationID] = run.TaskID
		taskIDs = append(taskIDs, run.TaskID)
	}
	if len(taskIDs) == 0 {
		// No task runs means no execution steps; child counts still apply.
		for _, convID := range conversationIDs {
			stats := result[convID]
			if stats.ExecutionState == "" {
				stats.ExecutionState = unifiedExecutionIdle
			}
			result[convID] = stats
		}
		return result, nil
	}

	var steps []persistence.ExecutionStep
	if err := r.db.WithContext(ctx).
		Select("task_id", "status").
		Where("task_id IN ?", taskIDs).
		Find(&steps).Error; err != nil {
		return nil, err
	}
	stepsByTask := make(map[string][]int32, len(taskIDs))
	for _, step := range steps {
		stepsByTask[step.TaskID] = append(stepsByTask[step.TaskID], step.Status)
	}

	for _, convID := range conversationIDs {
		stats := result[convID]
		taskID := taskIDByConversation[convID]
		for _, status := range stepsByTask[taskID] {
			stats.StepTotal++
			switch status {
			case int32(model.TaskNodeStatus_TASK_NODE_STATUS_COMPLETED),
				int32(model.TaskNodeStatus_TASK_NODE_STATUS_SKIPPED):
				stats.StepCompleted++
			case int32(model.TaskNodeStatus_TASK_NODE_STATUS_RUNNING),
				int32(model.TaskNodeStatus_TASK_NODE_STATUS_PENDING):
				stats.StepRunning++
			case int32(model.TaskNodeStatus_TASK_NODE_STATUS_FAILED):
				stats.StepFailed++
			}
		}
		stats.Progress = deriveUnifiedProgress(stats)
		stats.ExecutionState = deriveUnifiedExecutionState(stats)
		result[convID] = stats
	}
	return result, nil
}

// deriveUnifiedProgress maps durable step outcomes to a 0..100 read-model
// percentage. A running step with completed siblings keeps partial credit; a
// fully terminal step set reads 100. The value is a projection, never a stored
// task assertion.
func deriveUnifiedProgress(stats ConversationExecutionStats) int {
	if stats.StepTotal == 0 {
		return 0
	}
	completed := stats.StepCompleted
	if stats.StepRunning > 0 && completed == 0 {
		// The current step has started but not settled; expose a coarse
		// in-flight signal rather than pretending progress is complete.
		return 1
	}
	progress := completed * 100 / stats.StepTotal
	if stats.StepRunning > 0 && progress >= 100 {
		progress = 99
	}
	if progress > 100 {
		progress = 100
	}
	return progress
}

func deriveUnifiedExecutionState(stats ConversationExecutionStats) string {
	if stats.StepTotal == 0 {
		return unifiedExecutionIdle
	}
	if stats.StepRunning > 0 {
		return unifiedExecutionRunning
	}
	if stats.StepFailed > 0 && stats.StepCompleted == 0 {
		return unifiedExecutionFailed
	}
	if stats.StepCompleted > 0 {
		return unifiedExecutionCompleted
	}
	return unifiedExecutionIdle
}
