package service

import (
	"bytes"
	"context"
	"errors"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/frame/core/facility/storage"
)

type ownedReaderBackend struct {
	*fakeBackend
	opens       int
	ranges      []*storage.Range
	ignoreRange bool
}

func (b *ownedReaderBackend) Open(_ context.Context, key string, rng *storage.Range) (io.ReadCloser, int64, string, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	body, ok := b.saved[key]
	if !ok {
		return nil, 0, "", errors.New("not found")
	}
	b.opens++
	b.ranges = append(b.ranges, rng)
	size := int64(len(body))
	if rng != nil && !b.ignoreRange {
		body = body[rng.Start : rng.End+1]
	}
	return io.NopCloser(bytes.NewReader(body)), size, "text/plain", nil
}

func TestOwnedFileStreamAndExactRange(t *testing.T) {
	backend := &ownedReaderBackend{fakeBackend: newFakeBackend()}
	deps, svc := newSvcFull(t, KeyStrategyCAS, "local", func(cfg *Config) { cfg.Backend = backend })
	body := []byte(strings.Repeat("original line\r\n", 100000))
	file, header := makePart(t, "original.txt", body)
	meta, err := svc.SaveFile(context.Background(), UploadAttribution{ActorPTID: "owner", Visibility: "private"}, file, header)
	if err != nil {
		t.Fatal(err)
	}
	actual, stream, err := svc.OpenOwnedFile(context.Background(), "owner", meta.Key, uint64(len(body)))
	if err != nil || actual.Size != int64(len(body)) {
		t.Fatalf("open: %v", err)
	}
	var output bytes.Buffer
	if _, err := io.CopyBuffer(&output, stream, make([]byte, 32<<10)); err != nil {
		t.Fatal(err)
	}
	stream.Close()
	if !bytes.Equal(output.Bytes(), body) {
		t.Fatal("stream changed original bytes")
	}
	_, page, err := svc.ReadOwnedFileRange(context.Background(), "owner", meta.Key, 800000, 64<<10)
	if err != nil || !bytes.Equal(page, body[800000:800000+(64<<10)]) {
		t.Fatalf("range: %v", err)
	}
	if rng := backend.ranges[len(backend.ranges)-1]; rng == nil || rng.Start != 800000 || rng.End != 800000+(64<<10)-1 {
		t.Fatal("backend read entire object instead of range")
	}
	opens := backend.opens
	for _, actor := range []string{"", "other"} {
		if _, _, err := svc.ReadOwnedFileRange(context.Background(), actor, meta.Key, 0, 10); err == nil {
			t.Fatal("foreign actor accepted")
		}
	}
	expired := time.Now().Add(-time.Minute)
	deps.files.byPK[ownerKeyPK("owner", meta.Key)].ExpiresAt = &expired
	if _, _, err := svc.OpenOwnedFile(context.Background(), "owner", meta.Key, uint64(len(body))); err == nil {
		t.Fatal("expired original accepted")
	}
	if backend.opens != opens {
		t.Fatal("unauthorized read opened storage")
	}
}

func TestOwnedFileStreamRejectsChangedBytesAndCancellation(t *testing.T) {
	backend := &ownedReaderBackend{fakeBackend: newFakeBackend()}
	_, svc := newSvcFull(t, KeyStrategyCAS, "local", func(cfg *Config) { cfg.Backend = backend })
	file, header := makePart(t, "original.txt", []byte("original"))
	meta, err := svc.SaveFile(context.Background(), UploadAttribution{ActorPTID: "owner", Visibility: "private"}, file, header)
	if err != nil {
		t.Fatal(err)
	}
	backend.saved[meta.Key][0] ^= 1
	_, stream, err := svc.OpenOwnedFile(context.Background(), "owner", meta.Key, 8)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := io.Copy(io.Discard, stream); err == nil {
		t.Fatal("changed bytes reached verified EOF")
	}
	stream.Close()
	ctx, cancel := context.WithCancel(context.Background())
	_, stream, err = svc.OpenOwnedFile(ctx, "owner", meta.Key, 8)
	if err != nil {
		t.Fatal(err)
	}
	cancel()
	if _, err := stream.Read(make([]byte, 1)); !errors.Is(err, context.Canceled) {
		t.Fatal("cancelled read continued")
	}
	stream.Close()
}

func TestOwnedFileRangeRejectsIgnoredRangeAndBounds(t *testing.T) {
	backend := &ownedReaderBackend{fakeBackend: newFakeBackend(), ignoreRange: true}
	_, svc := newSvcFull(t, KeyStrategyCAS, "local", func(cfg *Config) { cfg.Backend = backend })
	file, header := makePart(t, "original.txt", []byte("original"))
	meta, err := svc.SaveFile(context.Background(), UploadAttribution{ActorPTID: "owner", Visibility: "private"}, file, header)
	if err != nil {
		t.Fatal(err)
	}
	for _, input := range [][2]uint64{{0, 3}, {0, 0}, {0, 65537}, {9, 1}} {
		if _, _, err := svc.ReadOwnedFileRange(context.Background(), "owner", meta.Key, input[0], input[1]); err == nil {
			t.Fatal("invalid range accepted")
		}
	}
}
