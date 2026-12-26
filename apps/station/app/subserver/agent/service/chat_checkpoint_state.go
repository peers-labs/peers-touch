package service

import (
	"encoding/json"
	"fmt"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/gorm"
	"strings"
)

type checkpointArtifactPreviewTarget struct {
	Kind       string `json:"kind,omitempty"`
	Mode       string `json:"mode,omitempty"`
	Label      string `json:"label,omitempty"`
	SandboxRef string `json:"sandboxRef,omitempty"`
	BodyRef    string `json:"bodyRef,omitempty"`
}

type checkpointArtifactRef struct {
	ID            string                           `json:"id"`
	Name          string                           `json:"name"`
	Kind          string                           `json:"kind"`
	Meta          string                           `json:"meta"`
	PreviewHint   string                           `json:"previewHint,omitempty"`
	BodyRef       string                           `json:"bodyRef,omitempty"`
	BodyHash      string                           `json:"bodyHash,omitempty"`
	BodySize      string                           `json:"bodySize,omitempty"`
	BodyKind      string                           `json:"bodyKind,omitempty"`
	PreviewTarget *checkpointArtifactPreviewTarget `json:"previewTarget,omitempty"`
	Paths         []string                         `json:"paths,omitempty"`
	Size          string                           `json:"size,omitempty"`
}

type checkpointBlock struct {
	Kind           string                     `json:"kind"`
	ID             string                     `json:"id"`
	Text           string                     `json:"text,omitempty"`
	At             string                     `json:"at,omitempty"`
	Done           bool                       `json:"done,omitempty"`
	Summary        string                     `json:"summary,omitempty"`
	AgentCount     int                        `json:"agentCount,omitempty"`
	Converged      *bool                      `json:"converged,omitempty"`
	Voices         []checkpointNegoVoice      `json:"voices,omitempty"`
	Consensus      string                     `json:"consensus,omitempty"`
	Question       string                     `json:"question,omitempty"`
	SpentSoFar     string                     `json:"spentSoFar,omitempty"`
	Options        []checkpointDecisionOption `json:"options,omitempty"`
	RollbackImpact string                     `json:"rollbackImpact,omitempty"`
	Chosen         string                     `json:"chosen,omitempty"`
	Name           string                     `json:"name,omitempty"`
	FileKind       string                     `json:"fileKind,omitempty"`
	ProducedBy     string                     `json:"producedBy,omitempty"`
	Meta           map[string]interface{}     `json:"meta,omitempty"`
}

type checkpointContextFile struct {
	Name  string `json:"name"`
	Group string `json:"group"`
}

type checkpointDecisionOption struct {
	Text        string `json:"text"`
	Recommended bool   `json:"recommended,omitempty"`
}

type checkpointGateCheck struct {
	Name   string `json:"name"`
	Status string `json:"status"`
	Detail string `json:"detail,omitempty"`
}

type checkpointGateResult struct {
	ID          string                `json:"id"`
	Name        string                `json:"name"`
	Status      string                `json:"status"`
	Summary     string                `json:"summary"`
	Checks      []checkpointGateCheck `json:"checks"`
	ArtifactIDs []string              `json:"artifactIds,omitempty"`
	At          string                `json:"at,omitempty"`
}

type checkpointNegoVoice struct {
	Role        string `json:"role"`
	Stance      string `json:"stance"`
	Text        string `json:"text"`
	EvidenceRef string `json:"evidenceRef,omitempty"`
}

type checkpointTaskContext struct {
	UsedPct int                     `json:"usedPct"`
	Files   []checkpointContextFile `json:"files"`
}

type checkpointTodoItem struct {
	ID     string `json:"id"`
	Text   string `json:"text"`
	Status string `json:"status"`
}

type chatCheckpointState struct {
	ChatCheckpoint chatCheckpointProjectionPayload `json:"chatCheckpoint"`
}

type chatCheckpointProjectionPayload struct {
	Version   string                  `json:"version"`
	TaskID    string                  `json:"taskId"`
	Streams   []checkpointBlock       `json:"streams,omitempty"`
	Todos     []checkpointTodoItem    `json:"todos,omitempty"`
	Context   *checkpointTaskContext  `json:"context,omitempty"`
	Artifacts []checkpointArtifactRef `json:"artifacts,omitempty"`
	Gates     []checkpointGateResult  `json:"gates,omitempty"`
}

