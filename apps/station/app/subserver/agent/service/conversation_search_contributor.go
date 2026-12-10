package service

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	search "github.com/peers-labs/peers-touch/station/app/model/search"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

const AgentSearchSource = "station.agent"
const AgentSearchBinding = "agent.station.read"
const AgentSearchResolver = "agent.station.open"

func AgentSearchReadScope(actor string) string {
	sum := sha256.Sum256([]byte(actor))
	return AgentSearchSource + ":actor:" + hex.EncodeToString(sum[:])
}

func agentSearchMetadata(actor string, observed proto.Message) *search.CacheMetadata {
	// These hashes describe this original authorized observation. They are not
	// a monotonic watermark or a read lease; every later read checks the Owner.
	bytes, _ := proto.MarshalOptions{Deterministic: true}.Marshal(observed)
	content := sha256.Sum256(bytes)
	policy := sha256.Sum256(append([]byte(actor+"\x00"), bytes...))
	return &search.CacheMetadata{NoStore: true, SourceRevision: "agent-observation:" + hex.EncodeToString(content[:]), ReadValidity: &search.ReadValidity{
		ReadScope: AgentSearchReadScope(actor), PolicyRevision: "agent-authorized-observation:" + hex.EncodeToString(policy[:]), OwnerCheckRequired: true,
	}}
}

// The contributor is an adapter of the original Conversation owner. It creates
// neither an index nor a read lease, and no content reference carries navigation.
func (s *ConversationService) QuerySearchSource(ctx context.Context, actor string, input *search.QueryIntent) (*search.SourcePage, error) {
	if input == nil || input.Suggestions || input.AttachmentNamesOnly || len(input.Scopes) != 1 ||
		input.Scopes[0] != search.SearchScope_SEARCH_SCOPE_STATION {
		return nil, searchFailure(http.StatusUnprocessableEntity, "unsupported Agent search read", nil)
	}
	request := &model.SearchAgentHistoryRequest{Query: input.Text, Cursor: input.Cursor,
		Limit: input.Limit, ConversationId: input.ConversationId}
	for _, kind := range input.Kinds {
		switch kind {
		case search.SearchKind_SEARCH_KIND_AGENT:
			request.Kinds = append(request.Kinds, model.AgentSearchKind_AGENT_SEARCH_KIND_AGENT)
		case search.SearchKind_SEARCH_KIND_CONVERSATION:
			request.Kinds = append(request.Kinds, model.AgentSearchKind_AGENT_SEARCH_KIND_CONVERSATION)
		case search.SearchKind_SEARCH_KIND_MESSAGE:
			request.Kinds = append(request.Kinds, model.AgentSearchKind_AGENT_SEARCH_KIND_MESSAGE)
		default:
			return nil, searchFailure(http.StatusBadRequest, "kind is outside Agent search", nil)
		}
	}
	found, err := s.SearchHistory(ctx, actor, request)
	if err != nil {
		return nil, err
	}
	page := &search.SourcePage{NextCursor: found.NextCursor, Cache: agentSearchMetadata(actor, found),
		ExpiresAtUnixMs: time.Now().Add(time.Minute).UnixMilli(),
		Coverage: &search.SourceCoverage{SourceId: AgentSearchSource,
			State: search.SourceState_SOURCE_STATE_READY, Extent: search.CoverageExtent_COVERAGE_EXTENT_DECLARED_SCOPE}}
	for index, hit := range found.Hits {
		page.Candidates = append(page.Candidates, &search.SourceCandidate{
			Resource: agentSearchResource(hit), SourceRank: float64(index + 1),
		})
	}
	return page, nil
}

func agentSearchResource(hit *model.AgentSearchHit) *search.ResourceRef {
	ref := &search.ResourceRef{AuthorityNamespace: "agent:" + hit.AgentId}
	switch hit.Kind {
	case model.AgentSearchKind_AGENT_SEARCH_KIND_AGENT:
		ref.Kind, ref.Id = "agent", hit.AgentId
		ref.ContentRevision = strconv.FormatUint(hit.AgentVersion, 10)
	case model.AgentSearchKind_AGENT_SEARCH_KIND_CONVERSATION:
		ref.Kind, ref.Id, ref.ConversationId = "conversation", hit.ConversationId, hit.ConversationId
		ref.ContentRevision = strconv.FormatUint(hit.ConversationVersion, 10)
	case model.AgentSearchKind_AGENT_SEARCH_KIND_MESSAGE:
		ref.Kind, ref.Id, ref.ConversationId, ref.MessageId = "message", hit.MessageId, hit.ConversationId, hit.MessageId
		// The opaque source revision binds its original sequence as well as
		// the content hash. The owner-resolved opener can fetch one exact
		// history window without scanning preceding pages.
		ref.ContentRevision = hit.MessageRevision + ":" + strconv.FormatInt(hit.MessageSeq, 10)
		ref.Anchor = &search.ResourceAnchor{Kind: "message", Id: hit.MessageId}
	}
	return ref
}

