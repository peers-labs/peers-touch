package service

import (
	"context"
	"fmt"
	"testing"

	search "github.com/peers-labs/peers-touch/station/app/model/search"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
)

func TestAgentSearchContributorFilteredPagingHydrationAndOriginalOpen(t *testing.T) {
	db, service, actor := conversationCommandFixture(t)
	ctx := context.Background()
	db.Create(&persistence.Conversation{ID: "archive", AgentID: "original-agent", ActorPTID: actor,
		Title: "needle archived", Status: "archived", Version: 1})
	db.Create(&persistence.Conversation{ID: "other", AgentID: "original-agent", ActorPTID: actor,
		Title: "needle other", Status: "active", Version: 1})
	content := "needle original"
	for index := 1; index <= 121; index++ {
		db.Create(&persistence.AgentMessage{ID: fmt.Sprintf("m-%03d", index), ConversationID: "archive",
			Role: "assistant", Seq: int64(index), Content: &content, Status: "completed"})
	}
	input := &search.QueryIntent{Text: "needle", Limit: 100,
		Kinds:  []search.SearchKind{search.SearchKind_SEARCH_KIND_MESSAGE},
		Scopes: []search.SearchScope{search.SearchScope_SEARCH_SCOPE_STATION}, ConversationId: "archive"}
	page, err := service.QuerySearchSource(ctx, actor, input)
	if err != nil || len(page.Candidates) != 100 || page.NextCursor == "" {
		t.Fatalf("original scoped page: %v %v", page, err)
	}
	if page.Cache.ReadValidity.ReadScope != AgentSearchReadScope(actor) || !page.Cache.NoStore ||
		!page.Cache.ReadValidity.OwnerCheckRequired || page.Cache.ReadValidity.LeaseUntilUnixMs != 0 ||
		page.Cache.SourceRevision == "" || page.Cache.ReadValidity.PolicyRevision == "" {
		t.Fatal("original observation granted a lease")
	}
	batch := &search.HydrationRequest{}
	for index, item := range page.Candidates {
		if item.SourceRank != float64(index+1) || item.Resource.ConversationId != "archive" {
			t.Fatal("lost original ordinal or conversation filter")
		}
		batch.Items = append(batch.Items, &search.HydrationItem{ItemId: fmt.Sprint(index),
			Resource: item.Resource, Fields: []search.ProjectionField{search.ProjectionField_PROJECTION_FIELD_RESULT}})
	}
	reply, err := service.HydrateSearchSource(ctx, actor, batch)
	if err != nil || len(reply.Outcomes) != 100 {
		t.Fatalf("original bounded hydration: %v %v", reply, err)
	}
	for _, outcome := range reply.Outcomes {
		projected := outcome.GetChanged()
		if projected == nil || projected.Result.Snippet != content || !projected.Cache.NoStore ||
			!proto.Equal(projected.Cache, reply.Outcomes[0].GetChanged().Cache) ||
			projected.Cache.SourceRevision == "" || projected.Cache.ReadValidity.PolicyRevision == "" {
			t.Fatal("original resource was not hydrated")
		}
	}
	original := page.Candidates[99].Resource
	resolved, err := service.ResolveSearchResource(ctx, actor, original)
	if err != nil || resolved.Hit.MessageId != original.Id || resolved.Hit.MessageSeq != 100 ||
		resolved.Conversation.Status != "archived" {
		t.Fatalf("original exact target: %v %v", resolved, err)
	}
	input.Cursor = page.NextCursor
	next, err := service.QuerySearchSource(ctx, actor, input)
	if err != nil || len(next.Candidates) != 21 || next.NextCursor != "" {
		t.Fatalf("original continuation: %v %v", next, err)
	}
	input.ConversationId = "other"
	if _, err := service.QuerySearchSource(ctx, actor, input); err == nil {
		t.Fatal("changed filter reused cursor")
	}
	input.ConversationId = "archive"
	input.Kinds = []search.SearchKind{search.SearchKind_SEARCH_KIND_CONVERSATION}
	if _, err := service.QuerySearchSource(ctx, actor, input); err == nil {
		t.Fatal("changed kind reused cursor")
	}
	if _, err := service.ResolveSearchResource(ctx, "ptid:bob", original); err == nil {
		t.Fatal("foreign actor opened original history")
	}
	bad := proto.Clone(original).(*search.ResourceRef)
	bad.AuthorityNamespace = "agent:foreign-agent"
	if _, err := service.ResolveSearchResource(ctx, actor, bad); err == nil {
		t.Fatal("substituted Agent namespace opened")
	}
	bad = proto.Clone(original).(*search.ResourceRef)
	bad.Anchor.Id = "substituted"
	if _, err := service.ResolveSearchResource(ctx, actor, bad); err == nil {
		t.Fatal("substituted message anchor opened")
	}
	bad = proto.Clone(original).(*search.ResourceRef)
	bad.ContentRevision = original.ContentRevision[:65] + "101"
	if _, err := service.ResolveSearchResource(ctx, actor, bad); err == nil {
		t.Fatal("substituted original sequence opened")
	}
	db.Model(&persistence.AgentMessage{}).Where("id = ?", original.Id).Update("content", "changed needle")
	if _, err := service.ResolveSearchResource(ctx, actor, original); err == nil {
		t.Fatal("changed content opened under old reference")
	}
	unavailable, err := service.HydrateSearchSource(ctx, actor, &search.HydrationRequest{Items: []*search.HydrationItem{batch.Items[99]}})
	if err != nil || unavailable.Outcomes[0].GetUnavailable() == nil {
		t.Fatalf("stale resource was not suppressed: %v %v", unavailable, err)
	}
}

