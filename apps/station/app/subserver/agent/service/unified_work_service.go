package service

import (
	"context"
	"sort"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
)

// Default per-agent conversation cap for the unified rail feed. The home
// projection uses the same bound; the rail wants recent active threads only.
const defaultUnifiedConversationLimit = 20

// UnifiedWorkItemView is the host-neutral aggregated row returned by the
// rail feed. It mirrors model.UnifiedWorkItem but stays free of proto types
// so the HTTP adapter can emit the established JSON envelope.
type UnifiedWorkItemView struct {
	Key          string `json:"key"`
	Kind         string `json:"kind"`
	ID           string `json:"id"`
	AgentID      string `json:"agent_id"`
	Title        string `json:"title"`
	Status       string `json:"status"`
	Tone         string `json:"tone"`
	Rank         int    `json:"rank"`
	UpdatedAtMS  int64  `json:"updated_at"`
	Progress     int    `json:"progress"`
	MessageCount int64  `json:"message_count"`
	Archived     bool   `json:"archived"`
	WorkspaceID  string `json:"workspace_id,omitempty"`
	Version      uint64 `json:"version"`
	// Execution lineage / auto-advancement projection for topic nodes.
	ParentID       string `json:"parent_id,omitempty"`
	ChildCount     int    `json:"child_count,omitempty"`
	StepCount      int    `json:"step_count,omitempty"`
	CompletedSteps int    `json:"completed_steps,omitempty"`
	RunningSteps   int    `json:"running_steps,omitempty"`
	ExecutionState string `json:"execution_state,omitempty"`
}

type unifiedWorkAgentLister interface {
	ListAgents(context.Context, domain.AgentListOptions) ([]domain.Agent, int64, error)
}

type unifiedWorkConversationLister interface {
	ListConversations(ctx context.Context, agentID, ptid, statusFilter string, page, pageSize int) ([]*domain.Conversation, int64, error)
}

type unifiedWorkTaskLister interface {
	ListTasks(ctx context.Context, ownerActorID, agentID string, includeArchived bool) ([]*persistence.AgentTask, error)
}

// UnifiedWorkService aggregates todo tasks and active conversations across
// every owned agent into one ordered rail feed (D2-B). All ownership is
// enforced by the underlying listers using the authenticated actor ptid.
type UnifiedWorkService struct {
	agents        unifiedWorkAgentLister
	conversations unifiedWorkConversationLister
	tasks         unifiedWorkTaskLister
	execution     unifiedWorkExecutionReader
	now           func() time.Time
}

func NewUnifiedWorkService(
	agents unifiedWorkAgentLister,
	conversations unifiedWorkConversationLister,
	tasks unifiedWorkTaskLister,
) *UnifiedWorkService {
	return NewUnifiedWorkServiceWithExecution(agents, conversations, tasks, nil)
}

// NewUnifiedWorkServiceWithExecution injects the derived execution-progress
// reader used to auto-advance topic nodes from TaskRun/ExecutionStep lineage.
func NewUnifiedWorkServiceWithExecution(
	agents unifiedWorkAgentLister,
	conversations unifiedWorkConversationLister,
	tasks unifiedWorkTaskLister,
	execution unifiedWorkExecutionReader,
) *UnifiedWorkService {
	return &UnifiedWorkService{
		agents:        agents,
		conversations: conversations,
		tasks:         tasks,
		execution:     execution,
		now:           time.Now,
	}
}

