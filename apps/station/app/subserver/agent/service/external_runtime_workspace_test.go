package service

import (
	"context"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/sandbox"
	"google.golang.org/protobuf/proto"
)

func nativeWorkspaceFixture(t *testing.T) (toolDispatchFixture, *TurnConfig, *model.ClientCapabilityLease) {
	t.Helper()
	f := newToolDispatchFixture(t)
	lease := registerWorkspaceGrantLease(t, f)
	p := workspaceGrantProposal(t, f, lease.GetCapabilitySessionId(), "native-workspace")
	f.seedTurnAuthority(t, p)
	if err := f.db.Model(&persistence.TurnAttempt{}).Where("id = ?", p.AttemptID).
		Update("readiness_snapshot_id", p.ReadinessSnapshotID).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.DeclareCapabilityResourceGrants(context.Background(), f.actorID, f.deviceID,
		signedWorkspaceGrants(t, f, lease, 101)); err != nil {
		t.Fatal(err)
	}
	return f, &TurnConfig{
		TurnID: p.TurnID, AttemptID: p.AttemptID, ActorID: f.actorID, AgentID: p.AgentID,
		ConversationID: p.ConversationID, ClientCapabilitySessionID: lease.GetCapabilitySessionId(),
		WorkspaceRoot: "/untrusted/station/path", WorkspaceReference: "/another/untrusted/path",
	}, lease
}

func TestNativeWorkspaceUsesOriginalDeviceLeaseAndOpaqueRoot(t *testing.T) {
	f, config, lease := nativeWorkspaceFixture(t)
	s := &TurnService{}
	workspace, err := s.resolveExternalRuntimeWorkspace(context.Background(), config)
	if err != nil || workspace == nil || workspace.Placement.Target != model.ExecutionTarget_EXECUTION_TARGET_DESKTOP_DEVICE {
		t.Fatalf("original device workspace: %+v %v", workspace, err)
	}
	if workspace.Placement.WorkspaceRoot != "" || workspace.Placement.SandboxRef != "" ||
		workspace.Lease.GetDeviceId() != f.deviceID || workspace.Lease.GetLeaseId() != lease.GetLeaseId() ||
		len(workspace.Resources) != 1 || workspace.Resources[0].GetResourceRef() != "wks-fixture" ||
		workspace.Resources[0].GetPermissionGrantId() != "pgrant-wks-fixture" {
		t.Fatalf("device paths or substitute authority escaped: %+v", workspace)
	}
	if err := s.validateExternalRuntimeWorkspace(context.Background(), config, workspace); err != nil {
		t.Fatal("unchanged original authority rejected", err)
	}
	// Renewal may extend the same resource, but cannot change its root.
	if err := f.db.Model(&persistence.ClientCapabilityResourceGrant{}).
		Where("session_id = ?", lease.GetCapabilitySessionId()).
		Update("expires_at", f.now.Add(2*time.Hour)).Error; err != nil {
		t.Fatal(err)
	}
	if err := s.validateExternalRuntimeWorkspace(context.Background(), config, workspace); err != nil {
		t.Fatal("same-root renewal rejected", err)
	}
	if err := f.db.Model(&persistence.ClientCapabilityResourceGrant{}).
		Where("session_id = ?", lease.GetCapabilitySessionId()).
		Update("integrity_hash", hashString("replacement-root")).Error; err != nil {
		t.Fatal(err)
	}
	if err := s.validateExternalRuntimeWorkspace(context.Background(), config, workspace); err == nil {
		t.Fatal("replacement root inherited original native launch")
	}
}

