//go:build !windows

package cli

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
	"testing"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
)

func nativeSkillFixture(t *testing.T, id, version string) *runtimev1.SkillPackage {
	t.Helper()
	pack := &runtimev1.SkillPackage{SkillId: id, Version: version, Name: "Original native Skill"}
	for _, file := range []struct {
		path    string
		content []byte
	}{
		{"SKILL.md", []byte("---\nname: original-skill\ndescription: Full original package\n---\nVersion " + version + "\n")},
		{"assets/icon.bin", []byte{0, 255, 1}},
		{"references/api.md", []byte("original reference " + version)},
		{"scripts/check.py", []byte("import sys\nsys.stdout.write('original\\n')\n")},
	} {
		sum := sha256.Sum256(file.content)
		pack.Files = append(pack.Files, &runtimev1.SkillFile{Path: file.path, Content: file.content,
			Size: uint64(len(file.content)), Sha256: hex.EncodeToString(sum[:]), ExecutionOwner: "station"})
	}
	pack.Sha256, _ = runtimev1.SkillPackageHash(pack)
	return pack
}

func TestNativeSkillLoaderKeepsCompleteVersionsAndOnlyCurrentSelection(t *testing.T) {
	for _, adapter := range []string{"codex", "trae"} {
		t.Run(adapter, func(t *testing.T) {
			state := t.TempDir()
			if err := os.Chmod(state, 0o700); err != nil {
				t.Fatal(err)
			}
			rules := filepath.Join(state, "AGENTS.md")
			if err := os.WriteFile(rules, []byte("original project rules"), 0o600); err != nil {
				t.Fatal(err)
			}
			first := nativeSkillFixture(t, "original-id", "1")
			verify, err := prepareNativeSkills(state, adapter, []*runtimev1.SkillPackage{first})
			if err != nil || verify(context.Background()) != nil {
				t.Fatal("original package was not projected", err)
			}
			loader := filepath.Join(state, filepath.FromSlash(nativeSkillRoot(adapter)))
			entries, _ := os.ReadDir(loader)
			if len(entries) != 1 {
				t.Fatal("original native selection was not unique")
			}
			link := filepath.Join(loader, entries[0].Name())
			canonical, err := filepath.EvalSymlinks(link)
			if err != nil || !strings.Contains(canonical, "v1-"+first.Sha256) {
				t.Fatal("native link does not retain original revision", err)
			}
			for _, file := range first.Files {
				body, err := os.ReadFile(filepath.Join(link, filepath.FromSlash(file.Path)))
				if err != nil || !bytes.Equal(body, file.Content) {
					t.Fatal("actual native input file differs", file.Path, err)
				}
				info, _ := os.Stat(filepath.Join(canonical, filepath.FromSlash(file.Path)))
				if info.Mode().Perm() != 0o400 {
					t.Fatal("projection granted executable or mutable file modes")
				}
			}
			second := nativeSkillFixture(t, "original-id", "2")
			nextVerify, err := prepareNativeSkills(state, adapter, []*runtimev1.SkillPackage{second})
			if err != nil || nextVerify(context.Background()) != nil || verify(context.Background()) == nil {
				t.Fatal("native selection did not fence the old launch", err)
			}
			body, err := os.ReadFile(filepath.Join(canonical, "references/api.md"))
			if err != nil || string(body) != "original reference 1" {
				t.Fatal("current selection removed a prior immutable dependency", err)
			}
			clear, err := prepareNativeSkills(state, adapter, nil)
			entries, _ = os.ReadDir(loader)
			if err != nil || clear(context.Background()) != nil || len(entries) != 0 {
				t.Fatal("a turn without Skills retained a previous loader selection", err)
			}
			ruleBody, _ := os.ReadFile(rules)
			if string(ruleBody) != "original project rules" {
				t.Fatal("native projection modified project AGENTS.md")
			}
		})
	}
}

