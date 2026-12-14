package avatarmirror

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
)

func validPNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 4, 4))
	img.Set(0, 0, color.RGBA{R: 255, G: 0, B: 0, A: 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("encode png: %v", err)
	}
	return buf.Bytes()
}

type fakeStore struct {
	mu          sync.Mutex
	calls       int
	owner       string
	contentType string
	body        []byte
	key         string
	url         string
	err         error
}

func (f *fakeStore) StoreAvatar(_ context.Context, owner, contentType string, body []byte) (string, string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	f.owner = owner
	f.contentType = contentType
	f.body = append([]byte(nil), body...)
	if f.err != nil {
		return "", "", f.err
	}
	if f.key != "" {
		return f.key, f.url, nil
	}
	return "avatar/ab/deadbeef.png", "/sub-oss/file?key=avatar/ab/deadbeef.png", nil
}

func newTestService(t *testing.T, store ObjectStore, h http.Handler, maxBytes int64) (*Service, *httptest.Server) {
	t.Helper()
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	svc := New(Config{
		Store:    store,
		Policy:   Policy{AllowHTTP: true, AllowPrivate: true},
		MaxBytes: maxBytes,
	})
	return svc, srv
}

func TestMirrorSuccessStoresVerifiedImage(t *testing.T) {
	pngBytes := validPNG(t)
	store := &fakeStore{}
	svc, srv := newTestService(t, store, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		_, _ = w.Write(pngBytes)
	}), 0)

	result, err := svc.Mirror(context.Background(), "ptid:alice", srv.URL+"/avatar.png")
	if err != nil {
		t.Fatalf("Mirror failed: %v", err)
	}
	if !result.Mirrored || result.URL != "/sub-oss/file?key=avatar/ab/deadbeef.png" {
		t.Fatalf("unexpected result: %+v", result)
	}
	if result.ContentType != "image/png" {
		t.Fatalf("content type = %q", result.ContentType)
	}
	if store.calls != 1 || store.owner != "ptid:alice" || store.contentType != "image/png" {
		t.Fatalf("store call = %+v", store)
	}
	if !bytes.Equal(store.body, pngBytes) {
		t.Fatal("stored body differs from fetched bytes")
	}
}

func TestMirrorAlreadyLocalIsIdempotent(t *testing.T) {
	store := &fakeStore{}
	svc := New(Config{Store: store})

	for _, raw := range []string{
		"/sub-oss/file?key=avatar/ab/x.png",
		"https://station.example/sub-oss/file?key=avatar/ab/x.png",
		"http://127.0.0.1:8080/sub-oss/file?key=avatar/ab/x.png",
	} {
		result, err := svc.Mirror(context.Background(), "ptid:alice", raw)
		if err != nil {
			t.Fatalf("Mirror(%s): %v", raw, err)
		}
		if result.Mirrored || result.URL != raw {
			t.Fatalf("Mirror(%s) = %+v, want unchanged", raw, result)
		}
	}
	if store.calls != 0 {
		t.Fatalf("store must not be called for local URLs, got %d", store.calls)
	}
}

func TestMirrorRejectsBadContentTypeAndMagic(t *testing.T) {
	cases := []struct {
		name        string
		contentType string
		body        []byte
	}{
		{"html content type", "text/html", []byte("<html>not image</html>")},
		{"octet stream", "application/octet-stream", validPNG(t)},
		{"png header with html body", "image/png", []byte("not a png at all")},
		{"mime magic mismatch", "image/jpeg", validPNG(t)},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			store := &fakeStore{}
			svc, srv := newTestService(t, store, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.Header().Set("Content-Type", tc.contentType)
				_, _ = w.Write(tc.body)
			}), 0)
			if _, err := svc.Mirror(context.Background(), "ptid:alice", srv.URL); err == nil {
				t.Fatal("expected validation error")
			}
			if store.calls != 0 {
				t.Fatal("store must not be called for invalid images")
			}
		})
	}
}

func TestMirrorRejectsOversizedAndErrorStatus(t *testing.T) {
	pngBytes := validPNG(t)
	store := &fakeStore{}
	svc, srv := newTestService(t, store, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		_, _ = w.Write(pngBytes)
	}), 8)
	if _, err := svc.Mirror(context.Background(), "ptid:alice", srv.URL); err == nil {
		t.Fatal("expected size limit error")
	}

	errSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNotFound)
	}))
	defer errSrv.Close()
	svc2 := New(Config{Store: store, Policy: Policy{AllowHTTP: true, AllowPrivate: true}})
	if _, err := svc2.Mirror(context.Background(), "ptid:alice", errSrv.URL); err == nil {
		t.Fatal("expected non-200 error")
	}
}

func TestMirrorRequiresActorAndStore(t *testing.T) {
	svc := New(Config{Policy: Policy{AllowHTTP: true, AllowPrivate: true}})
	if _, err := svc.Mirror(context.Background(), "", "https://example.test/a.png"); err == nil {
		t.Fatal("empty actor ptid must fail")
	}
	if _, err := svc.Mirror(context.Background(), "ptid:a", "https://example.test/a.png"); err == nil {
		t.Fatal("nil store must fail")
	}
	if _, err := Mirror(context.Background(), "ptid:a", "https://example.test/a.png"); err != ErrUnavailable {
		t.Fatalf("default seam err = %v, want ErrUnavailable", err)
	}
}

func TestSetDefaultClears(t *testing.T) {
	old := Default()
	defer SetDefault(old)
	SetDefault(New(Config{Store: &fakeStore{}}))
	if Default() == nil {
		t.Fatal("default service should be installed")
	}
	SetDefault(nil)
	if Default() != nil {
		t.Fatal("SetDefault(nil) should clear")
	}
}
