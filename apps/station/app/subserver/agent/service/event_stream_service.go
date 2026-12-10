package service

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/frame/core/logger"
	"github.com/peers-labs/peers-touch/station/frame/core/store"
	"gorm.io/gorm"
)

type EventStream struct {
	ID        string
	AgentID   string
	ActorPTID string
	TaskID    string
	Directory bool
	events    chan domain.DomainEvent
	done      chan struct{}
	once      sync.Once
}

func (s *EventStream) Events() <-chan domain.DomainEvent {
	return s.events
}

func (s *EventStream) Done() <-chan struct{} {
	return s.done
}

func (s *EventStream) Close() {
	s.once.Do(func() {
		close(s.done)
	})
}

type EventStreamService struct {
	eventBus domain.EventBus
	streams  map[string][]*EventStream
	mu       sync.RWMutex
}

func NewEventStreamService(eventBus domain.EventBus) *EventStreamService {
	svc := &EventStreamService{
		eventBus: eventBus,
		streams:  make(map[string][]*EventStream),
	}

	eventBus.SubscribeAll(func(ctx context.Context, event domain.DomainEvent) error {
		svc.dispatch(event)
		return nil
	})

	return svc
}

func (s *EventStreamService) Subscribe(ctx context.Context, actorPTID, agentID, taskID string) (*EventStream, error) {
	actorPTID, agentID, taskID = strings.TrimSpace(actorPTID), strings.TrimSpace(agentID), strings.TrimSpace(taskID)
	if _, err := NewAgentService().GetAgent(ctx, actorPTID, agentID); err != nil {
		return nil, err
	}
	if taskID != "" {
		db, err := store.GetRDS(ctx, store.WithRDSDBName("agent"))
		if err != nil {
			return nil, err
		}
		if err := authorizeEventTask(ctx, db, actorPTID, agentID, taskID); err != nil {
			return nil, err
		}
	}
	stream := &EventStream{
		ID:        generateID("stream"),
		AgentID:   agentID,
		ActorPTID: actorPTID,
		TaskID:    taskID,
		events:    make(chan domain.DomainEvent, 64),
		done:      make(chan struct{}),
	}
	return s.register(ctx, agentID, stream)
}

// Directory notifications wake original-owner reads. They do not grant access
// to another actor's Task or replace its durable event cursor.
func (s *EventStreamService) SubscribeDirectory(ctx context.Context, actorPTID string) (*EventStream, error) {
	actorPTID = strings.TrimSpace(actorPTID)
	if actorPTID == "" {
		return nil, errcode.New(errcode.AgentSecurityViolation, http.StatusForbidden, "authentication required", nil)
	}
	return s.register(ctx, "actor:"+actorPTID, &EventStream{
		ID: generateID("stream"), ActorPTID: actorPTID, Directory: true,
		events: make(chan domain.DomainEvent, 64), done: make(chan struct{}),
	})
}

func (s *EventStreamService) register(ctx context.Context, key string, stream *EventStream) (*EventStream, error) {
	s.mu.Lock()
	if stream.Directory {
		directories := 0
		for _, streams := range s.streams {
			for _, existing := range streams {
				if existing.Directory {
					directories++
				}
			}
		}
		if len(s.streams[key]) >= 4 || directories >= 1024 {
			s.mu.Unlock()
			return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusTooManyRequests, "directory subscription capacity reached", nil)
		}
	}
	s.streams[key] = append(s.streams[key], stream)
	count := len(s.streams[key])
	s.mu.Unlock()

	logger.Infof(ctx, "event stream subscribed: directory=%v total=%d", stream.Directory, count)

	go func() {
		select {
		case <-ctx.Done():
		case <-stream.Done():
		}
		s.unsubscribe(key, stream)
	}()

	return stream, nil
}

