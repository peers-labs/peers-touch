package cli

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli/environment"
)

func nativeAccountTestState(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	if _, err := environment.Build(root, nil, nil); err != nil {
		t.Fatal(err)
	}
	return root
}

func TestNativeAccountProjectionRejectsEscapesAndPreservesTaskFiles(t *testing.T) {
	root := nativeAccountTestState(t)
	if err := os.WriteFile(filepath.Join(root, "task.txt"), []byte("keep"), 0o600); err != nil {
		t.Fatal(err)
	}
	files := []NativeAccountFile{{Path: "codex/auth.json", Content: []byte("original-owner-login")}}
	if err := ProjectNativeAccount(root, NativeAccountPaths("codex-cli"), files); err != nil {
		t.Fatal(err)
	}
	private, err := os.OpenRoot(root)
	if err != nil {
		t.Fatal(err)
	}
	defer private.Close()
	if environment.PrivateEntry(private, files[0].Path, 0600) != nil {
		t.Fatal("native account bytes are not private")
	}
	for _, name := range []string{"../auth.json", "/auth.json", "home/.bashrc", "codex/sessions/session.json"} {
		if err := ProjectNativeAccount(root, NativeAccountPaths("codex-cli"),
			[]NativeAccountFile{{Path: name, Content: []byte("untrusted")}}); err == nil {
			t.Fatalf("native account projected forbidden path %q", name)
		}
	}
	outside := t.TempDir()
	if err := os.Remove(filepath.Join(root, "codex", "auth.json")); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(root, "codex")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(root, "codex")); err != nil {
		t.Fatal(err)
	}
	if err := ProjectNativeAccount(root, NativeAccountPaths("codex-cli"), files); err == nil {
		t.Fatal("native account followed a replaced state directory")
	}
	if _, err := os.Stat(filepath.Join(outside, "auth.json")); !os.IsNotExist(err) {
		t.Fatal("native account escaped private state")
	}
	if body, err := os.ReadFile(filepath.Join(root, "task.txt")); err != nil || string(body) != "keep" {
		t.Fatal("account projection changed task files")
	}
}

func TestNativeAccountRefreshReadsOnlyApprovedPrivateFiles(t *testing.T) {
	root := nativeAccountTestState(t)
	original := []NativeAccountFile{{Path: "codex/auth.json", Content: []byte("imported")}}
	if err := ProjectNativeAccount(root, NativeAccountPaths("codex-cli"), original); err != nil {
		t.Fatal(err)
	}
	published := 0
	publish := func(ctx context.Context, files []NativeAccountFile) error {
		if ctx.Err() != nil || len(files) != 1 || files[0].Path != original[0].Path ||
			string(files[0].Content) != "refreshed" {
			t.Fatal("refresh lost exact private account or used the cancelled task context")
		}
		published++
		return nil
	}
	if err := PublishNativeAccountRefresh(context.Background(), root, NativeAccountPaths("codex-cli"), original, publish); err != nil || published != 0 {
		t.Fatal("unchanged account wrote the vault", err)
	}
	accountPath := filepath.Join(root, original[0].Path)
	if err := os.WriteFile(accountPath, []byte("refreshed"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "codex", "session.json"), []byte("not-account"), 0o600); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := PublishNativeAccountRefresh(ctx, root, NativeAccountPaths("codex-cli"), original, publish); err != nil || published != 1 {
		t.Fatal("cancelled task lost its refreshed token", err)
	}
	for _, kind := range []string{"symlink-file", "empty", "oversized", "symlink-root"} {
		t.Run(kind, func(t *testing.T) {
			state := nativeAccountTestState(t)
			if err := ProjectNativeAccount(state, NativeAccountPaths("codex-cli"), original); err != nil {
				t.Fatal(err)
			}
			name := filepath.Join(state, original[0].Path)
			switch kind {
			case "symlink-file":
				_ = os.Remove(name)
				_ = os.Symlink(filepath.Join(state, "codex", "config.toml"), name)
				_ = os.WriteFile(filepath.Join(state, "codex", "config.toml"), []byte("refreshed"), 0o600)
			case "empty":
				_ = os.WriteFile(name, nil, 0o600)
			case "oversized":
				_ = os.WriteFile(name, make([]byte, 256*1024+1), 0o600)
			case "symlink-root":
				link := filepath.Join(t.TempDir(), "state")
				_ = os.Symlink(state, link)
				state = link
			}
			if err := PublishNativeAccountRefresh(context.Background(), state, NativeAccountPaths("codex-cli"), original, publish); err == nil {
				t.Fatal("invalid refreshed file entered the vault")
			}
		})
	}
}

