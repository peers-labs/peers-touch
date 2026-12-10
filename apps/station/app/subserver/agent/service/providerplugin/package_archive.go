package providerplugin

import (
	"archive/zip"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"strings"
)

// Archive safety bounds for v1 package installation. These are vars (not
// constants) so tests can exercise the limits with small fixtures.
var (
	// MaxArchiveBytes bounds the uploaded compressed archive.
	MaxArchiveBytes int64 = 200 << 20 // 200 MiB
	// MaxUncompressedBytes bounds the total extracted size.
	MaxUncompressedBytes int64 = 512 << 20 // 512 MiB
	// MaxFileBytes bounds a single extracted file.
	MaxFileBytes int64 = 128 << 20 // 128 MiB
	// MaxArchiveEntries bounds the number of zip entries.
	MaxArchiveEntries = 2048

	// PackageDirMode is used for all created directories (owner-only).
	PackageDirMode os.FileMode = 0o700
	// PackageFileMode strips every executable bit from archived regular files;
	// only the manifest-declared entry is chmod'ed to EntryExecMode.
	PackageFileMode os.FileMode = 0o600
	// EntryExecMode is applied solely to the validated manifest entrypoint.
	EntryExecMode os.FileMode = 0o755
)

// ArchiveError classifies an unsafe or unreadable package archive.
type ArchiveError struct {
	Code   string // archive_invalid | archive_unsafe | archive_too_large
	Path   string
	Reason string
}

func (e *ArchiveError) Error() string {
	if e.Path == "" {
		return "provider plugin archive error (" + e.Code + "): " + e.Reason
	}
	return fmt.Sprintf("provider plugin archive error (%s) at %q: %s", e.Code, e.Path, e.Reason)
}

// ErrArchiveUnsafe is the sentinel for policy violations (path escape, links,
// unsupported entry types, quota exceeded).
var ErrArchiveUnsafe = errors.New("provider plugin archive is unsafe")

// SafeExtractZip extracts a zip archive from r (size bytes) into dest.
//
// It enforces entry count, per-file and total uncompressed quotas, rejects
// absolute/volume/`..` paths, symlinks/hardlinks and non-regular entries, and
// writes regular files without executable bits. The caller parses
// provider-plugin.json afterwards and calls EnsureEntryExecutable for the
// declared entrypoint. Extraction is intended for a fresh staging directory.
func SafeExtractZip(r io.ReaderAt, size int64, dest string) error {
	if size > MaxArchiveBytes {
		return &ArchiveError{Code: "archive_too_large", Reason: fmt.Sprintf("archive exceeds %d bytes", MaxArchiveBytes)}
	}
	zr, err := zip.NewReader(r, size)
	if err != nil {
		return &ArchiveError{Code: "archive_invalid", Reason: err.Error()}
	}
	if len(zr.File) > MaxArchiveEntries {
		return &ArchiveError{Code: "archive_unsafe", Reason: fmt.Sprintf("entry count %d exceeds %d", len(zr.File), MaxArchiveEntries)}
	}
	if err := os.MkdirAll(dest, PackageDirMode); err != nil {
		return &ArchiveError{Code: "archive_invalid", Reason: "create destination: " + err.Error()}
	}

	var total int64
	for _, f := range zr.File {
		written, err := extractZipEntry(f, dest, &total)
		if err != nil {
			return err
		}
		total += written
	}
	return nil
}

