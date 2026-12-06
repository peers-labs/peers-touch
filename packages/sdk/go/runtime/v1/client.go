package runtimev1

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"time"

	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

type EventSink func(context.Context, *Event) error

// SessionInputHandler returns current, journal-backed context after the actual
// session binding has been acknowledged. It is not a vendor Hook callback.
type SessionInputHandler func(context.Context, string) ([]*ContextInput, error)

type sessionInputAcknowledgement struct {
	ContextInputs []json.RawMessage `json:"context_inputs,omitempty"`
}

type pendingExecution struct {
	mu             sync.Mutex
	sequence       uint64
	bytes          int
	content        strings.Builder
	sessionID      string
	nativeTurnID   string
	descriptor     *DescribeResponse
	sink           EventSink
	err            error
	cancel         context.CancelFunc
	context        context.Context
	approval       NativeApprovalHandler
	approvals      map[string]bool
	callbackActive int
	hook           NativeHookHandler
	hooks          map[string]bool
	closed         bool
	sessionInput   SessionInputHandler
	sessionReady   bool
	contextInputs  []*ContextInput
}

type Client struct {
	transport Transport
	mu        sync.Mutex
	pending   map[string]*pendingExecution
}

func NewClient(transport Transport) *Client {
	client := &Client{transport: transport, pending: make(map[string]*pendingExecution)}
	transport.OnMethod(MethodEvent, client.event)
	transport.OnMethod(MethodNativeApproval, client.approval)
	transport.OnMethod(MethodNativeHook, client.hook)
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

func (c *Client) Cancel(ctx context.Context, requestID string) (*CancelResponse, error) {
	out := &CancelResponse{}
	err := call(ctx, c.transport, MethodCancel, &CancelRequest{RequestId: requestID}, out)
	return out, err
}

func (c *Client) ListNativeModels(ctx context.Context, descriptor *DescribeResponse, request *ListNativeModelsRequest) (*ListNativeModelsResponse, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if err := ValidateDescriptor(descriptor); err != nil {
		return nil, err
	}
	if err := validateDirectoryRequest(request, descriptor); err != nil {
		return nil, err
	}
	request = proto.Clone(request).(*ListNativeModelsRequest)
	descriptor = proto.Clone(descriptor).(*DescribeResponse)
	queryCtx, stop := context.WithCancel(ctx)
	defer stop()
	pending := &pendingExecution{cancel: stop, descriptor: descriptor}
	c.mu.Lock()
	if c.pending[request.RequestId] != nil {
		c.mu.Unlock()
		return nil, errors.New("duplicate runtime request ID")
	}
	c.pending[request.RequestId] = pending
	c.mu.Unlock()
	defer func() { c.mu.Lock(); delete(c.pending, request.RequestId); c.mu.Unlock() }()
	out := &ListNativeModelsResponse{}
	err := call(queryCtx, c.transport, MethodListNativeModels, request, out)
	if queryCtx.Err() != nil {
		cancelCtx, cancel := context.WithTimeout(context.Background(), time.Second)
		_, cancelErr := c.Cancel(cancelCtx, request.RequestId)
		cancel()
		if cancelErr != nil {
			return nil, errors.Join(ErrCancellationUnconfirmed, ctx.Err())
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		pending.mu.Lock()
		defer pending.mu.Unlock()
		return nil, pending.err
	}
	if err == nil {
		err = validateNativeModels(out)
	}
	return out, err
}

func (c *Client) Execute(ctx context.Context, descriptor *DescribeResponse, request *ExecuteRequest, sink EventSink) (*ExecuteResponse, error) {
	return c.execute(ctx, descriptor, request, sink, nil, nil, nil)
}

func (c *Client) ExecuteWithApproval(ctx context.Context, descriptor *DescribeResponse, request *ExecuteRequest,
	sink EventSink, approval NativeApprovalHandler,
) (*ExecuteResponse, error) {
	if request == nil || approval == nil {
		return nil, errors.New("interactive runtime requires its native approval handler")
	}
	request = proto.Clone(request).(*ExecuteRequest)
	request.Interactive = true
	return c.execute(ctx, descriptor, request, sink, approval, nil, nil)
}

// ExecuteWithCallbacks uses the same invocation, stream and cancellation
// owner for permission decisions and native lifecycle judgements.
func (c *Client) ExecuteWithCallbacks(ctx context.Context, descriptor *DescribeResponse, request *ExecuteRequest,
	sink EventSink, approval NativeApprovalHandler, hook NativeHookHandler,
) (*ExecuteResponse, error) {
	if request == nil {
		return nil, errors.New("runtime request is missing")
	}
	request = proto.Clone(request).(*ExecuteRequest)
	request.Interactive, request.NativeHooks = approval != nil, hook != nil
	return c.execute(ctx, descriptor, request, sink, approval, hook, nil)
}

// ExecuteWithSessionInput uses the original session event ACK as the input
// handoff. The executor emits session_created before preparing current inputs,
// and Serve appends the acknowledged sources to its original ExecuteRequest.
func (c *Client) ExecuteWithSessionInput(ctx context.Context, descriptor *DescribeResponse, request *ExecuteRequest,
	sink EventSink, approval NativeApprovalHandler, hook NativeHookHandler, input SessionInputHandler,
) (*ExecuteResponse, error) {
	if request == nil || input == nil || sink == nil || !HasCapability(descriptor, "session_input") {
		return nil, errors.New("runtime cannot await its original session input")
	}
	request = proto.Clone(request).(*ExecuteRequest)
	request.Interactive, request.NativeHooks = approval != nil, hook != nil
	return c.execute(ctx, descriptor, request, sink, approval, hook, input)
}

func (c *Client) execute(ctx context.Context, descriptor *DescribeResponse, request *ExecuteRequest,
	sink EventSink, approval NativeApprovalHandler, hook NativeHookHandler, input SessionInputHandler,
) (*ExecuteResponse, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if err := ValidateDescriptor(descriptor); err != nil {
		return nil, err
	}
	if request == nil {
		return nil, errors.New("runtime request is missing")
	}
	request = proto.Clone(request).(*ExecuteRequest)
	descriptor = proto.Clone(descriptor).(*DescribeResponse)
	request.Stream = sink != nil
	if err := validateRequest(request, descriptor); err != nil {
		return nil, err
	}
	if request.Interactive != (approval != nil) {
		return nil, errors.New("native approval request and host handler differ")
	}
	if request.NativeHooks != (hook != nil) {
		return nil, errors.New("native Hook request and host handler differ")
	}
	execCtx, stop := context.WithCancel(ctx)
	defer stop()
	pending := &pendingExecution{sink: sink, cancel: stop, context: execCtx, descriptor: descriptor, sessionID: request.SessionId,
		approval: approval, approvals: make(map[string]bool), hook: hook, hooks: make(map[string]bool),
		sessionInput: input}
	c.mu.Lock()
	if c.pending[request.RequestId] != nil {
		c.mu.Unlock()
		return nil, errors.New("duplicate runtime request ID")
	}
	c.pending[request.RequestId] = pending
	c.mu.Unlock()
	defer func() { c.mu.Lock(); delete(c.pending, request.RequestId); c.mu.Unlock() }()
	out := &ExecuteResponse{}
	err := call(execCtx, c.transport, MethodExecute, request, out)
	if execCtx.Err() != nil {
		cancelCtx, cancel := context.WithTimeout(context.Background(), time.Second)
		_, cancelErr := c.Cancel(cancelCtx, request.RequestId)
		cancel()
		if cancelErr != nil {
			return nil, errors.Join(ErrCancellationUnconfirmed, ctx.Err())
		}
	}
	pending.mu.Lock()
	defer pending.mu.Unlock()
	pending.closed = true
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if pending.err != nil {
		return nil, pending.err
	}
	if pending.callbackActive != 0 {
		return nil, errors.New("runtime completed before its native callback wait ended")
	}
	if err != nil {
		return nil, err
	}
	if input != nil && !pending.sessionReady {
		return nil, errors.New("runtime completed without awaiting current session input")
	}
	if out.Error != nil {
		return nil, &Error{Details: out.Error}
	}
	if out.Status != "completed" || strings.TrimSpace(out.Content) == "" || len(out.Content) > 2*1024*1024 {
		return nil, errors.New("runtime has no valid completed result")
	}
	if pending.content.Len() > 0 && pending.content.String() != out.Content {
		return nil, errors.New("runtime result differs from acknowledged text")
	}
	if (pending.sessionID != "" && out.SessionId != pending.sessionID) ||
		(out.SessionId != "" && !HasCapability(descriptor, "native_resume")) {
		return nil, errors.New("runtime replaced the native session")
	}
	if err := validateSkillReceipts(request, out, descriptor); err != nil {
		return nil, err
	}
	request.ContextInputs = append(request.ContextInputs, pending.contextInputs...)
	if err := ValidateInputs(request.ContextInputs, request.InputFiles); err != nil {
		return nil, err
	}
	if err := validateInputReceipts(request, out, descriptor); err != nil {
		return nil, err
	}
	return out, nil
}

func (c *Client) event(ctx context.Context, raw json.RawMessage) (any, error) {
	event := &Event{}
	if protojson.Unmarshal(raw, event) != nil {
		return nil, errors.New("invalid runtime event")
	}
	c.mu.Lock()
	pending := c.pending[event.RequestId]
	c.mu.Unlock()
	if pending == nil {
		return nil, errors.New("unknown runtime request")
	}
	pending.mu.Lock()
	defer pending.mu.Unlock()
	if pending.err != nil || pending.closed {
		if pending.err == nil {
			return nil, errors.New("runtime event arrived after execution ended")
		}
		return nil, pending.err
	}
	ack := sessionInputAcknowledgement{}
	accept := func() error {
		if event.Sequence != pending.sequence+1 || pending.sink == nil {
			return errors.New("invalid runtime event sequence")
		}
		if err := validateEvent(event, pending.descriptor); err != nil {
			return err
		}
		if pending.sessionInput != nil && !pending.sessionReady && event.Type != "session_created" {
			return errors.New("runtime emitted work before awaiting current session input")
		}
		if activity := event.Activity; activity != nil && activity.SessionId != "" &&
			(activity.SessionId != pending.sessionID) {
			return errors.New("runtime activity replaced its original native session")
		}
		if activity := event.Activity; activity != nil && activity.NativeTurnId != "" {
			if pending.nativeTurnID != "" && pending.nativeTurnID != activity.NativeTurnId {
				return errors.New("runtime activity replaced its original native Turn")
			}
			pending.nativeTurnID = activity.NativeTurnId
		}
		pending.bytes += len(raw)
		if pending.bytes > 2*1024*1024 || event.Sequence > 10000 {
			return errors.New("runtime events exceed their bound")
		}
		if event.SessionId != "" {
			if pending.sessionID != "" && pending.sessionID != event.SessionId {
				return errors.New("runtime changed the native session")
			}
			pending.sessionID = event.SessionId
		}
		if event.Type == "text_delta" {
			pending.content.WriteString(event.Content)
		}
		pending.sequence = event.Sequence
		if err := pending.sink(ctx, event); err != nil {
			return err
		}
		if pending.sessionInput != nil && event.Type == "session_created" {
			if pending.sessionReady {
				return errors.New("runtime repeated its current session input handoff")
			}
			inputs, err := pending.sessionInput(pending.context, event.SessionId)
			if err != nil {
				return err
			}
			if err := ValidateInputs(inputs, nil); err != nil {
				return err
			}
			for _, input := range inputs {
				frozen := proto.Clone(input).(*ContextInput)
				body, err := protojson.Marshal(frozen)
				if err != nil {
					return err
				}
				ack.ContextInputs = append(ack.ContextInputs, body)
				pending.contextInputs = append(pending.contextInputs, frozen)
			}
			pending.sessionReady = true
		}
		return nil
	}
	pending.err = accept()
	if pending.err != nil {
		pending.cancel()
	}
	return ack, pending.err
}
