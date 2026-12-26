// Package hertzadapter exposes the D15 gateway service over Hertz.
//
// It is a transport adapter only: all security decisions stay in the parent
// gateway package. The hosting subserver registers these handlers behind its
// existing jwtWrapper and supplies a SubjectExtractor that reads the
// authenticated principal from the request context — the adapter never trusts
// a client-supplied subject.
package hertzadapter

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/cloudwego/hertz/pkg/app"

	"github.com/peers-labs/peers-touch/station/app/subserver/extensibility/gateway"
)

// SubjectExtractor returns the authenticated subject PTID for a request. The
// production wiring provides the JWT-wrapper principal; tests may provide a
// deterministic extractor.
type SubjectExtractor func(c *app.RequestContext) string

// Handler holds the HTTP adapter.
type Handler struct {
	Service *gateway.Service
	Subject SubjectExtractor
	// RoleExtractor derives the authenticated user's role for issue-time
	// enforcement. Optional; when nil the service's RoleResolver / zero role is
	// used.
	RoleExtractor RoleExtractor
	// Dashboard supplies first-party Dashboard applet read models. Tests inject
	// a deterministic query; production wiring lazily builds Station services.
	Dashboard DashboardQuery
	// DashboardMaintenance supplies privileged actor repair/reset commands.
	DashboardMaintenance DashboardMaintenance
	// DashboardRelay supplies Station Relay attachment read/lifecycle operations.
	DashboardRelay DashboardRelay
	// DashboardAccessGate supplies access policy and invite-code operations.
	DashboardAccessGate DashboardAccessGate
	// DashboardFederation supplies federation management via the federation subserver.
	DashboardFederation DashboardFederation
	// DashboardAI supplies the station AI provider read model.
	DashboardAI DashboardAI
	// DashboardOSS supplies OSS buckets/usage/audit read models.
	DashboardOSS DashboardOSS
}

// RoleExtractor returns the trusted Station role for the authenticated request.
type RoleExtractor func(c *app.RequestContext) gateway.Role

// New creates a handler with a subject extractor.
func New(service *gateway.Service, subject SubjectExtractor) *Handler {
	if subject == nil {
		subject = func(*app.RequestContext) string { return "" }
	}
	return &Handler{Service: service, Subject: subject}
}

type issueRequest struct {
	PluginID      string   `json:"pluginId"`
	PluginVersion string   `json:"pluginVersion"`
	Installation  string   `json:"installationId"`
	DeviceID      string   `json:"deviceId"`
	Scopes        []string `json:"scopes"`
	TTLSeconds    int64    `json:"ttlSeconds"`
}

type issueResponse struct {
	Token     string `json:"token"`
	ExpiresAt string `json:"expiresAt"`
}

// Issue handles POST /plugin-gateway/tokens.
func (h *Handler) Issue(ctx context.Context, c *app.RequestContext) {
	subject := h.Subject(c)
	if subject == "" {
		writeJSON(c, http.StatusUnauthorized, map[string]any{
			"allowed": false, "code": gateway.CodeTokenInvalid, "errorCode": int32(gateway.ProtoCode(gateway.CodeTokenInvalid)),
		})
		return
	}
	var req issueRequest
	if err := json.Unmarshal(c.Request.Body(), &req); err != nil {
		writeJSON(c, http.StatusBadRequest, map[string]any{"code": "bad_request", "reason": err.Error()})
		return
	}
	ttl := time.Duration(req.TTLSeconds) * time.Second
	var role gateway.Role
	if h.RoleExtractor != nil {
		role = h.RoleExtractor(c)
	}
	token, claims, err := h.Service.Issue(ctx, gateway.IssueInput{
		PluginID: req.PluginID, PluginVersion: req.PluginVersion, Installation: req.Installation,
		SubjectPTID: subject, DeviceID: req.DeviceID, Scopes: req.Scopes, TTL: ttl, Role: role,
	})
	if err != nil {
		code := gateway.CodeInstallUnavailable
		status := http.StatusForbidden
		var roleDenied *gateway.RoleDeniedError
		switch {
		case errors.As(err, &roleDenied):
			code = gateway.CodeRoleForbidden
		case strings.Contains(err.Error(), "consent"):
			code = gateway.CodeConsentMissing
		}
		writeJSON(c, status, map[string]any{
			"allowed": false, "code": code, "errorCode": int32(gateway.ProtoCode(code)), "reason": err.Error(),
		})
		return
	}
	writeJSON(c, http.StatusOK, issueResponse{Token: token, ExpiresAt: claims.ExpiresAt.Time.UTC().Format(time.RFC3339)})
}

type adjudicateRequest struct {
	Capability     string `json:"capability"`
	Service        string `json:"service"`
	Method         string `json:"method"`
	Path           string `json:"path"`
	Scope          string `json:"scope"`
	UserRole       string `json:"userRole"`
	RequiredRole   string `json:"requiredRole"`
	EPTrustCeiling *int   `json:"epTrustCeiling"`
	RequestID      string `json:"requestId"`
}

// Adjudicate handles POST /plugin-gateway/adjudicate. The delegated token is
// read from the Authorization: Bearer header.
func (h *Handler) Adjudicate(ctx context.Context, c *app.RequestContext) {
	token := bearerToken(string(c.GetHeader("Authorization")))
	if token == "" {
		writeDecision(c, http.StatusUnauthorized, gateway.Decision{
			Allow: false, Code: gateway.CodeTokenInvalid, Reason: "missing bearer token",
		})
		return
	}
	var req adjudicateRequest
	if len(c.Request.Body()) > 0 {
		if err := json.Unmarshal(c.Request.Body(), &req); err != nil {
			writeJSON(c, http.StatusBadRequest, map[string]any{"code": "bad_request", "reason": err.Error()})
			return
		}
	}
	call := gateway.CallRequest{
		Capability: req.Capability, Service: req.Service, Method: req.Method, Path: req.Path,
		Scope: req.Scope, UserRole: gateway.Role(req.UserRole), RequiredRole: gateway.Role(req.RequiredRole),
		RequestID: req.RequestID,
	}
	if req.EPTrustCeiling != nil {
		call.EPTrustConfigured = true
		call.EPTrustCeiling = gateway.TrustTier(*req.EPTrustCeiling)
	}
	decision := h.Service.Adjudicate(ctx, token, call)
	status := http.StatusForbidden
	switch decision.Code {
	case gateway.CodeAllow:
		status = http.StatusOK
	case gateway.CodeTokenInvalid:
		status = http.StatusUnauthorized
	case gateway.CodeQuotaExceeded:
		status = http.StatusTooManyRequests
	}
	writeDecision(c, status, decision)
}

func writeDecision(c *app.RequestContext, status int, d gateway.Decision) {
	writeJSON(c, status, map[string]any{
		"allowed":   d.Allow,
		"code":      d.Code,
		"errorCode": int32(gateway.ProtoCode(d.Code)),
		"reason":    d.Reason,
	})
}

func writeJSON(c *app.RequestContext, status int, payload any) {
	c.JSON(status, payload)
}

func bearerToken(header string) string {
	const prefix = "Bearer "
	if len(header) > len(prefix) && strings.EqualFold(header[:len(prefix)], prefix) {
		return strings.TrimSpace(header[len(prefix):])
	}
	return ""
}
