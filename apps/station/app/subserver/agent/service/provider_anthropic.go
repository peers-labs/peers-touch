package service

import (
	"bytes"
	"encoding/json"
	"fmt"
	"sort"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
)

type anthropicContentBlock struct {
	Type  string          `json:"type"`
	Text  string          `json:"text"`
	ID    string          `json:"id"`
	Name  string          `json:"name"`
	Input json.RawMessage `json:"input"`
}

type providerResponseFormatError struct{ message string }

func (e *providerResponseFormatError) Error() string { return e.message }

func (b anthropicContentBlock) validateType() error {
	if b.Type == "" || b.Type != strings.TrimSpace(b.Type) {
		return &providerResponseFormatError{message: "anthropic content block requires a canonical type"}
	}
	return nil
}

func toAnthropicTools(definitions []*domain.ToolDefinition) ([]map[string]any, error) {
	validated, err := toOpenAITools(definitions)
	if err != nil {
		return nil, err
	}
	tools := make([]map[string]any, 0, len(validated))
	for _, tool := range validated {
		tools = append(tools, map[string]any{
			"name": tool.Function.Name, "description": tool.Function.Description,
			"input_schema": tool.Function.Parameters,
		})
	}
	return tools, nil
}

func providerAnthropicToolCalls(blocks []anthropicContentBlock) ([]ProviderToolCall, error) {
	var calls []ProviderToolCall
	seen := make(map[string]bool)
	for _, block := range blocks {
		if err := block.validateType(); err != nil {
			return nil, err
		}
		if block.Type != "tool_use" {
			continue
		}
		input := bytes.TrimSpace(block.Input)
		if block.ID == "" || block.ID != strings.TrimSpace(block.ID) ||
			block.Name == "" || block.Name != strings.TrimSpace(block.Name) || seen[block.ID] ||
			len(input) == 0 || input[0] != '{' || !json.Valid(input) {
			return nil, &providerResponseFormatError{message: "anthropic tool_use requires unique canonical id, name and object input"}
		}
		seen[block.ID] = true
		var compact bytes.Buffer
		if err := json.Compact(&compact, input); err != nil {
			return nil, err
		}
		calls = append(calls, ProviderToolCall{ID: block.ID, Name: block.Name, Arguments: compact.String()})
	}
	return calls, nil
}

// Both cached and plain requests consume the same native assistant/result pairs.
func toAnthropicMessages(messages []domain.Message) ([]map[string]any, error) {
	out := make([]map[string]any, 0, len(messages))
	pending := make(map[string]bool)
	for _, message := range messages {
		// Opening instructions live in the separate system field. Ordered
		// request-local system/resource input stays here as an API text block;
		// this wire projection never changes or persists the domain message.
		role := "user"
		var blocks []any
		switch message.Role {
		case domain.MessageRoleAssistant:
			role = "assistant"
			if len(pending) != 0 {
				return nil, &providerResponseFormatError{message: "anthropic assistant precedes pending tool results"}
			}
			if strings.TrimSpace(message.Content) != "" {
				blocks = append(blocks, map[string]any{"type": "text", "text": message.Content})
			}
			if len(message.ToolCallsJSON) != 0 {
				var native []openAIToolCall
				if err := json.Unmarshal(message.ToolCallsJSON, &native); err != nil {
					return nil, &providerResponseFormatError{message: "decode anthropic assistant calls"}
				}
				nativeBlocks := make([]anthropicContentBlock, 0, len(native))
				for _, call := range native {
					if call.Type != "" && call.Type != "function" {
						return nil, &providerResponseFormatError{message: "anthropic assistant has unsupported tool call type"}
					}
					nativeBlocks = append(nativeBlocks, anthropicContentBlock{
						Type: "tool_use", ID: call.ID, Name: call.Function.Name,
						Input: json.RawMessage(call.Function.Arguments),
					})
				}
				calls, err := providerAnthropicToolCalls(nativeBlocks)
				if err != nil {
					return nil, err
				}
				if len(calls) == 0 {
					return nil, &providerResponseFormatError{message: "anthropic assistant requires valid tool calls"}
				}
				for _, call := range calls {
					input := bytes.TrimSpace([]byte(call.Arguments))
					if pending[call.ID] || len(input) == 0 || input[0] != '{' {
						return nil, &providerResponseFormatError{message: "anthropic assistant has duplicate or malformed tool calls"}
					}
					pending[call.ID] = true
					blocks = append(blocks, map[string]any{
						"type": "tool_use", "id": call.ID, "name": call.Name,
						"input": json.RawMessage(input),
					})
				}
			}
		case domain.MessageRoleTool:
			var metadata struct {
				ID string `json:"tool_call_id"`
			}
			if err := json.Unmarshal(message.MetadataJSON, &metadata); err != nil || !pending[metadata.ID] {
				return nil, &providerResponseFormatError{message: "anthropic tool result requires an original pending tool_call_id"}
			}
			delete(pending, metadata.ID)
			blocks = append(blocks, map[string]any{
				"type": "tool_result", "tool_use_id": metadata.ID, "content": message.Content,
			})
		default:
			if len(pending) != 0 {
				return nil, &providerResponseFormatError{message: "anthropic user input precedes pending tool results"}
			}
			if strings.TrimSpace(message.Content) != "" {
				blocks = append(blocks, map[string]any{"type": "text", "text": message.Content})
			}
		}
		if len(blocks) == 0 {
			continue
		}
		if message.Role == domain.MessageRoleTool && len(out) > 0 && out[len(out)-1]["role"] == "user" {
			previous := out[len(out)-1]
			previous["content"] = append(previous["content"].([]any), blocks...)
		} else {
			out = append(out, map[string]any{"role": role, "content": blocks})
		}
	}
	if len(pending) != 0 {
		return nil, &providerResponseFormatError{message: "anthropic history has unanswered tool calls"}
	}
	return out, nil
}

