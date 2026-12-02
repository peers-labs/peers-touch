package oauth

import (
	"context"
	"os"
	"strings"

	"github.com/peers-labs/peers-touch/station/frame/core/config"
	"github.com/peers-labs/peers-touch/station/frame/core/option"
	"github.com/peers-labs/peers-touch/station/frame/core/plugin"
	"github.com/peers-labs/peers-touch/station/frame/core/server"
	"github.com/peers-labs/peers-touch/station/frame/touch/accessgate"
)

type providerEnvironmentConfig struct {
	ID           string `pconf:"id" json:"id"`
	Name         string `pconf:"name" json:"name"`
	AuthorizeURL string `pconf:"authorize-url" json:"authorize-url"`
	TokenURL     string `pconf:"token-url" json:"token-url"`
	UserinfoURL  string `pconf:"userinfo-url" json:"userinfo-url"`
	Default      bool   `pconf:"default" json:"default"`
}

type providerConfig struct {
	ID             string                      `pconf:"id" json:"id"`
	Name           string                      `pconf:"name" json:"name"`
	Description    string                      `pconf:"description" json:"description"`
	Icon           string                      `pconf:"icon" json:"icon"`
	Color          string                      `pconf:"color" json:"color"`
	Category       string                      `pconf:"category" json:"category"`
	Enabled        bool                        `pconf:"enabled" json:"enabled"`
	Status         string                      `pconf:"status" json:"status"`
	HasCredentials bool                        `pconf:"has-credentials" json:"has-credentials"`
	CallbackURL    string                      `pconf:"callback-url" json:"callback-url"`
	Environments   []providerEnvironmentConfig `pconf:"environments" json:"environments"`
}

var oauthOptions struct {
	Peers struct {
		Node struct {
			Server struct {
				Subserver struct {
					OAuth struct {
						Enabled   bool             `pconf:"enabled"`
						Providers []providerConfig `pconf:"providers"`
					} `pconf:"oauth"`
				} `pconf:"subserver"`
			} `pconf:"server"`
		} `pconf:"node"`
	} `pconf:"peers"`
}

type oauthPlugin struct{}

func (p *oauthPlugin) Name() string                               { return "oauth" }
func (p *oauthPlugin) Options() []option.Option                   { return nil }
func (p *oauthPlugin) Enabled() bool                              { return oauthOptions.Peers.Node.Server.Subserver.OAuth.Enabled }
func (p *oauthPlugin) New(opts ...option.Option) server.Subserver { return NewOAuthSubServer(opts...) }

func init() {
	config.RegisterOptions(&oauthOptions)
	plugin.SubserverPlugins["oauth"] = &oauthPlugin{}
	accessgate.RegisterOAuthAvailability(configuredOAuthProviderAvailable)
}

// configuredOAuthProviderAvailable includes both direct provider credentials
// and the configured broker assertion verifier used by Desktop sign-in.
func configuredOAuthProviderAvailable(_ context.Context) bool {
	config := oauthOptions.Peers.Node.Server.Subserver.OAuth
	if !config.Enabled {
		return false
	}
	if strings.TrimSpace(os.Getenv("PEERS_OAUTH_BRIDGE_SECRET")) != "" {
		for _, provider := range config.Providers {
			id := strings.ToLower(strings.TrimSpace(provider.ID))
			if provider.Enabled && provider.Status == "active" &&
				(id == "github" || id == "google") {
				return true
			}
		}
	}
	return runtimeCredentialsAvailable()
}
