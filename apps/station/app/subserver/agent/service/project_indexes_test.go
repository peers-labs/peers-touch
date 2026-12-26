package service

import (
	"context"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

func TestTaskEventWriterPersistsProjectAcceptanceIndexes(t *testing.T) {
	db := openResumeCollaborationTaskDB(t, "project_acceptance_indexes")
	injectOrchestrationServiceTestStore(t, db)
	writer := NewTaskEventWriter(nil)
	ctx := context.Background()

	if _, err := writer.Append(ctx, "evt_gate_failed_index", "task-acceptance-index", "", "", string(domain.EventTypeCollaborationGateResult), map[string]interface{}{
		"block_kind":  "gate_result",
		"gate_id":     "gate-typecheck",
		"status":      "failed",
		"blocking":    true,
		"summary":     "typecheck failed",
		"artifact_id": "artifact-typecheck",
	}); err != nil {
		t.Fatalf("append blocking gate: %v", err)
	}
	var blocker persistence.ProjectBlocker
	if err := db.First(&blocker, "blocker_id = ?", "gate-typecheck").Error; err != nil {
		t.Fatalf("load persisted blocker: %v", err)
	}
	if blocker.TaskID != "task-acceptance-index" ||
		blocker.State != "open" ||
		blocker.EvidenceRef != "artifact-typecheck" ||
		blocker.SourceEventID != "evt_gate_failed_index" {
		t.Fatalf("unexpected persisted blocker: %+v", blocker)
	}

	if _, err := writer.Append(ctx, "evt_gate_resolved_index", "task-acceptance-index", "", "", string(domain.EventTypeCollaborationInterruptResolved), map[string]interface{}{
		"interrupt_id":           "interrupt-gate-typecheck",
		"block_kind":             "decision_resolved",
		"human_decision_reason":  "gate_blocked",
		"human_decision_action":  "rerun_failed_node",
		"gate_id":                "gate-typecheck",
		"gate_recovery_action":   "rerun",
		"human_decision_route":   "station.orchestration",
		"human_decision_comment": "rerun accepted",
	}); err != nil {
		t.Fatalf("append gate decision: %v", err)
	}
	if err := db.First(&blocker, "blocker_id = ?", "gate-typecheck").Error; err != nil {
		t.Fatalf("reload persisted blocker: %v", err)
	}
	if blocker.State != "resolved" ||
		blocker.SourceEventID != "evt_gate_resolved_index" ||
		blocker.EvidenceRef != "artifact-typecheck" {
		t.Fatalf("expected resolved persisted blocker, got %+v", blocker)
	}

	if _, err := writer.Append(ctx, "evt_risk_index", "task-acceptance-index", "", "", string(domain.EventTypeCollaborationFeedbackRecorded), map[string]interface{}{
		"block_kind":  "feedback",
		"feedback_id": "feedback-risk",
		"block_id":    "agent-risk",
		"signal":      "negative",
		"comment":     "follow-up needed",
		"risk_state":  "follow_up",
	}); err != nil {
		t.Fatalf("append residual risk feedback: %v", err)
	}
	var risk persistence.ProjectResidualRisk
	if err := db.First(&risk, "risk_id = ?", "feedback-risk").Error; err != nil {
		t.Fatalf("load persisted risk: %v", err)
	}
	if risk.TaskID != "task-acceptance-index" ||
		risk.State != "follow_up" ||
		risk.Description != "follow-up needed" ||
		risk.EvidenceRef != "agent-risk" {
		t.Fatalf("unexpected persisted risk: %+v", risk)
	}

	if _, err := writer.Append(ctx, "evt_project_state_index", "task-acceptance-index", "", "", string(domain.EventTypeCollaborationTaskCompleted), map[string]interface{}{
		"block_kind":      "project_state",
		"project_id":      "project-acceptance-index",
		"project_state":   "accepted",
		"milestone_state": "accepted",
	}); err != nil {
		t.Fatalf("append project state: %v", err)
	}
	var projectState persistence.ProjectState
	if err := db.First(&projectState, "project_id = ?", "project-acceptance-index").Error; err != nil {
		t.Fatalf("load persisted project state: %v", err)
	}
	if projectState.TaskID != "task-acceptance-index" ||
		projectState.ProjectState != "accepted" ||
		projectState.MilestoneState != "accepted" ||
		projectState.SourceEventID != "evt_project_state_index" {
		t.Fatalf("unexpected persisted project state: %+v", projectState)
	}
	if _, err := writer.Append(ctx, "evt_project_state_invalid", "task-acceptance-index", "", "", string(domain.EventTypeCollaborationTaskCompleted), map[string]interface{}{
		"block_kind":      "project_state",
		"project_id":      "project-state-invalid",
		"project_state":   "teleporting",
		"milestone_state": "floating",
	}); err != nil {
		t.Fatalf("append invalid project state event: %v", err)
	}
	var invalidStateCount int64
	if err := db.Model(&persistence.ProjectState{}).Where("project_id = ?", "project-state-invalid").Count(&invalidStateCount).Error; err != nil {
		t.Fatalf("count invalid project state rows: %v", err)
	}
	if invalidStateCount != 0 {
		t.Fatalf("invalid project state should not be persisted, count=%d", invalidStateCount)
	}

	if _, err := writer.Append(ctx, "evt_predicate_l1_index", "task-acceptance-index", "", "", string(domain.EventTypeCollaborationTaskCompleted), map[string]interface{}{
		"block_kind":              "acceptance_predicate",
		"acceptance_predicate_id": "predicate-l1",
		"acceptance_level":        "L1",
		"expr":                    "typecheck.passed",
		"evaluator":               "verifier",
		"last_eval":               false,
	}); err != nil {
		t.Fatalf("append L1 predicate: %v", err)
	}
	if _, err := writer.Append(ctx, "evt_predicate_l1_update", "task-acceptance-index", "", "", string(domain.EventTypeCollaborationTaskCompleted), map[string]interface{}{
		"block_kind":              "acceptance_predicate",
		"acceptance_predicate_id": "predicate-l1",
		"last_eval":               true,
	}); err != nil {
		t.Fatalf("append L1 predicate update: %v", err)
	}
	if _, err := writer.Append(ctx, "evt_predicate_l2_index", "task-acceptance-index", "", "", string(domain.EventTypeCollaborationTaskCompleted), map[string]interface{}{
		"block_kind":              "acceptance_predicate",
		"acceptance_predicate_id": "predicate-l2",
		"acceptance_level":        "L2",
		"expr":                    "owner.signoff == true",
		"evaluator":               "human",
		"human_signoff":           true,
	}); err != nil {
		t.Fatalf("append L2 predicate: %v", err)
	}
	var predicate persistence.AcceptancePredicate
	if err := db.First(&predicate, "predicate_id = ?", "predicate-l1").Error; err != nil {
		t.Fatalf("load persisted predicate: %v", err)
	}
	if predicate.Level != "L1" || predicate.LastEval == nil || !*predicate.LastEval || predicate.SourceEventID != "evt_predicate_l1_update" {
		t.Fatalf("expected partial predicate update to preserve level and set eval, got %+v", predicate)
	}
	var l2Predicate persistence.AcceptancePredicate
	if err := db.First(&l2Predicate, "predicate_id = ?", "predicate-l2").Error; err != nil {
		t.Fatalf("load persisted L2 predicate: %v", err)
	}
	if l2Predicate.Level != "L2" || !l2Predicate.HumanSignoff {
		t.Fatalf("expected L2 predicate signoff, got %+v", l2Predicate)
	}
	if _, err := writer.Append(ctx, "evt_predicate_invalid", "task-acceptance-index", "", "", string(domain.EventTypeCollaborationTaskCompleted), map[string]interface{}{
		"block_kind":              "acceptance_predicate",
		"acceptance_predicate_id": "predicate-invalid",
		"acceptance_level":        "L9",
		"last_eval":               true,
	}); err != nil {
		t.Fatalf("append invalid predicate event: %v", err)
	}
	var invalidPredicateCount int64
	if err := db.Model(&persistence.AcceptancePredicate{}).Where("predicate_id = ?", "predicate-invalid").Count(&invalidPredicateCount).Error; err != nil {
		t.Fatalf("count invalid predicate rows: %v", err)
	}
	if invalidPredicateCount != 0 {
		t.Fatalf("invalid acceptance predicate should not be persisted, count=%d", invalidPredicateCount)
	}
}

func TestAcceptancePredicateEvaluatorEvaluatesDeterministicPredicates(t *testing.T) {
	db := openResumeCollaborationTaskDB(t, "acceptance_predicate_evaluator")
	injectOrchestrationServiceTestStore(t, db)
	now := time.Now().UTC()
	task := persistence.CollaborationTask{
		ID:            "task-predicate-eval",
		Title:         "Predicate eval",
		GoalOwnerPTID: "actor-1",
		Status:        int32(model.CollaborationTaskStatus_COLLABORATION_TASK_STATUS_COMPLETED),
		MetaJSON:      `{"goal_owner_signoff":"true"}`,
		CreatedAt:     now,
		StartedAt:     now,
		EndedAt:       now,
	}
	seedResumeCollaborationTask(t, db, task, nil)
	if err := db.Create(&persistence.ProjectState{
		ProjectID:      task.ID,
		TaskID:         task.ID,
		ProjectState:   "accepted",
		MilestoneState: "accepted",
		SourceEventID:  "evt-state",
		SourceEventSeq: 1,
		CreatedAt:      now,
		UpdatedAt:      now,
	}).Error; err != nil {
		t.Fatalf("seed project state: %v", err)
	}
	if err := db.Create(&persistence.ProjectBlocker{
		BlockerID:      "blocker-resolved",
		TaskID:         task.ID,
		State:          "resolved",
		SourceEventID:  "evt-blocker",
		SourceEventSeq: 2,
		CreatedAt:      now,
		UpdatedAt:      now,
	}).Error; err != nil {
		t.Fatalf("seed blocker: %v", err)
	}
	if err := db.Create(&persistence.ProjectResidualRisk{
		RiskID:         "risk-follow-up",
		TaskID:         task.ID,
		State:          "follow_up",
		SourceEventID:  "evt-risk",
		SourceEventSeq: 3,
		CreatedAt:      now,
		UpdatedAt:      now,
	}).Error; err != nil {
		t.Fatalf("seed risk: %v", err)
	}
	if err := db.Create(&persistence.TaskGateResult{
		GateResultID: "gate-typecheck-result",
		TaskID:       task.ID,
		EventID:      "evt-gate",
		EventSeq:     4,
		GateID:       "typecheck",
		Name:         "Typecheck",
		Status:       "passed",
		Blocking:     true,
		CreatedAt:    now,
	}).Error; err != nil {
		t.Fatalf("seed gate result: %v", err)
	}
	if err := db.Create(&persistence.TaskEvent{
		ID:        "evt-memory",
		TaskID:    task.ID,
		EventSeq:  5,
		EventType: int32(model.TaskEventType_TASK_EVENT_TYPE_FEEDBACK_RECORDED),
		Payload:   `{"block_kind":"memory_candidate","memory_candidate_id":"mem-1"}`,
		CreatedAt: now,
	}).Error; err != nil {
		t.Fatalf("seed memory candidate event: %v", err)
	}
	predicates := []persistence.AcceptancePredicate{
		{PredicateID: "pred-blockers", TaskID: task.ID, Level: "L1", Expr: "no_open_blockers(project)", SourceEventSeq: 1, CreatedAt: now, UpdatedAt: now},
		{PredicateID: "pred-blockers-dsl", TaskID: task.ID, Level: "L1", Expr: "all(b in project.open_blockers : b.state in {resolved, waived})", SourceEventSeq: 2, CreatedAt: now, UpdatedAt: now},
		{PredicateID: "pred-milestones", TaskID: task.ID, Level: "L1", Expr: "all_milestones.status == accepted", SourceEventSeq: 3, CreatedAt: now, UpdatedAt: now},
		{PredicateID: "pred-tasks-dsl", TaskID: task.ID, Level: "L1", Expr: "all(t in tasks : t.state == accepted)", SourceEventSeq: 4, CreatedAt: now, UpdatedAt: now},
		{PredicateID: "pred-risks", TaskID: task.ID, Level: "L1", Expr: "all_residual_risks.state in {logged,downgraded,follow_up}", SourceEventSeq: 5, CreatedAt: now, UpdatedAt: now},
		{PredicateID: "pred-signoff", TaskID: task.ID, Level: "L1", Expr: "goal_owner_signoff == true", SourceEventSeq: 6, CreatedAt: now, UpdatedAt: now},
		{PredicateID: "pred-memory", TaskID: task.ID, Level: "L1", Expr: "memory_candidates.generated == true", SourceEventSeq: 7, CreatedAt: now, UpdatedAt: now},
		{PredicateID: "pred-typecheck", TaskID: task.ID, Level: "L1", Expr: "typecheck.passed", SourceEventSeq: 8, CreatedAt: now, UpdatedAt: now},
		{PredicateID: "pred-gate-result-call", TaskID: task.ID, Level: "L1", Expr: "gate_result(typecheck).passed", SourceEventSeq: 9, CreatedAt: now, UpdatedAt: now},
		{PredicateID: "pred-blocking-gates", TaskID: task.ID, Level: "L1", Expr: "all(g in gate_plan where g.blocking_level == block : gate_result(g).passed)", SourceEventSeq: 10, CreatedAt: now, UpdatedAt: now},
		{PredicateID: "pred-human-aggregate", TaskID: task.ID, Level: "L1", Expr: "all(p in contract.acceptance where p.level == L2 : p.human_signoff == true)", SourceEventSeq: 11, CreatedAt: now, UpdatedAt: now},
		{PredicateID: "pred-unknown", TaskID: task.ID, Level: "L1", Expr: "llm_says_done", SourceEventSeq: 12, CreatedAt: now, UpdatedAt: now},
		{PredicateID: "pred-human", TaskID: task.ID, Level: "L2", Expr: "owner.signoff == true", HumanSignoff: true, SourceEventSeq: 13, CreatedAt: now, UpdatedAt: now},
	}
	if err := db.Create(&predicates).Error; err != nil {
		t.Fatalf("seed predicates: %v", err)
	}

	if err := NewAcceptancePredicateEvaluator().EvaluateTaskTx(context.Background(), db, task.ID); err != nil {
		t.Fatalf("evaluate predicates: %v", err)
	}
	var updated []persistence.AcceptancePredicate
	if err := db.Order("predicate_id ASC").Find(&updated, "task_id = ?", task.ID).Error; err != nil {
		t.Fatalf("load updated predicates: %v", err)
	}
	got := map[string]persistence.AcceptancePredicate{}
	for _, predicate := range updated {
		got[predicate.PredicateID] = predicate
	}
	for _, id := range []string{
		"pred-blockers",
		"pred-blockers-dsl",
		"pred-milestones",
		"pred-tasks-dsl",
		"pred-risks",
		"pred-signoff",
		"pred-memory",
		"pred-typecheck",
		"pred-gate-result-call",
		"pred-blocking-gates",
		"pred-human-aggregate",
	} {
		if got[id].LastEval == nil || !*got[id].LastEval {
			t.Fatalf("expected %s to evaluate true, got %+v", id, got[id])
		}
	}
	if got["pred-unknown"].LastEval == nil || *got["pred-unknown"].LastEval {
		t.Fatalf("expected unknown predicate to fail closed, got %+v", got["pred-unknown"])
	}
	if got["pred-human"].LastEval != nil || !got["pred-human"].HumanSignoff {
		t.Fatalf("expected L2 predicate eval to remain human-signoff owned, got %+v", got["pred-human"])
	}
}

func TestTaskEventWriterAdvancesProjectStateMachineFromDurableEvidence(t *testing.T) {
	db := openResumeCollaborationTaskDB(t, "project_state_machine_writer")
	injectOrchestrationServiceTestStore(t, db)
	now := time.Now().UTC()
	task := persistence.CollaborationTask{
		ID:            "task-state-machine",
		Title:         "State machine",
		GoalOwnerPTID: "actor-1",
		Status:        int32(model.CollaborationTaskStatus_COLLABORATION_TASK_STATUS_COMPLETED),
		MetaJSON:      `{"goal_owner_signoff":"true","memory_candidates_generated":"true"}`,
		CreatedAt:     now,
		StartedAt:     now,
		EndedAt:       now,
	}
	node := persistence.CollaborationTaskNode{
		ID:        "node-state-machine",
		TaskID:    task.ID,
		AgentID:   "agent-verifier",
		Role:      "verifier",
		Status:    int32(model.TaskNodeStatus_TASK_NODE_STATUS_COMPLETED),
		StartedAt: now,
		EndedAt:   now,
	}
	seedResumeCollaborationTask(t, db, task, []persistence.CollaborationTaskNode{node})
	initialEval := false
	if err := db.Create(&persistence.AcceptancePredicate{
		PredicateID:  "predicate-contract",
		TaskID:       task.ID,
		Scope:        "project",
		Level:        "L1",
		Evaluator:    "deterministic",
		Expr:         "gate-contract.passed",
		LastEval:     &initialEval,
		HumanSignoff: false,
		CreatedAt:    now,
		UpdatedAt:    now,
	}).Error; err != nil {
		t.Fatalf("seed L1 predicate: %v", err)
	}
	if err := db.Create(&persistence.AcceptancePredicate{
		PredicateID:  "predicate-owner",
		TaskID:       task.ID,
		Scope:        "project",
		Level:        "L2",
		Evaluator:    "human",
		Expr:         "owner.signoff == true",
		HumanSignoff: true,
		CreatedAt:    now,
		UpdatedAt:    now,
	}).Error; err != nil {
		t.Fatalf("seed L2 predicate: %v", err)
	}
	if err := db.Create(&persistence.TaskArtifact{
		ArtifactID: "artifact-contract",
		TaskID:     task.ID,
		StepID:     node.ID,
		EventID:    "evt-artifact-contract",
		EventSeq:   1,
		Kind:       "test_report",
		Name:       "Contract artifact",
		URI:        "artifact://task-state-machine/artifact-contract",
		Checksum:   "sha256:contract",
		CreatedAt:  now,
	}).Error; err != nil {
		t.Fatalf("seed artifact index: %v", err)
	}

	writer := NewTaskEventWriter(nil)
	if _, err := writer.Append(context.Background(), "evt-state-machine-gate", task.ID, node.ID, "", string(domain.EventTypeCollaborationGateResult), map[string]interface{}{
		"block_kind":  "gate_result",
		"gate_id":     "gate-contract",
		"status":      "passed",
		"blocking":    true,
		"summary":     "contract gate passed",
		"artifact_id": "artifact-contract",
	}); err != nil {
		t.Fatalf("append gate event: %v", err)
	}

	var state persistence.ProjectState
	if err := db.First(&state, "project_id = ?", task.ID).Error; err != nil {
		t.Fatalf("load runtime project state: %v", err)
	}
	if state.ProjectState != "accepted" || state.MilestoneState != "accepted" || state.SourceEventID != "evt-state-machine-gate" {
		t.Fatalf("expected runtime state machine to accept project from durable evidence, got %+v", state)
	}
	var predicate persistence.AcceptancePredicate
	if err := db.First(&predicate, "predicate_id = ?", "predicate-contract").Error; err != nil {
		t.Fatalf("load refreshed predicate: %v", err)
	}
	if predicate.LastEval == nil || !*predicate.LastEval {
		t.Fatalf("expected writer hook to refresh predicate before state advance, got %+v", predicate)
	}
}

func TestTaskEventRecordToDomainEventIncludesDurableEventEnvelopeMetadata(t *testing.T) {
	createdAt := time.Date(2026, 7, 1, 12, 20, 0, 0, time.UTC)
	record := &persistence.TaskEvent{
		ID:        "evt_replay_envelope",
		TaskID:    "collab_replay_envelope",
		StepID:    "node_replay_envelope",
		EventSeq:  42,
		EventType: int32(model.TaskEventType_TASK_EVENT_TYPE_TURN_EVENT),
		Payload:   `{"agent_id":"agent_replay_envelope","result_summary":"projection event"}`,
		CreatedAt: createdAt,
	}

	event, ok := taskEventRecordToDomainEvent(record, "ptid:actor-replay", "agent_replay_envelope")
	if !ok {
		t.Fatal("expected replay record to map to domain event")
	}
	if event.EventID != record.ID {
		t.Fatalf("expected domain event id %q, got %q", record.ID, event.EventID)
	}
	if event.ActorPTID != "ptid:actor-replay" {
		t.Fatalf("expected actor PTID %q, got %q", "ptid:actor-replay", event.ActorPTID)
	}
	if event.AgentID != "agent_replay_envelope" {
		t.Fatalf("expected agent id %q, got %q", "agent_replay_envelope", event.AgentID)
	}
	if event.Metadata["event_id"] != record.ID {
		t.Fatalf("expected metadata event_id %q, got %q", record.ID, event.Metadata["event_id"])
	}
	if event.Metadata["event_seq"] != "42" {
		t.Fatalf("expected metadata event_seq 42, got %q", event.Metadata["event_seq"])
	}
	if event.Metadata["task_id"] != record.TaskID {
		t.Fatalf("expected metadata task_id %q, got %q", record.TaskID, event.Metadata["task_id"])
	}
	if event.Metadata["node_id"] != record.StepID {
		t.Fatalf("expected metadata node_id %q, got %q", record.StepID, event.Metadata["node_id"])
	}
}
