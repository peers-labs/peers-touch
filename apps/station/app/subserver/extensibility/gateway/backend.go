package gateway

import (
	"context"
	"errors"
	"net/url"
	"strings"
	"time"
)

// D17 backend topology. Plugin backends are independent processes/services; the
// platform never turns them into Station subservers.
type BackendTopology string

const (
	// TopologyLocalProcess: a child process managed by the Desktop/Mobile host.
	TopologyLocalProcess BackendTopology = "local-process"
	// TopologySidecar: a co-located sidecar reachable on the local network/loopback.
	TopologySidecar BackendTopology = "sidecar"
	// TopologyRemote: an independently operated remote service.
	TopologyRemote BackendTopology = "remote"
)

// BackendEndpoint is the verified location of a plugin's own backend. It is the
// only destination the managed proxy may forward to.
type BackendEndpoint struct {
	PluginID string          `json:"pluginId"`
	Topology BackendTopology `json:"topology"`
	// BaseURL is the http(s) origin for sidecar/remote. Empty for local-process
	// (which uses a stdio/named-pipe transport instead).
	BaseURL string `json:"baseUrl,omitempty"`
	// AllowedPaths restrict the proxy to these path templates.
	AllowedPaths []string `json:"allowedPaths,omitempty"`
}

// TrustGrant is the D17 pre-registered credential/trust material between the
// host and a plugin backend. This phase reserves the shape and extension
// points; the full one-time-code exchange and request/callback signatures are
// implemented in a later milestone (see plan C4 risk note).
type TrustGrant struct {
	PluginID     string `json:"pluginId"`
	Installation string `json:"installationId"`
	// CredentialRef is a SecretRef/identifier, never the raw secret.
	CredentialRef string `json:"credentialRef"`
	// ExpiresAt bounds the grant.
	ExpiresAt time.Time `json:"expiresAt"`
	// Scopes narrow what the backend may request through the proxy.
	Scopes []string `json:"scopes,omitempty"`
}

// ErrBackendEndpoint is returned when a backend endpoint fails validation.
var ErrBackendEndpoint = errors.New("gateway: invalid backend endpoint")

// Validate enforces topology-specific safety rules. In particular local/sidecar
// endpoints may only target loopback, and remote endpoints must be https.
func (e BackendEndpoint) Validate() error {
	if strings.TrimSpace(e.PluginID) == "" {
		return errors.Join(ErrBackendEndpoint, errors.New("pluginId required"))
	}
	switch e.Topology {
	case TopologyLocalProcess:
		// No URL transport; process launch policy is owned by the host supervisor.
		return nil
	case TopologySidecar, TopologyRemote:
		u, err := url.Parse(e.BaseURL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return errors.Join(ErrBackendEndpoint, errors.New("baseUrl must be an absolute http(s) URL"))
		}
		host := u.Hostname()
		if e.Topology == TopologySidecar && !isLoopback(host) {
			return errors.Join(ErrBackendEndpoint, errors.New("sidecar baseUrl must target loopback"))
		}
		if e.Topology == TopologyRemote && u.Scheme != "https" {
			return errors.Join(ErrBackendEndpoint, errors.New("remote backend baseUrl must use https"))
		}
		return nil
	default:
		return errors.Join(ErrBackendEndpoint, errors.New("unknown topology"))
	}
}

func isLoopback(host string) bool {
	host = strings.ToLower(strings.TrimSpace(host))
	return host == "localhost" || host == "127.0.0.1" || host == "::1" || strings.HasPrefix(host, "127.")
}

// ProxyTargetAllowed checks that a request path is permitted for the endpoint.
func (e BackendEndpoint) ProxyTargetAllowed(method, path string) bool {
	if len(e.AllowedPaths) == 0 {
		// No declared paths => deny by default for a managed proxy.
		return false
	}
	rules := make([]MethodPathRule, 0, len(e.AllowedPaths))
	for _, template := range e.AllowedPaths {
		rules = append(rules, MethodPathRule{Method: "*", PathTemplate: template})
	}
	return AnyRule(rules, method, path)
}

// CodeExchanger is the reserved one-time authorization-code exchange extension
// point (WeChat/Open-platform style). It is intentionally not implemented in
// this phase.
type CodeExchanger interface {
	ExchangeCode(ctx context.Context, code string) (TrustGrant, error)
}

// RequestSigner signs host→backend requests so the backend can verify the
// caller is the trusted host.
type RequestSigner interface {
	SignRequest(method, path string, body []byte, grant TrustGrant) (headers map[string]string, err error)
}

// CallbackVerifier verifies backend→host callbacks (signature + timestamp).
type CallbackVerifier interface {
	VerifyCallback(headers map[string]string, body []byte) error
}
