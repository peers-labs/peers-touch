package service

import (
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/pem"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	providerv1 "github.com/peers-labs/peers-touch/packages/sdk/go/provider/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
)

// providerTLSTransports caches built transports by the credential version so
// a turn does not re-parse PEM on every request. Credential writes bump the
// provider version, which naturally invalidates an entry.
var providerTLSTransports sync.Map // string -> *http.Transport

// providerTLSConfig returns the mTLS configuration stored on an HTTP provider
// credential. The boolean is false when the provider uses plain TLS/system
// trust (the common api_key case).
func providerTLSConfig(record *persistence.AgentProvider) (*tls.Config, bool, error) {
	if record == nil {
		return nil, false, nil
	}
	state, err := providerCredentialState(record)
	if err != nil {
		return nil, false, err
	}
	if state.Source == nil || state.Source.Kind != providerv1.CredentialKindTLSClient {
		return nil, false, nil
	}
	fields := state.Source.Fields

	clientCertPEM, err := decodeTLSField(fields[providerv1.TLSClientFieldClientCert])
	if err != nil {
		return nil, false, fmt.Errorf("provider client certificate: %w", err)
	}
	clientKeyPEM, err := decodeTLSField(fields[providerv1.TLSClientFieldClientKey])
	if err != nil {
		return nil, false, fmt.Errorf("provider client key: %w", err)
	}
	cert, err := tls.X509KeyPair(clientCertPEM, clientKeyPEM)
	if err != nil {
		return nil, false, fmt.Errorf("invalid provider client certificate/key pair: %w", err)
	}

	tlsConfig := &tls.Config{
		MinVersion: tls.VersionTLS12,
		Certificates: []tls.Certificate{cert},
	}
	if caPEM, decodeErr := decodeTLSField(fields[providerv1.TLSClientFieldCACert]); decodeErr == nil && len(caPEM) > 0 {
		pool := x509.NewCertPool()
		if !pool.AppendCertsFromPEM(caPEM) {
			return nil, false, fmt.Errorf("provider CA certificate contains no valid PEM block")
		}
		tlsConfig.RootCAs = pool
	}
	return tlsConfig, true, nil
}

func decodeTLSField(value string) ([]byte, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return nil, nil
	}
	decoded, err := base64.StdEncoding.DecodeString(value)
	if err != nil {
		return nil, err
	}
	if block, _ := pem.Decode(decoded); block == nil {
		return nil, fmt.Errorf("value is not a PEM certificate/key")
	}
	return decoded, nil
}

// providerHTTPTransport builds a transport that honors a stored mTLS
// credential. It clones the default transport so proxy and connection-pool
// defaults stay consistent with the rest of the Station.
func providerHTTPTransport(record *persistence.AgentProvider) (*http.Transport, error) {
	tlsConfig, enabled, err := providerTLSConfig(record)
	if err != nil {
		return nil, err
	}
	if !enabled {
		return nil, nil
	}
	key := fmt.Sprintf("%s:%d:%s", record.ID, record.Version, record.Name)
	if cached, ok := providerTLSTransports.Load(key); ok {
		return cached.(*http.Transport), nil
	}
	base, ok := http.DefaultTransport.(*http.Transport)
	if !ok {
		base = &http.Transport{}
	}
	transport := base.Clone()
	transport.TLSClientConfig = tlsConfig
	actual, _ := providerTLSTransports.LoadOrStore(key, transport)
	return actual.(*http.Transport), nil
}

// providerHTTPClient returns a client for the provider's credential. When no
// mTLS material exists it returns nil so callers keep their existing client.
func providerHTTPClient(record *persistence.AgentProvider, timeout time.Duration) (*http.Client, error) {
	transport, err := providerHTTPTransport(record)
	if err != nil || transport == nil {
		return nil, err
	}
	return &http.Client{Transport: transport, Timeout: timeout}, nil
}
