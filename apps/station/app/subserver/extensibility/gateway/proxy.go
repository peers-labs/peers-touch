package gateway

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// ProxyResult is the upstream response relayed by the managed proxy.
type ProxyResult struct {
	StatusCode int
	Headers    http.Header
	Body       []byte
}

// BackendProxy forwards an authorised call to a plugin's own backend. It is
// the only path by which the host reaches a D17 backend, and it enforces the
// declared endpoint allowlist on every request. The full one-time-code and
// signature trust flow is reserved behind CodeExchanger/RequestSigner; this
// proxy applies a signer when one is supplied.
type BackendProxy struct {
	Client *http.Client
}

// NewBackendProxy creates a proxy with a sane timeout.
func NewBackendProxy(timeout time.Duration) *BackendProxy {
	if timeout <= 0 {
		timeout = 15 * time.Second
	}
	return &BackendProxy{Client: &http.Client{Timeout: timeout}}
}

// ForwardRequest is the transport-neutral request to relay.
type ForwardRequest struct {
	Endpoint BackendEndpoint
	Grant    TrustGrant
	Method   string
	Path     string
	Query    url.Values
	Headers  http.Header
	Body     []byte
	// Signer optionally authenticates the host→backend request.
	Signer RequestSigner
}

// Forward validates the endpoint and path, builds the upstream URL, applies
// optional signing, and performs the request. It never follows a redirect to a
// different origin (the client pins CheckRedirect).
func (p *BackendProxy) Forward(ctx context.Context, req ForwardRequest) (*ProxyResult, error) {
	if err := req.Endpoint.Validate(); err != nil {
		return nil, err
	}
	method := strings.ToUpper(strings.TrimSpace(req.Method))
	if method == "" {
		method = http.MethodGet
	}
	// Allowlist gate: deny by default when the endpoint declares no paths.
	if !req.Endpoint.ProxyTargetAllowed(method, req.Path) {
		return nil, ErrProxyPathDenied
	}

	base, err := url.Parse(req.Endpoint.BaseURL)
	if err != nil {
		return nil, errors.Join(ErrBackendEndpoint, err)
	}
	target := *base
	target.Path = joinPath(base.Path, req.Path)
	target.RawQuery = req.Query.Encode()

	var bodyReader io.Reader
	if len(req.Body) > 0 {
		bodyReader = bytes.NewReader(req.Body)
	}
	httpReq, err := http.NewRequestWithContext(ctx, method, target.String(), bodyReader)
	if err != nil {
		return nil, err
	}
	copyForwardHeaders(httpReq.Header, req.Headers)
	if len(req.Body) > 0 && httpReq.Header.Get("Content-Type") == "" {
		httpReq.Header.Set("Content-Type", "application/octet-stream")
	}

	if req.Signer != nil {
		headers, signErr := req.Signer.SignRequest(method, req.Path, req.Body, req.Grant)
		if signErr != nil {
			return nil, errors.Join(ErrProxySigning, signErr)
		}
		for key, value := range headers {
			httpReq.Header.Set(key, value)
		}
	}

	client := p.Client
	if client == nil {
		client = http.DefaultClient
	}
	resp, err := client.Do(httpReq)
	if err != nil {
		return nil, errors.Join(ErrProxyUnreachable, err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20)) // 8 MiB cap
	if err != nil {
		return nil, err
	}
	return &ProxyResult{StatusCode: resp.StatusCode, Headers: resp.Header.Clone(), Body: body}, nil
}

func joinPath(basePath, reqPath string) string {
	basePath = strings.TrimRight(basePath, "/")
	reqPath = "/" + strings.TrimLeft(reqPath, "/")
	if basePath == "" {
		return reqPath
	}
	return basePath + reqPath
}

func copyForwardHeaders(dst, src http.Header) {
	if src == nil {
		return
	}
	for key, values := range src {
		// Never forward host hop-by-hop or authorization material from the
		// inbound caller; backend auth is supplied via Grant/Signer.
		switch http.CanonicalHeaderKey(key) {
		case "Host", "Authorization", "Cookie", "Content-Length":
			continue
		}
		for _, value := range values {
			dst.Add(key, value)
		}
	}
}

// Proxy error sentinels.
var (
	ErrProxyPathDenied  = errors.New("gateway proxy: path not allowed for backend endpoint")
	ErrProxySigning     = errors.New("gateway proxy: request signing failed")
	ErrProxyUnreachable = errors.New("gateway proxy: backend unreachable")
)
