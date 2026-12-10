package service

import (
	"context"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
)

func TestNativePlatformToolProposalUsesOriginalManualDecisionAndDerivedReplayKey(t *testing.T) {
	for _, name := range []string{"local_social_public_head", "local_social_public_publish", "local_social_public_status",
		"local_message_conversations", "local_message_read", "local_message_send", "local_message_status"} {
		t.Run(name, func(t *testing.T) {
			f := newToolDispatchFixture(t)
			capabilityID := builtinContract(name).CapabilityID
			registration := &model.RegisterClientCapabilityLeaseRequest{
				Advertisement: &model.ClientCapabilityAdvertisement{
					AdvertisementId: "social-advertisement", DeviceId: f.deviceID,
					DeviceSigningKeyId: proofTestSigningKeyID,
					Platform:           model.ClientPlatform_CLIENT_PLATFORM_MOBILE, ConnectionId: "mobile-social",
					Capabilities: []*model.ClientCapability{{
						CapabilityId: capabilityID, SchemaVersion: "1",
						Permission:  model.CapabilityPermissionState_CAPABILITY_PERMISSION_STATE_GRANTED,
						Constraints: &model.CapabilityConstraints{MaxRequestBytes: 100 * 1024, MaxResultBytes: 4096},
					}},
				},
			}
			f.signRequest(t, registration, model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_REGISTER_LEASE, "social-register", 21)
			response, err := f.service.RegisterCapabilityLease(context.Background(), f.actorID,
				"auth-session-1", f.deviceID, registration)
			if err != nil {
				t.Fatal(err)
			}
			f.session = response.GetLease()
			proposal := f.authorizedProposal(t, name,
				model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL,
				model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY, true)
			call := &proposal.Calls[0]
			if err := f.db.Model(&persistence.CapabilityManifest{}).
				Where("capability_id = ? AND version = ?", call.CapabilityID, call.SchemaVersion).
				Updates(map[string]interface{}{
					"capability_id": capabilityID, "source_instance_id": name,
					"source_kind": model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_CLIENT_NATIVE,
				}).Error; err != nil {
				t.Fatal(err)
			}
			if err := f.db.Model(&persistence.AgentCapabilityBinding{}).
				Where("binding_id = ?", call.BindingID).Update("capability_id", capabilityID).Error; err != nil {
				t.Fatal(err)
			}
			var readiness persistence.CapabilityReadinessSnapshot
			if err := f.db.First(&readiness, "snapshot_id = ?", proposal.ReadinessSnapshotID).Error; err != nil {
				t.Fatal(err)
			}
			snapshot := &model.CapabilityReadinessSnapshot{}
			if err := proto.Unmarshal(readiness.Payload, snapshot); err != nil {
				t.Fatal(err)
			}
			snapshot.Capabilities[0].CapabilityId = capabilityID
			wire, err := proto.MarshalOptions{Deterministic: true}.Marshal(snapshot)
			if err != nil {
				t.Fatal(err)
			}
			if err := f.db.Model(&readiness).Updates(map[string]interface{}{
				"payload": wire, "payload_hash": hashBytes(wire),
			}).Error; err != nil {
				t.Fatal(err)
			}
			call.CapabilityID, call.ToolName = capabilityID, name
			call.Arguments = []byte(`{}`)
			if name == "local_social_public_publish" {
				call.Arguments = []byte(`{"text":"exact approved text","observed_sequence":"0","observed_event_hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}`)
			} else if name == "local_social_public_status" {
				call.Arguments = []byte(`{"command_id":"original-command"}`)
			} else if name == "local_message_conversations" {
				call.Arguments = []byte(`{"query":"","limit":20}`)
			} else if name == "local_message_read" {
				call.Arguments = []byte(`{"conversation_id":"original-conversation","limit":20}`)
			} else if name == "local_message_send" {
				call.Arguments = []byte(`{"conversation_id":"original-conversation","text":"exact approved text","observed_sequence":"0","observed_event_hash":""}`)
			} else if name == "local_message_status" {
				call.Arguments = []byte(`{"conversation_id":"original-conversation","command_id":"original-command"}`)
			}
			if _, err := f.service.ProposeAuthorizedBatch(context.Background(), proposal); err != nil {
				t.Fatal(err)
			}
			var row persistence.ToolCall
			if err := f.db.First(&row, "tool_call_id = ?", call.ToolCallID).Error; err != nil {
				t.Fatal(err)
			}
			if row.Approved || row.ApprovalID == "" || row.ExecutionAttemptCount != 0 ||
				row.ExecutionOwner != persistence.ToolOwnerClientCapability {
				t.Fatal("public Social proposal bypassed original manual/native admission")
			}
			if name == "local_social_public_publish" || name == "local_message_send" {
				if row.ReplayPolicy != int32(model.ClientExecutionReplayPolicy_CLIENT_EXECUTION_REPLAY_POLICY_WITH_EXTERNAL_IDEMPOTENCY) ||
					row.ExternalIdempotencyKey != stationResourceCommandKey(f.actorID, call.ToolCallID) {
					t.Fatal("publish did not retain the original ToolCall-derived replay identity")
				}
			} else if row.ExternalIdempotencyKey != "" ||
				row.ReplayPolicy != int32(model.ClientExecutionReplayPolicy_CLIENT_EXECUTION_REPLAY_POLICY_NO_REPLAY_AFTER_PREPARED) {
				t.Fatal("a read operation acquired publication replay authority")
			}
		})
	}
}
