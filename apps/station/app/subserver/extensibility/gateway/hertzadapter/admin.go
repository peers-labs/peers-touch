package hertzadapter

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"

	"github.com/cloudwego/hertz/pkg/app"

	"github.com/peers-labs/peers-touch/station/app/subserver/extensibility/gateway"
)

// Admin paths mirror the peers.dashboard applet manifest service allowlist.
const (
	PathOverview         = "/api/v1/extensibility/overview"
	PathPlugins          = "/api/v1/extensibility/plugins"
	PathPluginsInstall   = "/api/v1/extensibility/plugins/install"
	PathPluginsUninstall = "/api/v1/extensibility/plugins/uninstall"
	PathRevocations      = "/api/v1/extensibility/revocations"
)

// Admin capability ids (must match admin-scope.ts and the dashboard manifest).
const (
	capOverviewRead     = "admin.overview.read"
	capPluginsRead      = "admin.plugins.read"
	capPluginsInstall   = "admin.plugins.install"
	capPluginsUninstall = "admin.plugins.uninstall"
	capGatewayRevoke    = "admin.gateway.revoke"
)

// authorizeAdmin runs the D15 chain for a fixed admin capability using the
// delegated bearer token. The role/min-role are derived server-side from the
// signed token claim / RoleResolver and the verified grant — the request body
// is never trusted for identity or role.
func (h *Handler) authorizeAdmin(ctx context.Context, c *app.RequestContext, capability string) (gateway.Decision, string) {
	token := bearerToken(string(c.GetHeader("Authorization")))
	if token == "" {
		d := gateway.Decision{Allow: false, Code: gateway.CodeTokenInvalid, Reason: "missing bearer token"}
		writeDecision(c, http.StatusUnauthorized, d)
		return d, ""
	}
	decision := h.Service.Adjudicate(ctx, token, gateway.CallRequest{
		Capability: capability,
		Scope:      capability,
		RequestID:  requestIDFrom(c),
	})
	status := http.StatusForbidden
	switch decision.Code {
	case gateway.CodeAllow:
		status = http.StatusOK
	case gateway.CodeTokenInvalid:
		status = http.StatusUnauthorized
	case gateway.CodeQuotaExceeded:
		status = http.StatusTooManyRequests
	}
	if !decision.Allow {
		writeDecision(c, status, decision)
	}
	return decision, token
}

// Overview handles GET /api/v1/extensibility/overview.
func (h *Handler) Overview(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capOverviewRead)
	if !decision.Allow {
		return
	}
	lister, ok := h.Service.Catalog.(gateway.PolicyLister)
	if !ok {
		writeJSON(c, http.StatusNotImplemented, map[string]any{
			"allowed": false, "code": "catalog_not_listable",
		})
		return
	}
	policies := lister.ListPolicies()
	overview := map[string]any{
		"pluginCount":         len(policies),
		"enabledCount":        0,
		"pendingConsentCount": 0,
		"revokedTokenCount":   0,
	}
	enabled, pending := 0, 0
	for _, p := range policies {
		if p.Install.Enabled {
			enabled++
		}
		if !p.Install.Consent {
			pending++
		}
	}
	overview["enabledCount"] = enabled
	overview["pendingConsentCount"] = pending
	if h.Service.Revocation != nil {
		if counter, ok := h.Service.Revocation.(gateway.RevocationCounter); ok {
			overview["revokedTokenCount"] = counter.RevocationCount()
		}
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "overview": overview})
}

// Plugins handles GET /api/v1/extensibility/plugins.
func (h *Handler) Plugins(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capPluginsRead)
	if !decision.Allow {
		return
	}
	lister, ok := h.Service.Catalog.(gateway.PolicyLister)
	if !ok {
		writeJSON(c, http.StatusNotImplemented, map[string]any{
			"allowed": false, "code": "catalog_not_listable",
		})
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "plugins": lister.ListPolicies()})
}

type revokeRequest struct {
	JTI           string `json:"jti"`
	Installation  string `json:"installationId"`
	PluginID      string `json:"pluginId"`
	PluginVersion string `json:"pluginVersion"`
}

// Revocations handles POST /api/v1/extensibility/revocations. It applies one of
// the three D15 revocation granularities after admin authorization.
func (h *Handler) Revocations(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capGatewayRevoke)
	if !decision.Allow {
		return
	}
	var req revokeRequest
	if len(c.Request.Body()) > 0 {
		if err := json.Unmarshal(c.Request.Body(), &req); err != nil {
			writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "bad_request"})
			return
		}
	}
	revoked := map[string]bool{}
	switch {
	case strings.TrimSpace(req.JTI) != "":
		h.Service.Revocation.RevokeJTI(req.JTI)
		revoked["jti"] = true
	case strings.TrimSpace(req.Installation) != "":
		h.Service.Revocation.RevokeInstallation(req.Installation)
		revoked["installation"] = true
	case strings.TrimSpace(req.PluginID) != "" && strings.TrimSpace(req.PluginVersion) != "":
		h.Service.Revocation.RevokePluginVersion(req.PluginID, req.PluginVersion)
		revoked["pluginVersion"] = true
	default:
		writeJSON(c, http.StatusBadRequest, map[string]any{
			"allowed": false, "code": "revocation_target_required",
			"reason": "provide jti, installationId, or pluginId+pluginVersion",
		})
		return
	}
	// Surface durability failures: an in-memory revocation that cannot be
	// persisted must not be reported as durably applied.
	if flusher, ok := h.Service.Revocation.(gateway.RevocationFlusher); ok {
		if err := flusher.Flush(); err != nil {
			writeJSON(c, http.StatusInternalServerError, map[string]any{
				"allowed": false, "code": "revocation_persist_failed", "reason": err.Error(),
			})
			return
		}
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "revoked": revoked})
}

func requestIDFrom(c *app.RequestContext) string {
	if v := string(c.GetHeader("X-Request-Id")); v != "" {
		return v
	}
	return string(c.GetHeader("X-Request-ID"))
}