const chatCheckpointProjectionVersion = "chat-checkpoint/v0"

func applyDecisionResolvedEvent(blocks []checkpointBlock, event *model.TaskEvent) bool {
	payload := decodePayload(event.GetPayloadJson())
	if checkpointStringValue(payload, "block_kind") != "decision_resolved" {
		return false
	}
	blockID := firstNonEmptyString(
		checkpointStringValue(payload, "block_id"),
		checkpointStringValue(payload, "blockId"),
		checkpointStringValue(payload, "interrupt_id"),
		checkpointStringValue(payload, "interruptId"),
	)
	choice := checkpointStringValue(payload, "choice")
	if blockID == "" || choice == "" {
		return true
	}
	for i := range blocks {
		if blocks[i].Kind == "decision" && blocks[i].ID == blockID {
			blocks[i].Chosen = choice
		}
	}
	return true
}

func artifactBlockFileKind(kind string) string {
	switch normalizeCheckpointArtifactKind(kind) {
	case "diff":
		return "diff"
	case "markdown":
		return "report"
	default:
		return "data"
	}
}

func checkpointArtifactPreviewTargetFromPayload(payload map[string]interface{}, taskID, artifactID, kind, previewHint, bodyRef, bodyKind string) *checkpointArtifactPreviewTarget {
	if explicit := sanitizedCheckpointArtifactPreviewTarget(payload); explicit != nil {
		return explicit
	}
	if strings.TrimSpace(bodyRef) == "" || !isCheckpointFetchableArtifactBodyKind(bodyKind) {
		return nil
	}
	return &checkpointArtifactPreviewTarget{
		Kind:       checkpointArtifactPreviewTargetKind(kind, previewHint, bodyKind),
		Mode:       "sandbox_manifest",
		Label:      "Host sandbox preview manifest",
		SandboxRef: fmt.Sprintf("checkpoint-sandbox://%s/%s/preview", strings.TrimSpace(taskID), strings.TrimSpace(artifactID)),
		BodyRef:    strings.TrimSpace(bodyRef),
	}
}

func checkpointArtifactPreviewTargetKind(kind, previewHint, bodyKind string) string {
	switch strings.TrimSpace(previewHint) {
	case "markdown", "web", "image", "diff", "metadata":
		return strings.TrimSpace(previewHint)
	}
	switch strings.TrimSpace(kind) {
	case "markdown", "web", "image", "diff":
		return strings.TrimSpace(kind)
	}
	switch strings.TrimSpace(bodyKind) {
	case "markdown", "diff":
		return strings.TrimSpace(bodyKind)
	default:
		return "metadata"
	}
}

func checkpointBoolValue(payload map[string]interface{}, key string) bool {
	if payload == nil {
		return false
	}
	value, ok := payload[key]
	if !ok {
		return false
	}
	switch typed := value.(type) {
	case bool:
		return typed
	case string:
		return strings.EqualFold(strings.TrimSpace(typed), "true") ||
			strings.EqualFold(strings.TrimSpace(typed), "yes") ||
			strings.TrimSpace(typed) == "1"
	default:
		return fmt.Sprint(typed) == "1"
	}
}

func checkpointCompactStrings(values []string) []string {
	result := make([]string, 0, len(values))
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			result = append(result, strings.TrimSpace(value))
		}
	}
	return result
}

