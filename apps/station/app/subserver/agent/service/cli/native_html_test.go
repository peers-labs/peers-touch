package cli

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestNativeHTMLCapturesExplicitRecursiveDependenciesAndNoWorkspaceScan(t *testing.T) {
	project := t.TempDir()
	files := map[string]string{
		"report/index.html": `<html><head><link rel="stylesheet" href="../theme.css?version=1"></head><body style="background:url(../pixel.svg)"><img src="../pixel.svg"><script src="../script.js"></script></body></html>`,
		"theme.css":         `/* url(unreported.txt) */ @import 'colors.css'; body{background:url(pixel.svg)}`,
		"colors.css":        `h1{color:blue}`,
		"pixel.svg":         `<svg xmlns="http://www.w3.org/2000/svg"></svg>`,
		"script.js":         `window.original = 1;`,
		"unreported.txt":    "never capture this",
	}
	for name, body := range files {
		if err := os.MkdirAll(filepath.Dir(filepath.Join(project, name)), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(project, name), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	event := nativeOutputFileEvent("report/index.html")
	if err := CaptureNativeItemOutputs(context.Background(), project, event); err != nil {
		t.Fatal(err)
	}
	output := event.Outputs[0]
	if output.BundleError != "" || output.EntryPath != "report/index.html" || len(output.Resources) != 4 ||
		ValidateNativeOutputSnapshots(context.Background(), event) != nil {
		t.Fatal("original dependency bundle was not complete", output.BundleError, output.Resources)
	}
	for _, resource := range output.Resources {
		if resource.Path == "unreported.txt" || !bytes.Equal(resource.Body, []byte(files[resource.Path])) {
			t.Fatal("dependency capture scanned workspace or replaced original bytes", resource.Path)
		}
	}
	os.WriteFile(filepath.Join(project, "colors.css"), []byte("later bytes"), 0600)
	if !bytes.Equal(output.Resources[1].Body, []byte(files["colors.css"])) {
		t.Fatal("later workspace edit changed the frozen dependency")
	}
	output.Resources[1].Body = []byte("changed original")
	output.Resources[1].Size = uint64(len(output.Resources[1].Body))
	if ValidateNativeOutputSnapshots(context.Background(), event) == nil {
		t.Fatal("modified dependency bytes survived original transport validation")
	}
}

func TestNativeHTMLRefusesForeignMissingLinkedAndUnboundedDependencies(t *testing.T) {
	for _, reference := range []string{"missing.css", "../escape.css", "/absolute.css", "https://example.test/remote.css",
		"link.css", "huge.css"} {
		t.Run(reference, func(t *testing.T) {
			project := t.TempDir()
			os.WriteFile(filepath.Join(project, "index.html"), []byte(`<link rel="stylesheet" href="`+reference+`">`), 0600)
			os.WriteFile(filepath.Join(project, "huge.css"), make([]byte, NativeOutputFileLimit+1), 0600)
			os.Symlink(filepath.Join(project, "huge.css"), filepath.Join(project, "link.css"))
			event := nativeOutputFileEvent("index.html")
			if err := CaptureNativeItemOutputs(context.Background(), project, event); err != nil ||
				len(event.Outputs) != 1 || event.Outputs[0].Error != "" || event.Outputs[0].BundleError == "" ||
				ValidateNativeOutputSnapshots(context.Background(), event) != nil {
				t.Fatal("unavailable dependency was silently considered a complete bundle", err)
			}
		})
	}
}

func TestNativeHTMLSelectionCannotReadNewWorkspaceOrInventDependency(t *testing.T) {
	body := []byte(`<link rel="stylesheet" href="theme.css">`)
	cssBody := []byte(`h1{color:red}`)
	available := []*NativeOutputResource{{Path: "theme.css", Name: "theme.css", MIMEType: "text/css",
		Body: cssBody, Size: uint64(len(cssBody)), SHA256: nativeOutputDigest(cssBody)}}
	selected, err := SelectNativeHTMLResources(context.Background(), "index.html", body, available)
	if err != nil || len(selected) != 1 || !bytes.Equal(selected[0].Body, cssBody) {
		t.Fatal("immutable base dependencies could not supply the edited entry", err)
	}
	if _, err := SelectNativeHTMLResources(context.Background(), "index.html", []byte(`<img src="new.png">`), available); err == nil {
		t.Fatal("HTML edit acquired an uncaptured dependency")
	}
	extra := append(selected, &NativeOutputResource{Path: "extra.css", Name: "extra.css", MIMEType: "text/css",
		Body: nil, SHA256: nativeOutputDigest(nil)})
	if ValidateNativeHTMLResources(context.Background(), "index.html", body, extra, "", NativeOutputTotalLimit) == nil {
		t.Fatal("unreferenced dependency was added after capture")
	}
	if _, err := SelectNativeHTMLResources(context.Background(), "index.html", []byte(`<style>@import "\74 heme.css";</style>`), available); err == nil {
		t.Fatal("unsupported escaped resource URL disappeared silently")
	}
	_, err = SelectNativeHTMLResources(context.Background(), "index.html", []byte(`<img src="data:image/png;base64,aGVsbG8=">`), nil)
	if err != nil {
		t.Fatal("self-contained HTML acquired a filesystem dependency", err)
	}
	huge := &NativeOutputResource{Path: "theme.css", Name: "theme.css", MIMEType: "text/css",
		Body: []byte(strings.Repeat(" ", NativeOutputFileLimit+1))}
	huge.Size, huge.SHA256 = uint64(len(huge.Body)), nativeOutputDigest(huge.Body)
	if _, err := SelectNativeHTMLResources(context.Background(), "index.html", body, []*NativeOutputResource{huge}); err == nil {
		t.Fatal("HTML edit escaped the original dependency size limit")
	}
}
