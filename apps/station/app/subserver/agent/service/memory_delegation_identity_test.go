package service

import (
	"context"
	"errors"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
)

func TestResolveMemoryReadAgentIDDelegatedFallback(t *testing.T) {
	db := openConversationAuthorityDB(t, "memory_delegation_identity")
	if err := db.AutoMigrate(&persistence.Agent{}); err != nil {
		t.Fatalf("migrate agents: %v", err)
	}
	const owner = "ptid:owner"
	if err := db.Create(&persistence.Agent{ID: "agent-1", Name: "Peer", OwnerActorPTID: owner}).Error; err != nil {
		t.Fatalf("seed agent: %v", err)
	}

	ctx := context.Background()
	meta := &domain.ToolCallMeta{ActorID: owner, AgentID: "agent-1"}

	// Hallucinated product name falls back to the verified metadata agent.
	got, err := resolveMemoryReadAgentID(ctx, db, meta, "peer")
	if err != nil {
		t.Fatalf("fallback should succeed, got %v", err)
	}
	if got != "agent-1" {
		t.Fatalf("resolved=%q want agent-1", got)
	}

	// Explicit valid id is honored.
	got, err = resolveMemoryReadAgentID(ctx, db, meta, "agent-1")
	if err != nil || got != "agent-1" {
		t.Fatalf("explicit id: got %q err=%v", got, err)
	}

	// No usable metadata agent -> original not-found error surfaces.
	if _, err := resolveMemoryReadAgentID(ctx, db, &domain.ToolCallMeta{ActorID: owner}, "peer"); err == nil {
		t.Fatal("expected not-found error without metadata agent")
	}

	// A metadata agent owned by another actor must never retarget the read.
	other := &domain.ToolCallMeta{ActorID: owner, AgentID: "agent-other"}
	if err := db.Create(&persistence.Agent{ID: "agent-other", Name: "Other", OwnerActorPTID: "ptid:other"}).Error; err != nil {
		t.Fatalf("seed other agent: %v", err)
	}
	_, err = resolveMemoryReadAgentID(ctx, db, other, "peer")
	var bizErr *errcode.BizError
	if !errors.As(err, &bizErr) || bizErr.Code != errcode.AgentNotFound {
		t.Fatalf("cross-actor fallback must keep original AgentNotFound, got %v", err)
	}
}
