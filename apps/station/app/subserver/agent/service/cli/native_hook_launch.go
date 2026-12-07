package cli

import (
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
)

const nativeHookToolName = "peers_agent_hook"
const nativeHookSource = "/<session-flags>/config.toml"

func NativeHookSupported(command []string, event string) bool {
	_, known := nativeHookEvents[event]
	return len(command) != 0 && adapterName(command[0]) == "trae" && known
}

type nativeHookEvent struct {
	key      string
	metadata string
	input    string
	blocking bool
}

var nativeHookEvents = map[string]nativeHookEvent{
	"PreToolUse": {"pre_tool_use", "preToolUse",
		`tool_name="${tool_name}",tool_input="${tool_input}",tool_use_id="${tool_use_id}"`, true},
	"PostToolUse": {"post_tool_use", "postToolUse",
		`tool_name="${tool_name}",tool_input="${tool_input}",tool_use_id="${tool_use_id}",tool_response="${tool_response}"`, false},
	"PostToolUseFailure": {"post_tool_use_failure", "postToolUseFailure",
		`tool_name="${tool_name}",tool_input="${tool_input}",tool_use_id="${tool_use_id}",error="${error}"`, false},
	"Stop": {"stop", "stop",
		`stop_hook_active="${stop_hook_active}",last_assistant_message="${last_assistant_message}"`, true},
}

// NativeHookConfig is an invocation projection of the original Hook owner.
// It is never accepted from provider startup arguments or native account files.
type NativeHookConfig struct {
	InvocationID string
	Events       []string
}

func validateNativeHookConfig(config *NativeHookConfig) error {
	if config == nil || config.InvocationID == "" || len(config.InvocationID) > 256 ||
		len(config.Events) == 0 || len(config.Events) > len(nativeHookEvents) {
		return errors.New("native Hook projection has no verified event protocol")
	}
	seen := make(map[string]bool)
	for _, event := range config.Events {
		if _, known := nativeHookEvents[event]; !known || seen[event] {
			return errors.New("native Hook projection has an unknown or duplicate event")
		}
		seen[event] = true
	}
	return nil
}

func nativeHookDescriptor(events []string) *runtimev1.DescribeResponse {
	descriptor := &runtimev1.DescribeResponse{NativeHookEvents: events}
	for _, event := range events {
		if nativeHookEvents[event].blocking {
			descriptor.NativeBlockingHookEvents = append(descriptor.NativeBlockingHookEvents, event)
		}
	}
	return descriptor
}

func nativeHookLaunch(adapter string, config *NativeHookConfig) ([]string, error) {
	if adapter != "trae" {
		return nil, errors.New("native MCP Hook projection is not verified for this CLI")
	}
	if err := validateNativeHookConfig(config); err != nil {
		return nil, err
	}
	args := []string{"--enable", "hooks"}
	for _, event := range config.Events {
		args = append(args, "-c", fmt.Sprintf(`hooks.%s=[{hooks=[{type="mcp_tool",server="peers_turn",`+
			`tool="peers_agent_hook",timeout=120,onFailure="block",input={`+
			`event="%s",session_id="${session_id}",turn_id="${turn_id}",%s}}]}]`,
			event, event, nativeHookEvents[event].input))
	}
	return args, nil
}

type nativeHookMetadata struct {
	Key          string `json:"key"`
	Event        string `json:"eventName"`
	Handler      string `json:"handlerType"`
	Server       string `json:"server"`
	Tool         string `json:"tool"`
	SourcePath   string `json:"sourcePath"`
	Source       string `json:"source"`
	Hash         string `json:"currentHash"`
	Trust        string `json:"trustStatus"`
	Enabled      bool   `json:"enabled"`
	Managed      bool   `json:"isManaged"`
	Timeout      int    `json:"timeoutSec"`
	DisplayOrder int    `json:"displayOrder"`
}

var nativeHookHash = regexp.MustCompile(`^sha256:[a-f0-9]{64}$`)

