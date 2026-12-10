package externalruntime

import (
	"context"
	"errors"
	"io"
	"path/filepath"
	"strings"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"google.golang.org/protobuf/encoding/protojson"
)

func (m *Manager) nativeHome(ref string) (string, error) {
	if m == nil || m.cli == nil || m.cli.RuntimeBaseDir == "" {
		return "", &ExecutionError{Kind: FailureUnavailable}
	}
	return resolveRuntimeHome(filepath.Join(m.cli.RuntimeBaseDir, "native-runtimes"), ref)
}

func (m *Manager) executeNative(
	ctx context.Context, request ExecuteRequest, deltaSink DeltaSink,
	sessionSink SessionSink, activitySink ActivitySink,
) (*ExecuteResult, error) {
	// A workspace-backed task must execute where its original authority
	// lives. Local private HOME is not an alternative project location.
	// Location-local preparation/launch must precede admitting this task.
	if request.Workspace != nil {
		return m.executeNativeWorkspace(ctx, request, deltaSink, sessionSink, activitySink)
	}
	home, err := m.nativeHome(request.RuntimeHomeRef)
	if err != nil {
		return nil, err
	}
	created, err := ensurePrivateDirectory(home)
	if err != nil {
		return nil, &ExecutionError{Kind: FailureStart, Cause: err}
	}
	if created && activitySink != nil {
		activitySink(ActivityRuntimeHomeCreated)
	}
	if request.Plugin != nil {
		return m.executePlugin(ctx, request, home, deltaSink, sessionSink, activitySink)
	}
	native := *request.Native
	native.Prompt, native.SessionID = request.Prompt, request.SessionID
	recovery, err := cli.AcquireNativeRecovery(ctx, home, native.Recovery, "")
	if err != nil {
		return nil, mapProcessError(err)
	}
	defer recovery.Close()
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
	launch, adapter, err := m.cli.PrepareNativeTask(ctx, &native, home)
	if err != nil {
		if finishErr := recovery.Finish(err); finishErr != nil {
			err = errors.Join(&cli.ExecutionError{Kind: cli.FailureCleanup, Cause: finishErr}, err)
		}
		var unavailable *cli.NativeReviewUnavailableError
		if errors.As(err, &unavailable) {
			return nil, err
		}
		return nil, mapProcessError(err)
	}
	launch, err = recovery.Bind(launch, adapter)
	if err != nil {
		if finishErr := recovery.Finish(err); finishErr != nil {
			err = errors.Join(&cli.ExecutionError{Kind: cli.FailureCleanup, Cause: finishErr}, err)
		}
		return nil, mapProcessError(err)
	}
	launch.Started = func() {
		if activitySink != nil {
			activitySink(ActivityProcessStarted)
		}
	}
	resuming := request.SessionID != ""
	var result streamResult
	process, err := cli.RunProcess(ctx, launch, func(execCtx context.Context, stdout io.Reader) error {
		return cli.ConsumeNativeTaskOutput(execCtx, &native, stdout, func(eventCtx context.Context, events io.Reader) error {
			var consumeErr error
			result, consumeErr = consumeRuntimeEvents(eventCtx, events, request.SessionID, resuming, false,
				func(line string) (normalizedEvent, error) {
					return normalizeNativeEvent(eventCtx, adapter, line)
				},
				deltaSink, sessionSink, activitySink)
			return consumeErr
		})
	})
	if finishErr := recovery.Finish(err); finishErr != nil {
		err = errors.Join(&cli.ExecutionError{Kind: cli.FailureCleanup, Cause: finishErr}, err)
	}
	if process != nil && !cli.IsFailureKind(err, cli.FailureCleanup) {
		err = errors.Join(err, cli.PublishNativeAccountRefresh(ctx, filepath.Join(home, "state"),
			native.AccountPaths, native.AccountFiles, native.AccountUpdated))
	}
	if err != nil {
		if cli.IsFailureKind(err, cli.FailureCleanup) {
			return nil, mapProcessError(err)
		}
		var runtimeErr *ExecutionError
		if errors.As(err, &runtimeErr) || ctx.Err() != nil {
			return nil, err
		}
		if resuming && process != nil && resumeUnavailableText(process.Stderr) {
			return nil, &ExecutionError{Kind: FailureResumeUnavailable}
		}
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
