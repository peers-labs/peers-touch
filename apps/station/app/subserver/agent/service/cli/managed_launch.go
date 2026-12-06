package cli

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// ManagedNPMManifestSuffix identifies the original installer's Windows
// activation file. It is data consumed by the launcher, never a shell script.
const ManagedNPMManifestSuffix = ".peers-npm.json"

type ManagedNPMManifest struct {
	Node        string `json:"node"`
	EntryPoint  string `json:"entry_point"`
	PackageJSON string `json:"package_json"`
}

// ReadManagedNPMManifest confines every referenced file to the same managed
// installation. The activation file itself must be an original regular file.
func ReadManagedNPMManifest(name string) (*ManagedNPMManifest, error) {
	if !filepath.IsAbs(name) || !strings.HasSuffix(name, ManagedNPMManifestSuffix) ||
		filepath.Base(filepath.Dir(name)) != "bin" {
		return nil, errors.New("managed npm activation path is invalid")
	}
	base := filepath.Dir(filepath.Dir(name))
	root, err := os.OpenRoot(base)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	relative := filepath.Join("bin", filepath.Base(name))
	info, err := root.Lstat(relative)
	if err != nil || !info.Mode().IsRegular() || info.Size() > 16*1024 {
		return nil, errors.New("managed npm activation is not an original bounded file")
	}
	file, err := root.Open(relative)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	opened, err := file.Stat()
	if err != nil || !os.SameFile(info, opened) {
		return nil, errors.New("managed npm activation was replaced")
	}
	raw, err := io.ReadAll(io.LimitReader(file, 16*1024+1))
	if err != nil || len(raw) > 16*1024 {
		return nil, errors.New("managed npm activation exceeds the size limit")
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	var manifest ManagedNPMManifest
	if decoder.Decode(&manifest) != nil || decoder.Decode(new(any)) != io.EOF ||
		manifest.Node != "node/node.exe" {
		return nil, errors.New("managed npm activation is invalid")
	}
	// Both package paths must identify the same immutable installation.
	if !strings.HasPrefix(manifest.PackageJSON, "tools/") ||
		!strings.Contains(manifest.PackageJSON, "/versions/") ||
		!strings.HasSuffix(manifest.PackageJSON, "/package.json") ||
		!strings.HasPrefix(manifest.EntryPoint, strings.TrimSuffix(manifest.PackageJSON, "package.json")) {
		return nil, errors.New("managed npm entry does not belong to its immutable package")
	}
	for _, entry := range []string{manifest.Node, manifest.EntryPoint, manifest.PackageJSON} {
		if !filepath.IsLocal(entry) || strings.ContainsAny(entry, "\\:\x00") ||
			filepath.ToSlash(filepath.Clean(entry)) != entry {
			return nil, errors.New("managed npm activation escapes its installation")
		}
		info, err := root.Lstat(filepath.FromSlash(entry))
		if err != nil || !info.Mode().IsRegular() {
			return nil, errors.New("managed npm activation refers to an unavailable original file")
		}
	}
	return &manifest, nil
}

// ResolveNativeCommand expands an installer-owned activation into structured
// Node/script argv before recovery records the actual executable.
func ResolveNativeCommand(command []string) ([]string, error) {
	if len(command) == 0 {
		return nil, errors.New("native command is empty")
	}
	if !strings.HasSuffix(command[0], ManagedNPMManifestSuffix) {
		return append([]string(nil), command...), nil
	}
	manifest, err := ReadManagedNPMManifest(command[0])
	if err != nil {
		return nil, err
	}
	base := filepath.Dir(filepath.Dir(command[0]))
	return append([]string{filepath.Join(base, filepath.FromSlash(manifest.Node)),
		filepath.Join(base, filepath.FromSlash(manifest.EntryPoint))}, command[1:]...), nil
}
