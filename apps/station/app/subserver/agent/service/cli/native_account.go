package cli

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli/environment"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
)

// NativeAccountFile is an explicit projection from the original credential
// owner. Session history, arbitrary host paths and shell startup files are not
// account inputs.
type NativeAccountFile struct {
	Path    string
	Content []byte
}

var nativeAccountPaths = map[string]map[string]bool{
	"codex-cli": {
		"codex/auth.json": true, "codex/config.toml": true,
	},
	"claude-cli": {
		"claude/.credentials.json": true, "claude/settings.json": true,
	},
	"cursor-cli": {
		"cursor/cli-config.json": true, nativeCursorAuthPath(): true,
	},
	"trae-cli": {
		"trae/cli/auth.json": true, "trae/cli/config.toml": true, "trae/traecli.toml": true,
	},
	"opencode-cli": {
		"data/opencode/auth.json": true, "config/opencode/opencode.json": true,
		"config/opencode/opencode.jsonc": true,
	},
}

// Cursor's file credential backend is separate from CURSOR_CONFIG_DIR.
// The native runtime follows the installed CLI's platform-specific path.
func nativeCursorAuthPath() string {
	switch runtime.GOOS {
	case "darwin":
		return "home/.cursor/auth.json"
	case "windows":
		return "home/AppData/Roaming/Cursor/auth.json"
	default:
		return "config/cursor/auth.json"
	}
}

func NativeAccountRequired(adapterID string) bool {
	_, known := nativeAccountPaths[adapterID]
	return known
}

func NativeAccountPaths(adapterID string) []string {
	paths := make([]string, 0, len(nativeAccountPaths[adapterID]))
	for name := range nativeAccountPaths[adapterID] {
		paths = append(paths, name)
	}
	sort.Strings(paths)
	return paths
}

func ValidateNativeAccountFiles(paths []string, files []NativeAccountFile) error {
	if err := runtimev1.ValidateNativeAccountPaths(paths); err != nil {
		return err
	}
	if len(paths) == 0 || len(files) == 0 || len(files) > 8 {
		return errors.New("native account requires supported adapter login/configuration files")
	}
	allowed := make(map[string]bool, len(paths))
	for _, name := range paths {
		allowed[name] = true
	}
	seen := make(map[string]bool, len(files))
	total := 0
	for _, file := range files {
		if !allowed[file.Path] || seen[file.Path] || len(file.Content) == 0 ||
			len(file.Content) > 256*1024 {
			return errors.New("native account contains an unsupported, duplicate or unbounded file")
		}
		total += len(file.Content)
		seen[file.Path] = true
	}
	if total > 512*1024 {
		return errors.New("native account package exceeds its size limit")
	}
	return nil
}

// ProjectNativeAccount never reads the Station's login. os.Root confines every
// write to the private execution state even if a previous task changed paths.
// Replace only approved files; task files and native session history remain.
func ProjectNativeAccount(stateRoot string, paths []string, files []NativeAccountFile) error {
	if err := ValidateNativeAccountFiles(paths, files); err != nil {
		return err
	}
	root, err := os.OpenRoot(stateRoot)
	if err != nil {
		return errors.New("native account private state is unavailable")
	}
	defer root.Close()
	if err := environment.PrivateEntry(root, ".", 0700); err != nil {
		return err
	}
	selected := make(map[string]bool, len(files))
	for _, file := range files {
		selected[file.Path] = true
	}
	// A replacement account may omit a file from the prior account. Never
	// leave that prior login available to the new invocation.
	for _, name := range paths {
		if selected[name] {
			continue
		}
		parent := ""
		for _, segment := range strings.Split(path.Dir(name), "/") {
			parent = path.Join(parent, segment)
			info, err := root.Lstat(parent)
			if errors.Is(err, os.ErrNotExist) {
				break
			}
			if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 ||
				environment.PrivateEntry(root, parent, 0700) != nil {
				return errors.New("previous native account directory is not private")
			}
		}
		if err := root.Remove(filepath.FromSlash(name)); err != nil && !errors.Is(err, os.ErrNotExist) {
			return errors.New("previous native account file cannot be removed")
		}
	}
	for _, file := range files {
		parent := ""
		for _, segment := range strings.Split(path.Dir(file.Path), "/") {
			parent = path.Join(parent, segment)
			if err := environment.PrivateDirectory(root, parent); err != nil {
				return errors.New("native account directory cannot be prepared")
			}
		}
		name := filepath.FromSlash(file.Path)
		if info, err := root.Lstat(name); err == nil {
			if !info.Mode().IsRegular() {
				return errors.New("native account file is not a regular private file")
			}
			if err := root.Remove(name); err != nil {
				return errors.New("native account file cannot be replaced")
			}
		} else if !errors.Is(err, os.ErrNotExist) {
			return errors.New("native account file cannot be inspected")
		}
		output, err := root.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if err != nil {
			return errors.New("native account file cannot be projected")
		}
		if err := environment.SetPrivatePermissions(output, 0600); err != nil {
			output.Close()
			return err
		}
		_, writeErr := output.Write(file.Content)
		closeErr := output.Close()
		if writeErr != nil || closeErr != nil {
			return fmt.Errorf("native account file projection failed")
		}
	}
	return nil
}

