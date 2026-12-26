package hertzadapter

import (
	"context"
	"strconv"
	"sync"
	"time"

	"github.com/cloudwego/hertz/pkg/app"

	dashapp "github.com/peers-labs/peers-touch/station/app/subserver/dashboard/application"
	dashdomain "github.com/peers-labs/peers-touch/station/app/subserver/dashboard/domain"
	dashinfra "github.com/peers-labs/peers-touch/station/app/subserver/dashboard/infrastructure"
	"github.com/peers-labs/peers-touch/station/frame/core/registry"
	"github.com/peers-labs/peers-touch/station/frame/core/server"
	"github.com/peers-labs/peers-touch/station/frame/core/store"
)

const capDashboardRead = "admin.dashboard.read"

const (
	PathDashboardOverviewStats    = "/api/v1/extensibility/dashboard/overview/stats"
	PathDashboardRecentActors     = "/api/v1/extensibility/dashboard/overview/recent-actors"
	PathDashboardRecentAuditLogs  = "/api/v1/extensibility/dashboard/overview/recent-audit-logs"
	PathDashboardActors           = "/api/v1/extensibility/dashboard/actors"
	PathDashboardNodes            = "/api/v1/extensibility/dashboard/nodes"
	PathDashboardActiveSessions   = "/api/v1/extensibility/dashboard/sessions/active"
	PathDashboardSubservers       = "/api/v1/extensibility/dashboard/system/subservers"
	PathDashboardSystemInfo       = "/api/v1/extensibility/dashboard/system/info"
	PathDashboardStorageInfo      = "/api/v1/extensibility/dashboard/storage/info"
	PathDashboardAuditLogs        = "/api/v1/extensibility/dashboard/audit-logs"
	PathDashboardTransportStats   = "/api/v1/extensibility/dashboard/transport/friend-chat-stats"
	defaultDashboardRecentLimit   = 10
	defaultDashboardAuditPageSize = 30
	maxDashboardAuditPageSize     = 100
	maxDashboardRecentLimit       = 100
)

var dashboardBFFStartedAt = time.Now()

// DashboardQuery is the read-only application seam used by the first-party
// Dashboard applet. Transport handlers depend on this interface rather than on
// GORM or Dashboard repository construction details.
type DashboardQuery interface {
	OverviewStats(ctx context.Context) (*dashdomain.OverviewStats, error)
	RecentActors(ctx context.Context, limit int) ([]dashdomain.ActorSummary, error)
	RecentAuditLogs(ctx context.Context, limit int) ([]dashdomain.DashboardAuditLog, error)
	ListActors(ctx context.Context, query dashdomain.ActorListQuery) (*dashdomain.ActorListResult, error)
	NodesOverview(ctx context.Context) (*dashdomain.NodesOverview, error)
	ActiveSessions(ctx context.Context, limit int) ([]dashdomain.PeersSessionInfo, error)
	Subservers(ctx context.Context) ([]dashdomain.SubServerInfo, error)
	SystemInfo(ctx context.Context) (*dashdomain.SystemInfo, error)
	StorageInfo(ctx context.Context) (*dashdomain.StorageInfo, error)
	AuditLogs(ctx context.Context, page, pageSize int) ([]dashdomain.DashboardAuditLog, int64, error)
	FriendChatStats(ctx context.Context) (*dashdomain.FriendChatStatsResponse, error)
}

type productionDashboardQuery struct {
	mu           sync.Mutex
	overviewSvc  *dashapp.OverviewService
	actorsSvc    *dashapp.ActorService
	nodesSvc     *dashapp.NodesService
	storageSvc   *dashapp.StorageService
	chatDebugSvc *dashapp.ChatDebugService
	auditRepo    dashinfra.AuditRepository
}

func newProductionDashboardQuery() DashboardQuery {
	return &productionDashboardQuery{}
}

