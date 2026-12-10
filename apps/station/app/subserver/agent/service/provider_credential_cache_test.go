package service

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	sdk "github.com/peers-labs/peers-touch/packages/sdk/go/provider/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/secret"
	"google.golang.org/protobuf/proto"
)

func TestProviderCredentialTypedSourceAndDerivedCustody(t *testing.T) {
	defer setupTestCatalog()()
	db := openAdmissionTestDB(t, "typed_credential_custody")
	ctx := context.Background()
	config := NewProviderConfigService()
	record, err := config.Create(ctx, ProviderCreateRequest{Scope: ProviderScopeStation, ProviderID: "typed-http",
		Protocol: "openai", BaseURL: "https://models.example"})
	if err != nil {
		t.Fatal(err)
	}
	credentials := NewCredentialConfigService()
	source := &sdk.Credential{Kind: "bytecloud_jwt", Value: "approved-user-jwt",
		Fields: map[string]string{"audience": "source-connection"}}
	status, err := credentials.Set(ctx, CredentialSetRequest{Scope: ProviderScopeStation, ProviderID: record.Name, Credential: source})
	if err != nil || status.Kind != "bytecloud_jwt" {
		t.Fatalf("typed credential set: %v", err)
	}
	record, err = config.GetOwned(ctx, StationProviderOwner(), record.Name)
	if err != nil {
		t.Fatal(err)
	}
	revision := record.Version
	exchange := &sdk.DerivedCredential{Credential: &sdk.Credential{Kind: "bearer", Value: "derived-access-key"},
		ExpiresAt: time.Now().Add(time.Minute).Unix()}
	if err := publishProviderExchange(ctx, record, "", exchange); err != nil {
		t.Fatal(err)
	}
	var stored persistence.AgentProvider
	if err := db.First(&stored, "id = ?", record.ID).Error; err != nil {
		t.Fatal(err)
	}
	state, err := providerCredentialState(&stored)
	if err != nil || state.Source.Kind != source.Kind || state.Source.Value != source.Value ||
		matchingDerivedCredential(state, &stored, "") == nil || stored.Version != revision {
		t.Fatalf("derived cache replaced source or revision: %v", err)
	}
	if strings.Contains(stored.KeyVaults, source.Value) || strings.Contains(stored.KeyVaults, exchange.Credential.Value) {
		t.Fatal("secret escaped encrypted custody")
	}
	pool, err := credentials.StatusOwned(ctx, StationProviderOwner(), record.Name)
	if err != nil || pool.Version != status.Version || pool.Kind != source.Kind {
		t.Fatal("refresh changed authoritative credential metadata")
	}
	renamed := stored
	renamed.Name = "another-connection"
	if _, err := providerCredentialState(&renamed); err == nil {
		t.Fatal("logical resource identity not authenticated")
	}
	changedEndpoint := stored
	changedEndpoint.BaseURL = "https://other.example"
	if matchingDerivedCredential(state, &changedEndpoint, "") != nil ||
		matchingDerivedCredential(state, &stored, "another-plugin-version") != nil {
		t.Fatal("derived credential crossed endpoint or adapter version")
	}
	expired := proto.Clone(state.Derived[0].Derived).(*sdk.DerivedCredential)
	expired.ExpiresAt = time.Now().Add(-time.Second).Unix()
	state.Derived[0].Derived = expired
	if matchingDerivedCredential(state, &stored, "") != nil {
		t.Fatal("expired cache reused")
	}
	state.Derived[0].Derived = nil
	if matchingDerivedCredential(state, &stored, "") != nil {
		t.Fatal("empty cache entry reused")
	}
	if _, err := credentials.Set(ctx, CredentialSetRequest{Scope: ProviderScopeStation, ProviderID: record.Name,
		Credential: &sdk.Credential{Kind: "bytecloud_jwt", Value: "replacement-user-jwt"}}); err != nil {
		t.Fatal(err)
	}
	if err := publishProviderExchange(ctx, record, "", exchange); err == nil {
		t.Fatal("late exchange published against replacement credential")
	}
	fresh, err := config.GetOwned(ctx, StationProviderOwner(), record.Name)
	if err != nil {
		t.Fatal(err)
	}
	state, err = providerCredentialState(fresh)
	if err != nil || state.Source.Value != "replacement-user-jwt" || len(state.Derived) != 0 {
		t.Fatal("replacement retained old cache")
	}
	if err := db.Delete(fresh).Error; err != nil {
		t.Fatal(err)
	}
	if err := publishProviderExchange(ctx, fresh, "", exchange); err == nil {
		t.Fatal("deleted source accepted an exchange")
	}
}

func TestProviderCredentialEncryptedPlaintextMigration(t *testing.T) {
	defer setupTestCatalog()()
	db := openAdmissionTestDB(t, "typed_credential_migration")
	record := persistence.AgentProvider{ID: "legacy-record", Name: "legacy-provider",
		Scope: ProviderScopeStation, Enabled: true, Version: 1}
	envelope, err := secret.Seal(secret.NewEnvKEKProvider(), "", secret.PurposeAgentRuntime,
		ProviderScopeStation+":"+record.ID, []byte("old-encrypted-api-key"))
	if err != nil {
		t.Fatal(err)
	}
	body, err := json.Marshal(providerSecretEnvelope{SealedCredential: &envelope})
	if err != nil {
		t.Fatal(err)
	}
	record.KeyVaults = string(body)
	if err := db.Create(&record).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := providerCredentialState(&record); err == nil {
		t.Fatal("dispatch accepted unmigrated envelope")
	}
	if err := NewCredentialConfigService().MigrateSecrets(context.Background()); err != nil {
		t.Fatal(err)
	}
	var migrated persistence.AgentProvider
	if err := db.First(&migrated, "id = ?", record.ID).Error; err != nil {
		t.Fatal(err)
	}
	key, err := providerCredentialAPIKey(&migrated)
	if err != nil || key != "old-encrypted-api-key" || migrated.Version != record.Version+1 {
		t.Fatalf("migration lost source: %v", err)
	}
	if err := NewCredentialConfigService().MigrateSecrets(context.Background()); err != nil {
		t.Fatal(err)
	}
	if err := db.First(&migrated, "id = ?", record.ID).Error; err != nil || migrated.Version != 2 {
		t.Fatal("migration is not idempotent")
	}
}

func TestProviderCredentialExpiredWrapsSentinel(t *testing.T) {
	t.Setenv("PT_SECRET_KEK", strings.Repeat("a", 64))
	record := &persistence.AgentProvider{ID: "expired-record", Name: "expired-provider",
		Scope: ProviderScopeStation, Enabled: true, Version: 1}
	vault, err := sealProviderCredentialState(record, &sdk.CredentialState{
		Source: &sdk.Credential{Kind: "bearer", Value: "sk-expired", ExpiresAt: time.Now().Add(-time.Hour).Unix()},
	})
	if err != nil {
		t.Fatalf("seal expired credential: %v", err)
	}
	record.KeyVaults = vault
	if _, err := providerCredentialState(record); !errors.Is(err, ErrProviderCredentialExpired) {
		t.Fatalf("expected ErrProviderCredentialExpired, got %v", err)
	}
}
