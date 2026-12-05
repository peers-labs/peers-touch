// Package auth owns Lark application credentials inside the plugin backend.
package auth

import (
	"context"
	"fmt"
	"strings"

	lark "github.com/larksuite/oapi-sdk-go/v3"
	larkcore "github.com/larksuite/oapi-sdk-go/v3/core"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/model"
)

const (
	Secret    = model.ChannelAppAuthentication_CHANNEL_APP_AUTHENTICATION_APP_SECRET
	Assertion = model.ChannelAppAuthentication_CHANNEL_APP_AUTHENTICATION_CLIENT_ASSERTION
)

func Normalize(mode model.ChannelAppAuthentication) (model.ChannelAppAuthentication, error) {
	switch mode {
	case model.ChannelAppAuthentication_CHANNEL_APP_AUTHENTICATION_UNSPECIFIED, Secret:
		return Secret, nil
	case Assertion:
		return Assertion, nil
	default:
		return 0, fmt.Errorf("unsupported Lark authentication mode")
	}
}

type Credential struct {
	AppID     string
	AppSecret string
	Mode      model.ChannelAppAuthentication
	Provider  larkcore.ClientAssertionProvider
}

func (c Credential) Client(domain string) *lark.Client {
	options := []lark.ClientOptionFunc{lark.WithLogLevel(larkcore.LogLevelError)}
	if domain != "" {
		base := strings.TrimRight(domain, "/")
		options = append(options, lark.WithOpenBaseUrl(base))
		// Official API domains resolve to their accounts domain in the SDK.
		// A custom endpoint must explicitly supply its OAuth endpoint too.
		if _, err := larkcore.ResolveOAuthBaseUrl(&larkcore.Config{BaseUrl: base}); err != nil {
			options = append(options, lark.WithOAuthBaseUrl(base))
		}
	}
	if c.Mode == Assertion {
		options = append(options, lark.WithClientAssertionProvider(c.Provider))
	}
	return lark.NewClient(c.AppID, c.AppSecret, options...)
}

// ProviderForApp resolves the plugin's configured identity. Clients cannot choose
// the executable, PSM, region or runtime environment.
type ProviderForApp func(context.Context, string) (larkcore.ClientAssertionProvider, string, error)

type TokenProviderFunc func(context.Context, string) (*larkcore.Token, error)

func (f TokenProviderFunc) RetrieveToken(ctx context.Context, aud string) (*larkcore.Token, error) {
	return f(ctx, aud)
}