func (q *productionDashboardQuery) ensure(ctx context.Context) (*dashapp.OverviewService, error) {
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.overviewSvc != nil {
		return q.overviewSvc, nil
	}

	rds, err := store.GetRDS(ctx)
	if err != nil {
		return nil, err
	}
	actorRepo := dashinfra.NewActorQueryRepository(rds)
	auditRepo := dashinfra.NewAuditRepository(rds)
	nodesRepo := dashinfra.NewNodesRepository(rds)
	storageRepo := dashinfra.NewStorageRepository(rds)
	reg := registry.GetDefaultRegistry()
	overviewSvc := dashapp.NewOverviewService(actorRepo, auditRepo, reg)
	q.overviewSvc = overviewSvc
	q.actorsSvc = dashapp.NewActorService(actorRepo)
	q.nodesSvc = dashapp.NewNodesService(nodesRepo, reg)
	q.storageSvc = dashapp.NewStorageService(storageRepo)
	q.chatDebugSvc = dashapp.NewChatDebugService(rds)
	q.auditRepo = auditRepo
	return overviewSvc, nil
}

func (q *productionDashboardQuery) OverviewStats(ctx context.Context) (*dashdomain.OverviewStats, error) {
	svc, err := q.ensure(ctx)
	if err != nil {
		return nil, err
	}
	opts := server.GetOptions()
	var subservers []server.Subserver
	listenAddr := ""
	if opts != nil {
		subservers = make([]server.Subserver, 0, len(opts.SubserverInstances))
		for _, subserver := range opts.SubserverInstances {
			subservers = append(subservers, subserver)
		}
		listenAddr = opts.Address
	}
	return svc.GetOverview(ctx, subservers, dashboardBFFStartedAt, listenAddr)
}

func (q *productionDashboardQuery) RecentActors(ctx context.Context, limit int) ([]dashdomain.ActorSummary, error) {
	svc, err := q.ensure(ctx)
	if err != nil {
		return nil, err
	}
	return svc.GetRecentActors(ctx, normalizeDashboardLimit(limit))
}

func (q *productionDashboardQuery) RecentAuditLogs(ctx context.Context, limit int) ([]dashdomain.DashboardAuditLog, error) {
	svc, err := q.ensure(ctx)
	if err != nil {
		return nil, err
	}
	return svc.GetRecentAuditLogs(ctx, normalizeDashboardLimit(limit))
}

func (q *productionDashboardQuery) ListActors(ctx context.Context, query dashdomain.ActorListQuery) (*dashdomain.ActorListResult, error) {
	if _, err := q.ensure(ctx); err != nil {
		return nil, err
	}
	return q.actorsSvc.ListActors(ctx, query)
}

func (q *productionDashboardQuery) NodesOverview(ctx context.Context) (*dashdomain.NodesOverview, error) {
	if _, err := q.ensure(ctx); err != nil {
		return nil, err
	}
	reg := registry.GetDefaultRegistry()
	q.overviewSvc.SetRegistry(reg)
	q.nodesSvc.SetRegistry(reg)
	return q.nodesSvc.GetNodesOverview(ctx)
}

func (q *productionDashboardQuery) ActiveSessions(ctx context.Context, limit int) ([]dashdomain.PeersSessionInfo, error) {
	if _, err := q.ensure(ctx); err != nil {
		return nil, err
	}
	return q.actorsSvc.ListActivePeersSessions(ctx, normalizeDashboardLimit(limit))
}

// Subservers projects the live in-process subserver registry. It needs no DB.
func (q *productionDashboardQuery) Subservers(_ context.Context) ([]dashdomain.SubServerInfo, error) {
	opts := server.GetOptions()
	if opts == nil {
		return []dashdomain.SubServerInfo{}, nil
	}
	items := make([]dashdomain.SubServerInfo, 0, len(opts.SubserverInstances))
	for _, sub := range opts.SubserverInstances {
		if sub == nil {
			continue
		}
		items = append(items, dashdomain.SubServerInfo{
			Name:   sub.Name(),
			Type:   string(sub.Type()),
			Status: string(sub.Status()),
		})
	}
	return items, nil
}

