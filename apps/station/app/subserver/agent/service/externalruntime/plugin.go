package externalruntime

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"path/filepath"
	"strings"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

type PluginTask struct {
	Client     *runtimev1.Client
	Descriptor *runtimev1.DescribeResponse
	Request    *runtimev1.ExecuteRequest
	Abort      func(context.Context) error
}

func (m *Manager) executePlugin(
	ctx context.Context, request ExecuteRequest, home string, deltaSink DeltaSink,
	sessionSink SessionSink, activitySink ActivitySink,
) (output *ExecuteResult, resultErr error) {
	task := request.Plugin
	if task == nil || task.Client == nil || task.Request == nil || request.Native == nil {
		return nil, &ExecutionError{Kind: FailureInvalidConfig}
	}
	wire := proto.Clone(task.Request).(*runtimev1.ExecuteRequest)
	env, err := m.cli.PrepareRuntimeEnvironment(request.ActorPTID, home, request.Native.Environment)
	if err != nil {
		return nil, err
	}
	wire.Environment = env
	if len(request.Native.AccountFiles) != 0 {
		if err := cli.ProjectNativeAccount(filepath.Join(home, "state"),
			request.Native.AccountPaths, request.Native.AccountFiles); err != nil {
			return nil, err
		}
	}
	wire.Prompt, wire.Workspace, wire.SessionId = request.Prompt, home, request.SessionID
	wire.Interactive = request.Native.Interactive
	if review := request.Native.Review; review != nil {
		if !runtimev1.HasCapability(task.Descriptor, "native_review") {
			return nil, &cli.NativeReviewUnavailableError{}
		}
		if err := cli.ValidateNativeReviewArgs(request.Native.StartupArgs); err != nil {
			return nil, err
		}
		wire.Review = &runtimev1.ReviewChannel{
			ReviewId: wire.RequestId, McpUrl: review.URL, TokenEnv: cli.NativeToolTokenEnv,
			MaxToolCalls: uint32(review.MaxToolCalls),
		}
		wire.Environment[cli.NativeToolTokenEnv] = review.Token
	}
	if tools := request.Native.Tools; tools != nil {
		if !runtimev1.HasCapability(task.Descriptor, "tool_channel") {
			return nil, &ExecutionError{Kind: FailureInvalidConfig}
		}
		wire.Tools = &runtimev1.ToolChannel{
			McpUrl: tools.URL, TokenEnv: cli.NativeToolTokenEnv, MaxToolCalls: uint32(tools.MaxToolCalls),
		}
		wire.Environment[cli.NativeToolTokenEnv] = tools.Token
	}
	if request.Native.BeforeLaunch == nil {
		return nil, &ExecutionError{Kind: FailureInvalidConfig}
	}
	if err := request.Native.BeforeLaunch(ctx); err != nil {
		return nil, err
	}
	defer func() {
		if !IsFailureKind(resultErr, FailureCleanup) {
			resultErr = errors.Join(resultErr, cli.PublishNativeAccountRefresh(ctx,
				filepath.Join(home, "state"), request.Native.AccountPaths,
				request.Native.AccountFiles, request.Native.AccountUpdated))
			if resultErr != nil {
				output = nil
			}
		}
	}()
	if request.Native.Timeout > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, request.Native.Timeout)
		defer cancel()
	}
	var stream streamResult
	stream.sessionID, stream.sessionPersisted = request.SessionID, request.SessionID != ""
	var sink runtimev1.EventSink
	if runtimev1.HasCapability(task.Descriptor, "stream") {
		sink = func(eventCtx context.Context, event *runtimev1.Event) error {
			if err := acceptSessionEvent(eventCtx, &stream, event.SessionId, sessionSink, activitySink); err != nil {
				return err
			}
			if deltaSink == nil || event.Type == "session_created" {
				return nil
			}
			if event.Type == "tool_activity" {
				activity := event.Activity
				if activity.SessionId != "" && activity.SessionId != stream.sessionID {
					return &ExecutionError{Kind: FailureOutput}
				}
				body, err := protojson.Marshal(activity)
				if err != nil {
					return err
				}
				item := &cli.NativeItemEvent{Method: cli.RuntimeActivityMethod, Params: body}
				if len(activity.Outputs) != 0 {
					if err := request.Native.BeforeLaunch(eventCtx); err != nil {
						return err
					}
					if err := cli.CaptureNativeItemOutputsWithReader(eventCtx, home, item,
						pluginOutputRead(task, wire, activity)); err != nil {
						return err
					}
				}
				observed := &Activity{ID: activity.Id, Kind: activity.Kind, Status: activity.Status,
					Title: activity.Title, Detail: activity.Detail, NativeItem: item}
				if err := deltaSink(eventCtx, Delta{Type: "external_activity",
					Activity: observed, Content: marshalActivity(observed)}); err != nil {
					return err
				}
				return nil
			}
			kind := "text"
			switch event.Type {
			case "reasoning_delta":
				kind = "thinking"
			}
			if err := deltaSink(eventCtx, Delta{Type: kind, Content: event.Content}); err != nil {
				return err
			}
			stream.streamed = true
			return nil
		}
	}
	var result *runtimev1.ExecuteResponse
	var approval runtimev1.NativeApprovalHandler
	if wire.Interactive {
		if request.Native.Approval == nil {
			return nil, &ExecutionError{Kind: FailureInvalidConfig}
		}
		approval = func(approvalCtx context.Context, input *runtimev1.NativeApprovalRequest) (bool, error) {
			return request.Native.Approval(approvalCtx, cli.NativeApprovalRequest{
				ID: append([]byte(nil), input.Id...), Method: input.Method, ThreadID: input.ThreadId,
				TurnID: input.TurnId, ItemID: input.ItemId, Params: append([]byte(nil), input.Params...), Kind: input.Kind,
			})
		}
	}
	if request.Native.SessionInputRequired {
		result, err = task.Client.ExecuteWithSessionInput(ctx, task.Descriptor, wire, sink, approval,
			request.Native.Hook, request.Native.SessionInput)
	} else {
		result, err = task.Client.ExecuteWithCallbacks(ctx, task.Descriptor, wire, sink, approval, request.Native.Hook)
	}
	if err != nil {
		if errors.Is(err, runtimev1.ErrCancellationUnconfirmed) {
			if task.Abort == nil || task.Abort(ctx) != nil {
				return nil, errors.Join(err, &ExecutionError{Kind: FailureCleanup})
			}
			return nil, &ExecutionError{Kind: FailureExit}
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		var typed *runtimev1.Error
		if errors.As(err, &typed) && typed.Details.GetKind() == "resume_unavailable" {
			return nil, &ExecutionError{Kind: FailureResumeUnavailable}
		}
		// Never retain vendor diagnostics in Agent errors.
		return nil, &ExecutionError{Kind: FailureOutput}
	}
	if strings.TrimSpace(result.Content) == "" {
		return nil, &ExecutionError{Kind: FailureEmptyResponse}
	}
	if err := acceptSessionEvent(ctx, &stream, result.SessionId, sessionSink, activitySink); err != nil {
		return nil, err
	}
	for _, receipt := range result.SkillReceipts {
		if deltaSink != nil {
			body, err := protojson.Marshal(receipt)
			if err != nil {
				return nil, err
			}
			if err := deltaSink(ctx, Delta{Type: "external_resource", Content: string(body)}); err != nil {
				return nil, err
			}
		}
	}
	for _, receipt := range result.InputReceipts {
		if deltaSink != nil {
			body, err := protojson.Marshal(receipt)
			if err != nil {
				return nil, err
			}
			if err := deltaSink(ctx, Delta{Type: "external_resource", Content: string(body)}); err != nil {
				return nil, err
			}
		}
	}
	return &ExecuteResult{Content: result.Content, SessionID: result.SessionId, Streamed: stream.streamed}, nil
}

func pluginOutputRead(task *PluginTask, wire *runtimev1.ExecuteRequest, activity *runtimev1.ToolActivity) cli.NativeOutputRead {
	if !runtimev1.HasCapability(task.Descriptor, "output_reader") {
		return nil // The original Station filesystem owner still reads its own files.
	}
	return func(ctx context.Context, reference, name string, dependency bool) ([]byte, error) {
		sum := sha256.Sum256([]byte(wire.RequestId + "\x00" + activity.Id + "\x00" + reference + "\x00" + name))
		request := &runtimev1.ReadNativeOutputRequest{RequestId: "output-" + hex.EncodeToString(sum[:16]),
			Identity: proto.Clone(wire.Identity).(*runtimev1.ExecutionIdentity), Connection: wire.Connection,
			Workspace: wire.Workspace, Activity: activity, Reference: reference}
		if dependency {
			request.RelativePath = name
		}
		body, err := task.Client.ReadNativeOutput(ctx, task.Descriptor, request)
		if errors.Is(err, runtimev1.ErrCancellationUnconfirmed) {
			if task.Abort == nil || task.Abort(ctx) != nil {
				return nil, errors.Join(err, &ExecutionError{Kind: FailureCleanup})
			}
		}
		return body, err
	}
}