func TestNativeSkillLoaderRefusesChangedMissingAndForeignFiles(t *testing.T) {
	for _, scenario := range []string{"changed", "missing", "extra", "symlink", "namespace", "state-root"} {
		t.Run(scenario, func(t *testing.T) {
			state := t.TempDir()
			if err := os.Chmod(state, 0o700); err != nil {
				t.Fatal(err)
			}
			pack := nativeSkillFixture(t, "original-id", "1")
			verify, err := prepareNativeSkills(state, "trae", []*runtimev1.SkillPackage{pack})
			if err != nil {
				t.Fatal(err)
			}
			archive := filepath.Join(state, "native-inputs/skills", pack.SkillId, "v"+pack.Version+"-"+pack.Sha256)
			file := filepath.Join(archive, "references/api.md")
			switch scenario {
			case "changed":
				_ = os.Chmod(file, 0o600)
				_ = os.WriteFile(file, []byte("changed byte content"), 0o600)
			case "missing":
				_ = os.Remove(file)
			case "extra":
				_ = os.WriteFile(filepath.Join(archive, "unexpected"), []byte("foreign"), 0o600)
			case "symlink":
				_ = os.Remove(file)
				_ = os.Symlink(filepath.Join(t.TempDir(), "outside"), file)
			case "namespace":
				_ = os.WriteFile(filepath.Join(state, filepath.FromSlash(nativeSkillRoot("trae")), "foreign"), []byte("foreign"), 0o600)
			case "state-root":
				moved := filepath.Join(t.TempDir(), "moved")
				if err := os.Rename(state, moved); err != nil {
					t.Fatal(err)
				}
				if err := os.Symlink(moved, state); err != nil {
					t.Fatal(err)
				}
			}
			if verify(context.Background()) == nil {
				t.Fatal("modified package was accepted at actual launch")
			}
			if _, err := prepareNativeSkills(state, "trae", []*runtimev1.SkillPackage{pack}); err == nil {
				t.Fatal("an immutable revision was silently repaired or replaced")
			}
		})
	}
}

func TestNativeSkillLoaderRefusesUnsupportedAndMalformedMetadata(t *testing.T) {
	pack := nativeSkillFixture(t, "original-id", "1")
	for _, adapter := range []string{"claude", "cursor", "opencode"} {
		if _, err := prepareNativeSkills(t.TempDir(), adapter, []*runtimev1.SkillPackage{pack}); err == nil {
			t.Fatal("unverified native loader silently accepted required packages", adapter)
		}
	}
	pack.Files[0].Content = []byte("# No native frontmatter\n")
	pack.Files[0].Size = uint64(len(pack.Files[0].Content))
	sum := sha256.Sum256(pack.Files[0].Content)
	pack.Files[0].Sha256 = hex.EncodeToString(sum[:])
	pack.Sha256, _ = runtimev1.SkillPackageHash(pack)
	if _, err := prepareNativeSkills(t.TempDir(), "trae", []*runtimev1.SkillPackage{pack}); err == nil {
		t.Fatal("unloadable native metadata was rewritten instead of refused")
	}
}

func TestNativeSkillLaunchRechecksOriginalAuthorityAndExactReceipt(t *testing.T) {
	binary := filepath.Join(t.TempDir(), "codex")
	if err := os.WriteFile(binary, []byte("#!/bin/sh\nexit 0\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	pack := nativeSkillFixture(t, "original-id", "1")
	allowed, delivered := true, 0
	request := &NativeTaskRequest{ActorPTID: "actor", RecordID: "original-record",
		Command: []string{binary}, Skills: []*runtimev1.SkillPackage{pack},
		BeforeLaunch: func(context.Context) error {
			if !allowed {
				return context.Canceled
			}
			return nil
		},
		SkillDelivered: func(_ context.Context, receipt *runtimev1.SkillReceipt) error {
			if receipt.SkillId != "original-id" || receipt.Version != "1" || receipt.State != "delivered" {
				t.Fatal("native delivery claimed a foreign revision or model adoption")
			}
			delivered++
			return nil
		}}
	launch, _, err := NewExecutor().PrepareNativeTask(context.Background(), request, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	// Mutating the caller cannot change frozen files or receipt identity.
	pack.Version = "2"
	allowed = false
	if launch.BeforeLaunch(context.Background()) == nil || delivered != 0 {
		t.Fatal("revoked native resource launch emitted delivery")
	}
	allowed = true
	if launch.BeforeLaunch(context.Background()) != nil || delivered != 1 {
		t.Fatal("exact frozen package was not delivered")
	}
}
