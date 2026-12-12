package bootstrap

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"fmt"
	"math/big"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/libp2p/go-libp2p/core/crypto"
	frameconfig "github.com/peers-labs/peers-touch/station/frame/core/config"
	"github.com/peers-labs/peers-touch/station/frame/core/option"
	"github.com/peers-labs/peers-touch/station/frame/core/pkg/config/source/memory"
	peerpb "github.com/peers-labs/peers-touch/station/frame/touch/model/peer"
	"github.com/stretchr/testify/require"
)

// newTestLeafCertificatePEM creates a short-lived self-signed leaf and returns
// its PEM encoding together with the expected raw SPKI SHA-256 digest.
func newTestLeafCertificatePEM(t *testing.T) ([]byte, [sha256.Size]byte) {
	t.Helper()

	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	require.NoError(t, err)

	serialLimit := new(big.Int).Lsh(big.NewInt(1), 128)
	serial, err := rand.Int(rand.Reader, serialLimit)
	require.NoError(t, err)

	template := &x509.Certificate{
		SerialNumber:          serial,
		Subject:               pkix.Name{CommonName: "edge.example.test"},
		NotBefore:             time.Now().Add(-time.Minute),
		NotAfter:              time.Now().Add(time.Hour),
		KeyUsage:              x509.KeyUsageDigitalSignature | x509.KeyUsageKeyEncipherment,
		ExtKeyUsage:           []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		BasicConstraintsValid: true,
	}
	der, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
	require.NoError(t, err)

	pemBytes := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
	parsed, err := x509.ParseCertificate(der)
	require.NoError(t, err)
	return pemBytes, sha256.Sum256(parsed.RawSubjectPublicKeyInfo)
}

func writeTestCertFile(t *testing.T, pemBytes []byte) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "edge-leaf.pem")
	require.NoError(t, os.WriteFile(path, pemBytes, 0o600))
	return path
}

func initBootstrapTestConfig(t *testing.T, yamlBody string) {
	t.Helper()
	contextOption := option.WithRootCtx(context.Background())
	loaded := frameconfig.NewConfig(
		contextOption,
		frameconfig.WithSources(
			memory.NewSource(contextOption, memory.WithYAML([]byte(yamlBody))),
		),
	)
	require.NoError(t, loaded.Init())
}

func newMaterialTestSubServer(t *testing.T) *SubServer {
	t.Helper()
	rootKey, _, err := crypto.GenerateEd25519Key(rand.Reader)
	require.NoError(t, err)
	_, nodePublicKey, err := crypto.GenerateEd25519Key(rand.Reader)
	require.NoError(t, err)

	authorization, err := peerpb.SignDefaultStationNodeAuthorization(
		rootKey,
		nodePublicKey,
		stationNodeCapabilities,
		time.Now().UTC(),
	)
	require.NoError(t, err)
	return &SubServer{nodeAuthorization: authorization}
}

func TestLeafSPKITrustFromPEMMatchesRawSubjectPublicKeyInfo(t *testing.T) {
	pemBytes, expected := newTestLeafCertificatePEM(t)

	trust, err := leafSPKITrustFromPEM(pemBytes)
	require.NoError(t, err)
	pin := trust.GetLeafSpkiSha256()
	require.Len(t, pin, sha256.Size)
	require.Equal(t, expected[:], pin)
}

func TestLeafSPKITrustFromPEMRejectsMalformedMaterial(t *testing.T) {
	for name, pemBytes := range map[string][]byte{
		"empty":   nil,
		"not-pem": []byte("this is not a certificate"),
		"bad-der-block": pem.EncodeToMemory(&pem.Block{
			Type:  "CERTIFICATE",
			Bytes: []byte("not-a-valid-der-certificate"),
		}),
	} {
		t.Run(name, func(t *testing.T) {
			trust, err := leafSPKITrustFromPEM(pemBytes)
			require.Error(t, err)
			require.Nil(t, trust)
		})
	}
}

func TestEndpointTLSTrustForOriginSchemeAndConfig(t *testing.T) {
	pemBytes, expected := newTestLeafCertificatePEM(t)
	certFile := writeTestCertFile(t, pemBytes)

	t.Run("https with cert file carries SPKI", func(t *testing.T) {
		trust := endpointTLSTrustForOrigin("https://edge.example.test:8443", certFile)
		require.Equal(t, expected[:], trust.GetLeafSpkiSha256())
	})

	t.Run("http origin never carries trust", func(t *testing.T) {
		require.Nil(t, endpointTLSTrustForOrigin("http://127.0.0.1:18080", certFile))
	})

	t.Run("https without configured file stays nil", func(t *testing.T) {
		require.Nil(t, endpointTLSTrustForOrigin("https://edge.example.test:8443", "  "))
	})

	t.Run("missing cert file fails closed to nil", func(t *testing.T) {
		require.Nil(t, endpointTLSTrustForOrigin(
			"https://edge.example.test:8443",
			filepath.Join(t.TempDir(), "missing.pem"),
		))
	})

	t.Run("malformed cert file fails closed to nil", func(t *testing.T) {
		malformed := writeTestCertFile(t, []byte("not a certificate"))
		require.Nil(t, endpointTLSTrustForOrigin("https://edge.example.test:8443", malformed))
	})
}

