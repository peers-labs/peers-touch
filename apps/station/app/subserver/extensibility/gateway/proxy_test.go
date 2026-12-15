package gateway

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestProxyForwardsAllowedPathAndStripsInboundAuth(t *testing.T) {
	var gotAuth, gotPath, gotBody string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		gotPath = r.URL.Path
		body, _ := io.ReadAll(r.Body)
		gotBody = string(body)
		w.Header().Set("X-Upstream", "yes")
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer upstream.Close()

	proxy := NewBackendProxy(0)
	proxy.Client = upstream.Client()
	endpoint := BackendEndpoint{
		PluginID: "peers.vocab", Topology: TopologySidecar, BaseURL: upstream.URL,
		AllowedPaths: []string{"/sync/*"},
	}
	res, err := proxy.Forward(context.Background(), ForwardRequest{
		Endpoint: endpoint,
		Method:   http.MethodPost,
		Path:     "/sync/words",
		Headers:  http.Header{"Authorization": []string{"Bearer inbound-user-token"}, "X-Trace": []string{"t1"}},
		Body:     []byte(`{"word":"apple"}`),
	})
	if err != nil {
		t.Fatalf("Forward: %v", err)
	}
	if res.StatusCode != 200 || string(res.Body) != `{"ok":true}` {
		t.Fatalf("unexpected result %+v", res)
	}
	if gotPath != "/sync/words" {
		t.Fatalf("upstream path=%s", gotPath)
	}
	if gotAuth != "" {
		t.Fatalf("inbound Authorization must not be forwarded, got %q", gotAuth)
	}
	if gotBody != `{"word":"apple"}` {
		t.Fatalf("body not relayed: %q", gotBody)
	}
}

func TestProxyDeniesUndeclaredPath(t *testing.T) {
	called := false
	upstream := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { called = true }))
	defer upstream.Close()
	proxy := NewBackendProxy(0)
	proxy.Client = upstream.Client()
	endpoint := BackendEndpoint{
		PluginID: "p", Topology: TopologySidecar, BaseURL: upstream.URL,
		AllowedPaths: []string{"/sync/*"},
	}
	_, err := proxy.Forward(context.Background(), ForwardRequest{
		Endpoint: endpoint, Method: http.MethodGet, Path: "/admin/secrets",
	})
	if err != ErrProxyPathDenied {
		t.Fatalf("expected ErrProxyPathDenied, got %v", err)
	}
	if called {
		t.Fatal("upstream must not be called for a denied path")
	}
}

func TestProxyRejectsInvalidEndpoint(t *testing.T) {
	proxy := NewBackendProxy(0)
	_, err := proxy.Forward(context.Background(), ForwardRequest{
		Endpoint: BackendEndpoint{PluginID: "p", Topology: TopologyRemote, BaseURL: "http://plain.example.com"},
		Path:     "/x",
	})
	if err == nil {
		t.Fatal("remote http endpoint must fail validation")
	}
}

type stubSigner struct{ headers map[string]string }

func (s stubSigner) SignRequest(_, _ string, _ []byte, _ TrustGrant) (map[string]string, error) {
	return s.headers, nil
}

func TestProxyAppliesRequestSigner(t *testing.T) {
	var gotSignature string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotSignature = r.Header.Get("X-Host-Signature")
		_, _ = w.Write([]byte("ok"))
	}))
	defer upstream.Close()
	proxy := NewBackendProxy(0)
	proxy.Client = upstream.Client()
	endpoint := BackendEndpoint{
		PluginID: "p", Topology: TopologySidecar, BaseURL: upstream.URL, AllowedPaths: []string{"/ping"},
	}
	_, err := proxy.Forward(context.Background(), ForwardRequest{
		Endpoint: endpoint, Method: http.MethodGet, Path: "/ping",
		Signer: stubSigner{headers: map[string]string{"X-Host-Signature": "sig-123"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if gotSignature != "sig-123" {
		t.Fatalf("signer header not applied: %q", gotSignature)
	}
}

func TestProxyUnreachableUpstreamClassified(t *testing.T) {
	proxy := NewBackendProxy(50_000_000)
	// Closed server URL => connection refused.
	closed := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	url := closed.URL
	closed.Close()
	endpoint := BackendEndpoint{
		PluginID: "p", Topology: TopologySidecar, BaseURL: url, AllowedPaths: []string{"/x"},
	}
	_, err := proxy.Forward(context.Background(), ForwardRequest{
		Endpoint: endpoint, Method: http.MethodGet, Path: "/x",
	})
	if err == nil || !strings.Contains(err.Error(), "backend unreachable") {
		t.Fatalf("expected classified unreachable error, got %v", err)
	}
}