type anthropicStreamTool struct {
	block   anthropicContentBlock
	partial strings.Builder
	stopped bool
}

type anthropicStreamTools struct {
	calls   map[int]*anthropicStreamTool
	active  map[int]bool
	seen    map[int]bool
	stopped bool
}

func (s *anthropicStreamTools) consume(data string) error {
	var event struct {
		Type  string                `json:"type"`
		Index *int                  `json:"index"`
		Block anthropicContentBlock `json:"content_block"`
		Delta struct {
			Type    string `json:"type"`
			Partial string `json:"partial_json"`
		} `json:"delta"`
	}
	if err := json.Unmarshal([]byte(data), &event); err != nil || event.Type == "" {
		return &providerResponseFormatError{message: "invalid anthropic stream event"}
	}
	if s.stopped && event.Type != "ping" {
		return &providerResponseFormatError{message: "anthropic event follows message_stop"}
	}
	switch event.Type {
	case "error":
		return fmt.Errorf("anthropic stream reported an error")
	case "message_stop":
		if len(s.active) != 0 {
			return &providerResponseFormatError{message: "anthropic message stopped before content blocks"}
		}
		s.stopped = true
	case "content_block_start":
		if err := event.Block.validateType(); err != nil {
			return err
		}
		if event.Index == nil || *event.Index < 0 || s.seen[*event.Index] {
			return &providerResponseFormatError{message: "anthropic stream has invalid tool index"}
		}
		if s.active == nil {
			s.active = make(map[int]bool)
			s.seen = make(map[int]bool)
		}
		s.active[*event.Index] = true
		s.seen[*event.Index] = true
		if event.Block.Type != "tool_use" {
			return nil
		}
		if s.calls == nil {
			s.calls = make(map[int]*anthropicStreamTool)
		}
		s.calls[*event.Index] = &anthropicStreamTool{block: event.Block}
	case "content_block_delta":
		if event.Delta.Type != "input_json_delta" {
			return nil
		}
		if event.Index == nil || s.calls[*event.Index] == nil || s.calls[*event.Index].stopped {
			return &providerResponseFormatError{message: "anthropic tool delta has no active original block"}
		}
		s.calls[*event.Index].partial.WriteString(event.Delta.Partial)
	case "content_block_stop":
		if event.Index == nil || !s.active[*event.Index] {
			return &providerResponseFormatError{message: "anthropic content stop has no active block"}
		}
		delete(s.active, *event.Index)
		if event.Index != nil && s.calls[*event.Index] != nil {
			if s.calls[*event.Index].stopped {
				return &providerResponseFormatError{message: "anthropic tool block stopped twice"}
			}
			s.calls[*event.Index].stopped = true
		}
	}
	return nil
}

func (s *anthropicStreamTools) result() ([]ProviderToolCall, error) {
	if !s.stopped {
		return nil, fmt.Errorf("anthropic stream ended before message_stop")
	}
	indexes := make([]int, 0, len(s.calls))
	for index := range s.calls {
		indexes = append(indexes, index)
	}
	sort.Ints(indexes)
	blocks := make([]anthropicContentBlock, 0, len(indexes))
	for _, index := range indexes {
		call := s.calls[index]
		if !call.stopped {
			return nil, &providerResponseFormatError{message: "anthropic stream ended before tool block stop"}
		}
		block := call.block
		if call.partial.Len() != 0 {
			block.Input = json.RawMessage(call.partial.String())
		}
		blocks = append(blocks, block)
	}
	return providerAnthropicToolCalls(blocks)
}
