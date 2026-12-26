package service

import (
	"context"
	"encoding/json"
	"strings"
	"time"

	"gorm.io/gorm"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/frame/core/store"
)

// ProjectStateMachine advances Station-owned Project/Milestone state snapshots
// from durable task evidence. Applets only read the resulting projection; they
// do not own these transitions.
type ProjectStateMachine struct{}

type projectStateMachineSnapshot struct {
	task                      persistence.CollaborationTask
	nodes                     []persistence.CollaborationTaskNode
	blockers                  []persistence.ProjectBlocker
	risks                     []persistence.ProjectResidualRisk
	predicates                []persistence.AcceptancePredicate
	gates                     []persistence.TaskGateResult
	artifacts                 []persistence.TaskArtifact
	meta                      map[string]string
	noOpenBlockers            bool
	automatedAcceptancePassed bool
	l2HumanSignoffComplete    bool
	hasL2Predicate            bool
	residualRisksLogged       bool
	memoryCandidatesGenerated bool
	allNodesDone              bool
}

func NewProjectStateMachine() *ProjectStateMachine {
	return &ProjectStateMachine{}
}

func (m *ProjectStateMachine) AdvanceTask(ctx context.Context, taskID string, source *persistence.TaskEvent) error {
	db, err := store.GetRDS(ctx, store.WithRDSDBName("agent"))
	if err != nil {
		return err
	}
	return m.AdvanceTaskTx(ctx, db, taskID, source)
}

func (m *ProjectStateMachine) AdvanceTaskTx(ctx context.Context, db *gorm.DB, taskID string, source *persistence.TaskEvent) error {
	if m == nil {
		m = NewProjectStateMachine()
	}
	taskID = strings.TrimSpace(taskID)
	if taskID == "" || db == nil {
		return nil
	}
	snapshot, ok, err := m.loadSnapshot(ctx, db, taskID)
	if err != nil || !ok {
		return err
	}
	projectState := m.deriveProjectState(snapshot)
	milestoneState := m.deriveMilestoneState(snapshot, projectState)
	now := time.Now().UTC()
	sourceEventID := ""
	sourceEventSeq := int64(0)
	payloadJSON := ""
	if source != nil {
		sourceEventID = source.ID
		sourceEventSeq = source.EventSeq
		payloadJSON = source.Payload
		if !source.CreatedAt.IsZero() {
			now = source.CreatedAt
		}
	}
	record := persistence.ProjectState{
		ProjectID:      taskID,
		TaskID:         taskID,
		ProjectState:   projectState,
		MilestoneState: milestoneState,
		SourceEventID:  sourceEventID,
		SourceEventSeq: sourceEventSeq,
		PayloadJSON:    payloadJSON,
		CreatedAt:      now,
		UpdatedAt:      now,
	}
	if err := upsertProjectStateTx(ctx, db, record); err != nil {
		return err
	}
	return nil
}

func (m *ProjectStateMachine) loadSnapshot(ctx context.Context, db *gorm.DB, taskID string) (projectStateMachineSnapshot, bool, error) {
	var snapshot projectStateMachineSnapshot
	err := db.WithContext(ctx).Where("id = ?", taskID).First(&snapshot.task).Error
	if err == gorm.ErrRecordNotFound {
		return snapshot, false, nil
	}
	if err != nil {
		return snapshot, false, err
	}
	snapshot.meta = projectStateMachineMeta(snapshot.task.MetaJSON)
	if err := db.WithContext(ctx).Where("task_id = ?", taskID).Order("started_at ASC, id ASC").Find(&snapshot.nodes).Error; err != nil {
		return snapshot, false, err
	}
	if err := db.WithContext(ctx).Where("task_id = ?", taskID).Find(&snapshot.blockers).Error; err != nil {
		return snapshot, false, err
	}
	if err := db.WithContext(ctx).Where("task_id = ?", taskID).Find(&snapshot.risks).Error; err != nil {
		return snapshot, false, err
	}
	if err := db.WithContext(ctx).Where("task_id = ?", taskID).Find(&snapshot.predicates).Error; err != nil {
		return snapshot, false, err
	}
	if err := db.WithContext(ctx).Where("task_id = ?", taskID).Order("event_seq ASC, created_at ASC").Find(&snapshot.gates).Error; err != nil {
		return snapshot, false, err
	}
	if err := db.WithContext(ctx).Where("task_id = ?", taskID).Order("event_seq ASC, created_at ASC").Find(&snapshot.artifacts).Error; err != nil {
		return snapshot, false, err
	}
	snapshot.noOpenBlockers = projectStateMachineNoOpenBlockers(snapshot.blockers)
	snapshot.automatedAcceptancePassed = projectStateMachineAutomatedAcceptancePassed(snapshot.predicates, snapshot.gates, snapshot.meta)
	snapshot.l2HumanSignoffComplete, snapshot.hasL2Predicate = projectStateMachineL2HumanSignoff(snapshot.predicates, snapshot.meta)
	snapshot.residualRisksLogged = projectStateMachineResidualRisksLogged(snapshot.risks)
	snapshot.memoryCandidatesGenerated = projectStateMachineMemoryCandidatesGenerated(ctx, db, taskID, snapshot.meta)
	snapshot.allNodesDone = projectStateMachineAllNodesDone(snapshot.nodes, model.CollaborationTaskStatus(snapshot.task.Status))
	return snapshot, true, nil
}