func extractZipEntry(f *zip.File, dest string, total *int64) (int64, error) {
	cleanName, err := safeArchiveName(f.Name)
	if err != nil {
		return 0, &ArchiveError{Code: "archive_unsafe", Path: f.Name, Reason: err.Error()}
	}
	target, err := safeJoin(dest, cleanName)
	if err != nil {
		return 0, &ArchiveError{Code: "archive_unsafe", Path: f.Name, Reason: err.Error()}
	}

	mode := f.Mode()
	switch {
	case mode&os.ModeSymlink != 0:
		return 0, &ArchiveError{Code: "archive_unsafe", Path: f.Name, Reason: "symlink entries are rejected"}
	case mode&os.ModeType != 0 && !mode.IsDir():
		return 0, &ArchiveError{Code: "archive_unsafe", Path: f.Name, Reason: "non-regular entry types (device/fifo/socket) are rejected"}
	case mode.IsDir():
		if err := os.MkdirAll(target, PackageDirMode); err != nil {
			return 0, &ArchiveError{Code: "archive_invalid", Path: f.Name, Reason: err.Error()}
		}
		return 0, nil
	}

	if f.UncompressedSize64 > uint64(MaxFileBytes) {
		return 0, &ArchiveError{Code: "archive_too_large", Path: f.Name, Reason: "single file exceeds per-file limit"}
	}
	if *total+int64(f.UncompressedSize64) > MaxUncompressedBytes {
		return 0, &ArchiveError{Code: "archive_too_large", Path: f.Name, Reason: "total uncompressed size exceeds limit"}
	}
	if err := os.MkdirAll(filepath.Dir(target), PackageDirMode); err != nil {
		return 0, &ArchiveError{Code: "archive_invalid", Path: f.Name, Reason: err.Error()}
	}

	src, err := f.Open()
	if err != nil {
		return 0, &ArchiveError{Code: "archive_invalid", Path: f.Name, Reason: err.Error()}
	}
	defer src.Close()

	dst, err := os.OpenFile(target, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, PackageFileMode)
	if err != nil {
		return 0, &ArchiveError{Code: "archive_invalid", Path: f.Name, Reason: err.Error()}
	}
	written, copyErr := io.Copy(dst, io.LimitReader(src, MaxFileBytes+1))
	closeErr := dst.Close()
	if copyErr != nil {
		return 0, &ArchiveError{Code: "archive_invalid", Path: f.Name, Reason: copyErr.Error()}
	}
	if closeErr != nil {
		return 0, &ArchiveError{Code: "archive_invalid", Path: f.Name, Reason: closeErr.Error()}
	}
	if written > MaxFileBytes {
		_ = os.Remove(target)
		return 0, &ArchiveError{Code: "archive_too_large", Path: f.Name, Reason: "single file exceeds per-file limit while streaming"}
	}
	if *total+written > MaxUncompressedBytes {
		_ = os.Remove(target)
		return 0, &ArchiveError{Code: "archive_too_large", Path: f.Name, Reason: "total uncompressed size exceeds limit while streaming"}
	}
	if err := os.Chmod(target, PackageFileMode); err != nil {
		return 0, &ArchiveError{Code: "archive_invalid", Path: f.Name, Reason: err.Error()}
	}
	return written, nil
}

// safeArchiveName validates a zip entry name using POSIX slash semantics.
func safeArchiveName(name string) (string, error) {
	if name == "" || strings.ContainsAny(name, "\x00\\") {
		return "", errors.New("invalid entry name")
	}
	if strings.HasPrefix(name, "/") || hasWindowsVolume(name) {
		return "", errors.New("absolute or volume-qualified entry path is rejected")
	}
	// Reject any parent traversal component on the raw name before cleaning;
	// anchoring then Clean would otherwise collapse "../" away and hide it.
	for _, component := range strings.Split(name, "/") {
		if component == ".." {
			return "", errors.New("path traversal entry is rejected")
		}
	}
	clean := path.Clean(name)
	if clean == ".." || strings.HasPrefix(clean, "../") {
		return "", errors.New("path traversal entry is rejected")
	}
	return clean, nil
}

// safeJoin resolves rel under root and guarantees the result stays inside root.
func safeJoin(root, rel string) (string, error) {
	rootAbs, err := filepath.Abs(root)
	if err != nil {
		return "", err
	}
	target := filepath.Join(rootAbs, filepath.FromSlash(rel))
	relToRoot, err := filepath.Rel(rootAbs, target)
	if err != nil {
		return "", err
	}
	if relToRoot == ".." || strings.HasPrefix(relToRoot, ".."+string(filepath.Separator)) || filepath.IsAbs(relToRoot) {
		return "", ErrArchiveUnsafe
	}
	return target, nil
}

// EnsureEntryExecutable validates that relPath is a regular file inside dest
// and grants the owner-execute bit required to launch the plugin.
func EnsureEntryExecutable(dest, relPath string) error {
	target, err := safeJoin(dest, relPath)
	if err != nil {
		return &ArchiveError{Code: "archive_unsafe", Path: relPath, Reason: err.Error()}
	}
	info, err := os.Lstat(target)
	if err != nil {
		return &ArchiveError{Code: "package_missing", Path: relPath, Reason: err.Error()}
	}
	if info.Mode()&os.ModeSymlink != 0 || !info.Mode().IsRegular() {
		return &ArchiveError{Code: "archive_unsafe", Path: relPath, Reason: "entrypoint is not a regular file"}
	}
	if err := os.Chmod(target, EntryExecMode); err != nil {
		return &ArchiveError{Code: "archive_invalid", Path: relPath, Reason: err.Error()}
	}
	return nil
}
