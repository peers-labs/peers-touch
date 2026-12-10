package externalruntime

import (
	"context"
	"errors"
	"io"
	"path/filepath"
	"strings"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/sandbox"
	"google.golang.org/protobuf/encoding/protojson"
)

// The original sandbox ToolRunner supplies allocation ownership and transport.
// Native commands are never dispatched as a second Peers ToolCall.
type WorkspaceStreamOwner interface {
	RunWorkspaceStream(context.Context, string, string, *model.ExecutionPlacement,
		sandbox.ExecCall, sandbox.StreamInput, sandbox.StreamSink) (*sandbox.ExecOutcome, error)
	RunOwnedCleanupStream(context.Context, string, string, string,
		sandbox.ExecCall, sandbox.StreamInput, sandbox.StreamSink) (*sandbox.ExecOutcome, error)
}

func (m *Manager) executeNativeWorkspace(ctx context.Context, request ExecuteRequest,
	deltaSink DeltaSink, sessionSink SessionSink, activitySink ActivitySink,
) (*ExecuteResult, error) {
	workspace := request.Workspace
	if request.Plugin != nil || request.Native == nil || len(request.Native.Command) != 1 {
		return nil, &ExecutionError{Kind: FailureUnavailable}
	}
	target := workspace.Placement.GetTarget()
	if (target != model.ExecutionTarget_EXECUTION_TARGET_WORKSPACE_SANDBOX &&
		target != model.ExecutionTarget_EXECUTION_TARGET_DESKTOP_DEVICE) ||
		(target == model.ExecutionTarget_EXECUTION_TARGET_WORKSPACE_SANDBOX && m.workspaceStream == nil) {
		return nil, &ExecutionError{Kind: FailureUnavailable}
	}
	if target == model.ExecutionTarget_EXECUTION_TARGET_DESKTOP_DEVICE {
		// Refuse absent original device authority before preparing the duplex.
		// A failure before admission is not an unconfirmed process cleanup.
		if err := validateNativeDeviceWorkspace(request.ActorPTID, workspace); err != nil {
			return nil, &ExecutionError{Kind: FailureUnavailable, Cause: err}
		}
	}
	native := *request.Native
	native.Prompt, native.SessionID = request.Prompt, request.SessionID
	// The remote installation owner resolves the catalog executable there.
	// The Station's managed wrapper cannot be a sandbox filesystem path.
	native.Command = []string{filepath.Base(native.Command[0])}
	native.SkillDelivered = func(receiptCtx context.Context, receipt *runtimev1.SkillReceipt) error {
		if deltaSink == nil {
			return nil
		}
		body, err := protojson.Marshal(receipt)
		if err != nil {
			return err
		}
		return deltaSink(receiptCtx, Delta{Type: "external_resource", Content: string(body)})
	}
	native.InputDelivered = func(receiptCtx context.Context, receipt *runtimev1.InputReceipt) error {
		if deltaSink == nil {
			return nil
		}
		body, err := protojson.Marshal(receipt)
		if err != nil {
			return err
		}
		return deltaSink(receiptCtx, Delta{Type: "external_resource", Content: string(body)})
	}
	transport := func(pipeCtx context.Context, input func(context.Context, io.Writer) error,
		sink func(context.Context, []byte) error) (int, error) {
		if target == model.ExecutionTarget_EXECUTION_TARGET_DESKTOP_DEVICE {
			if native.Recovery == nil || native.Recovery.Validate() != nil {
				return -1, errors.New("native device execution has no original attempt")
			}
			return m.runNativeDevicePipe(pipeCtx, request.ActorPTID, request.AgentID, request.ConversationID,
				native.Recovery.AttemptID, workspace, input, sink)
		}
		result, err := m.workspaceStream.RunWorkspaceStream(pipeCtx, request.ActorPTID, request.AgentID,
			workspace.Placement, nativeWorkspaceCall(), sandbox.StreamInput(input),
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
	var result streamResult
	err := cli.RunNativeLocation(ctx, cli.NativeLocationRequest{
		Version: cli.NativeLocationProtocolVersion, Action: "run", HomeRef: request.RuntimeHomeRef, Task: &native,
	}, transport, func(execCtx context.Context, output io.Reader) error {
		var err error
		result, err = consumeRuntimeEvents(execCtx, output, request.SessionID, request.SessionID != "", false,
			func(line string) (normalizedEvent, error) {
				return normalizeNativeEvent(execCtx, adapterNameForCommand(native.Command[0]), line)
			},
			deltaSink, sessionSink, activitySink)
		return err
	}, func() {
		if activitySink != nil {
			activitySink(ActivityProcessStarted)
		}
	})
	if err != nil {
		return nil, mapProcessError(err)
	}
	if !result.completed {
		return nil, &ExecutionError{Kind: FailureOutput, Cause: errors.New("native task completion is missing")}
	}
	if strings.TrimSpace(result.content.String()) == "" {
		return nil, &ExecutionError{Kind: FailureEmptyResponse}
	}
	return &ExecuteResult{SessionID: result.sessionID, Content: result.content.String(), Streamed: result.streamed}, nil
}

func adapterNameForCommand(command string) string {
	if command == "traecli" {
		return "trae"
	}
	if command == "cursor-agent" {
		return "cursor"
	}
	return command
}

func nativeWorkspaceCall() sandbox.ExecCall {
	return sandbox.ExecCall{Command: "/usr/local/bin/native-cli-runtime", Cwd: sandbox.SandboxWorkspaceRoot,
		MaxOutputBytes: 64 * 1024 * 1024}
}

func (m *Manager) cleanupNativeWorkspace(ctx context.Context, request CleanupRequest) error {
	if request.Location.GetKind() == model.NativeExecutionLocationKind_NATIVE_EXECUTION_LOCATION_KIND_DESKTOP_DEVICE {
		if request.Workspace == nil || request.Workspace.Lease.GetDeviceId() != request.Location.GetDeviceId() ||
			len(request.Workspace.Resources) == 0 ||
			request.Workspace.Resources[0].GetIntegrityHash() != request.Location.GetResourceIntegrityHash() {
			return &ExecutionError{Kind: FailureCleanup}
		}
		transport := func(pipeCtx context.Context, input func(context.Context, io.Writer) error,
			sink func(context.Context, []byte) error) (int, error) {
			return m.runNativeDevicePipe(pipeCtx, request.ActorPTID, request.AgentID, request.ConversationID,
				request.SourceAttemptID, request.Workspace, input, sink)
		}
		if err := cli.RunNativeLocation(ctx, cli.NativeLocationRequest{
			Version: cli.NativeLocationProtocolVersion, Action: "cleanup", HomeRef: request.RuntimeHomeRef,
			Ephemeral: request.Ephemeral, Recoveries: request.Recoveries, RecoveryConfirmed: request.RecoveryConfirmed,
		}, transport, nil, nil); err != nil {
			return &ExecutionError{Kind: FailureCleanup, Cause: err}
		}
		return nil
	}
	if request.Location.GetKind() != model.NativeExecutionLocationKind_NATIVE_EXECUTION_LOCATION_KIND_WORKSPACE_SANDBOX ||
		m.workspaceStream == nil || request.ActorPTID == "" || request.AgentID == "" ||
		request.Location.SandboxRef == "" {
		return &ExecutionError{Kind: FailureCleanup}
	}
	transport := func(pipeCtx context.Context, input func(context.Context, io.Writer) error,
		sink func(context.Context, []byte) error) (int, error) {
		result, err := m.workspaceStream.RunOwnedCleanupStream(pipeCtx, request.ActorPTID, request.AgentID,
			request.Location.SandboxRef, nativeWorkspaceCall(), sandbox.StreamInput(input),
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
	err := cli.RunNativeLocation(ctx, cli.NativeLocationRequest{
		Version: cli.NativeLocationProtocolVersion, Action: "cleanup", HomeRef: request.RuntimeHomeRef,
		Ephemeral:         request.Ephemeral,
		Recoveries:        request.Recoveries,
		RecoveryConfirmed: request.RecoveryConfirmed,
	}, transport, nil, nil)
	if err != nil {
		return &ExecutionError{Kind: FailureCleanup, Cause: err}
	}
	return nil
}