func checkpointDecisionOptions(payload map[string]interface{}) []checkpointDecisionOption {
	if payload == nil {
		return nil
	}
	recommended := firstNonEmptyString(
		checkpointStringValue(payload, "recommended_choice"),
		checkpointStringValue(payload, "recommendedChoice"),
	)
	value, ok := payload["options"]
	if !ok {
		return nil
	}
	options := []checkpointDecisionOption{}
	switch typed := value.(type) {
	case []string:
		for _, item := range typed {
			text := firstNonEmptyString(item)
			if text == "" {
				continue
			}
			options = append(options, checkpointDecisionOption{Text: text, Recommended: text == recommended})
		}
	case []interface{}:
		for _, item := range typed {
			switch option := item.(type) {
			case map[string]interface{}:
				text := firstNonEmptyString(checkpointStringValue(option, "text"), checkpointStringValue(option, "label"), checkpointStringValue(option, "value"))
				if text == "" {
					continue
				}
				options = append(options, checkpointDecisionOption{
					Text:        text,
					Recommended: checkpointBoolValue(option, "recommended") || text == recommended,
				})
			case string:
				text := firstNonEmptyString(option)
				if text != "" {
					options = append(options, checkpointDecisionOption{Text: text, Recommended: text == recommended})
				}
			default:
				text := firstNonEmptyString(fmt.Sprint(option))
				if text != "" {
					options = append(options, checkpointDecisionOption{Text: text, Recommended: text == recommended})
				}
			}
		}
	case string:
		for _, item := range strings.Split(typed, ",") {
			text := firstNonEmptyString(item)
			if text != "" {
				options = append(options, checkpointDecisionOption{Text: text, Recommended: text == recommended})
			}
		}
	}
	return options
}

func checkpointGateChecks(payload map[string]interface{}) []checkpointGateCheck {
	value, ok := payload["checks"]
	if !ok {
		summary := firstNonEmptyString(checkpointStringValue(payload, "summary"), checkpointStringValue(payload, "result_summary"))
		if summary == "" {
			return []checkpointGateCheck{}
		}
		return []checkpointGateCheck{{Name: "summary", Status: normalizeCheckpointGateCheckStatus(checkpointStringValue(payload, "status")), Detail: summary}}
	}
	items, ok := value.([]interface{})
	if !ok {
		return []checkpointGateCheck{}
	}
	checks := make([]checkpointGateCheck, 0, len(items))
	for _, item := range items {
		raw, ok := item.(map[string]interface{})
		if !ok {
			continue
		}
		name := firstNonEmptyString(checkpointStringValue(raw, "name"), "check")
		checks = append(checks, checkpointGateCheck{
			Name:   name,
			Status: normalizeCheckpointGateCheckStatus(checkpointStringValue(raw, "status")),
			Detail: checkpointStringValue(raw, "detail"),
		})
	}
	return checks
}

func checkpointStringList(payload map[string]interface{}, keys ...string) []string {
	if payload == nil {
		return nil
	}
	for _, key := range keys {
		value, ok := payload[key]
		if !ok {
			continue
		}
		switch typed := value.(type) {
		case []string:
			return checkpointCompactStrings(typed)
		case []interface{}:
			values := make([]string, 0, len(typed))
			for _, item := range typed {
				values = append(values, firstNonEmptyString(fmt.Sprint(item)))
			}
			return checkpointCompactStrings(values)
		case string:
			if strings.TrimSpace(typed) == "" {
				return nil
			}
			return checkpointCompactStrings(strings.Split(typed, ","))
		default:
			if strings.TrimSpace(fmt.Sprint(typed)) == "" {
				return nil
			}
			return []string{strings.TrimSpace(fmt.Sprint(typed))}
		}
	}
	return nil
}

func checkpointStringValue(payload map[string]interface{}, key string) string {
	if payload == nil {
		return ""
	}
	value, ok := payload[key]
	if !ok {
		return ""
	}
	switch typed := value.(type) {
	case string:
		return typed
	case fmt.Stringer:
		return typed.String()
	default:
		return fmt.Sprint(typed)
	}
}

func buildChatCheckpointState(taskID string, nodes []*model.TaskNode, events []*model.TaskEvent) chatCheckpointState {
	taskID = strings.TrimSpace(taskID)
	context := checkpointTaskContext{UsedPct: estimateContextUse(nodes, events), Files: []checkpointContextFile{}}
	return chatCheckpointState{
		ChatCheckpoint: chatCheckpointProjectionPayload{
			Version:   chatCheckpointProjectionVersion,
			TaskID:    taskID,
			Streams:   foldCheckpointStream(nil, events),
			Todos:     projectTaskNodesToTodos(nodes),
			Context:   &context,
			Artifacts: foldCheckpointArtifacts(nil, events),
			Gates:     foldCheckpointGates(nil, events),
		},
	}
}