func TestAgentSearchContributorDefinitionConversationAndBounds(t *testing.T) {
	db, service, actor := conversationCommandFixture(t)
	ctx := context.Background()
	db.Model(&persistence.Agent{}).Where("id = ?", "original-agent").Update("name", "needle agent")
	db.Create(&persistence.Conversation{ID: "named", AgentID: "original-agent", ActorPTID: actor,
		Title: "needle title", Status: "active", Version: 1})
	page, err := service.QuerySearchSource(ctx, actor, &search.QueryIntent{Text: "needle", Limit: 10,
		Scopes: []search.SearchScope{search.SearchScope_SEARCH_SCOPE_STATION}})
	if err != nil || len(page.Candidates) != 2 {
		t.Fatalf("definition/title query: %v %v", page, err)
	}
	for _, candidate := range page.Candidates {
		target, err := service.ResolveSearchSource(ctx, actor, &search.ResolveRequest{
			Resource: candidate.Resource, SourceId: AgentSearchSource})
		if err != nil || target.ResolverBinding != AgentSearchResolver || !proto.Equal(target.Resource, candidate.Resource) {
			t.Fatalf("source-bound original open: %v %v", target, err)
		}
	}
	for _, input := range []*search.QueryIntent{
		{Text: "needle", Suggestions: true}, {Text: "needle", AttachmentNamesOnly: true},
		{Text: "needle", Scopes: []search.SearchScope{search.SearchScope_SEARCH_SCOPE_DEVICE}},
		{Text: "needle", Scopes: []search.SearchScope{search.SearchScope_SEARCH_SCOPE_STATION},
			Kinds: []search.SearchKind{search.SearchKind_SEARCH_KIND_SOCIAL_POST}},
	} {
		if _, err := service.QuerySearchSource(ctx, actor, input); err == nil {
			t.Fatal("unsupported source request became complete empty coverage")
		}
	}
	if _, err := service.HydrateSearchSource(ctx, "", &search.HydrationRequest{}); err == nil {
		t.Fatal("anonymous empty batch was accepted")
	}
	if _, err := service.SearchHistory(ctx, actor, &model.SearchAgentHistoryRequest{Query: "needle",
		Kinds: []model.AgentSearchKind{0}}); err == nil {
		t.Fatal("invalid original kind was accepted")
	}
}
