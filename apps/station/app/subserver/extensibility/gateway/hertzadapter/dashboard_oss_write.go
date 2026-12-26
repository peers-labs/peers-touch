package hertzadapter

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/cloudwego/hertz/pkg/app"

	dashapp "github.com/peers-labs/peers-touch/station/app/subserver/dashboard/application"
	dashdomain "github.com/peers-labs/peers-touch/station/app/subserver/dashboard/domain"
	nativefed "github.com/peers-labs/peers-touch/station/frame/core/plugin/native/federation"
)

const capDashboardOSSManage = "admin.dashboard.oss.manage"

const (
	PathDashboardOSSBucketCreate = "/api/v1/extensibility/dashboard/oss/buckets/create"
	PathDashboardOSSBucketDelete = "/api/v1/extensibility/dashboard/oss/buckets/delete"
	PathDashboardOSSUpload       = "/api/v1/extensibility/dashboard/oss/upload"
)

func (p *productionDashboardOSS) CreateBucket(ctx context.Context, req dashdomain.OSSBucketCreateRequest) (*dashdomain.OSSBucketSummary, error) {
	svc, err := p.ensure(ctx)
	if err != nil {
		return nil, err
	}
	// The delegated gateway token is not an actor credential; pin ownership to
	// the local station so a caller cannot create buckets under another PTID.
	req.OwnerPTID = nativefed.LocalIdentitySnapshot().StationPeerID.String()
	return svc.CreateBucket(ctx, req)
}

func (p *productionDashboardOSS) DeleteBucket(ctx context.Context, id string, force bool) error {
	svc, err := p.ensure(ctx)
	if err != nil {
		return err
	}
	return svc.DeleteBucket(ctx, id, force)
}

func (p *productionDashboardOSS) UploadObject(ctx context.Context, in dashapp.AdminUploadInput) (*dashdomain.OSSObjectAdminDetail, error) {
	svc, err := p.ensure(ctx)
	if err != nil {
		return nil, err
	}
	return svc.AdminUploadObject(ctx, in)
}

type dashboardOSSBucketDeleteRequest struct {
	ID    string `json:"id"`
	Force bool   `json:"force"`
}

// DashboardOSSBucketCreate handles POST /oss/buckets/create.
func (h *Handler) DashboardOSSBucketCreate(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardOSSManage)
	if !decision.Allow {
		return
	}
	if h.DashboardOSS == nil {
		writeJSON(c, http.StatusServiceUnavailable, map[string]any{"allowed": false, "code": "oss_unavailable"})
		return
	}
	var req dashdomain.OSSBucketCreateRequest
	if err := json.Unmarshal(c.Request.Body(), &req); err != nil {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "invalid_request", "reason": "invalid bucket JSON"})
		return
	}
	bucket, err := h.DashboardOSS.CreateBucket(ctx, req)
	if err != nil {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "bucket_create_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "data": bucket})
}

// DashboardOSSBucketDelete handles POST /oss/buckets/delete.
func (h *Handler) DashboardOSSBucketDelete(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardOSSManage)
	if !decision.Allow {
		return
	}
	if h.DashboardOSS == nil {
		writeJSON(c, http.StatusServiceUnavailable, map[string]any{"allowed": false, "code": "oss_unavailable"})
		return
	}
	var req dashboardOSSBucketDeleteRequest
	if err := json.Unmarshal(c.Request.Body(), &req); err != nil {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "invalid_request", "reason": "invalid bucket JSON"})
		return
	}
	if req.ID == "" {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "bucket_id_required"})
		return
	}
	if err := h.DashboardOSS.DeleteBucket(ctx, req.ID, req.Force); err != nil {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "bucket_delete_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "id": req.ID})
}

// DashboardOSSUpload handles multipart POST /oss/upload. Form fields mirror
// the legacy /dashboard/api/oss/buckets/:id/upload contract: file (required),
// bucket_id (required), visibility, chat_session_id, filename.
func (h *Handler) DashboardOSSUpload(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardOSSManage)
	if !decision.Allow {
		return
	}
	if h.DashboardOSS == nil {
		writeJSON(c, http.StatusServiceUnavailable, map[string]any{"allowed": false, "code": "oss_unavailable"})
		return
	}
	bucketID := string(c.PostForm("bucket_id"))
	if bucketID == "" {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "bucket_required"})
		return
	}
	header, err := c.FormFile("file")
	if err != nil || header == nil {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "file_required"})
		return
	}
	file, err := header.Open()
	if err != nil {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "file_unreadable"})
		return
	}
	defer file.Close()
	object, err := h.DashboardOSS.UploadObject(ctx, dashapp.AdminUploadInput{
		BucketID:      bucketID,
		Visibility:    string(c.PostForm("visibility")),
		ChatSessionID: string(c.PostForm("chat_session_id")),
		Filename:      string(c.PostForm("filename")),
		File:          file,
		Header:        header,
	})
	if err != nil {
		switch {
		case errors.Is(err, dashapp.ErrAdminUploadUnavailable):
			writeJSON(c, http.StatusServiceUnavailable, map[string]any{"allowed": false, "code": "admin_upload_unavailable"})
		case errors.Is(err, dashapp.ErrAdminUploadBucketRequired):
			writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "bucket_required"})
		default:
			writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "upload_failed", "reason": err.Error()})
		}
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "data": object})
}
