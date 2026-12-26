package hertzadapter

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/cloudwego/hertz/pkg/app"

	nativeRelay "github.com/peers-labs/peers-touch/station/frame/core/plugin/native/relay"
)

// capDashboardRelayManage guards Relay attachment lifecycle commands
// (import/delete/retry). Listing stays under admin.dashboard.read.
const capDashboardRelayManage = "admin.dashboard.relay.manage"

const (
	PathDashboardRelayAttachments = "/api/v1/extensibility/dashboard/relay/attachments"
	PathDashboardRelayImport      = "/api/v1/extensibility/dashboard/relay/attachments/import"
	PathDashboardRelayDelete      = "/api/v1/extensibility/dashboard/relay/attachments/delete"
	PathDashboardRelayRetry       = "/api/v1/extensibility/dashboard/relay/attachments/retry"
)

// DashboardRelay is the command/query seam for Station Relay attachments. The
// production implementation delegates to the process-global attachment
// service registered by the Relay runtime, the same locator the Dashboard
// JWT subserver uses.
type DashboardRelay interface {
	ListAttachments(ctx context.Context) ([]nativeRelay.RelayAttachment, error)
	ImportAttachment(ctx context.Context, invitation nativeRelay.InvitationPackage) (*nativeRelay.RelayAttachment, error)
	DeleteAttachment(ctx context.Context, relayPeerID string) (*nativeRelay.RelayAttachment, error)
	RetryAttachment(ctx context.Context, relayPeerID string) (*nativeRelay.RelayAttachment, error)
}

type productionDashboardRelay struct{}

func newProductionDashboardRelay() DashboardRelay {
	return &productionDashboardRelay{}
}

func (p *productionDashboardRelay) service() (nativeRelay.AttachmentService, error) {
	svc := nativeRelay.AttachmentServiceSnapshot()
	if svc == nil {
		return nil, errors.New("relay attachment service unavailable")
	}
	return svc, nil
}

func (p *productionDashboardRelay) ListAttachments(ctx context.Context) ([]nativeRelay.RelayAttachment, error) {
	svc, err := p.service()
	if err != nil {
		return nil, err
	}
	return svc.ListAttachments(ctx)
}

func (p *productionDashboardRelay) ImportAttachment(ctx context.Context, invitation nativeRelay.InvitationPackage) (*nativeRelay.RelayAttachment, error) {
	svc, err := p.service()
	if err != nil {
		return nil, err
	}
	return svc.ImportAttachment(ctx, invitation)
}

func (p *productionDashboardRelay) DeleteAttachment(ctx context.Context, relayPeerID string) (*nativeRelay.RelayAttachment, error) {
	svc, err := p.service()
	if err != nil {
		return nil, err
	}
	return svc.DeleteAttachment(ctx, relayPeerID)
}

func (p *productionDashboardRelay) RetryAttachment(ctx context.Context, relayPeerID string) (*nativeRelay.RelayAttachment, error) {
	svc, err := p.service()
	if err != nil {
		return nil, err
	}
	return svc.RetryAttachment(ctx, relayPeerID)
}

type dashboardRelayMutationRequest struct {
	RelayPeerID string `json:"relay_peer_id"`
}

// DashboardRelayList handles GET /dashboard/relay/attachments.
func (h *Handler) DashboardRelayList(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.DashboardRelay == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "relay_unavailable"})
		return
	}
	items, err := h.DashboardRelay.ListAttachments(ctx)
	if err != nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "relay_query_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "items": items})
}

// DashboardRelayImport handles POST /dashboard/relay/attachments/import.
func (h *Handler) DashboardRelayImport(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRelayManage)
	if !decision.Allow {
		return
	}
	if h.DashboardRelay == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "relay_unavailable"})
		return
	}
	var invitation nativeRelay.InvitationPackage
	if err := json.Unmarshal(c.Request.Body(), &invitation); err != nil {
		writeJSON(c, 400, map[string]any{"allowed": false, "code": "invalid_request", "reason": "invalid invitation JSON"})
		return
	}
	attachment, err := h.DashboardRelay.ImportAttachment(ctx, invitation)
	if err != nil {
		writeRelayError(c, err)
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "data": attachment})
}

// DashboardRelayDelete handles POST /dashboard/relay/attachments/delete.
func (h *Handler) DashboardRelayDelete(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRelayManage)
	if !decision.Allow {
		return
	}
	h.relayMutate(ctx, c, func(ctx context.Context, id string) (*nativeRelay.RelayAttachment, error) {
		return h.DashboardRelay.DeleteAttachment(ctx, id)
	})
}

// DashboardRelayRetry handles POST /dashboard/relay/attachments/retry.
func (h *Handler) DashboardRelayRetry(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRelayManage)
	if !decision.Allow {
		return
	}
	h.relayMutate(ctx, c, func(ctx context.Context, id string) (*nativeRelay.RelayAttachment, error) {
		return h.DashboardRelay.RetryAttachment(ctx, id)
	})
}

func (h *Handler) relayMutate(
	ctx context.Context,
	c *app.RequestContext,
	mutate func(context.Context, string) (*nativeRelay.RelayAttachment, error),
) {
	if h.DashboardRelay == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "relay_unavailable"})
		return
	}
	var req dashboardRelayMutationRequest
	if err := json.Unmarshal(c.Request.Body(), &req); err != nil {
		writeJSON(c, 400, map[string]any{"allowed": false, "code": "invalid_request", "reason": "invalid JSON body"})
		return
	}
	if req.RelayPeerID == "" {
		writeJSON(c, 400, map[string]any{"allowed": false, "code": "relay_peer_id_required"})
		return
	}
	attachment, err := mutate(ctx, req.RelayPeerID)
	if err != nil {
		writeRelayError(c, err)
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "data": attachment})
}

func writeRelayError(c *app.RequestContext, err error) {
	switch {
	case errors.Is(err, nativeRelay.ErrAttachmentNotFound):
		writeJSON(c, 404, map[string]any{"allowed": false, "code": "attachment_not_found"})
	case errors.Is(err, nativeRelay.ErrInvalidInvitation), errors.Is(err, nativeRelay.ErrInvitationForStation):
		writeJSON(c, 400, map[string]any{"allowed": false, "code": "invalid_invitation", "reason": err.Error()})
	case errors.Is(err, nativeRelay.ErrAttachmentExists):
		writeJSON(c, 409, map[string]any{"allowed": false, "code": "attachment_exists", "reason": err.Error()})
	default:
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "relay_operation_failed", "reason": err.Error()})
	}
}
