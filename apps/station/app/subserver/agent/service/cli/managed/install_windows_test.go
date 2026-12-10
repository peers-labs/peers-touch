//go:build windows

package managed

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli/environment"
)

// The independent test process is copied to an isolated node.exe. Its init
// provides a deterministic Node/npm protocol fixture without cmd or PowerShell.
// This proves OS installation mechanics, not official Node or vendor behavior.
func init() {
	if !strings.EqualFold(filepath.Base(os.Args[0]), "node.exe") {
		return
	}
	args := os.Args[1:]
	for _, arg := range args {
		if arg == "--version" {
			fmt.Fprintln(os.Stdout, "fixture 1.2.3")
			os.Exit(0)
		}
	}
	if len(args) == 0 {
		os.Exit(71)
	}
	if filepath.Base(args[0]) == "npm-cli.js" {
		mode, _ := os.ReadFile(args[0])
		if string(mode) == "block" {
			_ = os.WriteFile(filepath.Join(filepath.Dir(os.Args[0]), "installer-started"), nil, 0600)
			for {
				time.Sleep(10 * time.Millisecond)
			}
		}
		dir := filepath.Join("node_modules", "@openai", "codex")
		if os.MkdirAll(filepath.Join(dir, "bin"), 0700) != nil ||
			os.WriteFile(filepath.Join(dir, "bin", "codex.js"), []byte("// original fixture"), 0600) != nil ||
			os.WriteFile(filepath.Join(dir, "package.json"),
				[]byte(`{"version":"1.2.3","bin":{"codex":"bin/codex.js"}}`), 0600) != nil {
			os.Exit(72)
		}
		fmt.Fprintln(os.Stderr, "npm http fetch fixture")
		os.Exit(0)
	}
	raw, _ := json.Marshal(args[1:])
	if os.WriteFile(filepath.Join(os.Getenv("HOME"), "original-arguments.json"), raw, 0600) != nil {
		os.Exit(73)
	}
	os.Exit(0)
}

func provisionWindowsNodeFixture(t *testing.T, manager *Manager) *installEnv {
	t.Helper()
	env := newInstallEnv(manager.Root())
	if err := os.MkdirAll(filepath.Dir(env.npmBinary()), 0700); err != nil {
		t.Fatal(err)
	}
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	input, err := os.Open(executable)
	if err != nil {
		t.Fatal(err)
	}
	defer input.Close()
	output, err := os.Create(env.nodeBinary())
	if err != nil {
		t.Fatal(err)
	}
	_, copyErr := io.Copy(output, input)
	closeErr := output.Close()
	if copyErr != nil || closeErr != nil {
		t.Fatal("copy independent Node fixture", copyErr, closeErr)
	}
	if err := os.WriteFile(env.npmBinary(), []byte("ready"), 0600); err != nil {
		t.Fatal(err)
	}
	nodeOS, arch, err := nodePlatform()
	if err != nil {
		t.Fatal(err)
	}
	if err := writeJSON(filepath.Join(env.nodeDir, ".receipt.json"),
		nodeReceipt{Version: pinnedNodeVersion, OS: nodeOS, Arch: arch}); err != nil {
		t.Fatal(err)
	}
	return env
}

