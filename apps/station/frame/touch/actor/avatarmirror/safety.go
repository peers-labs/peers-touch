// Package avatarmirror implements the Station-side mirror of external OAuth
// avatar URLs (GitHub/Google/...) into the Station-owned OSS subsystem.
//
// The package lives in the frame module because the OAuth identity bootstrap
// in frame/touch/auth is the first writer of actor.icon. It depends only on
// the standard library: bytes are stored through the narrow ObjectStore port,
// which the application layer implements with the OSS FileService.
//
// Security contract:
//   - only https is accepted by default (http is opt-in for local/testing);
//   - every resolved address is rejected when it points at loopback, private,
//     link-local (including the cloud metadata endpoint) or unspecified
//     space;
//   - the same check is enforced per redirect hop and inside the dialer so
//     DNS-rebinding and redirect-to-internal attacks cannot bypass it;
//   - response size, timeout and image content are bounded and verified by
//     magic bytes.
package avatarmirror

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// ErrUnsafeURL is returned when the avatar URL fails the SSRF policy.
var ErrUnsafeURL = errors.New("avatarmirror: url rejected by SSRF policy")

// ErrUnavailable is returned by the package-level seam when no mirror
// service has been installed (for example a minimal deployment or a unit
// test that does not wire OSS).
var ErrUnavailable = errors.New("avatarmirror: mirror service is not installed")

// DNSResolver resolves a host to IP addresses. Tests inject a stub so the
// policy can be exercised without real DNS.
type DNSResolver interface {
	LookupIPAddr(ctx context.Context, host string) ([]net.IPAddr, error)
}

// netResolver adapts the standard resolver to DNSResolver.
type netResolver struct{}

func (netResolver) LookupIPAddr(ctx context.Context, host string) ([]net.IPAddr, error) {
	return net.DefaultResolver.LookupIPAddr(ctx, host)
}

// Policy configures the URL/network guard. The zero value is the safe
// production policy: https only, no private ranges.
type Policy struct {
	// AllowHTTP permits plain http URLs. It must only be enabled for
	// local development and tests.
	AllowHTTP bool
	// AllowPrivate permits loopback/private/link-local destinations.
	// It exists for httptest-based unit tests and local development;
	// production keeps it false.
	AllowPrivate bool
	// MaxRedirects bounds the redirect chain.
	MaxRedirects int
	// Resolver is optional; defaults to the system resolver.
	Resolver DNSResolver
}

func (p Policy) resolver() DNSResolver {
	if p.Resolver != nil {
		return p.Resolver
	}
	return netResolver{}
}

func (p Policy) maxRedirects() int {
	if p.MaxRedirects <= 0 {
		return defaultMaxRedirects
	}
	return p.MaxRedirects
}

const defaultMaxRedirects = 5

// ValidateURL parses rawURL and enforces scheme + host policy without
// performing any network connection. It also resolves the host so a literal
// internal hostname or a DNS name already pointing at an internal address is
// rejected.
func (p Policy) ValidateURL(ctx context.Context, rawURL string) (*url.URL, error) {
	rawURL = strings.TrimSpace(rawURL)
	if rawURL == "" {
		return nil, fmt.Errorf("%w: empty url", ErrUnsafeURL)
	}
	u, err := url.Parse(rawURL)
	if err != nil {
		return nil, fmt.Errorf("%w: parse: %v", ErrUnsafeURL, err)
	}
	switch strings.ToLower(u.Scheme) {
	case "https":
	case "http":
		if !p.AllowHTTP {
			return nil, fmt.Errorf("%w: http scheme is disabled", ErrUnsafeURL)
		}
	default:
		return nil, fmt.Errorf("%w: unsupported scheme %q", ErrUnsafeURL, u.Scheme)
	}
	host := strings.TrimSpace(u.Hostname())
	if host == "" {
		return nil, fmt.Errorf("%w: missing host", ErrUnsafeURL)
	}
	// Credentials in the URL are irrelevant to avatar fetching and can be
	// used to smuggle confusing values; reject them rather than forwarding.
	if u.User != nil {
		return nil, fmt.Errorf("%w: userinfo is not allowed", ErrUnsafeURL)
	}
	if err := p.checkHost(ctx, host); err != nil {
		return nil, err
	}
	return u, nil
}

