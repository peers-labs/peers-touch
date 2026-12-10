package cli

import (
	"encoding/json"
	"errors"
	"strings"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"google.golang.org/protobuf/encoding/protojson"
)

// NativeItemEvent is an observation from the original app-server pipe.
// Parameter bytes retain exit codes, changes, output and provider extensions.
// An observation grants no permission and never schedules tool execution.
type NativeItemEvent struct {
	Method  string                  `json:"method"`
	Params  []byte                  `json:"params"`
	Outputs []*NativeOutputSnapshot `json:"outputs,omitempty"`
}

type NativeItemObservation struct {
	ThreadID string
	TurnID   string
	ItemID   string
	Kind     string
	Status   string
	Complete bool
	Item     json.RawMessage
}

func DecodeNativeItem(event *NativeItemEvent) (*NativeItemObservation, error) {
	if event == nil || len(event.Params) == 0 || len(event.Params) > NativeLocationFrameLimit {
		return nil, errors.New("native item observation is missing or exceeds its bound")
	}
	if event.Method == RuntimeActivityMethod {
		activity := &runtimev1.ToolActivity{}
		if protojson.Unmarshal(event.Params, activity) != nil || runtimev1.ValidateToolActivity(activity) != nil {
			return nil, errors.New("runtime native activity is invalid")
		}
		return &NativeItemObservation{ThreadID: activity.SessionId, TurnID: activity.NativeTurnId,
			ItemID: activity.Id, Kind: activity.Kind, Status: activity.Status,
			Complete: activity.Status == "completed" || activity.Status == "failed" || activity.Status == "declined",
			Item:     append(json.RawMessage(nil), event.Params...)}, nil
	}
	if strings.HasPrefix(event.Method, "exec/") {
		return decodeNativeExecItem(event)
	}
	var params struct {
		ThreadID string          `json:"threadId"`
		TurnID   string          `json:"turnId"`
		ItemID   string          `json:"itemId"`
		Item     json.RawMessage `json:"item"`
	}
	if json.Unmarshal(event.Params, &params) != nil || params.ThreadID == "" || params.TurnID == "" {
		return nil, errors.New("native item observation has no execution identity")
	}
	observation := &NativeItemObservation{
		ThreadID: params.ThreadID, TurnID: params.TurnID, ItemID: params.ItemID, Status: "running",
	}
	switch event.Method {
	case "item/commandExecution/outputDelta":
		observation.Kind = "command_execution"
	case "item/fileChange/outputDelta", "item/fileChange/patchUpdated":
		observation.Kind = "file_change"
	case "item/started", "item/completed":
		var item struct {
			ID       string `json:"id"`
			Type     string `json:"type"`
			Status   string `json:"status"`
			ExitCode *int32 `json:"exitCode"`
		}
		if json.Unmarshal(params.Item, &item) != nil || item.ID == "" {
			return nil, errors.New("native item payload is invalid")
		}
		observation.ItemID, observation.Item = item.ID, params.Item
		observation.Kind = NativeItemKind(item.Type)
		observation.Complete = event.Method == "item/completed"
		if observation.Complete {
			switch item.Status {
			case "completed":
				observation.Status = "completed"
			case "failed", "declined":
				observation.Status = item.Status
			case "":
				// Non-execution items may have no status. Command/file
				// completion without an actual outcome is not success.
				if observation.Kind == "command_execution" || observation.Kind == "file_change" {
					return nil, errors.New("native execution item has no terminal outcome")
				}
				observation.Status = "completed"
			default:
				return nil, errors.New("native completed item has a nonterminal outcome")
			}
			if observation.Kind == "command_execution" && observation.Status != "declined" &&
				item.ExitCode != nil && *item.ExitCode != 0 {
				observation.Status = "failed"
			}
		}
	default:
		return nil, errors.New("native item observation method is unsupported")
	}
	if observation.ItemID == "" {
		return nil, errors.New("native item observation has no item identity")
	}
	return observation, nil
}

const RuntimeActivityMethod = "runtime/tool_activity"

// Only these builtin parsers retain original successful/failed item facts.
// Observation support does not imply a blocking native Hook callback.
func NativeItemHookObservationSupported(command []string) bool {
	return NativeApprovalSupported(command)
}

// Exec JSONL reports a session and item but no native turn ID. The original
// attempt binds its invocation; inventing an app-server turn would lose source
// truth. Params contains the observed session and the exact original event.
func decodeNativeExecItem(event *NativeItemEvent) (*NativeItemObservation, error) {
	var params struct {
		ThreadID string          `json:"threadId"`
		Event    json.RawMessage `json:"event"`
	}
	var original struct {
		Type string          `json:"type"`
		Item json.RawMessage `json:"item"`
	}
	if json.Unmarshal(event.Params, &params) != nil || !validNativeItemID(params.ThreadID) ||
		json.Unmarshal(params.Event, &original) != nil || event.Method != "exec/"+original.Type {
		return nil, errors.New("native exec item has no original session or event")
	}
	switch original.Type {
	case "item.started", "item.updated", "item.completed":
	default:
		return nil, errors.New("native exec item method is unsupported")
	}
	var item struct {
		ID       string `json:"id"`
		Type     string `json:"type"`
		Status   string `json:"status"`
		ExitCode *int32 `json:"exit_code"`
	}
	if json.Unmarshal(original.Item, &item) != nil || !validNativeItemID(item.ID) || item.Type == "" {
		return nil, errors.New("native exec item payload is invalid")
	}
	observation := &NativeItemObservation{ThreadID: params.ThreadID, ItemID: item.ID,
		Kind: NativeItemKind(item.Type), Status: "running", Item: original.Item}
	if original.Type != "item.completed" {
		return observation, nil
	}
	observation.Complete = true
	switch item.Status {
	case "completed", "failed", "declined":
		observation.Status = item.Status
	case "":
		observation.Status = "completed"
		if observation.Kind == "command_execution" || observation.Kind == "file_change" {
			observation.Status, observation.Complete = "unknown", false
		}
	default:
		return nil, errors.New("native exec completed item has a nonterminal outcome")
	}
	if observation.Kind == "command_execution" && observation.Status != "declined" &&
		item.ExitCode != nil && *item.ExitCode != 0 {
		observation.Status, observation.Complete = "failed", true
	}
	return observation, nil
}

func validNativeItemID(value string) bool {
	return value != "" && len(value) <= 256 && strings.TrimSpace(value) == value &&
		!strings.ContainsAny(value, "\x00\r\n")
}

func NativeItemKind(kind string) string {
	switch kind {
	case "commandExecution", "command_execution":
		return "command_execution"
	case "fileChange", "file_change":
		return "file_change"
	case "mcpToolCall", "mcp_tool_call":
		return "mcp_tool_call"
	case "collabAgentToolCall", "collab_agent_tool_call", "collab_tool_call":
		return "collab_agent_tool_call"
	case "todoList", "todo_list":
		return "todo_list"
	default:
		return kind
	}
}
