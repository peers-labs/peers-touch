package externalruntime

import (
	"context"
	"errors"
	"io"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/sandbox"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

type NativeCaptureRequest struct {
	ActorPTID, AgentID, ConversationID, AttemptID string
	RuntimeHomeRef                                string
	Location                                      *model.NativeExecutionLocation
	Workspace                                     *WorkspaceExecution
	Item                                          *cli.NativeItemEvent
	BeforeRead                                    func(context.Context) error
	Plugin                                        *PluginTask
}

// CaptureNativeOutputs uses the original read/process transport but never
// launches the vendor, installs it, resumes a session or removes its HOME.
func (m *Manager) CaptureNativeOutputs(ctx context.Context, request NativeCaptureRequest) (*cli.NativeItemEvent, error) {
	if request.ActorPTID == "" || request.AgentID == "" || request.ConversationID == "" ||
		request.AttemptID == "" || request.RuntimeHomeRef == "" || request.Item == nil || request.BeforeRead == nil {
		return nil, errors.New("native capture original identity is unavailable")
	}
	if err := request.BeforeRead(ctx); err != nil {
		return nil, err
	}
	location := request.Location
	switch location.GetKind() {
	case model.NativeExecutionLocationKind_NATIVE_EXECUTION_LOCATION_KIND_STATION_PRIVATE:
		if request.Workspace != nil {
			return nil, errors.New("native capture cannot relocate to Station")
		}
		home, err := m.nativeHome(request.RuntimeHomeRef)
		if err != nil {
			return nil, err
		}
		if request.Plugin != nil {
			task := request.Plugin
			id := task.Request.GetIdentity()
			if task.Client == nil || runtimev1.ValidateDescriptor(task.Descriptor) != nil ||
				id.GetActorPtid() != request.ActorPTID || id.GetAgentId() != request.AgentID ||
				id.GetConversationId() != request.ConversationID || id.GetAttemptId() != request.AttemptID ||
				id.GetAdapterId() != task.Descriptor.PluginId || id.GetAdapterVersion() != task.Descriptor.Version ||
				request.Item.Method != cli.RuntimeActivityMethod {
				return nil, errors.New("native plugin capture changed its original identity")
			}
			activity := &runtimev1.ToolActivity{}
			if protojson.Unmarshal(request.Item.Params, activity) != nil {
				return nil, errors.New("native plugin capture original activity is invalid")
			}
			wire := proto.Clone(task.Request).(*runtimev1.ExecuteRequest)
			wire.Workspace = home
			return cli.RecaptureNativeItemOutputsWithReader(ctx, home, request.Item, pluginOutputRead(task, wire, activity))
		}
		return cli.RecaptureNativeItemOutputs(ctx, home, request.Item)
	case model.NativeExecutionLocationKind_NATIVE_EXECUTION_LOCATION_KIND_DESKTOP_DEVICE:
		if err := validateNativeDeviceWorkspace(request.ActorPTID, request.Workspace); err != nil {
			return nil, err
		}
		if request.Workspace.Lease.DeviceId != location.DeviceId ||
			request.Workspace.Resources[0].IntegrityHash != location.ResourceIntegrityHash {
			return nil, errors.New("native capture device differs from its original location")
		}
	case model.NativeExecutionLocationKind_NATIVE_EXECUTION_LOCATION_KIND_WORKSPACE_SANDBOX:
		if m.workspaceStream == nil || request.Workspace == nil || location.SandboxRef == "" ||
			request.Workspace.Placement.GetTarget() != model.ExecutionTarget_EXECUTION_TARGET_WORKSPACE_SANDBOX ||
			request.Workspace.Placement.GetSandboxRef() != location.SandboxRef ||
			request.Workspace.Placement.GetWorkspaceRoot() != sandbox.SandboxWorkspaceRoot {
			return nil, errors.New("native capture sandbox differs from its original allocation")
		}
	default:
		return nil, errors.New("native capture original location is unavailable")
	}
	transport := func(pipeCtx context.Context, input func(context.Context, io.Writer) error,
		sink func(context.Context, []byte) error) (int, error) {
		if location.Kind == model.NativeExecutionLocationKind_NATIVE_EXECUTION_LOCATION_KIND_DESKTOP_DEVICE {
			return m.runNativeDevicePipe(pipeCtx, request.ActorPTID, request.AgentID, request.ConversationID,
				request.AttemptID, request.Workspace, input, sink)
		}
		result, err := m.workspaceStream.RunWorkspaceStream(pipeCtx, request.ActorPTID, request.AgentID,
			request.Workspace.Placement, nativeWorkspaceCall(), sandbox.StreamInput(input),
			func(frameCtx context.Context, kind string, body []byte) error {
				if kind != "stdout" {
					return nil
				}
				return sink(frameCtx, body)
			})
		if result == nil {
			return -1, err
		}
		return result.ExitCode, err
	}
	var captured *cli.NativeItemEvent
	err := cli.RunNativeLocation(ctx, cli.NativeLocationRequest{
		Version: cli.NativeLocationProtocolVersion, Action: "capture", HomeRef: request.RuntimeHomeRef,
		Capture: request.Item, Captured: func(item *cli.NativeItemEvent) error {
			captured = item
			return nil
		},
	}, transport, nil, nil)
	if err != nil {
		return nil, err
	}
	return captured, nil
}