// checkHost resolves host and rejects every address in blocked ranges. The
// check is fail-closed: any blocked answer rejects the whole host even if
// other answers are public.
func (p Policy) checkHost(ctx context.Context, host string) error {
	if p.AllowPrivate {
		// Tests/local-only path: still parse literal IPs to catch malformed
		// values, but do not block internal ranges.
		if ip := net.ParseIP(host); ip != nil {
			return nil
		}
		return nil
	}
	if ip := net.ParseIP(host); ip != nil {
		if IsBlockedIP(ip) {
			return fmt.Errorf("%w: host %s is a blocked address", ErrUnsafeURL, host)
		}
		return nil
	}
	addrs, err := p.resolver().LookupIPAddr(ctx, host)
	if err != nil {
		return fmt.Errorf("%w: resolve host %s: %v", ErrUnsafeURL, host, err)
	}
	if len(addrs) == 0 {
		return fmt.Errorf("%w: host %s has no addresses", ErrUnsafeURL, host)
	}
	for _, addr := range addrs {
		if IsBlockedIP(addr.IP) {
			return fmt.Errorf("%w: host %s resolved to blocked address %s", ErrUnsafeURL, host, addr.IP.String())
		}
	}
	return nil
}

// IsBlockedIP reports whether ip belongs to a range that must never be
// fetched server-side: loopback, private (RFC1918 + CGNAT + ULA),
// link-local (including 169.254.169.254 cloud metadata), unspecified and
// multicast addresses.
func IsBlockedIP(ip net.IP) bool {
	if ip == nil {
		return true
	}
	if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() ||
		ip.IsLinkLocalMulticast() || ip.IsUnspecified() || ip.IsMulticast() {
		return true
	}
	// Explicit IPv4 checks for ranges the stdlib helpers do not cover
	// uniformly: CGNAT 100.64.0.0/10 and the full link-local /16 (the
	// helpers cover 169.254/16, but spelling it out guards the cloud
	// metadata endpoint 169.254.169.254 explicitly).
	if v4 := ip.To4(); v4 != nil {
		if v4[0] == 100 && v4[1] >= 64 && v4[1] <= 127 {
			return true
		}
		if v4[0] == 169 && v4[1] == 254 {
			return true
		}
	}
	return false
}

// redirectPolicy returns an http.Client.CheckRedirect function that validates
// every hop and caps the chain length.
func (p Policy) redirectPolicy() func(req *http.Request, via []*http.Request) error {
	max := p.maxRedirects()
	return func(req *http.Request, via []*http.Request) error {
		if len(via) >= max {
			return fmt.Errorf("%w: too many redirects (max %d)", ErrUnsafeURL, max)
		}
		if _, err := p.ValidateURL(req.Context(), req.URL.String()); err != nil {
			return err
		}
		return nil
	}
}

// safeDialer returns a net.Dialer whose DialContext resolves the target and
// dials only validated addresses. It closes the DNS-rebinding gap between
// URL validation and the actual connection.
type safeDialer struct {
	inner  net.Dialer
	policy Policy
}

func (d *safeDialer) DialContext(ctx context.Context, network, address string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil {
		return nil, fmt.Errorf("%w: invalid dial address %q: %v", ErrUnsafeURL, address, err)
	}
	if err := d.policy.checkHost(ctx, host); err != nil {
		return nil, err
	}
	// Re-resolve through the policy resolver and pin the connection to one
	// of the validated addresses.
	addrs, err := d.policy.resolver().LookupIPAddr(ctx, host)
	if err != nil {
		return nil, fmt.Errorf("%w: dial resolve %s: %v", ErrUnsafeURL, host, err)
	}
	var dialErrs []error
	for _, addr := range addrs {
		if !d.policy.AllowPrivate && IsBlockedIP(addr.IP) {
			continue
		}
		conn, dialErr := d.inner.DialContext(ctx, network, net.JoinHostPort(addr.IP.String(), port))
		if dialErr == nil {
			return conn, nil
		}
		dialErrs = append(dialErrs, dialErr)
	}
	if len(dialErrs) > 0 {
		return nil, fmt.Errorf("avatarmirror: dial %s failed: %v", host, dialErrs[0])
	}
	return nil, fmt.Errorf("%w: no usable address for %s", ErrUnsafeURL, host)
}

// newSafeClient builds an http.Client that enforces the policy on the
// initial request, every redirect hop and the underlying dial.
func (p Policy) newSafeClient(timeout time.Duration) *http.Client {
	dialer := &safeDialer{
		inner:  net.Dialer{Timeout: timeout},
		policy: p,
	}
	transport := &http.Transport{
		Proxy:                 nil, // never use ambient proxy for avatar fetches
		DialContext:           dialer.DialContext,
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          4,
		IdleConnTimeout:       30 * time.Second,
		TLSHandshakeTimeout:   timeout,
		ExpectContinueTimeout: time.Second,
	}
	return &http.Client{
		Transport:     transport,
		Timeout:       timeout,
		CheckRedirect: p.redirectPolicy(),
	}
}
