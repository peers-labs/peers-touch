package externalruntime

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
)

func TestNativeStreamPreservesWhitespaceAndLongContent(t *testing.T) {
	content := "\n    code := \"" + strings.Repeat("x", 5000) + "\"\n\n"
	encoded, _ := json.Marshal(map[string]any{"type": "text.delta", "content": content})
	stream := "{\"type\":\"thread.started\",\"thread_id\":\"native-1\"}\n" + string(encoded) +
		"\n{\"type\":\"turn.completed\"}\n"
	var emitted strings.Builder
	result, err := consumeEvents(context.Background(), strings.NewReader(stream), "", false,
		func(_ context.Context, delta Delta) error { emitted.WriteString(delta.Content); return nil },
		func(context.Context, string) error { return nil }, nil)
	if err != nil || !result.completed || result.content.String() != content || emitted.String() != content {
		t.Fatalf("native content changed: err=%v, completed=%v, stored=%d, emitted=%d",
			err, result.completed, result.content.Len(), emitted.Len())
	}
}

func TestNativeActivityPreservesOriginalItemAndRejectsChangedMetadata(t *testing.T) {
	source := &cli.NativeItemEvent{Method: "item/completed", Params: []byte(
		`{"threadId":"thread","turnId":"turn","item":{"id":"file","type":"fileChange","status":"completed","changes":[{"path":"output.html","diff":"+original"}],"durationMs":9007199254740993}}`)}
	activity := &Activity{ID: "file", Kind: "file_change", Status: "completed", Title: "File", NativeItem: source}
	body, _ := json.Marshal(map[string]any{"type": "activity", "activity": activity})
	event, err := normalizeEvent(context.Background(), string(body))
	if err != nil || event.delta == nil || event.delta.Activity.NativeItem == nil ||
		string(event.delta.Activity.NativeItem.Params) != string(source.Params) {
		t.Fatal("native item metadata was discarded", event, err)
	}
	activity.Status = "failed"
	body, _ = json.Marshal(map[string]any{"type": "activity", "activity": activity})
	if _, err := normalizeEvent(context.Background(), string(body)); err == nil {
		t.Fatal("native activity metadata replaced the actual outcome")
	}
	original := `{"id":"original","type":"file_change","status":"failed","changes":[{"path":"output.html","diff":"+real"}],"extension":9007199254740993}`
	event, err = normalizeEvent(context.Background(), `{"type":"item.completed","item":`+original+`}`)
	if err != nil || event.delta == nil || event.delta.Activity.Status != "failed" ||
		string(event.delta.Activity.Item) != original {
		t.Fatal("native exec item lost its full original payload", event, err)
	}
	event, err = normalizeEvent(context.Background(), `{"type":"item.completed","item":{"id":"command","type":"command_execution","status":"completed","exit_code":8,"aggregated_output":"actual error"}}`)
	if err != nil || event.delta == nil || event.delta.Activity.Status != "failed" {
		t.Fatal("native exec nonzero exit became success", event, err)
	}
	event, err = normalizeEvent(context.Background(), `{"type":"item.completed","item":{"id":"file","type":"file_change"}}`)
	if err != nil || event.delta == nil || event.delta.Activity.Status != "unknown" {
		t.Fatal("native exec missing outcome became success", event, err)
	}
}

func TestNativeActivityPreservesOriginalNonExecutionKind(t *testing.T) {
	for _, kind := range []string{"userMessage", "planUpdate"} {
		t.Run(kind, func(t *testing.T) {
			params, err := json.Marshal(map[string]any{"threadId": "original-session", "turnId": "original-turn",
				"item": map[string]any{"id": "original-item", "type": kind, "content": "original user material"}})
			if err != nil {
				t.Fatal(err)
			}
			source := &cli.NativeItemEvent{Method: "item/completed", Params: params}
			activity := &Activity{ID: "original-item", Kind: kind, Status: "completed",
				Title: kind, NativeItem: source}
			body, err := json.Marshal(map[string]any{"type": "activity", "activity": activity})
			if err != nil {
				t.Fatal(err)
			}
			event, err := normalizeEvent(context.Background(), string(body))
			if err != nil || event.delta == nil || event.delta.Activity == nil {
				t.Fatal("original non-execution item was refused", err)
			}
			var retained Activity
			if err := json.Unmarshal([]byte(event.delta.Content), &retained); err != nil {
				t.Fatal(err)
			}
			item, err := cli.DecodeNativeItem(retained.NativeItem)
			if err != nil || retained.Kind != kind || retained.Kind != item.Kind ||
				retained.ID != item.ItemID || retained.Status != item.Status ||
				string(retained.NativeItem.Params) != string(params) {
				t.Fatal("normalized activity no longer matches its original item", retained.Kind, err)
			}
			activity.Kind = "foreign"
			body, _ = json.Marshal(map[string]any{"type": "activity", "activity": activity})
			if _, err := normalizeEvent(context.Background(), string(body)); err == nil {
				t.Fatal("changed native kind bypassed original metadata validation")
			}
		})
	}
}

func TestNativeStreamRejectsFailureAndContradictoryCompletion(t *testing.T) {
	prefix := "{\"type\":\"session.started\",\"session_id\":\"native-1\"}\n"
	for _, test := range []struct{ name, stream string }{
		{"error", `{"type":"error","message":"private vendor diagnostic"}`},
		{"failed", `{"type":"turn.failed","code":"execution_failed"}`},
		{"invalid_json", `{"type":`},
		{"null", `null`},
		{"session_changed", `{"type":"session.started","session_id":"other"}`},
		{"empty_session", `{"type":"session.started","session_id":""}`},
		{"invalid_item", `{"type":"item.completed","item":null}`},
		{"completion_differs", "{\"type\":\"text.delta\",\"content\":\"first\"}\n{\"type\":\"turn.completed\",\"content\":\"other\"}"},
		{"post_completion", "{\"type\":\"turn.completed\"}\n{\"type\":\"text.delta\",\"content\":\"late\"}"},
	} {
		t.Run(test.name, func(t *testing.T) {
			_, err := consumeEvents(context.Background(), strings.NewReader(prefix+test.stream+"\n"), "", false,
				nil, func(context.Context, string) error { return nil }, nil)
			if err == nil || strings.Contains(err.Error(), "private vendor diagnostic") {
				t.Fatalf("invalid stream was accepted or leaked diagnostics: %v", err)
			}
		})
	}
}

func TestNativeStreamMapsNestedResumeFailureWithoutDiagnostic(t *testing.T) {
	_, err := consumeEvents(context.Background(), strings.NewReader(
		"{\"type\":\"turn.failed\",\"error\":{\"message\":\"no rollout found: private vendor diagnostic\"}}\n"),
		"native-1", true, nil, nil, nil)
	if !IsFailureKind(err, FailureResumeUnavailable) || strings.Contains(err.Error(), "private vendor diagnostic") {
		t.Fatalf("native resume failure mapping=%v", err)
	}
}
