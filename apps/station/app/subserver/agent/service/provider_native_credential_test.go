package service

import (
	"testing"
	"time"

	providerv1 "github.com/peers-labs/peers-touch/packages/sdk/go/provider/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
)

func TestNativeCredentialMappingKeepsSourceKindAndExpiry(t *testing.T) {
	catalog.RestoreForTesting()
	for _, scenario := range []struct {
		adapter, kind, key string
	}{
		{"codex-cli", "api_key", "CODEX_API_KEY"},
		{"cursor-cli", "api_key", "CURSOR_API_KEY"},
		{"claude-cli", "api_key", "ANTHROPIC_API_KEY"},
		{"claude-cli", "bearer", "ANTHROPIC_AUTH_TOKEN"},
	} {
		source := &providerv1.Credential{Kind: scenario.kind, Value: "original-source"}
		env, err := cliCredentialEnvironment(catalog.Find(scenario.adapter), source)
		if err != nil || len(env) != 1 || env[scenario.key] != source.Value || source.Kind != scenario.kind {
			t.Fatalf("typed native projection %s/%s: %v", scenario.adapter, scenario.kind, err)
		}
	}
	for _, kind := range []string{"bearer", "bytecloud_jwt"} {
		env, err := cliCredentialEnvironment(catalog.Find("codex-cli"),
			&providerv1.Credential{Kind: kind, Value: "not-an-api-key"})
		if err == nil || env != nil {
			t.Fatal("unsupported source was treated as an API key")
		}
	}
	env, err := cliCredentialEnvironment(catalog.Find("claude-cli"),
		&providerv1.Credential{Kind: "bearer", Value: "expired", ExpiresAt: time.Now().Add(-time.Minute).Unix()})
	if err == nil || env != nil {
		t.Fatal("expired source entered the native process")
	}
	plugin := &catalog.CatalogProvider{Protocol: "plugin:native-test"}
	env, err = cliCredentialEnvironment(plugin, &providerv1.Credential{
		Kind: "bytecloud_jwt", Value: "typed-wire-only", Fields: map[string]string{"region": "cn"},
	})
	if err != nil || env != nil {
		t.Fatal("Runtime plugin credential was flattened instead of retained on the wire")
	}
	first := catalog.Find("claude-cli")
	first.CredentialEnvironment["bearer"] = "foreign-key"
	if catalog.Find("claude-cli").CredentialEnvironment["bearer"] != "ANTHROPIC_AUTH_TOKEN" {
		t.Fatal("catalog reader changed authoritative credential mapping")
	}
}
