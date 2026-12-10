package externalruntime

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"
)

func TestNativeProtocolsKeepTextCompletionAndSessionIdentity(t *testing.T) {
	for _, test := range []struct{ adapter, input string }{
		{"cursor", `{"type":"system","subtype":"init","session_id":"session-1"}
{"type":"assistant","message":{"content":[{"type":"text","text":"  full\n"}]}}
{"type":"result","subtype":"success","is_error":false,"result":"  full\n"}`},
		{"claude", `{"type":"system","subtype":"init","session_id":"session-1"}
{"type":"assistant","message":{"content":[{"type":"text","text":"  full\n"}]}}
{"type":"result","subtype":"success","is_error":false,"result":"  full\n"}`},
		{"opencode", `{"type":"step_start","sessionID":"session-1"}
{"type":"text","sessionID":"session-1","part":{"text":"  full\n"}}
{"type":"step_finish","sessionID":"session-1","part":{"reason":"stop"}}`},
	} {
		t.Run(test.adapter, func(t *testing.T) {
			session := ""
			result, err := consumeRuntimeEvents(context.Background(), strings.NewReader(test.input),
				"", false, false, func(line string) (normalizedEvent, error) {
					return normalizeNativeEvent(context.Background(), test.adapter, line)
				}, nil, func(_ context.Context, id string) error { session = id; return nil }, nil)
			if err != nil || !result.completed || session != "session-1" || result.content.String() != "  full\n" {
				t.Fatalf("native protocol=%s result=%+v session=%q error=%v", test.adapter, result, session, err)
			}
		})
	}
	for _, adapter := range []string{"cursor", "claude"} {
		event, err := normalizeNativeEvent(context.Background(), adapter, `{"type":"result","subtype":"error","is_error":true}`)
		if err != nil || event.failureCode == "" || event.terminal {
			t.Fatal("failed native result became successful completion", event, err)
		}
		_, err = consumeRuntimeEvents(context.Background(), strings.NewReader(
			`{"type":"assistant","session_id":"another-session","message":{"content":[]}}`),
			"original-session", true, false, func(line string) (normalizedEvent, error) {
				return normalizeNativeEvent(context.Background(), adapter, line)
			}, nil, nil, nil)
		if !IsFailureKind(err, FailureOutput) {
			t.Fatal("native resumed envelope changed the selected session", err)
		}
	}
}

func TestNativeSessionObservationOccursOnceOnActualStartAndResume(t *testing.T) {
	for _, resuming := range []bool{false, true} {
		t.Run(map[bool]string{false: "start", true: "resume"}[resuming], func(t *testing.T) {
			expected := ""
			if resuming {
				expected = "session-1"
			}
			var observed []string
			var activities []ActivityKind
			result, err := consumeRuntimeEvents(context.Background(), strings.NewReader(
				`{"type":"thread.started","thread_id":"session-1"}
{"type":"thread.started","thread_id":"session-1"}
{"type":"text.delta","content":"answer"}
{"type":"turn.completed"}`), expected, resuming, true,
				func(line string) (normalizedEvent, error) { return normalizeEvent(context.Background(), line) },
				func(context.Context, Delta) error {
					if !reflect.DeepEqual(observed, []string{"session-1"}) {
						t.Fatal("output overtook or duplicated session observation", observed)
					}
					return nil
				},
				func(_ context.Context, id string) error { observed = append(observed, id); return nil },
				func(kind ActivityKind) { activities = append(activities, kind) })
			activity := ActivitySessionCreated
			if resuming {
				activity = ActivitySessionResumed
			}
			if err != nil || !result.completed || !result.sessionObserved ||
				result.sessionID != "session-1" || result.content.String() != "answer" ||
				!reflect.DeepEqual(activities, []ActivityKind{activity}) {
				t.Fatal("original session observation is incorrect", result, activities, err)
			}
		})
	}
	refusal := errors.New("original session observation refused")
	for _, expected := range []string{"", "session-1"} {
		output := 0
		result, err := consumeRuntimeEvents(context.Background(), strings.NewReader(
			`{"type":"thread.started","thread_id":"session-1"}
{"type":"text.delta","content":"must not arrive"}`), expected, expected != "", true,
			func(line string) (normalizedEvent, error) { return normalizeEvent(context.Background(), line) },
			func(context.Context, Delta) error { output++; return nil },
			func(context.Context, string) error { return refusal }, nil)
		if !errors.Is(err, refusal) || result.sessionObserved || output != 0 {
			t.Fatal("refused session observation admitted output or success", result, output, err)
		}
	}
}
