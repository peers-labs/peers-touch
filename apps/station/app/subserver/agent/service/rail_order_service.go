package service

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// RailOrderService owns the actor-scoped unified-work-rail ordering (L1
// cross-device sync). The single revision guards both perspectives together.
type RailOrderService struct{}

func NewRailOrderService() *RailOrderService {
	return &RailOrderService{}
}

// GetRailOrder returns the actor's order row. A missing row is reported as
// found=false rather than an error.
func (s *RailOrderService) GetRailOrder(
	ctx context.Context,
	actorPTID string,
) (*persistence.AgentRailOrder, bool, error) {
	if err := ActorProviderOwner(actorPTID).Validate(); err != nil {
		return nil, false, err
	}
	db, err := runtimeDefaultDB(ctx)
	if err != nil {
		return nil, false, err
	}
	var row persistence.AgentRailOrder
	if err := db.WithContext(ctx).
		Where("actor_ptid = ?", actorPTID).
		First(&row).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, false, nil
		}
		return nil, false, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
			"failed to read rail order", err)
	}
	return &row, true, nil
}

// SetRailOrder writes both perspective lists under optimistic revision
// control. expectedRevision 0 creates the first row; any other value must
// match the current revision. The conditional UPDATE (WHERE revision = ?) is
// the authoritative CAS guard; the upfront comparison only produces the
// friendly conflict diagnostic.
func (s *RailOrderService) SetRailOrder(
	ctx context.Context,
	actorPTID string,
	taskKeys []string,
	agentIDs []string,
	expectedRevision int64,
) (*persistence.AgentRailOrder, error) {
	if err := ActorProviderOwner(actorPTID).Validate(); err != nil {
		return nil, err
	}
	db, err := runtimeDefaultDB(ctx)
	if err != nil {
		return nil, err
	}
	encodedTasks, err := persistence.MarshalStringList(taskKeys)
	if err != nil {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest,
			"invalid task order", err)
	}
	encodedAgents, err := persistence.MarshalStringList(agentIDs)
	if err != nil {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest,
			"invalid agent order", err)
	}
	now := time.Now().UTC()

	var existing persistence.AgentRailOrder
	findErr := db.WithContext(ctx).
		Where("actor_ptid = ?", actorPTID).
		First(&existing).Error
	switch {
	case findErr == nil:
		if existing.Revision != expectedRevision {
			return nil, errcode.New(errcode.AgentVersionConflict, http.StatusConflict,
				fmt.Sprintf("rail order revision conflict: current=%d submitted=%d",
					existing.Revision, expectedRevision), nil)
		}
		result := db.WithContext(ctx).
			Model(&persistence.AgentRailOrder{}).
			Where("id = ? AND revision = ?", existing.ID, expectedRevision).
			Updates(map[string]any{
				"task_keys":  encodedTasks,
				"agent_ids":  encodedAgents,
				"revision":   gorm.Expr("revision + 1"),
				"updated_at": now,
			})
		if err := result.Error; err != nil {
			return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
				"failed to update rail order", err)
		}
		if result.RowsAffected != 1 {
			return nil, errcode.New(errcode.AgentVersionConflict, http.StatusConflict,
				"rail order changed during update", nil)
		}
		if err := db.WithContext(ctx).
			Where("id = ?", existing.ID).
			First(&existing).Error; err != nil {
			return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
				"failed to reload rail order", err)
		}
		return &existing, nil
	case errors.Is(findErr, gorm.ErrRecordNotFound):
		if expectedRevision != 0 {
			return nil, errcode.New(errcode.AgentVersionConflict, http.StatusConflict,
				"rail order does not exist for the submitted revision", nil)
		}
		row := &persistence.AgentRailOrder{
			ActorPTID: actorPTID,
			TaskKeys:  encodedTasks,
			AgentIDs:  encodedAgents,
			Revision:  1,
			CreatedAt: now,
			UpdatedAt: now,
		}
		result := db.WithContext(ctx).Clauses(clause.OnConflict{DoNothing: true}).Create(row)
		if err := result.Error; err != nil {
			return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
				"failed to persist rail order", err)
		}
		if result.RowsAffected != 1 {
			return nil, errcode.New(errcode.AgentVersionConflict, http.StatusConflict,
				"rail order was created concurrently", nil)
		}
		return row, nil
	default:
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
			"failed to query rail order", findErr)
	}
}