// SystemInfo projects runtime/version/resource metrics from the overview service.
func (q *productionDashboardQuery) SystemInfo(ctx context.Context) (*dashdomain.SystemInfo, error) {
	svc, err := q.ensure(ctx)
	if err != nil {
		return nil, err
	}
	opts := server.GetOptions()
	var subservers []server.Subserver
	listenAddr := ""
	if opts != nil {
		subservers = make([]server.Subserver, 0, len(opts.SubserverInstances))
		for _, subserver := range opts.SubserverInstances {
			subservers = append(subservers, subserver)
		}
		listenAddr = opts.Address
	}
	stats, err := svc.GetOverview(ctx, subservers, dashboardBFFStartedAt, listenAddr)
	if err != nil {
		return nil, err
	}
	return &stats.System, nil
}

// StorageInfo projects database driver, connection pool stats and table counts.
func (q *productionDashboardQuery) StorageInfo(ctx context.Context) (*dashdomain.StorageInfo, error) {
	if _, err := q.ensure(ctx); err != nil {
		return nil, err
	}
	return q.storageSvc.GetStorageInfo(ctx)
}

// AuditLogs returns one page of dashboard audit entries plus the total count.
func (q *productionDashboardQuery) AuditLogs(ctx context.Context, page, pageSize int) ([]dashdomain.DashboardAuditLog, int64, error) {
	if _, err := q.ensure(ctx); err != nil {
		return nil, 0, err
	}
	page, pageSize = normalizeDashboardAuditPage(page, pageSize)
	return q.auditRepo.ListPaginated(ctx, page, pageSize)
}

// FriendChatStats projects the friend-chat transport debug counters.
func (q *productionDashboardQuery) FriendChatStats(ctx context.Context) (*dashdomain.FriendChatStatsResponse, error) {
	if _, err := q.ensure(ctx); err != nil {
		return nil, err
	}
	return q.chatDebugSvc.FriendChatStats(ctx)
}

func normalizeDashboardAuditPage(page, pageSize int) (int, int) {
	if page <= 0 {
		page = 1
	}
	if pageSize <= 0 {
		pageSize = defaultDashboardAuditPageSize
	}
	if pageSize > maxDashboardAuditPageSize {
		pageSize = maxDashboardAuditPageSize
	}
	return page, pageSize
}

func dashboardAuditPageFromRequest(c *app.RequestContext) (int, int) {
	page, _ := strconv.Atoi(string(c.Query("page")))
	pageSize, _ := strconv.Atoi(string(c.Query("page_size")))
	return normalizeDashboardAuditPage(page, pageSize)
}

func normalizeDashboardLimit(limit int) int {
	if limit <= 0 {
		return defaultDashboardRecentLimit
	}
	if limit > maxDashboardRecentLimit {
		return maxDashboardRecentLimit
	}
	return limit
}

func dashboardLimitFromRequest(c *app.RequestContext) int {
	raw := string(c.Query("limit"))
	if raw == "" {
		return defaultDashboardRecentLimit
	}
	limit, err := strconv.Atoi(raw)
	if err != nil {
		return defaultDashboardRecentLimit
	}
	return normalizeDashboardLimit(limit)
}

func dashboardActorQueryFromRequest(c *app.RequestContext) dashdomain.ActorListQuery {
	page, _ := strconv.Atoi(string(c.Query("page")))
	pageSize, _ := strconv.Atoi(string(c.Query("page_size")))
	if page <= 0 {
		page = 1
	}
	if pageSize <= 0 {
		pageSize = 20
	}
	return dashdomain.ActorListQuery{
		Page:     page,
		PageSize: pageSize,
		Search:   string(c.Query("search")),
	}
}