// ListUnifiedWorkItems returns the merged, canonically ordered rail rows for
// ptid. An empty ptid is rejected by the caller boundary; the service treats
// it as no owned data rather than leaking a global scan.
func (s *UnifiedWorkService) ListUnifiedWorkItems(
	ctx context.Context,
	ptid string,
	includeArchived bool,
	conversationLimitPerAgent int,
) ([]UnifiedWorkItemView, error) {
	ptid = strings.TrimSpace(ptid)
	if ptid == "" {
		return []UnifiedWorkItemView{}, nil
	}
	limit := conversationLimitPerAgent
	if limit <= 0 {
		limit = defaultUnifiedConversationLimit
	}
	if limit > 100 {
		limit = 100
	}

	items := make([]UnifiedWorkItemView, 0)

	// Tasks: the task store already enforces owner_actor_id and empty agent
	// means every owned agent. Archived rows are excluded for the active rail.
	tasks, err := s.tasks.ListTasks(ctx, ptid, "", includeArchived)
	if err != nil {
		return nil, err
	}
	for _, task := range tasks {
		if task == nil {
			continue
		}
		rank, tone := unifiedTaskRankTone(task.Status)
		items = append(items, UnifiedWorkItemView{
			Key:         "task:" + task.ID,
			Kind:        "task",
			ID:          task.ID,
			AgentID:     task.AgentID,
			Title:       task.Title,
			Status:      task.Status,
			Tone:        tone,
			Rank:        rank,
			UpdatedAtMS: task.UpdatedAt.UnixMilli(),
			Progress:    task.Progress,
			Archived:    task.ArchivedAt != nil,
		})
	}

	// Conversations: fan out per owned agent because the conversation API
	// rejects an empty agent_id. The agent list is owner-scoped.
	agents, _, err := s.agents.ListAgents(ctx, domain.AgentListOptions{
		ActorPTID: ptid,
		Page:      1,
		PageSize:  100,
	})
	if err != nil {
		return nil, err
	}
	statuses := []string{string(domain.ConversationStatusActive)}
	if includeArchived {
		statuses = append(statuses, string(domain.ConversationStatusArchived))
	}
	topicIDs := make([]string, 0)
	for i := range agents {
		agentID := agents[i].AgentID
		for _, status := range statuses {
			convs, _, listErr := s.conversations.ListConversations(
				ctx, agentID, ptid, status, 1, limit,
			)
			if listErr != nil {
				// A single agent/slice failure must not hide the whole rail;
				// skip that slice and keep the rows already gathered.
				continue
			}
			for _, conv := range convs {
				if conv == nil {
					continue
				}
				topicIDs = append(topicIDs, conv.ConversationID)
				items = append(items, UnifiedWorkItemView{
					Key:         "topic:" + conv.ConversationID,
					Kind:        "topic",
					ID:          conv.ConversationID,
					AgentID:     conv.AgentID,
					Title:       conv.Title,
					Status:      string(conv.Status),
					Tone:        "active",
					Rank:        2,
					UpdatedAtMS: conv.UpdatedAt.UnixMilli(),
					Archived:    conv.Status == domain.ConversationStatusArchived,
					Version:     conv.Version,
					ParentID:    conv.ParentID,
				})
			}
		}
	}

	s.enrichTopicExecution(ctx, ptid, topicIDs, items)
	sortUnifiedWorkItems(items)
	return items, nil
}

// enrichTopicExecution attaches derived execution lineage/progress to topic
// rows. The reader is optional so callers/tests without a store keep the
// historical flat projection. Read failures degrade to the base projection
// rather than hiding the whole rail.
func (s *UnifiedWorkService) enrichTopicExecution(
	ctx context.Context,
	ptid string,
	topicIDs []string,
	items []UnifiedWorkItemView,
) {
	if s.execution == nil || len(topicIDs) == 0 {
		return
	}
	stats, err := s.execution.ConversationStats(ctx, ptid, topicIDs)
	if err != nil {
		return
	}
	for i := range items {
		if items[i].Kind != "topic" {
			continue
		}
		stat, ok := stats[items[i].ID]
		if !ok {
			continue
		}
		items[i].ParentID = firstNonEmpty(items[i].ParentID, stat.ParentID)
		items[i].ChildCount = stat.ChildCount
		items[i].StepCount = stat.StepTotal
		items[i].CompletedSteps = stat.StepCompleted
		items[i].RunningSteps = stat.StepRunning
		items[i].ExecutionState = stat.ExecutionState
		// Tasks own their manual progress; topics adopt derived execution
		// progress only when the read model has step evidence.
		if stat.StepTotal > 0 {
			items[i].Progress = stat.Progress
		}
	}
	// Message counts are independent of execution lineage; the same GORM
	// reader implements the optional counter. Failure leaves the zero value.
	counter, ok := s.execution.(unifiedWorkMessageCounter)
	if !ok {
		return
	}
	counts, err := counter.ConversationMessageCounts(ctx, topicIDs)
	if err != nil {
		return
	}
	for i := range items {
		if items[i].Kind == "topic" {
			items[i].MessageCount = counts[items[i].ID]
		}
	}
}

// unifiedTaskRankTone mirrors the prototype taskStatusRank ordering so the
// server feed and the client canonical sort agree on attention priority.
func unifiedTaskRankTone(status string) (rank int, tone string) {
	switch status {
	case "failed":
		return 0, "blocked"
	case "paused":
		return 1, "waiting"
	case "pending", "running":
		return 2, "active"
	case "completed", "cancelled":
		return 3, "done"
	default:
		return 2, "active"
	}
}

// sortUnifiedWorkItems orders by rank asc, recency desc, then stable key asc.
func sortUnifiedWorkItems(items []UnifiedWorkItemView) {
	sort.SliceStable(items, func(i, j int) bool {
		if items[i].Rank != items[j].Rank {
			return items[i].Rank < items[j].Rank
		}
		if items[i].UpdatedAtMS != items[j].UpdatedAtMS {
			return items[i].UpdatedAtMS > items[j].UpdatedAtMS
		}
		return items[i].Key < items[j].Key
	})
}
