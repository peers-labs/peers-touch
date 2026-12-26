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
	PathIssue          = "/api/v1/extensibility/gateway/tokens"
	PathAdjudicate     = "/api/v1/extensibility/gateway/adjudicate"
	PathOwnerBootstrap = "/api/v1/extensibility/gateway/owners/bootstrap"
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
	engine.POST(PathOwnerBootstrap, h.OwnerBootstrap)
	engine.GET(PathOverview, h.Overview)
	engine.GET(PathPlugins, h.Plugins)
	engine.POST(PathPluginsInstall, h.Install)
	engine.POST(PathPluginsUninstall, h.Uninstall)
	engine.POST(PathRevocations, h.Revocations)
	// Host session-JWT bootstrap registration. In production this route is
	// mounted with RequireJWT via NewServerHandlers; here the test extractor
	// supplies the verified subject/role headers.
	engine.POST(PathHostRegister, h.HostRegister)
	engine.GET(PathDashboardOverviewStats, h.DashboardOverviewStats)
	engine.GET(PathDashboardRecentActors, h.DashboardRecentActors)
	engine.GET(PathDashboardRecentAuditLogs, h.DashboardRecentAuditLogs)
	engine.GET(PathDashboardActors, h.DashboardActors)
	engine.GET(PathDashboardNodes, h.DashboardNodes)
	engine.GET(PathDashboardActiveSessions, h.DashboardActiveSessions)
	engine.GET(PathDashboardSubservers, h.DashboardSubservers)
	engine.GET(PathDashboardSystemInfo, h.DashboardSystemInfo)
	engine.GET(PathDashboardStorageInfo, h.DashboardStorageInfo)
	engine.GET(PathDashboardAuditLogs, h.DashboardAuditLogs)
	engine.GET(PathDashboardTransportStats, h.DashboardTransportStats)
	engine.GET(PathDashboardRelayAttachments, h.DashboardRelayList)
	engine.POST(PathDashboardRelayImport, h.DashboardRelayImport)
	engine.POST(PathDashboardRelayDelete, h.DashboardRelayDelete)
	engine.POST(PathDashboardRelayRetry, h.DashboardRelayRetry)
	engine.GET(PathDashboardAccessPolicy, h.DashboardAccessPolicyGet)
	engine.POST(PathDashboardAccessPolicy, h.DashboardAccessPolicyUpdate)
	engine.GET(PathDashboardInviteCodes, h.DashboardInviteCodesList)
	engine.POST(PathDashboardInviteCodeCreate, h.DashboardInviteCodeCreate)
	engine.POST(PathDashboardInviteCodeRevoke, h.DashboardInviteCodeRevoke)
	engine.GET(PathDashboardOwners, h.DashboardOwnersList)
	engine.POST(PathDashboardOwnerAdd, h.DashboardOwnerAdd)
	engine.POST(PathDashboardOwnerRemove, h.DashboardOwnerRemove)
	engine.POST(PathDashboardFederationList, h.DashboardFederationList)
	engine.POST(PathDashboardFederationStations, h.DashboardFederationStations)
	engine.POST(PathDashboardFederationCreate, h.DashboardFederationCreate)
	engine.POST(PathDashboardFederationJoin, h.DashboardFederationJoin)
	engine.POST(PathDashboardFederationLeave, h.DashboardFederationLeave)
	engine.POST(PathDashboardFederationDelete, h.DashboardFederationDelete)
	engine.GET(PathDashboardAIProviders, h.DashboardAIProviders)
	engine.POST(PathDashboardAIProviderGet, h.DashboardAIProviderGet)
	engine.POST(PathDashboardAIProviderCreate, h.DashboardAIProviderCreate)
	engine.POST(PathDashboardAIProviderUpdate, h.DashboardAIProviderUpdate)
	engine.POST(PathDashboardAIProviderDelete, h.DashboardAIProviderDelete)
	engine.POST(PathDashboardAICredentialSet, h.DashboardAICredentialSet)
	engine.POST(PathDashboardAICredentialDelete, h.DashboardAICredentialDelete)
	engine.POST(PathDashboardAICredentialStatus, h.DashboardAICredentialStatus)
	engine.POST(PathDashboardAIModelList, h.DashboardAIModelList)
	engine.POST(PathDashboardAIModelDiscover, h.DashboardAIModelDiscover)
	engine.POST(PathDashboardAIModelCreate, h.DashboardAIModelCreate)
	engine.POST(PathDashboardAIModelUpdate, h.DashboardAIModelUpdate)
	engine.POST(PathDashboardAIProviderPlugins, h.DashboardAIProviderPlugins)
	engine.POST(PathDashboardAIProviderPluginActivate, h.DashboardAIProviderPluginActivate)
	engine.POST(PathDashboardAIProviderPluginDeactivate, h.DashboardAIProviderPluginDeactivate)
	engine.POST(PathDashboardAIProviderPluginRestart, h.DashboardAIProviderPluginRestart)
	engine.POST(PathDashboardAIProviderPluginUninstall, h.DashboardAIProviderPluginUninstall)
	engine.POST(PathDashboardAIProviderPluginJobStatus, h.DashboardAIProviderPluginJobStatus)
	engine.POST(PathDashboardAIInstall, h.DashboardAIInstall)
	engine.POST(PathDashboardAIInstallStatus, h.DashboardAIInstallStatus)
	engine.POST(PathDashboardAIPolicyGet, h.DashboardAIPolicyGet)
	engine.POST(PathDashboardAIPolicySet, h.DashboardAIPolicySet)
	engine.POST(PathDashboardAIAccessGet, h.DashboardAIAccessGet)
	engine.POST(PathDashboardAIAccessSet, h.DashboardAIAccessSet)
	engine.GET(PathDashboardOSSBuckets, h.DashboardOSSBuckets)
	engine.POST(PathDashboardOSSBucketCreate, h.DashboardOSSBucketCreate)
	engine.POST(PathDashboardOSSBucketDelete, h.DashboardOSSBucketDelete)
	engine.POST(PathDashboardOSSUpload, h.DashboardOSSUpload)
	engine.GET(PathDashboardOSSUsage, h.DashboardOSSUsage)
	engine.GET(PathDashboardOSSAudit, h.DashboardOSSAudit)
	engine.POST(PathDashboardActorRepair, h.DashboardActorRepair)
}