func buildChatCheckpointStateJSON(taskID string, nodes []*model.TaskNode, events []*model.TaskEvent) string {
	state := buildChatCheckpointState(taskID, nodes, events)
	raw, err := json.Marshal(state)
	if err != nil {
		return ""
	}
	return string(raw)
}

func buildChatTaskCheckpointStateJSONTx(tx *gorm.DB, taskID string, checkpointEventSeq int64) (string, error) {
	events, err := loadChatCheckpointEventsTx(tx, taskID, checkpointEventSeq)
	if err != nil {
		return "", err
	}
	return buildChatCheckpointStateJSON(taskID, nil, events), nil
}

func cloneCheckpointArtifacts(artifacts []checkpointArtifactRef) []checkpointArtifactRef {
	if artifacts == nil {
		return []checkpointArtifactRef{}
	}
	cloned := make([]checkpointArtifactRef, len(artifacts))
	copy(cloned, artifacts)
	return cloned
}

func cloneCheckpointBlocks(blocks []checkpointBlock) []checkpointBlock {
	if blocks == nil {
		return []checkpointBlock{}
	}
	cloned := make([]checkpointBlock, len(blocks))
	copy(cloned, blocks)
	return cloned
}

func cloneCheckpointGates(gates []checkpointGateResult) []checkpointGateResult {
	if gates == nil {
		return []checkpointGateResult{}
	}
	cloned := make([]checkpointGateResult, len(gates))
	copy(cloned, gates)
	return cloned
}

func decodePayload(raw string) map[string]interface{} {
	payload := map[string]interface{}{}
	if strings.TrimSpace(raw) == "" {
		return payload
	}
	_ = json.Unmarshal([]byte(raw), &payload)
	return payload
}

func estimateContextUse(nodes []*model.TaskNode, events []*model.TaskEvent) int {
	estimate := len(nodes)*6 + len(events)*3
	if estimate < 0 {
		return 0
	}
	if estimate > 95 {
		return 95
	}
	return estimate
}

func eventText(eventType model.TaskEventType, payload map[string]interface{}) string {
	role := checkpointStringValue(payload, "role")
	summary := firstNonEmptyString(checkpointStringValue(payload, "result_summary"), checkpointStringValue(payload, "title"))
	switch eventType {
	case model.TaskEventType_TASK_EVENT_TYPE_TASK_CREATED:
		return firstNonEmptyString(summary, "已创建协作任务")
	case model.TaskEventType_TASK_EVENT_TYPE_STEP_STARTED:
		return fmt.Sprintf("%s 开始执行", firstNonEmptyString(role, "Agent"))
	case model.TaskEventType_TASK_EVENT_TYPE_STEP_COMPLETED:
		return firstNonEmptyString(summary, fmt.Sprintf("%s 已完成执行", firstNonEmptyString(role, "Agent")))
	case model.TaskEventType_TASK_EVENT_TYPE_STEP_FAILED:
		return firstNonEmptyString(summary, fmt.Sprintf("%s 执行失败", firstNonEmptyString(role, "Agent")))
	case model.TaskEventType_TASK_EVENT_TYPE_TASK_STATUS_CHANGED:
		return firstNonEmptyString(summary, "协作任务状态已更新")
	default:
		return firstNonEmptyString(summary, "收到协作编排事件")
	}
}

func foldCheckpointArtifacts(materialized []checkpointArtifactRef, events []*model.TaskEvent) []checkpointArtifactRef {
	artifacts := cloneCheckpointArtifacts(materialized)
	for _, event := range events {
		artifact, ok := projectTaskEventToArtifact(event)
		if ok {
			artifacts = upsertCheckpointArtifact(artifacts, artifact)
		}
	}
	return artifacts
}

func foldCheckpointGates(materialized []checkpointGateResult, events []*model.TaskEvent) []checkpointGateResult {
	gates := cloneCheckpointGates(materialized)
	for _, event := range events {
		gate, ok := projectTaskEventToGate(event)
		if ok {
			gates = upsertCheckpointGate(gates, gate)
		}
	}
	return gates
}