func TestPublicConnectionMaterialCarriesConfiguredSPKI(t *testing.T) {
	pemBytes, expected := newTestLeafCertificatePEM(t)
	certFile := writeTestCertFile(t, pemBytes)
	initBootstrapTestConfig(t, fmt.Sprintf(`
peers:
  node:
    server:
      baseurl: "https://edge.example.test:8443"
    public:
      tls:
        cert:
          file: %q
`, certFile))

	subServer := newMaterialTestSubServer(t)
	material, err := subServer.PublicConnectionMaterial(
		context.Background(),
		time.Now().Add(time.Hour),
	)
	require.NoError(t, err)
	require.Equal(t, "https://edge.example.test:8443", material.GetCanonicalDiscoveryOrigin())
	require.Equal(t, expected[:], material.GetEndpointTlsTrust().GetLeafSpkiSha256())

	verified, err := peerpb.VerifyPublicEndpointConnectionMaterial(
		material,
		true,
		time.Now().UTC(),
	)
	require.NoError(t, err)
	require.Equal(t, expected, verified.TLSTrust.LeafSPKISHA256)
}

func TestPublicConnectionMaterialHTTPOmitTrustEvenWhenCertConfigured(t *testing.T) {
	pemBytes, _ := newTestLeafCertificatePEM(t)
	certFile := writeTestCertFile(t, pemBytes)
	initBootstrapTestConfig(t, fmt.Sprintf(`
peers:
  node:
    server:
      baseurl: "http://127.0.0.1:18080"
    public:
      tls:
        cert:
          file: %q
`, certFile))

	subServer := newMaterialTestSubServer(t)
	material, err := subServer.PublicConnectionMaterial(
		context.Background(),
		time.Now().Add(time.Hour),
	)
	require.NoError(t, err)
	require.Equal(t, "http://127.0.0.1:18080", material.GetCanonicalDiscoveryOrigin())
	require.Nil(t, material.GetEndpointTlsTrust())

	_, err = peerpb.VerifyPublicEndpointConnectionMaterial(material, true, time.Now().UTC())
	require.NoError(t, err)
}

// TestPublicConnectionMaterialDedicatedBootstrapOrigin decouples the
// phone-facing retrieval origin from the canonical server baseurl. The
// interactive access-endpoint/identity origin stays plain HTTP (existing
// Desktop clients keep dialing it), while only the bootstrap material points
// at the self-signed HTTPS edge and carries its SPKI pin.
func TestPublicConnectionMaterialDedicatedBootstrapOrigin(t *testing.T) {
	pemBytes, expected := newTestLeafCertificatePEM(t)
	certFile := writeTestCertFile(t, pemBytes)
	initBootstrapTestConfig(t, fmt.Sprintf(`
peers:
  node:
    server:
      baseurl: "http://10.0.0.1:18280"
    public:
      bootstrap:
        origin: "https://edge.example.test:18443"
      tls:
        cert:
          file: %q
`, certFile))

	require.Equal(t, "http://10.0.0.1:18280", canonicalStationOrigin())
	require.Equal(t, "https://edge.example.test:18443", publicBootstrapOrigin())

	subServer := newMaterialTestSubServer(t)
	material, err := subServer.PublicConnectionMaterial(
		context.Background(),
		time.Now().Add(time.Hour),
	)
	require.NoError(t, err)
	require.Equal(t, "https://edge.example.test:18443", material.GetCanonicalDiscoveryOrigin())
	require.Equal(t, expected[:], material.GetEndpointTlsTrust().GetLeafSpkiSha256())

	verified, err := peerpb.VerifyPublicEndpointConnectionMaterial(
		material,
		true,
		time.Now().UTC(),
	)
	require.NoError(t, err)
	require.Equal(t, "https://edge.example.test:18443", verified.CanonicalDiscoveryOrigin)
	require.Equal(t, expected, verified.TLSTrust.LeafSPKISHA256)
}

func TestPublicBootstrapOriginFallsBackToBaseURL(t *testing.T) {
	base := "http://127.0.0.1:18080"
	require.Equal(t, base, resolvePublicBootstrapOrigin("", base))
	require.Equal(t, base, resolvePublicBootstrapOrigin("   ", base))
}

func TestPublicBootstrapOriginRejectsMalformedOverride(t *testing.T) {
	base := "http://127.0.0.1:18080"
	// Invalid override is ignored; fall back to the valid baseurl.
	require.Equal(t, base, resolvePublicBootstrapOrigin("not-an-origin", base))
	require.Equal(t, base, resolvePublicBootstrapOrigin("http://user:pass@h:1", base))
}

func TestPublicBootstrapOriginCanonicalizesOverride(t *testing.T) {
	require.Equal(
		t,
		"https://edge.example.test:18443",
		resolvePublicBootstrapOrigin("https://edge.example.test:18443/", "http://10.0.0.1:18280"),
	)
}

func TestAllowedAccessOrigin(t *testing.T) {
	base := "http://10.37.195.98:18280"
	edge := "https://10.37.195.98:18443"

	// No request origin -> configured baseurl.
	require.Equal(t, base, allowedAccessOrigin("", base, edge))
	// Phone via the HTTPS edge -> edge origin (matches the locator).
	require.Equal(t, edge, allowedAccessOrigin(edge, base, edge))
	// Desktop via plain HTTP -> baseurl.
	require.Equal(t, base, allowedAccessOrigin(base, base, edge))
	// Unknown / spoofed Host is rejected back to baseurl.
	require.Equal(t, base, allowedAccessOrigin("https://evil.example:443", base, edge))
	// Malformed request origin normalizes empty -> baseurl.
	require.Equal(t, base, allowedAccessOrigin("not-an-origin", base, edge))
	// Without a bootstrap override, any non-base request falls back.
	require.Equal(t, base, allowedAccessOrigin(edge, base, ""))
}
