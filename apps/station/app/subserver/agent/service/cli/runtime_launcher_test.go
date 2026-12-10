package cli

import (
	"os"
	"path/filepath"
	"testing"
)

func writeExecutable(t *testing.T, root, name, content string) string {
	t.Helper()
	path := filepath.Join(root, name)
	if err := os.WriteFile(path, []byte(content), 0o755); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestNativeLauncherResolvesManagedBinary(t *testing.T) {
	root := t.TempDir()
	path := writeExecutable(t, root, "codex", "#!/bin/sh\nexit 0\n")
	result := VerifyCliBinaryFor([]string{"codex"}, []string{root})
	if !result.Available || result.Path != path {
		t.Fatalf("managed binary was not selected: %+v", result)
	}
}
