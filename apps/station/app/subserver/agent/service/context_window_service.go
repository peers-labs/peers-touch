package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"reflect"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// contextMessageMetadata deliberately excludes message bodies. Covered source
// rows are checked by their owner-maintained version and lineage without
// rehydrating those bodies into a later execution or summary request.
type contextMessageMetadata struct {
	ID              string
	TurnID          *string
	Role            string
	Status          string
	Seq             int64
	BranchID        *string
	ParentMessageID *string
	ToolCallsJSON   json.RawMessage
	MetadataJSON    json.RawMessage
	UpdatedAt       time.Time
}

type contextMessageRef struct {
	ID           string `json:"id"`
	Seq          int64  `json:"seq"`
	TurnID       string `json:"turnId"`
	Role         string `json:"role"`
	Status       string `json:"status"`
	BranchID     string `json:"branchId"`
	ParentID     string `json:"parentId"`
	RowVersion   int64  `json:"rowVersion"`
	ContentHash  string `json:"contentHash"`
	MetadataHash string `json:"metadataHash"`
}

type contextWindowInput struct {
	Conversation persistence.Conversation
	HeadID       string
	BranchID     string
	Window       *persistence.ContextWindow
	Metadata     []contextMessageMetadata
	Refs         []contextMessageRef
}

func contextWindowError(message string, cause error) error {
	return errcode.New(errcode.AgentInvalidSourceState, http.StatusConflict,
		"context window: "+message, cause)
}

func contextRefMetadata(row contextMessageMetadata) contextMessageRef {
	metadata, _ := json.Marshal([]json.RawMessage{row.ToolCallsJSON, row.MetadataJSON})
	return contextMessageRef{
		ID: row.ID, Seq: row.Seq, TurnID: revisionStringValue(row.TurnID),
		Role: row.Role, Status: row.Status,
		BranchID:   revisionStringValue(row.BranchID),
		ParentID:   revisionStringValue(row.ParentMessageID),
		RowVersion: row.UpdatedAt.UnixNano(), MetadataHash: sha256Hex(string(metadata)),
	}
}

func contextRefMatchesMetadata(ref contextMessageRef, row contextMessageMetadata) bool {
	current := contextRefMetadata(row)
	current.ContentHash = ref.ContentHash
	return ref == current
}

func contextMessageDigest(row persistence.AgentMessage) (string, error) {
	// Hash the original persistence row, including attachments and status,
	// rather than a lossy provider-facing projection.
	row.Conversation = persistence.Conversation{}
	raw, err := json.Marshal(row)
	if err != nil {
		return "", err
	}
	return sha256Hex(string(raw)), nil
}

func contextWindowHash(row persistence.ContextWindow) (string, error) {
	// PostgreSQL jsonb normalizes object key order. Hash typed references,
	// never transport formatting of RawMessage.
	for _, raw := range []*json.RawMessage{&row.CoveredRefsJSON, &row.RetainedRefsJSON} {
		var refs []contextMessageRef
		if err := json.Unmarshal(*raw, &refs); err != nil {
			return "", err
		}
		canonical, err := json.Marshal(refs)
		if err != nil {
			return "", err
		}
		*raw = canonical
	}
	row.ContentHash = ""
	row.CreatedAt = time.Time{}
	row.UpdatedAt = time.Time{}
	raw, err := json.Marshal(row)
	if err != nil {
		return "", err
	}
	return sha256Hex(string(raw)), nil
}

func contextWindowSummary(row *persistence.ContextWindow) domain.Message {
	return domain.Message{
		MessageID:      fmt.Sprintf("%s:epoch:%d", row.ID, row.Epoch),
		ConversationID: row.ConversationID,
		Role:           domain.MessageRoleSystem, Content: row.Summary,
		CreatedAt: row.CreatedAt, UpdatedAt: row.UpdatedAt,
	}
}

func loadContextMetadata(db *gorm.DB, conversationID string) ([]contextMessageMetadata, error) {
	var rows []contextMessageMetadata
	err := db.Model(&persistence.AgentMessage{}).
		Select("id", "turn_id", "role", "status", "seq", "branch_id",
			"parent_message_id", "tool_calls_json", "metadata_json", "updated_at").
		Where("conversation_id = ? AND tombstoned_at IS NULL", conversationID).
		Order("seq ASC").Find(&rows).Error
	return rows, err
}

