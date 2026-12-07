package managed

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func archiveForTest(t *testing.T, headers ...tar.Header) []byte {
	t.Helper()
	var output bytes.Buffer
	gz := gzip.NewWriter(&output)
	writer := tar.NewWriter(gz)
	for _, header := range headers {
		if err := writer.WriteHeader(&header); err != nil {
			t.Fatal(err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	return output.Bytes()
}

func TestNodeWindowsArchiveKeepsRegularFilesAndRejectsAmbiguousPaths(t *testing.T) {
	archive := func(names ...string) []byte {
		t.Helper()
		var output bytes.Buffer
		writer := zip.NewWriter(&output)
		for _, name := range names {
			file, err := writer.Create(name)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := file.Write([]byte("original")); err != nil {
				t.Fatal(err)
			}
		}
		if err := writer.Close(); err != nil {
			t.Fatal(err)
		}
		return output.Bytes()
	}
	root := t.TempDir()
	if err := extractZip(archive("node/node.exe", "node/node_modules/npm/bin/npm-cli.js"), root); err != nil {
		t.Fatal(err)
	}
	if body, err := os.ReadFile(filepath.Join(root, "node/node_modules/npm/bin/npm-cli.js")); err != nil || string(body) != "original" {
		t.Fatal("Windows Node archive lost npm bytes", err)
	}
	for _, name := range []string{"../outside", "/absolute", "C:/drive", "node\\escape",
		"node/../escape", "node/trailing.", "node/trailing ", "node//nested", "."} {
		if err := extractZip(archive(name), t.TempDir()); err == nil {
			t.Fatalf("ambiguous archive path passed: %s", name)
		}
	}
	if err := extractZip(archive("node/entry", "node/ENTRY"), t.TempDir()); err == nil {
		t.Fatal("Windows case-colliding archive entries passed")
	}
}

func TestNodeArchivePreservesNPMSymlinkAndRejectsEscapes(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Windows Node uses the separately tested official ZIP layout")
	}
	root := t.TempDir()
	archive := archiveForTest(t,
		tar.Header{Name: "node/lib/npm-cli.js", Typeflag: tar.TypeReg, Mode: 0o755},
		tar.Header{Name: "node/bin/npm", Typeflag: tar.TypeSymlink, Linkname: "../lib/npm-cli.js"},
	)
	if err := extractTarGz(archive, root); err != nil {
		t.Fatal(err)
	}
	if target, err := os.Readlink(filepath.Join(root, "node/bin/npm")); err != nil || target != "../lib/npm-cli.js" {
		t.Fatalf("npm symlink = %q, %v", target, err)
	}
	for _, header := range []tar.Header{
		{Name: "../escape", Typeflag: tar.TypeReg},
		{Name: "/absolute", Typeflag: tar.TypeReg},
		{Name: "node/bin/npm", Typeflag: tar.TypeSymlink, Linkname: "../../../escape"},
		{Name: "node/bin/npm", Typeflag: tar.TypeSymlink, Linkname: "/tmp/escape"},
		{Name: ".", Typeflag: tar.TypeDir},
	} {
		if err := extractTarGz(archiveForTest(t, header), t.TempDir()); err == nil {
			t.Fatalf("unsafe archive entry passed: %+v", header)
		}
	}
	throughLink := archiveForTest(t,
		tar.Header{Name: "node/lib", Typeflag: tar.TypeDir, Mode: 0o700},
		tar.Header{Name: "node/bin", Typeflag: tar.TypeSymlink, Linkname: "lib"},
		tar.Header{Name: "node/bin/entry", Typeflag: tar.TypeReg},
	)
	if err := extractTarGz(throughLink, t.TempDir()); err == nil {
		t.Fatal("archive wrote through a symlink")
	}
}
