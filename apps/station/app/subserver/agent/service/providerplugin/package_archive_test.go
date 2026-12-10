package providerplugin

import (
	"archive/zip"
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// zipEntry describes one archive member for test construction.
type zipEntry struct {
	name    string
	content []byte
	mode    os.FileMode // optional; 0 means regular file
	symlink string      // when set, create a symlink entry targeting this
}

func buildZipBytes(t *testing.T, entries []zipEntry) []byte {
	t.Helper()
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	for _, e := range entries {
		if e.symlink != "" {
			fh := &zip.FileHeader{Name: e.name}
			fh.SetMode(os.ModeSymlink | 0o777)
			writer, err := w.CreateHeader(fh)
			if err != nil {
				t.Fatalf("create symlink header %s: %v", e.name, err)
			}
			if _, err := writer.Write([]byte(e.symlink)); err != nil {
				t.Fatalf("write symlink %s: %v", e.name, err)
			}
			continue
		}
		fh := &zip.FileHeader{Name: e.name}
		mode := e.mode
		if mode == 0 {
			mode = 0o644
		}
		fh.SetMode(mode)
		writer, err := w.CreateHeader(fh)
		if err != nil {
			t.Fatalf("create header %s: %v", e.name, err)
		}
		if _, err := writer.Write(e.content); err != nil {
			t.Fatalf("write %s: %v", e.name, err)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatalf("close zip: %v", err)
	}
	return buf.Bytes()
}

func extractBytes(t *testing.T, raw []byte, dest string) error {
	t.Helper()
	return SafeExtractZip(bytes.NewReader(raw), int64(len(raw)), dest)
}

func TestSafeExtractZipValidAndEntryExec(t *testing.T) {
	raw := buildZipBytes(t, []zipEntry{
		{name: ManifestFileName, content: []byte(`{"schemaVersion":1}`)},
		{name: "bin/plugin", content: []byte("binary-blob"), mode: 0o755},
		{name: "assets/readme.txt", content: []byte("ok")},
	})
	stage := filepath.Join(t.TempDir(), "stage")
	if err := extractBytes(t, raw, stage); err != nil {
		t.Fatalf("extract valid package: %v", err)
	}

	// Archived exec bits are stripped on every regular file.
	info, err := os.Stat(filepath.Join(stage, "bin", "plugin"))
	if err != nil {
		t.Fatalf("entry missing: %v", err)
	}
	if perm := info.Mode().Perm(); perm != PackageFileMode {
		t.Fatalf("archived file perm = %o, want %o", perm, PackageFileMode)
	}
	if err := EnsureEntryExecutable(stage, "bin/plugin"); err != nil {
		t.Fatalf("chmod entry: %v", err)
	}
	info, _ = os.Stat(filepath.Join(stage, "bin", "plugin"))
	if perm := info.Mode().Perm(); perm != EntryExecMode {
		t.Fatalf("entry perm after Ensure = %o, want %o", perm, EntryExecMode)
	}
	if _, err := os.Stat(filepath.Join(stage, ManifestFileName)); err != nil {
		t.Fatalf("manifest missing: %v", err)
	}
}

func TestSafeExtractZipRejectsTraversal(t *testing.T) {
	raw := buildZipBytes(t, []zipEntry{
		{name: "../../../../tmp/ppl-evil", content: []byte("x")},
	})
	root := t.TempDir()
	stage := filepath.Join(root, "stage")
	err := extractBytes(t, raw, stage)
	if err == nil {
		t.Fatal("path traversal zip must be rejected")
	}
	var ae *ArchiveError
	if !asArchiveError(err, &ae) || ae.Code != "archive_unsafe" {
		t.Fatalf("expected archive_unsafe ArchiveError, got %T: %v", err, err)
	}
	// Nothing must escape the stage/root.
	if _, err := os.Stat(filepath.Join(root, "..", "ppl-evil")); err == nil {
		t.Fatal("traversal target escaped extraction root")
	}
}

func TestSafeExtractZipRejectsAbsolutePath(t *testing.T) {
	raw := buildZipBytes(t, []zipEntry{
		{name: "/tmp/ppl-abs-entry", content: []byte("x")},
	})
	err := extractBytes(t, raw, filepath.Join(t.TempDir(), "stage"))
	if err == nil || !strings.Contains(err.Error(), "absolute") {
		t.Fatalf("expected absolute path rejection, got %v", err)
	}
}

func TestSafeExtractZipRejectsSymlink(t *testing.T) {
	raw := buildZipBytes(t, []zipEntry{
		{name: "bin/link", symlink: "/etc/passwd"},
	})
	err := extractBytes(t, raw, filepath.Join(t.TempDir(), "stage"))
	if err == nil || !strings.Contains(err.Error(), "symlink") {
		t.Fatalf("expected symlink rejection, got %v", err)
	}
}

func TestSafeExtractZipRejectsOversizedFile(t *testing.T) {
	old := MaxFileBytes
	MaxFileBytes = 16
	t.Cleanup(func() { MaxFileBytes = old })

	raw := buildZipBytes(t, []zipEntry{
		{name: "big.bin", content: bytes.Repeat([]byte("a"), 64)},
	})
	err := extractBytes(t, raw, filepath.Join(t.TempDir(), "stage"))
	if err == nil {
		t.Fatal("oversized file must be rejected")
	}
	var ae *ArchiveError
	if !asArchiveError(err, &ae) || ae.Code != "archive_too_large" {
		t.Fatalf("expected archive_too_large, got %v", err)
	}
}

func TestSafeExtractZipRejectsOversizedArchive(t *testing.T) {
	raw := buildZipBytes(t, []zipEntry{{name: "a", content: []byte("x")}})
	err := SafeExtractZip(bytes.NewReader(raw), MaxArchiveBytes+1, t.TempDir())
	if err == nil {
		t.Fatal("archive larger than MaxArchiveBytes must be rejected up front")
	}
}

func TestEnsureEntryExecutableRejectsMissing(t *testing.T) {
	err := EnsureEntryExecutable(t.TempDir(), "bin/nope")
	if err == nil {
		t.Fatal("missing entry must fail")
	}
}

// asArchiveError is a small helper avoiding errors.As import noise in tests.
func asArchiveError(err error, target **ArchiveError) bool {
	for err != nil {
		if ae, ok := err.(*ArchiveError); ok {
			*target = ae
			return true
		}
		type unwrapper interface{ Unwrap() error }
		u, ok := err.(unwrapper)
		if !ok {
			return false
		}
		err = u.Unwrap()
	}
	return false
}
