package managed

import (
	"os"
	"path/filepath"
	"testing"
)

func TestNPMPackageEntryUsesOriginalBinWithoutShellShim(t *testing.T) {
	root := t.TempDir()
	spec := Spec{Command: "codex", Package: "@openai/codex@latest"}
	packageDir := filepath.Join(root, "node_modules", "@openai", "codex")
	if err := os.MkdirAll(filepath.Join(packageDir, "bin"), 0700); err != nil {
		t.Fatal(err)
	}
	for _, entry := range []string{"bin/codex.js", "bin/codex"} {
		if err := os.WriteFile(filepath.Join(packageDir, entry), []byte("#!/usr/bin/env node\nprocess.stdout.write('original\\n');"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	for _, bin := range []string{`{"codex":"bin/codex.js"}`, `{"codex":"bin/codex"}`} {
		if err := os.WriteFile(filepath.Join(packageDir, "package.json"), []byte(`{"bin":`+bin+`}`), 0600); err != nil {
			t.Fatal(err)
		}
		entry, metadata, err := npmPackageEntry(root, spec)
		if err != nil || filepath.Dir(metadata) != packageDir || filepath.Dir(entry) != filepath.Join(packageDir, "bin") {
			t.Fatalf("original npm bin was not resolved: %s %s %v", entry, metadata, err)
		}
	}
	for _, bin := range []string{`{"other":"bin/codex.js"}`, `{"codex":"../../escape.js"}`,
		`{"codex":"C:\\escape.js"}`, `{"codex":"bin/codex.cmd"}`, `{"codex":"bin/missing.js"}`, `null`} {
		if err := os.WriteFile(filepath.Join(packageDir, "package.json"), []byte(`{"bin":`+bin+`}`), 0600); err != nil {
			t.Fatal(err)
		}
		if _, _, err := npmPackageEntry(root, spec); err == nil {
			t.Fatalf("unsafe or absent bin was accepted: %s", bin)
		}
	}
}
