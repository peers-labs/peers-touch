package providerv1

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"sync"

	"github.com/peers-labs/peers-touch/packages/sdk/go/pluginrpc"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

// Serve speaks the public stdio contract without importing any Station code.
func Serve(ctx context.Context, input io.Reader, output io.Writer, backend Backend) error {
	descriptor, err := backend.Describe(ctx, &DescribeRequest{Protocol: Protocol})
	if err != nil {
		return errors.New("provider description failed")
	}
	if err := ValidateDescriptor(descriptor); err != nil {
		return err
	}
	connector, hasConnector := backend.(Connector)
	if HasCapability(descriptor, "connect") && !hasConnector {
		return errors.New("declared connection check is not implemented")
	}
	modelLister, hasModelLister := backend.(ModelLister)
	if HasCapability(descriptor, "list_models") && !hasModelLister {
		return errors.New("declared model discovery is not implemented")
	}
	peer := pluginrpc.NewPeer(input, output, 16)
	lifetime, stop := context.WithCancel(ctx)
	defer stop()
	peer.Handle(pluginrpc.MethodInitialize, func(ctx context.Context, raw json.RawMessage) (any, error) {
		var req pluginrpc.InitializeParams
		if json.Unmarshal(raw, &req) != nil || req.ProtocolMin > 1 || req.ProtocolMax < 1 {
			return nil, &pluginrpc.RPCError{Code: pluginrpc.CodeInvalidRequest, Message: "unsupported transport protocol"}
		}
		// PPL-D11: a managed generation presents its token before the host
		// is allowed to describe/register the plugin. Empty token is a
		// legacy (off) package and is a no-op.
		if err := EnrollFromEnv(ctx, peer, descriptor); err != nil {
			var rpcErr *pluginrpc.RPCError
			if errors.As(err, &rpcErr) {
				return nil, rpcErr
			}
			return nil, &pluginrpc.RPCError{Code: pluginrpc.CodeUnauthorized, Message: "plugin enrollment failed"}
		}
		return pluginrpc.InitializeResult{Protocol: 1, Provider: "provider"}, nil
	})
	peer.Handle(pluginrpc.MethodHealth, func(context.Context, json.RawMessage) (any, error) {
		return pluginrpc.HealthResult{OK: true}, nil
	})
	peer.Handle(pluginrpc.MethodShutdown, func(context.Context, json.RawMessage) (any, error) {
		stop()
		return struct{}{}, nil
	})
	register := func(method string, newRequest func() proto.Message, handler func(context.Context, proto.Message) (proto.Message, error)) {
		peer.Handle(method, func(ctx context.Context, raw json.RawMessage) (any, error) {
			req := newRequest()
			if err := protojson.Unmarshal(raw, req); err != nil {
				return nil, &pluginrpc.RPCError{Code: pluginrpc.CodeInvalidParams, Message: "invalid provider parameters"}
			}
			result, err := handler(ctx, req)
			if err != nil {
				return nil, &pluginrpc.RPCError{Code: pluginrpc.CodeRejected, Message: "provider operation failed"}
			}
			return marshal(result)
		})
	}
	register(MethodDescribe, func() proto.Message { return &DescribeRequest{} }, func(ctx context.Context, req proto.Message) (proto.Message, error) {
		if req.(*DescribeRequest).Protocol != Protocol {
			return nil, errors.New("unsupported provider protocol")
		}
		return proto.Clone(descriptor), nil
	})
	if HasCapability(descriptor, "connect") {
		register(MethodConnect, func() proto.Message { return &ConnectRequest{} }, func(ctx context.Context, req proto.Message) (proto.Message, error) {
			return connector.Connect(ctx, req.(*ConnectRequest))
		})
	}
	if HasCapability(descriptor, "list_models") {
		register(MethodListModels, func() proto.Message { return &ListModelsRequest{} }, func(ctx context.Context, req proto.Message) (proto.Message, error) {
			return modelLister.ListModels(ctx, req.(*ListModelsRequest))
		})
	}
	var mu sync.Mutex
	active := make(map[string]context.CancelFunc)
	register(MethodGenerate, func() proto.Message { return &GenerateRequest{} }, func(ctx context.Context, message proto.Message) (proto.Message, error) {
		req := message.(*GenerateRequest)
		if req.RequestId == "" || req.Connection == nil || req.Model == "" {
			return nil, errors.New("generation identity, connection and model are required")
		}
		if req.Stream && !HasCapability(descriptor, "stream") {
			return nil, errors.New("streaming is not declared")
		}
		ctx, cancel := context.WithCancel(ctx)
		mu.Lock()
		if active[req.RequestId] != nil {
			mu.Unlock()
			cancel()
			return nil, errors.New("duplicate generation")
		}
		active[req.RequestId] = cancel
		mu.Unlock()
		defer func() { cancel(); mu.Lock(); delete(active, req.RequestId); mu.Unlock() }()
		var sequence uint64
		var emitMu sync.Mutex
		var emitErr error
		emit := func(event *StreamEvent) error {
			emitMu.Lock()
			defer emitMu.Unlock()
			if emitErr != nil {
				return emitErr
			}
			if err := ctx.Err(); err != nil {
				return err
			}
			if event == nil || !req.Stream {
				emitErr = errors.New("unexpected stream event")
				cancel()
				return emitErr
			}
			sequence++
			event = proto.Clone(event).(*StreamEvent)
			event.RequestId, event.Sequence = req.RequestId, sequence
			raw, err := marshal(event)
			if err == nil {
				_, err = peer.Call(ctx, MethodEvent, raw)
			}
			if err != nil {
				emitErr = err
				cancel()
			}
			return err
		}
		result, err := backend.Generate(ctx, req, emit)
		emitMu.Lock()
		streamErr := emitErr
		emitMu.Unlock()
		if streamErr != nil {
			return nil, streamErr
		}
		if ctx.Err() != nil {
			return &GenerateResponse{Error: &ProviderError{Kind: "cancelled"}}, nil
		}
		if err != nil {
			var typed *Error
			if errors.As(err, &typed) {
				return &GenerateResponse{Error: typed.Details}, nil
			}
			return &GenerateResponse{Error: &ProviderError{Kind: "internal", Message: "provider generation failed"}}, nil
		}
		return result, nil
	})
	register(MethodCancel, func() proto.Message { return &CancelRequest{} }, func(_ context.Context, message proto.Message) (proto.Message, error) {
		mu.Lock()
		cancel := active[message.(*CancelRequest).RequestId]
		if cancel != nil {
			cancel()
		}
		mu.Unlock()
		return &CancelResponse{Cancelled: cancel != nil}, nil
	})
	return peer.Serve(lifetime)
}
