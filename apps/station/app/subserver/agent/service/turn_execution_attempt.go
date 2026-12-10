package service

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// bindTurnExecutionAttempt admits the registered execution against the original
// live Turn/latest attempt. Initial creation uses this same Turn lock, so an
// earlier cancellation cannot leave a newly inserted running attempt behind.
func (s *TurnService) bindTurnExecutionAttempt(
	ctx context.Context, turnID, expectedAttemptID string,
) (string, error) {
	turnID = strings.TrimSpace(turnID)
	expectedAttemptID = strings.TrimSpace(expectedAttemptID)
	ownership, owned := ctx.Value(turnExecutionOwnershipContextKey{}).(turnExecutionOwnership)
	if !owned || ownership.turnID != turnID {
		return "", errTurnExecutionSuperseded
	}
	unlock, err := s.lockTurnExecutionOwnership(ctx, turnID)
	if err != nil {
		return "", err
	}
	defer unlock()
	if cause := context.Cause(ctx); cause != nil {
		return "", cause
	}
	registration := s.activeTurnCancel[turnID]
	db, err := s.getDB(ctx)
	if err != nil {
		return "", err
	}
	var attempt persistence.TurnAttempt
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var turn persistence.AgentTurn
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ?", turnID).First(&turn).Error; err != nil {
			return err
		}
		if turn.EndedAt != nil || (turn.Status != string(domain.TurnStatusRunning) &&
			turn.Status != string(domain.TurnStatusWaitingLocalTool)) {
			return errcode.NewLifecycleTerminalMutation(turn.ID, turn.Status)
		}
		err := tx.Where("turn_id = ?", turnID).Order("attempt_index DESC").First(&attempt).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			if expectedAttemptID != "" || registration.attemptID != "" {
				return cancellationScopeConflict()
			}
			attempt = persistence.TurnAttempt{
				ID: generateID("attempt"), TurnID: turnID, AttemptIndex: 1,
				Status: string(domain.TurnStatusRunning), StartedAt: time.Now().UTC(),
			}
			return tx.Create(&attempt).Error
		}
		if err != nil {
			return err
		}
		if (expectedAttemptID != "" && attempt.ID != expectedAttemptID) ||
			(registration.attemptID != "" && registration.attemptID != attempt.ID) ||
			attempt.EndedAt != nil || (attempt.Status != string(domain.TurnStatusRunning) &&
			attempt.Status != string(domain.TurnStatusWaitingLocalTool)) {
			return cancellationScopeConflict()
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	registration.attemptID = attempt.ID
	s.activeTurnCancel[turnID] = registration
	return attempt.ID, nil
}
