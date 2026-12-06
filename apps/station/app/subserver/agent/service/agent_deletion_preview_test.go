package service

import (
	"context"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"gorm.io/gorm"
)

func migrateDeletionPreviewTestDB(t *testing.T, db *gorm.DB) {
	t.Helper()
	if err := persistence.MigrateEvaluationAggregate(db); err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(
		&persistence.Agent{}, &persistence.AgentCapabilityBinding{},
		&persistence.AgentKnowledgeBinding{}, &persistence.AgentWorkspace{},
		&persistence.AgentWorkspaceFile{}, &persistence.ExternalRuntimeResetCommand{},
		&persistence.TaskRun{}, &persistence.LogicalArtifact{}, &persistence.ArtifactVersion{},
		&persistence.ArtifactVersionBody{}, &persistence.ArtifactFeedback{},
		&persistence.ArtifactCheck{}, &persistence.ArtifactAcceptance{},
	); err != nil {
		t.Fatal(err)
	}
}

func TestAgentDeletionPreviewRevalidatesBeforeAndAfterCleanup(t *testing.T) {
	db := openExternalRuntimeServiceDB(t, "deletion-preview-boundaries")
	injectOrchestrationServiceTestStore(t, db)
	migrateDeletionPreviewTestDB(t, db)
	agent := seedAgentServiceTestAgent(t, db)
	seedExternalRuntimeConversation(t, db, "preview-topic", "preview-session", 1, 3)
	ctx := context.Background()
	deletion := NewAgentService()
	calls := 0
	manager := &externalRuntimeManagerStub{available: true}
	manager.cleanup = func(_ context.Context, _ externalruntime.CleanupRequest) error {
		calls++
		return db.Create(&persistence.AgentKnowledgeBinding{
			ID: "new-reference", AgentID: agent.ID, ResourceID: "new-knowledge",
		}).Error
	}
	deletion.SetConversationDeletion(NewConversationService(), NewExternalRuntimeService(db, manager, nil, nil))
	preview, err := deletion.PreviewAgentDeletion(ctx, agent.OwnerActorPTID, agent.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := deletion.PreviewAgentDeletion(ctx, "another-account", agent.ID); err == nil {
		t.Fatal("foreign account obtained deletion impact")
	}
	if len(preview.PendingSessionIds) != 1 || len(preview.Removed) != 3 {
		t.Fatalf("preview lost actual scope: %+v", preview)
	}
	if err := deletion.DeleteAgent(ctx, agent.OwnerActorPTID, agent.ID, "stale-hash"); err == nil || calls != 0 {
		t.Fatalf("stale scope reached cleanup: calls=%d err=%v", calls, err)
	}
	if err := deletion.DeleteAgent(ctx, agent.OwnerActorPTID, agent.ID, preview.ScopeHash); err == nil || calls != 1 {
		t.Fatalf("changed scope committed after cleanup: calls=%d err=%v", calls, err)
	}
	updated, err := deletion.PreviewAgentDeletion(ctx, agent.OwnerActorPTID, agent.ID)
	if err != nil {
		t.Fatal(err)
	}
	if updated.ScopeHash == preview.ScopeHash || len(updated.CleanedSessionIds) != 1 {
		t.Fatalf("scope or completed cleanup was not read back: %+v", updated)
	}
	if err := deletion.DeleteAgent(ctx, agent.OwnerActorPTID, agent.ID, updated.ScopeHash); err != nil || calls != 1 {
		t.Fatalf("retry repeated completed cleanup: calls=%d err=%v", calls, err)
	}
}

func TestAgentDeletionRetainsOriginalOwnedArtifactVersion(t *testing.T) {
	db := openAgentServiceTestDB(t, "deletion-original-version-retention")
	migrateDeletionPreviewTestDB(t, db)
	agent := seedAgentServiceTestAgent(t, db)
	topic := persistence.Conversation{
		ID: "retained-topic", AgentID: agent.ID, ActorPTID: agent.OwnerActorPTID,
		Status: "active", Version: 1, CreatedAt: time.Now(), UpdatedAt: time.Now(),
	}
	if err := db.Create(&topic).Error; err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	versions := newLogicalArtifactSvc(db)
	body := "# Original account-owned version\n原始字节。\n"
	artifact, version, err := versions.ClaimVersion(ctx, agent.OwnerActorPTID,
		&model.ClaimArtifactVersionRequest{
			ConversationId: topic.ID, Name: "summary.md",
			Kind:   model.LogicalArtifactKind_LOGICAL_ARTIFACT_KIND_DOCUMENT,
			Origin: model.ArtifactVersionOrigin_ARTIFACT_VERSION_ORIGIN_IMPORT,
			Body:   body, ClientIdempotencyKey: "retention-original",
		})
	if err != nil {
		t.Fatal(err)
	}
	deletion := NewAgentService()
	preview, err := deletion.PreviewAgentDeletion(ctx, agent.OwnerActorPTID, agent.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(preview.Retained) != 2 || preview.Retained[0].Id != version.ID || preview.Retained[0].Detail != version.SHA256 {
		t.Fatalf("preview lost original retained version: %+v", preview.Retained)
	}
	if err := deletion.DeleteAgent(ctx, agent.OwnerActorPTID, agent.ID, preview.ScopeHash); err != nil {
		t.Fatal(err)
	}
	if err := db.First(&topic, "id = ?", topic.ID).Error; err != nil || topic.Status != "deleted" {
		t.Fatalf("Topic not soft-deleted: %+v, %v", topic, err)
	}
	if _, _, err := versions.GetVersionBody(ctx, agent.OwnerActorPTID, version.ID); err == nil {
		t.Fatal("deleted Topic supplied a version through invalid custody")
	}
	// Retention preserves the actual immutable source. It does not restore
	// execution or body-reading authority over a deleted Topic.
	var retained persistence.ArtifactVersion
	if err := db.First(&retained, "id = ?", version.ID).Error; err != nil {
		t.Fatal(err)
	}
	material, err := readArtifactVersionBodyTx(db, &retained)
	if err != nil || retained.ID != version.ID || string(material.Body) != body || retained.SHA256 != version.SHA256 {
		t.Fatalf("retained original bytes lost or changed: %+v, %+v, %v", retained, material, err)
	}
	listed, err := versions.ListVersions(ctx, agent.OwnerActorPTID, artifact.ID)
	if err != nil || len(listed) != 1 || listed[0].ID != version.ID {
		t.Fatalf("version list lost: %+v, %v", listed, err)
	}
	if _, _, err := versions.GetVersionBody(ctx, "ptid:person:other", version.ID); err == nil {
		t.Fatal("retained version leaked to another account")
	}
	if _, _, err := versions.ClaimVersion(ctx, agent.OwnerActorPTID,
		&model.ClaimArtifactVersionRequest{
			ConversationId: topic.ID, ArtifactId: artifact.ID, ExpectedBaseVersionId: version.ID,
			Origin: model.ArtifactVersionOrigin_ARTIFACT_VERSION_ORIGIN_HUMAN_EDIT,
			Body:   body + "mutation", ClientIdempotencyKey: "deleted-mutation",
		}); err == nil {
		t.Fatal("deleted Topic allowed version mutation")
	}
}