func (m *ProjectStateMachine) deriveProjectState(snapshot projectStateMachineSnapshot) string {
	if !snapshot.noOpenBlockers {
		return "blocked"
	}
	switch model.CollaborationTaskStatus(snapshot.task.Status) {
	case model.CollaborationTaskStatus_COLLABORATION_TASK_STATUS_PENDING:
		if projectStateMachineMetaBool(snapshot.meta, "goal_owner_signoff", "owner_signoff") {
			return "contracted"
		}
		return "draft"
	case model.CollaborationTaskStatus_COLLABORATION_TASK_STATUS_RUNNING:
		if snapshot.automatedAcceptancePassed {
			return "verifying"
		}
		return "executing"
	case model.CollaborationTaskStatus_COLLABORATION_TASK_STATUS_COMPLETED:
		if snapshot.automatedAcceptancePassed &&
			snapshot.l2HumanSignoffComplete &&
			snapshot.residualRisksLogged &&
			snapshot.memoryCandidatesGenerated {
			return "accepted"
		}
		if snapshot.automatedAcceptancePassed &&
			(snapshot.hasL2Predicate || projectStateMachineMetaBool(snapshot.meta, "requires_owner_signoff")) &&
			!snapshot.l2HumanSignoffComplete {
			return "awaiting_owner_signoff"
		}
		return "verifying"
	case model.CollaborationTaskStatus_COLLABORATION_TASK_STATUS_PAUSED:
		return "blocked"
	case model.CollaborationTaskStatus_COLLABORATION_TASK_STATUS_FAILED,
		model.CollaborationTaskStatus_COLLABORATION_TASK_STATUS_CANCELLED:
		return "escalated"
	default:
		if projectStateMachineMetaBool(snapshot.meta, "goal_owner_signoff", "owner_signoff") {
			return "executing"
		}
		return "draft"
	}
}

func (m *ProjectStateMachine) deriveMilestoneState(snapshot projectStateMachineSnapshot, projectState string) string {
	if projectState == "accepted" || (snapshot.noOpenBlockers && snapshot.automatedAcceptancePassed && snapshot.allNodesDone) {
		return "accepted"
	}
	if !snapshot.noOpenBlockers || projectState == "blocked" || projectState == "escalated" {
		return "blocked"
	}
	if model.CollaborationTaskStatus(snapshot.task.Status) == model.CollaborationTaskStatus_COLLABORATION_TASK_STATUS_CANCELLED {
		return "abandoned"
	}
	if projectState == "draft" || projectState == "contracted" {
		return "planned"
	}
	return "active"
}

func upsertProjectStateTx(ctx context.Context, tx *gorm.DB, record persistence.ProjectState) error {
	if strings.TrimSpace(record.ProjectID) == "" {
		record.ProjectID = record.TaskID
	}
	if record.CreatedAt.IsZero() {
		record.CreatedAt = time.Now().UTC()
	}
	if record.UpdatedAt.IsZero() {
		record.UpdatedAt = record.CreatedAt
	}
	var existing persistence.ProjectState
	err := tx.WithContext(ctx).Where("project_id = ?", record.ProjectID).First(&existing).Error
	if err == gorm.ErrRecordNotFound {
		return tx.WithContext(ctx).Create(&record).Error
	}
	if err != nil {
		return err
	}
	return tx.WithContext(ctx).Model(&persistence.ProjectState{}).
		Where("project_id = ?", record.ProjectID).
		Updates(map[string]interface{}{
			"task_id":          record.TaskID,
			"project_state":    record.ProjectState,
			"milestone_state":  record.MilestoneState,
			"source_event_id":  record.SourceEventID,
			"source_event_seq": record.SourceEventSeq,
			"payload_json":     record.PayloadJSON,
			"updated_at":       record.UpdatedAt,
		}).Error
}

