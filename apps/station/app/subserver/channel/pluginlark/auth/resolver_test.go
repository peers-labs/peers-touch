package auth

import (
	"context"
	"testing"

	larkcore "github.com/larksuite/oapi-sdk-go/v3/core"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/model"
)

func TestPolicySelectionSurvivesUnavailableIdentity(t *testing.T) {
	resolver := &Resolver{}
	request := &model.ResolveChannelAuthenticationRequest{
		AppId: "cli_policy", ConfigurationOnly: true, AutoAuthentication: true,
		AppAuthMethods: []string{"private_key_jwt"},
	}
	c, _, err := resolver.Resolve(context.Background(), request)
	if err != nil || c.Mode != Assertion {
		t.Fatalf("selection lost before identity recovery: %+v %v", c, err)
	}
	request.AutoAuthentication = false
	request.ConfigurationOnly = false
	request.Authentication = c.Mode
	if _, _, err := resolver.Resolve(context.Background(), request); err == nil {
		t.Fatal("unavailable identity accepted")
	}
	request.AutoAuthentication, request.ConfigurationOnly = true, true
	request.AppAuthMethods = append(request.AppAuthMethods, "client_secret_basic")
	c, _, err = resolver.Resolve(context.Background(), request)
	if err != nil || c.Mode != Secret {
		t.Fatal("nonexclusive policy must retain public Secret authentication")
	}
}

func TestIdentityDriftAndSecretIsolation(t *testing.T) {
	ctx := context.Background()
	identity := "service/CN/ByteDance"
	resolver := &Resolver{Provider: func(context.Context, string) (larkcore.ClientAssertionProvider, string, error) {
		return TokenProviderFunc(func(context.Context, string) (*larkcore.Token, error) {
			return &larkcore.Token{Value: "short-lived"}, nil
		}), identity, nil
	}}
	req := &model.ResolveChannelAuthenticationRequest{AppId: "cli", Authentication: Assertion, ServiceIdentity: identity}
	if _, _, err := resolver.Resolve(ctx, req); err != nil {
		t.Fatal(err)
	}
	identity = "service/EU-TTP/ByteDance"
	if _, _, err := resolver.Resolve(ctx, req); err == nil {
		t.Fatal("changed trust domain accepted the persisted identity")
	}
	req.AppSecret = "secret"
	if _, _, err := resolver.Resolve(ctx, req); err == nil {
		t.Fatal("Assertion must not carry Secret")
	}
	public := &Resolver{}
	req.Authentication = Secret
	if c, _, err := public.Resolve(ctx, req); err != nil || c.Provider != nil {
		t.Fatal("public Secret must not require a runtime identity")
	}
}
