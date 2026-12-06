package service

import (
	"context"
	"fmt"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
)

type ProviderModelDiscoveryService struct {
	runtimeCatalog *RuntimeModelCatalog
	native         func(context.Context, *persistence.AgentProvider) ([]catalog.CatalogModel, time.Time, error)
}

func NewProviderModelDiscoveryService(
	runtimeCatalog *RuntimeModelCatalog,
) *ProviderModelDiscoveryService {
	return &ProviderModelDiscoveryService{
		runtimeCatalog: runtimeCatalog,
	}
}

// Native discovery belongs to Runtime; this service only publishes its
// observation in the existing record/version cache.
func (s *ProviderModelDiscoveryService) SetNativeRuntime(runtime *ExternalRuntimeService) {
	s.native = runtime.DiscoverNativeModels
}

func (s *ProviderModelDiscoveryService) Discover(
	ctx context.Context,
	actorPTID string,
	provider *catalog.CatalogProvider,
	record *persistence.AgentProvider,
) ([]catalog.CatalogModel, time.Time, error) {
	if s == nil || s.runtimeCatalog == nil {
		return nil, time.Time{}, fmt.Errorf("model discovery service is unavailable")
	}
	if record == nil || providerOwner(record).Validate() != nil {
		return nil, time.Time{}, fmt.Errorf("model discovery requires a configured provider owner")
	}
	if provider == nil {
		return nil, time.Time{}, fmt.Errorf("provider does not support model discovery")
	}
	if record.RuntimeKind == providerRuntimeCLI {
		if s.native == nil {
			return nil, time.Time{}, fmt.Errorf("native model directory is unavailable")
		}
		models, observedAt, err := s.native(ctx, record)
		if err != nil {
			return nil, time.Time{}, err
		}
		s.runtimeCatalog.Replace(record, models, observedAt)
		return models, observedAt, nil
	}
	if adapter, ok := providerAdapters.resolve(record.Protocol); ok && adapter.listModels != nil {
		models, observedAt, err := adapter.listModels(ctx, record)
		if err != nil {
			return nil, time.Time{}, err
		}
		s.runtimeCatalog.Replace(record, models, observedAt)
		return models, observedAt, nil
	}
	return nil, time.Time{}, fmt.Errorf("provider does not support model discovery")
}
