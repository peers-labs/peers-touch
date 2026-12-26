package hertzadapter

import (
	"context"
	"strconv"
	"sync"

	"github.com/cloudwego/hertz/pkg/app"

	dashapp "github.com/peers-labs/peers-touch/station/app/subserver/dashboard/application"
	dashdomain "github.com/peers-labs/peers-touch/station/app/subserver/dashboard/domain"
	dashinfra "github.com/peers-labs/peers-touch/station/app/subserver/dashboard/infrastructure"
	nativefed "github.com/peers-labs/peers-touch/station/frame/core/plugin/native/federation"
	"github.com/peers-labs/peers-touch/station/frame/core/server"
	"github.com/peers-labs/peers-touch/station/frame/core/store"
)

const (
	PathDashboardOSSBuckets = "/api/v1/extensibility/dashboard/oss/buckets"
	PathDashboardOSSUsage   = "/api/v1/extensibility/dashboard/oss/usage"
	PathDashboardOSSAudit   = "/api/v1/extensibility/dashboard/oss/audit"
)

// DashboardOSS is the read seam for the OSS surface. The production service is
// built from the shared GORM handle with the local station peer id, matching
// the Dashboard subserver wiring.
type DashboardOSS interface {
	ListBuckets(ctx context.Context) (*dashdomain.OSSBucketListResponse, error)
	Usage(ctx context.Context) (*dashdomain.OSSUsageSummary, error)
	ListAudit(ctx context.Context, page, pageSize int) (*dashdomain.OSSAuditListResponse, error)
	CreateBucket(ctx context.Context, req dashdomain.OSSBucketCreateRequest) (*dashdomain.OSSBucketSummary, error)
	DeleteBucket(ctx context.Context, id string, force bool) error
	UploadObject(ctx context.Context, in dashapp.AdminUploadInput) (*dashdomain.OSSObjectAdminDetail, error)
}

type productionDashboardOSS struct {
	mu  sync.Mutex
	svc *dashapp.OSSService
}

func newProductionDashboardOSS() DashboardOSS {
	return &productionDashboardOSS{}
}

func (p *productionDashboardOSS) ensure(ctx context.Context) (*dashapp.OSSService, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.svc != nil {
		return p.svc, nil
	}
	rds, err := store.GetRDS(ctx)
	if err != nil {
		return nil, err
	}
	localPeerID := nativefed.LocalIdentitySnapshot().StationPeerID.String()
	svc := dashapp.NewOSSService(dashinfra.NewOSSRepository(rds, localPeerID))
	// The file service + upload budget live on the OSS subserver. Resolve the
	// sibling exactly like the Dashboard subserver does so uploads are usable
	// through the gateway BFF, not just the legacy JWT handlers.
	if opts := server.GetOptions(); opts != nil {
		for _, sib := range opts.SubserverInstances {
			if provider, ok := sib.(dashapp.FileServiceProvider); ok {
				svc.SetFileServiceProvider(provider)
				break
			}
		}
	}
	p.svc = svc
	return p.svc, nil
}

func (p *productionDashboardOSS) ListBuckets(ctx context.Context) (*dashdomain.OSSBucketListResponse, error) {
	svc, err := p.ensure(ctx)
	if err != nil {
		return nil, err
	}
	return svc.ListBuckets(ctx)
}

func (p *productionDashboardOSS) Usage(ctx context.Context) (*dashdomain.OSSUsageSummary, error) {
	svc, err := p.ensure(ctx)
	if err != nil {
		return nil, err
	}
	return svc.Usage(ctx)
}

func (p *productionDashboardOSS) ListAudit(ctx context.Context, page, pageSize int) (*dashdomain.OSSAuditListResponse, error) {
	svc, err := p.ensure(ctx)
	if err != nil {
		return nil, err
	}
	if page <= 0 {
		page = 1
	}
	if pageSize <= 0 {
		pageSize = 20
	}
	if pageSize > 100 {
		pageSize = 100
	}
	return svc.ListAudit(ctx, dashinfra.OSSAuditQuery{Page: page, PageSize: pageSize})
}

// DashboardOSSBuckets handles GET /oss/buckets.
func (h *Handler) DashboardOSSBuckets(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.DashboardOSS == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "oss_unavailable"})
		return
	}
	resp, err := h.DashboardOSS.ListBuckets(ctx)
	if err != nil {
		writeJSON(c, 500, map[string]any{"allowed": false, "code": "oss_buckets_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "items": resp.Items, "total": resp.Total})
}

// DashboardOSSUsage handles GET /oss/usage.
func (h *Handler) DashboardOSSUsage(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.DashboardOSS == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "oss_unavailable"})
		return
	}
	usage, err := h.DashboardOSS.Usage(ctx)
	if err != nil {
		writeJSON(c, 500, map[string]any{"allowed": false, "code": "oss_usage_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "data": usage})
}

// DashboardOSSAudit handles GET /oss/audit.
func (h *Handler) DashboardOSSAudit(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.DashboardOSS == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "oss_unavailable"})
		return
	}
	page, _ := strconv.Atoi(string(c.Query("page")))
	pageSize, _ := strconv.Atoi(string(c.Query("page_size")))
	resp, err := h.DashboardOSS.ListAudit(ctx, page, pageSize)
	if err != nil {
		writeJSON(c, 500, map[string]any{"allowed": false, "code": "oss_audit_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "items": resp.Items, "total": resp.Total, "page": resp.Page})
}
