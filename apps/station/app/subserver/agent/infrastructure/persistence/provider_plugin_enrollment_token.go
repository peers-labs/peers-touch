// Changelog:
// 2026-12-09 — Initial creation: PPL-D11 enrollment tokens bound to one
// installation generation. Each row stores both a sha256 lookup hash and a
// KEK AEAD envelope ciphertext so Manager can unseal and re-inject the same
// plaintext after a Station restart.

package persistence

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"
)

// Token statuses are the three-state vocabulary (grace is a time window on
// rotated, not a separate status).
const (
	EnrollmentTokenActive  = "active"
	EnrollmentTokenRotated = "rotated"
	EnrollmentTokenRevoked = "revoked"
)

// Bounded enrollment failure categories persisted on the installation.
const (
	ProviderPluginErrorEnrollmentInvalid     = "enrollment_invalid"
	ProviderPluginErrorEnrollmentRevoked     = "enrollment_revoked"
	ProviderPluginErrorEnrollmentTimeout     = "enrollment_timeout"
	ProviderPluginErrorEnrollmentUnsupported = "enrollment_unsupported"
	ProviderPluginErrorEnrollmentUnavailable = "enrollment_unavailable"
)

// ErrEnrollmentTokenNotFound is returned when a token row is missing.
var ErrEnrollmentTokenNotFound = errors.New("provider plugin enrollment token not found")

// ProviderPluginEnrollmentToken maps to
// agent_provider_plugin_enrollment_tokens.
type ProviderPluginEnrollmentToken struct {
	TokenID         string     `gorm:"primaryKey;type:varchar(32)" json:"tokenId"`
	TokenHash       string     `gorm:"column:token_hash;not null;type:char(64);uniqueIndex:uq_enrollment_token_hash" json:"-"`
	TokenCiphertext string     `gorm:"column:token_ciphertext;not null;type:text" json:"-"`
	KeyVersion      string     `gorm:"column:key_version;not null;type:varchar(64)" json:"keyVersion"`
	PluginID        string     `gorm:"column:plugin_id;not null;type:varchar(128);index:idx_enrollment_token_plugin_status" json:"pluginId"`
	Version         string     `gorm:"column:version;not null;type:varchar(64);index:idx_enrollment_token_plugin_status" json:"version"`
	InstallationID  string     `gorm:"column:installation_id;not null;type:varchar(36);index:idx_enrollment_token_installation" json:"installationId"`
	Scopes          string     `gorm:"column:scopes;not null;type:jsonb;default:'[\"plugin.enroll\"]'" json:"scopes,omitempty"`
	Status          string     `gorm:"column:status;not null;type:varchar(16);index:idx_enrollment_token_installation" json:"status"`
	CreatedBy       string     `gorm:"column:created_by;not null;type:varchar(128);default:''" json:"createdBy"`
	CreatedAt       time.Time  `gorm:"column:created_at;not null;autoCreateTime" json:"createdAt"`
	LastUsedAt      *time.Time `gorm:"column:last_used_at" json:"lastUsedAt,omitempty"`
	RotatedAt       *time.Time `gorm:"column:rotated_at" json:"rotatedAt,omitempty"`
	RevokedAt       *time.Time `gorm:"column:revoked_at" json:"revokedAt,omitempty"`
	GraceUntil      *time.Time `gorm:"column:grace_until" json:"graceUntil,omitempty"`
	ExpiresAt       *time.Time `gorm:"column:expires_at" json:"expiresAt,omitempty"`
	RevokeReason    string     `gorm:"column:revoke_reason;type:varchar(256);default:''" json:"revokeReason,omitempty"`
}

// TableName sets the table name.
func (ProviderPluginEnrollmentToken) TableName() string {
	return "agent_provider_plugin_enrollment_tokens"
}

// ProviderPluginEnrollmentTokenRepository owns token rows. It contains no
// crypto or process logic; the service layer hashes/seals and orchestrates
// transactions.
type ProviderPluginEnrollmentTokenRepository struct {
	db *gorm.DB
}

func NewProviderPluginEnrollmentTokenRepository(db *gorm.DB) *ProviderPluginEnrollmentTokenRepository {
	return &ProviderPluginEnrollmentTokenRepository{db: db}
}

func (r *ProviderPluginEnrollmentTokenRepository) DB() *gorm.DB { return r.db }

func (r *ProviderPluginEnrollmentTokenRepository) WithTx(tx *gorm.DB) *ProviderPluginEnrollmentTokenRepository {
	return &ProviderPluginEnrollmentTokenRepository{db: tx}
}

func (r *ProviderPluginEnrollmentTokenRepository) Create(ctx context.Context, row *ProviderPluginEnrollmentToken) error {
	return r.db.WithContext(ctx).Create(row).Error
}