func TestNativeWorkspaceRefusesStaleOrForeignAuthority(t *testing.T) {
	for _, change := range []string{"actor", "session", "binding", "revoked", "parent", "grant-missing",
		"grant-expired", "grant-actor", "grant-device", "schema", "permission", "lease-payload", "duplicate-schema"} {
		t.Run(change, func(t *testing.T) {
			f, config, lease := nativeWorkspaceFixture(t)
			switch change {
			case "actor":
				config.ActorID = "foreign-actor"
			case "session":
				config.ClientCapabilitySessionID = "foreign-session"
			case "binding":
				requireWorkspaceMutation(t, f.db.Model(&persistence.AgentCapabilityBinding{}).
					Where("agent_id = ?", config.AgentID).Update("revision", 2).Error)
			case "revoked":
				requireWorkspaceMutation(t, f.db.Model(&persistence.ClientCapabilityLease{}).
					Where("session_id = ?", lease.GetCapabilitySessionId()).Update("revoked_at", f.now).Error)
			case "parent":
				requireWorkspaceMutation(t, f.db.Model(&persistence.ActorSessionLiveness{}).
					Where("session_id = ?", "auth-session-workspace").Update("revoked", true).Error)
			case "grant-missing":
				requireWorkspaceMutation(t, f.db.Where("session_id = ?", lease.GetCapabilitySessionId()).
					Delete(&persistence.ClientCapabilityResourceGrant{}).Error)
			case "grant-expired", "grant-actor", "grant-device":
				key, value := "expires_at", any(f.now.Add(-time.Second))
				if change == "grant-actor" {
					key, value = "actor_id", "foreign"
				} else if change == "grant-device" {
					key, value = "device_id", "foreign"
				}
				requireWorkspaceMutation(t, f.db.Model(&persistence.ClientCapabilityResourceGrant{}).
					Where("session_id = ?", lease.GetCapabilitySessionId()).Update(key, value).Error)
			case "schema", "permission", "lease-payload", "duplicate-schema":
				copy := proto.Clone(lease).(*model.ClientCapabilityLease)
				if change == "schema" {
					copy.Capabilities[0].SchemaVersion = "different"
				} else if change == "permission" {
					copy.Capabilities[0].Permission = model.CapabilityPermissionState_CAPABILITY_PERMISSION_STATE_DENIED
				} else if change == "duplicate-schema" {
					duplicate := proto.Clone(copy.Capabilities[0]).(*model.ClientCapability)
					duplicate.SchemaVersion = "different"
					copy.Capabilities = append(copy.Capabilities, duplicate)
				} else {
					copy.Ptid = "foreign"
				}
				body, err := proto.Marshal(copy)
				requireWorkspaceMutation(t, err)
				requireWorkspaceMutation(t, f.db.Model(&persistence.ClientCapabilityLease{}).
					Where("session_id = ?", lease.GetCapabilitySessionId()).Update("lease_payload", body).Error)
			}
			if got, err := (&TurnService{}).resolveExternalRuntimeWorkspace(context.Background(), config); err == nil || got != nil {
				t.Fatalf("invalid workspace authority accepted: %+v %v", got, err)
			}
		})
	}
}

