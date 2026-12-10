package providerplugin

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	model "github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

// ErrEnrollmentAmbiguous signals a locator matches multiple generations.
var ErrEnrollmentAmbiguous = errors.New("multiple plugin generations match; specify installation_id or version")

func (m *Manager) requireTokens() (*TokenService, error) {
	if m.tokens == nil {
		return nil, &EnrollmentError{Kind: EnrollmentUnavailable, Reason: "enrollment service not configured"}
	}
	return m.tokens, nil
}

// resolveEnrollmentInstallation locates one generation from the request.
func (m *Manager) resolveEnrollmentInstallation(ctx context.Context, installationID, pluginID, version string) (*persistence.ProviderPluginInstallation, error) {
	if id := strings.TrimSpace(installationID); id != "" {
		return m.repo.GetByID(ctx, id)
	}
	pluginID = strings.TrimSpace(pluginID)
	version = strings.TrimSpace(version)
	if pluginID == "" {
		return nil, &EnrollmentError{Kind: EnrollmentInvalid, Reason: "installation_id or plugin_id is required"}
	}
	if version != "" {
		return m.repo.Get(ctx, pluginID, version)
	}
	rows, err := m.repo.ListByPlugin(ctx, pluginID)
	if err != nil {
		return nil, err
	}
	if len(rows) != 1 {
		return nil, ErrEnrollmentAmbiguous
	}
	return &rows[0], nil
}

func enrollmentTokenInfo(row *persistence.ProviderPluginEnrollmentToken) *model.ProviderPluginEnrollmentTokenInfo {
	if row == nil {
		return nil
	}
	info := &model.ProviderPluginEnrollmentTokenInfo{
		TokenId:        row.TokenID,
		TokenPrefix:    TokenPlainPrefix + row.TokenID,
		Status:         row.Status,
		PluginId:       row.PluginID,
		Version:        row.Version,
		InstallationId: row.InstallationID,
		KeyVersion:     row.KeyVersion,
		CreatedAtUnix:  row.CreatedAt.Unix(),
	}
	if row.LastUsedAt != nil {
		info.LastUsedAtUnix = row.LastUsedAt.Unix()
	}
	if row.GraceUntil != nil {
		info.GraceUntilUnix = row.GraceUntil.Unix()
	}
	if row.RevokedAt != nil {
		info.RevokedAtUnix = row.RevokedAt.Unix()
	}
	return info
}

// IssueEnrollmentToken creates a token only when the generation has no active.
func (m *Manager) IssueEnrollmentToken(ctx context.Context, req *model.IssueProviderPluginEnrollmentTokenRequest) (*model.IssueProviderPluginEnrollmentTokenResponse, error) {
	tokens, err := m.requireTokens()
	if err != nil {
		return nil, err
	}
	inst, err := m.resolveEnrollmentInstallation(ctx, req.GetInstallationId(), req.GetPluginId(), req.GetVersion())
	if err != nil {
		return nil, err
	}
	issued, err := tokens.Issue(ctx, inst.ID, "admin")
	if err != nil {
		return nil, err
	}
	return &model.IssueProviderPluginEnrollmentTokenResponse{
		Token:          enrollmentTokenInfo(issued.Token),
		PlaintextToken: issued.Plaintext,
	}, nil
}

// RotateEnrollmentToken rotates the active token and returns the new plaintext.
func (m *Manager) RotateEnrollmentToken(ctx context.Context, req *model.RotateProviderPluginEnrollmentTokenRequest) (*model.RotateProviderPluginEnrollmentTokenResponse, error) {
	tokens, err := m.requireTokens()
	if err != nil {
		return nil, err
	}
	inst, err := m.resolveEnrollmentInstallation(ctx, req.GetInstallationId(), req.GetPluginId(), req.GetVersion())
	if err != nil {
		return nil, err
	}
	issued, previous, err := tokens.Rotate(ctx, inst.ID, "admin")
	if err != nil {
		return nil, err
	}
	resp := &model.RotateProviderPluginEnrollmentTokenResponse{
		Token:          enrollmentTokenInfo(issued.Token),
		PlaintextToken: issued.Plaintext,
	}
	if previous != nil {
		resp.Previous = enrollmentTokenInfo(previous.Token)
	}
	return resp, nil
}

