package runtimev1

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"strconv"
	"sync"

	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

type NativeApprovalHandler func(context.Context, *NativeApprovalRequest) (bool, error)
type approvalContextKey struct{}
type approvalRequester func(context.Context, *NativeApprovalRequest) (*NativeApprovalDecision, error)

// NativeRPCRequestIdentity preserves large numeric IDs without float decoding.
func NativeRPCRequestIdentity(raw []byte) (string, error) {
	if len(raw) == 0 || len(raw) > 1024 {
		return "", errors.New("native request identity is missing or exceeds its bound")
	}
	var text string
	if json.Unmarshal(raw, &text) == nil {
		if text == "" {
			return "", errors.New("native request identity is empty")
		}
		return "s:" + text, nil
	}
	number, err := strconv.ParseInt(string(raw), 10, 64)
	if err != nil {
		return "", errors.New("native request identity is not a string or integer")
	}
	return "n:" + strconv.FormatInt(number, 10), nil
}

func validateApproval(request *NativeApprovalRequest) error {
	if request == nil || request.ExecutionRequestId == "" || !boundedIdentity(request.ThreadId) ||
		!boundedIdentity(request.TurnId) || !boundedIdentity(request.ItemId) ||
		request.Method == "" || len(request.Method) > 512 || len(request.Params) == 0 ||
		len(request.Params) > 1024*1024 {
		return errors.New("native approval has no original request identity")
	}
	if _, err := NativeRPCRequestIdentity(request.Id); err != nil {
		return err
	}
	if request.Kind != "command_execution" && request.Kind != "file_change" {
		return errors.New("native approval kind is unsupported")
	}
	return nil
}

// RequestNativeApproval is available only inside this SDK's active Execute
// context. Executors must wait for it before performing the native action.
func RequestNativeApproval(ctx context.Context, request *NativeApprovalRequest) (*NativeApprovalDecision, error) {
	callback, ok := ctx.Value(approvalContextKey{}).(approvalRequester)
	if !ok {
		return nil, errors.New("this execution has no native approval channel")
	}
	return callback(ctx, request)
}

func (c *Client) approval(ctx context.Context, raw json.RawMessage) (any, error) {
	request := &NativeApprovalRequest{}
	if protojson.Unmarshal(raw, request) != nil {
		return nil, errors.New("invalid native approval callback")
	}
	c.mu.Lock()
	pending := c.pending[request.ExecutionRequestId]
	c.mu.Unlock()
	if pending == nil {
		return nil, errors.New("native approval has no active execution")
	}
	key, _ := NativeRPCRequestIdentity(request.Id)
	pending.mu.Lock()
	if pending.err != nil || pending.closed || pending.approval == nil || validateApproval(request) != nil ||
		!HasCapability(pending.descriptor, "native_approval") || pending.sessionID != request.ThreadId ||
		(pending.nativeTurnID != "" && pending.nativeTurnID != request.TurnId) ||
		pending.approvals[key] || len(pending.approvals)+len(pending.hooks) >= 10000 || pending.callbackActive >= 8 {
		failure := errors.New("native approval is unavailable, foreign or repeated")
		if pending.err == nil {
			pending.err = failure
		}
		pending.cancel()
		pending.mu.Unlock()
		return nil, failure
	}
	pending.approvals[key] = true
	pending.nativeTurnID = request.TurnId
	pending.callbackActive++
	pending.mu.Unlock()

	// Never hold the stream lock while waiting for a human decision.
	callbackCtx, stop := context.WithCancel(pending.context)
	defer stop()
	watch := context.AfterFunc(ctx, stop)
	defer watch()
	approved, err := pending.approval(callbackCtx, proto.Clone(request).(*NativeApprovalRequest))
	pending.mu.Lock()
	defer pending.mu.Unlock()
	pending.callbackActive--
	if err != nil {
		pending.err = err
		pending.cancel()
		return nil, err
	}
	if pending.closed || pending.err != nil || pending.sessionID != request.ThreadId {
		return nil, errors.New("native execution ended before its approval decision")
	}
	return marshal(&NativeApprovalDecision{Id: append([]byte(nil), request.Id...), Approved: approved})
}

// executeCallbackScope joins callbacks before the original Execute handler
// retires. Callback failure cannot be ignored by an executor.
func executeCallbackScope(ctx context.Context, request *ExecuteRequest, descriptor *DescribeResponse, transport Transport) (context.Context, func() error) {
	if !request.Interactive && !request.NativeHooks {
		return ctx, func() error { return nil }
	}
	scopeCtx, cancel := context.WithCancel(ctx)
	var mu sync.Mutex
	var workers sync.WaitGroup
	var failure error
	closed := false
	invoke := func(caller context.Context, send func(context.Context) error) error {
		mu.Lock()
		if closed || scopeCtx.Err() != nil {
			mu.Unlock()
			return errors.New("native callback execution is closed")
		}
		workers.Add(1)
		mu.Unlock()
		defer workers.Done()
		callbackCtx, stop := context.WithCancel(scopeCtx)
		defer stop()
		watch := context.AfterFunc(caller, stop)
		defer watch()
		err := send(callbackCtx)
		if err != nil {
			mu.Lock()
			if failure == nil {
				failure = err
			}
			mu.Unlock()
			cancel()
		}
		return err
	}
	callback := approvalRequester(func(caller context.Context, original *NativeApprovalRequest) (*NativeApprovalDecision, error) {
		decision := &NativeApprovalDecision{}
		err := invoke(caller, func(callbackCtx context.Context) error {
			if !request.Interactive {
				return errors.New("this execution has no native approval channel")
			}
			if original == nil {
				return errors.New("native approval request is missing")
			}
			input := proto.Clone(original).(*NativeApprovalRequest)
			if input.ExecutionRequestId != "" && input.ExecutionRequestId != request.RequestId {
				return errors.New("native approval replaced its execution")
			}
			input.ExecutionRequestId = request.RequestId
			if err := validateApproval(input); err != nil {
				return err
			}
			if err := call(callbackCtx, transport, MethodNativeApproval, input, decision); err != nil {
				return err
			}
			if !bytes.Equal(decision.Id, input.Id) {
				return errors.New("native approval response replaced its original request")
			}
			return nil
		})
		return decision, err
	})
	hook := nativeHookRequester(func(caller context.Context, original *NativeHookRequest) (*NativeHookDecision, error) {
		decision := &NativeHookDecision{}
		err := invoke(caller, func(callbackCtx context.Context) error {
			if !request.NativeHooks || original == nil {
				return errors.New("this execution has no native Hook channel")
			}
			input := proto.Clone(original).(*NativeHookRequest)
			if input.ExecutionRequestId != "" && input.ExecutionRequestId != request.RequestId {
				return errors.New("native Hook replaced its execution")
			}
			input.ExecutionRequestId = request.RequestId
			if err := ValidateNativeHookRequest(input, descriptor); err != nil {
				return err
			}
			if err := call(callbackCtx, transport, MethodNativeHook, input, decision); err != nil {
				return err
			}
			return validateNativeHookDecision(input, decision, descriptor)
		})
		return decision, err
	})
	scopeCtx = context.WithValue(scopeCtx, approvalContextKey{}, callback)
	scopeCtx = context.WithValue(scopeCtx, nativeHookContextKey{}, hook)
	return scopeCtx, func() error {
		mu.Lock()
		closed = true
		mu.Unlock()
		cancel()
		workers.Wait()
		mu.Lock()
		defer mu.Unlock()
		return failure
	}
}
