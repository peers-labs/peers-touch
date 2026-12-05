package service

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/pluginrpc"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/pluginruntime"
	"github.com/peers-labs/peers-touch/station/frame/core/logger"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

// callAuthentication reuses the catalog lifecycle before a binding exists.
func (h *RuntimeHost) callAuthentication(ctx context.Context, method string, request proto.Message, response proto.Message) error {
	state := h.catalog.RunningState("lark")
	if state == nil {
		if _, err := h.catalog.Enable(ctx, "lark"); err != nil && err != ErrAlreadyEnabled {
			return fmt.Errorf("start Lark authentication plugin: %w", err)
		}
		state = h.catalog.RunningState("lark")
	}
	if state == nil || state.Info().Protocol < 4 {
		return fmt.Errorf("Lark plugin authentication requires protocol 4")
	}
	callCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	raw, err := state.Call(callCtx, method, request)
	if err != nil {
		return err
	}
	if err := protojson.Unmarshal(raw, response); err != nil {
		return fmt.Errorf("decode plugin authentication: %w", err)
	}
	return nil
}

func (h *RuntimeHost) ResolveAuthentication(ctx context.Context, req *model.ResolveChannelAuthenticationRequest) (*model.ResolveChannelAuthenticationResponse, error) {
	response := &model.ResolveChannelAuthenticationResponse{}
	err := h.callAuthentication(ctx, pluginrpc.MethodResolveAuthentication, req, response)
	return response, err
}

func (h *RuntimeHost) CheckServiceIdentity(ctx context.Context) error {
	_, err := h.ResolveAuthentication(ctx, &model.ResolveChannelAuthenticationRequest{
		Authentication:    model.ChannelAppAuthentication_CHANNEL_APP_AUTHENTICATION_CLIENT_ASSERTION,
		ConfigurationOnly: true,
	})
	return err
}

func (h *RuntimeHost) ValidateApplication(ctx context.Context, req *model.ValidateChannelAppRequest) (*model.ValidateChannelAppResponse, error) {
	response := &model.ValidateChannelAppResponse{}
	err := h.callAuthentication(ctx, pluginrpc.MethodValidateApplication, req, response)
	return response, err
}

func (h *RuntimeHost) OpenSetupConnection(ctx context.Context, credential *model.CredentialResponse, domain string) (func(), error) {
	id := uuid.NewString()
	// Capture the exact process so a late close cannot launch a new plugin.
	if _, err := h.ResolveAuthentication(ctx, &model.ResolveChannelAuthenticationRequest{
		AppId: credential.GetAppId(), AppSecret: credential.GetAppSecret(),
		Authentication: credential.GetAuthentication(), ServiceIdentity: credential.GetServiceIdentity(),
	}); err != nil {
		return nil, err
	}
	state := h.catalog.RunningState("lark")
	if state == nil {
		return nil, pluginruntime.ErrNotRunning
	}
	closeConnection := func() {
		closeCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if _, err := state.Call(closeCtx, pluginrpc.MethodSetupConnectionClose, &model.CloseChannelSetupConnectionRequest{ConnectionId: id}); err != nil {
			logger.Warnf(closeCtx, "[channel] close setup connection %s failed: %v; plugin lease expires after two minutes", id, err)
		}
	}
	callCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	_, err := state.Call(callCtx, pluginrpc.MethodSetupConnectionOpen, &model.OpenChannelSetupConnectionRequest{
		ConnectionId: id, Credential: credential, Domain: domain,
	})
	if err != nil {
		closeConnection()
		return nil, err
	}
	return closeConnection, nil
}
