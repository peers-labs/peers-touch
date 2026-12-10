package cli

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestManagedNPMLaunchKeepsStructuredArgumentsAndImmutablePackage(t *testing.T) {
	root := filepath.Join(t.TempDir(), "owner & percent% ! literal")
	manifest := ManagedNPMManifest{Node: "node/node.exe",
		EntryPoint:  "tools/codex-cli/versions/original/node_modules/@openai/codex/bin/codex.js",
		PackageJSON: "tools/codex-cli/versions/original/node_modules/@openai/codex/package.json"}
	for _, name := range []string{manifest.Node, manifest.EntryPoint, manifest.PackageJSON} {
		if err := os.MkdirAll(filepath.Dir(filepath.Join(root, name)), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(root, name), []byte("original"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	name := filepath.Join(root, "bin", "codex"+ManagedNPMManifestSuffix)
	if err := os.MkdirAll(filepath.Dir(name), 0700); err != nil {
		t.Fatal(err)
	}
	write := func(manifest ManagedNPMManifest) {
		t.Helper()
		raw, _ := json.Marshal(manifest)
		if err := os.WriteFile(name, raw, 0600); err != nil {
			t.Fatal(err)
		}
	}
	write(manifest)
	args := []string{"exec", "--model", "id with spaces", "& echo injected", "%PATH%", "\"quoted\"", "line\nbreak"}
	command, err := ResolveNativeCommand(append([]string{name}, args...))
	if err != nil || len(command) != len(args)+2 || !reflect.DeepEqual(command[2:], args) ||
		command[0] != filepath.Join(root, manifest.Node) || command[1] != filepath.Join(root, manifest.EntryPoint) {
		t.Fatalf("structured launch changed: %#v %v", command, err)
	}
	for _, scenario := range []string{"escape", "other-package", "missing", "unknown"} {
		t.Run(scenario, func(t *testing.T) {
			bad := manifest
			switch scenario {
			case "escape":
				bad.EntryPoint = "../outside.js"
			case "other-package":
				bad.EntryPoint = "tools/other/versions/id/node_modules/other/bin/other.js"
			case "missing":
				bad.EntryPoint = "tools/codex-cli/versions/original/node_modules/@openai/codex/bin/missing.js"
			}
			write(bad)
			if scenario == "unknown" {
				raw, _ := json.Marshal(bad)
				raw = append(raw[:len(raw)-1], []byte(",\"shell\":\"cmd.exe\"}")...)
				if err := os.WriteFile(name, raw, 0600); err != nil {
					t.Fatal(err)
				}
			}
			if _, err := ResolveNativeCommand([]string{name}); err == nil {
				t.Fatal("invalid managed activation was accepted")
			}
		})
	}
}
