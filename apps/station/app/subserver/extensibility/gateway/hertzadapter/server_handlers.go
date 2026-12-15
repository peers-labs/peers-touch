package hertzadapter

import (
	coreauth "github.com/peers-labs/peers-touch/station/frame/core/auth"
	hertzauth "github.com/peers-labs/peers-touch/station/frame/core/auth/adapter/hertz"
	"github.com/peers-labs/peers-touch/station/frame/core/server"

	"github.com/peers-labs/peers-touch/station/app/subserver/extensibility/gateway"
)

// NewServerHandlers exposes the D15 plugin gateway as plain frame HTTP
// handlers. This is composition-root mounting, NOT a new Station subserver
// (UEA-D17): the gateway library stays transport-independent and the Station
// mounts these two routes alongside the existing Dashboard/JWT routes.
//
//   - PathIssue is the authenticated delegation mint. It sits behind the same
//     frame RequireJWT middleware as other user-facing Station APIs; the
//     subject it injects is the only identity the issuer trusts.
//   - PathAdjudicate authenticates the short-lived delegated capability token
//     itself (audience=plugin-gateway, gateway signing key). It must NOT be
//     wrapped in the user JWT middleware: plugin backends present the
//     delegated token, never the user's long-lived Station JWT.
func NewServerHandlers(svc *gateway.Service, userJWTProvider coreauth.Provider) []server.Handler {
	h := New(svc, JWTPTIDExtractor)
	h.RoleExtractor = JWTRoleExtractor

	issue := server.NewHertzHandler(
		"plugin-gateway-issue",
		PathIssue,
		server.POST,
		h.Issue,
		hertzauth.RequireJWT(userJWTProvider),
	)
	adjudicate := server.NewHertzHandler(
		"plugin-gateway-adjudicate",
		PathAdjudicate,
		server.POST,
		h.Adjudicate,
	)
	overview := server.NewHertzHandler(
		"plugin-gateway-admin-overview",
		PathOverview,
		server.GET,
		h.Overview,
	)
	plugins := server.NewHertzHandler(
		"plugin-gateway-admin-plugins",
		PathPlugins,
		server.GET,
		h.Plugins,
	)
	revocations := server.NewHertzHandler(
		"plugin-gateway-admin-revocations",
		PathRevocations,
		server.POST,
		h.Revocations,
	)
	install := server.NewHertzHandler(
		"plugin-gateway-admin-plugins-install",
		PathPluginsInstall,
		server.POST,
		h.Install,
	)
	uninstall := server.NewHertzHandler(
		"plugin-gateway-admin-plugins-uninstall",
		PathPluginsUninstall,
		server.POST,
		h.Uninstall,
	)
	hostRegister := server.NewHertzHandler(
		"plugin-gateway-host-register",
		PathHostRegister,
		server.POST,
		h.HostRegister,
		hertzauth.RequireJWT(userJWTProvider),
	)
	return []server.Handler{issue, adjudicate, overview, plugins, install, uninstall, revocations, hostRegister}
}
