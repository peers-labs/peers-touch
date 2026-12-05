package auth

import (
	"context"
	"fmt"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/channel/model"
)

// Resolver is shared by validation, setup and messaging in one plugin process.
type Resolver struct {
	Provider ProviderForApp
}

func (r *Resolver) Resolve(ctx context.Context, request *model.ResolveChannelAuthenticationRequest) (Credential, string, error) {
	mode, err := Normalize(request.GetAuthentication())
	if err != nil {
		return Credential{}, "", err
	}
	if request.GetAutoAuthentication() {
		methods := request.GetAppAuthMethods()
		if len(methods) == 0 {
			return Credential{}, "", fmt.Errorf("application authentication policy is missing")
		}
		mode = Secret
		if len(methods) == 1 && methods[0] == "private_key_jwt" {
			mode = Assertion
		}
	}
	c := Credential{AppID: strings.TrimSpace(request.GetAppId()), AppSecret: strings.TrimSpace(request.GetAppSecret()), Mode: mode}
	if !request.GetConfigurationOnly() && c.AppID == "" {
		return c, "", fmt.Errorf("App ID is required")
	}
	// Policy selection precedes credential retrieval. Persist this selection
	// on the existing setup job even when its runtime identity is unavailable.
	if request.GetAutoAuthentication() && request.GetConfigurationOnly() {
		return c, "", nil
	}
	if mode == Secret {
		if !request.GetConfigurationOnly() && c.AppSecret == "" {
			return c, "", fmt.Errorf("App Secret is required for the selected authentication")
		}
		return c, "", nil
	}
	if c.AppSecret != "" {
		return c, "", fmt.Errorf("Client Assertion does not accept App Secret")
	}
	if r == nil || r.Provider == nil {
		return c, "", fmt.Errorf("the Lark plugin has no Client Assertion provider; install the TSP plugin and configure its service binding and runtime identity")
	}
	provider, identity, err := r.Provider(ctx, c.AppID)
	if err != nil {
		return c, "", err
	}
	if provider == nil || identity == "" {
		return c, "", fmt.Errorf("the Lark plugin runtime identity is unavailable")
	}
	if expected := request.GetServiceIdentity(); expected != "" && expected != identity {
		return c, "", fmt.Errorf("the Lark plugin service identity changed; validate this connection again")
	}
	c.Provider = provider
	return c, identity, nil
}
