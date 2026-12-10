//go:build windows

package cli

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"sort"
	"testing"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli/environment"
)

func TestNativeSkillWindowsRetainsOriginalVersionsAndChecksActualDACL(t *testing.T) {
	for _, adapter := range []string{"codex", "trae"} {
		t.Run(adapter, func(t *testing.T) {
			state := t.TempDir()
			if _, err := environment.Build(state, nil, nil); err != nil {
				t.Fatal(err)
			}
			makePackage := func(version string) *runtimev1.SkillPackage {
				pack := &runtimev1.SkillPackage{SkillId: "original", Version: version, Name: "Windows original"}
				for name, body := range map[string][]byte{
					"SKILL.md":          []byte("---\nname: windows-original\ndescription: Full native package\n---\n" + version),
					"assets/original":   {0, 255, 1},
					"references/api.md": []byte("original reference " + version),
				} {
					hash := sha256.Sum256(body)
					pack.Files = append(pack.Files, &runtimev1.SkillFile{Path: name, Content: body, Size: uint64(len(body)),
						Sha256: hex.EncodeToString(hash[:]), ExecutionOwner: "station"})
				}
				sort.Slice(pack.Files, func(i, j int) bool { return pack.Files[i].Path < pack.Files[j].Path })
				pack.Sha256, _ = runtimev1.SkillPackageHash(pack)
				return pack
			}
			first := makePackage("1")
			verify, err := prepareNativeSkills(state, adapter, []*runtimev1.SkillPackage{first})
			if err != nil {
				t.Fatal("Windows native loader requires actual OS symlink permission", err)
			}
			if err := verify(context.Background()); err != nil {
				t.Fatal(err)
			}
			loader := filepath.Join(state, filepath.FromSlash(nativeSkillRoot(adapter)))
			links, err := os.ReadDir(loader)
			if err != nil || len(links) != 1 {
				t.Fatal("Windows loader did not expose one original package", err)
			}
			archive, err := filepath.EvalSymlinks(filepath.Join(loader, links[0].Name()))
			if err != nil {
				t.Fatal(err)
			}
			for _, original := range first.Files {
				name := filepath.Join(archive, filepath.FromSlash(original.Path))
				body, err := os.ReadFile(name)
				if err != nil || !bytes.Equal(body, original.Content) {
					t.Fatal("Windows native loader lost exact original bytes", err)
				}
				file, err := os.Open(name)
				if err != nil {
					t.Fatal(err)
				}
				err = environment.CheckPrivatePermissions(file, 0400)
				file.Close()
				if err != nil {
					t.Fatal("Windows immutable Skill has an invalid actual DACL", err)
				}
				if writable, err := os.OpenFile(name, os.O_WRONLY, 0600); err == nil {
					writable.Close()
					t.Fatal("Windows immutable Skill permitted actual write access")
				}
			}
			second := makePackage("2")
			next, err := prepareNativeSkills(state, adapter, []*runtimev1.SkillPackage{second})
			if err != nil || next(context.Background()) != nil || verify(context.Background()) == nil {
				t.Fatal("Windows current selection did not invalidate the old launch", err)
			}
			body, err := os.ReadFile(filepath.Join(archive, "references", "api.md"))
			if err != nil || string(body) != "original reference 1" {
				t.Fatal("Windows selection retired an earlier immutable revision", err)
			}
			clear, err := prepareNativeSkills(state, adapter, nil)
			if err != nil || clear(context.Background()) != nil {
				t.Fatal("Windows loader selection did not clear", err)
			}
			links, err = os.ReadDir(loader)
			if err != nil || len(links) != 0 {
				t.Fatal("Windows loader retained a previous selection", err)
			}
		})
	}
}
