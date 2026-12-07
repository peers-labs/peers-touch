package sandbox

import (
	"context"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

func TestNativeWorkspaceAllocationUsesOriginalOwnerAndRoot(t *testing.T) {
	runner, client := newToolRunnerFixture()
	bindings := []ResolvedCapability{{
		CapabilityID: SandboxCapabilityFilesystemRead, BindingID: "native-read", Revision: 2, Ready: true,
	}}
	p, err := runner.ResolveWorkspace(context.Background(), "actor", "agent", bindings)
	if err != nil || p == nil || p.SandboxRef != "wbox" || p.WorkspaceRoot != SandboxWorkspaceRoot ||
		p.BindingId != "native-read" || p.BindingRevision != 2 {
		t.Fatalf("original native allocation: %+v %v", p, err)
	}
	second, err := runner.ResolveWorkspace(context.Background(), "actor", "agent", bindings)
	if err != nil || second.SandboxRef != p.SandboxRef || len(client.calls) != 0 {
		t.Fatal("workspace resolution replaced allocation or executed a command", err)
	}
	if err := runner.ValidateWorkspace(context.Background(), "actor", "agent", p); err != nil {
		t.Fatal(err)
	}
	for _, scope := range [][2]string{{"foreign", "agent"}, {"actor", "foreign"}} {
		if err := runner.ValidateWorkspace(context.Background(), scope[0], scope[1], p); err == nil {
			t.Fatal("foreign native allocation accepted")
		}
	}
	if _, err := runner.exec.alloc.Release(context.Background(), p.SandboxRef, true); err != nil {
		t.Fatal(err)
	}
	if err := runner.ValidateWorkspace(context.Background(), "actor", "agent", p); err == nil {
		t.Fatal("released native workspace revived")
	}
}

func TestNativeWorkspaceAllocationRefusesCallerPathsBeforeProvisioning(t *testing.T) {
	for _, change := range []string{"device", "path", "ref", "binding", "revision", "readiness"} {
		t.Run(change, func(t *testing.T) {
			runner, _ := newToolRunnerFixture()
			binding := ResolvedCapability{CapabilityID: SandboxExecuteCapability, BindingID: "binding", Revision: 1, Ready: true}
			switch change {
			case "device":
				binding.CapabilityID = CapabilityFilesystemWrite
			case "path":
				binding.WorkspaceRoot = "/host/project"
			case "ref":
				binding.SandboxRef = "arbitrary"
			case "binding":
				binding.BindingID = ""
			case "revision":
				binding.Revision = 0
			case "readiness":
				binding.Ready = false
			}
			if p, err := runner.ResolveWorkspace(context.Background(), "actor", "agent", []ResolvedCapability{binding}); err == nil || p != nil {
				t.Fatal("invalid binding provisioned native workspace")
			}
			if rows, err := runner.exec.alloc.store.ListActiveForActor(context.Background(), "actor"); err != nil || len(rows) != 0 {
				t.Fatal("refused native workspace left an allocation", err)
			}
		})
	}
	if err := (*ToolRunner)(nil).ValidateWorkspace(context.Background(), "actor", "agent",
		&model.ExecutionPlacement{}); err == nil {
		t.Fatal("absent native owner accepted")
	}
}