// PublishNativeAccountRefresh runs only after the execution owner has joined
// the child and its daemon. It reads bounded, approved files from that same
// private root; session history and the Station account cannot enter the vault.
func PublishNativeAccountRefresh(ctx context.Context, stateRoot string, paths []string,
	original []NativeAccountFile, publish func(context.Context, []NativeAccountFile) error,
) error {
	if len(original) == 0 || publish == nil {
		return nil
	}
	files, err := readNativeAccountFiles(stateRoot, paths)
	if err != nil {
		return err
	}
	if sameNativeAccountFiles(original, files) {
		return nil
	}
	// Cancellation must still preserve a token refreshed before interruption.
	// This bounded finalization never extends the model/task deadline.
	saveCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	return publish(saveCtx, files)
}

func readNativeAccountFiles(stateRoot string, paths []string) ([]NativeAccountFile, error) {
	info, err := os.Lstat(stateRoot)
	if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return nil, errors.New("refreshed native account state is not a private directory")
	}
	root, err := os.OpenRoot(stateRoot)
	if err != nil {
		return nil, errors.New("refreshed native account state is unavailable")
	}
	defer root.Close()
	var files []NativeAccountFile
	if err := environment.PrivateEntry(root, ".", 0700); err != nil {
		return nil, err
	}
	for _, name := range paths {
		// Reject symlink directories even if they stay inside the root.
		parent := ""
		missing := false
		for _, segment := range strings.Split(path.Dir(name), "/") {
			parent = path.Join(parent, segment)
			info, err := root.Lstat(parent)
			if errors.Is(err, os.ErrNotExist) {
				missing = true
				break
			}
			if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 ||
				environment.PrivateEntry(root, parent, 0700) != nil {
				return nil, errors.New("refreshed native account directory is not private")
			}
		}
		if missing {
			continue
		}
		info, err := root.Lstat(filepath.FromSlash(name))
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil || !info.Mode().IsRegular() || info.Size() > 256*1024 {
			return nil, errors.New("refreshed native account file is invalid")
		}
		input, err := root.Open(filepath.FromSlash(name))
		if err != nil {
			return nil, errors.New("refreshed native account file cannot be read")
		}
		opened, statErr := input.Stat()
		if statErr != nil || !os.SameFile(info, opened) ||
			environment.CheckPrivatePermissions(input, 0600) != nil {
			_ = input.Close()
			return nil, errors.New("refreshed native account file changed during read")
		}
		body, readErr := io.ReadAll(io.LimitReader(input, 256*1024+1))
		closeErr := input.Close()
		if readErr != nil || closeErr != nil {
			return nil, errors.New("refreshed native account file cannot be read")
		}
		files = append(files, NativeAccountFile{Path: name, Content: body})
	}
	if err := ValidateNativeAccountFiles(paths, files); err != nil {
		return nil, err
	}
	return files, nil
}

func sameNativeAccountFiles(left, right []NativeAccountFile) bool {
	if len(left) != len(right) {
		return false
	}
	values := make(map[string][]byte, len(left))
	for _, file := range left {
		values[file.Path] = file.Content
	}
	for _, file := range right {
		if body, exists := values[file.Path]; !exists || !bytes.Equal(body, file.Content) {
			return false
		}
	}
	return true
}
