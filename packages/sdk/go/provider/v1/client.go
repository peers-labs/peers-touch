package providerv1

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"sync"
	"time"

	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

type EventSink func(context.Context, *StreamEvent) error

type pendingGeneration struct {
	mu       sync.Mutex
	sequence uint64
	sink     EventSink
	err      error
	cancel   context.CancelFunc
}

type Client struct {
	transport Transport
	mu        sync.Mutex
	pending   map[string]*pendingGeneration
}

func NewClient(transport Transport) *Client {
	client := &Client{transport: transport, pending: make(map[string]*pendingGeneration)}
	transport.OnMethod(MethodEvent, client.event)
	return client
}

func (c *Client) Describe(ctx context.Context) (*DescribeResponse, error) {
	out := &DescribeResponse{}
	err := call(ctx, c.transport, MethodDescribe, &DescribeRequest{Protocol: Protocol}, out)
	if err == nil {
		err = ValidateDescriptor(out)
	}
	return out, err
}
func (c *Client) Connect(ctx context.Context, connection *Connection) (*ConnectResponse, error) {
	out := &ConnectResponse{}
	err := call(ctx, c.transport, MethodConnect, &ConnectRequest{Connection: connection}, out)
	return out, err
}
func (c *Client) ListModels(ctx context.Context, connection *Connection) (*ListModelsResponse, error) {
	out := &ListModelsResponse{}
	err := call(ctx, c.transport, MethodListModels, &ListModelsRequest{Connection: connection}, out)
	return out, err
}
func (c *Client) Cancel(ctx context.Context, requestID string) (*CancelResponse, error) {
	out := &CancelResponse{}
	err := call(ctx, c.transport, MethodCancel, &CancelRequest{RequestId: requestID}, out)
	return out, err
}
func (c *Client) Generate(ctx context.Context, request *GenerateRequest, sink EventSink) (*GenerateResponse, error) {
	if request == nil {
		return nil, fmt.Errorf("generation request is missing")
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	request = proto.Clone(request).(*GenerateRequest)
	if request.RequestId == "" {
		var nonce [16]byte
		if _, err := rand.Read(nonce[:]); err != nil {
			return nil, err
		}
		request.RequestId = hex.EncodeToString(nonce[:])
	}
	request.Stream = sink != nil
	generationCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	pending := &pendingGeneration{sink: sink, cancel: cancel}
	c.mu.Lock()
	if c.pending[request.RequestId] != nil {
		c.mu.Unlock()
		return nil, fmt.Errorf("duplicate provider request ID")
	}
	c.pending[request.RequestId] = pending
	c.mu.Unlock()
	defer func() { c.mu.Lock(); delete(c.pending, request.RequestId); c.mu.Unlock() }()
	out := &GenerateResponse{}
	err := call(generationCtx, c.transport, MethodGenerate, request, out)
	if generationCtx.Err() != nil {
		cancelCtx, cancel := context.WithTimeout(context.Background(), time.Second)
		_, _ = c.Cancel(cancelCtx, request.RequestId)
		cancel()
	}
	pending.mu.Lock()
	streamErr := pending.err
	pending.mu.Unlock()
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if streamErr != nil {
		return nil, streamErr
	}
	if err != nil {
		return nil, err
	}
	if out.Error != nil {
		return nil, &Error{Details: out.Error}
	}
	if out.FinishReason == "" {
		return nil, fmt.Errorf("provider result has no finish reason")
	}
	return out, nil
}
func (c *Client) event(ctx context.Context, raw json.RawMessage) (any, error) {
	event := &StreamEvent{}
	if protojson.Unmarshal(raw, event) != nil {
		return nil, fmt.Errorf("invalid provider event")
	}
	c.mu.Lock()
	pending := c.pending[event.RequestId]
	c.mu.Unlock()
	if pending == nil {
		return nil, fmt.Errorf("unknown provider request")
	}
	pending.mu.Lock()
	defer pending.mu.Unlock()
	if pending.err != nil {
		return nil, pending.err
	}
	if event.Sequence != pending.sequence+1 || pending.sink == nil {
		pending.err = fmt.Errorf("invalid provider event sequence")
		pending.cancel()
		return nil, pending.err
	}
	switch event.Type {
	case "text_delta", "reasoning_delta", "tool_call_delta":
	default:
		pending.err = fmt.Errorf("unsupported provider event type")
		pending.cancel()
		return nil, pending.err
	}
	pending.sequence = event.Sequence
	pending.err = pending.sink(ctx, event)
	if pending.err != nil {
		pending.cancel()
	}
	return struct{}{}, pending.err
}
