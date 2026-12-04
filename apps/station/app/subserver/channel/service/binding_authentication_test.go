package service

import (
	"context"
	"fmt"
	"testing"

	larkcore "github.com/larksuite/oapi-sdk-go/v3/core"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/larkauth"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/secret"
)

type bindingAuthKEK struct{}

func (bindingAuthKEK) KEK() ([]byte, string, error) {
	return []byte("0123456789abcdef0123456789abcdef"), "auth-test", nil
}

func authBindingInput(appID, appSecret string) CreateBindingInput {
	return CreateBindingInput{
		ActorPTID: "actor", PluginID: "lark", ProviderKind: "lark",
		ProviderAppID: appID, AppSecret: appSecret, AgentID: "agent-keep",
		Name: "Research", Description: "Keep this", Enabled: true,
	}
}

func testAssertionProvider(identity string) larkauth.ProviderForApp {
	return func(context.Context, string) (larkcore.ClientAssertionProvider, string, error) {
		return larkauth.TokenProviderFunc(func(context.Context, string) (*larkcore.Token, error) {
			return &larkcore.Token{Value: "test-short-lived-assertion"}, nil
		}), identity, nil
	}
}

func TestBindingAssertionPersistsIdentityWithoutSecretAndSurvivesServiceRestart(t *testing.T) {
	db := automationTestDB(t)
	bindings := NewBindingService(db, nil)
	bindings.SetAssertionProvider(testAssertionProvider("service.psm"))
	input := authBindingInput("cli_assertion", "")
	input.Authentication = larkauth.Assertion
	view, err := bindings.Create(context.Background(), input)
	if err != nil {
		t.Fatal(err)
	}
	var count int64
	db.Model(&persistence.ChannelSecret{}).Count(&count)
	if count != 0 {
		t.Fatal("Assertion must not persist a credential or token")
	}
	if view.Authentication != larkauth.Assertion || view.ServiceIdentity != "service.psm" {
		t.Fatalf("identity: %+v", view)
	}

	restarted := NewBindingService(db, nil)
	restarted.SetAssertionProvider(testAssertionProvider("service.psm"))
	credential, err := restarted.CredentialForBinding(context.Background(), view.ID)
	if err != nil || credential.AppSecret != "" || credential.Credential.Provider == nil {
		t.Fatalf("restart credential: %+v, %v", credential, err)
	}
	restarted.SetAssertionProvider(testAssertionProvider("other.psm"))
	if _, err := restarted.CredentialForBinding(context.Background(), view.ID); err == nil {
		t.Fatal("identity drift must require revalidation")
	}
}

func TestBindingAuthenticationRotationIsAtomicAndKeepsBusinessConfiguration(t *testing.T) {
	db := automationTestDB(t)
	vault := secret.NewService(db, bindingAuthKEK{})
	bindings := NewBindingService(db, vault)
	ctx := context.Background()
	original, err := bindings.Create(ctx, authBindingInput("cli_original", "original-secret"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := bindings.Create(ctx, authBindingInput("cli_conflict", "other-secret")); err != nil {
		t.Fatal(err)
	}
	before, _ := bindings.GetRecord(ctx, original.ID)
	conflictingID, replacement := "cli_conflict", "replacement-secret"
	if _, _, err := bindings.Update(ctx, "actor", original.ID, UpdateInput{ProviderAppID: &conflictingID, AppSecret: &replacement}); err == nil {
		t.Fatal("duplicate application identity must fail")
	}
	credential, err := bindings.CredentialForBinding(ctx, original.ID)
	if err != nil || credential.AppSecret != "original-secret" {
		t.Fatalf("failed replacement changed the credential: %v", err)
	}
	after, _ := bindings.GetRecord(ctx, original.ID)
	if after.CredentialSecretID != before.CredentialSecretID || after.ProviderAppID != before.ProviderAppID {
		t.Fatal("failed rotation changed identity")
	}

	bindings.SetAssertionProvider(testAssertionProvider("service.psm"))
	appID, mode := "cli_new", larkauth.Assertion
	view, rotated, err := bindings.Update(ctx, "actor", original.ID, UpdateInput{ProviderAppID: &appID, Authentication: &mode})
	if err != nil {
		t.Fatal(err)
	}
	if !rotated || view.Authentication != mode || view.ProviderAppID != appID {
		t.Fatalf("rotation: %+v", view)
	}
	if view.AgentID != original.AgentID || view.Name != original.Name || view.Description != original.Description || view.IsDefault != original.IsDefault || view.AccessMode != original.AccessMode {
		t.Fatal("application replacement must preserve business settings")
	}
	if _, err := vault.Get(ctx, "actor", secret.PurposeChannel, before.CredentialSecretID); err == nil {
		t.Fatal("replaced Secret was not removed")
	}
	mode, replacement = larkauth.Secret, "new-secret"
	view, _, err = bindings.Update(ctx, "actor", original.ID, UpdateInput{Authentication: &mode, AppSecret: &replacement})
	if err != nil || view.ServiceIdentity != "" {
		t.Fatalf("switch back: %v", err)
	}
	credential, err = bindings.CredentialForBinding(ctx, original.ID)
	if err != nil || credential.AppSecret != replacement {
		t.Fatal("Secret rotation did not become effective")
	}
	var count int64
	db.Model(&persistence.ChannelSecret{}).Count(&count)
	if count != 2 {
		t.Fatalf("orphan credentials after rotations: %d", count)
	}
}

func TestBindingInvalidAuthenticationDoesNotModifyCredentials(t *testing.T) {
	db := automationTestDB(t)
	vault := secret.NewService(db, bindingAuthKEK{})
	bindings := NewBindingService(db, vault)
	ctx := context.Background()
	view, err := bindings.Create(ctx, authBindingInput("cli_original", "original"))
	if err != nil {
		t.Fatal(err)
	}
	replacement, invalid := "replace", model.ChannelAppAuthentication(99)
	if _, _, err := bindings.Update(ctx, "actor", view.ID, UpdateInput{Authentication: &invalid, AppSecret: &replacement}); err == nil {
		t.Fatal("unknown authentication must fail")
	}
	bindings.SetAssertionProvider(func(context.Context, string) (larkcore.ClientAssertionProvider, string, error) {
		return nil, "", fmt.Errorf("identity unavailable")
	})
	mode := larkauth.Assertion
	if _, _, err := bindings.Update(ctx, "actor", view.ID, UpdateInput{Authentication: &mode}); err == nil {
		t.Fatal("missing identity must fail")
	}
	credential, err := bindings.CredentialForBinding(ctx, view.ID)
	if err != nil || credential.AppSecret != "original" {
		t.Fatal("rejected changes must preserve the original credential")
	}
	var count int64
	db.Model(&persistence.ChannelSecret{}).Count(&count)
	if count != 1 {
		t.Fatal("invalid mutations left a credential")
	}
}