// Convert a canonical reference back to the original locator, then use the same
// locked access/branch/revision checks as Mobile. Current rows supply identity,
// never a replacement revision for the reference that was actually issued.
func (s *ConversationService) ResolveSearchResource(ctx context.Context, actor string, ref *search.ResourceRef) (*model.ResolveAgentSearchHitResponse, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	return s.resolveSearchResourceDB(ctx, actor, ref, db)
}

func (s *ConversationService) resolveSearchResourceDB(ctx context.Context, actor string, ref *search.ResourceRef, db *gorm.DB) (*model.ResolveAgentSearchHitResponse, error) {
	if strings.TrimSpace(actor) == "" {
		return nil, searchFailure(http.StatusUnauthorized, "authenticated actor is required", nil)
	}
	if ref == nil || !strings.HasPrefix(ref.AuthorityNamespace, "agent:") || ref.Id == "" ||
		len(ref.Id) > 36 || len(ref.ConversationId) > 36 || ref.TargetPage != "" || ref.Parent != nil {
		return nil, searchFailure(http.StatusBadRequest, "canonical Agent reference is required", nil)
	}
	agentID := strings.TrimPrefix(ref.AuthorityNamespace, "agent:")
	if agentID == "" || len(agentID) > 36 {
		return nil, searchFailure(http.StatusBadRequest, "invalid original Agent identity", nil)
	}
	hit := &model.AgentSearchHit{AgentId: agentID}
	switch ref.Kind {
	case "agent", "conversation":
		version, err := strconv.ParseUint(ref.ContentRevision, 10, 64)
		if err != nil || version == 0 {
			return nil, searchFailure(http.StatusBadRequest, "original version is required", nil)
		}
		if ref.Kind == "agent" {
			hit.Kind, hit.AgentVersion = model.AgentSearchKind_AGENT_SEARCH_KIND_AGENT, version
		} else {
			hit.Kind, hit.ConversationId, hit.ConversationVersion = model.AgentSearchKind_AGENT_SEARCH_KIND_CONVERSATION, ref.Id, version
		}
	case "message":
		hash, sequence, ok := strings.Cut(ref.ContentRevision, ":")
		seq, sequenceErr := strconv.ParseInt(sequence, 10, 64)
		if !ok || len(hash) != 64 || sequenceErr != nil || seq < 1 {
			return nil, searchFailure(http.StatusBadRequest, "original message revision is required", nil)
		}
		var rows []agentSearchRow
		err := db.WithContext(ctx).Raw(agentSearchScopeSQL+`
SELECT m.id, m.conversation_id, COALESCE(m.turn_id, '') AS turn_id,
 m.seq AS message_seq, m.role
FROM visible_messages m JOIN owned_conversations c ON c.id = m.conversation_id
WHERE m.id = ? AND m.conversation_id = ? AND c.agent_id = ?`,
			actor, actor, ref.Id, ref.ConversationId, agentID).Scan(&rows).Error
		if err != nil {
			return nil, err
		}
		if len(rows) != 1 {
			return nil, searchFailure(http.StatusNotFound, "original message is unavailable", gorm.ErrRecordNotFound)
		}
		row := rows[0]
		hit.Kind, hit.ConversationId, hit.MessageId = model.AgentSearchKind_AGENT_SEARCH_KIND_MESSAGE, row.ConversationID, row.ID
		hit.TurnId, hit.MessageSeq, hit.MessageRevision = row.TurnID, row.MessageSeq, hash
		hit.Role = model.MessageRole_MESSAGE_ROLE_ASSISTANT
		if row.Role == "user" {
			hit.Role = model.MessageRole_MESSAGE_ROLE_USER
		}
	default:
		return nil, searchFailure(http.StatusBadRequest, "kind is outside Agent search", nil)
	}
	if !proto.Equal(ref, agentSearchResource(hit)) {
		return nil, searchFailure(http.StatusBadRequest, "substituted original Agent reference", nil)
	}
	return s.resolveSearchHitDB(ctx, actor, &model.ResolveAgentSearchHitRequest{Hit: hit}, db)
}

