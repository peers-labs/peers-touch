package cli

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"google.golang.org/protobuf/proto"
)

func nativeCapturedInputs() ([]*runtimev1.ContextInput, []*runtimev1.InputFile) {
	context := &runtimev1.ContextInput{Kind: "memory", SourceRefs: []string{"memory:original:version=1"},
		Content: "confirmed original memory\n"}
	sum := sha256.Sum256([]byte(context.Content))
	context.Sha256 = hex.EncodeToString(sum[:])
	file := &runtimev1.InputFile{ResourceId: "original-attachment", SourceRef: "oss:original",
		Filename: "../../AGENTS.md", ContentType: "text/plain", Content: []byte("original CRLF bytes\r\n"),
		SourceMetadata: `{"source_sha256":"captured-original"}`, ExecutionOwner: "station"}
	sum = sha256.Sum256(file.Content)
	file.Sha256, file.Size = hex.EncodeToString(sum[:]), uint64(len(file.Content))
	return []*runtimev1.ContextInput{context}, []*runtimev1.InputFile{file}
}

func TestNativeInputProjectionRetainsExactFilesAndResumeContext(t *testing.T) {
	root := t.TempDir()
	binary := filepath.Join(root, "codex")
	script := `#!/bin/sh
cat > input
cat "$PEERS_TOUCH_NATIVE_INPUT_MANIFEST" > read-manifest
for file in "$HOME"/../native-inputs/files/*/content; do
  cat "$file" > read-file
done
printf 'consumed'
`
	if err := os.WriteFile(binary, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	home := t.TempDir()
	contexts, files := nativeCapturedInputs()
	executor := NewExecutor()
	run := func(prompt string) string {
		t.Helper()
		req := &NativeTaskRequest{ActorPTID: "actor", RecordID: "original",
			Command: []string{binary}, SessionID: "same-session", Prompt: prompt,
			ContextInputs: contexts, InputFiles: files, InputsPrepared: true}
		var delivered int
		req.InputDelivered = func(_ context.Context, receipt *runtimev1.InputReceipt) error {
			if receipt.State != "delivered" {
				t.Error("builtin invented native readback")
			}
			delivered++
			return nil
		}
		launch, _, err := executor.PrepareNativeTask(context.Background(), req, home)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := RunProcess(context.Background(), launch, func(_ context.Context, output io.Reader) error {
			_, err := io.Copy(io.Discard, output)
			return err
		}); err != nil || delivered != 2 {
			t.Fatal("real native input delivery failed", err, delivered)
		}
		manifest, err := os.ReadFile(filepath.Join(home, "read-manifest"))
		if err != nil || !strings.Contains(string(manifest), contexts[0].Content[:len(contexts[0].Content)-1]) {
			t.Fatal("native child did not read exact manifest", err)
		}
		file, err := os.ReadFile(filepath.Join(home, "read-file"))
		if err != nil || string(file) != string(files[0].Content) {
			t.Fatal("captured file did not reach native child", err)
		}
		input, err := os.ReadFile(filepath.Join(home, "input"))
		if err != nil {
			t.Fatal(err)
		}
		return string(input)
	}
	first := run("first input")
	next := proto.Clone(contexts[0]).(*runtimev1.ContextInput)
	next.Content, next.SourceRefs = "updated confirmed memory\n", []string{"memory:original:version=2"}
	sum := sha256.Sum256([]byte(next.Content))
	next.Sha256 = hex.EncodeToString(sum[:])
	contexts = []*runtimev1.ContextInput{next}
	second := run("second input")
	if !strings.Contains(first, "confirmed original memory") ||
		!strings.Contains(second, "updated confirmed memory") || strings.Contains(second, "confirmed original memory") ||
		!strings.HasSuffix(second, "User:\nsecond input") {
		t.Fatal("native resume lost this round's context or replayed old input")
	}
	if _, err := os.Stat(filepath.Join(home, "AGENTS.md")); !os.IsNotExist(err) {
		t.Fatal("display filename became a project rule path", err)
	}
}

func TestNativeInputProjectionRefusesChangedOriginalBeforeLaunch(t *testing.T) {
	for _, scenario := range []string{"file", "manifest", "root", "symlink", "extra", "parent"} {
		t.Run(scenario, func(t *testing.T) {
			root := t.TempDir()
			if err := os.Chmod(root, 0700); err != nil {
				t.Fatal(err)
			}
			contexts, files := nativeCapturedInputs()
			_, manifest, check, _, err := prepareNativeInputs(root, "input", contexts, files, true)
			if err != nil {
				t.Fatal(err)
			}
			hash, _ := runtimev1.InputHash(files[0])
			file := filepath.Join(root, "native-inputs/files", hash, "content")
			switch scenario {
			case "file":
				if err := os.Chmod(file, 0600); err != nil {
					t.Fatal(err)
				}
			case "manifest":
				if err := os.Remove(manifest); err != nil {
					t.Fatal(err)
				}
			case "root":
				if err := os.Rename(root, root+"-original"); err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() { _ = os.RemoveAll(root + "-original") })
				if err := os.Mkdir(root, 0700); err != nil {
					t.Fatal(err)
				}
			case "symlink":
				if err := os.Remove(file); err != nil {
					t.Fatal(err)
				}
				if err := os.Symlink(manifest, file); err != nil {
					t.Fatal(err)
				}
			case "extra":
				if err := os.WriteFile(filepath.Join(filepath.Dir(file), "extra"), []byte("foreign"), 0400); err != nil {
					t.Fatal(err)
				}
			case "parent":
				if err := os.Chmod(filepath.Dir(file), 0755); err != nil {
					t.Fatal(err)
				}
			}
			if err := check(context.Background()); err == nil {
				t.Fatal("changed native input became launchable")
			}
		})
	}
}
