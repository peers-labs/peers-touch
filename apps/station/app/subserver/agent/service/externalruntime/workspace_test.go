package externalruntime

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
)

func TestNativeWorkspaceCannotFallBackToStationHome(t *testing.T) {
	for _, target := range []model.ExecutionTarget{
		model.ExecutionTarget_EXECUTION_TARGET_DESKTOP_DEVICE,
		model.ExecutionTarget_EXECUTION_TARGET_WORKSPACE_SANDBOX,
	} {
		t.Run(target.String(), func(t *testing.T) {
			root := t.TempDir()
			executor := cli.NewExecutor()
			executor.RuntimeBaseDir = root
			manager := NewNativeManager(executor)
			request := ExecuteRequest{
				ActorPTID: "actor", AgentID: "agent", ConversationID: "conversation",
				RuntimeHomeRef: "owned-native-home", Prompt: "run in the actual project",
				Native: &cli.NativeTaskRequest{ActorPTID: "actor", RecordID: "record", Command: []string{"traecli"}},
				Workspace: &WorkspaceExecution{
					Placement: &model.ExecutionPlacement{Target: target},
				},
			}
			// Call the original native dispatch. Neither a local HOME nor a
			// process may be created when the actual location is unavailable.
			if result, err := manager.executeNative(context.Background(), request, nil, nil, nil); result != nil || !IsFailureKind(err, FailureUnavailable) {
				t.Fatalf("native workspace silently used Station: %+v %v", result, err)
			}
			if _, err := os.Stat(filepath.Join(root, "native-runtimes")); !os.IsNotExist(err) {
				t.Fatal("workspace refusal created a Station invocation home", err)
			}
		})
	}
}
