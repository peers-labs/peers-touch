package service

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	providerv1 "github.com/peers-labs/peers-touch/packages/sdk/go/provider/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	providercli "github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/secret"
	"google.golang.org/protobuf/encoding/protojson"
)

func cliCredentialEnvironment(provider *catalog.CatalogProvider, credential *providerv1.Credential) (map[string]string, error) {
	if credential == nil {
		return nil, nil
	}
	if err := providerv1.ValidateCredential(credential); err != nil {
		return nil, err
	}
	if credential.ExpiresAt != 0 && credential.ExpiresAt <= time.Now().Unix() {
		return nil, fmt.Errorf("native credential has expired")
	}
	// Installed Runtime adapters receive the typed source on their wire.
	if provider != nil && strings.HasPrefix(provider.Protocol, "plugin:") {
		return nil, nil
	}
	if provider == nil || provider.CredentialEnvironment[credential.Kind] == "" {
		return nil, fmt.Errorf("native adapter does not support credential kind %q", credential.Kind)
	}
	return map[string]string{provider.CredentialEnvironment[credential.Kind]: credential.Value}, nil
}

type providerSecretEnvelope struct {
	SealedCredential    *secret.Envelope `json:"sealed_credential"`
	SealedNativeAccount *secret.Envelope `json:"sealed_native_account,omitempty"`
	ResourceName        string           `json:"resource_name,omitempty"`
}

// The scope is bound as part of the resource ID. The actor slot remains empty
// for Station ownership; no invented PTID is used.
func sealProviderCredential(provider *persistence.AgentProvider, apiKey string) (string, error) {
	return sealProviderCredentialState(provider, &providerv1.CredentialState{
		Source: &providerv1.Credential{Kind: "api_key", Value: apiKey},
	})
}

func sealProviderCredentialState(provider *persistence.AgentProvider, state *providerv1.CredentialState) (string, error) {
	owner := providerOwner(provider)
	if err := owner.Validate(); err != nil {
		return "", err
	}
	if provider.ID == "" || provider.Name == "" || state == nil {
		return "", fmt.Errorf("credential resource identity is required")
	}
	if err := providerv1.ValidateCredential(state.Source); err != nil {
		return "", err
	}
	body, err := protojson.Marshal(state)
	if err != nil {
		return "", err
	}
	envelope, err := secret.Seal(secret.NewEnvKEKProvider(), owner.ActorPTID,
		secret.PurposeAgentRuntime, owner.Scope+":"+provider.ID+":"+provider.Name, body)
	if err != nil {
		return "", fmt.Errorf("provider credential cannot be sealed: %w", err)
	}
	encoded, err := json.Marshal(providerSecretEnvelope{SealedCredential: &envelope, ResourceName: provider.Name})
	return string(encoded), err
}

func ProviderCredentialConfigured(provider *persistence.AgentProvider) bool {
	if provider == nil {
		return false
	}
	var stored providerSecretEnvelope
	return json.Unmarshal([]byte(provider.KeyVaults), &stored) == nil &&
		((stored.SealedCredential != nil && len(stored.SealedCredential.Ciphertext) > 0) ||
			(stored.SealedNativeAccount != nil && len(stored.SealedNativeAccount.Ciphertext) > 0))
}

func providerCredentialAPIKey(provider *persistence.AgentProvider) (string, error) {
	state, err := providerCredentialState(provider)
	if err != nil || state.Source == nil {
		return "", err
	}
	if state.Source.Kind != "api_key" && state.Source.Kind != "bearer" {
		return "", fmt.Errorf("this adapter requires an API key or bearer credential")
	}
	return state.Source.Value, nil
}

func providerCredentialReady(provider *persistence.AgentProvider) bool {
	if provider == nil {
		return false
	}
	state, err := providerCredentialState(provider)
	if err != nil || state.Source == nil {
		return false
	}
	if strings.HasPrefix(provider.Protocol, "plugin:") {
		return true
	}
	return state.Source.Kind == "api_key" || state.Source.Kind == "bearer" ||
		state.Source.Kind == providerv1.CredentialKindTLSClient
}

