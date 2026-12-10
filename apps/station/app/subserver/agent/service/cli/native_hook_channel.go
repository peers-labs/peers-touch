package cli

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
)

// NativeHookChannel extends the task's original MCP server. It carries only
// event projection and callback; the Hook journal and decisions remain outside.
type NativeHookChannel struct {
	Config  *NativeHookConfig
	Handler runtimev1.NativeHookHandler
}

func (c *NativeTools) dispatchHook(ctx context.Context, original *nativeCall,
	hook *NativeHookChannel,
) (*domain.ToolResult, error) {
	if hook == nil || original == nil {
		return nil, errors.New("native Hook has no original callback")
	}
	request, err := DecodeNativeHookRequest(hook.Config.InvocationID, original.params)
	if err != nil || !bytes.Equal(request.GetId(), original.rawID) {
		return nil, errors.New("native Hook changed its original wire request")
	}
	descriptor := nativeHookDescriptor(hook.Config.Events)
	if err := runtimev1.ValidateNativeHookRequest(request, descriptor); err != nil {
		return nil, err
	}
	c.mu.Lock()
	if c.hookSession != "" && (c.hookSession != request.ThreadId || c.hookTurn != request.TurnId) {
		c.mu.Unlock()
		return nil, errors.New("native Hook changed the original session or Turn")
	}
	c.hookSession, c.hookTurn = request.ThreadId, request.TurnId
	c.mu.Unlock()
	decision, err := hook.Handler(ctx, request)
	if err != nil {
		return nil, err
	}
	if decision == nil || !bytes.Equal(decision.Id, original.rawID) ||
		(decision.Decision != "allow" && decision.Decision != "deny") ||
		len(decision.Reason)+len(decision.AdditionalContext) > 32<<10 {
		return nil, errors.New("native Hook decision changed its original request or effect")
	}
	// Hook allow means continue to the native permission owner. Returning a
	// native permissionDecision=allow here would replace its approval policy.
	body, err := nativeHookReply(request, decision)
	if err != nil {
		return nil, err
	}
	return &domain.ToolResult{Content: string(body)}, nil
}

// DecodeNativeHookRequest retains the complete native MCP source. The service
// uses this same projection to verify its durable journal before consuming it.
// The invocation identity comes only from the current Execute owner.
func DecodeNativeHookRequest(invocation string, wire json.RawMessage) (*runtimev1.NativeHookRequest, error) {
	var envelope struct {
		JSONRPC string          `json:"jsonrpc"`
		ID      json.RawMessage `json:"id"`
		Method  string          `json:"method"`
		Params  struct {
			Name      string          `json:"name"`
			Arguments json.RawMessage `json:"arguments"`
			Meta      struct {
				ThreadID string `json:"threadId"`
			} `json:"_meta"`
		} `json:"params"`
	}
	if invocation == "" || json.Unmarshal(wire, &envelope) != nil ||
		envelope.JSONRPC != "2.0" || envelope.Method != "tools/call" ||
		envelope.Params.Name != nativeHookToolName {
		return nil, errors.New("native Hook source is not its original MCP callback")
	}
	var source struct {
		Event       string          `json:"event"`
		SessionID   string          `json:"session_id"`
		TurnID      string          `json:"turn_id"`
		ToolName    string          `json:"tool_name"`
		Arguments   json.RawMessage `json:"tool_input"`
		ItemID      string          `json:"tool_use_id"`
		Result      json.RawMessage `json:"tool_response"`
		Error       json.RawMessage `json:"error"`
		StopActive  *bool           `json:"stop_hook_active"`
		LastMessage json.RawMessage `json:"last_assistant_message"`
	}
	if json.Unmarshal(envelope.Params.Arguments, &source) != nil {
		return nil, errors.New("native Hook input is malformed")
	}
	if envelope.Params.Meta.ThreadID == "" || envelope.Params.Meta.ThreadID != source.SessionID {
		return nil, errors.New("native Hook lost its original MCP session metadata")
	}
	request := &runtimev1.NativeHookRequest{
		ExecutionRequestId: invocation, Id: append([]byte(nil), envelope.ID...),
		Event: source.Event, ThreadId: source.SessionID, TurnId: source.TurnID,
		ItemId: source.ItemID, ToolName: source.ToolName,
		ArgumentsJson: append([]byte(nil), source.Arguments...),
		NativeMethod:  envelope.Method, NativeParams: append([]byte(nil), wire...),
	}
	switch source.Event {
	case "PreToolUse":
		if len(source.Result)+len(source.Error) != 0 {
			return nil, errors.New("native pre-tool callback claimed an executed outcome")
		}
	case "PostToolUse":
		if len(source.Error) != 0 {
			return nil, errors.New("native success callback claimed a failure")
		}
		request.ResultJson = append([]byte(nil), source.Result...)
	case "PostToolUseFailure":
		if len(source.Result) != 0 || len(source.Error) == 0 || bytes.Equal(source.Error, []byte("null")) {
			return nil, errors.New("native failure callback lost its original error")
		}
		request.ResultJson = append([]byte(nil), source.Error...)
		request.ErrorCode = "native_tool_failed"
	case "Stop":
		if source.StopActive == nil || len(source.LastMessage) == 0 ||
			len(source.Result)+len(source.Error) != 0 {
			return nil, errors.New("native Stop callback lost its original lifecycle state")
		}
	default:
		return nil, errors.New("native Hook event has no verified projection")
	}
	return request, nil
}