func (s *EventStreamService) ReplayTaskEvents(ctx context.Context, actorPTID, agentID, taskID string, afterEventSeq int64) ([]domain.DomainEvent, error) {
	taskID = strings.TrimSpace(taskID)
	if taskID == "" {
		return nil, nil
	}
	db, err := store.GetRDS(ctx, store.WithRDSDBName("agent"))
	if err != nil {
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "failed to open agent db", err)
	}
	if err := authorizeEventTask(ctx, db, actorPTID, agentID, taskID); err != nil {
		return nil, err
	}

	var records []persistence.TaskEvent
	if err := db.WithContext(ctx).
		Where("task_id = ? AND event_seq > ?", taskID, afterEventSeq).
		Order("event_seq ASC").
		Limit(500).
		Find(&records).Error; err != nil {
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "failed to replay task events", err)
	}

	events := make([]domain.DomainEvent, 0, len(records))
	for i := range records {
		event, ok := taskEventRecordToDomainEvent(&records[i], actorPTID, agentID)
		if ok {
			events = append(events, event)
		}
	}
	return events, nil
}

func (s *EventStreamService) unsubscribe(agentID string, stream *EventStream) {
	s.mu.Lock()
	defer s.mu.Unlock()

	streams, ok := s.streams[agentID]
	if !ok {
		return
	}

	for i, st := range streams {
		if st.ID == stream.ID {
			// A dispatcher may still hold this published list after releasing
			// its read lock. Publish a replacement without moving its elements.
			remaining := make([]*EventStream, 0, len(streams)-1)
			remaining = append(remaining, streams[:i]...)
			s.streams[agentID] = append(remaining, streams[i+1:]...)
			stream.Close()
			break
		}
	}

	if len(s.streams[agentID]) == 0 {
		delete(s.streams, agentID)
	}
}

func (s *EventStreamService) dispatch(event domain.DomainEvent) {
	s.mu.RLock()
	empty := len(s.streams) == 0
	s.mu.RUnlock()
	if empty {
		return
	}
	agentID := event.AgentID
	if agentID == "" {
		agentID = event.Metadata["agent_id"]
	}
	if agentID == "" {
		return
	}

	// Resolve the owning actor for identity hydration and isolation. Events
	// without any actor reference are public/agent-wide broadcasts. The
	// Actor Identity Boundary invariant is enforced on the subscription side:
	// every stream created through Subscribe/SubscribeDirectory is
	// authenticated and carries its owner ptid, so actor-private events can
	// never reach another actor's stream. Actor-less streams are the internal
	// public fanout recipient class (the snapshot/concurrency contract) and
	// receive only actor-less public broadcasts.
	actorPTID := strings.TrimSpace(event.ActorPTID)
	if actorPTID == "" {
		actorPTID = eventOwnerPTID(event)
	}
	if actorPTID != "" {
		event.ActorPTID = actorPTID
		event.AgentID = agentID
	}
	s.mu.RLock()
	streams := append([]*EventStream(nil), s.streams[agentID]...)
	if actorPTID != "" {
		streams = append(streams, s.streams["actor:"+actorPTID]...)
	}
	s.mu.RUnlock()
	for _, stream := range streams {
		if !eventStreamAcceptsEvent(stream, event, actorPTID) {
			continue
		}
		select {
		case <-stream.Done():
			continue
		case stream.events <- event:
		default:
			logger.Warnf(context.Background(), "event stream buffer full: stream_id=%s agent_id=%s event_type=%s",
				stream.ID, agentID, event.EventType)
		}
	}
}

// eventStreamAcceptsEvent applies actor and task scoping. An actor-bound
// stream accepts only events owned by the same ptid; an unbound (public
// fanout) stream accepts only actor-less public broadcasts. A non-empty
// TaskID further restricts the stream to events carrying that task.
func eventStreamAcceptsEvent(stream *EventStream, event domain.DomainEvent, eventActorPTID string) bool {
	if stream.ActorPTID != "" {
		if eventActorPTID == "" || stream.ActorPTID != eventActorPTID {
			return false
		}
	} else if eventActorPTID != "" {
		return false
	}
	if stream.TaskID != "" && stream.TaskID != event.Metadata["task_id"] {
		return false
	}
	return true
}

