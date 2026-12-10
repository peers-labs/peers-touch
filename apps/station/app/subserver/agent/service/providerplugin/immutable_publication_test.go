package providerplugin

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"os"
	"path/filepath"
	"testing"
)

func TestPackageStoreConcurrentPromotionNeverRewritesWinner(t *testing.T) {
	store := NewPackageStore(t.TempDir())
	for _, job := range []string{"a", "b"} {
		dir := store.ExtractedDir(job)
		if err := os.MkdirAll(dir, 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "plugin"), []byte(job), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	type result struct {
		job string
		err error
	}
	start := make(chan struct{})
	results := make(chan result, 2)
	for _, job := range []string{"a", "b"} {
		go func(job string) {
			<-start
			_, err := store.Promote(job, "immutable", "1.0.0")
			results <- result{job: job, err: err}
		}(job)
	}
	close(start)
	winner, wins := "", 0
	for range 2 {
		r := <-results
		if r.err == nil {
			winner, wins = r.job, wins+1
		}
	}
	if wins != 1 {
		t.Fatalf("immutable version had %d successful publishers", wins)
	}
	content, err := os.ReadFile(filepath.Join(store.VersionDir("immutable", "1.0.0"), "plugin"))
	if err != nil || string(content) != winner {
		t.Fatalf("winner bytes were rewritten: winner=%s content=%q err=%v", winner, content, err)
	}
	// Existing empty directories are equally immutable; Rename must not
	// replace one merely because it contains no files yet.
	if err := os.Mkdir(store.VersionDir("immutable", "empty"), 0o700); err != nil {
		t.Fatal(err)
	}
	loser := "a"
	if winner == loser {
		loser = "b"
	}
	if _, err := store.Promote(loser, "immutable", "empty"); err == nil {
		t.Fatal("existing empty version was overwritten")
	}
}

func distinctPluginArchive(t *testing.T, marker string) []byte {
	t.Helper()
	original := buildPluginZip(t, "same-version", "1.0.0", modelCaps)
	reader, err := zip.NewReader(bytes.NewReader(original), int64(len(original)))
	if err != nil {
		t.Fatal(err)
	}
	var body bytes.Buffer
	writer := zip.NewWriter(&body)
	for _, file := range reader.File {
		src, err := file.Open()
		if err != nil {
			t.Fatal(err)
		}
		data, err := io.ReadAll(src)
		_ = src.Close()
		if err != nil {
			t.Fatal(err)
		}
		if file.Name == "bin/plugin" {
			data = []byte(marker)
		}
		header := file.FileHeader
		dst, err := writer.CreateHeader(&header)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := dst.Write(data); err != nil {
			t.Fatal(err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return body.Bytes()
}

func TestManagerConcurrentDifferentArchivesKeepWinningLedgerAndBytes(t *testing.T) {
	mgr, repo, store, _ := newTestManager(t, TopologyGate{})
	archives := map[string][]byte{
		"a": distinctPluginArchive(t, "original binary a"),
		"b": distinctPluginArchive(t, "original binary b"),
	}
	type result struct {
		marker string
		err    error
	}
	start := make(chan struct{})
	results := make(chan result, 2)
	for marker, archive := range archives {
		go func(marker string, archive []byte) {
			<-start
			_, _, err := mgr.installArchive(context.Background(), archive, false, "")
			results <- result{marker: marker, err: err}
		}(marker, archive)
	}
	close(start)
	winner, wins := "", 0
	for range 2 {
		r := <-results
		if r.err == nil {
			winner, wins = r.marker, wins+1
		}
	}
	if wins != 1 {
		t.Fatalf("different digests admitted %d installers", wins)
	}
	row, err := repo.Get(context.Background(), "same-version", "1.0.0")
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(archives[winner])
	if row.ArchiveSHA256 != hex.EncodeToString(sum[:]) {
		t.Fatal("winning ledger digest changed")
	}
	content, err := os.ReadFile(filepath.Join(store.VersionDir("same-version", "1.0.0"), "bin/plugin"))
	if err != nil || string(content) != "original binary "+winner {
		t.Fatalf("winning executable changed: %q err=%v", content, err)
	}
}