func contextToolCallIDs(raw json.RawMessage) ([]string, error) {
	if len(raw) == 0 || string(raw) == "null" {
		return nil, nil
	}
	var calls []struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(raw, &calls); err != nil {
		return nil, contextWindowError("invalid original tool call identity", err)
	}
	var ids []string
	for _, call := range calls {
		if call.ID == "" {
			return nil, contextWindowError("missing original tool call identity", nil)
		}
		ids = append(ids, call.ID)
	}
	return ids, nil
}

func contextToolResultID(raw json.RawMessage) (string, error) {
	if len(raw) == 0 || string(raw) == "null" {
		return "", nil
	}
	var metadata struct {
		ToolCallID string `json:"tool_call_id"`
	}
	err := json.Unmarshal(raw, &metadata)
	return metadata.ToolCallID, err
}

// contextBranchSelection follows the admitted head, never the page's selected
// head. Parentless receipts join only their exact selected original ToolCall.
// Every current-Turn row is retained, including amendments and directions.
func contextBranchSelection(
	rows []contextMessageMetadata, headID, turnID string, sourceTurnIDs ...string,
) ([]contextMessageMetadata, string, error) {
	byID := make(map[string]contextMessageMetadata, len(rows))
	for _, row := range rows {
		byID[row.ID] = row
	}
	selected := make(map[string]bool, len(rows))
	branchID := ""
	selectAncestors := func(head string) error {
		path := make(map[string]bool)
		for id := head; id != ""; {
			row, ok := byID[id]
			if !ok || path[id] {
				return contextWindowError("admitted message lineage is unavailable or cyclic", nil)
			}
			path[id], selected[id] = true, true
			if branchID == "" {
				branchID = revisionStringValue(row.BranchID)
			}
			id = revisionStringValue(row.ParentMessageID)
		}
		return nil
	}
	if err := selectAncestors(headID); err != nil {
		return nil, "", err
	}
	retainedTurns := map[string]bool{turnID: true}
	for _, id := range sourceTurnIDs {
		if id != "" {
			retainedTurns[id] = true
		}
	}
	for _, row := range rows {
		if retainedTurns[revisionStringValue(row.TurnID)] {
			selected[row.ID] = true
		}
	}
	originalCalls := make(map[string][]contextMessageMetadata)
	for _, row := range rows {
		ids, err := contextToolCallIDs(row.ToolCallsJSON)
		if err != nil {
			if selected[row.ID] {
				return nil, "", err
			}
			continue
		}
		for _, id := range ids {
			originalCalls[id] = append(originalCalls[id], row)
		}
	}
	// A terminal assistant may be parented to an original parentless receipt.
	// Follow the exact receipt->call identity back to the original assistant
	// and its ancestors before adding that call's sibling results.
	for {
		before := len(selected)
		for _, row := range rows {
			if !selected[row.ID] || row.Role != string(domain.MessageRoleTool) {
				continue
			}
			id, err := contextToolResultID(row.MetadataJSON)
			if err != nil || id == "" {
				return nil, "", contextWindowError("selected receipt has no original call identity", err)
			}
			var matching []contextMessageMetadata
			for _, call := range originalCalls[id] {
				if revisionStringValue(call.TurnID) == revisionStringValue(row.TurnID) {
					matching = append(matching, call)
				}
			}
			if len(matching) != 1 {
				return nil, "", contextWindowError("selected receipt has unavailable or ambiguous original call", nil)
			}
			if err := selectAncestors(matching[0].ID); err != nil {
				return nil, "", err
			}
		}
		calls := make(map[string]string)
		for _, row := range rows {
			if !selected[row.ID] {
				continue
			}
			ids, err := contextToolCallIDs(row.ToolCallsJSON)
			if err != nil {
				return nil, "", err
			}
			for _, id := range ids {
				if _, exists := calls[id]; exists {
					return nil, "", contextWindowError("ambiguous original tool call", nil)
				}
				calls[id] = revisionStringValue(row.TurnID)
			}
		}
		for _, row := range rows {
			if row.Role != string(domain.MessageRoleTool) || selected[row.ID] {
				continue
			}
			id, err := contextToolResultID(row.MetadataJSON)
			if err != nil {
				continue
			}
			if owner, ok := calls[id]; ok && owner == revisionStringValue(row.TurnID) {
				selected[row.ID] = true
			}
		}
		if before == len(selected) {
			break
		}
	}
	var result []contextMessageMetadata
	for _, row := range rows {
		if selected[row.ID] {
			result = append(result, row)
		}
	}
	return result, branchID, nil
}