func foldCheckpointStream(materialized []checkpointBlock, events []*model.TaskEvent) []checkpointBlock {
	blocks := cloneCheckpointBlocks(materialized)
	for _, event := range events {
		if applyDecisionResolvedEvent(blocks, event) {
			continue
		}
		block := projectTaskEventToBlock(event)
		if block.ID != "" {
			blocks = upsertCheckpointBlock(blocks, block)
		}
	}
	return blocks
}

func isCheckpointFetchableArtifactBodyKind(kind string) bool {
	switch strings.TrimSpace(kind) {
	case "markdown", "diff", "text", "json":
		return true
	default:
		return false
	}
}

func loadChatCheckpointEventsTx(tx *gorm.DB, taskID string, checkpointEventSeq int64) ([]*model.TaskEvent, error) {
	if tx == nil || strings.TrimSpace(taskID) == "" || checkpointEventSeq <= 0 {
		return []*model.TaskEvent{}, nil
	}
	var records []persistence.TaskEvent
	if err := tx.
		Where("task_id = ? AND event_seq <= ?", taskID, checkpointEventSeq).
		Order("event_seq ASC, created_at ASC").
		Find(&records).Error; err != nil {
		return nil, err
	}
	events := make([]*model.TaskEvent, 0, len(records))
	for i := range records {
		events = append(events, taskEventRecordToProto(&records[i]))
	}
	return events, nil
}

func normalizeCheckpointArtifactKind(kind string) string {
	switch strings.TrimSpace(kind) {
	case "web", "image", "diff":
		return strings.TrimSpace(kind)
	default:
		return "markdown"
	}
}

func normalizeCheckpointArtifactPreviewHint(previewHint string) string {
	switch strings.TrimSpace(previewHint) {
	case "markdown", "web", "image", "diff", "metadata", "metadata_only":
		return strings.TrimSpace(previewHint)
	default:
		return "metadata_only"
	}
}

func normalizeCheckpointGateCheckStatus(status string) string {
	switch strings.TrimSpace(status) {
	case "passed", "failed":
		return strings.TrimSpace(status)
	default:
		return "pending"
	}
}

func normalizeCheckpointGateStatus(status string) string {
	switch strings.TrimSpace(status) {
	case "running", "passed", "failed", "blocked":
		return strings.TrimSpace(status)
	default:
		return "pending"
	}
}

func projectTaskEventToArtifact(event *model.TaskEvent) (checkpointArtifactRef, bool) {
	if event == nil {
		return checkpointArtifactRef{}, false
	}
	payload := decodePayload(event.GetPayloadJson())
	if checkpointStringValue(payload, "block_kind") != "artifact" {
		return checkpointArtifactRef{}, false
	}
	payload = redactedCheckpointArtifactPayload(payload)
	id := firstNonEmptyString(checkpointStringValue(payload, "artifact_id"), checkpointStringValue(payload, "artifactId"), event.GetEventId())
	name := firstNonEmptyString(checkpointStringValue(payload, "name"), checkpointStringValue(payload, "title"), "artifact")
	kind := normalizeCheckpointArtifactKind(firstNonEmptyString(checkpointStringValue(payload, "kind"), checkpointStringValue(payload, "file_kind"), checkpointStringValue(payload, "fileKind")))
	bodyRef := checkpointStringValue(payload, "body_ref")
	bodyKind := checkpointStringValue(payload, "body_kind")
	previewHint := normalizeCheckpointArtifactPreviewHint(checkpointStringValue(payload, "preview_hint"))
	return checkpointArtifactRef{
		ID:            id,
		Name:          name,
		Kind:          kind,
		Meta:          firstNonEmptyString(checkpointStringValue(payload, "meta"), checkpointStringValue(payload, "produced_by"), "Artifact"),
		PreviewHint:   previewHint,
		BodyRef:       bodyRef,
		BodyHash:      checkpointStringValue(payload, "body_hash"),
		BodySize:      checkpointStringValue(payload, "body_size"),
		BodyKind:      bodyKind,
		PreviewTarget: checkpointArtifactPreviewTargetFromPayload(payload, event.GetTaskId(), id, kind, previewHint, bodyRef, bodyKind),
		Paths:         checkpointStringList(payload, "paths"),
		Size:          checkpointStringValue(payload, "size"),
	}, true
}

