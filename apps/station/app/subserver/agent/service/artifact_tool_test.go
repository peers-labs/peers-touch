package service

import (
	"context"
	"strings"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
)

func testPrincipal() ArtifactPrincipal {
	return ArtifactPrincipal{ActorID: "actor-1", AgentID: "agent-1", ConversationID: "conv-1"}
}

func TestArtifactServiceCreateSuccess(t *testing.T) {
	svc := NewArtifactService(NewMemoryArtifactStore())
	out, err := svc.Create(context.Background(), testPrincipal(), artifactCreateArgs{
		Title: "Demo",
		Files: map[string]string{
			"index.html": "<h1>hi</h1>",
			"app.js":     "console" + ".log(1)",
		},
	})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	if !strings.HasPrefix(out.ID, "art_") {
		t.Fatalf("bad id %q", out.ID)
	}
	if out.Entry != "index.html" || len(out.Files) != 2 {
		t.Fatalf("bad manifest: %+v", out)
	}
	got, err := svc.store.GetForActor(context.Background(), out.ID, "actor-1")
	if err != nil || got.Title != "Demo" {
		t.Fatalf("store get: %v %+v", err, got)
	}
	// Actor isolation.
	if _, err := svc.store.GetForActor(context.Background(), out.ID, "actor-2"); err == nil {
		t.Fatal("artifact must not be readable by another actor")
	}
}

func TestArtifactServiceRejectsUnsafePathsAndBounds(t *testing.T) {
	svc := NewArtifactService(NewMemoryArtifactStore())
	bad := []artifactCreateArgs{
		{Files: map[string]string{"../etc/passwd": "x"}},
		{Files: map[string]string{"/abs/index.html": "x"}},
		{Entry: "missing.html", Files: map[string]string{"index.html": "x"}},
		{Files: map[string]string{"a": "x\x00y"}},
	}
	for i, args := range bad {
		if _, err := svc.Create(context.Background(), testPrincipal(), args); err == nil {
			t.Fatalf("case %d should fail", i)
		}
	}
}

func TestArtifactToolDispatch(t *testing.T) {
	registry := NewToolRegistryService(nil, nil)
	RegisterArtifactTool(registry, NewArtifactService(NewMemoryArtifactStore()))
	meta := todoTestMeta()
	meta.ActorID = "actor-dispatch"
	res := registry.Dispatch(context.Background(), meta, "artifact_create",
		`{"title":"T","files":{"index.html":"<p>ok</p>"}}`)
	if res.IsError {
		t.Fatalf("artifact_create failed: %s", res.Content)
	}
	if !strings.Contains(res.Content, "artifact_id") {
		t.Fatalf("unexpected result %s", res.Content)
	}
}

func TestGORMArtifactStoreRoundTripAndActorScope(t *testing.T) {
	db := openAdmissionTestDB(t, "artifact_store")
	if err := db.AutoMigrate(&persistence.ToolArtifact{}); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	store := NewGORMArtifactStore(db)
	svc := NewArtifactService(store)
	out, err := svc.Create(context.Background(), ArtifactPrincipal{
		ActorID: "actor-gorm", AgentID: "a", ConversationID: "c",
	}, artifactCreateArgs{
		Title: "GORM",
		Files: map[string]string{"index.html": "<p>persisted</p>"},
	})
	if err != nil {
		t.Fatalf("create via gorm store: %v", err)
	}
	got, err := store.GetForActor(context.Background(), out.ID, "actor-gorm")
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	if len(got.Files) != 1 || got.Files[0].Content != "<p>persisted</p>" {
		t.Fatalf("files not round-tripped: %+v", got.Files)
	}
	if _, err := store.GetForActor(context.Background(), out.ID, "intruder"); err == nil {
		t.Fatal("gorm store must enforce actor scope")
	}
}