func requireWorkspaceMutation(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

// Update original readiness bytes and their hash, as the actual snapshot owner
// does. This tests execution-location consistency, not a corrupt-hash shortcut.
func addNativeWorkspaceCapability(t *testing.T, f toolDispatchFixture, config *TurnConfig, id string,
	owner model.ToolExecutionOwner,
) {
	t.Helper()
	var manifest persistence.CapabilityManifest
	if err := f.db.Where("capability_id = ?", workspaceGrantTestCapability).First(&manifest).Error; err != nil {
		t.Fatal(err)
	}
	manifest.CapabilityID, manifest.SourceInstanceID, manifest.ExecutionOwner = id, id, int32(owner)
	requireWorkspaceMutation(t, f.db.Create(&manifest).Error)
	binding := persistence.AgentCapabilityBinding{
		BindingID: "native-extra-binding", Ptid: f.actorID, AgentID: config.AgentID,
		CapabilityID: id, CapabilityVersion: "1", Enabled: true, Revision: 1,
	}
	requireWorkspaceMutation(t, f.db.Create(&binding).Error)
	var row persistence.CapabilityReadinessSnapshot
	requireWorkspaceMutation(t, f.db.Where("agent_id = ?", config.AgentID).First(&row).Error)
	var snapshot model.CapabilityReadinessSnapshot
	requireWorkspaceMutation(t, proto.Unmarshal(row.Payload, &snapshot))
	snapshot.Capabilities = append(snapshot.Capabilities, &model.CapabilityReadiness{
		CapabilityId: id, CapabilityVersion: "1", BindingId: binding.BindingID, BindingRevision: 1,
		State: model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY,
	})
	body, err := proto.Marshal(&snapshot)
	requireWorkspaceMutation(t, err)
	requireWorkspaceMutation(t, f.db.Model(&row).Updates(map[string]any{"payload": body, "payload_hash": hashBytes(body)}).Error)
}

func TestNativeWorkspaceRefusesMixedLocationsAndDifferentResourceRoots(t *testing.T) {
	t.Run("mixed locations", func(t *testing.T) {
		f, config, _ := nativeWorkspaceFixture(t)
		addNativeWorkspaceCapability(t, f, config, sandbox.SandboxCapabilityFilesystemRead,
			model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION)
		if got, err := (&TurnService{}).resolveExternalRuntimeWorkspace(context.Background(), config); err == nil || got != nil {
			t.Fatal("mixed native locations accepted", err)
		}
	})
	t.Run("different device roots", func(t *testing.T) {
		f, config, lease := nativeWorkspaceFixture(t)
		addNativeWorkspaceCapability(t, f, config, sandbox.CapabilityFilesystemRead,
			model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY)
		lease.Capabilities = append(lease.Capabilities, &model.ClientCapability{
			CapabilityId: sandbox.CapabilityFilesystemRead, SchemaVersion: "1",
			Permission:  model.CapabilityPermissionState_CAPABILITY_PERMISSION_STATE_GRANTED,
			Constraints: &model.CapabilityConstraints{AllowedResourceKinds: []string{"workspace"}},
		})
		body, err := proto.Marshal(lease)
		requireWorkspaceMutation(t, err)
		requireWorkspaceMutation(t, f.db.Model(&persistence.ClientCapabilityLease{}).
			Where("session_id = ?", lease.GetCapabilitySessionId()).Update("lease_payload", body).Error)
		requireWorkspaceMutation(t, f.db.Create(&persistence.ClientCapabilityResourceGrant{
			SessionID: lease.GetCapabilitySessionId(), CapabilityID: sandbox.CapabilityFilesystemRead,
			ActorID: f.actorID, DeviceID: f.deviceID, ResourceRef: "other-root",
			PermissionGrantID: "other-grant", IntegrityHash: hashString("other-root"),
			ExpiresAt: f.now.Add(time.Hour),
		}).Error)
		if got, err := (&TurnService{}).resolveExternalRuntimeWorkspace(context.Background(), config); err == nil || got != nil {
			t.Fatal("different native roots accepted", err)
		}
	})
}

func TestNativeWorkspaceAbsentCapabilitiesDoNotTrustPromptPaths(t *testing.T) {
	f, config, _ := nativeWorkspaceFixture(t)
	var row persistence.CapabilityReadinessSnapshot
	requireWorkspaceMutation(t, f.db.Where("agent_id = ?", config.AgentID).First(&row).Error)
	var snapshot model.CapabilityReadinessSnapshot
	requireWorkspaceMutation(t, proto.Unmarshal(row.Payload, &snapshot))
	snapshot.Capabilities = nil
	body, err := proto.Marshal(&snapshot)
	requireWorkspaceMutation(t, err)
	requireWorkspaceMutation(t, f.db.Model(&row).Updates(map[string]any{"payload": body, "payload_hash": hashBytes(body)}).Error)
	got, err := (&TurnService{}).resolveExternalRuntimeWorkspace(context.Background(), config)
	if err != nil || got != nil {
		t.Fatalf("prompt metadata became native workspace authority: %+v %v", got, err)
	}
}

type nativeWorkspaceAllocationClient struct{ allocations int }

func (*nativeWorkspaceAllocationClient) Probe(context.Context) (bool, string, string, error) {
	return true, "oci_linux", "", nil
}
func (c *nativeWorkspaceAllocationClient) EnsureAllocated(context.Context, string, string, string) (string, error) {
	c.allocations++
	return "original-native-volume", nil
}
func (*nativeWorkspaceAllocationClient) Exec(context.Context, sandbox.ExecCall) (*sandbox.ExecOutcome, error) {
	panic("workspace authority resolution must not execute a command")
}
func (*nativeWorkspaceAllocationClient) Dormant(context.Context, string) error { return nil }
func (*nativeWorkspaceAllocationClient) Reconcile(context.Context, []string) ([]sandbox.LiveProof, error) {
	return nil, nil
}
func (*nativeWorkspaceAllocationClient) Release(context.Context, string, string, bool) error {
	return nil
}

func TestNativeWorkspaceUsesOriginalSandboxAllocationAndLaunchFence(t *testing.T) {
	f, config, _ := nativeWorkspaceFixture(t)
	requireWorkspaceMutation(t, f.db.AutoMigrate(&persistence.AgentWorkspaceSandbox{}))
	requireWorkspaceMutation(t, f.db.Model(&persistence.CapabilityManifest{}).
		Where("capability_id = ?", workspaceGrantTestCapability).Updates(map[string]any{
		"capability_id":   sandbox.SandboxCapabilityFilesystemRead,
		"execution_owner": int32(model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION),
	}).Error)
	requireWorkspaceMutation(t, f.db.Model(&persistence.AgentCapabilityBinding{}).
		Where("agent_id = ?", config.AgentID).Update("capability_id", sandbox.SandboxCapabilityFilesystemRead).Error)
	var snapshotRow persistence.CapabilityReadinessSnapshot
	requireWorkspaceMutation(t, f.db.Where("agent_id = ?", config.AgentID).First(&snapshotRow).Error)
	var snapshot model.CapabilityReadinessSnapshot
	requireWorkspaceMutation(t, proto.Unmarshal(snapshotRow.Payload, &snapshot))
	snapshot.Capabilities[0].CapabilityId = sandbox.SandboxCapabilityFilesystemRead
	body, err := proto.Marshal(&snapshot)
	requireWorkspaceMutation(t, err)
	requireWorkspaceMutation(t, f.db.Model(&snapshotRow).
		Updates(map[string]any{"payload": body, "payload_hash": hashBytes(body)}).Error)

	client := &nativeWorkspaceAllocationClient{}
	allocator := sandbox.NewAllocator(sandbox.NewGormStore(f.db), sandbox.Quota{MaxActivePerActor: 2},
		func() string { return "original-native-sandbox" }, nil)
	runner := sandbox.NewToolRunner(sandbox.NewExecutor(sandbox.ExecutorConfig{
		Allocator: allocator, Client: client, DefaultImage: "native@sha256:" + hashString("image"),
	}))
	s := &TurnService{}
	s.SetSandboxLocalToolRunner(runner)
	workspace, err := s.resolveExternalRuntimeWorkspace(context.Background(), config)
	if err != nil || workspace == nil || workspace.Lease != nil || len(workspace.Resources) != 0 ||
		workspace.Placement.GetSandboxRef() != "original-native-sandbox" ||
		workspace.Placement.GetWorkspaceRoot() != sandbox.SandboxWorkspaceRoot {
		t.Fatalf("native sandbox lost original location: %+v %v", workspace, err)
	}
	var allocation persistence.AgentWorkspaceSandbox
	requireWorkspaceMutation(t, f.db.Where("sandbox_ref = ?", workspace.Placement.SandboxRef).First(&allocation).Error)
	if allocation.ActorPtid != f.actorID || allocation.AgentID != config.AgentID ||
		allocation.VolumeRef != "original-native-volume" || allocation.State != string(sandbox.StateAllocated) {
		t.Fatalf("native workspace bypassed original allocation owner: %+v", allocation)
	}
	again, err := s.resolveExternalRuntimeWorkspace(context.Background(), config)
	if err != nil || again.Placement.SandboxRef != workspace.Placement.SandboxRef || client.allocations != 1 {
		t.Fatal("native workspace was provisioned twice", err)
	}
	if err := s.validateExternalRuntimeWorkspace(context.Background(), config, workspace); err != nil {
		t.Fatal("original native allocation failed launch fence", err)
	}
	requireWorkspaceMutation(t, f.db.Model(&allocation).Update("state", string(sandbox.StateReleased)).Error)
	if err := s.validateExternalRuntimeWorkspace(context.Background(), config, workspace); err == nil {
		t.Fatal("released workspace passed native launch fence")
	}
	if client.allocations != 1 {
		t.Fatal("launch revalidation reprovisioned the released workspace")
	}
}
