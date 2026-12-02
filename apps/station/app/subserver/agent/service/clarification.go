package service

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
)

const clarificationToolName = "ask_user"

type clarificationQuestion struct {
	Prompt  string                `json:"prompt"`
	Choices []string              `json:"choices,omitempty"`
	Browser *clarificationBrowser `json:"browser,omitempty"`
}

type clarificationBrowser struct {
	SessionID string `json:"session_id"`
	TabID     string `json:"tab_id"`
}

func (r *ToolRegistryService) registerClarificationTool() {
	r.Register(&domain.ToolDefinition{
		Name:        clarificationToolName,
		Description: "Ask the user and wait for their answer. For login or other human browser work, supply browser with the existing session_id and tab_id. The user takes control of that same browser, then explicitly returns it. After return, take a new browser_screenshot before any page action; never request login credentials in the answer.",
		JSONSchema:  json.RawMessage(`{"type":"object","properties":{"prompt":{"type":"string","minLength":1,"maxLength":4000},"choices":{"type":"array","maxItems":12,"items":{"type":"string","minLength":1,"maxLength":500}},"browser":{"type":"object","properties":{"session_id":{"type":"string","minLength":1},"tab_id":{"type":"string","minLength":1}},"required":["session_id","tab_id"],"additionalProperties":false}},"required":["prompt"],"additionalProperties":false}`),
		Handler: func(context.Context, *domain.ToolCallMeta, json.RawMessage) (*domain.ToolResult, error) {
			return nil, invalidToolState("clarification requires a committed ToolBatch answer")
		},
	})
}

func validateClarificationAnswer(arguments []byte, answer string, approved bool) error {
	var question clarificationQuestion
	decoder := json.NewDecoder(bytes.NewReader(arguments))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&question); err != nil || strings.TrimSpace(question.Prompt) == "" ||
		len(question.Prompt) > 16000 || len(question.Choices) > 12 {
		return invalidToolRequest("invalid clarification question")
	}
	if err := decoder.Decode(new(interface{})); err != io.EOF {
		return invalidToolRequest("invalid clarification question suffix")
	}
	if question.Browser != nil && (!browserSessionIDPattern.MatchString(question.Browser.SessionID) ||
		strings.TrimSpace(question.Browser.TabID) == "" || len(question.Browser.TabID) > 128 ||
		len(question.Choices) != 0) {
		return invalidToolRequest("browser handoff requires one existing session and tab, without answer choices")
	}
	if question.Browser != nil && approved && answer != "browser_returned" {
		return invalidToolRequest("browser handoff accepts only the explicit browser return")
	}
	seen := make(map[string]bool, len(question.Choices))
	for _, choice := range question.Choices {
		if strings.TrimSpace(choice) == "" || len(choice) > 2000 || seen[choice] {
			return invalidToolRequest("invalid clarification choices")
		}
		seen[choice] = true
	}
	if approved && (strings.TrimSpace(answer) == "" || len(answer) > 16000) {
		return invalidToolRequest("clarification answer must contain 1 to 16000 bytes")
	}
	if !approved && answer != "" {
		return invalidToolRequest("declined clarification cannot contain an answer")
	}
	return nil
}
