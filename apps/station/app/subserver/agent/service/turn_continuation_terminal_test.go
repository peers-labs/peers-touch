package service

import (
	"context"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
)

func TestTerminalTurnContinuationDoesNotStarveNextTask(t *testing.T) {
	for _, status := range []domain.TurnStatus{
		domain.TurnStatusCompleted, domain.TurnStatusFailed,
		domain.TurnStatusCancelled, domain.TurnStatusInterrupted,
	} {
		t.Run(string(status), func(t *testing.T) {
			f := newTurnDirectionFixture(t)
			direction, err := f.service.SubmitTurnDirection(context.Background(), f.config.ActorID, f.request)
			if err != nil {
				t.Fatal(err)
			}
			claim := f.settle(t)
			if err := f.db.Model(claim).Updates(map[string]interface{}{
				"status":   persistence.ToolContinuationStatusReady,
				"lease_id": "", "lease_expires_at": nil,
			}).Error; err != nil {
				t.Fatal(err)
			}
			if err := f.db.Model(&persistence.AgentTurn{}).Where("id = ?", "turn").
				Update("status", string(status)).Error; err != nil {
				t.Fatal(err)
			}
			next := &persistence.ToolContinuation{
				ID: "next-continuation", TurnID: "next-turn", AttemptID: "next-attempt",
				ToolBatchID: "next-batch", Status: persistence.ToolContinuationStatusReady,
				CreatedAt: claim.CreatedAt.Add(time.Second), UpdatedAt: claim.UpdatedAt,
			}
			if err := f.db.Create(next).Error; err != nil {
				t.Fatal(err)
			}
			service := &TurnService{toolDispatch: f.service}
			resumed, err := service.ResumeReadyToolContinuation(context.Background(), time.Minute)
			if err != nil || !resumed {
				t.Fatalf("terminal continuation was released back to the head: resumed=%v err=%v", resumed, err)
			}
			var completed persistence.ToolContinuation
			if err := f.db.First(&completed, "id = ?", claim.ID).Error; err != nil {
				t.Fatal(err)
			}
			if completed.Status != persistence.ToolContinuationStatusCompleted ||
				completed.ProviderRequestEmitted || completed.CompletedAt == nil {
				t.Fatalf("terminal claim was not closed without provider execution: %+v", completed)
			}
			var turn persistence.AgentTurn
			if err := f.db.First(&turn, "id = ?", "turn").Error; err != nil {
				t.Fatal(err)
			}
			var retained persistence.AgentTurnDirection
			if err := f.db.First(&retained, "id = ?", direction.Direction.DirectionId).Error; err != nil {
				t.Fatal(err)
			}
			if turn.Status != string(status) || retained.Status != persistence.TurnDirectionPending ||
				retained.Text != f.request.Text || retained.AppliedAt != nil {
				t.Fatalf("closing stale execution mutated the terminal task or its retained draft: %+v %+v", turn, retained)
			}
			selected, err := f.service.ClaimReadyContinuation(context.Background(), time.Minute)
			if err != nil || selected.ID != next.ID {
				t.Fatalf("old terminal task still starves the next task: %+v err=%v", selected, err)
			}
		})
	}
}
