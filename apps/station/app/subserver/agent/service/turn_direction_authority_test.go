package service

import (
	"context"
	"reflect"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
)

func TestTurnDirectionDispatchRevalidatesOriginalBindings(t *testing.T) {
	for _, scenario := range []string{
		"current", "equivalent-restart", "binding-revoked", "binding-deleted",
		"manifest-retired", "receipt-only-contraction",
	} {
		t.Run(scenario, func(t *testing.T) {
			ctx := context.Background()
			f := newToolDispatchFixture(t)
			proposal := f.authorizedProposal(t, "direction",
				model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO,
				model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY, true)
			proposal.Iteration = 1
			f.seedTurnAuthority(t, proposal)
			pinned, err := proto.Marshal(&model.RuntimeSnapshot{RuntimeKind: model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL})
			if err != nil {
				t.Fatal(err)
			}
			if err := f.db.Model(&persistence.TurnAttempt{}).Where("id = ?", proposal.AttemptID).
				Updates(map[string]interface{}{
					"readiness_snapshot_id": proposal.ReadinessSnapshotID, "runtime_snapshot": pinned,
				}).Error; err != nil {
				t.Fatal(err)
			}
			seedQueueWorkspaceGrant(t, f, f.session.GetCapabilitySessionId())
			if _, err := f.service.ProposeAuthorizedBatch(ctx, proposal); err != nil {
				t.Fatal(err)
			}
			if err := f.db.Model(&persistence.ToolCall{}).Where("tool_batch_id = ?", proposal.ToolBatchID).
				Updates(map[string]interface{}{"status": persistence.ToolCallStatusSucceeded, "result_persisted": true}).Error; err != nil {
				t.Fatal(err)
			}
			if err := f.db.Model(&persistence.ToolBatch{}).Where("id = ?", proposal.ToolBatchID).
				Update("status", persistence.ToolBatchStatusReadyForContinuation).Error; err != nil {
				t.Fatal(err)
			}
			config := &TurnConfig{
				TurnID: proposal.TurnID, AttemptID: proposal.AttemptID,
				ConversationID: proposal.ConversationID, ActorID: f.actorID, AgentID: proposal.AgentID,
				ClientCapabilitySessionID: f.session.GetCapabilitySessionId(),
				RuntimeBudget:             &model.RuntimeBudget{MaxInputTokens: 10000, MaxAgentSteps: 10},
			}
			if scenario == "equivalent-restart" {
				if err := f.db.Model(&persistence.ClientCapabilityLease{}).Where("session_id = ?", config.ClientCapabilitySessionID).
					Updates(map[string]interface{}{
						"revoked_at":    f.now,
						"revoke_reason": int32(model.ClientCapabilityLeaseRevokeReason_CLIENT_CAPABILITY_LEASE_REVOKE_REASON_WORKER_SHUTDOWN),
					}).Error; err != nil {
					t.Fatal(err)
				}
				config.ClientCapabilitySessionID = registerQueueReplacement(t, &f)
			}
			var directionID string
			if scenario != "receipt-only-contraction" {
				response, err := f.service.SubmitTurnDirection(ctx, f.actorID, &model.SubmitTurnDirectionRequest{
					ConversationId: proposal.ConversationID, TurnId: proposal.TurnID,
					AttemptId: proposal.AttemptID, ToolBatchId: proposal.ToolBatchID,
					BoundaryIteration: 1, ClientIdempotencyKey: "new-direction",
					Text: "Use the new requirement for B; preserve the original A receipt.",
				})
				if err != nil {
					t.Fatal(err)
				}
				directionID = response.Direction.DirectionId
			}
			switch scenario {
			case "binding-revoked", "receipt-only-contraction":
				err = f.db.Model(&persistence.AgentCapabilityBinding{}).Where("binding_id = ?", proposal.Calls[0].BindingID).
					Updates(map[string]interface{}{"enabled": false, "revision": 2}).Error
			case "binding-deleted":
				err = f.db.Delete(&persistence.AgentCapabilityBinding{}, "binding_id = ?", proposal.Calls[0].BindingID).Error
			case "manifest-retired":
				err = f.db.Model(&persistence.CapabilityManifest{}).Where("capability_id = ?", proposal.Calls[0].CapabilityID).
					Update("retired_at", f.now).Error
			}
			if err != nil {
				t.Fatal(err)
			}
			expires := time.Now().UTC().Add(time.Minute)
			claim := &persistence.ToolContinuation{
				ID: "claim", TurnID: proposal.TurnID, AttemptID: proposal.AttemptID,
				ToolBatchID: proposal.ToolBatchID, Status: persistence.ToolContinuationStatusClaimed,
				LeaseID: "lease", FencingToken: 1, LeaseExpiresAt: &expires,
			}
			if err := f.db.Create(claim).Error; err != nil {
				t.Fatal(err)
			}
			config.toolContinuation = claim
			original := []domain.Message{{MessageID: "original-receipt", Role: domain.MessageRoleTool, Content: "A succeeded once"}}
			service := &TurnService{toolDispatch: f.service, compression: NewCompressionService()}
			got, dispatchErr := service.commitContinuationProviderInput(ctx, config, &ProviderCallRequest{Messages: original})
			denied := scenario == "binding-revoked" || scenario == "binding-deleted" || scenario == "manifest-retired"
			if (dispatchErr != nil) != denied {
				t.Fatalf("direction dispatch after %s: input=%+v err=%v", scenario, got, dispatchErr)
			}
			var persistedClaim persistence.ToolContinuation
			var turn persistence.AgentTurn
			if err := f.db.First(&persistedClaim, "id = ?", claim.ID).Error; err != nil {
				t.Fatal(err)
			}
			if err := f.db.First(&turn, "id = ?", proposal.TurnID).Error; err != nil {
				t.Fatal(err)
			}
			if persistedClaim.ProviderRequestEmitted == denied || (turn.ProviderAttemptCount == 1) == denied {
				t.Fatalf("denied direction consumed dispatch or budget: %+v %+v", persistedClaim, turn)
			}
			if directionID != "" {
				var direction persistence.AgentTurnDirection
				if err := f.db.First(&direction, "id = ?", directionID).Error; err != nil {
					t.Fatal(err)
				}
				if denied {
					if direction.Status != persistence.TurnDirectionPending || direction.AppliedAt != nil || direction.MessageID != "" {
						t.Fatalf("revoked direction was applied or persisted as history: %+v", direction)
					}
				} else if direction.Status != persistence.TurnDirectionApplied {
					t.Fatalf("current authority did not consume direction: %+v", direction)
				}
			}
			if !denied && (len(got) == 0 || !reflect.DeepEqual(got[0], original[0])) {
				t.Fatalf("direction validation damaged A's original receipt: %+v", got)
			}
		})
	}
}
