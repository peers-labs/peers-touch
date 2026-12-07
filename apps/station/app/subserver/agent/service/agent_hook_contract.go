package service

import (
	"encoding/json"
	"fmt"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
)

const agentHookProtocol = "peers-touch.agent-hook/v1"

// This is the Agent lifecycle vocabulary, independent of CLI transport.
var agentHookEvents = []string{
	"SessionStart", "UserPromptSubmit", "PreToolUse", "PermissionRequest",
	"PostToolUse", "PostToolUseFailure", "PreCompact", "SubagentStart",
	"SubagentStop", "Stop", "SessionEnd",
}

func agentHookCanBlock(event string) bool {
	switch event {
	case "UserPromptSubmit", "PreToolUse", "PermissionRequest", "PreCompact", "SubagentStop", "Stop":
		return true
	}
	return false
}

func validateAgentHookDefinition(def *model.AgentHookDefinition, station bool) error {
	if def == nil || strings.TrimSpace(def.Name) == "" || len(def.Name) > 128 ||
		len(def.Actions) == 0 || len(def.Actions) > 8 || proto.Size(def) > 128<<10 {
		return fmt.Errorf("Hook requires a name and one to eight bounded actions")
	}
	known := false
	for _, event := range agentHookEvents {
		known = known || def.Event == event
	}
	if !known {
		return fmt.Errorf("unknown Agent Hook event %q", def.Event)
	}
	if def.FailurePolicy != "continue" && def.FailurePolicy != "deny" {
		return fmt.Errorf("Hook failure policy must be continue or deny")
	}
	if !agentHookCanBlock(def.Event) && def.FailurePolicy != "continue" {
		return fmt.Errorf("%s only observes an already occurring event", def.Event)
	}
	if def.Required && (!station || !def.Global) {
		return fmt.Errorf("required Hook rules belong to the Station global policy")
	}
	if def.Matcher != nil {
		if err := validateHookIdentifiers(def.Matcher.ToolNames, 32); err != nil {
			return err
		}
		if err := validateHookIdentifiers(def.Matcher.ExecutorRecordIds, 32); err != nil {
			return err
		}
		if len(def.Matcher.TaskAttributes) > 32 {
			return fmt.Errorf("Hook task matcher exceeds 32 attributes")
		}
		for key, value := range def.Matcher.TaskAttributes {
			if strings.TrimSpace(key) != key || key == "" || len(key) > 128 || len(value) > 1024 {
				return fmt.Errorf("invalid Hook task attribute")
			}
		}
	}
	for index, action := range def.Actions {
		if action == nil || action.TimeoutMs == 0 || action.TimeoutMs > 120000 {
			return fmt.Errorf("Hook action %d requires a deadline of at most 120 seconds", index)
		}
		switch action.Kind {
		case "command", "http":
			var arguments map[string]json.RawMessage
			if action.CapabilityId == "" || action.ToolName == "" ||
				len(action.ArgumentsJson) > 32<<10 ||
				json.Unmarshal(action.ArgumentsJson, &arguments) != nil || arguments == nil ||
				action.ModelSelection != nil || action.Prompt != "" {
				return fmt.Errorf("Hook action %d requires one capability method and bounded JSON arguments", index)
			}
		case "model":
			if action.CapabilityId != "" || action.ToolName != "" || len(action.ArgumentsJson) != 0 ||
				strings.TrimSpace(action.Prompt) == "" || len(action.Prompt) > 32<<10 ||
				action.ModelSelection.GetKind() != model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_MODEL {
				return fmt.Errorf("Hook action %d requires a model selection and bounded prompt", index)
			}
			if err := ValidateExecutionSelection(action.ModelSelection); err != nil {
				return fmt.Errorf("Hook model action %d: %w", index, err)
			}
		default:
			return fmt.Errorf("unknown Hook action kind %q", action.Kind)
		}
	}
	return nil
}

func validateHookIdentifiers(values []string, limit int) error {
	if len(values) > limit {
		return fmt.Errorf("Hook selection or matcher exceeds %d entries", limit)
	}
	seen := make(map[string]bool, len(values))
	for _, value := range values {
		if value == "" || value != strings.TrimSpace(value) || len(value) > 200 || seen[value] {
			return fmt.Errorf("Hook selection or matcher contains an empty, padded or duplicate identity")
		}
		seen[value] = true
	}
	return nil
}

func agentHookMatches(rule *model.AgentHookRule, payload *model.AgentHookPayload) bool {
	if rule == nil || payload == nil || rule.Definition == nil || rule.Definition.Event != payload.Event {
		return false
	}
	matcher := rule.Definition.Matcher
	if matcher == nil {
		return true
	}
	contains := func(values []string, value string) bool {
		if len(values) == 0 {
			return true
		}
		for _, candidate := range values {
			if candidate == value {
				return true
			}
		}
		return false
	}
	if !contains(matcher.ToolNames, payload.ToolName) ||
		!contains(matcher.ExecutorRecordIds, payload.ExecutionSelection.GetRecordId()) {
		return false
	}
	for key, value := range matcher.TaskAttributes {
		if actual, exists := payload.TaskAttributes[key]; !exists || actual != value {
			return false
		}
	}
	return true
}