func TestManagedWindowsInstallActivatesStructuredCommandAndRollsBack(t *testing.T) {
	manager := newManagerForTest(filepath.Join(t.TempDir(), "owner & percent% !"), "")
	env := provisionWindowsNodeFixture(t, manager)
	spec, _ := FindSpec("codex-cli")
	for _, id := range []string{"codex-cli", "claude-cli", "opencode-cli"} {
		snapshot := manager.Snapshot(id, "")
		if snapshot.State != StateMissing || !snapshot.InstallSupported {
			t.Fatalf("Windows npm adapter unavailable: %s %+v", id, snapshot)
		}
	}
	if manager.Snapshot("cursor-cli", "").InstallSupported {
		t.Fatal("POSIX vendor installer was advertised on Windows")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := manager.EnsureReady(ctx, spec.ProviderID); err != nil {
		t.Fatal(err)
	}
	defer manager.Stop(context.Background())
	if snapshot := manager.Snapshot(spec.ProviderID, ""); snapshot.State != StateReady ||
		snapshot.InstalledVersion != "1.2.3" {
		t.Fatalf("original Windows activation unavailable: %+v", snapshot)
	}
	activation := filepath.Join(env.binDir, spec.Command+cli.ManagedNPMManifestSuffix)
	original, err := os.ReadFile(activation)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Lstat(filepath.Join(manager.Root(), "tools", spec.ProviderID, "current")); !os.IsNotExist(err) {
		t.Fatal("Windows installation created a second activation pointer")
	}
	args := []string{"model with spaces", `& echo injected`, `%PATH%`, `!literal!`, `"quoted"`}
	selected := cli.VerifyCliBinaryFor([]string{spec.Command}, []string{env.binDir})
	command, err := cli.ResolveNativeCommand(append([]string{selected.Path}, args...))
	if !selected.Available || err != nil {
		t.Fatal("original lookup cannot resolve its own Windows installation", err)
	}
	for _, actor := range []string{"actor-alice", "actor-bob"} {
		state := filepath.Join(t.TempDir(), actor)
		childEnv, err := environment.Build(state, nil, nil)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := cli.RunProcess(ctx, cli.ProcessRequest{Command: command, Workspace: state,
			Environment: childEnv}, func(_ context.Context, output io.Reader) error {
			_, err := io.Copy(io.Discard, output)
			return err
		}); err != nil {
			t.Fatal(err)
		}
		raw, err := os.ReadFile(filepath.Join(state, "home", "original-arguments.json"))
		var observed []string
		if err != nil || json.Unmarshal(raw, &observed) != nil || !reflect.DeepEqual(args, observed) {
			t.Fatal("Windows launcher changed arguments or private HOME", string(raw), err)
		}
	}
	staging, err := os.MkdirTemp(filepath.Join(env.root, "tools"), ".failed-upgrade-")
	if err != nil {
		t.Fatal(err)
	}
	err = activateTool(ctx, env, spec, staging,
		func(path string, _ *installEnv, _ Spec, _, _ string) error {
			return os.WriteFile(path, []byte(`{"node":"missing.exe"}`), 0600)
		})
	if err == nil {
		t.Fatal("invalid Windows activation passed verification")
	}
	restored, err := os.ReadFile(activation)
	if err != nil || !reflect.DeepEqual(original, restored) || !wrapperReady(env.root, spec.Command) {
		t.Fatal("failed Windows upgrade lost the original activation", err)
	}
}

func TestManagedWindowsCancelJoinsOriginalInstallerBeforeRemovingStaging(t *testing.T) {
	manager := newManagerForTest(t.TempDir(), "")
	env := provisionWindowsNodeFixture(t, manager)
	if err := os.WriteFile(env.npmBinary(), []byte("block"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.Start(context.Background(), "codex-cli"); err != nil {
		t.Fatal(err)
	}
	defer manager.Stop(context.Background())
	deadline := time.Now().Add(5 * time.Second)
	for {
		if _, err := os.Stat(filepath.Join(env.nodeDir, "installer-started")); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("independent Windows installer did not start")
		}
		time.Sleep(10 * time.Millisecond)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := manager.Stop(ctx); err != nil {
		t.Fatal("Windows installation resources were not joined", err)
	}
	if manager.Snapshot("codex-cli", "").State != StateFailed {
		t.Fatal("cancelled Windows installation became ready")
	}
	staged, _ := filepath.Glob(filepath.Join(manager.Root(), "tools", ".codex-cli-install-*"))
	if len(staged) != 0 || wrapperReady(manager.Root(), "codex") {
		t.Fatal("cancelled installation retained staging or became active")
	}
}
