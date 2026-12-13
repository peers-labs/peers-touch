package service

import (
	"context"
	"strings"
	"testing"
)

func TestSaveAvatarBytesContentKeyAndDedup(t *testing.T) {
	_, _, backend, svc := newSvc(t, KeyStrategyRandom, "local")
	writer, ok := svc.(AvatarByteWriter)
	if !ok {
		t.Fatal("fileService must implement AvatarByteWriter")
	}

	body := []byte("fake-png-bytes-for-dedup-test")
	meta1, err := writer.SaveAvatarBytes(context.Background(), UploadAttribution{ActorPTID: testActorA}, "image/png", body)
	if err != nil {
		t.Fatalf("SaveAvatarBytes first: %v", err)
	}
	if !strings.HasPrefix(meta1.Key, "avatar/") || !strings.HasSuffix(meta1.Key, ".png") {
		t.Fatalf("key = %q, want avatar/<xx>/<sha>.png", meta1.Key)
	}
	if meta1.Visibility != "public" || meta1.OwnerPTID != testActorA {
		t.Fatalf("meta visibility/owner = %q/%q", meta1.Visibility, meta1.OwnerPTID)
	}
	if meta1.Mime != "image/png" {
		t.Fatalf("mime = %q", meta1.Mime)
	}

	meta2, err := writer.SaveAvatarBytes(context.Background(), UploadAttribution{ActorPTID: testActorA}, "image/png", body)
	if err != nil {
		t.Fatalf("SaveAvatarBytes second: %v", err)
	}
	if meta2.ID != meta1.ID || meta2.Key != meta1.Key {
		t.Fatalf("same actor+bytes must dedupe to existing row: %+v vs %+v", meta2, meta1)
	}
	if got := backend.saveCount(); got != 1 {
		t.Fatalf("backend saves = %d, want 1 (content dedup)", got)
	}

	// A different actor gets its own owner row but shares the content key.
	metaB, err := writer.SaveAvatarBytes(context.Background(), UploadAttribution{ActorPTID: testActorB}, "image/png", body)
	if err != nil {
		t.Fatalf("SaveAvatarBytes actor B: %v", err)
	}
	if metaB.Key != meta1.Key || metaB.OwnerPTID != testActorB || metaB.ID == meta1.ID {
		t.Fatalf("cross-actor rows should share key but differ in owner/id: %+v %+v", metaB, meta1)
	}
}

func TestSaveAvatarBytesRejectsInvalidInput(t *testing.T) {
	_, _, _, svc := newSvc(t, KeyStrategyRandom, "local")
	writer := svc.(AvatarByteWriter)
	ctx := context.Background()

	if _, err := writer.SaveAvatarBytes(ctx, UploadAttribution{}, "image/png", []byte("x")); err != ErrActorRequired {
		t.Fatalf("empty actor err = %v, want ErrActorRequired", err)
	}
	if _, err := writer.SaveAvatarBytes(ctx, UploadAttribution{ActorPTID: testActorA}, "image/png", nil); err == nil {
		t.Fatal("empty body must fail")
	}
	if _, err := writer.SaveAvatarBytes(ctx, UploadAttribution{ActorPTID: testActorA}, "text/html", []byte("x")); err == nil {
		t.Fatal("non-image content type must fail")
	}
	if _, err := writer.SaveAvatarBytes(ctx, UploadAttribution{ActorPTID: testActorA}, "image/bmp", []byte("x")); err == nil {
		t.Fatal("unsupported image subtype must fail")
	}
}
