package cli

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"
	"unicode/utf8"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli/environment"
	"google.golang.org/protobuf/proto"
	"gopkg.in/yaml.v3"
)

// NativeSkillsSupported names verified native loaders, not all executable
// adapters. An unsupported required input is refused before any native task.
func NativeSkillsSupported(command []string) bool {
	if len(command) == 0 {
		return false
	}
	switch adapterName(command[0]) {
	case "codex", "trae":
		return true
	default:
		return false
	}
}

func nativeSkillRoot(adapter string) string {
	switch adapter {
	case "codex":
		return "codex/skills/peers-touch"
	case "trae":
		// TRAE_HOME discovers skills; TRAECLI_HOME owns daemon/auth state.
		return "trae/skills/peers-touch"
	default:
		return ""
	}
}

func nativeSkillName(pack *runtimev1.SkillPackage) (string, error) {
	var body []byte
	for _, file := range pack.Files {
		if file.Path == "SKILL.md" {
			body = file.Content
		}
	}
	if !utf8.Valid(body) {
		return "", errors.New("native SKILL.md must contain UTF-8 metadata")
	}
	lines := strings.Split(string(body), "\n")
	if len(lines) < 3 || strings.TrimSpace(lines[0]) != "---" {
		return "", errors.New("native SKILL.md requires its original YAML frontmatter")
	}
	end := 1
	for end < len(lines) && strings.TrimSpace(lines[end]) != "---" {
		end++
	}
	if end == len(lines) {
		return "", errors.New("native SKILL.md frontmatter is incomplete")
	}
	var metadata struct {
		Name        string `yaml:"name"`
		Description string `yaml:"description"`
	}
	if yaml.Unmarshal([]byte(strings.Join(lines[1:end], "\n")), &metadata) != nil ||
		strings.TrimSpace(metadata.Name) == "" || len([]rune(metadata.Name)) > 64 ||
		strings.TrimSpace(metadata.Description) == "" {
		return "", errors.New("native SKILL.md metadata is not loadable")
	}
	return strings.Join(strings.Fields(metadata.Name), " "), nil
}

func nativeSkillDirectory(root *os.Root, directory string) error {
	parent := ""
	for _, segment := range strings.Split(directory, "/") {
		parent = path.Join(parent, segment)
		if err := environment.PrivateDirectory(root, parent); err != nil {
			return errors.New("native Skill directory cannot be prepared")
		}
	}
	return nil
}

func openNativeSkillState(stateRoot string, expected os.FileInfo) (*os.Root, os.FileInfo, error) {
	info, err := os.Lstat(stateRoot)
	if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return nil, nil, errors.New("native Skill private state is not an owned directory")
	}
	root, err := os.OpenRoot(stateRoot)
	if err != nil {
		return nil, nil, errors.New("native Skill private state is unavailable")
	}
	directory, err := root.Open(".")
	if err != nil {
		root.Close()
		return nil, nil, err
	}
	opened, statErr := directory.Stat()
	permissionErr := environment.CheckPrivatePermissions(directory, 0700)
	closeErr := directory.Close()
	if statErr != nil || permissionErr != nil || closeErr != nil || !os.SameFile(info, opened) ||
		(expected != nil && !os.SameFile(expected, opened)) {
		root.Close()
		return nil, nil, errors.New("native Skill private state was replaced")
	}
	return root, opened, nil
}

func verifyNativeSkillArchive(root *os.Root, directory string, pack *runtimev1.SkillPackage) error {
	archive, err := root.OpenRoot(directory)
	if err != nil {
		return errors.New("native Skill revision is unavailable")
	}
	defer archive.Close()
	expected := make(map[string]*runtimev1.SkillFile)
	for _, file := range pack.Files {
		expected[file.Path] = file
	}
	directories := map[string]bool{".": true}
	for _, file := range pack.Files {
		for parent := path.Dir(file.Path); parent != "."; parent = path.Dir(parent) {
			directories[parent] = true
		}
	}
	err = fs.WalkDir(archive.FS(), ".", func(name string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil || entry == nil || entry.Type()&os.ModeSymlink != 0 {
			return errors.New("native Skill revision contains an invalid path")
		}
		if entry.IsDir() {
			info, err := archive.Lstat(name)
			if err != nil || !directories[name] || !info.IsDir() ||
				environment.PrivateEntry(archive, name, 0700) != nil {
				return errors.New("native Skill revision contains a foreign directory")
			}
			return nil
		}
		file := expected[name]
		// Go 1.24 directory-entry Info resolves its saved relative parent
		// against cwd. Keep metadata inside the original opened filesystem root.
		info, err := archive.Lstat(name)
		if err != nil || file == nil || !info.Mode().IsRegular() || info.Size() != int64(file.Size) {
			return errors.New("native Skill revision differs from its original files")
		}
		input, err := archive.Open(name)
		if err != nil {
			return errors.New("native Skill file cannot be read")
		}
		opened, statErr := input.Stat()
		permissionErr := environment.CheckPrivatePermissions(input, 0400)
		body, readErr := io.ReadAll(io.LimitReader(input, int64(file.Size)+1))
		closeErr := input.Close()
		if statErr != nil || permissionErr != nil || !os.SameFile(info, opened) || readErr != nil || closeErr != nil || !bytes.Equal(body, file.Content) {
			return errors.New("native Skill file differs from its frozen bytes")
		}
		delete(expected, name)
		return nil
	})
	if err != nil {
		return err
	}
	if len(expected) != 0 {
		return errors.New("native Skill revision is missing original files")
	}
	return nil
}