// ErrProviderCredentialExpired marks a stored source credential whose expiry
// has passed. Transports map it to an actionable rejection (HTTP 401 plus a
// localized key) instead of collapsing it into an opaque internal failure.
var ErrProviderCredentialExpired = errors.New("provider credential expired")

func providerCredentialState(provider *persistence.AgentProvider) (*providerv1.CredentialState, error) {
	state := &providerv1.CredentialState{}
	if strings.TrimSpace(provider.KeyVaults) == "" {
		return state, nil
	}
	var stored providerSecretEnvelope
	if json.Unmarshal([]byte(provider.KeyVaults), &stored) == nil &&
		stored.SealedNativeAccount != nil && stored.SealedCredential == nil {
		return state, nil
	}
	plaintext, legacy, err := openProviderCredentialPlaintext(provider)
	if err != nil {
		return nil, err
	}
	if legacy || protojson.Unmarshal(plaintext, state) != nil {
		return nil, fmt.Errorf("provider credential requires at-rest migration")
	}
	if err := providerv1.ValidateCredential(state.Source); err != nil {
		return nil, err
	}
	if state.Source.ExpiresAt != 0 && state.Source.ExpiresAt <= time.Now().Unix() {
		return nil, fmt.Errorf("provider source credential expired: %w", ErrProviderCredentialExpired)
	}
	return state, nil
}

func nativeAccountFiles(account *model.NativeAccount) []providercli.NativeAccountFile {
	files := make([]providercli.NativeAccountFile, 0, len(account.GetFiles()))
	for _, file := range account.GetFiles() {
		files = append(files, providercli.NativeAccountFile{Path: file.GetPath(), Content: file.GetContent()})
	}
	return files
}

func providerNativeAccountPaths(provider *persistence.AgentProvider) []string {
	if provider == nil {
		return nil
	}
	if strings.HasPrefix(provider.Protocol, "plugin:") {
		adapter, ok := runtimeAdapters.resolve(provider.Protocol)
		if !ok || adapter.descriptor.GetPluginId() != provider.CLIAdapterID {
			return nil
		}
		return append([]string(nil), adapter.descriptor.GetNativeAccountPaths()...)
	}
	return providercli.NativeAccountPaths(provider.CLIAdapterID)
}

func providerNativeAccountRequired(provider *persistence.AgentProvider) bool {
	if strings.HasPrefix(provider.Protocol, "plugin:") {
		adapter, ok := runtimeAdapters.resolve(provider.Protocol)
		return ok && adapter.descriptor.GetNativeAccountRequired()
	}
	return providercli.NativeAccountRequired(provider.CLIAdapterID)
}

func validateProviderNativeAccount(provider *persistence.AgentProvider, account *model.NativeAccount) error {
	if provider == nil || provider.RuntimeKind != providerRuntimeCLI || account == nil ||
		account.RecordId != provider.ID || account.AdapterId != provider.CLIAdapterID || provider.LegacyBackendProviderID != "" {
		return fmt.Errorf("native account must belong to the original native executor")
	}
	config, err := readProviderRuntimeConfig(providerCatalog(provider), provider)
	if err != nil || account.TargetId != config.GetTargetId() {
		return fmt.Errorf("native account belongs to a different execution target")
	}
	if account.ExpiresAt < 0 || (account.ExpiresAt != 0 && account.ExpiresAt <= time.Now().Unix()) {
		return fmt.Errorf("native account has expired")
	}
	return providercli.ValidateNativeAccountFiles(providerNativeAccountPaths(provider), nativeAccountFiles(account))
}

func sealProviderNativeAccount(provider *persistence.AgentProvider, account *model.NativeAccount) (string, error) {
	if err := validateProviderNativeAccount(provider, account); err != nil {
		return "", err
	}
	body, err := protojson.Marshal(account)
	if err != nil {
		return "", err
	}
	owner := providerOwner(provider)
	envelope, err := secret.Seal(secret.NewEnvKEKProvider(), owner.ActorPTID,
		secret.PurposeAgentRuntime, owner.Scope+":"+provider.ID+":"+provider.Name+":native-account", body)
	if err != nil {
		return "", fmt.Errorf("native account cannot be sealed")
	}
	encoded, err := json.Marshal(providerSecretEnvelope{ResourceName: provider.Name, SealedNativeAccount: &envelope})
	return string(encoded), err
}

