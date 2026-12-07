package cli

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestNativeOutputLateRecaptureKeepsOriginalCandidatesAndBytes(t *testing.T) {
	project := t.TempDir()
	event := &NativeItemEvent{Method: "item/completed", Params: []byte(
		`{"threadId":"session","turnId":"turn","item":{"id":"file","type":"fileChange","status":"completed","changes":[{"path":"index.html","kind":{"type":"add"},"diff":"+original"}]}}`)}
	if err := os.WriteFile(filepath.Join(project, "index.html"), []byte(`<link rel="stylesheet" href="theme.css"><p>original</p>`), 0600); err != nil {
		t.Fatal(err)
	}
	if err := CaptureNativeItemOutputs(context.Background(), project, event); err != nil {
		t.Fatal(err)
	}
	if event.Outputs[0].BundleError == "" {
		t.Fatal("missing original dependency became a complete bundle")
	}
	if err := os.WriteFile(filepath.Join(project, "theme.css"), []byte("p{color:red}"), 0600); err != nil {
		t.Fatal(err)
	}
	captured, err := RecaptureNativeItemOutputs(context.Background(), project, event)
	if err != nil || captured.Outputs[0].BundleError != "" ||
		!bytes.Equal(captured.Params, event.Params) || captured.Outputs[0].Reference != event.Outputs[0].Reference {
		t.Fatal("late recapture lost original identity", err)
	}
	if err := os.WriteFile(filepath.Join(project, "theme.css"), []byte("p{color:blue}"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := RecaptureNativeItemOutputs(context.Background(), project, captured); err == nil {
		t.Fatal("late recapture replaced an already captured dependency")
	}
	if err := os.WriteFile(filepath.Join(project, "index.html"), []byte("changed"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := RecaptureNativeItemOutputs(context.Background(), project, event); err == nil {
		t.Fatal("late retry replaced entry bytes captured before upload")
	}
}

func TestNativeOutputLateRecaptureMissingOriginalAndForeignLocation(t *testing.T) {
	project := t.TempDir()
	event := &NativeItemEvent{Method: "item/completed", Params: []byte(
		`{"threadId":"session","turnId":"turn","item":{"id":"file","type":"fileChange","status":"completed","changes":[{"path":"original.md","kind":{"type":"add"}}]}}`)}
	if err := CaptureNativeItemOutputs(context.Background(), project, event); err != nil {
		t.Fatal(err)
	}
	if event.Outputs[0].Error == "" {
		t.Fatal("missing file became an empty original")
	}
	if err := os.WriteFile(filepath.Join(project, "original.md"), []byte("# now available"), 0600); err != nil {
		t.Fatal(err)
	}
	captured, err := RecaptureNativeItemOutputs(context.Background(), project, event)
	if err != nil || string(captured.Outputs[0].Body) != "# now available" || event.Outputs[0].Error == "" {
		t.Fatal("late capture changed the original failure or lost actual bytes", err)
	}
	foreign := t.TempDir()
	if _, err := RecaptureNativeItemOutputs(context.Background(), foreign, captured); err == nil {
		t.Fatal("different location replaced captured bytes with a missing original")
	}
}