func projectTaskEventToBlock(event *model.TaskEvent) checkpointBlock {
	if event == nil {
		return checkpointBlock{}
	}
	if event.GetType() == model.TaskEventType_TASK_EVENT_TYPE_FEEDBACK_RECORDED {
		return checkpointBlock{}
	}
	if decision, ok := projectTaskEventToDecisionBlock(event); ok {
		return decision
	}
	payload := decodePayload(event.GetPayloadJson())
	blockKind := checkpointStringValue(payload, "block_kind")
	if blockKind == "decision_resolved" || blockKind == "gate_result" {
		return checkpointBlock{}
	}
	if artifact, ok := projectTaskEventToArtifact(event); ok {
		return checkpointBlock{
			Kind:       "artifact",
			ID:         event.GetEventId(),
			Name:       artifact.Name,
			FileKind:   artifactBlockFileKind(artifact.Kind),
			ProducedBy: firstNonEmptyString(checkpointStringValue(payload, "produced_by"), checkpointStringValue(payload, "role"), "Agent"),
			Meta:       redactedCheckpointArtifactPayload(payload),
		}
	}
	if stringValue := checkpointStringValue(payload, "block_kind"); stringValue == "user" {
		return checkpointBlock{
			Kind: "user",
			ID:   event.GetEventId(),
			Text: firstNonEmptyString(checkpointStringValue(payload, "text"), eventText(event.GetType(), payload)),
			At:   timestampHHMM(event.GetCreatedAt()),
			Meta: payload,
		}
	}
	return checkpointBlock{
		Kind: "agent",
		ID:   event.GetEventId(),
		Text: eventText(event.GetType(), payload),
		At:   timestampHHMM(event.GetCreatedAt()),
		Done: event.GetType() != model.TaskEventType_TASK_EVENT_TYPE_STEP_STARTED,
		Meta: payload,
	}
}

func projectTaskEventToDecisionBlock(event *model.TaskEvent) (checkpointBlock, bool) {
	if event == nil || event.GetType() != model.TaskEventType_TASK_EVENT_TYPE_INTERRUPT_REQUESTED {
		return checkpointBlock{}, false
	}
	payload := decodePayload(event.GetPayloadJson())
	blockID := firstNonEmptyString(
		checkpointStringValue(payload, "block_id"),
		checkpointStringValue(payload, "blockId"),
		checkpointStringValue(payload, "interrupt_id"),
		checkpointStringValue(payload, "interruptId"),
		event.GetEventId(),
	)
	options := checkpointDecisionOptions(payload)
	if len(options) == 0 {
		options = []checkpointDecisionOption{{Text: "继续执行", Recommended: true}}
	}
	return checkpointBlock{
		Kind:           "decision",
		ID:             blockID,
		Question:       firstNonEmptyString(checkpointStringValue(payload, "question"), checkpointStringValue(payload, "description"), "需要人工决策"),
		SpentSoFar:     firstNonEmptyString(checkpointStringValue(payload, "spent_so_far"), checkpointStringValue(payload, "spentSoFar"), checkpointStringValue(payload, "reason"), checkpointStringValue(payload, "description"), "Station-owned decision is pending"),
		Options:        options,
		RollbackImpact: firstNonEmptyString(checkpointStringValue(payload, "rollback_impact"), checkpointStringValue(payload, "rollbackImpact"), "Station owns the recovery transition."),
		At:             timestampHHMM(event.GetCreatedAt()),
		Meta:           payload,
	}, true
}

