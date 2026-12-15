package hertzadapter

import (
	"context"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"

	"github.com/cloudwego/hertz/pkg/app"

	"github.com/peers-labs/peers-touch/station/app/subserver/extensibility/gateway"
)

// installPolicyRequest is the trusted admin/Host registration payload for a
// verified plugin grant + install projection. The gateway never derives this
// from a plugin request: the caller must hold admin.plugins.install via the
// D15 chain (owner/admin). Cryptographic manifest verification is a separate
// hardening seam; this endpoint records the operator-verified policy.
type installPolicyRequest struct {
	PluginID      string `json:"pluginId"`
	PluginVersion string `json:"pluginVersion"`
	Installation  string `json:"installationId"`
	// Trust is a pointer so an omitted value cannot silently become L0
	// (TrustL0Official is the zero value). Omitted -> fail-safe L3.
	Trust           *int                 `json:"trust"`
	Capabilities    map[string]bool      `json:"capabilities"`
	CapabilityRoles map[string]string    `json:"capabilityRoles"`
	Rules           []installRuleRequest `json:"rules"`
	Install         installStateRequest  `json:"install"`
}

type installRuleRequest struct {
	Method       string `json:"method"`
	PathTemplate string `json:"pathTemplate"`
}

type installStateRequest struct {
	Exists         bool   `json:"exists"`
	Enabled        bool   `json:"enabled"`
	Consent        bool   `json:"consent"`
	InstallationID string `json:"installationId"`
}

type uninstallPolicyRequest struct {
	PluginID      string `json:"pluginId"`
	PluginVersion string `json:"pluginVersion"`
	Installation  string `json:"installationId"`
}

// Install registers/upserts a catalog policy (POST /plugins/install).
func (h *Handler) Install(ctx context.Context, c *app.RequestContext) {
	decision, token := h.authorizeAdmin(ctx, c, capPluginsInstall)
	if !decision.Allow {
		return
	}
	var req installPolicyRequest
	if err := json.Unmarshal(c.Request.Body(), &req); err != nil {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "bad_request", "reason": err.Error()})
		return
	}
	entry, err := buildCatalogEntry(req)
	if err != nil {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "invalid_policy", "reason": err.Error()})
		return
	}
	writer, ok := h.Service.Catalog.(gateway.PolicyWriter)
	if !ok {
		writeJSON(c, http.StatusNotImplemented, map[string]any{"allowed": false, "code": "catalog_not_writable"})
		return
	}
	if err := writer.RegisterPolicy(strings.TrimSpace(req.PluginID), strings.TrimSpace(req.PluginVersion),
		strings.TrimSpace(req.Installation), entry); err != nil {
		writeJSON(c, http.StatusInternalServerError, map[string]any{"allowed": false, "code": "policy_persist_failed", "reason": err.Error()})
		return
	}
	h.auditAdminMutation(token, capPluginsInstall, req.PluginID, req.Installation, true)
	writeJSON(c, http.StatusOK, map[string]any{
		"allowed": true,
		"installed": map[string]string{
			"pluginId": req.PluginID, "pluginVersion": req.PluginVersion, "installationId": req.Installation,
		},
	})
}

// Uninstall removes a catalog policy (POST /plugins/uninstall).
func (h *Handler) Uninstall(ctx context.Context, c *app.RequestContext) {
	decision, token := h.authorizeAdmin(ctx, c, capPluginsUninstall)
	if !decision.Allow {
		return
	}
	var req uninstallPolicyRequest
	if err := json.Unmarshal(c.Request.Body(), &req); err != nil {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "bad_request", "reason": err.Error()})
		return
	}
	pluginID := strings.TrimSpace(req.PluginID)
	installation := strings.TrimSpace(req.Installation)
	if pluginID == "" {
		writeJSON(c, http.StatusBadRequest, map[string]any{
			"allowed": false, "code": "invalid_policy", "reason": "pluginId is required",
		})
		return
	}
	writer, ok := h.Service.Catalog.(gateway.PolicyWriter)
	if !ok {
		writeJSON(c, http.StatusNotImplemented, map[string]any{"allowed": false, "code": "catalog_not_writable"})
		return
	}
	removed := 0
	if installation != "" {
		if err := writer.RemovePolicy(pluginID, strings.TrimSpace(req.PluginVersion), installation); err != nil {
			writeJSON(c, http.StatusInternalServerError, map[string]any{"allowed": false, "code": "policy_persist_failed", "reason": err.Error()})
			return
		}
		removed = 1
	} else {
		n, err := writer.RemovePluginPolicies(pluginID, strings.TrimSpace(req.PluginVersion))
		if err != nil {
			writeJSON(c, http.StatusInternalServerError, map[string]any{"allowed": false, "code": "policy_persist_failed", "reason": err.Error()})
			return
		}
		removed = n
	}
	h.auditAdminMutation(token, capPluginsUninstall, pluginID, installation, true)
	writeJSON(c, http.StatusOK, map[string]any{
		"allowed": true,
		"uninstalled": map[string]any{
			"pluginId":       pluginID,
			"installationId": installation,
			"removed":        removed,
		},
	})
}

