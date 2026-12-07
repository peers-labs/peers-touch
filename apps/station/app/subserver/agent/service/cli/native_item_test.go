package cli

import (
	"encoding/json"
	"testing"
)

func TestNativeItemRetainsActualOutputAndFailure(t *testing.T) {
	for _, test := range []struct {
		item, kind, status string
	}{
		{`{"id":"command","type":"commandExecution","command":"original","status":"completed","exitCode":0,"durationMs":9007199254740993,"aggregatedOutput":"line\n  next","extension":{"a":1}}`, "command_execution", "completed"},
		{`{"id":"command","type":"commandExecution","status":"completed","exitCode":8}`, "command_execution", "failed"},
		{`{"id":"command","type":"commandExecution","status":"declined","exitCode":null}`, "command_execution", "declined"},
		{`{"id":"command","type":"commandExecution","status":"declined","exitCode":9}`, "command_execution", "declined"},
		{`{"id":"file","type":"fileChange","status":"completed","changes":[{"path":"output.html","kind":{"type":"add"},"diff":"+real"}]}`, "file_change", "completed"},
	} {
		params := []byte(`{"threadId":"thread","turnId":"turn","item":` + test.item + `}`)
		var observed *NativeItemEvent
		if err := emitNativeItemActivity("item/completed", params, func(value any) error {
			body, err := json.Marshal(value)
			if err != nil {
				return err
			}
			var envelope struct {
				Activity struct {
					NativeItem *NativeItemEvent `json:"native_item"`
				} `json:"activity"`
			}
			if err := json.Unmarshal(body, &envelope); err != nil {
				return err
			}
			observed = envelope.Activity.NativeItem
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		item, err := DecodeNativeItem(observed)
		if err != nil || item.Kind != test.kind || item.Status != test.status || !item.Complete ||
			string(item.Item) != test.item || string(observed.Params) != string(params) {
			t.Fatal("original native item bytes or outcome changed", item, err)
		}
	}
}

func TestNativeItemRejectsFalseCompletionAndRetainsProgress(t *testing.T) {
	for _, invalid := range []string{
		`{"id":"x","type":"commandExecution"}`,
		`{"id":"x","type":"fileChange","status":"inProgress"}`,
		`{"type":"fileChange","status":"completed"}`,
	} {
		if _, err := DecodeNativeItem(&NativeItemEvent{Method: "item/completed",
			Params: []byte(`{"threadId":"thread","turnId":"turn","item":` + invalid + `}`)}); err == nil {
			t.Fatal("native item accepted missing identity or outcome")
		}
	}
	params := []byte(`{"threadId":"thread","turnId":"turn","itemId":"original-command","delta":"actual\nstdout"}`)
	item, err := DecodeNativeItem(&NativeItemEvent{Method: "item/commandExecution/outputDelta", Params: params})
	if err != nil || item.Complete || item.Status != "running" || item.ItemID != "original-command" {
		t.Fatal("native output progress became a completed tool", item, err)
	}
}