// Trust only the exact invocation-generated declaration. Other project,
// account or plugin hooks remain under the native client's original policy.
func nativeHookTrustInventory(raw json.RawMessage, cwd string, config *NativeHookConfig) ([]nativeHookMetadata, error) {
	var inventory struct {
		Data []struct {
			Cwd    string               `json:"cwd"`
			Hooks  []nativeHookMetadata `json:"hooks"`
			Errors []json.RawMessage    `json:"errors"`
		} `json:"data"`
	}
	if err := validateNativeHookConfig(config); err != nil {
		return nil, err
	}
	if json.Unmarshal(raw, &inventory) != nil || len(inventory.Data) != 1 ||
		inventory.Data[0].Cwd != cwd || len(inventory.Data[0].Errors) != 0 {
		return nil, errors.New("native Hook inventory is unavailable or foreign")
	}
	found := make(map[string]nativeHookMetadata)
	orders := make(map[int]bool)
	for _, hook := range inventory.Data[0].Hooks {
		if hook.Server == "peers_turn" && hook.Tool == nativeHookToolName {
			if _, duplicate := found[hook.Key]; duplicate || orders[hook.DisplayOrder] {
				return nil, errors.New("native Hook inventory repeats its generated declaration")
			}
			found[hook.Key] = hook
			orders[hook.DisplayOrder] = true
		}
	}
	if len(found) != len(config.Events) {
		return nil, errors.New("native Hook inventory changed its generated declaration")
	}
	var hooks []nativeHookMetadata
	for _, event := range config.Events {
		spec := nativeHookEvents[event]
		hook, exists := found[nativeHookSource+":"+spec.key+":0:0"]
		if !exists || hook.SourcePath != nativeHookSource ||
			hook.Source != "sessionFlags" || hook.Event != spec.metadata || hook.Handler != "mcpTool" ||
			!hook.Enabled || hook.Managed || hook.Timeout != 120 || hook.DisplayOrder < 0 ||
			!nativeHookHash.MatchString(hook.Hash) ||
			(hook.Trust != "untrusted" && hook.Trust != "trusted") {
			return nil, errors.New("native Hook source does not match the generated declaration")
		}
		hooks = append(hooks, hook)
	}
	return hooks, nil
}

func nativeHookTrustWrite(hooks []nativeHookMetadata) any {
	value := make(map[string]map[string]string)
	for _, hook := range hooks {
		value[hook.Key] = map[string]string{"trusted_hash": hook.Hash}
	}
	return map[string]any{
		"edits": []any{map[string]any{"keyPath": "hooks.state", "mergeStrategy": "upsert",
			"value": value}},
		"reloadUserConfig": true,
	}
}

func nativeHookReply(request *runtimev1.NativeHookRequest, decision *runtimev1.NativeHookDecision) ([]byte, error) {
	spec, known := nativeHookEvents[request.Event]
	if !known || (decision.Decision == "deny" && !spec.blocking) {
		return nil, errors.New("native observation cannot refuse an already executed action")
	}
	if request.Event == "Stop" {
		output := map[string]any{}
		if decision.Decision == "deny" {
			output["decision"] = "block"
			output["reason"] = strings.TrimSpace(decision.Reason + "\n" + decision.AdditionalContext)
			if output["reason"] == "" {
				return nil, errors.New("native Stop refusal requires a continuation reason")
			}
		} else if decision.AdditionalContext != "" {
			return nil, errors.New("native Stop continuation context requires a blocking decision")
		}
		return json.Marshal(output)
	}
	output := map[string]any{"hookEventName": request.Event}
	if decision.AdditionalContext != "" {
		output["additionalContext"] = decision.AdditionalContext
	}
	if decision.Decision == "deny" {
		output["permissionDecision"] = "deny"
		output["permissionDecisionReason"] = decision.Reason
	}
	return json.Marshal(map[string]any{"hookSpecificOutput": output})
}