func buildCatalogEntry(req installPolicyRequest) (gateway.CatalogEntry, error) {
	pluginID := strings.TrimSpace(req.PluginID)
	version := strings.TrimSpace(req.PluginVersion)
	installation := strings.TrimSpace(req.Installation)
	if pluginID == "" || len(pluginID) > 128 || strings.ContainsAny(pluginID, "\x00") {
		return gateway.CatalogEntry{}, errInvalidPolicy("pluginId required and must be <=128 chars without NUL")
	}
	if version == "" || len(version) > 64 {
		return gateway.CatalogEntry{}, errInvalidPolicy("pluginVersion required (<=64 chars)")
	}
	if installation == "" || len(installation) > 128 || strings.ContainsAny(installation, "\x00") {
		return gateway.CatalogEntry{}, errInvalidPolicy("installationId required and must be <=128 chars without NUL")
	}

	trust := gateway.TrustL3Untrusted
	if req.Trust != nil {
		if *req.Trust < int(gateway.TrustL0Official) || *req.Trust > int(gateway.TrustL3Untrusted) {
			return gateway.CatalogEntry{}, errInvalidPolicy("trust must be 0..3")
		}
		trust = gateway.TrustTier(*req.Trust)
	}

	roles := make(map[string]gateway.Role, len(req.CapabilityRoles))
	for capID, rawRole := range req.CapabilityRoles {
		role := gateway.Role(strings.TrimSpace(rawRole))
		switch role {
		case gateway.RoleOwner, gateway.RoleAdmin, gateway.RoleMember, gateway.RoleAnonymous:
		default:
			return gateway.CatalogEntry{}, errInvalidPolicy("invalid role " + rawRole + " for capability " + capID)
		}
		roles[capID] = role
	}

	rules := make([]gateway.MethodPathRule, 0, len(req.Rules))
	for i, rule := range req.Rules {
		method := strings.ToUpper(strings.TrimSpace(rule.Method))
		template := strings.TrimSpace(rule.PathTemplate)
		if method == "" || template == "" {
			return gateway.CatalogEntry{}, errInvalidPolicy("rule[" + strconv.Itoa(i) + "] requires method and pathTemplate")
		}
		if !validRuleMethod(method) {
			return gateway.CatalogEntry{}, errInvalidPolicy("rule[" + strconv.Itoa(i) + "] has invalid method " + method)
		}
		if strings.Contains(template, "..") {
			return gateway.CatalogEntry{}, errInvalidPolicy("rule path must not contain '..'")
		}
		rules = append(rules, gateway.MethodPathRule{Method: method, PathTemplate: template})
	}

	installID := installation
	if strings.TrimSpace(req.Install.InstallationID) != "" {
		installID = strings.TrimSpace(req.Install.InstallationID)
	}
	return gateway.CatalogEntry{
		Grant: gateway.ManifestGrant{
			PluginID:             pluginID,
			Trust:                trust,
			DeclaredCapabilities: req.Capabilities,
			CapabilityRoles:      roles,
			Rules:                rules,
		},
		Install: gateway.InstallState{
			InstallationID: installID,
			Exists:         req.Install.Exists,
			Enabled:        req.Install.Enabled,
			Consent:        req.Install.Consent,
		},
	}, nil
}

func validRuleMethod(method string) bool {
	switch method {
	case "GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "*":
		return true
	default:
		return false
	}
}

func (h *Handler) auditAdminMutation(token, capability, pluginID, installation string, allowed bool) {
	if h.Service == nil || h.Service.Audit == nil {
		return
	}
	event := gateway.AuditEvent{
		ResultCode:   gateway.CodeAllow,
		Allowed:      allowed,
		Capability:   capability,
		PluginID:     strings.TrimSpace(pluginID),
		Installation: strings.TrimSpace(installation),
	}
	if h.Service.Issuer != nil && token != "" {
		if claims, err := h.Service.Issuer.Verify(token); err == nil && claims != nil {
			event.SubjectPTID = claims.SubjectPTID
		}
	}
	h.Service.Audit.Record(event)
}

type policyValidationError string

func (e policyValidationError) Error() string { return string(e) }

func errInvalidPolicy(message string) error { return policyValidationError(message) }
