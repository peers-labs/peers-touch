package externalruntime

import (
	"context"
	"errors"
	"os"
	"path/filepath"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
)

type DirectoryRequest struct {
	HomeRef   string
	ActorPTID string
	Native    cli.ModelDiscoveryRequest
	Plugin    *PluginDirectory
}

type PluginDirectory struct {
	Client     *runtimev1.Client
	Descriptor *runtimev1.DescribeResponse
	Request    *runtimev1.ListNativeModelsRequest
	Abort      func(context.Context) error
}

// Account resources stay under the original owner/record/target. The actor
// requesting a shared directory cannot substitute their own same-named login.
func AccountHomeRef(ownerScope, ownerActor, record, adapter, target string) (string, error) {
	if record == "" || adapter == "" || target == "" ||
		(ownerScope != "station" && ownerScope != "actor") ||
		(ownerScope == "actor") != (ownerActor != "") {
		return "", &ExecutionError{Kind: FailureInvalidConfig}
	}
	return RuntimeHomeRef(ownerScope+"\x00"+ownerActor, "account\x00"+record+"\x00"+adapter+"\x00"+target, 1)
}

func (m *Manager) DiscoverNativeModels(ctx context.Context, req DirectoryRequest) (models []cli.DiscoveredModel, resultErr error) {
	home, err := m.nativeHome(req.HomeRef)
	if err != nil {
		return nil, err
	}
	if _, err := ensurePrivateDirectory(home); err != nil {
		return nil, err
	}
	if req.Native.BeforeLaunch == nil {
		return nil, &ExecutionError{Kind: FailureInvalidConfig}
	}
	// Each query adopts only its original owner's account bytes. Concurrent
	// queries cannot share a daemon or rewrite one another's native state.
	home, err = os.MkdirTemp(home, "directory-")
	if err != nil {
		return nil, &ExecutionError{Kind: FailureStart}
	}
	canRelease := true
	defer func() {
		if canRelease {
			if err := os.RemoveAll(home); err != nil {
				resultErr = errors.Join(resultErr, &ExecutionError{Kind: FailureCleanup})
			}
		}
	}()
	if req.Plugin == nil {
		req.Native.StateRoot = filepath.Join(home, "state")
		models, err := m.cli.DiscoverNativeModels(ctx, req.Native, req.ActorPTID)
		if cli.IsFailureKind(err, cli.FailureCleanup) {
			canRelease = false
			return nil, &ExecutionError{Kind: FailureCleanup}
		}
		return models, err
	}
	task := req.Plugin
	wire := task.Request
	wire.Environment, err = m.cli.PrepareRuntimeEnvironment(req.ActorPTID, home, req.Native.Environment)
	if err != nil {
		return nil, err
	}
	if len(req.Native.AccountFiles) != 0 {
		if err := cli.ProjectNativeAccount(filepath.Join(home, "state"), req.Native.AccountPaths, req.Native.AccountFiles); err != nil {
			return nil, err
		}
	}
	wire.Workspace = home
	if err := req.Native.BeforeLaunch(ctx); err != nil {
		return nil, err
	}
	defer func() {
		if canRelease {
			resultErr = errors.Join(resultErr, cli.PublishNativeAccountRefresh(ctx,
				filepath.Join(home, "state"), req.Native.AccountPaths,
				req.Native.AccountFiles, req.Native.AccountUpdated))
			if resultErr != nil {
				models = nil
			}
		}
	}()
	result, err := task.Client.ListNativeModels(ctx, task.Descriptor, wire)
	if err != nil {
		if errors.Is(err, runtimev1.ErrCancellationUnconfirmed) {
			if task.Abort == nil || task.Abort(ctx) != nil {
				canRelease = false
				return nil, &ExecutionError{Kind: FailureCleanup}
			}
		}
		return nil, &ExecutionError{Kind: FailureOutput}
	}
	models = make([]cli.DiscoveredModel, 0, len(result.Models))
	for _, item := range result.Models {
		models = append(models, cli.DiscoveredModel{
			ID: item.Id, DisplayName: item.DisplayName, Description: item.Description,
			Type: "chat", ContextWindow: int(item.ContextWindow), Capabilities: item.Capabilities,
			DefaultReasoningLevel: item.DefaultReasoningLevel, SupportedReasoningLevels: item.SupportedReasoningLevels,
		})
	}
	return models, nil
}