func projectStateMachineMeta(metaJSON string) map[string]string {
	meta := map[string]string{}
	if strings.TrimSpace(metaJSON) == "" {
		return meta
	}
	raw := map[string]interface{}{}
	if err := json.Unmarshal([]byte(metaJSON), &raw); err != nil {
		return meta
	}
	for key, value := range raw {
		switch typed := value.(type) {
		case string:
			meta[key] = typed
		case bool:
			if typed {
				meta[key] = "true"
			} else {
				meta[key] = "false"
			}
		}
	}
	return meta
}

func projectStateMachineMetaBool(meta map[string]string, keys ...string) bool {
	for _, key := range keys {
		if strings.EqualFold(strings.TrimSpace(meta[key]), "true") {
			return true
		}
	}
	return false
}

func projectStateMachineNoOpenBlockers(blockers []persistence.ProjectBlocker) bool {
	for _, blocker := range blockers {
		switch strings.ToLower(strings.TrimSpace(blocker.State)) {
		case "resolved", "waived":
		default:
			return false
		}
	}
	return true
}

func projectStateMachineAutomatedAcceptancePassed(predicates []persistence.AcceptancePredicate, gates []persistence.TaskGateResult, meta map[string]string) bool {
	if projectStateMachineMetaBool(meta, "l0_l1_acceptance_passed") {
		return true
	}
	foundPredicate := false
	for _, predicate := range predicates {
		if predicate.Level != "L0" && predicate.Level != "L1" {
			continue
		}
		foundPredicate = true
		if predicate.LastEval == nil || !*predicate.LastEval {
			return false
		}
	}
	if foundPredicate {
		return true
	}
	latestGatePassed := map[string]bool{}
	gateOrder := []string{}
	for _, gate := range gates {
		gateID := strings.TrimSpace(firstNonEmptyString(gate.GateID, gate.GatePlanID, gate.Name, gate.GateResultID))
		if gateID == "" {
			continue
		}
		if _, seen := latestGatePassed[gateID]; !seen {
			gateOrder = append(gateOrder, gateID)
		}
		latestGatePassed[gateID] = strings.EqualFold(strings.TrimSpace(gate.Status), "passed")
	}
	if len(gateOrder) == 0 {
		return false
	}
	for _, gateID := range gateOrder {
		if !latestGatePassed[gateID] {
			return false
		}
	}
	return true
}

func projectStateMachineL2HumanSignoff(predicates []persistence.AcceptancePredicate, meta map[string]string) (bool, bool) {
	if projectStateMachineMetaBool(meta, "goal_owner_signoff", "l2_human_signoff_complete") {
		return true, false
	}
	found := false
	for _, predicate := range predicates {
		if predicate.Level != "L2" {
			continue
		}
		found = true
		if !predicate.HumanSignoff {
			return false, true
		}
	}
	if found {
		return true, true
	}
	return false, false
}

func projectStateMachineResidualRisksLogged(risks []persistence.ProjectResidualRisk) bool {
	for _, risk := range risks {
		switch strings.ToLower(strings.TrimSpace(risk.State)) {
		case "logged", "downgraded", "follow_up":
		default:
			return false
		}
	}
	return true
}

func projectStateMachineMemoryCandidatesGenerated(ctx context.Context, db *gorm.DB, taskID string, meta map[string]string) bool {
	if projectStateMachineMetaBool(meta, "memory_candidates_generated") {
		return true
	}
	var count int64
	if err := db.WithContext(ctx).Model(&persistence.TaskEvent{}).
		Where("task_id = ? AND payload LIKE ?", taskID, "%memory_candidate%").
		Count(&count).Error; err != nil {
		return false
	}
	return count > 0
}

func projectStateMachineAllNodesDone(nodes []persistence.CollaborationTaskNode, taskStatus model.CollaborationTaskStatus) bool {
	if len(nodes) == 0 {
		return taskStatus == model.CollaborationTaskStatus_COLLABORATION_TASK_STATUS_COMPLETED
	}
	for _, node := range nodes {
		switch model.TaskNodeStatus(node.Status) {
		case model.TaskNodeStatus_TASK_NODE_STATUS_COMPLETED,
			model.TaskNodeStatus_TASK_NODE_STATUS_SKIPPED:
		default:
			return false
		}
	}
	return true
}
