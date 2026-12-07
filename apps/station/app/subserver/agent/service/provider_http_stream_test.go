package service

import (
	"context"
	"errors"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
)

func TestParseOpenAIStreamDelta(t *testing.T) {
	for _, test := range []struct{ input, kind, content string }{
		{`{"model":"gpt-test","choices":[{"delta":{"content":"hello"},"finish_reason":null}]}`, "text", "hello"},
		{`{"choices":[{"delta":{"reasoning_content":"think"}}]}`, "thinking", "think"},
	} {
		delta, _, finish, ok := parseOpenAIStreamDelta(test.input)
		if !ok || delta.Type != test.kind || delta.Content != test.content || finish != "" {
			t.Fatalf("stream delta: %+v %q %t", delta, finish, ok)
		}
	}
}

func TestParseOllamaStreamDelta(t *testing.T) {
	for _, test := range []struct{ input, kind, content string }{
		{`{"model":"llama-test","message":{"content":"hello"},"done":false,"prompt_eval_count":3,"eval_count":5}`, "text", "hello"},
		{`{"model":"llama-test","message":{"thinking":"inspect"},"done":false}`, "thinking", "inspect"},
	} {
		delta, model, finish, _, _, ok := parseOllamaStreamDelta(test.input)
		if !ok || delta.Type != test.kind || delta.Content != test.content || finish != "" || model != "llama-test" {
			t.Fatalf("stream delta: %+v %q %q %t", delta, model, finish, ok)
		}
	}
	_, model, finish, input, output, ok := parseOllamaStreamDelta(
		`{"model":"llama-test","done":true,"done_reason":"stop","prompt_eval_count":7,"eval_count":11}`)
	if ok || model != "llama-test" || finish != "stop" || input != 7 || output != 11 {
		t.Fatal("Ollama terminal metadata was lost")
	}
}

func TestParseOllamaStreamToolCall(t *testing.T) {
	calls, err := parseOllamaStreamToolCalls(`{"message":{"tool_calls":[{"id":"provider-call-1",
		"function":{"index":0,"name":"skills_list","arguments":{"category":"installed"}}}]},"done":false}`)
	if err != nil || len(calls) != 1 || calls[0].ID != "provider-call-1" ||
		calls[0].Name != "skills_list" || calls[0].Arguments != `{"category":"installed"}` {
		t.Fatalf("Ollama tool identity lost: %+v %v", calls, err)
	}
}

func TestParseAnthropicStreamDelta(t *testing.T) {
	for _, test := range []struct{ input, kind, content string }{
		{`{"type":"content_block_delta","delta":{"type":"text_delta","text":"hello"}}`, "text", "hello"},
		{`{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"reason"}}`, "thinking", "reason"},
	} {
		delta, model, finish, input, output, ok := parseAnthropicStreamDelta(test.input)
		if !ok || delta.Type != test.kind || delta.Content != test.content ||
			model != "" || finish != "" || input != 0 || output != 0 {
			t.Fatalf("Anthropic delta: %+v", delta)
		}
	}
	_, model, _, input, output, ok := parseAnthropicStreamDelta(
		`{"type":"message_start","message":{"model":"claude-test","usage":{"input_tokens":13,"output_tokens":0}}}`)
	if ok || model != "claude-test" || input != 13 || output != 0 {
		t.Fatal("Anthropic start metadata lost")
	}
	_, _, finish, _, output, ok := parseAnthropicStreamDelta(
		`{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":17}}`)
	if ok || finish != "end_turn" || output != 17 {
		t.Fatal("Anthropic terminal metadata lost")
	}
}

func TestProviderServiceRefusesCompleteNativeAgent(t *testing.T) {
	openAdmissionTestDB(t, t.Name())
	ctx := context.Background()
	record, err := NewProviderConfigService().Create(ctx, ProviderCreateRequest{
		ActorPTID: "actor", ProviderID: "codex-cli",
	})
	if err != nil {
		t.Fatal(err)
	}
	_, err = NewProviderService(nil).Call(ctx, &ProviderCallRequest{
		ProviderID: record.ID, UserID: "actor", Model: "native-model",
		Messages: []domain.Message{{Role: domain.MessageRoleUser, Content: "must not launch"}},
	})
	var business *errcode.BizError
	if !errors.As(err, &business) || business.Payload.GetDetails()["reason_code"] != "native_agent_requires_runtime_execution" {
		t.Fatalf("model call admitted native execution: %v", err)
	}
}
