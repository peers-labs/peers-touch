package cli

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func collectExecItems(t *testing.T, request *NativeTaskRequest, stream string) ([]*NativeItemEvent, error) {
	t.Helper()
	var items []*NativeItemEvent
	err := ConsumeNativeTaskOutput(context.Background(), request, strings.NewReader(stream),
		func(_ context.Context, output io.Reader) error {
			decoder := json.NewDecoder(output)
			for {
				var event struct {
					Activity struct {
						NativeItem *NativeItemEvent `json:"native_item"`
					} `json:"activity"`
				}
				if err := decoder.Decode(&event); err != nil {
					if err == io.EOF {
						return nil
					}
					return err
				}
				if event.Activity.NativeItem != nil {
					items = append(items, event.Activity.NativeItem)
				}
			}
		})
	return items, err
}

func TestNativeExecOutputUsesOriginalCaptureWithoutInventedTurn(t *testing.T) {
	project := t.TempDir()
	entry := []byte(`<link rel="stylesheet" href="theme.css"><p>原始内容</p>`)
	css := []byte("p{color:red}")
	for name, body := range map[string][]byte{
		"index.html": entry, "theme.css": css, "unreported.md": []byte("must not be scanned"),
	} {
		if err := os.WriteFile(filepath.Join(project, name), body, 0600); err != nil {
			t.Fatal(err)
		}
	}
	line := `{"type":"item.completed", "item":{"id":"file-1","type":"file_change","status":"completed","changes":[{"path":"index.html","kind":"add"},{"path":"deleted.md","kind":"delete"}],"extension":9007199254740993}}`
	stream := `{"type":"thread.started","thread_id":"original-session"}` + "\n" +
		`{"type":"item.started","item":{"id":"command-1","type":"command_execution","status":"in_progress"}}` + "\n" +
		`{"type":"item.completed","item":{"id":"command-1","type":"command_execution","status":"completed","exit_code":9,"aggregated_output":"actual\n  error"}}` + "\n" +
		line + "\n" + `{"type":"turn.completed"}` + "\n"
	items, err := collectExecItems(t, &NativeTaskRequest{Command: []string{"codex"}, Workspace: project}, stream)
	if err != nil || len(items) != 3 {
		t.Fatal("original exec items were lost", len(items), err)
	}
	progress, err := DecodeNativeItem(items[0])
	if err != nil || progress.Complete || len(items[0].Outputs) != 0 {
		t.Fatal("progress became captured output", progress, err)
	}
	command, err := DecodeNativeItem(items[1])
	if err != nil || command.Status != "failed" || command.TurnID != "" ||
		len(items[1].Outputs) != 1 || string(items[1].Outputs[0].Body) != "actual\n  error" {
		t.Fatal("exec command lost actual outcome or original bytes", command, err)
	}
	file, err := DecodeNativeItem(items[2])
	if err != nil || file.ThreadID != "original-session" || file.TurnID != "" || file.ItemID != "file-1" ||
		!bytes.Contains(items[2].Params, []byte(line)) || len(items[2].Outputs) != 1 {
		t.Fatal("exec capture invented native identity or changed original event", file, err)
	}
	captured := items[2].Outputs[0]
	if captured.Role != "after" || captured.ChangeType != "created" || captured.UnifiedDiff != "" ||
		!bytes.Equal(captured.Body, entry) || len(captured.Resources) != 1 ||
		!bytes.Equal(captured.Resources[0].Body, css) {
		t.Fatal("exec original entry/dependencies were not captured", captured)
	}
	retry, err := RecaptureNativeItemOutputs(context.Background(), project, items[2])
	if err != nil || !bytes.Equal(retry.Params, items[2].Params) || retry.Outputs[0].Reference != captured.Reference {
		t.Fatal("exec retry lost its original event or reference", err)
	}
	if err := os.WriteFile(filepath.Join(project, "theme.css"), []byte("changed"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := RecaptureNativeItemOutputs(context.Background(), project, items[2]); err == nil {
		t.Fatal("exec retry replaced captured original dependency bytes")
	}
}

func TestNativeExecOutputMissingOutcomeAndFileStayHonest(t *testing.T) {
	project := t.TempDir()
	stream := `{"type":"item.completed","item":{"id":"unknown","type":"file_change","changes":[{"path":"absent.md","kind":"add"}]}}` + "\n" +
		`{"type":"item.completed","item":{"id":"missing","type":"file_change","status":"completed","changes":[{"path":"absent.md","kind":"add"}]}}` + "\n" +
		`{"type":"item.completed","item":{"id":"declined","type":"command_execution","status":"declined","exit_code":9,"aggregated_output":"no execution"}}` + "\n"
	items, err := collectExecItems(t, &NativeTaskRequest{Command: []string{"traecli"}, SessionID: "resumed-session", Workspace: project}, stream)
	if err != nil || len(items) != 3 {
		t.Fatal(len(items), err)
	}
	unknown, err := DecodeNativeItem(items[0])
	if err != nil || unknown.Complete || unknown.Status != "unknown" || len(items[0].Outputs) != 0 {
		t.Fatal("missing exec outcome became successful capture", unknown, err)
	}
	if len(items[1].Outputs) != 1 || items[1].Outputs[0].Error == "" || items[1].Outputs[0].SHA256 != "" ||
		len(items[2].Outputs) != 0 {
		t.Fatal("missing or declined exec became a captured empty file")
	}
	declined, err := DecodeNativeItem(items[2])
	if err != nil || declined.Status != "declined" {
		t.Fatal("declined exec became an execution failure", declined, err)
	}
	if err := os.WriteFile(filepath.Join(project, "absent.md"), []byte("now available"), 0600); err != nil {
		t.Fatal(err)
	}
	retry, err := RecaptureNativeItemOutputs(context.Background(), project, items[1])
	if err != nil || string(retry.Outputs[0].Body) != "now available" || items[1].Outputs[0].Error == "" {
		t.Fatal("late exec read changed original failure or lost bytes", err)
	}
}

func TestNativeExecOutputRefusesForeignSessionAndNonterminalCompletion(t *testing.T) {
	for _, stream := range []string{
		`{"type":"thread.started","thread_id":"foreign"}`,
		`{"type":"item.completed","item":{"id":"file","type":"file_change","status":"in_progress"}}`,
		`{"type":"item.completed","item":{"type":"file_change","status":"completed"}}`,
	} {
		if _, err := collectExecItems(t, &NativeTaskRequest{Command: []string{"codex"}, SessionID: "original"}, stream+"\n"); err == nil {
			t.Fatal("invalid original exec identity or outcome was accepted")
		}
	}
	if _, err := collectExecItems(t, &NativeTaskRequest{Command: []string{"codex"}},
		`{"type":"item.completed","item":{"id":"file","type":"file_change","status":"completed"}}`+"\n"); err == nil {
		t.Fatal("exec item acquired an invented session")
	}
}
