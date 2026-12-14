package bootstrap

import (
	"crypto/sha256"
	"crypto/x509"
	"encoding/pem"
	"errors"
	"fmt"
	"os"
	"strings"

	cfg "github.com/peers-labs/peers-touch/station/frame/core/config"
	"github.com/peers-labs/peers-touch/station/frame/core/util/log"
	peerpb "github.com/peers-labs/peers-touch/station/frame/touch/model/peer"
)

// publicTLSCertFileConfigPath is the opt-in path of the PEM leaf certificate
// served by the public TLS terminator (reverse proxy or edge). The generic
// env source maps PEERS_NODE_PUBLIC_TLS_CERT_FILE onto this key; deployments
// that load YAML only bind it through the same overlay mechanism used for
// peers.node.server.baseurl.
var publicTLSCertFileConfigPath = []string{
	"peers", "node", "public", "tls", "cert", "file",
}

// publicBootstrapOriginConfigPath optionally overrides the origin advertised
// in PublicEndpointConnectionMaterial (the device-link retrieval/bootstrap
// endpoint). It is intentionally separate from peers.node.server.baseurl:
// the latter binds the interactive access-endpoint statement and the node
// identity canonical origin, which existing HTTP clients still dial. An
// internal profile can therefore keep its control plane on plain HTTP while
// exposing only the phone-facing retrieval origin over the self-signed TLS
// edge. Empty/invalid falls back to the canonical baseurl.
var publicBootstrapOriginConfigPath = []string{
	"peers", "node", "public", "bootstrap", "origin",
}

// publicBootstrapOrigin resolves the canonical discovery/retrieval origin for
// public connection material. The dedicated bootstrap origin wins when set
// and valid; otherwise the server baseurl is used, preserving prior behavior.
func publicBootstrapOrigin() string {
	return resolvePublicBootstrapOrigin(
		cfg.Get(publicBootstrapOriginConfigPath...).String(""),
		canonicalStationOrigin(),
	)
}

// PublicBootstrapOrigin is the exported resolution used by surrounding
// runtime components (for example the secure-HTTP ingress) that must bind the
// inner Direct data-plane identity to the same public origin advertised in
// device-link connection material.
func PublicBootstrapOrigin() string {
	return publicBootstrapOrigin()
}

// resolvePublicBootstrapOrigin is the pure, testable origin-selection core.
// A non-empty, canonicalizable override wins; anything else falls back to
// the canonical server baseurl.
func resolvePublicBootstrapOrigin(configuredOverride, canonicalBase string) string {
	if override := normalizeCanonicalOrigin(configuredOverride); override != "" {
		return override
	}
	return canonicalBase
}

// publicEndpointTLSTrust resolves the endpoint-scoped TLS pin that accompanies
// PublicEndpointConnectionMaterial. It is intentionally opt-in: without a
// configured certificate file it returns nil, which keeps WebPKI validation
// and the historical wire behavior unchanged.
//
// The pin is only emitted for an https canonical origin. A malformed or
// unreadable configured certificate is logged and downgraded to nil rather
// than panicking or emitting an incorrect pin; clients then fall back to
// their normal trust roots and the self-signed handshake fails closed.
func publicEndpointTLSTrust(canonicalOrigin string) *peerpb.EndpointTlsTrust {
	certFile := strings.TrimSpace(cfg.Get(publicTLSCertFileConfigPath...).String(""))
	return endpointTLSTrustForOrigin(canonicalOrigin, certFile)
}

// endpointTLSTrustForOrigin is the pure, testable core of
// publicEndpointTLSTrust. certFile is the PEM leaf certificate the TLS
// terminator presents; an empty path disables the pin.
func endpointTLSTrustForOrigin(canonicalOrigin, certFile string) *peerpb.EndpointTlsTrust {
	if !strings.HasPrefix(canonicalOrigin, "https://") {
		return nil
	}
	certFile = strings.TrimSpace(certFile)
	if certFile == "" {
		return nil
	}
	trust, err := leafSPKITrustFromCertFile(certFile)
	if err != nil {
		log.Errorf("resolve public endpoint TLS SPKI from %q failed: %v", certFile, err)
		return nil
	}
	return trust
}

// leafSPKITrustFromCertFile reads the first PEM certificate in certPath and
// encodes its SubjectPublicKeyInfo SHA-256 as the protobuf leaf pin. The
// first certificate is the edge leaf; for a self-signed terminator that
// certificate is also the trust anchor, so its SPKI is exactly what clients
// pin against the presented end-entity certificate.
func leafSPKITrustFromCertFile(certPath string) (*peerpb.EndpointTlsTrust, error) {
	pemBytes, err := os.ReadFile(certPath)
	if err != nil {
		return nil, fmt.Errorf("read public TLS certificate: %w", err)
	}
	return leafSPKITrustFromPEM(pemBytes)
}

// leafSPKITrustFromPEM computes the leaf SPKI pin from PEM-encoded certificate
// material. The digest is SHA-256 over the DER SubjectPublicKeyInfo, matching
// the Go node identity helper and the Rust station-trust verifier.
func leafSPKITrustFromPEM(pemBytes []byte) (*peerpb.EndpointTlsTrust, error) {
	block, _ := pem.Decode(pemBytes)
	if block == nil {
		return nil, errors.New("no PEM certificate block found")
	}
	certificate, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		return nil, fmt.Errorf("parse PEM certificate: %w", err)
	}
	digest := sha256.Sum256(certificate.RawSubjectPublicKeyInfo)
	return &peerpb.EndpointTlsTrust{
		Trust: &peerpb.EndpointTlsTrust_LeafSpkiSha256{
			LeafSpkiSha256: digest[:],
		},
	}, nil
}
