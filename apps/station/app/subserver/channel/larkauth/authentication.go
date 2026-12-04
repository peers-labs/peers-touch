// Package larkauth holds the application authentication contract shared by
// Station, provisioning and the Lark plugin. It never stores short-lived tokens.
package larkauth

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
		options = append(options, lark.WithOpenBaseUrl(strings.TrimRight(domain, "/")))
		options = append(options, lark.WithOAuthBaseUrl(strings.TrimRight(domain, "/")))
	}
	if c.Mode == Assertion {
		options = append(options, lark.WithClientAssertionProvider(c.Provider))
	}
	return lark.NewClient(c.AppID, c.AppSecret, options...)
}

// ProviderForApp resolves Station's configured identity. Clients cannot choose
// the executable, PSM, region or runtime environment.
type ProviderForApp func(context.Context, string) (larkcore.ClientAssertionProvider, string, error)

type TokenProviderFunc func(context.Context, string) (*larkcore.Token, error)

func (f TokenProviderFunc) RetrieveToken(ctx context.Context, aud string) (*larkcore.Token, error) {
	return f(ctx, aud)
}