// ListEnrollmentTokens returns metadata only (never secrets).
func (m *Manager) ListEnrollmentTokens(ctx context.Context, req *model.ListProviderPluginEnrollmentTokensRequest) (*model.ListProviderPluginEnrollmentTokensResponse, error) {
	if _, err := m.requireTokens(); err != nil {
		return nil, err
	}
	includeRotated := req.GetIncludeRotated()
	var rows []persistence.ProviderPluginEnrollmentToken
	if id := strings.TrimSpace(req.GetInstallationId()); id != "" {
		got, err := m.tokens.tokens.ListByInstallation(ctx, id, includeRotated)
		if err != nil {
			return nil, err
		}
		rows = got
	} else {
		pluginID := strings.TrimSpace(req.GetPluginId())
		if pluginID == "" {
			return nil, &EnrollmentError{Kind: EnrollmentInvalid, Reason: "installation_id or plugin_id is required"}
		}
		installations, err := m.repo.ListByPlugin(ctx, pluginID)
		if err != nil {
			return nil, err
		}
		for _, inst := range installations {
			if v := strings.TrimSpace(req.GetVersion()); v != "" && inst.Version != v {
				continue
			}
			got, err := m.tokens.tokens.ListByInstallation(ctx, inst.ID, includeRotated)
			if err != nil {
				return nil, err
			}
			rows = append(rows, got...)
		}
	}
	resp := &model.ListProviderPluginEnrollmentTokensResponse{Tokens: make([]*model.ProviderPluginEnrollmentTokenInfo, 0, len(rows))}
	for i := range rows {
		resp.Tokens = append(resp.Tokens, enrollmentTokenInfo(&rows[i]))
	}
	return resp, nil
}

// RevokeEnrollmentToken revokes one token or a whole generation.
func (m *Manager) RevokeEnrollmentToken(ctx context.Context, req *model.RevokeProviderPluginEnrollmentTokenRequest) (*model.RevokeProviderPluginEnrollmentTokenResponse, error) {
	tokens, err := m.requireTokens()
	if err != nil {
		return nil, err
	}
	tokenID := strings.TrimSpace(req.GetTokenId())
	installationID := strings.TrimSpace(req.GetInstallationId())
	var generation *persistence.ProviderPluginInstallation
	if installationID != "" {
		// Validate the generation exists before revoking.
		row, err := m.repo.GetByID(ctx, installationID)
		if err != nil {
			return nil, err
		}
		generation = row
	}
	if err := tokens.Revoke(ctx, tokenID, installationID, req.GetReason()); err != nil {
		return nil, err
	}
	// Revocation must forcibly stop the running generation so the old token
	// cannot keep serving; the next spawn re-evaluates admission.
	if generation != nil && tokenID == "" {
		mu := m.lockFor(generation.PluginID)
		mu.Lock()
		m.stopHandleLocked(ctx, generation.PluginID, generation.Version)
		mu.Unlock()
	}
	var row *persistence.ProviderPluginEnrollmentToken
	switch {
	case tokenID != "":
		// RevokeToken validated existence; fetch by hash is not possible here,
		// so return a minimal identifier projection.
		row = &persistence.ProviderPluginEnrollmentToken{TokenID: tokenID, Status: persistence.EnrollmentTokenRevoked, RevokedAt: ptrTime(time.Now().UTC())}
	case installationID != "":
		if active, err := m.tokens.tokens.ActiveByInstallation(ctx, installationID); err == nil {
			row = active
			row.Status = persistence.EnrollmentTokenRevoked
		}
	}
	return &model.RevokeProviderPluginEnrollmentTokenResponse{Token: enrollmentTokenInfo(row)}, nil
}

func ptrTime(t time.Time) *time.Time { return &t }
