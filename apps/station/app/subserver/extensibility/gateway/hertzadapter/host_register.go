package hertzadapter

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"

	"github.com/cloudwego/hertz/pkg/app"

	"github.com/peers-labs/peers-touch/station/app/subserver/extensibility/gateway"
)

// PathHostRegister is the first-party Host (Desktop/Mobile kernel) control
// route that projects a verified local installation into the Station catalog.
//
// Unlike PathPluginsInstall it is authenticated by the user's Station session
// JWT behind frame RequireJWT (the owner/Dashboard identity plane, D15
// "Dashboard JWT 中间件保留"), NOT by a plugin delegated token. This breaks
// the bootstrap circularity: Service.Issue only mints a delegated token for an
// existing enabled+consented catalog policy, so a brand-new plugin cannot
// create its own first policy through the plugin gateway. The Host performs
// that trusted registration on the owner's behalf after verified install.
const PathHostRegister = "/api/v1/extensibility/host/plugins/install"

// HostRegister handles POST /api/v1/extensibility/host/plugins/install.
// The route MUST be mounted behind hertzauth.RequireJWT; this handler only
// reads the verified subject/role the middleware injected and enforces
// owner/admin server-side. The request body is never trusted for identity or
// role.
func (h *Handler) HostRegister(ctx context.Context, c *app.RequestContext) {
	subject := h.Subject(c)
	if strings.TrimSpace(subject) == "" {
		writeJSON(c, http.StatusUnauthorized, map[string]any{
			"allowed": false, "code": gateway.CodeTokenInvalid,
			"reason": "authenticated owner/admin session required",
		})
		return
	}
	// The JWT role attribute is only a fallback; when the composition root
	// installs the authoritative PTID->role resolver (owner allowlist /
	// durable roster) it is decisive, matching Service.Issue.
	fallback := gateway.RoleAnonymous
	if h.RoleExtractor != nil {
		fallback = h.RoleExtractor(c)
	}
	role := fallback
	if h.Service != nil {
		role = h.Service.ResolveSubjectRole(ctx, subject, fallback)
	}
	if role != gateway.RoleOwner && role != gateway.RoleAdmin {
		writeJSON(c, http.StatusForbidden, map[string]any{
			"allowed": false, "code": gateway.CodeRoleForbidden,
			"reason": "owner/admin role required for host registration",
		})
		return
	}

	var req installPolicyRequest
	if len(c.Request.Body()) > 0 {
		if err := json.Unmarshal(c.Request.Body(), &req); err != nil {
			writeJSON(c, http.StatusBadRequest, map[string]any{
				"allowed": false, "code": "bad_request", "reason": err.Error(),
			})
			return
		}
	}
	entry, err := buildCatalogEntry(req)
	if err != nil {
		writeJSON(c, http.StatusBadRequest, map[string]any{
			"allowed": false, "code": "invalid_policy", "reason": err.Error(),
		})
		return
	}
	writer, ok := h.Service.Catalog.(gateway.PolicyWriter)
	if !ok {
		writeJSON(c, http.StatusNotImplemented, map[string]any{
			"allowed": false, "code": "catalog_not_writable",
		})
		return
	}
	pluginID := strings.TrimSpace(req.PluginID)
	version := strings.TrimSpace(req.PluginVersion)
	installation := strings.TrimSpace(req.Installation)
	if err := writer.RegisterPolicy(pluginID, version, installation, entry); err != nil {
		writeJSON(c, http.StatusInternalServerError, map[string]any{
			"allowed": false, "code": "policy_persist_failed", "reason": err.Error(),
		})
		return
	}
	h.recordHostAudit(subject, role, capPluginsInstall, pluginID, installation, true)
	writeJSON(c, http.StatusOK, map[string]any{
		"allowed": true,
		"installed": map[string]string{
			"pluginId": pluginID, "pluginVersion": version, "installationId": installation,
		},
		"authPlane": "host-session-jwt",
	})
}

// recordHostAudit writes an audit event for a session-JWT Host control action.
// It mirrors auditAdminMutation but attributes the verified JWT subject
// directly (there is no delegated token to verify).
func (h *Handler) recordHostAudit(subject string, role gateway.Role, capability, pluginID, installation string, allowed bool) {
	if h.Service == nil || h.Service.Audit == nil {
		return
	}
	h.Service.Audit.Record(gateway.AuditEvent{
		ResultCode:   gateway.CodeAllow,
		Allowed:      allowed,
		Capability:   capability,
		SubjectPTID:  subject,
		PluginID:     strings.TrimSpace(pluginID),
		Installation: strings.TrimSpace(installation),
	})
}
