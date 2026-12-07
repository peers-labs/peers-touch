// Command lark-channel-plugin is the packaged Lark channel plugin. It speaks
// the bidirectional channel JSON-RPC contract on stdio and owns the Lark
// long-connection generations per binding. Credentials never touch disk in
// the plugin: they are fetched on demand from the host vault proxy.
package entry

import (
	"context"
	"encoding/json"
	"io"
	"log"
	"os"
	"time"

	"google.golang.org/protobuf/encoding/protojson"

	transport "github.com/peers-labs/peers-touch/packages/sdk/go/pluginrpc"

	"github.com/peers-labs/peers-touch/station/app/subserver/channel/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/pluginlark"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/pluginlark/auth"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/pluginrpc"
)

func Run(provider auth.ProviderForApp, output io.Writer, closeProvider func()) {
	// Both official SDKs create console loggers from os.Stdout. Keep the
	// caller's protocol writer, and redirect diagnostics before any client
	// or Provider is initialized.
	os.Stdout = os.Stderr
	if closeProvider != nil {
		defer closeProvider()
	}
	peer := transport.NewPeer(os.Stdin, output, 8)

	resolver := &auth.Resolver{Provider: provider}
	authentication := pluginlark.NewAuthenticationBackend(resolver)
	defer authentication.Shutdown()
	rt := pluginlark.NewRuntime(
		func(ctx context.Context, bindingID, usage string) (*model.CredentialResponse, error) {
			raw, err := peer.Call(ctx, pluginrpc.MethodGetCredential, &model.CredentialRequest{
				BindingId: bindingID,
				Usage:     usage,
			})
			if err != nil {
				return nil, err
			}
			var resp model.CredentialResponse
			if err := protojson.Unmarshal(raw, &resp); err != nil {
				return nil, err
			}
			return &resp, nil
		},
		func(ctx context.Context, event *model.NormalizedInboundEvent) (*model.InboundAck, error) {
			raw, err := peer.Call(ctx, pluginrpc.MethodInboundEvent, event)
			if err != nil {
				return nil, err
			}
			var ack model.InboundAck
			if err := protojson.Unmarshal(raw, &ack); err != nil {
				return nil, err
			}
			return &ack, nil
		},
		func(ctx context.Context, bindingID, state, reason string) error {
			report := &model.ConnectionStatusReport{
				BindingId: bindingID,
				Reason:    reason,
			}
			switch state {
			case "connecting":
				report.State = model.ConnectionState_CONNECTION_STATE_CONNECTING
			case "connected":
				report.State = model.ConnectionState_CONNECTION_STATE_CONNECTED
			case "reconnecting":
				report.State = model.ConnectionState_CONNECTION_STATE_RECONNECTING
			case "unauthorized":
				report.State = model.ConnectionState_CONNECTION_STATE_UNAUTHORIZED
			case "failed":
				report.State = model.ConnectionState_CONNECTION_STATE_FAILED
			default:
				report.State = model.ConnectionState_CONNECTION_STATE_STOPPED
			}
			_, err := peer.Call(ctx, pluginrpc.MethodConnectionStatus, report)
			return err
		},
	)
	rt.SetAuthenticationResolver(resolver)
	rt.SetIdentityReporter(func(ctx context.Context, bindingID, botOpenID, tenantKey, avatarURL string) error {
		_, err := peer.Call(ctx, pluginrpc.MethodConnectionStatus, &model.ConnectionStatusReport{
			BindingId: bindingID, BotOpenId: botOpenID, TenantKey: tenantKey,
			AvatarUrl: avatarURL,
		})
		return err
	})
	rt.SetCardActionCaller(func(ctx context.Context, action *model.CardActionEvent) (*model.CardActionAck, error) {
		raw, err := peer.Call(ctx, pluginrpc.MethodCardAction, action)
		if err != nil {
			return nil, err
		}
		var ack model.CardActionAck
		if err := protojson.Unmarshal(raw, &ack); err != nil {
			return nil, err
		}
		return &ack, nil
	})

	peer.Handle("initialize", func(_ context.Context, params json.RawMessage) (any, error) {
		var request transport.InitializeParams
		if err := json.Unmarshal(params, &request); err != nil {
			return nil, &transport.RPCError{
				Code: transport.CodeInvalidParams, Message: err.Error(),
			}
		}
		protocol := min(request.ProtocolMax, transport.ProtocolMax)
		if protocol < max(request.ProtocolMin, 1) {
			return nil, &transport.RPCError{
				Code:    transport.CodeInvalidRequest,
				Message: "channel plugin protocol ranges do not overlap",
			}
		}
		return transport.InitializeResult{

			Protocol: protocol,
			Name:     "lark-channel-plugin",
			Version:  "0.1.0",
			Provider: "lark",
			Capabilities: []string{
				"messaging.receive",
				"messaging.send",
				"messaging.longconn",
				"messaging.rich-content",
				"messaging.resources",
				"messaging.cards",
				"messaging.groups",
			},
		}, nil
	})
	peer.Handle("health", func(_ context.Context, _ json.RawMessage) (any, error) {
		return transport.HealthResult{OK: true}, nil

	})
	peer.Handle(pluginrpc.MethodResolveAuthentication, func(ctx context.Context, params json.RawMessage) (any, error) {
		var req model.ResolveChannelAuthenticationRequest
		if err := protojson.Unmarshal(params, &req); err != nil {
			return nil, &transport.RPCError{Code: transport.CodeInvalidParams, Message: err.Error()}
		}
		credential, identity, err := resolver.Resolve(ctx, &req)
		if err != nil {
			return nil, &transport.RPCError{Code: transport.CodeUnauthorized, Message: err.Error()}

		}
		return &model.ResolveChannelAuthenticationResponse{Authentication: credential.Mode, ServiceIdentity: identity}, nil
	})
	peer.Handle(pluginrpc.MethodValidateApplication, func(ctx context.Context, params json.RawMessage) (any, error) {
		var req model.ValidateChannelAppRequest
		if err := protojson.Unmarshal(params, &req); err != nil {
			return nil, &transport.RPCError{Code: transport.CodeInvalidParams, Message: err.Error()}

		}
		return authentication.Validate(ctx, &req), nil
	})
	peer.Handle(pluginrpc.MethodSetupConnectionOpen, func(ctx context.Context, params json.RawMessage) (any, error) {
		var req model.OpenChannelSetupConnectionRequest
		if err := protojson.Unmarshal(params, &req); err != nil {
			return nil, &transport.RPCError{Code: transport.CodeInvalidParams, Message: err.Error()}

		}
		return authentication.Open(ctx, &req)
	})
	peer.Handle(pluginrpc.MethodSetupConnectionClose, func(_ context.Context, params json.RawMessage) (any, error) {
		var req model.CloseChannelSetupConnectionRequest
		if err := protojson.Unmarshal(params, &req); err != nil {
			return nil, &transport.RPCError{Code: transport.CodeInvalidParams, Message: err.Error()}

		}
		return authentication.Close(req.GetConnectionId()), nil
	})
	peer.Handle(pluginrpc.MethodBindingStart, func(ctx context.Context, params json.RawMessage) (any, error) {
		var req model.BindingStartRequest
		if err := protojson.Unmarshal(params, &req); err != nil {
			return nil, &transport.RPCError{Code: transport.CodeInvalidParams, Message: err.Error()}

		}
		return rt.StartBinding(ctx, &req)
	})
	peer.Handle(pluginrpc.MethodBindingStop, func(ctx context.Context, params json.RawMessage) (any, error) {
		var req model.BindingStopRequest
		if err := protojson.Unmarshal(params, &req); err != nil {
			return nil, &transport.RPCError{Code: transport.CodeInvalidParams, Message: err.Error()}

		}
		return rt.StopBinding(ctx, &req)
	})
	peer.Handle(pluginrpc.MethodDeliver, func(ctx context.Context, params json.RawMessage) (any, error) {
		var req model.DeliveryRequest
		if err := protojson.Unmarshal(params, &req); err != nil {
			return nil, &transport.RPCError{Code: transport.CodeInvalidParams, Message: err.Error()}

		}
		return rt.Deliver(ctx, &req)
	})
	peer.Handle(pluginrpc.MethodResourceFetch, func(ctx context.Context, params json.RawMessage) (any, error) {
		var req model.ResourceFetchRequest
		if err := protojson.Unmarshal(params, &req); err != nil {
			return nil, &transport.RPCError{Code: transport.CodeInvalidParams, Message: err.Error()}

		}
		return rt.FetchResource(ctx, &req)
	})
	peer.Handle(pluginrpc.MethodResourceUpload, func(ctx context.Context, params json.RawMessage) (any, error) {
		var req model.ResourceUploadRequest
		if err := protojson.Unmarshal(params, &req); err != nil {
			return nil, &transport.RPCError{Code: transport.CodeInvalidParams, Message: err.Error()}

		}
		return rt.UploadResource(ctx, &req)
	})
	peer.Handle(pluginrpc.MethodAutomationSync, func(ctx context.Context, params json.RawMessage) (any, error) {
		var req model.SyncAutomationTriggerRequest
		if err := protojson.Unmarshal(params, &req); err != nil {
			return nil, &transport.RPCError{Code: transport.CodeInvalidParams, Message: err.Error()}

		}
		return rt.SyncAutomationTrigger(ctx, &req)
	})
	peer.Handle("shutdown", func(_ context.Context, _ json.RawMessage) (any, error) {
		go func() {
			time.Sleep(100 * time.Millisecond)
			authentication.Shutdown()
			if closeProvider != nil {
				closeProvider()
			}
			os.Exit(0)
		}()
		return map[string]any{"ok": true}, nil
	})

	if err := peer.Serve(context.Background()); err != nil {
		log.Printf("lark plugin exited: %v", err)
	}
}
