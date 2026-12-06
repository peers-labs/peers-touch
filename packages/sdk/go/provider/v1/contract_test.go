package providerv1

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/packages/sdk/go/pluginrpc"
	"go.uber.org/goleak"
	"google.golang.org/protobuf/encoding/protojson"
)

func TestMain(m *testing.M) { goleak.VerifyTestMain(m) }

type peerTransport struct{ *pluginrpc.Peer }

func (p peerTransport) OnMethod(method string, h pluginrpc.RequestHandler) { p.Handle(method, h) }

type testBackend struct {
	generate func(context.Context, *GenerateRequest, func(*StreamEvent) error) (*GenerateResponse, error)
}

func (testBackend) Describe(context.Context, *DescribeRequest) (*DescribeResponse, error) {
	return &DescribeResponse{Protocol: Protocol, PluginId: "test", Version: "1", Kind: "http",
		Capabilities: []string{"connect", "list_models", "generate", "cancel", "stream"}}, nil
}
func (testBackend) Connect(context.Context, *ConnectRequest) (*ConnectResponse, error) {
	return &ConnectResponse{Ready: true}, nil
}
func (testBackend) ListModels(context.Context, *ListModelsRequest) (*ListModelsResponse, error) {
	return &ListModelsResponse{Models: []*Model{{Id: "m", ContextWindow: 8192}}}, nil
}
func (b testBackend) Generate(ctx context.Context, req *GenerateRequest, emit func(*StreamEvent) error) (*GenerateResponse, error) {
	return b.generate(ctx, req, emit)
}

func sdkPair(t *testing.T, backend Backend) *Client {
	t.Helper()
	host, plugin := net.Pipe()
	peer := pluginrpc.NewPeer(host, host, 8)
	done := make(chan struct{}, 2)
	go func() { _ = peer.Serve(context.Background()); done <- struct{}{} }()
	go func() { _ = Serve(context.Background(), plugin, plugin, backend); done <- struct{}{} }()
	t.Cleanup(func() {
		peer.Close()
		plugin.Close()
		for i := 0; i < 2; i++ {
			select {
			case <-done:
			case <-time.After(time.Second):
				t.Error("SDK did not stop")
			}
		}
	})
	return NewClient(peerTransport{peer})
}

func request() *GenerateRequest {
	return &GenerateRequest{Connection: &Connection{ProviderId: "p"}, Model: "m"}
}

func TestContractStreamAndFinalResult(t *testing.T) {
	client := sdkPair(t, testBackend{generate: func(ctx context.Context, req *GenerateRequest, emit func(*StreamEvent) error) (*GenerateResponse, error) {
		for _, kind := range []string{"text_delta", "reasoning_delta", "tool_call_delta"} {
			if err := emit(&StreamEvent{Type: kind, Content: "part", ToolCall: &ToolCall{Id: "c", Name: "lookup"}}); err != nil {
				return nil, err
			}
		}
		return &GenerateResponse{Content: "complete", Model: "m", FinishReason: "tool_calls",
			ToolCalls: []*ToolCall{{Id: "c", Name: "lookup", Arguments: `{}`}}, Usage: &Usage{InputTokens: 3, OutputTokens: 2}}, nil
	}})
	if _, err := client.Describe(context.Background()); err != nil {
		t.Fatal(err)
	}
	if result, err := client.Connect(context.Background(), request().Connection); err != nil || !result.Ready {
		t.Fatalf("connect: %v", err)
	}
	if result, err := client.ListModels(context.Background(), request().Connection); err != nil || len(result.Models) != 1 {
		t.Fatalf("models: %v", err)
	}
	req := request()
	sequence := uint64(0)
	identity := ""
	result, err := client.Generate(context.Background(), req, func(_ context.Context, event *StreamEvent) error {
		sequence++
		if identity == "" {
			identity = event.RequestId
		}
		if event.Sequence != sequence || event.RequestId != identity {
			t.Error("event correlation lost")
		}
		return nil
	})
	if err != nil || sequence != 3 || result.Content != "complete" || len(result.ToolCalls) != 1 || req.RequestId != "" {
		t.Fatalf("stream result: %+v %v", result, err)
	}
}