func TestNativeAccountReplacementRetiresOmittedLogin(t *testing.T) {
	root := nativeAccountTestState(t)
	if err := ProjectNativeAccount(root, NativeAccountPaths("codex-cli"), []NativeAccountFile{
		{Path: "codex/auth.json", Content: []byte("old-account")},
		{Path: "codex/config.toml", Content: []byte("old-config")},
	}); err != nil {
		t.Fatal(err)
	}
	if err := ProjectNativeAccount(root, NativeAccountPaths("codex-cli"), []NativeAccountFile{
		{Path: "codex/config.toml", Content: []byte("new-config")},
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(root, "codex", "auth.json")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("replacement retained the previous account login")
	}
}

func TestNativeCursorAccountUsesPlatformAuthFileInsteadOfConfigOverride(t *testing.T) {
	root := nativeAccountTestState(t)
	paths := NativeAccountPaths("cursor-cli")
	if len(paths) != 2 || nativeCursorAuthPath() == "cursor/auth.json" {
		t.Fatal("Cursor auth still shares the global settings override path")
	}
	files := []NativeAccountFile{{Path: nativeCursorAuthPath(), Content: []byte("explicit-native-login")}}
	if err := ProjectNativeAccount(root, paths, files); err != nil {
		t.Fatal(err)
	}
	if body, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(nativeCursorAuthPath()))); err != nil || string(body) != "explicit-native-login" {
		t.Fatal("Cursor native credentials were not delivered to its actual file backend", err)
	}
	if err := ValidateNativeAccountFiles(paths,
		[]NativeAccountFile{{Path: "cursor/auth.json", Content: []byte("wrong-location")}}); err == nil {
		t.Fatal("obsolete Cursor auth path was admitted")
	}
}

func TestNativeAccountConcurrentLaunchesKeepExactCredentialAndDaemonHome(t *testing.T) {
	base := t.TempDir()
	binary := writeExecutable(t, base, "traecli", "#!/bin/sh\nexit 0\n")
	executor := NewExecutor()
	var wait sync.WaitGroup
	homes := make(chan string, 2)
	for _, owner := range []string{"first", "second"} {
		owner := owner
		wait.Add(1)
		go func() {
			defer wait.Done()
			home := filepath.Join(base, owner)
			req := &NativeTaskRequest{ActorPTID: owner, RecordID: owner + "-original",
				Command: []string{binary}, AccountPaths: NativeAccountPaths("trae-cli"),
				AccountFiles: []NativeAccountFile{{Path: "trae/cli/auth.json", Content: []byte(owner)}},
				Prompt:       "input"}
			launch, _, err := executor.PrepareNativeTask(context.Background(), req, home)
			if err != nil {
				t.Error(err)
				return
			}
			env := map[string]string{}
			for _, item := range launch.Environment {
				key, value, _ := strings.Cut(item, "=")
				env[key] = value
			}
			body, err := os.ReadFile(filepath.Join(env["TRAECLI_HOME"], "auth.json"))
			if err != nil || string(body) != owner ||
				env["TRAECLI_HOME"] != filepath.Join(env["TRAE_HOME"], "cli") ||
				env["CODEX_HOME"] != env["TRAECLI_HOME"] {
				t.Error("native account or daemon crossed invocation ownership")
				return
			}
			homes <- env["TRAECLI_HOME"]
		}()
	}
	wait.Wait()
	close(homes)
	seen := map[string]bool{}
	for home := range homes {
		if seen[home] {
			t.Fatal("concurrent native tasks shared a daemon identity")
		}
		seen[home] = true
	}
	if len(seen) != 2 {
		t.Fatal("concurrent native launch was not prepared")
	}
}
