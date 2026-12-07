// Package runtimev1 exposes complete native Agent execution independently of
// Station. The Agent host owns turns, authority, bindings and persisted events.
package runtimev1

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"path"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/packages/sdk/go/pluginrpc"
	providerv1 "github.com/peers-labs/peers-touch/packages/sdk/go/provider/v1"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

const Protocol = 1
const (
	MethodDescribe         = "runtime.describe"
	MethodExecute          = "runtime.execute"
	MethodCancel           = "runtime.cancel"
	MethodEvent            = "runtime.event"
	MethodListNativeModels = "runtime.list_native_models"
	MethodNativeApproval   = "runtime.native_approval"
	MethodReadNativeOutput = "runtime.read_native_output"
	MethodNativeHook       = "runtime.native_hook"
)

// Executor owns the native model/tool loop. Cancellation or a failed event ACK
// must stop the actual work before Execute returns.
type Executor interface {
	Describe(context.Context, *DescribeRequest) (*DescribeResponse, error)
	Execute(context.Context, *ExecuteRequest, func(*Event) error) (*ExecuteResponse, error)
}

// NativeModelLister is optional. A CLI's known model or own default remains
// usable without discovery. Implementing this method also requires declaration.
type NativeModelLister interface {
	ListNativeModels(context.Context, *ListNativeModelsRequest) (*ListNativeModelsResponse, error)
}

type Transport interface {
	Call(context.Context, string, any) (json.RawMessage, error)
	OnMethod(string, pluginrpc.RequestHandler)
}

type Error struct{ Details *RuntimeError }

func (e *Error) Error() string { return "runtime error: " + e.Details.GetKind() }

// ErrCancellationUnconfirmed requires the host to stop the installation's
// process before releasing resources an uncooperative task may still use.
var ErrCancellationUnconfirmed = errors.New("runtime cancellation did not release execution")

func HasCapability(d *DescribeResponse, capability string) bool {
	for _, item := range d.GetCapabilities() {
		if item == capability {
			return true
		}
	}
	return false
}

func ValidateDescriptor(d *DescribeResponse) error {
	if d == nil || d.Protocol != Protocol || d.PluginId == "" || d.Version == "" {
		return errors.New("incompatible runtime descriptor")
	}
	seen := make(map[string]bool)
	for _, item := range d.Capabilities {
		switch item {
		case "execute", "cancel", "stream", "native_resume", "native_review", "native_tools", "native_models", "tool_channel",
			"skill_packages", "skill_readback", "context_inputs", "input_files", "input_readback",
			"native_approval", "native_outputs", "output_reader", "session_input":
		default:
			return errors.New("unknown runtime capability")
		}
		if seen[item] {
			return errors.New("duplicate runtime capability")
		}
		seen[item] = true
	}
	if !seen["execute"] || !seen["cancel"] {
		return errors.New("required runtime capability is missing")
	}
	if seen["skill_readback"] && !seen["skill_packages"] {
		return errors.New("Skill readback requires package delivery")
	}
	if seen["input_readback"] && !seen["context_inputs"] && !seen["input_files"] {
		return errors.New("input readback requires input delivery")
	}
	if (seen["native_approval"] || seen["native_outputs"]) &&
		(!seen["stream"] || !seen["native_tools"] || !seen["native_resume"]) {
		return errors.New("native approval and outputs require original session and structured activity streaming")
	}
	if seen["output_reader"] && !seen["native_outputs"] {
		return errors.New("native output reader requires output references")
	}
	if seen["session_input"] && (!seen["stream"] || !seen["native_resume"] || !seen["context_inputs"]) {
		return errors.New("session input requires original session streaming and context delivery")
	}
	if err := validateNativeHookDescriptor(d); err != nil {
		return err
	}
	if d.NativeAccountRequired && len(d.NativeAccountPaths) == 0 {
		return errors.New("required native account has no declared paths")
	}
	return ValidateNativeAccountPaths(d.NativeAccountPaths)
}

