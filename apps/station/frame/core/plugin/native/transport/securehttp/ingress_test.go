package securehttp

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
)

func TestStripUntrustedPeerHeadersPreservesAttachmentMetadata(t *testing.T) {
	headers := http.Header{}
	headers.Set(canonicalAttachmentMetadataHeader, "canonical-metadata")
	headers.Set(canonicalAuthorityStationHeader, "station-peer-id")
	headers.Set(canonicalConversationHeader, "conversation-id")
	headers.Set("X-Peers-Remote-Peer", "forged-peer")
	headers.Set("X-Forwarded-For", "203.0.113.9")
	headers.Set("X-Libp2p-Peer", "forged-libp2p-peer")

	stripUntrustedPeerHeaders(headers)

	if got := headers.Get(canonicalAttachmentMetadataHeader); got != "canonical-metadata" {
		t.Fatalf("attachment metadata = %q, want canonical-metadata", got)
	}
	if got := headers.Get(canonicalAuthorityStationHeader); got != "station-peer-id" {
		t.Fatalf("authority Station = %q, want station-peer-id", got)
	}
	if got := headers.Get(canonicalConversationHeader); got != "conversation-id" {
		t.Fatalf("conversation = %q, want conversation-id", got)
	}
	for _, name := range []string{
		"X-Peers-Remote-Peer",
		"X-Forwarded-For",
		"X-Libp2p-Peer",
	} {
		if got := headers.Get(name); got != "" {
			t.Fatalf("%s survived with value %q", name, got)
		}
	}
}

func TestParseTrustedForwardedOrigin(t *testing.T) {
	if got, err := parseTrustedForwardedOrigin(""); err != nil || got != nil {
		t.Fatalf("empty origin = (%v, %v), want (nil, nil)", got, err)
	}
	origin, err := parseTrustedForwardedOrigin("  https://edge.example:18443  ")
	if err != nil {
		t.Fatalf("valid origin rejected: %v", err)
	}
	if origin.scheme != "https" || origin.host != "edge.example:18443" {
		t.Fatalf("parsed origin = %+v", origin)
	}
	for _, raw := range []string{
		"ftp://example.com",
		"https://user:pass@example.com",
		"https://example.com/path",
		"https://example.com?x=1",
		"not-a-url",
	} {
		if _, err := parseTrustedForwardedOrigin(raw); err == nil {
			t.Fatalf("invalid origin %q accepted", raw)
		}
	}
}

// TestLoopbackProxyAssertsConfiguredPublicOrigin proves the inner-channel
// proxy replaces any client-supplied forwarding origin with the trusted
// server-configured public origin, which is what makes the Direct identity
// statement bind the same origin as the edge discovery statement.
func TestLoopbackProxyAssertsConfiguredPublicOrigin(t *testing.T) {
	var gotProto, gotHost string
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotProto = r.Header.Get("X-Forwarded-Proto")
		gotHost = r.Header.Get("X-Forwarded-Host")
		w.WriteHeader(http.StatusNoContent)
	}))
	defer backend.Close()

	target, err := url.Parse(backend.URL)
	if err != nil {
		t.Fatal(err)
	}
	origin := &trustedForwardedOrigin{scheme: "https", host: "10.37.195.98:18443"}
	proxy, _ := newStreamingLoopbackProxy(target, origin)

	req := httptest.NewRequest(http.MethodPost, "/sub-bootstrap/station-identity", nil)
	// Spoofed client forwarding headers must be removed and overridden.
	req.Header.Set("X-Forwarded-Proto", "http")
	req.Header.Set("X-Forwarded-Host", "evil.example:80")
	recorder := httptest.NewRecorder()
	proxy.ServeHTTP(recorder, req)

	if recorder.Code != http.StatusNoContent {
		t.Fatalf("proxy status = %d, want 204", recorder.Code)
	}
	if gotProto != "https" {
		t.Fatalf("backend X-Forwarded-Proto = %q, want https", gotProto)
	}
	if gotHost != "10.37.195.98:18443" {
		t.Fatalf("backend X-Forwarded-Host = %q, want 10.37.195.98:18443", gotHost)
	}
}

func TestLoopbackProxyWithoutPublicOriginStripsClientForwarding(t *testing.T) {
	var gotProto string
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotProto = r.Header.Get("X-Forwarded-Proto")
		w.WriteHeader(http.StatusNoContent)
	}))
	defer backend.Close()

	target, err := url.Parse(backend.URL)
	if err != nil {
		t.Fatal(err)
	}
	proxy, _ := newStreamingLoopbackProxy(target, nil)

	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.Header.Set("X-Forwarded-Proto", "https")
	recorder := httptest.NewRecorder()
	proxy.ServeHTTP(recorder, req)

	if recorder.Code != http.StatusNoContent {
		t.Fatalf("proxy status = %d, want 204", recorder.Code)
	}
	if gotProto != "" {
		t.Fatalf("backend X-Forwarded-Proto = %q, want empty (legacy fallback)", gotProto)
	}
}
