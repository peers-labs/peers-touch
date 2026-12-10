package service

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type agentSearchCursor struct {
	Scope string `json:"scope"`
	Kind  int32  `json:"kind"`
	ID    string `json:"id"`
}

type agentSearchRow struct {
	Kind                int32
	ID                  string
	AgentID             string
	AgentName           string
	AgentVersion        uint64
	ConversationID      string
	ConversationTitle   string
	ConversationStatus  string
	ConversationVersion uint64
	TurnID              string
	MessageSeq          int64
	Role                string
	Content             string
	ParentMessageID     string
	CreatedAt           time.Time
	UpdatedAt           time.Time
}

// This CTE is the database equivalent of projectMessageBranch: walk original
// parents from the selected head, stop at tombstones, and retain only that
// chain. UNION prevents a corrupt cyclic parent from making a query unbounded.
// No additional index/store and no client transcript scan are introduced.
const agentSearchScopeSQL = `
WITH RECURSIVE accessible_agents AS (
 SELECT * FROM agents WHERE owner_actor_ptid = ? OR visibility = 'workspace'
), owned_conversations AS (
 SELECT c.* FROM agent_conversations c JOIN accessible_agents a ON a.id = c.agent_id
 WHERE c.actor_ptid = ? AND c.status != 'deleted'
), selected_messages AS (
 SELECT m.id, m.conversation_id, m.parent_message_id FROM agent_messages m
 JOIN owned_conversations c ON c.id = m.conversation_id
 WHERE m.id = c.active_branch_message_id AND m.tombstoned_at IS NULL
 UNION
 SELECT m.id, m.conversation_id, m.parent_message_id FROM agent_messages m
 JOIN selected_messages p ON p.parent_message_id = m.id AND p.conversation_id = m.conversation_id
 WHERE m.tombstoned_at IS NULL
), visible_messages AS (
 SELECT m.* FROM agent_messages m JOIN owned_conversations c ON c.id = m.conversation_id
 WHERE m.tombstoned_at IS NULL AND m.role IN ('user', 'assistant')
 AND (c.active_branch_message_id = '' OR EXISTS (SELECT 1 FROM selected_messages s WHERE s.id = m.id))
)`

const agentSearchRowsSQL = `
, hits AS (
 SELECT 1 AS kind, a.id, a.id AS agent_id, COALESCE(NULLIF(a.title, ''), a.name) AS agent_name,
 a.version AS agent_version, '' AS conversation_id, '' AS conversation_title,
 '' AS conversation_status, 0 AS conversation_version, '' AS turn_id, 0 AS message_seq,
 '' AS role, a.description AS content, '' AS parent_message_id, a.created_at, a.updated_at
 FROM accessible_agents a
 WHERE LOWER(a.name) LIKE ? ESCAPE '!' OR LOWER(a.title) LIKE ? ESCAPE '!' OR LOWER(a.description) LIKE ? ESCAPE '!'
 UNION ALL
 SELECT 2, c.id, a.id, COALESCE(NULLIF(a.title, ''), a.name), a.version,
 c.id, c.title, c.status, c.version, '', 0, '', c.title, '', c.created_at, c.updated_at
 FROM owned_conversations c JOIN accessible_agents a ON a.id = c.agent_id
 WHERE LOWER(c.title) LIKE ? ESCAPE '!'
 UNION ALL
 SELECT 3, m.id, a.id, COALESCE(NULLIF(a.title, ''), a.name), a.version,
 c.id, c.title, c.status, c.version, COALESCE(m.turn_id, ''), m.seq, m.role,
 m.content, COALESCE(m.parent_message_id, ''), m.created_at, m.updated_at
 FROM visible_messages m JOIN owned_conversations c ON c.id = m.conversation_id
 JOIN accessible_agents a ON a.id = c.agent_id WHERE LOWER(m.content) LIKE ? ESCAPE '!'
)
SELECT * FROM hits WHERE (kind > ? OR (kind = ? AND id > ?))
AND kind IN ? AND (? = '' OR conversation_id = ?)
ORDER BY kind ASC, id ASC LIMIT ?`

func searchFailure(status int, detail string, cause error) error {
	code := errcode.AgentInvalidRequest
	if status == http.StatusNotFound {
		code = errcode.AgentNotFound
	} else if status == http.StatusInternalServerError {
		code = errcode.AgentInternal
	} else if status == http.StatusUnauthorized {
		code = errcode.AgentUnauthorized
	}
	return errcode.New(code, status, detail, cause)
}

