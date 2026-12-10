package service

import (
	"context"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
)

// TestGORMArtifactStorePostgres verifies the durable artifact bundle store on
// a real PostgreSQL. It reuses the terminal fixture's private schema and never
// touches the shared Station database. Skips without NCP_AGENT_POSTGRES_DSN.
func TestGORMArtifactStorePostgres(t *testing.T) {
	db := openTerminalPostgres(t)
	if err := db.AutoMigrate(&persistence.ToolArtifact{}); err != nil {
		t.Fatalf("migrate tool_artifact on postgres: %v", err)
	}
	store := NewGORMArtifactStore(db)
	svc := NewArtifactService(store)

	out, err := svc.Create(context.Background(), ArtifactPrincipal{
		ActorID: "pg-actor", AgentID: "pg-agent", ConversationID: "pg-conv",
	}, artifactCreateArgs{
		Title: "PG Bundle",
		Files: map[string]string{"index.html": "<p>postgres</p>", "a.json": `{"ok":true}`},
	})
	if err != nil {
		t.Fatalf("create on postgres: %v", err)
	}
	got, err := store.GetForActor(context.Background(), out.ID, "pg-actor")
	if err != nil {
		t.Fatalf("get on postgres: %v", err)
	}
	if got.Title != "PG Bundle" || len(got.Files) != 2 {
		t.Fatalf("unexpected round trip: %+v", got)
	}
	if _, err := store.GetForActor(context.Background(), out.ID, "other-actor"); err == nil {
		t.Fatal("postgres store must enforce actor scope")
	}
}