// A visible shared Agent does not grant access to another user's work.
func authorizeEventTask(ctx context.Context, db *gorm.DB, actorPTID, agentID, taskID string) error {
	if strings.TrimSpace(actorPTID) == "" {
		return errcode.New(errcode.AgentSecurityViolation, http.StatusForbidden, "authentication required", nil)
	}
	var task persistence.TaskRun
	err := db.WithContext(ctx).Where("task_id = ? AND owner_actor_ptid = ?", taskID, actorPTID).First(&task).Error
	if err == nil {
		var count int64
		err = db.WithContext(ctx).Model(&persistence.Conversation{}).
			Where("id = ? AND agent_id = ? AND actor_ptid = ?", task.ConversationID, agentID, actorPTID).Count(&count).Error
		if err == nil && count == 1 {
			return nil
		}
	} else if err == gorm.ErrRecordNotFound {
		var count int64
		err = db.WithContext(ctx).Model(&persistence.CollaborationTaskNode{}).
			Joins("JOIN agent_collaboration_tasks ON agent_collaboration_tasks.id = agent_collaboration_task_nodes.task_id").
			Where("agent_collaboration_task_nodes.task_id = ? AND agent_collaboration_task_nodes.agent_id = ? AND agent_collaboration_tasks.goal_owner_ptid = ?", taskID, agentID, actorPTID).
			Count(&count).Error
		if err == nil && count > 0 {
			return nil
		}
	}
	if err != nil && err != gorm.ErrRecordNotFound {
		return errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "failed to authorize event task", err)
	}
	return errcode.New(errcode.AgentNotFound, http.StatusNotFound, "task not found", nil)
}

func eventOwnerPTID(event domain.DomainEvent) string {
	ctx := context.Background()
	db, err := store.GetRDS(ctx, store.WithRDSDBName("agent"))
	if err != nil {
		return ""
	}
	if taskID := event.Metadata["task_id"]; taskID != "" {
		var task persistence.TaskRun
		if db.Where("task_id = ?", taskID).First(&task).Error == nil {
			return task.OwnerActorPTID
		}
		var taskRecord persistence.CollaborationTask
		if db.Where("id = ?", taskID).First(&taskRecord).Error == nil {
			return taskRecord.GoalOwnerPTID
		}
		return ""
	}
	if turnID := event.Metadata["turn_id"]; turnID != "" {
		var turn persistence.AgentTurn
		if db.Where("id = ?", turnID).First(&turn).Error != nil {
			return ""
		}
		var conversation persistence.Conversation
		if db.Where("id = ?", turn.ConversationID).First(&conversation).Error == nil {
			return conversation.ActorPTID
		}
	}
	return ""
}

func SerializeEvent(event domain.DomainEvent) []byte {
	type eventEnvelope struct {
		EventID    string            `json:"event_id"`
		EventType  string            `json:"event_type"`
		OccurredAt int64             `json:"occurred_at"`
		ActorPTID  string            `json:"actor_ptid,omitempty"`
		AgentID    string            `json:"agent_id,omitempty"`
		Payload    interface{}       `json:"payload"`
		Metadata   map[string]string `json:"metadata,omitempty"`
	}

	env := eventEnvelope{
		EventID:    event.EventID,
		EventType:  event.EventType,
		OccurredAt: event.OccurredAt.UnixMilli(),
		ActorPTID:  event.ActorPTID,
		AgentID:    event.AgentID,
		Payload:    event.Payload,
		Metadata:   event.Metadata,
	}

	data, _ := json.Marshal(env)
	return data
}