// prepareNativeSkills keeps immutable original revisions outside discovery and
// exposes only this turn's packages through the provider's native loader root.
// Previous revisions remain readable by their canonical archive path. The
// namespace contains only links; no project rule or provider-owned skill moves.
func prepareNativeSkills(stateRoot, adapter string, packages []*runtimev1.SkillPackage) (func(context.Context) error, error) {
	loader := nativeSkillRoot(adapter)
	if loader == "" {
		if len(packages) != 0 {
			return nil, errors.New("selected native CLI has no verified complete Skill loader")
		}
		return func(context.Context) error { return nil }, nil
	}
	if err := runtimev1.ValidateSkillPackages(packages); err != nil {
		return nil, err
	}
	// Freeze receipt and verification authority independently of caller mutation.
	frozen := make([]*runtimev1.SkillPackage, len(packages))
	names := make(map[string]bool)
	for i, pack := range packages {
		frozen[i] = proto.Clone(pack).(*runtimev1.SkillPackage)
		name, err := nativeSkillName(pack)
		if err != nil || names[name] {
			return nil, errors.New("native Skill metadata is invalid or has a duplicate loader name")
		}
		names[name] = true
	}
	root, originalState, err := openNativeSkillState(stateRoot, nil)
	if err != nil {
		return nil, errors.New("native Skill private state is unavailable")
	}
	defer root.Close()
	if err := nativeSkillDirectory(root, loader); err != nil {
		return nil, err
	}
	active, err := root.Open(loader)
	if err != nil {
		return nil, errors.New("native Skill loader namespace is unavailable")
	}
	defer active.Close()
	selected := make(map[string]string)
	for _, pack := range frozen {
		directory := path.Join("native-inputs/skills", pack.SkillId, "v"+pack.Version+"-"+pack.Sha256)
		_, inspectErr := root.Lstat(directory)
		fresh := errors.Is(inspectErr, os.ErrNotExist)
		if err := nativeSkillDirectory(root, directory); err != nil {
			return nil, err
		}
		if fresh {
			for _, file := range pack.Files {
				name := path.Join(directory, file.Path)
				if err := nativeSkillDirectory(root, path.Dir(name)); err != nil {
					return nil, err
				}
				output, err := root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o400)
				if err != nil {
					return nil, errors.New("native Skill immutable file cannot be prepared")
				}
				if err := environment.SetPrivatePermissions(output, 0400); err != nil {
					output.Close()
					return nil, err
				}
				_, writeErr := output.Write(file.Content)
				closeErr := output.Close()
				if writeErr != nil || closeErr != nil {
					return nil, errors.New("native Skill immutable file cannot be written")
				}
			}
		}
		if err := verifyNativeSkillArchive(root, directory, pack); err != nil {
			return nil, err
		}
		sum := sha256.Sum256([]byte(pack.SkillId))
		key := "skill-" + hex.EncodeToString(sum[:])
		target, err := filepath.Rel(filepath.Join(stateRoot, filepath.FromSlash(loader)),
			filepath.Join(stateRoot, filepath.FromSlash(directory)))
		if err != nil {
			return nil, errors.New("native Skill loader path is invalid")
		}
		selected[key] = target
	}
	entries, err := active.ReadDir(-1)
	if err != nil {
		return nil, errors.New("native Skill loader namespace cannot be inspected")
	}
	for _, entry := range entries {
		name := entry.Name()
		if len(name) != len("skill-")+64 || !strings.HasPrefix(name, "skill-") || entry.Type()&os.ModeSymlink == 0 {
			return nil, errors.New("native Skill loader namespace contains foreign files")
		}
		// Remove only owned links. This never follows an untrusted target.
		if err := root.Remove(path.Join(loader, name)); err != nil {
			return nil, errors.New("native Skill previous selection cannot be retired")
		}
	}
	for key, target := range selected {
		// Root.Symlink resolves the destination through the original directory
		// handle on Unix and Windows. The target was computed inside this root.
		if err := root.Symlink(target, path.Join(loader, key)); err != nil {
			return nil, errors.New("native Skill loader link cannot be prepared; OS symbolic-link permission is required")
		}
	}
	return func(ctx context.Context) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		current, _, err := openNativeSkillState(stateRoot, originalState)
		if err != nil {
			return errors.New("native Skill private state disappeared before launch")
		}
		defer current.Close()
		if err := nativeSkillDirectory(current, loader); err != nil {
			return err
		}
		links, err := current.Open(loader)
		if err != nil {
			return err
		}
		defer links.Close()
		entries, err := links.ReadDir(-1)
		if err != nil || len(entries) != len(selected) {
			return errors.New("native Skill selection changed before launch")
		}
		for _, entry := range entries {
			target, err := current.Readlink(path.Join(loader, entry.Name()))
			if err != nil || selected[entry.Name()] != target {
				return errors.New("native Skill loader link changed before launch")
			}
		}
		for _, pack := range frozen {
			directory := path.Join("native-inputs/skills", pack.SkillId, "v"+pack.Version+"-"+pack.Sha256)
			if err := verifyNativeSkillArchive(current, directory, pack); err != nil {
				return err
			}
		}
		return nil
	}, nil
}
