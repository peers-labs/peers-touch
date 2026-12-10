package service

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
)

func TestAgentHistorySearchCompleteScopedPagingAndExactResolve(t *testing.T) {
	db, service, actor := conversationCommandFixture(t)
	ctx := context.Background()
	db.Create(&persistence.Agent{ID: "shared", Name: "needle Agent", OwnerActorPTID: "ptid:bob", Visibility: "workspace", Version: 1})
	db.Create(&persistence.Agent{ID: "private", Name: "needle private", OwnerActorPTID: "ptid:bob", Visibility: "private", Version: 1})
	now := time.Date(2026, 12, 7, 1, 2, 3, 0, time.UTC)
	for _, c := range []persistence.Conversation{
		{ID: "archive", AgentID: "original-agent", ActorPTID: actor, Title: "needle archived", Status: "archived", Version: 1},
		{ID: "shared-topic", AgentID: "shared", ActorPTID: actor, Title: "Shared", Status: "active", Version: 1},
		{ID: "foreign", AgentID: "shared", ActorPTID: "ptid:bob", Title: "needle foreign", Status: "active", Version: 1},
		{ID: "private-topic", AgentID: "private", ActorPTID: actor, Title: "needle private", Status: "active", Version: 1},
		{ID: "deleted", AgentID: "original-agent", ActorPTID: actor, Title: "needle deleted", Status: "deleted", Version: 1},
	} {
		c.CreatedAt, c.UpdatedAt = now, now
		if err := db.Create(&c).Error; err != nil {
			t.Fatal(err)
		}
	}
	for seq := 1; seq <= 143; seq++ {
		conversation := "archive"
		role := "user"
		if seq%2 == 0 {
			conversation, role = "shared-topic", "assistant"
		}
		text := "早期 needle " + strings.Repeat("原", 300)
		turn := fmt.Sprintf("turn-%d", seq)
		message := persistence.AgentMessage{ID: fmt.Sprintf("message-%03d", seq), ConversationID: conversation,
			TurnID: &turn, Seq: int64(seq), Role: role, Content: &text, Status: "completed", CreatedAt: now, UpdatedAt: now}
		if err := db.Create(&message).Error; err != nil {
			t.Fatal(err)
		}
	}
	for index, conversation := range []string{"archive", "foreign", "private-topic", "deleted"} {
		text := "needle excluded"
		role := "user"
		if index == 0 {
			role = "tool"
		}
		db.Create(&persistence.AgentMessage{ID: fmt.Sprintf("excluded-%d", index), ConversationID: conversation,
			Role: role, Seq: 200, Content: &text, Status: "completed", CreatedAt: now, UpdatedAt: now})
	}
	var hits []*model.AgentSearchHit
	cursor := ""
	seen := map[string]bool{}
	for page := 0; ; page++ {
		response, err := service.SearchHistory(ctx, actor, &model.SearchAgentHistoryRequest{Query: "needle", Cursor: cursor, Limit: 17})
		if err != nil {
			t.Fatal(err)
		}
		for _, hit := range response.Hits {
			key := fmt.Sprintf("%d:%s:%s", hit.Kind, hit.ConversationId, hit.MessageId)
			if seen[key] || utf8.RuneCountInString(hit.Snippet) > 256 || strings.Contains(hit.Snippet, "excluded") {
				t.Fatalf("invalid duplicate/private/unbounded hit: %v", hit)
			}
			seen[key] = true
			hits = append(hits, hit)
		}
		if !response.HasMore {
			if response.NextCursor != "" {
				t.Fatal("terminal page retained a cursor")
			}
			break
		}
		if page > 20 || response.NextCursor == cursor || len(response.Hits) != 17 {
			t.Fatal("nonadvancing paging")
		}
		if _, err := service.SearchHistory(ctx, "ptid:bob", &model.SearchAgentHistoryRequest{Query: "needle", Cursor: response.NextCursor}); err == nil {
			t.Fatal("foreign actor reused cursor")
		}
		if _, err := service.SearchHistory(ctx, actor, &model.SearchAgentHistoryRequest{Query: "other", Cursor: response.NextCursor}); err == nil {
			t.Fatal("changed query reused cursor")
		}
		cursor = response.NextCursor
	}
	if len(hits) != 145 {
		t.Fatalf("expected 1 Agent, 1 archived title and all 143 original messages, got %d", len(hits))
	}
	hit := hits[len(hits)-1]
	request := &model.ResolveAgentSearchHitRequest{Hit: hit}
	resolved, err := service.ResolveSearchHit(ctx, actor, request)
	if err != nil || resolved.Hit.MessageId != hit.MessageId || resolved.Hit.MessageSeq != hit.MessageSeq ||
		resolved.Conversation.ConversationId != hit.ConversationId {
		t.Fatalf("original locator did not resolve: %v %v", resolved, err)
	}
	if _, err := service.ResolveSearchHit(ctx, "ptid:bob", request); err == nil {
		t.Fatal("foreign actor opened history")
	}
	wrong := proto.Clone(request).(*model.ResolveAgentSearchHitRequest)
	wrong.Hit.TurnId = "other"
	if _, err := service.ResolveSearchHit(ctx, actor, wrong); err == nil {
		t.Fatal("substituted Turn locator opened")
	}
	db.Model(&persistence.AgentMessage{}).Where("id = ?", hit.MessageId).Update("content", "changed needle")
	if _, err := service.ResolveSearchHit(ctx, actor, request); err == nil {
		t.Fatal("changed message opened under stale revision")
	}
	db.Model(&persistence.Conversation{}).Where("id = ?", hit.ConversationId).Update("status", "deleted")
	if _, err := service.ResolveSearchHit(ctx, actor, request); err == nil {
		t.Fatal("deleted conversation opened")
	}
}

