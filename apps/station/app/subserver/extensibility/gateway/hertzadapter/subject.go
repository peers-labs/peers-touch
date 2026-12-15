package hertzadapter

import (
	"github.com/cloudwego/hertz/pkg/app"
	"github.com/cloudwego/hertz/pkg/route"

	"github.com/peers-labs/peers-touch/station/app/subserver/extensibility/gateway"
	hertzauth "github.com/peers-labs/peers-touch/station/frame/core/auth/adapter/hertz"
)

// JWTPTIDExtractor reads the authenticated subject injected by the frame
// RequireJWT wrapper (context key auth_subject) and returns its stable id
// (the actor PTID). It returns "" for unauthenticated requests so the handler
// fails closed with 401.
func JWTPTIDExtractor(c *app.RequestContext) string {
	subject := hertzauth.GetSubject(c)
	if subject == nil {
		return ""
	}
	return subject.ID
}

// JWTRoleExtractor derives the Station role from the verified JWT subject
// attributes. The durable PTID->role RoleResolver remains the authoritative
// source for adjudication; this only supplies issue-time role context.
func JWTRoleExtractor(c *app.RequestContext) gateway.Role {
	subject := hertzauth.GetSubject(c)
	if subject == nil {
		return gateway.RoleAnonymous
	}
	return gateway.RoleFromAttributes(subject.Attributes)
}

// RoutePaths are the canonical gateway endpoints mounted under the server.
const (
	PathIssue      = "/api/v1/extensibility/gateway/tokens"
	PathAdjudicate = "/api/v1/extensibility/gateway/adjudicate"
)

// RegisterRoutes mounts the gateway endpoints on a Hertz engine. The caller
// is responsible for applying the RequireJWT wrapper as middleware on the
// engine/route group for Issue; these handlers only read the subject it
// injected. Adjudicate and the admin endpoints self-authenticate the
// short-lived delegated capability token and must NOT sit behind the user JWT
// middleware.
func (h *Handler) RegisterRoutes(engine *route.Engine) {
	engine.POST(PathIssue, h.Issue)
	engine.POST(PathAdjudicate, h.Adjudicate)
	engine.GET(PathOverview, h.Overview)
	engine.GET(PathPlugins, h.Plugins)
	engine.POST(PathPluginsInstall, h.Install)
	engine.POST(PathPluginsUninstall, h.Uninstall)
	engine.POST(PathRevocations, h.Revocations)
	// Host session-JWT bootstrap registration. In production this route is
	// mounted with RequireJWT via NewServerHandlers; here the test extractor
	// supplies the verified subject/role headers.
	engine.POST(PathHostRegister, h.HostRegister)
}