func taskEventRecordToDomainEvent(record *persistence.TaskEvent, actorPTID, subscribedAgentID string) (domain.DomainEvent, bool) {
	payload := map[string]interface{}{}
	if strings.TrimSpace(record.Payload) != "" {
		if err := json.Unmarshal([]byte(record.Payload), &payload); err != nil {
			payload["raw"] = record.Payload
		}
	}
	payloadAgentID := payloadString(payload, "agent_id")
	if payloadAgentID != "" && subscribedAgentID != "" && payloadAgentID != subscribedAgentID {
		return domain.DomainEvent{}, false
	}
	agentID := payloadAgentID
	if agentID == "" {
		agentID = subscribedAgentID
	}
	metadata := map[string]string{
		"task_id":   record.TaskID,
		"event_id":  record.ID,
		"event_seq": fmt.Sprintf("%d", record.EventSeq),
	}
	if agentID != "" {
		metadata["agent_id"] = agentID
	}
	if strings.TrimSpace(record.StepID) != "" {
		metadata["node_id"] = record.StepID
	}
	return domain.DomainEvent{
		EventID:    record.ID,
		EventType:  taskEventDomainType(record.EventType, payload),
		OccurredAt: record.CreatedAt,
		ActorPTID:  strings.TrimSpace(actorPTID),
		AgentID:    agentID,
		Payload:    payload,
		Metadata:   metadata,
	}, true
}

func taskEventDomainType(eventType int32, payload map[string]interface{}) string {
	switch payloadString(payload, "block_kind") {
	case "artifact":
		return string(domain.EventTypeCollaborationArtifactCreated)
	case "gate_result":
		return string(domain.EventTypeCollaborationGateResult)
	case "decision_resolved":
		return string(domain.EventTypeCollaborationInterruptResolved)
	}
	switch model.TaskEventType(eventType) {
	case model.TaskEventType_TASK_EVENT_TYPE_TASK_CREATED:
		return string(domain.EventTypeCollaborationTaskCreated)
	case model.TaskEventType_TASK_EVENT_TYPE_TASK_STATUS_CHANGED:
		switch intPayload(payload, "status") {
		case int(model.CollaborationTaskStatus_COLLABORATION_TASK_STATUS_FAILED):
			return string(domain.EventTypeCollaborationTaskFailed)
		case int(model.CollaborationTaskStatus_COLLABORATION_TASK_STATUS_CANCELLED):
			return string(domain.EventTypeCollaborationTaskCancelled)
		default:
			return string(domain.EventTypeCollaborationTaskCompleted)
		}
	case model.TaskEventType_TASK_EVENT_TYPE_STEP_STARTED:
		return string(domain.EventTypeCollaborationNodeRunning)
	case model.TaskEventType_TASK_EVENT_TYPE_STEP_COMPLETED:
		return string(domain.EventTypeCollaborationNodeCompleted)
	case model.TaskEventType_TASK_EVENT_TYPE_STEP_FAILED:
		return string(domain.EventTypeCollaborationNodeFailed)
	case model.TaskEventType_TASK_EVENT_TYPE_ARTIFACT_CREATED:
		return string(domain.EventTypeCollaborationArtifactCreated)
	case model.TaskEventType_TASK_EVENT_TYPE_GATE_RESULT:
		return string(domain.EventTypeCollaborationGateResult)
	case model.TaskEventType_TASK_EVENT_TYPE_INTERRUPT_REQUESTED:
		return string(domain.EventTypeCollaborationInterruptRequested)
	case model.TaskEventType_TASK_EVENT_TYPE_INTERRUPT_RESOLVED:
		return string(domain.EventTypeCollaborationInterruptResolved)
	case model.TaskEventType_TASK_EVENT_TYPE_FEEDBACK_RECORDED:
		return string(domain.EventTypeCollaborationFeedbackRecorded)
	case model.TaskEventType_TASK_EVENT_TYPE_TURN_EVENT:
		return string(domain.EventTypeAgentTurnCompleted)
	default:
		return model.TaskEventType(eventType).String()
	}
}

func payloadString(payload map[string]interface{}, key string) string {
	value, ok := payload[key]
	if !ok {
		return ""
	}
	if str, ok := value.(string); ok {
		return strings.TrimSpace(str)
	}
	return ""
}

func intPayload(payload map[string]interface{}, key string) int {
	switch value := payload[key].(type) {
	case float64:
		return int(value)
	case int:
		return value
	case int32:
		return int(value)
	case int64:
		return int(value)
	default:
		return 0
	}
}
