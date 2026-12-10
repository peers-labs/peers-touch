package service

import (
	"context"
	"errors"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	providercli "github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"google.golang.org/protobuf/proto"
)

func isNativeCLISnapshot(snapshot *model.RuntimeSnapshot) bool {
	return snapshot.GetRuntimeKind() == model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT &&
		snapshot.GetExecutionSelection().GetKind() == model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI
}

func (s *ExternalRuntimeService) resolveNativeSnapshot(
	ctx context.Context, actor string, snapshot *model.RuntimeSnapshot,
) (*persistence.AgentProvider, error) {
	return s.resolveNativeSnapshotWithResolver(ctx, actor, snapshot, s.cliAdmission)
}

func (s *ExternalRuntimeService) resolveNativeSnapshotWithResolver(
	ctx context.Context, actor string, snapshot *model.RuntimeSnapshot, resolver *RuntimeAdmissionResolver,
) (*persistence.AgentProvider, error) {
	if !isNativeCLISnapshot(snapshot) || resolver == nil {
		return nil, errors.New("native CLI frozen selection is unavailable")
	}
	admission, err := resolver.ResolveSelection(ctx, actor, snapshot.GetExecutionSelection())
	if err != nil {
		return nil, err
	}
	if admission.ProviderRecordID != snapshot.GetProviderRecordId() ||
		admission.ProviderConfigVersion != snapshot.GetProviderConfigVersion() ||
		admission.ProviderAdapterVersion != snapshot.GetProviderAdapterVersion() ||
		admission.ProviderID != snapshot.GetProviderId() || admission.ModelID != snapshot.GetModelId() ||
		admission.SnapshotID != snapshot.GetCapabilities().GetSnapshotId() ||
		!proto.Equal(admission.Budget, snapshot.GetBudget()) {
		return nil, errors.New("native CLI frozen identity or configuration changed")
	}
	return resolver.providers.ResolveExecutionSelection(ctx, actor, snapshot.GetExecutionSelection())
}

func (s *ExternalRuntimeService) nativeTaskForSnapshot(
	ctx context.Context, actor string, snapshot *model.RuntimeSnapshot,
) (*providercli.NativeTaskRequest, error) {
	record, err := s.resolveNativeSnapshot(ctx, actor, snapshot)
	if err != nil {
		return nil, err
	}
	cp := providerCatalog(record)
	config, err := readProviderRuntimeConfig(cp, record)
	if err != nil {
		return nil, err
	}
	state, err := providerCredentialState(record)
	if err != nil {
		return nil, err
	}
	credentials, err := cliCredentialEnvironment(cp, state.Source)
	if err != nil {
		return nil, err
	}
	account, err := providerNativeAccount(record)
	if err != nil {
		return nil, err
	}
	nativeModel := snapshot.GetModelId()
	if nativeModel == "" {
		nativeModel = config.GetDefaultModel()
	}
	request := &providercli.NativeTaskRequest{
		ActorPTID: actor, RecordID: record.ID, Model: nativeModel, GlobalPrompt: config.GlobalPrompt,
		Command: cp.CLIArgv, StartupArgs: config.StartupArgs, Environment: config.Environment,
		Credentials:  credentials,
		AccountPaths: providerNativeAccountPaths(record), AccountFiles: nativeAccountFiles(account),
		Timeout: time.Duration(config.TimeoutSeconds) * time.Second,
		BeforeLaunch: func(checkCtx context.Context) error {
			_, err := s.resolveNativeSnapshot(checkCtx, actor, snapshot)
			return err
		},
	}
	if account != nil {
		request.AccountUpdated = func(saveCtx context.Context, files []providercli.NativeAccountFile) error {
			if _, err := s.resolveNativeSnapshot(saveCtx, actor, snapshot); err != nil {
				return err
			}
			return publishNativeAccountRefresh(saveCtx, record, account, files)
		}
	}
	return request, nil
}
