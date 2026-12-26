package dashboard

import (
	"context"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

// Enrollment admin endpoints. Authorization and error mapping are applied by
// pluginEndpoint; these methods add explicit audit records (the auth wrapper
// does not write audit). Audit detail never contains token material.

func (h *dashboardHandler) issueEnrollmentToken(ctx context.Context, req *model.IssueProviderPluginEnrollmentTokenRequest) (*model.IssueProviderPluginEnrollmentTokenResponse, error) {
	resp, err := h.sub.pluginSvc.IssueEnrollmentToken(ctx, req)
	if err != nil {
		return nil, err
	}
	h.auditEnrollment(ctx, "provider_plugin_enrollment_issue", enrollmentTarget(req.GetInstallationId(), req.GetPluginId(), req.GetVersion()))
	return resp, nil
}

func (h *dashboardHandler) rotateEnrollmentToken(ctx context.Context, req *model.RotateProviderPluginEnrollmentTokenRequest) (*model.RotateProviderPluginEnrollmentTokenResponse, error) {
	resp, err := h.sub.pluginSvc.RotateEnrollmentToken(ctx, req)
	if err != nil {
		return nil, err
	}
	h.auditEnrollment(ctx, "provider_plugin_enrollment_rotate", enrollmentTarget(req.GetInstallationId(), req.GetPluginId(), req.GetVersion()))
	return resp, nil
}

func (h *dashboardHandler) listEnrollmentTokens(ctx context.Context, req *model.ListProviderPluginEnrollmentTokensRequest) (*model.ListProviderPluginEnrollmentTokensResponse, error) {
	return h.sub.pluginSvc.ListEnrollmentTokens(ctx, req)
}

func (h *dashboardHandler) revokeEnrollmentToken(ctx context.Context, req *model.RevokeProviderPluginEnrollmentTokenRequest) (*model.RevokeProviderPluginEnrollmentTokenResponse, error) {
	resp, err := h.sub.pluginSvc.RevokeEnrollmentToken(ctx, req)
	if err != nil {
		return nil, err
	}
	target := req.GetTokenId()
	if target == "" {
		target = req.GetInstallationId()
	}
	h.auditEnrollment(ctx, "provider_plugin_enrollment_revoke", "target="+target)
	return resp, nil
}

func (h *dashboardHandler) auditEnrollment(ctx context.Context, action, detail string) {
	claims := getClaims(ctx)
	if claims == nil || h.sub.auditSvc == nil {
		return
	}
	h.sub.auditSvc.RecordAudit(ctx, claims.AdminID, claims.Username, action, "provider_plugin",
		detail, getClientIP(ctx), getUserAgent(ctx))
}

func enrollmentTarget(installationID, pluginID, version string) string {
	if installationID != "" {
		return "installation_id=" + installationID
	}
	return "plugin=" + pluginID + "@" + version
}