func providerNativeAccount(provider *persistence.AgentProvider) (*model.NativeAccount, error) {
	if provider == nil {
		return nil, fmt.Errorf("native account resource is unavailable")
	}
	var stored providerSecretEnvelope
	if json.Unmarshal([]byte(provider.KeyVaults), &stored) != nil || stored.SealedNativeAccount == nil {
		return nil, nil
	}
	owner := providerOwner(provider)
	if owner.Validate() != nil || stored.ResourceName != provider.Name {
		return nil, fmt.Errorf("native account belongs to another resource")
	}
	body, err := secret.Open(secret.NewEnvKEKProvider(), owner.ActorPTID,
		secret.PurposeAgentRuntime, owner.Scope+":"+provider.ID+":"+provider.Name+":native-account", *stored.SealedNativeAccount)
	if err != nil {
		return nil, fmt.Errorf("native account cannot be opened")
	}
	account := &model.NativeAccount{}
	if protojson.Unmarshal(body, account) != nil {
		return nil, fmt.Errorf("native account is invalid")
	}
	if err := validateProviderNativeAccount(provider, account); err != nil {
		return nil, err
	}
	return account, nil
}

func nativeAccountReadiness(provider *persistence.AgentProvider, cp *catalog.CatalogProvider) string {
	account, err := providerNativeAccount(provider)
	if err != nil {
		return "native_account_invalid"
	}
	if account != nil {
		return ""
	}
	if strings.HasPrefix(provider.Protocol, "plugin:") && providerNativeAccountRequired(provider) {
		return "native_login_required"
	}
	state, credentialErr := providerCredentialState(provider)
	if credentialErr != nil {
		return "native_credential_invalid"
	}
	if state.Source != nil {
		if _, err := cliCredentialEnvironment(cp, state.Source); err != nil {
			return "native_credential_unsupported"
		}
		return ""
	}
	if providerNativeAccountRequired(provider) {
		return "native_login_required"
	}
	if cp != nil && (cp.ShowAPIKey == nil || *cp.ShowAPIKey) && !providerCredentialReady(provider) {
		return "credential_missing"
	}
	return ""
}

func openProviderCredentialPlaintext(provider *persistence.AgentProvider) ([]byte, bool, error) {
	owner := providerOwner(provider)
	if err := owner.Validate(); err != nil {
		return nil, false, err
	}
	var stored providerSecretEnvelope
	if err := json.Unmarshal([]byte(provider.KeyVaults), &stored); err != nil || stored.SealedCredential == nil {
		return nil, false, fmt.Errorf("provider credential is not an encrypted envelope")
	}
	resource := owner.Scope + ":" + provider.ID
	legacy := stored.ResourceName == ""
	if !legacy {
		if stored.ResourceName != provider.Name {
			return nil, false, fmt.Errorf("provider credential belongs to another resource")
		}
		resource += ":" + provider.Name
	}
	plaintext, err := secret.Open(secret.NewEnvKEKProvider(), owner.ActorPTID,
		secret.PurposeAgentRuntime, resource, *stored.SealedCredential)
	if err != nil {
		return nil, false, fmt.Errorf("provider credential is unavailable: %w", err)
	}
	return plaintext, legacy, nil
}

// Legacy decoding is confined to the at-rest migration, never dispatch.
func legacyProviderAPIKey(raw string) string {
	if decoded, err := base64.StdEncoding.DecodeString(raw); err == nil {
		raw = string(decoded)
	}
	var values map[string]string
	if json.Unmarshal([]byte(raw), &values) != nil {
		return ""
	}
	for _, key := range []string{"api_key", "key", "token"} {
		if value := strings.TrimSpace(values[key]); value != "" {
			return value
		}
	}
	return ""
}