func resolveContextAnchor(
	rows []contextMessageMetadata, turn persistence.AgentTurn, config *TurnConfig,
) (string, string, error) {
	headID := turn.ContextInputHeadID
	if !turn.ContextInputAnchored {
		for _, row := range rows {
			if revisionStringValue(row.TurnID) == turn.ID &&
				(row.Role == string(domain.MessageRoleUser) ||
					row.Role == string(domain.MessageRoleAssistant)) {
				headID = row.ID
				break
			}
		}
	}
	if headID == "" {
		return "", "", contextWindowError("Turn has no recoverable admitted message", nil)
	}
	selected, branchID, err := contextBranchSelection(rows, headID, turn.ID)
	if err != nil {
		return "", "", err
	}
	if turn.ContextInputAnchored && branchID != turn.ContextInputBranchID {
		return "", "", contextWindowError("admitted branch identity changed", nil)
	}
	if config.ContextBranchHeadID != "" {
		found := false
		// The temporary revision anchor must belong to the actual head's
		// ancestor chain, not just another same-Turn row.
		byID := make(map[string]contextMessageMetadata, len(selected))
		for _, row := range selected {
			byID[row.ID] = row
		}
		for id := headID; id != ""; {
			if id == config.ContextBranchHeadID {
				found = true
				break
			}
			id = revisionStringValue(byID[id].ParentMessageID)
		}
		if !found {
			return "", "", contextWindowError("temporary revision anchor contradicts admission", nil)
		}
	}
	return headID, branchID, nil
}

// The deployment opt-in selects durable windows, not the original input anchor.
func (s *TurnService) contextWindowsForTurn(config *TurnConfig) bool {
	return s.contextWindowsEnabled && config != nil &&
		config.RuntimeKind == model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL
}

func (s *TurnService) loadTurnContextMessages(
	ctx context.Context, config *TurnConfig,
) ([]domain.Message, error) {
	if config.RuntimeKind != model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL {
		messages, err := s.loadMessages(ctx, config.ConversationID)
		if err == nil && config.ContextBranchHeadID != "" {
			messages = projectMessageBranch(messages, config.ContextBranchHeadID)
		}
		return messages, err
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var messages []domain.Message
	var input *contextWindowInput
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var turn persistence.AgentTurn
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND conversation_id = ? AND agent_id = ?",
				config.TurnID, config.ConversationID, config.AgentID).
			First(&turn).Error; err != nil {
			return contextWindowError("load original Turn", err)
		}
		if len(turn.ProcessSource) > 0 || config.processSource != nil {
			source, err := loadProcessSourceTx(tx, config, time.Now().UTC())
			if err != nil {
				return err
			}
			config.processSource = source
		}
		rows, err := loadContextMetadata(tx, config.ConversationID)
		if err != nil {
			return err
		}
		headID, branchID, err := resolveContextAnchor(rows, turn, config)
		if err != nil {
			return err
		}
		if !turn.ContextInputAnchored {
			if err := tx.Model(&turn).Updates(map[string]interface{}{
				"context_input_head_id": headID, "context_input_branch_id": branchID,
				"context_input_anchored": true,
			}).Error; err != nil {
				return err
			}
		}
		if !s.contextWindowsForTurn(config) {
			var conversation persistence.Conversation
			if err := tx.Where("id = ? AND agent_id = ? AND actor_ptid = ?",
				config.ConversationID, config.AgentID, config.ActorID).
				First(&conversation).Error; err != nil {
				return contextWindowError("read owned Topic", err)
			}
			if conversation.Status == string(domain.ConversationStatusDeleted) {
				return contextWindowError("deleted Topic cannot supply execution input", nil)
			}
			messages, err = loadMessagesWithDB(ctx, tx, config.ConversationID)
			if err == nil && config.processSource != nil {
				selected, actualBranch, selectErr := contextBranchSelection(rows, headID, config.TurnID,
					config.processSource.GetObservation().GetIdentity().GetTurnId())
				if selectErr != nil || actualBranch != branchID {
					return contextWindowError("read admitted process branch", selectErr)
				}
				ids := make(map[string]bool, len(selected))
				for _, row := range selected {
					ids[row.ID] = true
				}
				projected := make([]domain.Message, 0, len(selected))
				for _, message := range messages {
					if ids[message.MessageID] {
						projected = append(projected, message)
					}
				}
				messages = projected
			} else if err == nil && config.ContextBranchHeadID != "" {
				messages = projectMessageBranch(messages, config.ContextBranchHeadID)
			}
			return err
		}
		input, messages, err = readContextWindowInput(tx, config, headID, branchID)
		return err
	})
	if err != nil {
		return nil, err
	}
	config.contextWindowInput = input
	return messages, nil
}

