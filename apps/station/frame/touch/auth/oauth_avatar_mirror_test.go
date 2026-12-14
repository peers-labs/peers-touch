package auth

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/peers-labs/peers-touch/station/frame/touch/actor/avatarmirror"
)

type decisionFakeStore struct {
	key, url string
}

func (s *decisionFakeStore) StoreAvatar(_ context.Context, _, _ string, _ []byte) (string, string, error) {
	return s.key, s.url, nil
}

func pngBytesForDecisionTest(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 2, 2))
	img.Set(0, 0, color.RGBA{R: 1, G: 2, B: 3, A: 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestResolveBootstrapAvatarLegacyFallbackWithoutSeam(t *testing.T) {
	old := avatarmirror.Default()
	avatarmirror.SetDefault(nil)
	defer avatarmirror.SetDefault(old)

	d := resolveBootstrapAvatar(context.Background(), "ptid:new", "", "https://cdn.example/a.png")
	if !d.update || d.avatarURL != "https://cdn.example/a.png" {
		t.Fatalf("decision = %+v, want external fallback update", d)
	}

	// Existing icon must never be overwritten when the mirror is absent.
	d = resolveBootstrapAvatar(context.Background(), "ptid:old", "https://old.example/a.png", "https://cdn.example/b.png")
	if d.update {
		t.Fatalf("decision = %+v, want no update for existing icon", d)
	}
}

func TestResolveBootstrapAvatarMirrorsWhenSeamSucceeds(t *testing.T) {
	pngBody := pngBytesForDecisionTest(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		_, _ = w.Write(pngBody)
	}))
	defer srv.Close()

	store := &decisionFakeStore{key: "avatar/ab/c.png", url: "/sub-oss/file?key=avatar/ab/c.png"}
	svc := avatarmirror.New(avatarmirror.Config{
		Store:  store,
		Policy: avatarmirror.Policy{AllowHTTP: true, AllowPrivate: true},
	})
	old := avatarmirror.Default()
	avatarmirror.SetDefault(svc)
	defer avatarmirror.SetDefault(old)

	d := resolveBootstrapAvatar(context.Background(), "ptid:new", "", srv.URL+"/a.png")
	if !d.update || d.avatarURL != store.url {
		t.Fatalf("decision = %+v, want mirrored url", d)
	}

	// Already-local icon short-circuits before any mirror call.
	d = resolveBootstrapAvatar(context.Background(), "ptid:new", store.url, srv.URL+"/a.png")
	if d.update {
		t.Fatalf("local icon decision = %+v, want no update", d)
	}
}

func TestResolveBootstrapAvatarMirrorFailureKeepsIcon(t *testing.T) {
	old := avatarmirror.Default()
	// Production-safe service: loopback URL is rejected by SSRF policy.
	avatarmirror.SetDefault(avatarmirror.New(avatarmirror.Config{
		Store: &decisionFakeStore{},
	}))
	defer avatarmirror.SetDefault(old)

	// New actor: fall back to the external URL so login still persists it.
	d := resolveBootstrapAvatar(context.Background(), "ptid:new", "", "https://127.0.0.1/a.png")
	if !d.update || d.avatarURL != "https://127.0.0.1/a.png" {
		t.Fatalf("new-actor decision = %+v, want external fallback", d)
	}

	// Existing external icon: keep it and let backfill retry.
	d = resolveBootstrapAvatar(context.Background(), "ptid:old", "https://old.example/a.png", "https://127.0.0.1/b.png")
	if d.update {
		t.Fatalf("existing-icon decision = %+v, want no overwrite", d)
	}
}
