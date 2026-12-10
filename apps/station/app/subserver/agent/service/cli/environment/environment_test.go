package environment

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestPrivateEnvironmentLoadsRealNPMConfiguration(t *testing.T) {
	npm, err := exec.LookPath("npm")
	if err != nil {
		t.Skip("npm is not installed")
	}
	entries, err := Build(t.TempDir(), nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, npm, "--version")
	cmd.Env = entries
	if output, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("real npm cannot load private configuration: %v: %s", err, output)
	} else if strings.TrimSpace(string(output)) == "" {
		t.Fatal("npm did not report its version")
	}
}

func TestPrivateEnvironmentRejectsOverridesAndDoesNotInheritAuthentication(t *testing.T) {
	root := t.TempDir()
	t.Setenv("HOME", root)
	t.Setenv("CODEX_API_KEY", "station-key-must-not-leak")
	t.Setenv("BASH_ENV", "/station/init.sh")
	t.Setenv("XDG_CONFIG_HOME", "/station/config")
	alice, err := ActorRoot(root, "ptid:person:alice/../../escape")
	if err != nil {
		t.Fatal(err)
	}
	bob, _ := ActorRoot(root, "ptid:person:bob")
	if alice == bob || filepath.Dir(alice) != filepath.Join(root, "actors") {
		t.Fatal("actor identity escaped or collided")
	}
	entries, err := Build(ToolRoot(alice, "codex-cli"), nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	values := map[string]string{}
	for _, entry := range entries {
		key, value, _ := strings.Cut(entry, "=")
		values[key] = value
	}
	if values["HOME"] == root || values["CODEX_API_KEY"] != "" || values["BASH_ENV"] != "" ||
		values["XDG_CONFIG_HOME"] == "/station/config" {
		t.Fatal("private CLI environment inherited Station state")
	}
	for _, key := range []string{"HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "TMPDIR", "CODEX_HOME", "CLAUDE_CONFIG_DIR", "TRAE_HOME", "TRAECLI_HOME"} {
		file, err := os.Open(values[key])
		if err != nil {
			t.Fatal(err)
		}
		permissionErr := CheckPrivatePermissions(file, 0700)
		closeErr := file.Close()
		if permissionErr != nil || closeErr != nil {
			t.Fatalf("%s directory is not private: %v", key, err)
		}
	}
	for _, key := range []string{"HOME", "TMPDIR", "XDG_CACHE_HOME", "CODEX_HOME", "CLAUDE_CONFIG_DIR",
		"CURSOR_CONFIG_DIR", "AGENT_CLI_CREDENTIAL_STORE", "PATH", "BASH_ENV", "NODE_OPTIONS", "LD_PRELOAD", "NPM_CONFIG_USERCONFIG", "ANTHROPIC_API_KEY"} {
		if _, err := Build(ToolRoot(alice, "codex-cli"), nil, map[string]string{key: "override"}); err == nil {
			t.Fatalf("reserved environment variable accepted: %s", key)
		}
	}
}

func TestNativeCursorCannotUseStationOSCredentialStore(t *testing.T) {
	t.Setenv("AGENT_CLI_CREDENTIAL_STORE", "default")
	values, err := BuildForAdapter(t.TempDir(), nil, nil, "cursor")
	if err != nil {
		t.Fatal(err)
	}
	count := 0
	for _, value := range values {
		if strings.HasPrefix(value, "AGENT_CLI_CREDENTIAL_STORE=") {
			count++
			if value != "AGENT_CLI_CREDENTIAL_STORE=file" {
				t.Fatal("native Cursor selected a shared or inherited keychain")
			}
		}
	}
	if count != 1 {
		t.Fatal("Cursor credential backend has no unique execution owner")
	}
}

func TestPrivateEnvironmentRejectsReplacedNativeStateBeforeChangingPermissions(t *testing.T) {
	root, outside := t.TempDir(), t.TempDir()
	if err := os.Chmod(outside, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(root, "codex")); err != nil {
		t.Fatal(err)
	}
	if _, err := Build(root, nil, nil); err == nil {
		t.Fatal("environment preparation followed a replaced native state directory")
	}
	info, err := os.Stat(outside)
	if err != nil || info.Mode().Perm() != 0o755 {
		t.Fatal("environment preparation modified a foreign directory")
	}
	alias := filepath.Join(t.TempDir(), "state")
	if err := os.Symlink(outside, alias); err != nil {
		t.Fatal(err)
	}
	if _, err := Build(alias, nil, nil); err == nil {
		t.Fatal("environment preparation followed a replaced state root")
	}
}

func TestNativeTraeAndCodexReadTheirOwnAccountState(t *testing.T) {
	root := t.TempDir()
	for _, adapter := range []string{"trae", "codex"} {
		values, err := BuildForAdapter(root, nil, nil, adapter)
		if err != nil {
			t.Fatal(err)
		}
		env := map[string]string{}
		for _, value := range values {
			key, item, _ := strings.Cut(value, "=")
			if _, duplicate := env[key]; duplicate {
				t.Fatal("native environment contains duplicate aliases")
			}
			env[key] = item
		}
		expected := filepath.Join(root, "codex")
		if adapter == "trae" {
			expected = env["TRAECLI_HOME"]
		}
		if env["CODEX_HOME"] != expected {
			t.Fatal("native account lookup points at another adapter's empty state")
		}
	}
}
