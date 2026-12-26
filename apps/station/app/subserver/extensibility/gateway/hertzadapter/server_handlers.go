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
	h.Dashboard = newProductionDashboardQuery()
	h.DashboardMaintenance = newProductionDashboardMaintenance()
	h.DashboardRelay = newProductionDashboardRelay()
	h.DashboardAccessGate = newProductionDashboardAccessGate()
	h.DashboardFederation = newProductionDashboardFederation()
	h.DashboardAI = newProductionDashboardAI()
	h.DashboardOSS = newProductionDashboardOSS()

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
	ownerBootstrap := server.NewHertzHandler(
		"plugin-gateway-owner-bootstrap",
		PathOwnerBootstrap,
		server.POST,
		h.OwnerBootstrap,
		hertzauth.RequireJWT(userJWTProvider),
	)
	dashboardStats := server.NewHertzHandler(
		"plugin-gateway-dashboard-overview-stats",
		PathDashboardOverviewStats,
		server.GET,
		h.DashboardOverviewStats,
	)
	dashboardRecentActors := server.NewHertzHandler(
		"plugin-gateway-dashboard-recent-actors",
		PathDashboardRecentActors,
		server.GET,
		h.DashboardRecentActors,
	)
	dashboardRecentAuditLogs := server.NewHertzHandler(
		"plugin-gateway-dashboard-recent-audit-logs",
		PathDashboardRecentAuditLogs,
		server.GET,
		h.DashboardRecentAuditLogs,
	)
	dashboardActors := server.NewHertzHandler(
		"plugin-gateway-dashboard-actors",
		PathDashboardActors,
		server.GET,
		h.DashboardActors,
	)
	dashboardNodes := server.NewHertzHandler(
		"plugin-gateway-dashboard-nodes",
		PathDashboardNodes,
		server.GET,
		h.DashboardNodes,
	)
	dashboardActiveSessions := server.NewHertzHandler(
		"plugin-gateway-dashboard-active-sessions",
		PathDashboardActiveSessions,
		server.GET,
		h.DashboardActiveSessions,
	)
	dashboardSubservers := server.NewHertzHandler(
		"plugin-gateway-dashboard-subservers",
		PathDashboardSubservers,
		server.GET,
		h.DashboardSubservers,
	)
	dashboardSystemInfo := server.NewHertzHandler(
		"plugin-gateway-dashboard-system-info",
		PathDashboardSystemInfo,
		server.GET,
		h.DashboardSystemInfo,
	)
	dashboardStorageInfo := server.NewHertzHandler(
		"plugin-gateway-dashboard-storage-info",
		PathDashboardStorageInfo,
		server.GET,
		h.DashboardStorageInfo,
	)
	dashboardAuditLogs := server.NewHertzHandler(
		"plugin-gateway-dashboard-audit-logs",
		PathDashboardAuditLogs,
		server.GET,
		h.DashboardAuditLogs,
	)
	dashboardTransportStats := server.NewHertzHandler(
		"plugin-gateway-dashboard-transport-stats",
		PathDashboardTransportStats,
		server.GET,
		h.DashboardTransportStats,
	)
	dashboardRelayList := server.NewHertzHandler(
		"plugin-gateway-dashboard-relay-list",
		PathDashboardRelayAttachments,
		server.GET,
		h.DashboardRelayList,
	)
	dashboardRelayImport := server.NewHertzHandler(
		"plugin-gateway-dashboard-relay-import",
		PathDashboardRelayImport,
		server.POST,
		h.DashboardRelayImport,
	)
	dashboardRelayDelete := server.NewHertzHandler(
		"plugin-gateway-dashboard-relay-delete",
		PathDashboardRelayDelete,
		server.POST,
		h.DashboardRelayDelete,
	)
	dashboardRelayRetry := server.NewHertzHandler(
		"plugin-gateway-dashboard-relay-retry",
		PathDashboardRelayRetry,
		server.POST,
		h.DashboardRelayRetry,
	)
	dashboardAccessPolicyGet := server.NewHertzHandler(
		"plugin-gateway-dashboard-access-policy-get",
		PathDashboardAccessPolicy,
		server.GET,
		h.DashboardAccessPolicyGet,
	)
	dashboardAccessPolicyUpdate := server.NewHertzHandler(
		"plugin-gateway-dashboard-access-policy-update",
		PathDashboardAccessPolicy,
		server.POST,
		h.DashboardAccessPolicyUpdate,
	)
	dashboardInviteCodesList := server.NewHertzHandler(
		"plugin-gateway-dashboard-invite-codes-list",
		PathDashboardInviteCodes,
		server.GET,
		h.DashboardInviteCodesList,
	)
	dashboardInviteCodeCreate := server.NewHertzHandler(
		"plugin-gateway-dashboard-invite-code-create",
		PathDashboardInviteCodeCreate,
		server.POST,
		h.DashboardInviteCodeCreate,
	)
	dashboardInviteCodeRevoke := server.NewHertzHandler(
		"plugin-gateway-dashboard-invite-code-revoke",
		PathDashboardInviteCodeRevoke,
		server.POST,
		h.DashboardInviteCodeRevoke,
	)
	dashboardOwnersList := server.NewHertzHandler(
		"plugin-gateway-dashboard-owners-list",
		PathDashboardOwners,
		server.GET,
		h.DashboardOwnersList,
	)
	dashboardOwnerAdd := server.NewHertzHandler(
		"plugin-gateway-dashboard-owner-add",
		PathDashboardOwnerAdd,
		server.POST,
		h.DashboardOwnerAdd,
	)
	dashboardOwnerRemove := server.NewHertzHandler(
		"plugin-gateway-dashboard-owner-remove",
		PathDashboardOwnerRemove,
		server.POST,
		h.DashboardOwnerRemove,
	)
	dashboardFederationList := server.NewHertzHandler(
		"plugin-gateway-dashboard-federation-list",
		PathDashboardFederationList,
		server.POST,
		h.DashboardFederationList,
	)
	dashboardFederationStations := server.NewHertzHandler(
		"plugin-gateway-dashboard-federation-stations",
		PathDashboardFederationStations,
		server.POST,
		h.DashboardFederationStations,
	)
	dashboardFederationCreate := server.NewHertzHandler(
		"plugin-gateway-dashboard-federation-create",
		PathDashboardFederationCreate,
		server.POST,
		h.DashboardFederationCreate,
	)
	dashboardFederationJoin := server.NewHertzHandler(
		"plugin-gateway-dashboard-federation-join",
		PathDashboardFederationJoin,
		server.POST,
		h.DashboardFederationJoin,
	)
	dashboardFederationLeave := server.NewHertzHandler(
		"plugin-gateway-dashboard-federation-leave",
		PathDashboardFederationLeave,
		server.POST,
		h.DashboardFederationLeave,
	)
	dashboardFederationDelete := server.NewHertzHandler(
		"plugin-gateway-dashboard-federation-delete",
		PathDashboardFederationDelete,
		server.POST,
		h.DashboardFederationDelete,
	)
	dashboardAIProviders := server.NewHertzHandler(
		"plugin-gateway-dashboard-ai-providers",
		PathDashboardAIProviders,
		server.GET,
		h.DashboardAIProviders,
	)
	dashboardAIProviderGet := server.NewHertzHandler(
		"plugin-gateway-dashboard-ai-provider-get",
		PathDashboardAIProviderGet,
		server.POST,
		h.DashboardAIProviderGet,
	)
	dashboardAIProviderCreate := server.NewHertzHandler(
		"plugin-gateway-dashboard-ai-provider-create",
		PathDashboardAIProviderCreate,
		server.POST,
		h.DashboardAIProviderCreate,
	)
	dashboardAIProviderUpdate := server.NewHertzHandler(
		"plugin-gateway-dashboard-ai-provider-update",
		PathDashboardAIProviderUpdate,
		server.POST,
		h.DashboardAIProviderUpdate,
	)
	dashboardAIProviderDelete := server.NewHertzHandler(
		"plugin-gateway-dashboard-ai-provider-delete",
		PathDashboardAIProviderDelete,
		server.POST,
		h.DashboardAIProviderDelete,
	)
	dashboardAICredentialSet := server.NewHertzHandler(
		"plugin-gateway-dashboard-ai-credential-set",
		PathDashboardAICredentialSet,
		server.POST,
		h.DashboardAICredentialSet,
	)
	dashboardAICredentialDelete := server.NewHertzHandler(
		"plugin-gateway-dashboard-ai-credential-delete",
		PathDashboardAICredentialDelete,
		server.POST,
		h.DashboardAICredentialDelete,
	)
	dashboardAICredentialStatus := server.NewHertzHandler(
		"plugin-gateway-dashboard-ai-credential-status",
		PathDashboardAICredentialStatus,
		server.POST,
		h.DashboardAICredentialStatus,
	)
	dashboardAIModelList := server.NewHertzHandler(
		"plugin-gateway-dashboard-ai-model-list",
		PathDashboardAIModelList,
		server.POST,
		h.DashboardAIModelList,
	)
	dashboardAIModelCreate := server.NewHertzHandler(
		"plugin-gateway-dashboard-ai-model-create",
		PathDashboardAIModelCreate,
		server.POST,
		h.DashboardAIModelCreate,
	)
	dashboardAIModelUpdate := server.NewHertzHandler(
		"plugin-gateway-dashboard-ai-model-update",
		PathDashboardAIModelUpdate,
		server.POST,
		h.DashboardAIModelUpdate,
	)
	dashboardAIModelDiscover := server.NewHertzHandler(
		"plugin-gateway-dashboard-ai-model-discover",
		PathDashboardAIModelDiscover,
		server.POST,
		h.DashboardAIModelDiscover,
	)
	dashboardAIProviderPlugins := server.NewHertzHandler(
		"plugin-gateway-dashboard-ai-provider-plugins",
		PathDashboardAIProviderPlugins,
		server.POST,
		h.DashboardAIProviderPlugins,
	)
	dashboardAIProviderPluginActivate := server.NewHertzHandler(
		"plugin-gateway-dashboard-ai-provider-plugin-activate",
		PathDashboardAIProviderPluginActivate,
		server.POST,
		h.DashboardAIProviderPluginActivate,
	)
	dashboardAIProviderPluginDeactivate := server.NewHertzHandler(
		"plugin-gateway-dashboard-ai-provider-plugin-deactivate",
		PathDashboardAIProviderPluginDeactivate,
		server.POST,
		h.DashboardAIProviderPluginDeactivate,
	)
	dashboardAIProviderPluginRestart := server.NewHertzHandler(
		"plugin-gateway-dashboard-ai-provider-plugin-restart",
		PathDashboardAIProviderPluginRestart,
		server.POST,
		h.DashboardAIProviderPluginRestart,
	)
	dashboardAIProviderPluginUninstall := server.NewHertzHandler(
		"plugin-gateway-dashboard-ai-provider-plugin-uninstall",
		PathDashboardAIProviderPluginUninstall,
		server.POST,
		h.DashboardAIProviderPluginUninstall,
	)
	dashboardAIProviderPluginJobStatus := server.NewHertzHandler(
		"plugin-gateway-dashboard-ai-provider-plugin-job-status",
		PathDashboardAIProviderPluginJobStatus,
		server.POST,
		h.DashboardAIProviderPluginJobStatus,
	)
	dashboardAIInstall := server.NewHertzHandler(
		"plugin-gateway-dashboard-ai-install",
		PathDashboardAIInstall,
		server.POST,
		h.DashboardAIInstall,
	)
	dashboardAIInstallStatus := server.NewHertzHandler(
		"plugin-gateway-dashboard-ai-install-status",
		PathDashboardAIInstallStatus,
		server.POST,
		h.DashboardAIInstallStatus,
	)
	dashboardAIPolicyGet := server.NewHertzHandler(
		"plugin-gateway-dashboard-ai-policy-get",
		PathDashboardAIPolicyGet,
		server.POST,
		h.DashboardAIPolicyGet,
	)
	dashboardAIPolicySet := server.NewHertzHandler(
		"plugin-gateway-dashboard-ai-policy-set",
		PathDashboardAIPolicySet,
		server.POST,
		h.DashboardAIPolicySet,
	)
	dashboardAIAccessGet := server.NewHertzHandler(
		"plugin-gateway-dashboard-ai-access-get",
		PathDashboardAIAccessGet,
		server.POST,
		h.DashboardAIAccessGet,
	)
	dashboardAIAccessSet := server.NewHertzHandler(
		"plugin-gateway-dashboard-ai-access-set",
		PathDashboardAIAccessSet,
		server.POST,
		h.DashboardAIAccessSet,
	)
	dashboardOSSBuckets := server.NewHertzHandler(
		"plugin-gateway-dashboard-oss-buckets",
		PathDashboardOSSBuckets,
		server.GET,
		h.DashboardOSSBuckets,
	)
	dashboardOSSBucketCreate := server.NewHertzHandler(
		"plugin-gateway-dashboard-oss-bucket-create",
		PathDashboardOSSBucketCreate,
		server.POST,
		h.DashboardOSSBucketCreate,
	)
	dashboardOSSBucketDelete := server.NewHertzHandler(
		"plugin-gateway-dashboard-oss-bucket-delete",
		PathDashboardOSSBucketDelete,
		server.POST,
		h.DashboardOSSBucketDelete,
	)
	dashboardOSSUpload := server.NewHertzHandler(
		"plugin-gateway-dashboard-oss-upload",
		PathDashboardOSSUpload,
		server.POST,
		h.DashboardOSSUpload,
	)
	dashboardOSSUsage := server.NewHertzHandler(
		"plugin-gateway-dashboard-oss-usage",
		PathDashboardOSSUsage,
		server.GET,
		h.DashboardOSSUsage,
	)
	dashboardOSSAudit := server.NewHertzHandler(
		"plugin-gateway-dashboard-oss-audit",
		PathDashboardOSSAudit,
		server.GET,
		h.DashboardOSSAudit,
	)
	dashboardActorRepair := server.NewHertzHandler(
		"plugin-gateway-dashboard-actor-repair",
		PathDashboardActorRepair,
		server.POST,
		h.DashboardActorRepair,
	)
	return []server.Handler{
		issue,
		adjudicate,
		overview,
		plugins,
		install,
		uninstall,
		revocations,
		hostRegister,
		ownerBootstrap,
		dashboardStats,
		dashboardRecentActors,
		dashboardRecentAuditLogs,
		dashboardActors,
		dashboardNodes,
		dashboardActiveSessions,
		dashboardSubservers,
		dashboardSystemInfo,
		dashboardStorageInfo,
		dashboardAuditLogs,
		dashboardTransportStats,
		dashboardRelayList,
		dashboardRelayImport,
		dashboardRelayDelete,
		dashboardRelayRetry,
		dashboardAccessPolicyGet,
		dashboardAccessPolicyUpdate,
		dashboardInviteCodesList,
		dashboardInviteCodeCreate,
		dashboardInviteCodeRevoke,
		dashboardOwnersList,
		dashboardOwnerAdd,
		dashboardOwnerRemove,
		dashboardFederationList,
		dashboardFederationStations,
		dashboardFederationCreate,
		dashboardFederationJoin,
		dashboardFederationLeave,
		dashboardFederationDelete,
		dashboardAIProviders,
		dashboardAIProviderGet,
		dashboardAIProviderCreate,
		dashboardAIProviderUpdate,
		dashboardAIProviderDelete,
		dashboardAICredentialSet,
		dashboardAICredentialDelete,
		dashboardAICredentialStatus,
		dashboardAIModelList,
		dashboardAIModelDiscover,
		dashboardAIModelCreate,
		dashboardAIModelUpdate,
		dashboardAIProviderPlugins,
		dashboardAIProviderPluginActivate,
		dashboardAIProviderPluginDeactivate,
		dashboardAIProviderPluginRestart,
		dashboardAIProviderPluginUninstall,
		dashboardAIProviderPluginJobStatus,
		dashboardAIInstall,
		dashboardAIInstallStatus,
		dashboardAIPolicyGet,
		dashboardAIPolicySet,
		dashboardAIAccessGet,
		dashboardAIAccessSet,
		dashboardOSSBuckets,
		dashboardOSSBucketCreate,
		dashboardOSSBucketDelete,
		dashboardOSSUpload,
		dashboardOSSUsage,
		dashboardOSSAudit,
		dashboardActorRepair,
	}
}
