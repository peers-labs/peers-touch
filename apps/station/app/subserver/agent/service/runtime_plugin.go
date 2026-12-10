package service

import (
	"context"
	"errors"
	"sync"
	"time"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	providercli "github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"google.golang.org/protobuf/proto"
)

// These are installation callbacks, not another configuration/session owner.
// The existing plugin supervisor owns lifetime; Close removes the registration.
type runtimeAdapter struct {
	client     *runtimev1.Client
	descriptor *runtimev1.DescribeResponse
	abort      func() error
}
type runtimeAdapterRegistry struct {
	mu       sync.RWMutex
	adapters map[string]runtimeAdapter
}

var runtimeAdapters = &runtimeAdapterRegistry{adapters: make(map[string]runtimeAdapter)}

func (r *runtimeAdapterRegistry) resolve(protocol string) (runtimeAdapter, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	value, ok := r.adapters[protocol]
	return value, ok
}
func (r *runtimeAdapterRegistry) register(protocol string, adapter runtimeAdapter) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.adapters[protocol]; ok {
		return errors.New("runtime adapter is already registered")
	}
	if _, ok := providerAdapters.resolve(protocol); ok {
		return errors.New("installation is already registered as a model backend")
	}
	r.adapters[protocol] = adapter
	return nil
}
func (r *runtimeAdapterRegistry) remove(protocol string) {
	r.mu.Lock()
	delete(r.adapters, protocol)
	r.mu.Unlock()
}

func (p *ProviderPlugin) activateRuntime(ctx context.Context, config ProviderPluginConfig) error {
	p.runtimeClient = runtimev1.NewClient(p.state)
	handshakeCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	descriptor, err := p.runtimeClient.Describe(handshakeCtx)
	if err != nil {
		return errors.New("runtime plugin description failed")
	}
	if descriptor.PluginId != config.PluginID || descriptor.Version != config.Version {
		return errors.New("runtime plugin identity differs from installed configuration")
	}
	p.runtimeDescriptor = descriptor
	adapter := runtimeAdapter{
		client: p.runtimeClient, descriptor: descriptor, abort: p.state.Stop,
	}
	showKey := false
	projection := catalog.CatalogProvider{
		ID: config.PluginID, Name: descriptor.Name, Enabled: true, Protocol: p.protocol,
		RuntimeKind: providerRuntimeCLI, Discovery: "static", ShowAPIKey: &showKey,
		Configurable:   []string{"default-model", "startup-args", "environment", "timeout"},
		DefaultTimeout: defaultCLIProviderTimeoutSeconds,
	}
	if runtimev1.HasCapability(descriptor, "stream") {
		projection.Capabilities = append(projection.Capabilities, "streaming")
	}
	p.runtimeAdapter = adapter
	p.runtimeProjection = projection
	if err := runtimeAdapters.register(p.protocol, adapter); err != nil {
		return err
	}
	p.runtimeRegistered = true
	if err := catalog.Register(projection); err != nil {
		return err
	}
	p.catalogRegistered = true
	return nil
}

func (s *ExternalRuntimeService) pluginTaskForSnapshot(
	ctx context.Context, actor, agentID, conversationID, turnID, attemptID string,
	epoch uint64, snapshot *model.RuntimeSnapshot, native *providercli.NativeTaskRequest,
) (*externalruntime.PluginTask, error) {
	record, err := s.resolveNativeSnapshot(ctx, actor, snapshot)
	if err != nil {
		return nil, err
	}
	adapter, ok := runtimeAdapters.resolve(record.Protocol)
	if !ok {
		return nil, nil
	}
	connection, err := providerPluginConnection(record)
	if err != nil {
		return nil, err
	}
	return &externalruntime.PluginTask{
		Client: adapter.client, Descriptor: proto.Clone(adapter.descriptor).(*runtimev1.DescribeResponse),
		Abort: adapter.abort,
		Request: &runtimev1.ExecuteRequest{
			RequestId: attemptID,
			Identity: &runtimev1.ExecutionIdentity{
				ActorPtid: actor, AgentId: agentID, ConversationId: conversationID,
				TurnId: turnID, AttemptId: attemptID, BindingEpoch: epoch,
				RecordId: record.ID, ConfigVersion: snapshot.GetProviderConfigVersion(),
				AdapterId: adapter.descriptor.PluginId, AdapterVersion: adapter.descriptor.Version,
				TargetId: snapshot.GetExecutionSelection().GetTargetId(),
			},
			Connection:  &runtimev1.Connection{Config: connection.Config, Credential: connection.Credential},
			NativeModel: native.Model, StartupArgs: native.StartupArgs, Effort: native.Effort,
		},
	}, nil
}
