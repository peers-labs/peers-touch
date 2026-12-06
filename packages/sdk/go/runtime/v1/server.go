package runtimev1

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

type runtimePeer struct{ *pluginrpc.Peer }

func (p runtimePeer) OnMethod(method string, handler pluginrpc.RequestHandler) {
	p.Handle(method, handler)
}

// Serve uses the shared stdio RPC owner; it adds no session or credential store.
func Serve(ctx context.Context, input io.Reader, output io.Writer, executor Executor) error {
	descriptor, err := executor.Describe(ctx, &DescribeRequest{Protocol: Protocol})
	if err != nil {
		return errors.New("runtime description failed")
	}
	if err := ValidateDescriptor(descriptor); err != nil {
		return err
	}
	descriptor = proto.Clone(descriptor).(*DescribeResponse)
	lister, hasLister := executor.(NativeModelLister)
	if HasCapability(descriptor, "native_models") && !hasLister {
		return errors.New("declared native directory has no implementation")
	}
	reader, hasReader := executor.(NativeOutputReader)
	if HasCapability(descriptor, "output_reader") && !hasReader {
		return errors.New("declared native output reader has no implementation")
	}
	peer := pluginrpc.NewPeer(input, output, 16)
	lifetime, stop := context.WithCancel(ctx)
	defer stop()
	peer.Handle(pluginrpc.MethodInitialize, func(_ context.Context, raw json.RawMessage) (any, error) {
		var req pluginrpc.InitializeParams
		if json.Unmarshal(raw, &req) != nil || req.ProtocolMin > 1 || req.ProtocolMax < 1 {
			return nil, &pluginrpc.RPCError{Code: pluginrpc.CodeInvalidRequest, Message: "unsupported transport protocol"}
		}
		return pluginrpc.InitializeResult{Protocol: 1, Provider: "runtime"}, nil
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
			if protojson.Unmarshal(raw, req) != nil {
				return nil, &pluginrpc.RPCError{Code: pluginrpc.CodeInvalidParams, Message: "invalid runtime parameters"}
			}
			result, err := handler(ctx, req)
			if err != nil {
				return nil, &pluginrpc.RPCError{Code: pluginrpc.CodeRejected, Message: "runtime operation failed"}
			}
			return marshal(result)
		})
	}
	register(MethodDescribe, func() proto.Message { return &DescribeRequest{} }, func(_ context.Context, message proto.Message) (proto.Message, error) {
		if message.(*DescribeRequest).Protocol != Protocol {
			return nil, errors.New("unsupported runtime protocol")
		}
		return proto.Clone(descriptor), nil
	})
	type execution struct {
		cancel context.CancelFunc
		done   chan struct{}
	}
	var mu sync.Mutex
	active := make(map[string]*execution)
	begin := func(ctx context.Context, requestID string) (context.Context, context.CancelFunc, func(), error) {
		ctx, cancel := context.WithCancel(ctx)
		task := &execution{cancel: cancel, done: make(chan struct{})}
		mu.Lock()
		if active[requestID] != nil {
			mu.Unlock()
			cancel()
			return nil, nil, nil, errors.New("duplicate runtime operation")
		}
		active[requestID] = task
		mu.Unlock()
		return ctx, cancel, func() {
			cancel()
			mu.Lock()
			delete(active, requestID)
			close(task.done)
			mu.Unlock()
		}, nil
	}
	if HasCapability(descriptor, "native_models") {
		register(MethodListNativeModels, func() proto.Message { return &ListNativeModelsRequest{} }, func(ctx context.Context, message proto.Message) (proto.Message, error) {
			req := message.(*ListNativeModelsRequest)
			if err := validateDirectoryRequest(req, descriptor); err != nil {
				return nil, err
			}
			ctx, _, finish, err := begin(ctx, req.RequestId)
			if err != nil {
				return nil, err
			}
			defer finish()
			out, err := lister.ListNativeModels(ctx, req)
			if err != nil {
				return &ListNativeModelsResponse{Error: &RuntimeError{Kind: "unavailable"}}, nil
			}
			if err := validateNativeModels(out); err != nil {
				return nil, err
			}
			return out, nil
		})
	}
	if HasCapability(descriptor, "output_reader") {
		register(MethodReadNativeOutput, func() proto.Message { return &ReadNativeOutputRequest{} },
			func(ctx context.Context, message proto.Message) (proto.Message, error) {
				request := message.(*ReadNativeOutputRequest)
				if err := validateOutputRead(request, descriptor); err != nil {
					return nil, err
				}
				ctx, _, finish, err := begin(ctx, request.RequestId)
				if err != nil {
					return nil, err
				}
				defer finish()
				original := proto.Clone(request).(*ReadNativeOutputRequest)
				out, err := reader.ReadNativeOutput(ctx, request)
				if err != nil {
					return &ReadNativeOutputResponse{Error: &RuntimeError{Kind: "unavailable"}}, nil
				}
				if err := validateOutputChunk(original, out); err != nil {
					return nil, err
				}
				return out, nil
			})
	}
	register(MethodExecute, func() proto.Message { return &ExecuteRequest{} }, func(ctx context.Context, message proto.Message) (proto.Message, error) {
		req := message.(*ExecuteRequest)
		if err := validateRequest(req, descriptor); err != nil {
			return nil, err
		}
		ctx, cancel, finish, err := begin(ctx, req.RequestId)
		if err != nil {
			return nil, err
		}
		defer finish()
		original := proto.Clone(req).(*ExecuteRequest)
		executeCtx, finishCallbacks := executeCallbackScope(ctx, original, descriptor, runtimePeer{peer})
		var emitMu sync.Mutex
		var sequence uint64
		var emitErr error
		var sessionReady bool
		emit := func(event *Event) error {
			emitMu.Lock()
			defer emitMu.Unlock()
			if emitErr != nil {
				return emitErr
			}
			send := func() error {
				if err := executeCtx.Err(); err != nil {
					return err
				}
				if event == nil || !original.Stream {
					return errors.New("unexpected runtime event")
				}
				if err := validateEvent(event, descriptor); err != nil {
					return err
				}
				if HasCapability(descriptor, "session_input") && original.Review == nil &&
					!sessionReady && event.Type != "session_created" {
					return errors.New("runtime must acknowledge its actual session before current work")
				}
				if event.Type == "session_created" && sessionReady && HasCapability(descriptor, "session_input") {
					return errors.New("runtime repeated its current session input handoff")
				}
				sequence++
				event = proto.Clone(event).(*Event)
				event.RequestId, event.Sequence = original.RequestId, sequence
				raw, err := marshal(event)
				if err != nil {
					return err
				}
				reply, err := peer.Call(executeCtx, MethodEvent, raw)
				if err != nil {
					return err
				}
				if event.Type == "session_created" && HasCapability(descriptor, "session_input") {
					var ack sessionInputAcknowledgement
					if json.Unmarshal(reply, &ack) != nil {
						return errors.New("runtime session input acknowledgement is invalid")
					}
					var inputs []*ContextInput
					for _, body := range ack.ContextInputs {
						input := &ContextInput{}
						if protojson.Unmarshal(body, input) != nil {
							return errors.New("runtime current session context is invalid")
						}
						inputs = append(inputs, input)
					}
					combined := append(append([]*ContextInput(nil), original.ContextInputs...), inputs...)
					if err := ValidateInputs(combined, original.InputFiles); err != nil {
						return err
					}
					original.ContextInputs = combined
					req.ContextInputs = append(req.ContextInputs, inputs...)
					sessionReady = true
				}
				return nil
			}
			emitErr = send()
			if emitErr != nil {
				cancel()
			}
			return emitErr
		}
		result, err := executor.Execute(executeCtx, req, emit)
		executionErr := executeCtx.Err()
		callbackErr := finishCallbacks()
		emitMu.Lock()
		streamErr := emitErr
		emitMu.Unlock()
		if streamErr != nil {
			return nil, streamErr
		}
		if HasCapability(descriptor, "session_input") && original.Review == nil && original.Stream &&
			!sessionReady && err == nil && executionErr == nil {
			return nil, errors.New("runtime completed before current session input")
		}
		if callbackErr != nil {
			return nil, callbackErr
		}
		if executionErr != nil {
			return &ExecuteResponse{Status: "cancelled", Error: &RuntimeError{Kind: "cancelled"}}, nil
		}
		if err != nil {
			var typed *Error
			if errors.As(err, &typed) {
				return &ExecuteResponse{Status: "failed", Error: typed.Details}, nil
			}
			return &ExecuteResponse{Status: "failed", Error: &RuntimeError{Kind: "internal"}}, nil
		}
		if result != nil && result.Error == nil && result.Status == "completed" {
			if err := validateSkillReceipts(original, result, descriptor); err != nil {
				return nil, err
			}
			if err := validateInputReceipts(original, result, descriptor); err != nil {
				return nil, err
			}
		}
		return result, nil
	})
	register(MethodCancel, func() proto.Message { return &CancelRequest{} }, func(ctx context.Context, message proto.Message) (proto.Message, error) {
		mu.Lock()
		task := active[message.(*CancelRequest).RequestId]
		if task != nil {
			task.cancel()
		}
		mu.Unlock()
		if task != nil {
			select {
			case <-task.done:
			case <-ctx.Done():
				return nil, ctx.Err()
			}
		}
		return &CancelResponse{Cancelled: task != nil}, nil
	})
	return peer.Serve(lifetime)
}
