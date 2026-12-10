package service

import (
	"context"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func (s *ScheduledJobService) scheduledJobsQuery(
	ctx context.Context, db *gorm.DB, actor, agent string, includePaused bool,
) (*gorm.DB, error) {
	actor, agent = strings.TrimSpace(actor), strings.TrimSpace(agent)
	if actor == "" {
		return nil, scheduledJobInvalid("actor is required")
	}
	if agent != "" {
		if !boundedCapabilityIdentity(agent) {
			return nil, scheduledJobInvalid("invalid original Agent identity")
		}
		if err := s.assertOwnedAgent(ctx, db, actor, agent); err != nil {
			return nil, err
		}
	}
	query := db.WithContext(ctx).Model(&persistence.ScheduledJob{}).
		Where("deleted_at IS NULL AND actor_ptid = ? AND agent_id IN (?)", actor,
			db.Model(&persistence.Agent{}).Select("id").Where("owner_actor_ptid = ?", actor))
	if agent != "" {
		query = query.Where("agent_id = ?", agent)
	}
	if !includePaused {
		query = query.Where("enabled = ?", true)
	}
	return query, nil
}

// Match original Agent -> resource lock order before loading the live schedule
// for mutation. Recheck identity after taking the lock.
func (s *ScheduledJobService) loadOwnedScheduledJob(tx *gorm.DB, actor, id string) (*persistence.ScheduledJob, error) {
	var row persistence.ScheduledJob
	if err := tx.Where("id = ? AND actor_ptid = ?", id, actor).First(&row).Error; err != nil {
		return nil, err
	}
	agentID := row.AgentID
	if err := s.assertOwnedAgent(tx.Statement.Context, tx, actor, agentID); err != nil {
		return nil, err
	}
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ? AND actor_ptid = ? AND agent_id = ?", id, actor, agentID).First(&row).Error; err != nil {
		return nil, err
	}
	return &row, nil
}

func saveScheduledJobRevision(tx *gorm.DB, row *persistence.ScheduledJob, revision uint64) error {
	result := tx.Model(&persistence.ScheduledJob{}).
		Where("id = ? AND actor_ptid = ? AND revision = ?", row.ID, row.ActorPTID, revision).
		Select("*").UpdateColumns(row)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return capabilityConflict("scheduled job revision conflict")
	}
	return nil
}
