package hertzadapter

import (
	"context"
	"net/http"
	"strings"

	"github.com/cloudwego/hertz/pkg/app"

	agentmodel "github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

// DashboardAIProviderPlugins handles POST /dashboard/ai/provider-plugins/list.
// It exposes the managed provider-plugin groups (versions, install state and
// credentials) for the Applet AI provider surface.
func (h *Handler) DashboardAIProviderPlugins(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.DashboardAI == nil {
		writeJSON(c, http.StatusServiceUnavailable, map[string]any{"allowed": false, "code": "ai_unavailable"})
		return
	}
	resp, err := h.DashboardAI.ListProviderPlugins(ctx)
	if err != nil {
		writeAICommandError(c, err)
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "data": resp})
}

// DashboardAIProviderPluginActivate handles POST .../activate.
func (h *Handler) DashboardAIProviderPluginActivate(ctx context.Context, c *app.RequestContext) {
	if !h.aiManage(c) {
		return
	}
	var req agentmodel.ActivateProviderPluginRequest
	if !decodeAICommand(c, &req) {
		return
	}
	req.PluginId = strings.TrimSpace(req.PluginId)
	if req.PluginId == "" {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "plugin_id_required"})
		return
	}
	resp, err := h.DashboardAI.ActivateProviderPlugin(ctx, &req)
	if err != nil {
		writeAICommandError(c, err)
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "data": resp})
}

// DashboardAIProviderPluginDeactivate handles POST .../deactivate.
func (h *Handler) DashboardAIProviderPluginDeactivate(ctx context.Context, c *app.RequestContext) {
	if !h.aiManage(c) {
		return
	}
	var req agentmodel.DeactivateProviderPluginRequest
	if !decodeAICommand(c, &req) {
		return
	}
	req.PluginId = strings.TrimSpace(req.PluginId)
	if req.PluginId == "" {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "plugin_id_required"})
		return
	}
	resp, err := h.DashboardAI.DeactivateProviderPlugin(ctx, &req)
	if err != nil {
		writeAICommandError(c, err)
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "data": resp})
}

// DashboardAIProviderPluginRestart handles POST .../restart.
func (h *Handler) DashboardAIProviderPluginRestart(ctx context.Context, c *app.RequestContext) {
	if !h.aiManage(c) {
		return
	}
	var req agentmodel.RestartProviderPluginRequest
	if !decodeAICommand(c, &req) {
		return
	}
	req.PluginId = strings.TrimSpace(req.PluginId)
	if req.PluginId == "" {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "plugin_id_required"})
		return
	}
	resp, err := h.DashboardAI.RestartProviderPlugin(ctx, &req)
	if err != nil {
		writeAICommandError(c, err)
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "data": resp})
}

// DashboardAIProviderPluginUninstall handles POST .../uninstall.
func (h *Handler) DashboardAIProviderPluginUninstall(ctx context.Context, c *app.RequestContext) {
	if !h.aiManage(c) {
		return
	}
	var req agentmodel.UninstallProviderPluginRequest
	if !decodeAICommand(c, &req) {
		return
	}
	req.PluginId = strings.TrimSpace(req.PluginId)
	if req.PluginId == "" {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "plugin_id_required"})
		return
	}
	resp, err := h.DashboardAI.UninstallProviderPlugin(ctx, &req)
	if err != nil {
		writeAICommandError(c, err)
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "data": resp})
}

type dashboardAIPluginJobRequest struct {
	JobID string `json:"job_id"`
}

// DashboardAIProviderPluginJobStatus handles POST .../install-status.
func (h *Handler) DashboardAIProviderPluginJobStatus(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.DashboardAI == nil {
		writeJSON(c, http.StatusServiceUnavailable, map[string]any{"allowed": false, "code": "ai_unavailable"})
		return
	}
	var req dashboardAIPluginJobRequest
	if !decodeAICommand(c, &req) {
		return
	}
	req.JobID = strings.TrimSpace(req.JobID)
	if req.JobID == "" {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "job_id_required"})
		return
	}
	resp, err := h.DashboardAI.ProviderPluginInstallJob(ctx, req.JobID)
	if err != nil {
		writeAICommandError(c, err)
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "data": resp})
}
