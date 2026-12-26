package providerv1

import (
	"encoding/base64"
	"fmt"
	"net/url"
	"strings"
	"time"
)

func HasCapability(descriptor *DescribeResponse, capability string) bool {
	if descriptor == nil {
		return false
	}
	for _, item := range descriptor.Capabilities {
		if item == capability {
			return true
		}
	}
	return false
}

func ValidProtocol(protocol string) bool {
	switch protocol {
	case "openai", "responses", "anthropic", "ollama":
		return true
	}
	return false
}

func ValidateDescriptor(d *DescribeResponse) error {
	if d == nil || d.Protocol != Protocol || d.PluginId == "" || d.Version == "" ||
		d.Kind != "http" {
		return fmt.Errorf("incompatible provider descriptor")
	}
	seen := make(map[string]bool)
	for _, capability := range d.Capabilities {
		switch capability {
		case "connect", "list_models", "generate", "stream", "cancel":
		default:
			return fmt.Errorf("unknown provider capability")
		}
		if seen[capability] {
			return fmt.Errorf("duplicate provider capability")
		}
		seen[capability] = true
	}
	requiredCapabilities := []string{"generate", "cancel"}
	for _, required := range requiredCapabilities {
		if !seen[required] {
			return fmt.Errorf("required provider capability is missing")
		}
	}
	for _, model := range d.Models {
		if model == nil || model.Id == "" || model.ContextWindow <= 1 ||
			len(model.Protocols) == 0 {
			return fmt.Errorf("invalid provider model")
		}
		if err := ValidateProtocols(model.Protocols); err != nil {
			return err
		}
	}
	return nil
}

func ValidateProtocols(protocols []string) error {
	seen := make(map[string]bool)
	for _, protocol := range protocols {
		if !ValidProtocol(protocol) || seen[protocol] {
			return fmt.Errorf("invalid provider protocol declaration")
		}
		seen[protocol] = true
	}
	return nil
}

// CredentialKindTLSClient carries an HTTP provider's mTLS material. The PEM
// blocks are base64-encoded into Fields so the sealed credential stays a
// single-line bounded value.
const CredentialKindTLSClient = "tls_client"

// TLSClientField* are the accepted Fields keys for CredentialKindTLSClient.
const (
	TLSClientFieldCACert     = "ca_cert"
	TLSClientFieldClientCert = "client_cert"
	TLSClientFieldClientKey  = "client_key"
)

func ValidateCredential(c *Credential) error {
	if c == nil {
		return fmt.Errorf("credential is required")
	}
	if c.ExpiresAt < 0 || len(c.Fields) > 32 {
		return fmt.Errorf("invalid credential metadata")
	}
	switch c.Kind {
	case "api_key", "bearer", "bytecloud_jwt":
		if c.Value == "" || len(c.Value) > 65536 || strings.ContainsAny(c.Value, "\x00\r\n") {
			return fmt.Errorf("credential value is required and must be a single bounded value")
		}
	case CredentialKindTLSClient:
		if err := validateTLSClientFields(c.Fields); err != nil {
			return err
		}
	default:
		return fmt.Errorf("unsupported credential kind")
	}
	for key, value := range c.Fields {
		if key == "" || len(key) > 128 || len(value) > 65536 || strings.ContainsAny(key+value, "\x00\r\n") {
			return fmt.Errorf("invalid credential field")
		}
	}
	return nil
}

func validateTLSClientFields(fields map[string]string) error {
	cert := strings.TrimSpace(fields[TLSClientFieldClientCert])
	key := strings.TrimSpace(fields[TLSClientFieldClientKey])
	if cert == "" || key == "" {
		return fmt.Errorf("tls_client credential requires client_cert and client_key")
	}
	// ca_cert is optional; when absent the system root pool is used.
	for _, value := range fields {
		if value == "" {
			continue
		}
		if _, err := base64.StdEncoding.DecodeString(value); err != nil {
			return fmt.Errorf("tls_client credential fields must be base64-encoded PEM")
		}
	}
	return nil
}

func ValidateExchange(derived *DerivedCredential, now time.Time) error {
	if derived == nil {
		return nil
	}
	if err := ValidateCredential(derived.Credential); err != nil {
		return err
	}
	if derived.ExpiresAt <= now.Unix() || derived.ExpiresAt > now.Add(24*time.Hour).Unix() ||
		(derived.Credential.ExpiresAt != 0 && derived.Credential.ExpiresAt < derived.ExpiresAt) {
		return fmt.Errorf("derived credential requires a bounded valid expiry")
	}
	return nil
}

func ValidateEndpoint(endpoint string) error {
	parsed, err := url.Parse(endpoint)
	if err != nil || parsed.Host == "" || (parsed.Scheme != "https" && parsed.Scheme != "http") ||
		parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" {
		return fmt.Errorf("backend requires an HTTP endpoint without credentials or query")
	}
	return nil
}
