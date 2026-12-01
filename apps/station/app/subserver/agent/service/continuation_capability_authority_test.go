package service

import (
	"context"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

func TestContinuationCapabilityAuthorityAfterWorkerRestart(t *testing.T) {
	for _, scenario := range []string{
		"restart", "logout", "admin-revoke", "unknown", "pending",
		"other-workspace", "other-key", "other-capabilities", "dead-parent",
		"revoked-after-assembly", "binding-revoked-after-assembly",
	} {
		t.Run(scenario, func(t *testing.T) {
			f := newToolDispatchFixture(t)
			proposal := f.authorizedProposal(t, "restart",
				model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO,
				model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY, true)
			f.seedTurnAuthority(t, proposal)
			if err := f.db.Model(&persistence.TurnAttempt{}).
				Where("id = ?", proposal.AttemptID).
				Update("readiness_snapshot_id", proposal.ReadinessSnapshotID).Error; err != nil {
				t.Fatal(err)
			}
			oldID := f.session.GetCapabilitySessionId()
			seedQueueWorkspaceGrant(t, f, oldID)
			if _, err := f.service.ProposeAuthorizedBatch(context.Background(), proposal); err != nil {
				t.Fatal(err)
			}
			// A is a durably settled batch. B has not been proposed yet.
			if err := f.db.Model(&persistence.ToolCall{}).
				Where("tool_batch_id = ?", proposal.ToolBatchID).
				Updates(map[string]interface{}{
					"status": persistence.ToolCallStatusSucceeded, "result_persisted": true,
				}).Error; err != nil {
				t.Fatal(err)
			}
			if err := f.db.Model(&persistence.ToolBatch{}).
				Where("id = ?", proposal.ToolBatchID).
				Update("status", persistence.ToolBatchStatusReadyForContinuation).Error; err != nil {
				t.Fatal(err)
			}
			reason := model.ClientCapabilityLeaseRevokeReason_CLIENT_CAPABILITY_LEASE_REVOKE_REASON_WORKER_SHUTDOWN
			if scenario == "logout" {
				reason = model.ClientCapabilityLeaseRevokeReason_CLIENT_CAPABILITY_LEASE_REVOKE_REASON_USER_LOGOUT
			} else if scenario == "admin-revoke" {
				reason = model.ClientCapabilityLeaseRevokeReason_CLIENT_CAPABILITY_LEASE_REVOKE_REASON_ADMIN_POLICY
			}
			if err := f.db.Model(&persistence.ClientCapabilityLease{}).
				Where("session_id = ?", oldID).
				Updates(map[string]interface{}{"revoked_at": f.now, "revoke_reason": int32(reason)}).Error; err != nil {
				t.Fatal(err)
			}
			newID := registerQueueReplacement(t, &f)
			var err error
			switch scenario {
			case "unknown", "pending":
				status := persistence.ToolCallStatusUnknownSideEffect
				if scenario == "pending" {
					status = persistence.ToolCallStatusPrepared
				}
				err = f.db.Model(&persistence.ToolCall{}).Where("tool_batch_id = ?", proposal.ToolBatchID).
					Update("status", status).Error
			case "other-workspace":
				err = f.db.Model(&persistence.ClientCapabilityResourceGrant{}).Where("session_id = ?", newID).
					Update("resource_ref", "other-workspace").Error
			case "other-key":
				err = f.db.Model(&persistence.ClientCapabilityLease{}).Where("session_id = ?", newID).
					Update("device_signing_key_id", "other-key").Error
			case "other-capabilities":
				err = f.db.Model(&persistence.ClientCapabilityLease{}).Where("session_id = ?", newID).
					Update("capability_set_hash", "other-set").Error
			case "dead-parent":
				err = f.db.Table("actor_sessions").Where("session_id = ?", "queue-new-auth").
					Update("revoked", true).Error
			}
			if err != nil {
				t.Fatal(err)
			}
			config := &TurnConfig{
				TurnID: proposal.TurnID, AttemptID: proposal.AttemptID,
				ActorID: f.actorID, AgentID: proposal.AgentID,
				ClientCapabilitySessionID: oldID,
			}
			authorized, err := LoadAuthorizedCapabilitySetForContinuation(context.Background(), f.db, config)
			wantAssembly := scenario == "restart" || scenario == "revoked-after-assembly" ||
				scenario == "binding-revoked-after-assembly"
			if !wantAssembly {
				if err == nil {
					t.Fatalf("unsafe continuation selected session %q", authorized.ClientCapabilitySessionID)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if authorized.ClientCapabilitySessionID != newID || authorized.SnapshotID != proposal.ReadinessSnapshotID {
				t.Fatalf("continuation authority = %+v, want original snapshot and replacement lease", authorized)
			}
			proposal.ToolBatchID = "batch-B"
			proposal.Iteration++
			proposal.Calls[0].ToolCallID = "call-B"
			proposal.ClientCapabilitySessionID = newID
			if scenario == "revoked-after-assembly" {
				err = f.db.Model(&persistence.ClientCapabilityLease{}).Where("session_id = ?", newID).
					Update("revoked_at", f.now).Error
			} else if scenario == "binding-revoked-after-assembly" {
				err = f.db.Model(&persistence.AgentCapabilityBinding{}).Where("binding_id = ?", proposal.Calls[0].BindingID).
					Update("enabled", false).Error
			}
			if err != nil {
				t.Fatal(err)
			}
			_, err = f.service.ProposeAuthorizedBatch(context.Background(), proposal)
			if scenario != "restart" {
				if err == nil {
					t.Fatal("B dispatched after authorization changed")
				}
			} else if err != nil {
				t.Fatalf("B dispatch rejected equivalent current authority: %v", err)
			}
			var count int64
			if err := f.db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", "call-B").Count(&count).Error; err != nil {
				t.Fatal(err)
			}
			if (count == 1) != (scenario == "restart") {
				t.Fatalf("B call count = %d for %s", count, scenario)
			}
			var turn persistence.AgentTurn
			if err := f.db.First(&turn, "id = ?", proposal.TurnID).Error; err != nil {
				t.Fatal(err)
			}
			if turn.Status != string(domain.TurnStatusWaitingLocalTool) {
				t.Fatalf("authority resolution changed Turn lifecycle: %s", turn.Status)
			}
		})
	}
}