func (r *ProviderPluginEnrollmentTokenRepository) ByHash(ctx context.Context, hash string) (*ProviderPluginEnrollmentToken, error) {
	var row ProviderPluginEnrollmentToken
	err := r.db.WithContext(ctx).Where("token_hash = ?", hash).First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrEnrollmentTokenNotFound
	}
	if err != nil {
		return nil, err
	}
	return &row, nil
}

func (r *ProviderPluginEnrollmentTokenRepository) ActiveByInstallation(ctx context.Context, installationID string) (*ProviderPluginEnrollmentToken, error) {
	var row ProviderPluginEnrollmentToken
	err := r.db.WithContext(ctx).
		Where("installation_id = ? AND status = ?", installationID, EnrollmentTokenActive).
		First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrEnrollmentTokenNotFound
	}
	if err != nil {
		return nil, err
	}
	return &row, nil
}

func (r *ProviderPluginEnrollmentTokenRepository) ListByInstallation(ctx context.Context, installationID string, includeRotated bool) ([]ProviderPluginEnrollmentToken, error) {
	q := r.db.WithContext(ctx).Where("installation_id = ?", installationID)
	if !includeRotated {
		q = q.Where("status IN ?", []string{EnrollmentTokenActive, EnrollmentTokenRevoked})
	}
	var rows []ProviderPluginEnrollmentToken
	err := q.Order("created_at ASC").Find(&rows).Error
	return rows, err
}

func (r *ProviderPluginEnrollmentTokenRepository) ListByPlugin(ctx context.Context, pluginID, version string) ([]ProviderPluginEnrollmentToken, error) {
	var rows []ProviderPluginEnrollmentToken
	err := r.db.WithContext(ctx).
		Where("plugin_id = ? AND version = ?", pluginID, version).
		Order("created_at ASC").Find(&rows).Error
	return rows, err
}

// MarkUsed records a successful enrollment without changing status.
func (r *ProviderPluginEnrollmentTokenRepository) MarkUsed(ctx context.Context, tokenID string, at time.Time) error {
	return r.db.WithContext(ctx).Model(&ProviderPluginEnrollmentToken{}).
		Where("token_id = ?", tokenID).
		Update("last_used_at", at).Error
}

// RotateGeneration moves the current active token to rotated with a grace
// window and inserts the new active token. It MUST run inside a transaction
// and after locking the installation generation.
func (r *ProviderPluginEnrollmentTokenRepository) RotateGeneration(
	ctx context.Context, installationID string, now, graceUntil time.Time, newToken *ProviderPluginEnrollmentToken,
) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		res := tx.Model(&ProviderPluginEnrollmentToken{}).
			Where("installation_id = ? AND status = ?", installationID, EnrollmentTokenActive).
			Updates(map[string]any{
				"status":      EnrollmentTokenRotated,
				"rotated_at":  now,
				"grace_until": graceUntil,
			})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			// No active token: caller should use Issue instead.
			return ErrEnrollmentTokenNotFound
		}
		return tx.Create(newToken).Error
	})
}

// RevokeToken revokes a single token by id.
func (r *ProviderPluginEnrollmentTokenRepository) RevokeToken(ctx context.Context, tokenID, reason string, at time.Time) error {
	res := r.db.WithContext(ctx).Model(&ProviderPluginEnrollmentToken{}).
		Where("token_id = ?", tokenID).
		Updates(map[string]any{
			"status":        EnrollmentTokenRevoked,
			"revoked_at":    at,
			"revoke_reason": reason,
		})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return ErrEnrollmentTokenNotFound
	}
	return nil
}

// RevokeInstallation revokes every active and in-grace rotated token for a
// generation so an installation-level revocation cannot be bypassed by the
// old grace token.
func (r *ProviderPluginEnrollmentTokenRepository) RevokeInstallation(ctx context.Context, installationID, reason string, at time.Time) error {
	return r.db.WithContext(ctx).Model(&ProviderPluginEnrollmentToken{}).
		Where("installation_id = ? AND status IN ?", installationID,
			[]string{EnrollmentTokenActive, EnrollmentTokenRotated}).
		Updates(map[string]any{
			"status":        EnrollmentTokenRevoked,
			"revoked_at":    at,
			"revoke_reason": reason,
		}).Error
}

// DeleteByInstallation removes all token rows for a generation (uninstall).
func (r *ProviderPluginEnrollmentTokenRepository) DeleteByInstallation(ctx context.Context, installationID string) error {
	return r.db.WithContext(ctx).
		Where("installation_id = ?", installationID).
		Delete(&ProviderPluginEnrollmentToken{}).Error
}

// InTransaction runs fn against a repository bound to the same tx.
func (r *ProviderPluginEnrollmentTokenRepository) InTransaction(ctx context.Context, fn func(tx *gorm.DB) error) error {
	return r.db.WithContext(ctx).Transaction(fn)
}