func (s *ConversationService) HydrateSearchSource(ctx context.Context, actor string, input *search.HydrationRequest) (*search.HydrationReply, error) {
	if strings.TrimSpace(actor) == "" {
		return nil, searchFailure(http.StatusUnauthorized, "authenticated actor is required", nil)
	}
	if input == nil || len(input.Items) > 100 {
		return nil, searchFailure(http.StatusBadRequest, "Agent hydration bounds exceeded", nil)
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var reply *search.HydrationReply
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var readErr error
		reply, readErr = s.hydrateSearchSourceDB(ctx, actor, input, tx)
		return readErr
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead})
	return reply, err
}

func (s *ConversationService) hydrateSearchSourceDB(ctx context.Context, actor string, input *search.HydrationRequest, db *gorm.DB) (*search.HydrationReply, error) {
	reply := &search.HydrationReply{}
	seen := map[string]bool{}
	for _, item := range input.Items {
		if item == nil || item.ItemId == "" || seen[item.ItemId] || len(item.Fields) != 1 ||
			item.Fields[0] != search.ProjectionField_PROJECTION_FIELD_RESULT {
			return nil, searchFailure(http.StatusBadRequest, "invalid Agent hydration batch", nil)
		}
		seen[item.ItemId] = true
		original, err := s.resolveSearchResourceDB(ctx, actor, item.Resource, db)
		outcome := &search.HydrationOutcome{ItemId: item.ItemId}
		if err != nil {
			var failure *errcode.BizError
			if errors.As(err, &failure) && (failure.HTTPStatus == http.StatusNotFound || failure.HTTPStatus == http.StatusConflict) {
				outcome.Outcome = &search.HydrationOutcome_Unavailable{Unavailable: &search.UnavailableResource{}}
				reply.Outcomes = append(reply.Outcomes, outcome)
				continue
			}
			return nil, err
		}
		hit := original.Hit
		result := &search.ResultItem{Resource: item.Resource, SourceId: AgentSearchSource,
			Zone: search.SearchZone_SEARCH_ZONE_STATION, Title: hit.AgentName,
			ConversationTitle: hit.ConversationTitle, Snippet: hit.Snippet}
		switch hit.Kind {
		case model.AgentSearchKind_AGENT_SEARCH_KIND_AGENT:
			result.Kind = search.SearchKind_SEARCH_KIND_AGENT
			result.Snippet = agentSearchSnippet(original.Agent.Description, "")
			result.CreatedAtUnixMs = original.Agent.CreatedAt.AsTime().UnixMilli()
		case model.AgentSearchKind_AGENT_SEARCH_KIND_CONVERSATION:
			result.Kind, result.Title = search.SearchKind_SEARCH_KIND_CONVERSATION, hit.ConversationTitle
			result.CreatedAtUnixMs = original.Conversation.CreatedAt.AsTime().UnixMilli()
		case model.AgentSearchKind_AGENT_SEARCH_KIND_MESSAGE:
			result.Kind = search.SearchKind_SEARCH_KIND_MESSAGE
			result.CreatedAtUnixMs = hit.CreatedAt.AsTime().UnixMilli()
		}
		outcome.Outcome = &search.HydrationOutcome_Changed{Changed: &search.AuthorizedProjection{
			Result: result, Fields: item.Fields}}
		reply.Outcomes = append(reply.Outcomes, outcome)
	}
	metadata := agentSearchMetadata(actor, reply)
	for _, outcome := range reply.Outcomes {
		if changed := outcome.GetChanged(); changed != nil {
			changed.Cache = proto.Clone(metadata).(*search.CacheMetadata)
		}
	}
	return reply, nil
}

func (s *ConversationService) ResolveSearchSource(ctx context.Context, actor string, input *search.ResolveRequest) (*search.ResolvedResource, error) {
	if input == nil || input.SourceId != AgentSearchSource {
		return nil, searchFailure(http.StatusBadRequest, "original Agent source is required", nil)
	}
	original, err := s.ResolveSearchResource(ctx, actor, input.Resource)
	if err != nil {
		return nil, err
	}
	return &search.ResolvedResource{Resource: input.Resource, ResolverBinding: AgentSearchResolver, Cache: agentSearchMetadata(actor, original)}, nil
}
