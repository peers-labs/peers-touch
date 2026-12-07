package service

import (
	"context"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func TestNativeDeviceTransportObservationsRequireOriginalSignedPull(t *testing.T) {
	fixture, _, lease := nativeWorkspaceFixture(t)
	runtime := NewExternalRuntimeService(fixture.db, externalruntime.NewNativeManager(cli.NewExecutor()), nil, nil)
	turn := &TurnService{toolDispatch: fixture.service, externalRuntime: runtime}
	request := &model.PullClientCapabilityRequestsRequest{
		CapabilitySessionId: lease.CapabilitySessionId, DeviceId: fixture.deviceID,
		NativeRuntimePipes: []*model.NativeRuntimePipeObservation{{PipeId: "retired-original-pipe"}},
	}
	fixture.signRequest(t, request, model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_PULL_REQUESTS,
		"native-original-signed-pull", 127)
	response, err := turn.PullClientCapabilityRequests(context.Background(), fixture.actorID, fixture.deviceID, request)
	if err != nil || response == nil || response.GetErrorCode() != 0 ||
		len(response.NativeRuntimePipes) != 1 || !response.NativeRuntimePipes[0].StopRequested {
		t.Fatal("original signed pull did not close a retired pipe", err)
	}
	// Changing native bytes without replacing the original command proof
	// cannot enter the live Manager transport or receive its descriptors.
	request.NativeRuntimePipes[0].OutputSequence = 1
	request.NativeRuntimePipes[0].Output = []byte("tampered native pipe bytes")
	response, err = turn.PullClientCapabilityRequests(context.Background(), fixture.actorID, fixture.deviceID, request)
	if err != nil || response == nil || response.GetErrorCode() == 0 || len(response.NativeRuntimePipes) != 0 {
		t.Fatal("native observations escaped the original signed request", err)
	}
}

func TestNativeDeviceCleanupUsesOriginalFenceHomeAndCurrentSameRootGrant(t *testing.T) {
	db := nativeSlotTestDB(t)
	config, snapshot := persistNativeSlotTurn(t, db, 1, nativeSlotAdmission("cli-a", nativeSlotRecordA))
	workspace := nativeTestDeviceLocation("original-device", "original-root")
	bindNativeTestLocation(t, db, ExternalRuntimeTurnRequest{
		ActorPTID: config.ActorID, AgentID: config.AgentID, ConversationID: config.ConversationID,
		TurnID: config.TurnID, AttemptID: config.AttemptID, Snapshot: snapshot, Workspace: workspace,
	})
	completeNativeSlotTurn(t, db, config)
	external := NewExternalRuntimeService(db, &externalRuntimeManagerStub{available: true}, nil, nil)
	var conversation persistence.Conversation
	requireWorkspaceMutation(t, db.First(&conversation, "id = ?", config.ConversationID).Error)
	key, _ := nativeBindingKey(snapshot)
	command, _, err := external.prepareReset(context.Background(), config.ActorID,
		&model.ResetConversationRuntimeRequest{ConversationId: config.ConversationID,
			ExpectedConversationVersion: conversation.Version, NativeBindingKey: key,
			ClientIdempotencyKey: "original-device-cleanup", DestructiveConfirmed: true})
	if err != nil {
		t.Fatal(err)
	}
	location, err := resetCommandNativeLocation(command)
	if err != nil {
		t.Fatal(err)
	}
	requireWorkspaceMutation(t, db.AutoMigrate(&persistence.ClientCapabilityLease{},
		&persistence.ClientCapabilityResourceGrant{}))
	now := time.Now().UTC()
	seedLiveActorSession(t, db, "original-device-parent", now)
	lease := &model.ClientCapabilityLease{Ptid: config.ActorID, DeviceId: location.DeviceId,
		CapabilitySessionId: "current-device-session", LeaseId: "current-device-lease",
		ExpiresAt: timestamppb.New(now.Add(time.Hour)),
		Capabilities: []*model.ClientCapability{{CapabilityId: workspaceGrantTestCapability,
			Permission:  model.CapabilityPermissionState_CAPABILITY_PERMISSION_STATE_GRANTED,
			Constraints: &model.CapabilityConstraints{AllowedResourceKinds: []string{"workspace"}}}},
	}
	body, err := proto.Marshal(lease)
	requireWorkspaceMutation(t, err)
	requireWorkspaceMutation(t, db.Create(&persistence.ClientCapabilityLease{
		SessionID: lease.CapabilitySessionId, ActorID: config.ActorID, DeviceID: location.DeviceId,
		AuthSessionID: "original-device-parent", LeaseID: lease.LeaseId, LeasePayload: body,
		ExpiresAt: lease.ExpiresAt.AsTime(),
	}).Error)
	grant := &persistence.ClientCapabilityResourceGrant{
		SessionID: lease.CapabilitySessionId, ActorID: config.ActorID, DeviceID: location.DeviceId,
		CapabilityID: workspaceGrantTestCapability, ResourceRef: "current-original-root",
		PermissionGrantID: "current-original-grant", IntegrityHash: location.ResourceIntegrityHash,
		ExpiresAt: now.Add(time.Hour),
	}
	requireWorkspaceMutation(t, db.Create(grant).Error)
	current, source, err := external.nativeDeviceCleanupWorkspace(context.Background(), command, location)
	if err != nil || source != config.AttemptID || current.Lease.LeaseId != lease.LeaseId ||
		len(current.Resources) != 1 || current.Resources[0].ResourceRef != grant.ResourceRef {
		t.Fatal("cleanup did not reuse the original device/root and location source", err)
	}
	// No current Provider resolver was installed. Cleanup authority comes from
	// the frozen original fence and device resources, even for invalid config.
	for _, failure := range []string{"actor", "agent", "state", "home", "location-hash"} {
		copy := *command
		switch failure {
		case "actor":
			copy.Ptid = "foreign"
		case "agent":
			copy.AgentID = "foreign"
		case "state":
			copy.State = persistence.ExternalRuntimeResetCommitted
		case "home":
			copy.OldRuntimeHomeRef = "foreign-home"
		case "location-hash":
			copy.NativeExecutionLocationHash = "changed"
		}
		if current, _, err := external.nativeDeviceCleanupWorkspace(context.Background(), &copy, location); err == nil || current != nil {
			t.Fatal("cleanup accepted a foreign or changed original fence", failure)
		}
	}
	requireWorkspaceMutation(t, db.Model(grant).Update("integrity_hash", "replacement-root").Error)
	if current, _, err := external.nativeDeviceCleanupWorkspace(context.Background(), command, location); err == nil || current != nil {
		t.Fatal("cleanup substituted another project root")
	}
}
