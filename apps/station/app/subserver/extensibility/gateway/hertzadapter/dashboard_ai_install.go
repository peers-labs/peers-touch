package hertzadapter

import (
	"context"
	"net/http"
	"strings"

	"github.com/cloudwego/hertz/pkg/app"

	agentmodel "github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

// DashboardAIInstall handles POST /dashboard/ai/install/start for CLI adapters.
func (h *Handler) DashboardAIInstall(ctx context.Context, c *app.RequestContext) {
	if !h.aiManage(c) {
		return
	}
	var req agentmodel.InstallProviderRequest
	if !decodeAICommand(c, &req) {
		return
	}
	if strings.TrimSpace(req.ProviderId) == "" {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "provider_id_required"})
		return
	}
	resp, err := h.DashboardAI.InstallProvider(ctx, &req)
	if err != nil {
		writeAICommandError(c, err)
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "data": resp})
}

// DashboardAIInstallStatus handles POST /dashboard/ai/install/status.
func (h *Handler) DashboardAIInstallStatus(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.DashboardAI == nil {
		writeJSON(c, http.StatusServiceUnavailable, map[string]any{"allowed": false, "code": "ai_unavailable"})
		return
	}
	var req agentmodel.ProviderInstallStatusRequest
	if !decodeAICommand(c, &req) {
		return
	}
	if strings.TrimSpace(req.ProviderId) == "" {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "provider_id_required"})
		return
	}
	resp, err := h.DashboardAI.InstallStatus(ctx, &req)
	if err != nil {
		writeAICommandError(c, err)
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "data": resp})
}
