package externalruntime

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
)

type Activity struct {
	ID         string               `json:"id"`
	Kind       string               `json:"kind"`
	Status     string               `json:"status"`
	Title      string               `json:"title"`
	Detail     string               `json:"detail,omitempty"`
	NativeItem *cli.NativeItemEvent `json:"native_item,omitempty"`
	Item       []byte               `json:"item,omitempty"`
	// Only the TurnArtifact owner sets this when appending a late capture.
	CaptureSourceSeq uint64 `json:"capture_source_seq,omitempty"`
}

type Delta struct {
	Type     string
	Content  string
	Activity *Activity
}

type normalizedEvent struct {
	sessionID       string
	delta           *Delta
	failureCode     string
	terminal        bool
	terminalSummary bool
}

func normalizeEvent(ctx context.Context, line string) (normalizedEvent, error) {
	if line == "" {
		return normalizedEvent{}, nil
	}
	var raw map[string]any
	if err := json.Unmarshal([]byte(line), &raw); err != nil || raw == nil {
		return normalizedEvent{}, fmt.Errorf("external runtime emitted invalid JSONL")
	}
	eventType := strings.ToLower(strings.TrimSpace(stringField(raw, "type")))
	switch eventType {
	case "session.started":
		return sessionEvent(stringField(raw, "session_id"))
	case "thread.started":
		return sessionEvent(stringField(raw, "thread_id"))
	case "text.delta", "delta":
		return normalizedEvent{delta: &Delta{
			Type:    "text",
			Content: stringField(raw, "content"),
		}}, nil
	case "thinking", "reasoning":
		return normalizedEvent{delta: &Delta{
			Type:    "thinking",
			Content: stringField(raw, "content"),
		}}, nil
	case "activity":
		activity, err := normalizeActivity(ctx, raw["activity"])
		if err != nil {
			return normalizedEvent{}, err
		}
		return normalizedEvent{delta: &Delta{
			Type:     "external_activity",
			Activity: activity,
			Content:  marshalActivity(activity),
		}}, nil
	case "item.completed":
		var original struct {
			Item json.RawMessage `json:"item"`
		}
		_ = json.Unmarshal([]byte(line), &original)
		return normalizeCompletedItem(raw["item"], original.Item)
	case "turn.completed", "turn.complete", "done", "completed":
		content := firstString(raw, "content", "text")
		if content == "" {
			return normalizedEvent{terminal: true}, nil
		}
		return normalizedEvent{
			delta:    &Delta{Type: "text", Content: content},
			terminal: true,
		}, nil
	case "turn.failed", "error", "failed", "turn.error":
		code := strings.ToLower(strings.TrimSpace(stringField(raw, "code")))
		message := stringField(raw, "message")
		if nested, ok := raw["error"].(map[string]any); ok && message == "" {
			message = stringField(nested, "message")
		}
		if code == "" && resumeUnavailableText(message) {
			code = "resume_unavailable"
		}
		if code == "" {
			code = "execution_failed"
		}
		return normalizedEvent{failureCode: code}, nil
	case "turn.started", "progress", "status", "stage":
		return normalizedEvent{}, nil
	default:
		return normalizedEvent{}, nil
	}
}

func sessionEvent(value string) (normalizedEvent, error) {
	id := safeIdentifier(value)
	if id == "" || id != value {
		return normalizedEvent{}, fmt.Errorf("external runtime emitted an invalid session identity")
	}
	return normalizedEvent{sessionID: id}, nil
}