func TestAgentHistorySearchLiteralBoundsAndOriginalBranch(t *testing.T) {
	db, service, actor := conversationCommandFixture(t)
	ctx := context.Background()
	db.Create(&persistence.Conversation{ID: "branch", AgentID: "original-agent", ActorPTID: actor,
		Title: "100%_!", Status: "active", Version: 1, ActiveBranchMessageID: "selected"})
	root := "root"
	text := "100%_! original"
	for index, id := range []string{"root", "selected", "sibling"} {
		message := persistence.AgentMessage{ID: id, ConversationID: "branch", Role: "user", Seq: int64(index + 1),
			Content: &text, Status: "completed"}
		if index > 0 {
			message.ParentMessageID = &root
		}
		db.Create(&message)
	}
	response, err := service.SearchHistory(ctx, actor, &model.SearchAgentHistoryRequest{Query: "%_!"})
	if err != nil || len(response.Hits) != 3 {
		t.Fatalf("literal/branch search: %v %v", response, err)
	}
	for _, hit := range response.Hits {
		if hit.MessageId == "sibling" {
			t.Fatal("search issued unselected branch")
		}
	}
	hit := response.Hits[len(response.Hits)-1]
	db.Model(&persistence.Conversation{}).Where("id = ?", "branch").Update("active_branch_message_id", "sibling")
	if _, err := service.ResolveSearchHit(ctx, actor, &model.ResolveAgentSearchHitRequest{Hit: hit}); err == nil {
		t.Fatal("retired branch opened")
	}
	for _, request := range []*model.SearchAgentHistoryRequest{
		{}, {Query: strings.Repeat("中", 129)}, {Query: "x", Limit: 101}, {Query: "x", Cursor: "invalid"},
	} {
		if _, err := service.SearchHistory(ctx, actor, request); err == nil {
			t.Fatal("invalid bounds accepted")
		}
	}
	if _, err := service.SearchHistory(ctx, "", &model.SearchAgentHistoryRequest{Query: "x"}); err == nil {
		t.Fatal("anonymous search accepted")
	}
}