// ValidateNativeAccountPaths limits an installation's account declaration.
// Every path is rooted in private state; task/session files and shell startup
// files cannot be imported or returned to the credential owner.
func ValidateNativeAccountPaths(paths []string) error {
	if len(paths) > 8 {
		return errors.New("native account declares too many files")
	}
	seen := make(map[string]bool)
	for _, name := range paths {
		root, tail, ok := strings.Cut(name, "/")
		if !ok || tail == "" || len(name) > 512 || path.Clean(name) != name ||
			strings.ContainsAny(name, "\\\x00\r\n") || seen[name] {
			return errors.New("invalid native account path")
		}
		switch root {
		case "home", "config", "data", "codex", "claude", "cursor", "trae":
		default:
			return errors.New("native account path is outside private configuration")
		}
		for _, segment := range strings.Split(tail, "/") {
			switch strings.ToLower(segment) {
			case ".", "..", "sessions", "session", "history", "logs", "cache",
				".bashrc", ".bash_profile", ".bash_login", ".profile", ".zshrc",
				".zshenv", ".zprofile", ".zlogin", ".ssh", "agents.md":
				return errors.New("native account path contains task or startup state")
			}
		}
		seen[name] = true
	}
	return nil
}

func validateDirectoryRequest(req *ListNativeModelsRequest, d *DescribeResponse) error {
	id := req.GetIdentity()
	if !HasCapability(d, "native_models") || req.GetRequestId() == "" ||
		req.GetConnection() == nil || req.GetWorkspace() == "" || id.GetRecordId() == "" ||
		id.GetConfigVersion() == "" || id.GetTargetId() == "" ||
		id.GetAdapterId() != d.PluginId || id.GetAdapterVersion() != d.Version ||
		(id.GetOwnerScope() != "station" && id.GetOwnerScope() != "actor") ||
		(id.OwnerScope == "actor") != (id.OwnerActorPtid != "") {
		return errors.New("native directory identity or capability is invalid")
	}
	return validateConnection(req.Connection)
}

func validateConnection(connection *Connection) error {
	if credential := connection.GetCredential(); credential != nil {
		if err := providerv1.ValidateCredential(credential); err != nil {
			return err
		}
		if credential.ExpiresAt != 0 && credential.ExpiresAt <= time.Now().Unix() {
			return errors.New("runtime source credential expired")
		}
	}
	return nil
}

func validateNativeModels(out *ListNativeModelsResponse) error {
	if out == nil || len(out.Models) > 256 || proto.Size(out) > 4*1024*1024 {
		return errors.New("native directory exceeds its bound")
	}
	if out.Error != nil {
		return &Error{Details: out.Error}
	}
	seen := make(map[string]bool)
	for _, item := range out.Models {
		if item == nil || strings.TrimSpace(item.Id) == "" || len(item.Id) > 512 ||
			len(item.DisplayName) > 512 || len(item.Description) > 4096 ||
			len(item.Capabilities) > 64 || len(item.SupportedReasoningLevels) > 32 || seen[item.Id] {
			return errors.New("invalid native directory entry")
		}
		seen[item.Id] = true
	}
	return nil
}

