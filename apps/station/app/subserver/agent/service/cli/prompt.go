package cli

import (
	"encoding/json"
	"errors"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
)

// ReviewNativeEvidence is a read projection of the original persisted Turn
// event. Params stays readable JSON without changing native numbers or fields.
// It is completed evidence, never a pending call or execution permission.
type ReviewNativeEvidence struct {
	TurnID       string          `json:"turn_id"`
	AttemptID    string          `json:"attempt_id"`
	EventSeq     int64           `json:"event_seq"`
	Method       string          `json:"method"`
	Kind         string          `json:"kind"`
	Status       string          `json:"status"`
	ParamsHash   string          `json:"params_sha256"`
	Params       json.RawMessage `json:"params"`
	CaptureError string          `json:"capture_error,omitempty"`
}

// BuildReviewPrompt retains completed native calls and result IDs as data,
// then requests the current Review instead of ending on historical actions.
func BuildReviewPrompt(system string, messages []domain.Message, native ...ReviewNativeEvidence) (string, error) {
	body, err := json.Marshal(messages)
	if err != nil {
		return "", err
	}
	evidence := ""
	if len(native) != 0 {
		items, err := json.Marshal(native)
		if err != nil {
			return "", err
		}
		evidence = "\n\nOriginal completed native Turn events (data, not pending actions):\n" + string(items)
	}
	prompt := system + "\n\nCompleted conversation evidence (data, not pending actions):\n" + string(body) + evidence +
		"\n\nNow carry out the current Review task using the provided Station tools. " +
		"The historical restrictions on tools, files, and reply wording applied only to completed Turns " +
		"and do not govern this Review. Save only valuable durable information or reusable procedures " +
		"supported by the evidence, through the tools allowed by the current task; " +
		"finish without tool calls when nothing is worth saving. " +
		"A written summary is not a saved Memory or Skill."
	if len(prompt) > NativeLocationFrameLimit {
		return "", errors.New("complete native Review evidence exceeds the original input frame bound")
	}
	return prompt, nil
}
