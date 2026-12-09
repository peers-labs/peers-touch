package service

import (
	"encoding/json"
	"strings"

	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

func isScheduledJobWriteTool(name string) bool {
	switch name {
	case "scheduled_job_create", "scheduled_job_update", "scheduled_job_cancel",
		"scheduled_job_pause", "scheduled_job_resume", "scheduled_job_trigger":
		return true
	default:
		return false
	}
}

func decodeScheduledTool(raw []byte, message proto.Message) error {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil || fields == nil {
		return scheduledJobInvalid("scheduled tool arguments must be an object")
	}
	for key, prefix := range map[string]string{
		"schedule_kind":     "SCHEDULED_JOB_SCHEDULE_KIND_",
		"conversation_mode": "SCHEDULED_JOB_CONVERSATION_MODE_",
	} {
		if value, ok := fields[key]; ok {
			var text string
			if json.Unmarshal(value, &text) != nil {
				return scheduledJobInvalid(key + " must be a string")
			}
			fields[key], _ = json.Marshal(prefix + strings.ToUpper(text))
		}
	}
	encoded, err := json.Marshal(fields)
	if err != nil {
		return err
	}
	if err := protojson.Unmarshal(encoded, message); err != nil {
		return scheduledJobInvalid("invalid scheduled tool arguments: " + err.Error())
	}
	return nil
}