func validateRequest(req *ExecuteRequest, d *DescribeResponse) error {
	id := req.GetIdentity()
	if req.GetRequestId() == "" || id.GetActorPtid() == "" || id.GetAgentId() == "" ||
		id.GetConversationId() == "" || id.GetTurnId() == "" || id.GetAttemptId() == "" ||
		id.GetRecordId() == "" || id.GetConfigVersion() == "" || id.GetAdapterId() == "" ||
		id.GetAdapterVersion() == "" || id.GetTargetId() == "" || id.GetBindingEpoch() == 0 ||
		req.GetConnection() == nil || strings.TrimSpace(req.GetPrompt()) == "" || req.GetWorkspace() == "" {
		return errors.New("runtime execution identity or input is incomplete")
	}
	if id.AdapterId != d.PluginId || id.AdapterVersion != d.Version {
		return errors.New("runtime installation identity differs from execution")
	}
	if req.Stream && !HasCapability(d, "stream") {
		return errors.New("runtime streaming is not declared")
	}
	if req.SessionId != "" && !HasCapability(d, "native_resume") {
		return errors.New("native resume is not declared")
	}
	if req.Interactive && (!req.Stream || !HasCapability(d, "native_approval") || req.Review != nil) {
		return errors.New("native approval is unavailable for this execution")
	}
	if req.NativeHooks && (!req.Stream || len(d.NativeHookEvents) == 0 || req.Review != nil) {
		return errors.New("native Hook callback is unavailable for this execution")
	}
	if review := req.Review; review != nil {
		if !HasCapability(d, "native_review") || req.SessionId != "" ||
			review.ReviewId == "" || review.McpUrl == "" || review.TokenEnv == "" ||
			req.Environment[review.TokenEnv] == "" || review.MaxToolCalls == 0 || review.MaxToolCalls > 8 {
			return errors.New("native review channel is unavailable or incomplete")
		}
		if req.Tools != nil || len(req.Skills)+len(req.ContextInputs)+len(req.InputFiles) != 0 {
			return errors.New("detached review cannot inherit foreground resources")
		}
	}
	if tools := req.Tools; tools != nil {
		if !HasCapability(d, "tool_channel") || tools.McpUrl == "" || tools.TokenEnv == "" ||
			tools.MaxToolCalls == 0 || req.Environment[tools.TokenEnv] == "" {
			return errors.New("native Peers tool channel is unavailable or incomplete")
		}
	}
	if len(req.Skills) != 0 && !HasCapability(d, "skill_packages") {
		return errors.New("native Skill package delivery is not declared")
	}
	if err := ValidateSkillPackages(req.Skills); err != nil {
		return err
	}
	if (len(req.ContextInputs) != 0 && !HasCapability(d, "context_inputs")) ||
		(len(req.InputFiles) != 0 && !HasCapability(d, "input_files")) {
		return errors.New("native input delivery is not declared")
	}
	if err := ValidateInputs(req.ContextInputs, req.InputFiles); err != nil {
		return err
	}
	encoded, err := protojson.Marshal(req)
	if err != nil || len(encoded) > pluginrpc.MaxFrameBytes-4096 {
		return errors.New("native request exceeds its existing RPC frame bound")
	}
	return validateConnection(req.Connection)
}

func validateEvent(event *Event, d *DescribeResponse) error {
	switch event.GetType() {
	case "text_delta", "reasoning_delta":
		if event.SessionId != "" {
			return errors.New("text event cannot replace a session")
		}
	case "session_created":
		if !HasCapability(d, "native_resume") || event.SessionId == "" {
			return errors.New("native session event is not declared")
		}
	case "tool_activity":
		if !HasCapability(d, "native_tools") {
			return errors.New("native tool activity is not declared")
		}
		if event.Content != "" || event.SessionId != "" {
			return errors.New("native activity must use its structured observation")
		}
		if err := ValidateToolActivity(event.Activity); err != nil {
			return err
		}
		if len(event.Activity.Outputs) != 0 && !HasCapability(d, "native_outputs") {
			return errors.New("native output references are not declared")
		}
	default:
		return errors.New("unsupported runtime event")
	}
	if event.Type != "tool_activity" && event.Activity != nil {
		return errors.New("non-activity event cannot carry a tool observation")
	}
	return nil
}

func marshal(message proto.Message) (json.RawMessage, error) {
	if message == nil || !message.ProtoReflect().IsValid() {
		return nil, errors.New("runtime response is missing")
	}
	return protojson.Marshal(message)
}

func call(ctx context.Context, transport Transport, method string, in, out proto.Message) error {
	body, err := marshal(in)
	if err != nil {
		return err
	}
	raw, err := transport.Call(ctx, method, body)
	if err != nil {
		return err
	}
	if len(raw) == 0 || string(raw) == "null" {
		return errors.New("runtime returned no result")
	}
	if protojson.Unmarshal(raw, out) != nil {
		return fmt.Errorf("invalid runtime response for %s", method)
	}
	return nil
}
