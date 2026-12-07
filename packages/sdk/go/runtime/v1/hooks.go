package runtimev1

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"

	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

type NativeHookHandler func(context.Context, *NativeHookRequest) (*NativeHookDecision, error)
type nativeHookContextKey struct{}
type nativeHookRequester func(context.Context, *NativeHookRequest) (*NativeHookDecision, error)

func NativeHookSupported(d *DescribeResponse, event string, blocking bool) bool {
	events := d.GetNativeHookEvents()
	if blocking {
		events = d.GetNativeBlockingHookEvents()
	}
	for _, declared := range events {
		if declared == event {
			return true
		}
	}
	return false
}

func nativeHookCanBlock(event string) bool {
	switch event {
	case "PreToolUse", "PreCompact", "SubagentStop", "Stop":
		return true
	}
	return false
}

func validateNativeHookDescriptor(d *DescribeResponse) error {
	seen := make(map[string]bool)
	for _, event := range d.NativeHookEvents {
		switch event {
		case "PreToolUse", "PostToolUse", "PostToolUseFailure", "PreCompact", "SubagentStart", "SubagentStop", "Stop":
		default:
			return errors.New("unsupported native Hook event declaration")
		}
		if seen[event] {
			return errors.New("duplicate native Hook event declaration")
		}
		seen[event] = true
	}
	blocking := make(map[string]bool)
	for _, event := range d.NativeBlockingHookEvents {
		if !seen[event] || blocking[event] || !nativeHookCanBlock(event) {
			return errors.New("invalid native blocking Hook declaration")
		}
		blocking[event] = true
	}
	if len(seen) != 0 && (!HasCapability(d, "stream") || !HasCapability(d, "native_resume")) {
		return errors.New("native Hook callbacks require original session streaming")
	}
	return nil
}

// ValidateNativeHookRequest checks only the native source. The active Execute
// owner supplies the frozen host identity and current authorization.
func ValidateNativeHookRequest(request *NativeHookRequest, descriptor *DescribeResponse) error {
	if request == nil || request.ExecutionRequestId == "" || !boundedIdentity(request.ThreadId) ||
		!boundedIdentity(request.TurnId) || !NativeHookSupported(descriptor, request.Event, false) ||
		request.NativeMethod == "" || len(request.NativeMethod) > 512 ||
		len(request.NativeParams) == 0 || len(request.NativeParams) > 1<<20 ||
		!json.Valid(request.NativeParams) || len(request.ErrorCode) > 100 {
		return errors.New("native Hook has no bounded original event source")
	}
	if proto.Size(request) > 384<<10 {
		return errors.New("native Hook source exceeds the common event bound")
	}
	if _, err := NativeRPCRequestIdentity(request.Id); err != nil {
		return err
	}
	switch request.Event {
	case "PreToolUse", "PostToolUse", "PostToolUseFailure":
		if !boundedIdentity(request.ItemId) || !boundedIdentity(request.ToolName) ||
			len(request.ArgumentsJson) == 0 || len(request.ArgumentsJson) > 32<<10 ||
			!json.Valid(request.ArgumentsJson) {
			return errors.New("native tool Hook has no original tool request")
		}
		if request.Event == "PreToolUse" {
			if len(request.ResultJson) != 0 || request.ErrorCode != "" {
				return errors.New("pre-tool Hook cannot claim an executed result")
			}
		} else if len(request.ResultJson) == 0 || len(request.ResultJson) > 1<<20 || !json.Valid(request.ResultJson) ||
			(request.Event == "PostToolUseFailure") != (request.ErrorCode != "") {
			return errors.New("native post-tool Hook has no original terminal outcome")
		}
	default:
		if request.ItemId != "" || request.ToolName != "" || len(request.ArgumentsJson)+len(request.ResultJson) != 0 ||
			request.ErrorCode != "" {
			return errors.New("native lifecycle Hook cannot invent a tool")
		}
	}
	if (request.Event == "SubagentStart" || request.Event == "SubagentStop") != (request.SubSessionId != "") ||
		(request.SubSessionId != "" && !boundedIdentity(request.SubSessionId)) {
		return errors.New("native subagent Hook has no original sub-session")
	}
	return nil
}

func validateNativeHookDecision(request *NativeHookRequest, decision *NativeHookDecision, descriptor *DescribeResponse) error {
	if decision == nil || !bytes.Equal(decision.Id, request.Id) ||
		len(decision.Reason)+len(decision.AdditionalContext) > 32<<10 ||
		(decision.Decision != "allow" && decision.Decision != "deny") ||
		(decision.Decision == "deny" && !NativeHookSupported(descriptor, request.Event, true)) {
		return errors.New("native Hook decision changed its source or declared effect")
	}
	return nil
}

func RequestNativeHook(ctx context.Context, request *NativeHookRequest) (*NativeHookDecision, error) {
	callback, ok := ctx.Value(nativeHookContextKey{}).(nativeHookRequester)
	if !ok {
		return nil, errors.New("this execution has no native Hook channel")
	}
	return callback(ctx, request)
}

func (c *Client) hook(ctx context.Context, raw json.RawMessage) (any, error) {
	request := &NativeHookRequest{}
	if protojson.Unmarshal(raw, request) != nil {
		return nil, errors.New("invalid native Hook callback")
	}
	c.mu.Lock()
	pending := c.pending[request.ExecutionRequestId]
	c.mu.Unlock()
	if pending == nil {
		return nil, errors.New("native Hook has no active execution")
	}
	pending.mu.Lock()
	reject := func(message string) (any, error) {
		failure := errors.New(message)
		if pending.err == nil {
			pending.err = failure
		}
		pending.cancel()
		pending.mu.Unlock()
		return nil, failure
	}
	if pending.err != nil || pending.closed || pending.hook == nil ||
		ValidateNativeHookRequest(request, pending.descriptor) != nil || pending.sessionID != request.ThreadId ||
		(pending.nativeTurnID != "" && pending.nativeTurnID != request.TurnId) {
		return reject("native Hook is unavailable or foreign")
	}
	key, _ := NativeRPCRequestIdentity(request.Id)
	if pending.hooks[key] || len(pending.hooks)+len(pending.approvals) >= 10000 || pending.callbackActive >= 8 {
		return reject("native Hook is repeated or exceeds invocation bounds")
	}
	pending.hooks[key] = true
	pending.nativeTurnID = request.TurnId
	pending.callbackActive++
	pending.mu.Unlock()
	callbackCtx, stop := context.WithCancel(pending.context)
	defer stop()
	watch := context.AfterFunc(ctx, stop)
	defer watch()
	decision, err := pending.hook(callbackCtx, proto.Clone(request).(*NativeHookRequest))
	pending.mu.Lock()
	defer pending.mu.Unlock()
	pending.callbackActive--
	if err == nil {
		err = validateNativeHookDecision(request, decision, pending.descriptor)
	}
	if err != nil {
		pending.err = err
		pending.cancel()
		return nil, err
	}
	if pending.closed || pending.err != nil || pending.sessionID != request.ThreadId {
		return nil, errors.New("native execution ended before its Hook decision")
	}
	return marshal(decision)
}
