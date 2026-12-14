package avatarmirror

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

type stubResolver struct {
	hosts map[string][]string
}

func (r stubResolver) LookupIPAddr(_ context.Context, host string) ([]net.IPAddr, error) {
	raws, ok := r.hosts[host]
	if !ok {
		return nil, &net.DNSError{Err: "no such host", Name: host, IsNotFound: true}
	}
	out := make([]net.IPAddr, 0, len(raws))
	for _, raw := range raws {
		ip := net.ParseIP(raw)
		if ip == nil {
			return nil, &net.DNSError{Err: "bad ip", Name: host}
		}
		out = append(out, net.IPAddr{IP: ip})
	}
	return out, nil
}

func TestIsBlockedIP(t *testing.T) {
	blocked := []string{
		"127.0.0.1", "127.1.2.3", "10.0.0.1", "10.255.255.255",
		"172.16.0.1", "172.31.255.255", "192.168.0.1", "192.168.1.1",
		"169.254.169.254", "169.254.0.1", "0.0.0.0", "::1",
		"fc00::1", "fd00::1", "fe80::1", "::", "224.0.0.1",
		"100.64.0.1", // CGNAT
	}
	for _, raw := range blocked {
		if !IsBlockedIP(net.ParseIP(raw)) {
			t.Errorf("IsBlockedIP(%s) = false, want true", raw)
		}
	}
	allowed := []string{"8.8.8.8", "1.1.1.1", "203.0.113.7", "2606:4700:4700::1111"}
	for _, raw := range allowed {
		if IsBlockedIP(net.ParseIP(raw)) {
			t.Errorf("IsBlockedIP(%s) = true, want false", raw)
		}
	}
}

func TestValidateURLBlocksInternalTargets(t *testing.T) {
	ctx := context.Background()
	policy := Policy{} // production-safe defaults

	blockedURLs := []string{
		"http://127.0.0.1/avatar.png",  // http scheme also disabled
		"https://127.0.0.1/avatar.png", // loopback over https
		"https://localhost/avatar.png", // resolver stub absent -> fails closed
		"https://10.1.2.3/a.png",
		"https://172.16.4.5/a.png",
		"https://192.168.1.10/a.png",
		"https://169.254.169.254/latest/meta-data/",
		"https://[::1]/a.png",
		"https://0.0.0.0/a.png",
		"ftp://example.com/a.png",
		"not-a-url",
		"https://user:pass@example.com/a.png",
	}
	for _, raw := range blockedURLs {
		if _, err := policy.ValidateURL(ctx, raw); !errors.Is(err, ErrUnsafeURL) {
			t.Errorf("ValidateURL(%q) err = %v, want ErrUnsafeURL", raw, err)
		}
	}

	// A public literal IP passes without DNS.
	if _, err := policy.ValidateURL(ctx, "https://8.8.8.8/a.png"); err != nil {
		t.Fatalf("public literal IP rejected: %v", err)
	}
}

func TestValidateURLAllowsHTTPOnlyWhenConfigured(t *testing.T) {
	ctx := context.Background()
	if _, err := (Policy{}).ValidateURL(ctx, "http://8.8.8.8/a.png"); !errors.Is(err, ErrUnsafeURL) {
		t.Fatalf("plain http should be blocked by default, got %v", err)
	}
	if _, err := (Policy{AllowHTTP: true}).ValidateURL(ctx, "http://8.8.8.8/a.png"); err != nil {
		t.Fatalf("http with AllowHTTP rejected: %v", err)
	}
}

func TestValidateURLResolvesHostAndBlocksInternalAnswers(t *testing.T) {
	ctx := context.Background()
	policy := Policy{Resolver: stubResolver{hosts: map[string][]string{
		"avatar.example":   {"93.184.216.34"},
		"rebind.example":   {"93.184.216.34", "127.0.0.1"},
		"internal.example": {"10.0.0.5"},
	}}}
	if _, err := policy.ValidateURL(ctx, "https://avatar.example/a.png"); err != nil {
		t.Fatalf("public host rejected: %v", err)
	}
	if _, err := policy.ValidateURL(ctx, "https://internal.example/a.png"); !errors.Is(err, ErrUnsafeURL) {
		t.Fatalf("internal-resolved host err = %v, want ErrUnsafeURL", err)
	}
	if _, err := policy.ValidateURL(ctx, "https://rebind.example/a.png"); !errors.Is(err, ErrUnsafeURL) {
		t.Fatalf("host with mixed public+private answers must fail closed, got %v", err)
	}
}

func TestRedirectPolicyRejectsInternalHopsAndCapsChain(t *testing.T) {
	ctx := context.Background()
	policy := Policy{AllowHTTP: true, Resolver: stubResolver{hosts: map[string][]string{
		"internal.test": {"169.254.169.254"},
	}}}
	check := policy.redirectPolicy()

	redirectReq, _ := http.NewRequestWithContext(ctx, http.MethodGet, "http://internal.test/meta", nil)
	if err := check(redirectReq, nil); !errors.Is(err, ErrUnsafeURL) {
		t.Fatalf("internal redirect hop err = %v, want ErrUnsafeURL", err)
	}

	// Chain length cap: via already contains maxRedirects requests.
	via := make([]*http.Request, policy.maxRedirects())
	for i := range via {
		via[i] = &http.Request{}
	}
	next, _ := http.NewRequestWithContext(ctx, http.MethodGet, "https://8.8.8.8/", nil)
	if err := check(next, via); !errors.Is(err, ErrUnsafeURL) {
		t.Fatalf("over-long redirect chain err = %v, want ErrUnsafeURL", err)
	}
}

func TestSafeDialerBlocksLoopbackAndAllowsTestMode(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	// Production policy: the loopback test server must be un-dialable.
	blockedClient := Policy{AllowHTTP: true}.newSafeClient(2 * time.Second)
	resp, err := blockedClient.Get(srv.URL)
	if err == nil {
		resp.Body.Close()
		t.Fatal("expected dial to loopback test server to be blocked")
	}

	// Test/local policy permits loopback and http.
	allowedClient := Policy{AllowHTTP: true, AllowPrivate: true}.newSafeClient(2 * time.Second)
	resp, err = allowedClient.Get(srv.URL)
	if err != nil {
		t.Fatalf("test-mode client should reach httptest server: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status = %d, want 200", resp.StatusCode)
	}
}