func (s *ConversationService) SearchHistory(ctx context.Context, actor string, request *model.SearchAgentHistoryRequest) (*model.SearchAgentHistoryResponse, error) {
	actor = strings.TrimSpace(actor)
	if actor == "" {
		return nil, searchFailure(http.StatusUnauthorized, "authenticated actor is required", nil)
	}
	if request == nil || !utf8.ValidString(request.Query) {
		return nil, searchFailure(http.StatusBadRequest, "query is required", nil)
	}
	query := strings.TrimSpace(request.Query)
	if n := utf8.RuneCountInString(query); n < 1 || n > 128 || len(query) > 512 || request.Limit > 100 || len(request.Cursor) > 1024 {
		return nil, searchFailure(http.StatusBadRequest, "search bounds exceeded", nil)
	}
	kinds := slices.Clone(request.Kinds)
	slices.Sort(kinds)
	kinds = slices.Compact(kinds)
	if len(kinds) == 0 {
		kinds = []model.AgentSearchKind{1, 2, 3}
	}
	if len(request.ConversationId) > 36 || len(kinds) > 3 || kinds[0] < 1 || kinds[len(kinds)-1] > 3 {
		return nil, searchFailure(http.StatusBadRequest, "invalid original search filters", nil)
	}
	scopeBytes, _ := json.Marshal([]any{actor, query, kinds, request.ConversationId})
	scope := sha256.Sum256(scopeBytes)
	cursor := agentSearchCursor{Scope: hex.EncodeToString(scope[:])}
	if request.Cursor != "" {
		bytes, err := base64.RawURLEncoding.DecodeString(request.Cursor)
		var supplied agentSearchCursor
		if err != nil || json.Unmarshal(bytes, &supplied) != nil || supplied.Scope != cursor.Scope ||
			supplied.Kind < 1 || supplied.Kind > 3 || supplied.ID == "" || len(supplied.ID) > 36 {
			return nil, searchFailure(http.StatusBadRequest, "search cursor does not match this query and actor", nil)
		}
		cursor = supplied
	}
	limit := int(request.Limit)
	if limit == 0 {
		limit = 50
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	pattern := "%" + strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(strings.ToLower(query)) + "%"
	var rows []agentSearchRow
	err = db.WithContext(ctx).Raw(agentSearchScopeSQL+agentSearchRowsSQL,
		actor, actor, pattern, pattern, pattern, pattern, pattern,
		cursor.Kind, cursor.Kind, cursor.ID, kinds, request.ConversationId, request.ConversationId, limit+1).Scan(&rows).Error
	if err != nil {
		return nil, searchFailure(http.StatusInternalServerError, "failed to search original Agent history", err)
	}
	response := &model.SearchAgentHistoryResponse{HasMore: len(rows) > limit}
	if response.HasMore {
		rows = rows[:limit]
		last := rows[len(rows)-1]
		bytes, _ := json.Marshal(agentSearchCursor{Scope: cursor.Scope, Kind: last.Kind, ID: last.ID})
		response.NextCursor = base64.RawURLEncoding.EncodeToString(bytes)
	}
	for _, row := range rows {
		response.Hits = append(response.Hits, row.searchHit(query))
	}
	return response, nil
}

func (row agentSearchRow) searchHit(query string) *model.AgentSearchHit {
	hit := &model.AgentSearchHit{
		Kind: model.AgentSearchKind(row.Kind), AgentId: row.AgentID, AgentName: row.AgentName, AgentVersion: row.AgentVersion,
		ConversationId: row.ConversationID, ConversationTitle: row.ConversationTitle,
		ConversationStatus: row.ConversationStatus, ConversationVersion: row.ConversationVersion,
		Snippet: agentSearchSnippet(row.Content, query), CreatedAt: timestamppb.New(row.CreatedAt),
	}
	if row.Kind == 3 {
		hit.MessageId, hit.TurnId, hit.MessageSeq = row.ID, row.TurnID, row.MessageSeq
		hit.MessageRevision = row.messageRevision()
		if row.Role == "user" {
			hit.Role = model.MessageRole_MESSAGE_ROLE_USER
		} else {
			hit.Role = model.MessageRole_MESSAGE_ROLE_ASSISTANT
		}
	}
	return hit
}

func (row agentSearchRow) messageRevision() string {
	bytes, _ := json.Marshal([]any{row.ID, row.ConversationID, row.TurnID, row.MessageSeq,
		row.Role, row.ParentMessageID, row.Content, row.UpdatedAt.UTC().Format(time.RFC3339Nano)})
	hash := sha256.Sum256(bytes)
	return hex.EncodeToString(hash[:])
}

func agentSearchSnippet(content, query string) string {
	text := []rune(content)
	start := 0
	if query != "" {
		if index := strings.Index(strings.ToLower(content), strings.ToLower(query)); index >= 0 {
			start = max(0, utf8.RuneCountInString(strings.ToLower(content)[:index])-48)
		}
	}
	end := min(len(text), start+252)
	preview := string(text[start:end])
	if start > 0 {
		preview = "…" + preview
	}
	if end < len(text) {
		preview += "…"
	}
	return preview
}

func (s *ConversationService) ResolveSearchHit(ctx context.Context, actor string, request *model.ResolveAgentSearchHitRequest) (*model.ResolveAgentSearchHitResponse, error) {
	if strings.TrimSpace(actor) == "" {
		return nil, searchFailure(http.StatusUnauthorized, "authenticated actor is required", nil)
	}
	hit := request.GetHit()
	if hit == nil || hit.AgentId == "" || len(hit.AgentId) > 36 || len(hit.ConversationId) > 36 || len(hit.MessageId) > 36 ||
		hit.Kind < model.AgentSearchKind_AGENT_SEARCH_KIND_AGENT || hit.Kind > model.AgentSearchKind_AGENT_SEARCH_KIND_MESSAGE {
		return nil, searchFailure(http.StatusBadRequest, "original search locator is required", nil)
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	return s.resolveSearchHitDB(ctx, actor, request, db)
}

func (s *ConversationService) resolveSearchHitDB(ctx context.Context, actor string, request *model.ResolveAgentSearchHitRequest, db *gorm.DB) (*model.ResolveAgentSearchHitResponse, error) {
	hit := request.Hit
	var result *model.ResolveAgentSearchHitResponse
	err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var agent persistence.Agent
		if err := tx.Clauses(clause.Locking{Strength: "SHARE"}).Where("id = ? AND (owner_actor_ptid = ? OR visibility = ?)", hit.AgentId, actor, "workspace").First(&agent).Error; err != nil {
			if err == gorm.ErrRecordNotFound {
				return searchFailure(http.StatusNotFound, "search target is no longer accessible", nil)
			}
			return searchFailure(http.StatusInternalServerError, "failed to resolve Agent search target", err)
		}
		value := persistenceAgentToDomain(&agent)
		result = &model.ResolveAgentSearchHitResponse{Agent: AgentToProto(&value)}
		current := &model.AgentSearchHit{Kind: hit.Kind, AgentId: agent.ID,
			AgentName: value.Title, AgentVersion: uint64(agent.Version)}
		if current.AgentName == "" {
			current.AgentName = value.Name
		}
		result.Hit = current
		if hit.Kind == model.AgentSearchKind_AGENT_SEARCH_KIND_AGENT {
			if hit.AgentVersion != uint64(agent.Version) || hit.ConversationId != "" || hit.MessageId != "" {
				return searchFailure(http.StatusConflict, "Agent search target changed", nil)
			}
			return nil
		}
		var conversation persistence.Conversation
		if err := tx.Clauses(clause.Locking{Strength: "SHARE"}).Where("id = ? AND agent_id = ? AND actor_ptid = ? AND status != ?",
			hit.ConversationId, agent.ID, actor, "deleted").First(&conversation).Error; err != nil {
			if err == gorm.ErrRecordNotFound {
				return searchFailure(http.StatusNotFound, "search target is no longer accessible", nil)
			}
			return searchFailure(http.StatusInternalServerError, "failed to resolve conversation search target", err)
		}
		original, err := persistenceConversationToDomain(&conversation)
		if err != nil {
			return err
		}
		result.Conversation = ConversationToProto(original)
		current.ConversationId, current.ConversationTitle = conversation.ID, conversation.Title
		current.ConversationStatus, current.ConversationVersion = conversation.Status, conversation.Version
		if hit.Kind == model.AgentSearchKind_AGENT_SEARCH_KIND_CONVERSATION {
			if hit.ConversationVersion != conversation.Version || hit.MessageId != "" {
				return searchFailure(http.StatusConflict, "conversation search target changed", nil)
			}
			return nil
		}
		var rows []agentSearchRow
		err = tx.Raw(agentSearchScopeSQL+`
SELECT m.id, m.conversation_id, COALESCE(m.turn_id, '') AS turn_id,
 m.seq AS message_seq, m.role, m.content, COALESCE(m.parent_message_id, '') AS parent_message_id, m.created_at, m.updated_at
FROM visible_messages m WHERE m.id = ? AND m.conversation_id = ?`, actor, actor, hit.MessageId, conversation.ID).Scan(&rows).Error
		if err != nil {
			return err
		}
		if len(rows) != 1 {
			return searchFailure(http.StatusNotFound, "original message is no longer readable", nil)
		}
		row := rows[0]
		role := model.MessageRole_MESSAGE_ROLE_ASSISTANT
		if row.Role == "user" {
			role = model.MessageRole_MESSAGE_ROLE_USER
		}
		if row.TurnID != hit.TurnId || row.MessageSeq != hit.MessageSeq || role != hit.Role || row.messageRevision() != hit.MessageRevision {
			return searchFailure(http.StatusConflict, "original message changed; refresh search", nil)
		}
		current.MessageId, current.TurnId, current.MessageSeq, current.Role = row.ID, row.TurnID, row.MessageSeq, role
		current.MessageRevision = row.messageRevision()
		current.Snippet = agentSearchSnippet(row.Content, "")
		current.CreatedAt = timestamppb.New(row.CreatedAt)
		return nil
	})
	return result, err
}