func readContextWindowInput(
	tx *gorm.DB, config *TurnConfig, headID, branchID string,
) (*contextWindowInput, []domain.Message, error) {
	var conversation persistence.Conversation
	if err := tx.Where("id = ? AND agent_id = ? AND actor_ptid = ?",
		config.ConversationID, config.AgentID, config.ActorID).
		First(&conversation).Error; err != nil {
		return nil, nil, contextWindowError("read owned Topic", err)
	}
	if conversation.Status == string(domain.ConversationStatusDeleted) {
		return nil, nil, contextWindowError("deleted Topic cannot supply execution input", nil)
	}
	rows, err := loadContextMetadata(tx, config.ConversationID)
	if err != nil {
		return nil, nil, err
	}
	selected, actualBranch, err := contextBranchSelection(rows, headID, config.TurnID,
		config.processSource.GetObservation().GetIdentity().GetTurnId())
	if err != nil || actualBranch != branchID {
		return nil, nil, contextWindowError("read admitted branch", err)
	}
	input := &contextWindowInput{
		Conversation: conversation, HeadID: headID, BranchID: branchID, Metadata: selected,
	}
	byID := make(map[string]contextMessageMetadata, len(selected))
	for _, row := range selected {
		byID[row.ID] = row
	}
	var window persistence.ContextWindow
	covered := make(map[string]contextMessageRef)
	retained := make(map[string]contextMessageRef)
	err = tx.Where("conversation_id = ? AND branch_id = ?", config.ConversationID, branchID).
		First(&window).Error
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil, err
	}
	if err == nil {
		hash, hashErr := contextWindowHash(window)
		if hashErr != nil || window.Epoch == 0 || hash != window.ContentHash {
			return nil, nil, contextWindowError("persisted epoch checksum is invalid", hashErr)
		}
		var coveredRefs, retainedRefs []contextMessageRef
		if err := json.Unmarshal(window.CoveredRefsJSON, &coveredRefs); err != nil {
			return nil, nil, contextWindowError("invalid covered references", err)
		}
		if err := json.Unmarshal(window.RetainedRefsJSON, &retainedRefs); err != nil {
			return nil, nil, contextWindowError("invalid retained references", err)
		}
		for _, ref := range coveredRefs {
			row, ok := byID[ref.ID]
			if !ok || !contextRefMatchesMetadata(ref, row) || covered[ref.ID].ID != "" {
				return nil, nil, contextWindowError("covered source changed or left this branch", nil)
			}
			covered[ref.ID] = ref
		}
		for _, ref := range retainedRefs {
			row, ok := byID[ref.ID]
			// Retained rows are loaded from the original owner below. A
			// pending assistant may complete after publication; none of its
			// content was summarized, so its current body is authoritative.
			if !ok || row.Seq != ref.Seq ||
				retained[ref.ID].ID != "" || covered[ref.ID].ID != "" ||
				revisionStringValue(row.TurnID) != ref.TurnID ||
				revisionStringValue(row.ParentMessageID) != ref.ParentID ||
				revisionStringValue(row.BranchID) != ref.BranchID {
				return nil, nil, contextWindowError("retained source left this branch", nil)
			}
			retained[ref.ID] = ref
		}
		input.Window = &window
	}
	var ids []string
	for _, row := range selected {
		if _, exists := covered[row.ID]; !exists {
			ids = append(ids, row.ID)
		}
	}
	var originals []persistence.AgentMessage
	if len(ids) > 0 {
		if err := tx.Where("conversation_id = ? AND id IN ? AND tombstoned_at IS NULL",
			config.ConversationID, ids).Order("seq ASC").Find(&originals).Error; err != nil {
			return nil, nil, err
		}
	}
	if len(originals) != len(ids) {
		return nil, nil, contextWindowError("retained source disappeared during read", nil)
	}
	bodyRefs := make(map[string]contextMessageRef, len(originals))
	messages := make([]domain.Message, 0, len(originals)+1)
	if input.Window != nil {
		messages = append(messages, contextWindowSummary(input.Window))
	}
	for _, row := range originals {
		ref := contextRefMetadata(byID[row.ID])
		if row.UpdatedAt.UnixNano() != ref.RowVersion {
			return nil, nil, contextWindowError("source changed during read", nil)
		}
		ref.ContentHash, err = contextMessageDigest(row)
		if err != nil {
			return nil, nil, err
		}
		if previous, exists := retained[row.ID]; exists &&
			previous.Status == "completed" && ref != previous {
			return nil, nil, contextWindowError("completed retained source changed", nil)
		}
		bodyRefs[row.ID] = ref
		messages = append(messages, agentMessageToDomain(row))
	}
	for _, row := range selected {
		ref, exists := covered[row.ID]
		if !exists {
			ref = bodyRefs[row.ID]
		}
		input.Refs = append(input.Refs, ref)
	}
	var current persistence.Conversation
	if err := tx.Select("id", "version", "active_branch_message_id").
		First(&current, "id = ?", conversation.ID).Error; err != nil {
		return nil, nil, err
	}
	if current.Version != conversation.Version ||
		current.ActiveBranchMessageID != conversation.ActiveBranchMessageID {
		return nil, nil, contextWindowError("Topic changed during input read", nil)
	}
	return input, messages, nil
}

