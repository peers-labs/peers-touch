package service

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	sdk "github.com/peers-labs/peers-touch/packages/sdk/go/provider/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
)

type testPKI struct {
	caPEM     []byte
	serverPEM []byte
	serverKey []byte
	clientPEM []byte
	clientKey []byte
}

func generateTestPKI(t *testing.T) testPKI {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	caTpl := &x509.Certificate{
		SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "test-ca"},
		NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour),
		IsCA: true, BasicConstraintsValid: true, KeyUsage: x509.KeyUsageCertSign | x509.KeyUsageCRLSign,
	}
	caDER, err := x509.CreateCertificate(rand.Reader, caTpl, caTpl, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	caPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: caDER})

	serverKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	serverTpl := &x509.Certificate{
		SerialNumber: big.NewInt(2), Subject: pkix.Name{CommonName: "127.0.0.1"},
		NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour),
		DNSNames:  []string{"localhost"}, IPAddresses: []net.IP{net.ParseIP("127.0.0.1")},
		KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
	}
	serverDER, err := x509.CreateCertificate(rand.Reader, serverTpl, caTpl, &serverKey.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	serverPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: serverDER})
	serverKeyPEM := pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: x509.MarshalPKCS1PrivateKey(serverKey)})

	clientKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	clientTpl := &x509.Certificate{
		SerialNumber: big.NewInt(3), Subject: pkix.Name{CommonName: "test-client"},
		NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour),
		KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageClientAuth},
	}
	clientDER, err := x509.CreateCertificate(rand.Reader, clientTpl, caTpl, &clientKey.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	clientPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: clientDER})
	clientKeyPEM := pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: x509.MarshalPKCS1PrivateKey(clientKey)})

	return testPKI{caPEM: caPEM, serverPEM: serverPEM, serverKey: serverKeyPEM, clientPEM: clientPEM, clientKey: clientKeyPEM}
}

func tlsClientRecord(t *testing.T, pki testPKI) *persistence.AgentProvider {
	t.Helper()
	t.Setenv("PT_SECRET_KEK", "provider-tls-test-kek-material-0123456789abcdef")
	fields := map[string]string{
		sdk.TLSClientFieldCACert:     base64.StdEncoding.EncodeToString(pki.caPEM),
		sdk.TLSClientFieldClientCert: base64.StdEncoding.EncodeToString(pki.clientPEM),
		sdk.TLSClientFieldClientKey:  base64.StdEncoding.EncodeToString(pki.clientKey),
	}
	record := &persistence.AgentProvider{
		ID: "prov-tls-1", Name: "ollama-tls", Scope: ProviderScopeStation, Protocol: "ollama",
	}
	vault, err := sealProviderCredentialState(record, &sdk.CredentialState{
		Source: &sdk.Credential{Kind: sdk.CredentialKindTLSClient, Fields: fields},
	})
	if err != nil {
		t.Fatalf("seal tls credential: %v", err)
	}
	record.KeyVaults = vault
	return record
}

func TestProviderTLSConfigRejectsMalformedPEM(t *testing.T) {
	t.Setenv("PT_SECRET_KEK", "provider-tls-test-kek-material-0123456789abcdef")
	record := &persistence.AgentProvider{ID: "p", Name: "malformed", Scope: ProviderScopeStation}
	vault, err := sealProviderCredentialState(record, &sdk.CredentialState{
		Source: &sdk.Credential{Kind: sdk.CredentialKindTLSClient, Fields: map[string]string{
			sdk.TLSClientFieldClientCert: base64.StdEncoding.EncodeToString([]byte("not-a-cert")),
			sdk.TLSClientFieldClientKey:  base64.StdEncoding.EncodeToString([]byte("not-a-key")),
		}},
	})
	if err != nil {
		t.Fatalf("sealing should accept structurally bounded fields: %v", err)
	}
	record.KeyVaults = vault
	if _, _, err := providerTLSConfig(record); err == nil || !strings.Contains(err.Error(), "PEM") {
		t.Fatalf("expected PEM parse error, got %v", err)
	}
}

func TestProviderHTTPClientPlainCredentialUsesNoTLS(t *testing.T) {
	t.Setenv("PT_SECRET_KEK", "provider-tls-test-kek-material-0123456789abcdef")
	record := &persistence.AgentProvider{ID: "p2", Name: "api-key-provider", Scope: ProviderScopeStation, Protocol: "openai"}
	vault, err := sealProviderCredentialState(record, &sdk.CredentialState{
		Source: &sdk.Credential{Kind: "api_key", Value: "secret"},
	})
	if err != nil {
		t.Fatal(err)
	}
	record.KeyVaults = vault
	client, err := providerHTTPClient(record, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	if client != nil {
		t.Fatal("api_key credential must not create a custom TLS client")
	}
}

func TestListOllamaModelsOverMTLS(t *testing.T) {
	pki := generateTestPKI(t)
	serverCert, err := tls.X509KeyPair(pki.serverPEM, pki.serverKey)
	if err != nil {
		t.Fatal(err)
	}
	caPool := x509.NewCertPool()
	caPool.AppendCertsFromPEM(pki.caPEM)

	var sawClientCert bool
	server := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/tags" {
			http.NotFound(w, r)
			return
		}
		sawClientCert = r.TLS != nil && len(r.TLS.PeerCertificates) > 0
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"models": []map[string]string{{"name": "qwen3:14b"}}})
	}))
	server.TLS = &tls.Config{
		Certificates: []tls.Certificate{serverCert},
		ClientAuth:   tls.RequireAndVerifyClientCert,
		ClientCAs:    caPool,
		MinVersion:   tls.VersionTLS12,
	}
	server.StartTLS()
	defer server.Close()

	record := tlsClientRecord(t, pki)
	record.BaseURL = server.URL
	models, _, err := listOllamaModels(context.Background(), record)
	if err != nil {
		t.Fatalf("listOllamaModels over mTLS: %v", err)
	}
	if len(models) != 1 || models[0].ID != "qwen3:14b" {
		t.Fatalf("unexpected models: %+v", models)
	}
	if !sawClientCert {
		t.Fatal("server did not observe the client certificate")
	}
}

func TestListOllamaModelsRejectsMissingClientCert(t *testing.T) {
	pki := generateTestPKI(t)
	serverCert, err := tls.X509KeyPair(pki.serverPEM, pki.serverKey)
	if err != nil {
		t.Fatal(err)
	}
	caPool := x509.NewCertPool()
	caPool.AppendCertsFromPEM(pki.caPEM)
	server := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	server.TLS = &tls.Config{
		Certificates: []tls.Certificate{serverCert},
		ClientAuth:   tls.RequireAndVerifyClientCert,
		ClientCAs:    caPool,
		MinVersion:   tls.VersionTLS12,
	}
	server.StartTLS()
	defer server.Close()

	record := &persistence.AgentProvider{ID: "p3", Name: "no-tls", Scope: ProviderScopeStation, BaseURL: server.URL}
	_, _, err = listOllamaModels(context.Background(), record)
	if err == nil || !strings.Contains(err.Error(), "certificate") {
		t.Fatalf("expected mTLS handshake failure, got %v", err)
	}
}
