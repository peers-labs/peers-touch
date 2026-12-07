package service

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	providercli "github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
)

func (s *ExternalRuntimeService) DiscoverNativeModels(ctx context.Context, record *persistence.AgentProvider) ([]catalog.CatalogModel, time.Time, error) {
	manager, ok := s.manager.(interface {
		DiscoverNativeModels(context.Context, externalruntime.DirectoryRequest) ([]providercli.DiscoveredModel, error)
	})
	if !ok || s.cliAdmission == nil || record == nil || record.RuntimeKind != providerRuntimeCLI ||
		record.ID == "" || providerOwner(record).Validate() != nil || record.LegacyBackendProviderID != "" {
		return nil, time.Time{}, fmt.Errorf("native model directory is unavailable")
	}
	cp := providerCatalog(record)
	if cp == nil {
		return nil, time.Time{}, fmt.Errorf("native adapter is unavailable")
	}
	config, err := readProviderRuntimeConfig(cp, record)
	if err != nil {
		return nil, time.Time{}, err
	}
	if err := validateEffectiveNativeConfig(config); err != nil {
		return nil, time.Time{}, err
	}
	owner := providerOwner(record)
	homeRef, err := externalruntime.AccountHomeRef(owner.Scope, owner.ActorPTID, record.ID, record.CLIAdapterID, config.TargetId)
	if err != nil {
		return nil, time.Time{}, err
	}
	state, err := providerCredentialState(record)
	if err != nil {
		return nil, time.Time{}, fmt.Errorf("native account credential is unavailable")
	}
	credentials, err := cliCredentialEnvironment(cp, state.Source)
	if err != nil {
		return nil, time.Time{}, err
	}
	account, err := providerNativeAccount(record)
	if err != nil {
		return nil, time.Time{}, err
	}
	request := externalruntime.DirectoryRequest{HomeRef: homeRef, ActorPTID: owner.ActorPTID,
		Native: providercli.ModelDiscoveryRequest{
			Command: cp.ModelCatalogArgv, Environment: config.Environment,
			Credentials: credentials, RuntimeCapabilities: cp.Capabilities,
			AccountPaths: providerNativeAccountPaths(record), AccountFiles: nativeAccountFiles(account),
			BeforeLaunch: func(checkCtx context.Context) error {
				current, err := s.cliAdmission.providers.GetOwned(checkCtx, owner, record.Name)
				if err != nil || current.ID != record.ID || current.Version != record.Version ||
					current.Protocol != record.Protocol || current.CLIAdapterID != record.CLIAdapterID ||
					current.LegacyBackendProviderID != "" {
					return fmt.Errorf("native directory configuration changed")
				}
				return nil
			},
		},
	}
	if account != nil {
		request.Native.AccountUpdated = func(saveCtx context.Context, files []providercli.NativeAccountFile) error {
			if err := request.Native.BeforeLaunch(saveCtx); err != nil {
				return err
			}
			return publishNativeAccountRefresh(saveCtx, record, account, files)
		}
	}
	if adapter, ok := runtimeAdapters.resolve(record.Protocol); ok {
		if !runtimev1.HasCapability(adapter.descriptor, "native_models") {
			return nil, time.Time{}, fmt.Errorf("native model discovery is not supported")
		}
		connection, err := providerPluginConnection(record)
		if err != nil {
			return nil, time.Time{}, err
		}
		request.Plugin = &externalruntime.PluginDirectory{
			Client: adapter.client, Descriptor: adapter.descriptor, Abort: adapter.abort,
			Request: &runtimev1.ListNativeModelsRequest{
				RequestId: uuid.NewString(),
				Identity: &runtimev1.ConfigurationIdentity{
					OwnerScope: owner.Scope, OwnerActorPtid: owner.ActorPTID, RecordId: record.ID,
					ConfigVersion: fmt.Sprint(record.Version), AdapterId: record.CLIAdapterID,
					AdapterVersion: adapter.descriptor.Version, TargetId: config.TargetId,
				},
				Connection: &runtimev1.Connection{Config: connection.Config, Credential: connection.Credential},
			},
		}
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	items, err := manager.DiscoverNativeModels(ctx, request)
	if err != nil {
		return nil, time.Time{}, err
	}
	if err := request.Native.BeforeLaunch(ctx); err != nil {
		return nil, time.Time{}, err
	}
	models := make([]catalog.CatalogModel, 0, len(items))
	for _, item := range items {
		models = append(models, catalog.CatalogModel{
			ID: item.ID, DisplayName: item.DisplayName, Description: item.Description, Enabled: true, Type: "chat",
			ContextWindow: item.ContextWindow, Capabilities: item.Capabilities,
			DefaultReasoningLevel: item.DefaultReasoningLevel, SupportedReasoningLevels: item.SupportedReasoningLevels,
		})
	}
	return models, time.Now().UTC(), nil
}