func (s *CompressionService) splitEffectiveWindow(
	messages []domain.Message, contextWindowSize int, turnID string,
) ([]domain.Message, []domain.Message, error) {
	head, _ := s.SplitMessages(messages, contextWindowSize)
	split := len(head)
	calls := make(map[string]int)
	results := make(map[string]int)
	for i, message := range messages {
		if message.TurnID == turnID || (message.Status != "" && message.Status != "completed") {
			split = min(split, i)
		}
		ids, err := contextToolCallIDs(message.ToolCallsJSON)
		if err != nil {
			return nil, nil, err
		}
		for _, id := range ids {
			calls[id] = i
		}
		if message.Role == domain.MessageRoleTool {
			id, err := contextToolResultID(message.MetadataJSON)
			if err != nil || id == "" {
				return nil, nil, contextWindowError("tool result has no original call identity", err)
			}
			results[id] = i
		}
	}
	// Iterate to a fixed boundary: protecting one pair may intersect another
	// earlier call's results. Unresolved pairs stay exact, never synthesized.
	for {
		before := split
		for id, call := range calls {
			result, settled := results[id]
			if !settled || (call < split && result >= split) {
				split = min(split, call)
			}
		}
		for id, result := range results {
			if _, exists := calls[id]; !exists {
				split = min(split, result)
			}
		}
		if split == before {
			break
		}
	}
	return messages[:split], messages[split:], nil
}

