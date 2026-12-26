package hertzadapter

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"

	"github.com/cloudwego/hertz/pkg/app"

	"github.com/peers-labs/peers-touch/station/app/subserver/extensibility/gateway"
)

const capDashboardSecurityManage = "admin.dashboard.security.manage"

// Owner management paths. These replace the local password-admin roster with
// peers-touch identities from the durable owner directory.
const (
	PathDashboardOwners       = "/api/v1/extensibility/dashboard/security/owners"
	PathDashboardOwnerAdd    = "/api/v1/extensibility/dashboard/security/owners/add"
	PathDashboardOwnerRemove = "/api/v1/extensibility/dashboard/security/owners/remove"
)

type dashboardOwnerRequest struct {
	PTID string `json:"ptid"`
}

func ownerDirectory(h *Handler) (gateway.OwnerDirectory, bool) {
	owners, ok := h.Service.Catalog.(gateway.OwnerDirectory)
	return owners, ok
}

func decodeOwnerRequest(c *app.RequestContext) (dashboardOwnerRequest, bool) {
	var req dashboardOwnerRequest
	if err := json.Unmarshal(c.Request.Body(), &req); err != nil {
		return req, false
	}
	req.PTID = strings.TrimSpace(req.PTID)
	return req, true
}

// DashboardOwnersList returns the durable Station owner roster.
func (h *Handler) DashboardOwnersList(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	owners, ok := ownerDirectory(h)
	if !ok {
		writeJSON(c, http.StatusNotImplemented, map[string]any{"allowed": false, "code": "owner_directory_unavailable"})
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "items": owners.ListOwners()})
}

// DashboardOwnerAdd grants owner to an existing peers-touch PTID.
func (h *Handler) DashboardOwnerAdd(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardSecurityManage)
	if !decision.Allow {
		return
	}
	owners, ok := ownerDirectory(h)
	if !ok {
		writeJSON(c, http.StatusNotImplemented, map[string]any{"allowed": false, "code": "owner_directory_unavailable"})
		return
	}
	req, ok := decodeOwnerRequest(c)
	if !ok {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "invalid_request"})
		return
	}
	if req.PTID == "" {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "ptid_required"})
		return
	}
	if err := owners.AddOwner(req.PTID); err != nil {
		writeJSON(c, http.StatusInternalServerError, map[string]any{"allowed": false, "code": "owner_add_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "ptid": req.PTID, "owners": owners.ListOwners()})
}

// DashboardOwnerRemove revokes owner. The last owner cannot be removed so the
// Station never loses its administrative anchor.
func (h *Handler) DashboardOwnerRemove(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardSecurityManage)
	if !decision.Allow {
		return
	}
	owners, ok := ownerDirectory(h)
	if !ok {
		writeJSON(c, http.StatusNotImplemented, map[string]any{"allowed": false, "code": "owner_directory_unavailable"})
		return
	}
	req, ok := decodeOwnerRequest(c)
	if !ok {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "invalid_request"})
		return
	}
	if req.PTID == "" {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "ptid_required"})
		return
	}
	if len(owners.ListOwners()) <= 1 {
		writeJSON(c, http.StatusConflict, map[string]any{"allowed": false, "code": "last_owner_protected"})
		return
	}
	if err := owners.RemoveOwner(req.PTID); err != nil {
		writeJSON(c, http.StatusInternalServerError, map[string]any{"allowed": false, "code": "owner_remove_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "ptid": req.PTID, "owners": owners.ListOwners()})
}