func projectTaskEventToGate(event *model.TaskEvent) (checkpointGateResult, bool) {
	if event == nil {
		return checkpointGateResult{}, false
	}
	payload := decodePayload(event.GetPayloadJson())
	if checkpointStringValue(payload, "block_kind") != "gate_result" {
		return checkpointGateResult{}, false
	}
	id := firstNonEmptyString(checkpointStringValue(payload, "gate_id"), checkpointStringValue(payload, "gateId"), event.GetEventId())
	return checkpointGateResult{
		ID:          id,
		Name:        firstNonEmptyString(checkpointStringValue(payload, "name"), "Gate"),
		Status:      normalizeCheckpointGateStatus(checkpointStringValue(payload, "status")),
		Summary:     firstNonEmptyString(checkpointStringValue(payload, "summary"), checkpointStringValue(payload, "result_summary"), "Gate result updated"),
		Checks:      checkpointGateChecks(payload),
		ArtifactIDs: checkpointStringList(payload, "artifact_ids", "artifactIds"),
		At:          timestampHHMM(event.GetCreatedAt()),
	}, true
}

func projectTaskNodesToTodos(nodes []*model.TaskNode) []checkpointTodoItem {
	todos := make([]checkpointTodoItem, 0, len(nodes))
	for _, node := range nodes {
		if node == nil {
			continue
		}
		todos = append(todos, checkpointTodoItem{
			ID:     node.GetNodeId(),
			Text:   firstNonEmptyString(node.GetDescription(), node.GetRole(), node.GetAgentId()),
			Status: todoStatusForNode(node.GetStatus()),
		})
	}
	return todos
}

func redactedCheckpointArtifactPayload(payload map[string]interface{}) map[string]interface{} {
	if payload == nil {
		return nil
	}
	redacted := make(map[string]interface{}, len(payload))
	for key, value := range payload {
		switch key {
		case "markdown", "content", "body", "html", "diff", "patch", "url", "src", "iframe":
			continue
		default:
			redacted[key] = value
		}
	}
	return redacted
}

func sanitizedCheckpointArtifactPreviewTarget(payload map[string]interface{}) *checkpointArtifactPreviewTarget {
	if payload == nil {
		return nil
	}
	raw, ok := payload["preview_target"]
	if !ok {
		raw = payload["previewTarget"]
	}
	target, ok := raw.(map[string]interface{})
	if !ok || target == nil {
		return nil
	}
	for _, forbidden := range []string{"markdown", "content", "body", "html", "diff", "patch", "url", "src", "iframe"} {
		if _, exists := target[forbidden]; exists {
			return nil
		}
	}
	return &checkpointArtifactPreviewTarget{
		Kind:       firstNonEmptyString(checkpointStringValue(target, "kind"), "metadata"),
		Mode:       firstNonEmptyString(checkpointStringValue(target, "mode"), "sandbox_manifest"),
		Label:      checkpointStringValue(target, "label"),
		SandboxRef: firstNonEmptyString(checkpointStringValue(target, "sandbox_ref"), checkpointStringValue(target, "sandboxRef")),
		BodyRef:    firstNonEmptyString(checkpointStringValue(target, "body_ref"), checkpointStringValue(target, "bodyRef")),
	}
}

func timestampHHMM(ts *timestamppb.Timestamp) string {
	if ts == nil || !ts.IsValid() {
		return ""
	}
	return ts.AsTime().Format("15:04")
}

func todoStatusForNode(status model.TaskNodeStatus) string {
	switch status {
	case model.TaskNodeStatus_TASK_NODE_STATUS_COMPLETED:
		return "done"
	case model.TaskNodeStatus_TASK_NODE_STATUS_RUNNING:
		return "running"
	default:
		return "todo"
	}
}

func upsertCheckpointArtifact(current []checkpointArtifactRef, incoming checkpointArtifactRef) []checkpointArtifactRef {
	for i := range current {
		if current[i].ID == incoming.ID {
			current[i] = incoming
			return current
		}
	}
	return append(current, incoming)
}

func upsertCheckpointBlock(current []checkpointBlock, incoming checkpointBlock) []checkpointBlock {
	for i := range current {
		if current[i].ID == incoming.ID {
			current[i] = incoming
			return current
		}
	}
	return append(current, incoming)
}

func upsertCheckpointGate(current []checkpointGateResult, incoming checkpointGateResult) []checkpointGateResult {
	for i := range current {
		if current[i].ID == incoming.ID {
			current[i] = incoming
			return current
		}
	}
	return append(current, incoming)
}