func normalizeCompletedItem(value any, original json.RawMessage) (normalizedEvent, error) {
	item, _ := value.(map[string]any)
	if item == nil {
		return normalizedEvent{}, fmt.Errorf("external runtime emitted an invalid completed item")
	}
	itemType := strings.ToLower(strings.TrimSpace(stringField(item, "type")))
	switch itemType {
	case "agent_message":
		return normalizedEvent{delta: &Delta{
			Type:    "text",
			Content: firstString(item, "text", "content"),
		}}, nil
	case "reasoning", "thinking":
		return normalizedEvent{delta: &Delta{
			Type:    "thinking",
			Content: firstString(item, "text", "content"),
		}}, nil
	case "command_execution", "file_change", "todo_list", "mcp_tool_call",
		"collab_agent_tool_call":
		status := safeToken(stringField(item, "status"))
		if status == "" {
			status = "completed"
			if itemType == "command_execution" || itemType == "file_change" {
				status = "unknown"
			}
		}
		if itemType == "command_execution" {
			var outcome struct {
				ExitCode *int32 `json:"exit_code"`
			}
			if json.Unmarshal(original, &outcome) != nil {
				return normalizedEvent{}, fmt.Errorf("external runtime emitted an invalid command outcome")
			}
			if outcome.ExitCode != nil && *outcome.ExitCode != 0 {
				status = "failed"
			}
		}
		activity := &Activity{
			ID:     safeIdentifier(stringField(item, "id")),
			Kind:   itemType,
			Status: status,
			Title:  activityTitle(itemType),
			Item:   append([]byte(nil), original...),
		}
		return normalizedEvent{delta: &Delta{
			Type:     "external_activity",
			Activity: activity,
			Content:  marshalActivity(activity),
		}}, nil
	default:
		return normalizedEvent{}, nil
	}
}

func normalizeActivity(ctx context.Context, value any) (*Activity, error) {
	raw, _ := value.(map[string]any)
	activity := &Activity{
		ID:     safeIdentifier(stringField(raw, "id")),
		Kind:   safeToken(stringField(raw, "kind")),
		Status: safeToken(stringField(raw, "status")),
		Title:  boundedText(stringField(raw, "title")),
		Detail: boundedText(stringField(raw, "detail")),
	}
	if raw["native_item"] != nil {
		body, err := json.Marshal(raw["native_item"])
		if err != nil || json.Unmarshal(body, &activity.NativeItem) != nil {
			return nil, fmt.Errorf("external runtime emitted an invalid native item")
		}
		item, err := cli.DecodeNativeItem(activity.NativeItem)
		if err != nil || activity.ID != item.ItemID || activity.Kind != safeToken(item.Kind) ||
			activity.Status != item.Status || cli.ValidateNativeOutputSnapshots(ctx, activity.NativeItem) != nil {
			return nil, fmt.Errorf("external runtime changed native item metadata")
		}
		// Native source checks compare the original decoded kind. Generic
		// token normalization must not alter vendor types such as userMessage.
		activity.Kind = item.Kind
	}
	return activity, nil
}

func activityTitle(kind string) string {
	switch kind {
	case "command_execution":
		return "Command"
	case "file_change":
		return "File change"
	case "todo_list":
		return "Todo"
	case "mcp_tool_call":
		return "MCP tool"
	case "collab_agent_tool_call":
		return "Subagent"
	default:
		return "External activity"
	}
}

func marshalActivity(activity *Activity) string {
	encoded, _ := json.Marshal(activity)
	return string(encoded)
}

func safeIdentifier(value string) string {
	value = strings.TrimSpace(value)
	if value == "" || len(value) > 256 || strings.ContainsAny(value, "\x00\r\n") {
		return ""
	}
	return value
}

func safeToken(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	if value == "" || len(value) > 64 {
		return ""
	}
	for _, char := range value {
		if (char < 'a' || char > 'z') &&
			(char < '0' || char > '9') &&
			char != '_' && char != '-' && char != '.' {
			return ""
		}
	}
	return value
}

func boundedText(value string) string {
	value = strings.TrimSpace(value)
	if len(value) > 4096 {
		return value[:4096]
	}
	return value
}

func stringField(value map[string]any, key string) string {
	if value == nil {
		return ""
	}
	text, _ := value[key].(string)
	return text
}

func firstString(value map[string]any, keys ...string) string {
	for _, key := range keys {
		if text := stringField(value, key); text != "" {
			return text
		}
	}
	return ""
}

func resumeUnavailableText(value string) bool {
	value = strings.ToLower(value)
	return strings.Contains(value, "resume_unavailable") ||
		strings.Contains(value, "session not found") ||
		strings.Contains(value, "thread not found") ||
		strings.Contains(value, "no rollout found")
}