// DashboardOverviewStats handles GET /dashboard/overview/stats for the applet.
func (h *Handler) DashboardOverviewStats(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.Dashboard == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "dashboard_query_unavailable"})
		return
	}
	stats, err := h.Dashboard.OverviewStats(ctx)
	if err != nil {
		writeJSON(c, 500, map[string]any{"allowed": false, "code": "dashboard_query_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "data": stats})
}

// DashboardRecentActors handles GET /dashboard/overview/recent-actors.
func (h *Handler) DashboardRecentActors(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.Dashboard == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "dashboard_query_unavailable"})
		return
	}
	items, err := h.Dashboard.RecentActors(ctx, dashboardLimitFromRequest(c))
	if err != nil {
		writeJSON(c, 500, map[string]any{"allowed": false, "code": "dashboard_query_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "items": items})
}

// DashboardRecentAuditLogs handles GET /dashboard/overview/recent-audit-logs.
func (h *Handler) DashboardRecentAuditLogs(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.Dashboard == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "dashboard_query_unavailable"})
		return
	}
	items, err := h.Dashboard.RecentAuditLogs(ctx, dashboardLimitFromRequest(c))
	if err != nil {
		writeJSON(c, 500, map[string]any{"allowed": false, "code": "dashboard_query_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "items": items})
}

// DashboardActors handles GET /dashboard/actors for the ReactLynx Actors page.
func (h *Handler) DashboardActors(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.Dashboard == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "dashboard_query_unavailable"})
		return
	}
	result, err := h.Dashboard.ListActors(ctx, dashboardActorQueryFromRequest(c))
	if err != nil {
		writeJSON(c, 500, map[string]any{"allowed": false, "code": "dashboard_query_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "data": result})
}

// DashboardNodes handles GET /dashboard/nodes for the ReactLynx Nodes page.
func (h *Handler) DashboardNodes(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.Dashboard == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "dashboard_query_unavailable"})
		return
	}
	result, err := h.Dashboard.NodesOverview(ctx)
	if err != nil {
		writeJSON(c, 500, map[string]any{"allowed": false, "code": "dashboard_query_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "data": result})
}

// DashboardActiveSessions handles GET /dashboard/sessions/active for the
// ReactLynx Sessions page. It returns the global active-peer-session view.
func (h *Handler) DashboardActiveSessions(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.Dashboard == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "dashboard_query_unavailable"})
		return
	}
	limit := 50
	if raw := string(c.Query("limit")); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed > 0 {
			limit = parsed
		}
	}
	if limit > 200 {
		limit = 200
	}
	items, err := h.Dashboard.ActiveSessions(ctx, limit)
	if err != nil {
		writeJSON(c, 500, map[string]any{"allowed": false, "code": "dashboard_query_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "items": items})
}

// DashboardSubservers handles GET /dashboard/system/subservers for the
// ReactLynx Sub-servers page.
func (h *Handler) DashboardSubservers(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.Dashboard == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "dashboard_query_unavailable"})
		return
	}
	items, err := h.Dashboard.Subservers(ctx)
	if err != nil {
		writeJSON(c, 500, map[string]any{"allowed": false, "code": "dashboard_query_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "items": items})
}

// DashboardSystemInfo handles GET /dashboard/system/info for the ReactLynx System route.
func (h *Handler) DashboardSystemInfo(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.Dashboard == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "dashboard_query_unavailable"})
		return
	}
	info, err := h.Dashboard.SystemInfo(ctx)
	if err != nil {
		writeJSON(c, 500, map[string]any{"allowed": false, "code": "dashboard_query_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "data": info})
}

// DashboardStorageInfo handles GET /dashboard/storage/info for the ReactLynx Storage route.
func (h *Handler) DashboardStorageInfo(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.Dashboard == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "dashboard_query_unavailable"})
		return
	}
	info, err := h.Dashboard.StorageInfo(ctx)
	if err != nil {
		writeJSON(c, 500, map[string]any{"allowed": false, "code": "dashboard_query_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "data": info})
}

// DashboardAuditLogs handles GET /dashboard/audit-logs for the ReactLynx Logs route.
func (h *Handler) DashboardAuditLogs(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.Dashboard == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "dashboard_query_unavailable"})
		return
	}
	page, pageSize := dashboardAuditPageFromRequest(c)
	items, total, err := h.Dashboard.AuditLogs(ctx, page, pageSize)
	if err != nil {
		writeJSON(c, 500, map[string]any{"allowed": false, "code": "dashboard_query_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "items": items, "total": total, "page": page})
}

// DashboardTransportStats handles GET /dashboard/transport/friend-chat-stats
// for the ReactLynx Transport route.
func (h *Handler) DashboardTransportStats(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.Dashboard == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "dashboard_query_unavailable"})
		return
	}
	stats, err := h.Dashboard.FriendChatStats(ctx)
	if err != nil {
		writeJSON(c, 500, map[string]any{"allowed": false, "code": "dashboard_query_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "data": stats})
}