func TestContractCallbackFailureStopsUpstream(t *testing.T) {
	stopped := make(chan struct{})
	client := sdkPair(t, testBackend{generate: func(ctx context.Context, _ *GenerateRequest, emit func(*StreamEvent) error) (*GenerateResponse, error) {
		_ = emit(&StreamEvent{Type: "text_delta", Content: "x"})
		<-ctx.Done()
		close(stopped)
		return nil, ctx.Err()
	}})
	failure := errors.New("consumer stopped")
	if _, err := client.Generate(context.Background(), request(), func(context.Context, *StreamEvent) error { return failure }); !errors.Is(err, failure) {
		t.Fatalf("callback failure lost: %v", err)
	}
	select {
	case <-stopped:
	case <-time.After(time.Second):
		t.Fatal("upstream not stopped")
	}
}

func TestContractExplicitCancelAndDuplicateIdentity(t *testing.T) {
	started, stopped := make(chan struct{}), make(chan struct{})
	client := sdkPair(t, testBackend{generate: func(ctx context.Context, _ *GenerateRequest, _ func(*StreamEvent) error) (*GenerateResponse, error) {
		close(started)
		<-ctx.Done()
		close(stopped)
		return nil, ctx.Err()
	}})
	req := request()
	req.RequestId = "explicit"
	done := make(chan error, 1)
	go func() { _, err := client.Generate(context.Background(), req, nil); done <- err }()
	<-started
	if _, err := client.Generate(context.Background(), req, nil); err == nil {
		t.Fatal("duplicate ID accepted")
	}
	if result, err := client.Cancel(context.Background(), "explicit"); err != nil || !result.Cancelled {
		t.Fatalf("cancel: %v", err)
	}
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("cancel returned success")
		}
	case <-time.After(time.Second):
		t.Fatal("cancel blocked")
	}
	<-stopped
	if result, err := client.Cancel(context.Background(), "unknown"); err != nil || result.Cancelled {
		t.Fatalf("unknown cancel: %v", err)
	}
}

func TestContractRejectsOutOfOrderAndNullResults(t *testing.T) {
	for _, scenario := range []string{"sequence", "null", "finish"} {
		t.Run(scenario, func(t *testing.T) {
			host, plugin := net.Pipe()
			left, right := pluginrpc.NewPeer(host, host, 8), pluginrpc.NewPeer(plugin, plugin, 8)
			client := NewClient(peerTransport{left})
			right.Handle(MethodGenerate, func(ctx context.Context, raw json.RawMessage) (any, error) {
				req := &GenerateRequest{}
				if err := protojson.Unmarshal(raw, req); err != nil {
					return nil, err
				}
				if scenario == "sequence" {
					body, _ := marshal(&StreamEvent{RequestId: req.RequestId, Sequence: 2, Type: "text_delta"})
					_, _ = right.Call(ctx, MethodEvent, body)
				}
				if scenario == "null" {
					return nil, nil
				}
				return marshal(&GenerateResponse{})
			})
			done := make(chan struct{}, 2)
			go func() { _ = left.Serve(context.Background()); done <- struct{}{} }()
			go func() { _ = right.Serve(context.Background()); done <- struct{}{} }()
			t.Cleanup(func() { left.Close(); right.Close(); <-done; <-done })
			if _, err := client.Generate(context.Background(), request(), func(context.Context, *StreamEvent) error { return nil }); err == nil {
				t.Fatal("invalid result accepted")
			}
		})
	}
}

func TestContractTypedFailure(t *testing.T) {
	client := sdkPair(t, testBackend{generate: func(context.Context, *GenerateRequest, func(*StreamEvent) error) (*GenerateResponse, error) {
		return nil, &Error{Details: &ProviderError{Kind: "rate_limit", Retryable: true}}
	}})
	_, err := client.Generate(context.Background(), request(), nil)
	var typed *Error
	if !errors.As(err, &typed) || typed.Details.Kind != "rate_limit" {
		t.Fatalf("typed failure lost: %v", err)
	}
}