func (s *TurnService) commitContextWindow(
	ctx context.Context, config *TurnConfig, summary string, head, tail []domain.Message,
) ([]domain.Message, error) {
	input := config.contextWindowInput
	if input == nil || strings.TrimSpace(summary) == "" {
		return nil, contextWindowError("publication requires the original input snapshot and summary", nil)
	}
	refs := make(map[string]contextMessageRef, len(input.Refs))
	for _, ref := range input.Refs {
		refs[ref.ID] = ref
	}
	covered := make(map[string]bool)
	if input.Window != nil {
		var previous []contextMessageRef
		if err := json.Unmarshal(input.Window.CoveredRefsJSON, &previous); err != nil {
			return nil, err
		}
		for _, ref := range previous {
			covered[ref.ID] = true
		}
	}
	for _, message := range head {
		if _, ok := refs[message.MessageID]; ok {
			covered[message.MessageID] = true
		} else if input.Window == nil || message.MessageID != contextWindowSummary(input.Window).MessageID {
			return nil, contextWindowError("summary source is not in the original snapshot", nil)
		}
	}
	retained := make(map[string]bool)
	for _, message := range tail {
		if _, ok := refs[message.MessageID]; !ok || covered[message.MessageID] {
			return nil, contextWindowError("retained source is not an exact original row", nil)
		}
		retained[message.MessageID] = true
	}
	var coveredRefs, retainedRefs []contextMessageRef
	for _, ref := range input.Refs {
		if covered[ref.ID] {
			coveredRefs = append(coveredRefs, ref)
		} else if retained[ref.ID] {
			retainedRefs = append(retainedRefs, ref)
		} else {
			return nil, contextWindowError("publication omitted an original source", nil)
		}
	}
	now := time.Now()
	next := persistence.ContextWindow{
		ID: generateID("window"), ConversationID: config.ConversationID,
		BranchID: input.BranchID, Epoch: 1, Summary: summary,
		SourceConversationVersion: input.Conversation.Version,
		SourceHeadMessageID:       input.Conversation.ActiveBranchMessageID,
		GeneratedTurnID:           config.TurnID, CreatedAt: now, UpdatedAt: now,
	}
	if input.Window != nil {
		next.ID = input.Window.ID
		next.Epoch = input.Window.Epoch + 1
		next.CreatedAt = input.Window.CreatedAt
	}
	var err error
	next.CoveredRefsJSON, err = json.Marshal(coveredRefs)
	if err != nil {
		return nil, err
	}
	next.RetainedRefsJSON, err = json.Marshal(retainedRefs)
	if err != nil {
		return nil, err
	}
	next.ContentHash, err = contextWindowHash(next)
	if err != nil {
		return nil, err
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Match the original Turn-first message/receipt/terminal lock order.
		var turn persistence.AgentTurn
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			First(&turn, "id = ?", config.TurnID).Error; err != nil {
			return err
		}
		if !turn.ContextInputAnchored || turn.ContextInputHeadID != input.HeadID ||
			turn.ContextInputBranchID != input.BranchID ||
			(turn.Status != string(domain.TurnStatusRunning) &&
				turn.Status != string(domain.TurnStatusWaitingLocalTool)) {
			return contextWindowError("original Turn no longer owns publication", nil)
		}
		var conversation persistence.Conversation
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			First(&conversation, "id = ?", config.ConversationID).Error; err != nil {
			return err
		}
		if conversation.Version != input.Conversation.Version ||
			conversation.ActiveBranchMessageID != input.Conversation.ActiveBranchMessageID {
			return contextWindowError("Topic version or selected head changed before publication", nil)
		}
		metadata, err := loadContextMetadata(tx, config.ConversationID)
		if err != nil {
			return err
		}
		selected, branchID, err := contextBranchSelection(metadata, input.HeadID, config.TurnID,
			config.processSource.GetObservation().GetIdentity().GetTurnId())
		if err != nil || branchID != input.BranchID || !reflect.DeepEqual(selected, input.Metadata) {
			return contextWindowError("source references changed before publication", err)
		}
		var previous persistence.ContextWindow
		err = tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("conversation_id = ? AND branch_id = ?", config.ConversationID, input.BranchID).
			First(&previous).Error
		if input.Window == nil {
			if !errors.Is(err, gorm.ErrRecordNotFound) {
				return contextWindowError("first epoch lost its publication race", err)
			}
			return tx.Create(&next).Error
		}
		if err != nil || previous.ID != input.Window.ID ||
			previous.Epoch != input.Window.Epoch || previous.ContentHash != input.Window.ContentHash {
			return contextWindowError("previous epoch changed before publication", err)
		}
		result := tx.Model(&persistence.ContextWindow{}).
			Where("id = ? AND epoch = ? AND content_hash = ?", previous.ID, previous.Epoch, previous.ContentHash).
			Updates(map[string]interface{}{
				"epoch": next.Epoch, "summary": next.Summary,
				"covered_refs_json": next.CoveredRefsJSON, "retained_refs_json": next.RetainedRefsJSON,
				"source_conversation_version": next.SourceConversationVersion,
				"source_head_message_id":      next.SourceHeadMessageID, "generated_turn_id": next.GeneratedTurnID,
				"content_hash": next.ContentHash, "updated_at": next.UpdatedAt,
			})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return contextWindowError("epoch CAS lost its publication race", nil)
		}
		return nil
	})
	if err != nil {
		return nil, contextWindowError("atomic publication failed; previous epoch retained", err)
	}
	return s.loadTurnContextMessages(ctx, config)
}
