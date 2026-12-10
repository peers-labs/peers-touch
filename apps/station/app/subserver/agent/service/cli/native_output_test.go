package cli

import (
	"bytes"
	"context"
	"encoding/json"
	"mime"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestNativeOutputDocumentTypesDoNotDependOnHostMIMEMapping(t *testing.T) {
	original := mime.TypeByExtension(".md")
	if original == "" {
		original = "application/octet-stream"
	}
	t.Cleanup(func() { _ = mime.AddExtensionType(".md", original) })
	for _, hostType := range []string{"application/octet-stream", "text/x-host-markdown"} {
		if err := mime.AddExtensionType(".md", hostType); err != nil {
			t.Fatal(err)
		}
		project := t.TempDir()
		for name, want := range map[string]string{
			"original.md": "text/markdown", "original.MARKDOWN": "text/markdown",
			"original.ts": "text/plain", "original.yaml": "application/yaml",
			"original.json": "application/json", "original.ptcapture-binary": "application/octet-stream",
		} {
			body := []byte("# Original 中文\r\n")
			if want == "application/octet-stream" {
				body = []byte{0, 255, 1, 128}
			}
			if err := os.WriteFile(filepath.Join(project, name), body, 0600); err != nil {
				t.Fatal(err)
			}
			event := nativeOutputFileEvent(name)
			if err := CaptureNativeItemOutputs(context.Background(), project, event); err != nil {
				t.Fatal(err)
			}
			if len(event.Outputs) != 1 || event.Outputs[0].Error != "" ||
				event.Outputs[0].MIMEType != want || !bytes.Equal(event.Outputs[0].Body, body) ||
				ValidateNativeOutputSnapshots(context.Background(), event) != nil {
				t.Fatal("host mapping changed original type, bytes or capture", name, event.Outputs)
			}
		}
	}
}

func nativeOutputFileEvent(paths ...string) *NativeItemEvent {
	changes := make([]map[string]any, 0, len(paths))
	for _, path := range paths {
		changes = append(changes, map[string]any{"path": path, "kind": map[string]any{"type": "add"}, "diff": "+original"})
	}
	body, _ := json.Marshal(map[string]any{"threadId": "original-thread", "turnId": "original-turn",
		"item": map[string]any{"id": "original-item", "type": "fileChange", "status": "completed", "changes": changes}})
	return &NativeItemEvent{Method: "item/completed", Params: body}
}

func TestNativeOutputReadsOnlyOriginalCandidatesAndRetainsExactBytes(t *testing.T) {
	project := t.TempDir()
	if err := os.Mkdir(filepath.Join(project, "nested"), 0700); err != nil {
		t.Fatal(err)
	}
	body := []byte("# Original\n\n  中文\r\n" + strings.Repeat("full bytes\n", 800))
	name := filepath.Join(project, "nested", "summary.md")
	if err := os.WriteFile(name, body, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(project, "unreported.md"), []byte("not a candidate"), 0600); err != nil {
		t.Fatal(err)
	}
	event := nativeOutputFileEvent(name)
	original := string(event.Params)
	if err := CaptureNativeItemOutputs(context.Background(), project, event); err != nil {
		t.Fatal(err)
	}
	wire, _ := json.Marshal(event)
	var restored NativeItemEvent
	if err := json.Unmarshal(wire, &restored); err != nil || ValidateNativeOutputSnapshots(context.Background(), &restored) != nil ||
		len(restored.Outputs) != 1 || restored.Outputs[0].Error != "" ||
		string(restored.Outputs[0].Body) != string(body) || string(restored.Params) != original ||
		restored.Outputs[0].Name != "summary.md" || restored.Outputs[0].Role != "after" {
		t.Fatal("original complete bytes, candidate or transport identity changed", err)
	}
	if err := os.WriteFile(name, []byte("later revision"), 0600); err != nil {
		t.Fatal(err)
	}
	if string(restored.Outputs[0].Body) != string(body) {
		t.Fatal("new project bytes replaced the original snapshot")
	}
	restored.Outputs[0].Body[0] = '!'
	if ValidateNativeOutputSnapshots(context.Background(), &restored) == nil {
		t.Fatal("changed snapshot bytes were accepted")
	}
	if err := CaptureNativeItemOutputs(context.Background(), project, event); err == nil {
		t.Fatal("same capture was silently replaced by a later revision")
	}
}

func TestNativeOutputRefusesMissingEscapedLinkedAndOversizedOriginals(t *testing.T) {
	project := t.TempDir()
	outside := filepath.Join(t.TempDir(), "outside.md")
	if err := os.WriteFile(outside, []byte("foreign"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(project, "link.md")); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(project, "large.md"), make([]byte, NativeOutputFileLimit+1), 0600); err != nil {
		t.Fatal(err)
	}
	for _, candidate := range []string{"missing.md", outside, "../outside.md", "link.md", "large.md"} {
		event := nativeOutputFileEvent(candidate)
		if err := CaptureNativeItemOutputs(context.Background(), project, event); err != nil {
			t.Fatal(err)
		}
		if len(event.Outputs) != 1 || event.Outputs[0].Error == "" ||
			len(event.Outputs[0].Body) != 0 || event.Outputs[0].SHA256 != "" ||
			ValidateNativeOutputSnapshots(context.Background(), event) != nil {
			t.Fatal("unreadable original became an empty successful artifact", candidate)
		}
		event.Outputs[0].SHA256 = nativeOutputDigest(nil)
		if ValidateNativeOutputSnapshots(context.Background(), event) == nil {
			t.Fatal("failed capture claimed successful empty bytes")
		}
	}
}

func TestNativeOutputCommandRetainsFailedActualOutputWithoutGuessingFiles(t *testing.T) {
	output := "failed command\n  do not scan generated.html\r\n" + strings.Repeat("error bytes\n", 800)
	item, _ := json.Marshal(map[string]any{"threadId": "thread", "turnId": "turn",
		"item": map[string]any{"id": "command", "type": "commandExecution", "status": "failed",
			"exitCode": 9, "aggregatedOutput": output}})
	event := &NativeItemEvent{Method: "item/completed", Params: item}
	if err := CaptureNativeItemOutputs(context.Background(), "", event); err != nil ||
		ValidateNativeOutputSnapshots(context.Background(), event) != nil || len(event.Outputs) != 1 ||
		string(event.Outputs[0].Body) != output || event.Outputs[0].Path != "" {
		t.Fatal("actual failed output was lost or parsed as file candidates", err)
	}
	event.Outputs[0].Body = []byte("different")
	event.Outputs[0].Size = uint64(len(event.Outputs[0].Body))
	event.Outputs[0].SHA256 = nativeOutputDigest(event.Outputs[0].Body)
	if ValidateNativeOutputSnapshots(context.Background(), event) == nil {
		t.Fatal("same-hash replacement did not compare original command bytes")
	}
	declined := nativeOutputFileEvent("does-not-exist.md")
	declined.Params = []byte(strings.Replace(string(declined.Params), `"status":"completed"`, `"status":"declined"`, 1))
	if err := CaptureNativeItemOutputs(context.Background(), t.TempDir(), declined); err != nil || len(declined.Outputs) != 0 {
		t.Fatal("declined item acquired an execution output", err)
	}
}

func TestNativeOutputMoveReadsOriginalProtocolDestination(t *testing.T) {
	project := t.TempDir()
	body := []byte("# Moved original\n")
	if err := os.WriteFile(filepath.Join(project, "new.md"), body, 0600); err != nil {
		t.Fatal(err)
	}
	event := &NativeItemEvent{Method: "item/completed", Params: []byte(
		`{"threadId":"thread","turnId":"turn","item":{"id":"move","type":"fileChange","status":"completed","changes":[{"path":"old.md","kind":{"type":"update","move_path":"new.md"},"diff":"+moved"}]}}`)}
	if err := CaptureNativeItemOutputs(context.Background(), project, event); err != nil ||
		ValidateNativeOutputSnapshots(context.Background(), event) != nil || len(event.Outputs) != 1 ||
		event.Outputs[0].Path != "new.md" || event.Outputs[0].Name != "new.md" ||
		!bytes.Equal(event.Outputs[0].Body, body) {
		t.Fatal("moved output used an unavailable source instead of its original destination", err)
	}
}
