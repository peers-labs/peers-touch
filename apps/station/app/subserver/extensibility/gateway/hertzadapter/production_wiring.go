package hertzadapter

import (
	"os"

	coreauth "github.com/peers-labs/peers-touch/station/frame/core/auth"
	"github.com/peers-labs/peers-touch/station/frame/core/server"

	"github.com/peers-labs/peers-touch/station/app/subserver/extensibility/gateway"
)

// ProductionServerHandlers builds the D15 gateway frame handlers from process
// environment. The gateway is an optional, incrementally delivered surface
// (UEA-D18):
//
//   - With no PEERS_PLUGIN_GATEWAY_KEY configured it is disabled and reports
//     enabled=false so Station boots exactly as before.
//   - With a present but invalid key it returns an error; the composition root
//     logs it and skips mounting rather than silently running an open gateway.
//
// The catalog/revocation/audit/quota defaults are the hermetic in-process
// implementations from gateway.ProductionConfig. Durable/clustered backing is
// supplied by deploying NewService with custom stores (the interfaces are the
// extension seam); this phase does not add a Station subserver or schema.
func ProductionServerHandlers() (handlers []server.Handler, enabled bool, err error) {
	if os.Getenv(gateway.EnvGatewayKey) == "" {
		return nil, false, nil
	}
	cfg, err := gateway.ConfigFromEnv()
	if err != nil {
		return nil, false, err
	}
	svc, err := cfg.NewService()
	if err != nil {
		return nil, false, err
	}
	// Resolve the frame JWT provider from the loaded auth configuration. The
	// secret is injected by the profile/deployment environment and is required
	// for the rest of Station's authenticated API anyway.
	authCfg := coreauth.Get()
	provider := coreauth.NewJWTProvider(authCfg.Secret, authCfg.AccessTTL)
	return NewServerHandlers(svc, provider), true, nil
}
