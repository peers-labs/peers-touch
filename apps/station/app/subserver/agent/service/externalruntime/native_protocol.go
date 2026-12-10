package externalruntime

import (
	"context"
	"encoding/json"
	"fmt"
)

// Each adapter maps its native protocol into the existing Runtime stream.
// Tool notifications report completed work; they are not Peers tool requests.
func normalizeNativeEvent(ctx context.Context, adapter, line string) (normalizedEvent, error) {
	if adapter == "codex" || adapter == "trae" {
		return normalizeEvent(ctx, line)
	}
	var raw map[string]any
	if err := json.Unmarshal([]byte(line), &raw); err != nil || raw == nil {
		return normalizedEvent{}, fmt.Errorf("native runtime emitted invalid JSONL")
	}
	switch adapter {
	case "cursor", "claude":
		event := normalizedEvent{}
		if id := stringField(raw, "session_id"); id != "" {
			var err error
			event, err = sessionEvent(id)
			if err != nil {
				return normalizedEvent{}, err
			}
		}
		switch stringField(raw, "type") {
		case "system":
			if stringField(raw, "subtype") == "init" {
				return sessionEvent(stringField(raw, "session_id"))
			}
		case "assistant":
			message, _ := raw["message"].(map[string]any)
			content, _ := message["content"].([]any)
			text := ""
			for _, part := range content {
				block, _ := part.(map[string]any)
				if stringField(block, "type") == "text" {
					text += stringField(block, "text")
				}
			}
			event.delta = &Delta{Type: "text", Content: text}
		case "result":
			failed, _ := raw["is_error"].(bool)
			if failed || stringField(raw, "subtype") != "success" {
				return normalizedEvent{failureCode: "execution_failed"}, nil
			}
			event.terminal, event.terminalSummary = true, true
			event.delta = &Delta{Type: "text", Content: stringField(raw, "result")}
		case "error":
			return normalizedEvent{failureCode: "execution_failed"}, nil
		}
		return event, nil
	case "opencode":
		event := normalizedEvent{}
		if id := stringField(raw, "sessionID"); id != "" {
			var err error
			event, err = sessionEvent(id)
			if err != nil {
				return normalizedEvent{}, err
			}
		}
		part, _ := raw["part"].(map[string]any)
		switch stringField(raw, "type") {
		case "text":
			event.delta = &Delta{Type: "text", Content: stringField(part, "text")}
		case "step_finish":
			event.terminal = stringField(part, "reason") == "stop"
		case "error":
			event.failureCode = "execution_failed"
		case "tool_use":
			state, _ := part["state"].(map[string]any)
			activity := &Activity{ID: safeIdentifier(stringField(part, "id")),
				Kind: "native_tool", Status: safeToken(stringField(state, "status")),
				Title: boundedText(stringField(part, "tool"))}
			event.delta = &Delta{Type: "external_activity", Activity: activity, Content: marshalActivity(activity)}
		}
		return event, nil
	default:
		return normalizedEvent{}, fmt.Errorf("native protocol adapter is unavailable")
	}
}
