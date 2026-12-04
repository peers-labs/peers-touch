package pluginlark

import (
	"context"
	"fmt"
	"sync"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/channel/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/pluginlark/auth"
)

// AuthenticationBackend keeps setup sockets in the same process as messaging.
type AuthenticationBackend struct {
	Resolver *auth.Resolver
	mu       sync.Mutex
	setup    map[string]*setupConnection
	closed   bool
}

type setupConnection struct {
	cancel context.CancelFunc
	done   chan struct{}
}

func NewAuthenticationBackend(resolver *auth.Resolver) *AuthenticationBackend {
	return &AuthenticationBackend{Resolver: resolver, setup: make(map[string]*setupConnection)}
}

func (b *AuthenticationBackend) Validate(ctx context.Context, req *model.ValidateChannelAppRequest) *model.ValidateChannelAppResponse {
	c, identity, err := b.Resolver.Resolve(ctx, &model.ResolveChannelAuthenticationRequest{
		AppId: req.GetProviderAppId(), AppSecret: req.GetAppSecret(), Authentication: req.GetAuthentication(),
	})
	if err != nil {
		return &model.ValidateChannelAppResponse{ErrorMessage: err.Error()}
	}
	result := ValidateApplication(ctx, c, req.GetDomain(), req.GetRegion())
	response := &model.ValidateChannelAppResponse{
		Valid: result.Valid, AppName: result.AppName, BotOpenId: result.BotOpenID,
		AvatarUrl: result.AvatarURL,
		TenantKey: result.TenantKey, ConsoleUrl: result.ConsoleURL, ErrorMessage: result.ErrorMessage,
		ServiceIdentity: identity,
	}
	for _, check := range result.Checks {
		response.Checks = append(response.Checks, &model.ChannelCapabilityCheck{
			Capability: check.Capability, Status: check.Status, RecoveryAction: check.RecoveryAction,
		})
	}
	return response
}

func (b *AuthenticationBackend) Open(ctx context.Context, req *model.OpenChannelSetupConnectionRequest) (*model.ChannelSetupConnectionResponse, error) {
	id := req.GetConnectionId()
	if id == "" {
		return nil, fmt.Errorf("setup connection identity is required")
	}
	c := req.GetCredential()
	credential, _, err := b.Resolver.Resolve(ctx, &model.ResolveChannelAuthenticationRequest{
		AppId: c.GetAppId(), AppSecret: c.GetAppSecret(), Authentication: c.GetAuthentication(),
		ServiceIdentity: c.GetServiceIdentity(),
	})
	if err != nil {
		return nil, err
	}
	connectionCtx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	connection := &setupConnection{cancel: cancel, done: make(chan struct{})}
	b.mu.Lock()
	if b.closed || len(b.setup) >= 32 || b.setup[id] != nil {
		b.mu.Unlock()
		cancel()
		return nil, fmt.Errorf("setup connection already exists or capacity reached")
	}
	b.setup[id] = connection
	b.mu.Unlock()
	// The socket outlives its opening RPC, with a bounded lease. A close RPC
	// can cancel even an opening handshake when the host request is cancelled.
	cleanup, err := auth.EstablishWS(connectionCtx, credential, req.GetDomain())
	if err != nil {
		cancel()
		b.remove(id, connection)
		close(connection.done)
		return nil, err
	}
	go func() {
		<-connectionCtx.Done()
		cleanup()
		b.remove(id, connection)
		close(connection.done)
	}()
	return &model.ChannelSetupConnectionResponse{Ok: true}, nil
}

func (b *AuthenticationBackend) remove(id string, connection *setupConnection) {
	b.mu.Lock()
	if b.setup[id] == connection {
		delete(b.setup, id)
	}
	b.mu.Unlock()
}

func (b *AuthenticationBackend) Close(id string) *model.ChannelSetupConnectionResponse {
	b.mu.Lock()
	connection := b.setup[id]
	b.mu.Unlock()
	if connection != nil {
		connection.cancel()
		<-connection.done
	}
	return &model.ChannelSetupConnectionResponse{Ok: true}
}

func (b *AuthenticationBackend) Shutdown() {
	b.mu.Lock()
	b.closed = true
	connections := make([]*setupConnection, 0, len(b.setup))
	for _, connection := range b.setup {
		connections = append(connections, connection)
		connection.cancel()
	}
	b.mu.Unlock()
	for _, connection := range connections {
		<-connection.done
	}
}
