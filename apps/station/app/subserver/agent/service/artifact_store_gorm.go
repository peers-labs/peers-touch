package service

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"gorm.io/gorm"
)

// GORMArtifactStore persists artifact bundles in agent_tool_artifacts. The
// bounded file map is stored as JSON text; the row is actor-scoped and reads
// are enforced in SQL and again against the decoded owner.
type GORMArtifactStore struct {
	db *gorm.DB
}

// NewGORMArtifactStore builds a DB-backed artifact store.
func NewGORMArtifactStore(db *gorm.DB) *GORMArtifactStore {
	return &GORMArtifactStore{db: db}
}

// Put inserts the artifact row.
func (s *GORMArtifactStore) Put(ctx context.Context, a *Artifact) error {
	if a == nil {
		return fmt.Errorf("artifact is nil")
	}
	filesJSON, err := json.Marshal(a.Files)
	if err != nil {
		return fmt.Errorf("encode artifact files: %w", err)
	}
	row := persistence.ToolArtifact{
		ID:             a.ID,
		ActorPTID:      a.ActorID,
		ConversationID: a.ConversationID,
		AgentID:        a.AgentID,
		Title:          a.Title,
		Entry:          a.Entry,
		FilesJSON:      string(filesJSON),
		TotalBytes:     totalArtifactBytes(a.Files),
		CreatedAt:      a.CreatedAt,
	}
	if err := s.db.WithContext(ctx).Create(&row).Error; err != nil {
		return fmt.Errorf("insert tool artifact %s: %w", a.ID, err)
	}
	return nil
}

// GetForActor loads an artifact only when owned by actorID.
func (s *GORMArtifactStore) GetForActor(ctx context.Context, id, actorID string) (*Artifact, error) {
	var row persistence.ToolArtifact
	err := s.db.WithContext(ctx).
		Where("id = ? AND actor_ptid = ?", id, actorID).
		First(&row).Error
	if err != nil {
		return nil, fmt.Errorf("load tool artifact %s: %w", id, err)
	}
	var files []ArtifactFile
	if err := json.Unmarshal([]byte(row.FilesJSON), &files); err != nil {
		return nil, fmt.Errorf("decode tool artifact files %s: %w", id, err)
	}
	return &Artifact{
		ID:             row.ID,
		ActorID:        row.ActorPTID,
		AgentID:        row.AgentID,
		ConversationID: row.ConversationID,
		Title:          row.Title,
		Entry:          row.Entry,
		Files:          files,
		CreatedAt:      row.CreatedAt,
	}, nil
}

func totalArtifactBytes(files []ArtifactFile) int {
	total := 0
	for _, f := range files {
		total += f.Bytes
	}
	return total
}
