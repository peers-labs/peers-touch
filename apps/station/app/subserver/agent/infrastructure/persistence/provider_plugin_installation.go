// Changelog:
// 2026-12-08 — Initial creation: ProviderPluginInstallation ledger for the
// managed external Provider plugin lifecycle (PPL-20261208). One row per
// (plugin_id, version); the partial unique indexes enforce at most one live
// generation and one probing generation per plugin.

package persistence

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"
)

// Installation kinds (mirror the ProviderPluginKind proto contract).
const (
	ProviderPluginKindModel   = "model"
	ProviderPluginKindRuntime = "runtime"
)

// Lifecycle statuses stored as stable lowercase strings. They are the
// persistence representation of model.ProviderPluginStatus.
const (
	ProviderPluginStatusStaged   = "staged"
	ProviderPluginStatusProbing  = "probing"
	ProviderPluginStatusActive   = "active"
	ProviderPluginStatusDegraded = "degraded"
	ProviderPluginStatusDisabled = "disabled"
	ProviderPluginStatusFailed   = "failed"
)

// Bounded error category codes stored in last_error. Free-form plugin
// diagnostics and remote response bodies are never persisted here.
const (
	ProviderPluginErrorNone                 = "none"
	ProviderPluginErrorManifestInvalid      = "manifest_invalid"
	ProviderPluginErrorArchiveUnsafe        = "archive_unsafe"
	ProviderPluginErrorPackageMissing       = "package_missing"
	ProviderPluginErrorSpawnFailed          = "spawn_failed"
	ProviderPluginErrorHandshakeFailed      = "handshake_failed"
	ProviderPluginErrorIdentityMismatch     = "identity_mismatch"
	ProviderPluginErrorCapabilityRejected   = "capability_rejected"
	ProviderPluginErrorProtocolUnsupported  = "protocol_unsupported"
	ProviderPluginErrorCrashBudgetExhausted = "crash_budget_exhausted"
	ProviderPluginErrorRegistrationFailed   = "registration_failed"
	ProviderPluginErrorInterrupted          = "interrupted"
)

// ErrProviderPluginInstallationNotFound is returned when a ledger row does
// not exist for the requested (plugin_id, version).
var ErrProviderPluginInstallationNotFound = errors.New("provider plugin installation not found")

// ProviderPluginInstallation maps to the agent_provider_plugin_installations
// table: the durable install ledger that is the single source of truth for
// installed plugin packages. In-memory adapter/catalog registries are derived
// projections rebuilt by the Manager during Reconcile.
type ProviderPluginInstallation struct {
	ID            string          `gorm:"primaryKey;type:varchar(36)" json:"id"`
	PluginID      string          `gorm:"column:plugin_id;not null;type:varchar(128);uniqueIndex:uq_provider_plugin_version" json:"pluginId"`
	Version       string          `gorm:"column:version;not null;type:varchar(64);uniqueIndex:uq_provider_plugin_version" json:"version"`
	Kind          string          `gorm:"column:kind;not null;type:varchar(16)" json:"kind"`
	Name          string          `gorm:"column:name;not null;type:varchar(128);default:''" json:"name"`
	ManifestJSON  json.RawMessage `gorm:"column:manifest_json;type:jsonb" json:"manifestJson,omitempty"`
	ArchiveSHA256 string          `gorm:"column:archive_sha256;not null;type:varchar(64);default:''" json:"archiveSha256"`
	PackagePath   string          `gorm:"column:package_path;not null;type:text" json:"packagePath"`
	EntryPath     string          `gorm:"column:entry_path;not null;type:text" json:"entryPath"`
	Capabilities  json.RawMessage `gorm:"column:capabilities;type:jsonb" json:"capabilities,omitempty"`
	Protocols     json.RawMessage `gorm:"column:protocols;type:jsonb" json:"protocols,omitempty"`
	Status        string          `gorm:"column:status;not null;type:varchar(16);index:idx_provider_plugin_status" json:"status"`
	LastError     string          `gorm:"column:last_error;not null;type:varchar(48);default:'none'" json:"lastError"`
	RestartCount  int             `gorm:"column:restart_count;not null;default:0" json:"restartCount"`
	// PPL-D11 enrollment projection. enrollment_required is the single
	// manifest-derived gate switch; enrolled_at/last_enrollment_id are set on
	// a successful plugin.enroll.
	EnrollmentRequired bool       `gorm:"column:enrollment_required;not null;default:false" json:"enrollmentRequired"`
	EnrolledAt         *time.Time `gorm:"column:enrolled_at" json:"enrolledAt,omitempty"`
	LastEnrollmentID   string     `gorm:"column:last_enrollment_id;type:varchar(32);default:''" json:"lastEnrollmentId,omitempty"`
	InstalledAt        time.Time  `gorm:"column:installed_at;not null;autoCreateTime" json:"installedAt"`
	ActivatedAt        *time.Time `gorm:"column:activated_at" json:"activatedAt,omitempty"`
	CreatedAt          time.Time  `gorm:"column:created_at;not null;autoCreateTime" json:"createdAt"`
	UpdatedAt          time.Time  `gorm:"column:updated_at;not null;autoUpdateTime" json:"updatedAt"`
}

// TableName sets the table name.
func (ProviderPluginInstallation) TableName() string {
	return "agent_provider_plugin_installations"
}

// ProviderPluginInstallationRepository is the ledger access owner used by the
// ProviderPluginManager (T3). It contains no process or registry logic.
type ProviderPluginInstallationRepository struct {
	db *gorm.DB
}

// NewProviderPluginInstallationRepository creates the repository.
func NewProviderPluginInstallationRepository(db *gorm.DB) *ProviderPluginInstallationRepository {
	return &ProviderPluginInstallationRepository{db: db}
}

// DB exposes the underlying handle for the startup index migration.
func (r *ProviderPluginInstallationRepository) DB() *gorm.DB { return r.db }

// Create inserts a new installation row, assigning a UUID primary key when unset.
func (r *ProviderPluginInstallationRepository) Create(ctx context.Context, row *ProviderPluginInstallation) error {
	if row.ID == "" {
		row.ID = uuid.NewString()
	}
	if row.LastError == "" {
		row.LastError = ProviderPluginErrorNone
	}
	return r.db.WithContext(ctx).Create(row).Error
}

// GetByID returns one installation row by its UUID primary key.
func (r *ProviderPluginInstallationRepository) GetByID(ctx context.Context, id string) (*ProviderPluginInstallation, error) {
	var row ProviderPluginInstallation
	err := r.db.WithContext(ctx).Where("id = ?", id).First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrProviderPluginInstallationNotFound
	}
	if err != nil {
		return nil, err
	}
	return &row, nil
}

// Get returns one installation by (plugin_id, version).
func (r *ProviderPluginInstallationRepository) Get(ctx context.Context, pluginID, version string) (*ProviderPluginInstallation, error) {
	var row ProviderPluginInstallation
	err := r.db.WithContext(ctx).
		Where("plugin_id = ? AND version = ?", pluginID, version).
		First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrProviderPluginInstallationNotFound
	}
	if err != nil {
		return nil, err
	}
	return &row, nil
}

// ListAll returns every installation ordered for stable group projection.
func (r *ProviderPluginInstallationRepository) ListAll(ctx context.Context) ([]ProviderPluginInstallation, error) {
	var rows []ProviderPluginInstallation
	err := r.db.WithContext(ctx).
		Order("plugin_id ASC, installed_at ASC, version ASC").
		Find(&rows).Error
	return rows, err
}

// ListByPlugin returns all versions of one plugin.
func (r *ProviderPluginInstallationRepository) ListByPlugin(ctx context.Context, pluginID string) ([]ProviderPluginInstallation, error) {
	var rows []ProviderPluginInstallation
	err := r.db.WithContext(ctx).
		Where("plugin_id = ?", pluginID).
		Order("installed_at ASC, version ASC").
		Find(&rows).Error
	return rows, err
}

// UpdateStatusCAS applies updates only when the current status is in expect.
// It returns false (without error) when no row matched the CAS condition.
func (r *ProviderPluginInstallationRepository) UpdateStatusCAS(
	ctx context.Context, pluginID, version string, expect []string, updates map[string]any,
) (bool, error) {
	if len(expect) == 0 {
		return false, fmt.Errorf("UpdateStatusCAS requires expected statuses")
	}
	updates["updated_at"] = time.Now().UTC()
	res := r.db.WithContext(ctx).Model(&ProviderPluginInstallation{}).
		Where("plugin_id = ? AND version = ? AND status IN ?", pluginID, version, expect).
		Updates(updates)
	if res.Error != nil {
		return false, res.Error
	}
	return res.RowsAffected == 1, nil
}

// MarkEnrolled records a successful plugin.enroll against the generation.
func (r *ProviderPluginInstallationRepository) MarkEnrolled(ctx context.Context, id, enrollmentID string, at time.Time) error {
	return r.db.WithContext(ctx).Model(&ProviderPluginInstallation{}).
		Where("id = ?", id).
		Updates(map[string]any{
			"enrolled_at":        at,
			"last_enrollment_id": enrollmentID,
			"updated_at":         at,
		}).Error
}

// IncrementRestartCount bumps the supervised restart counter.
func (r *ProviderPluginInstallationRepository) IncrementRestartCount(ctx context.Context, pluginID, version string) error {
	return r.db.WithContext(ctx).Model(&ProviderPluginInstallation{}).
		Where("plugin_id = ? AND version = ?", pluginID, version).
		Updates(map[string]any{
			"restart_count": gorm.Expr("restart_count + 1"),
			"updated_at":    time.Now().UTC(),
		}).Error
}

// ActivateGeneration performs the fixed-order blue/green switch transaction:
// the previous live generation (active/degraded) is moved to disabled first,
// then the new probing row becomes active. The partial unique indexes make the
// ordering mandatory; callers must probe the new package before invoking this.
func (r *ProviderPluginInstallationRepository) ActivateGeneration(
	ctx context.Context, pluginID, newVersion string, now time.Time,
) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&ProviderPluginInstallation{}).
			Where("plugin_id = ? AND status IN ?", pluginID, []string{ProviderPluginStatusActive, ProviderPluginStatusDegraded}).
			Updates(map[string]any{"status": ProviderPluginStatusDisabled, "updated_at": now}).Error; err != nil {
			return err
		}
		res := tx.Model(&ProviderPluginInstallation{}).
			Where("plugin_id = ? AND version = ? AND status = ?", pluginID, newVersion, ProviderPluginStatusProbing).
			Updates(map[string]any{
				"status":       ProviderPluginStatusActive,
				"activated_at": now,
				"last_error":   ProviderPluginErrorNone,
				"updated_at":   now,
			})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return fmt.Errorf("activate generation %s@%s: probing row not found", pluginID, newVersion)
		}
		return nil
	})
}

// ActivateVersion is the generalized live-generation switch used by the
// Manager for first activation (target is probing), crash recovery of the same
// version (target is degraded) and manual rollback to a disabled version. In
// one transaction it moves every OTHER live generation to disabled and makes
// the target the unique active generation. The partial unique indexes make
// the statement order mandatory and safe.
func (r *ProviderPluginInstallationRepository) ActivateVersion(
	ctx context.Context, pluginID, version string, now time.Time,
) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&ProviderPluginInstallation{}).
			Where("plugin_id = ? AND status IN ? AND version <> ?",
				pluginID, []string{ProviderPluginStatusActive, ProviderPluginStatusDegraded}, version).
			Updates(map[string]any{"status": ProviderPluginStatusDisabled, "updated_at": now}).Error; err != nil {
			return err
		}
		res := tx.Model(&ProviderPluginInstallation{}).
			Where("plugin_id = ? AND version = ?", pluginID, version).
			Updates(map[string]any{
				"status":       ProviderPluginStatusActive,
				"activated_at": now,
				"last_error":   ProviderPluginErrorNone,
				"updated_at":   now,
			})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return fmt.Errorf("activate version %s@%s: ledger row not found", pluginID, version)
		}
		return nil
	})
}

// MarkFailed transitions a row to failed with a bounded category code.
func (r *ProviderPluginInstallationRepository) MarkFailed(
	ctx context.Context, pluginID, version, category string,
) error {
	if category == "" {
		category = ProviderPluginErrorRegistrationFailed
	}
	return r.db.WithContext(ctx).Model(&ProviderPluginInstallation{}).
		Where("plugin_id = ? AND version = ?", pluginID, version).
		Updates(map[string]any{
			"status":     ProviderPluginStatusFailed,
			"last_error": category,
			"updated_at": time.Now().UTC(),
		}).Error
}

// Delete removes one version row.
func (r *ProviderPluginInstallationRepository) Delete(ctx context.Context, pluginID, version string) error {
	res := r.db.WithContext(ctx).
		Where("plugin_id = ? AND version = ?", pluginID, version).
		Delete(&ProviderPluginInstallation{})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return ErrProviderPluginInstallationNotFound
	}
	return nil
}

// DeleteAllVersions removes every row of a plugin and returns the removed
// versions (used by uninstall after processes and registrations are torn down).
func (r *ProviderPluginInstallationRepository) DeleteAllVersions(ctx context.Context, pluginID string) ([]string, error) {
	rows, err := r.ListByPlugin(ctx, pluginID)
	if err != nil {
		return nil, err
	}
	versions := make([]string, 0, len(rows))
	for _, row := range rows {
		versions = append(versions, row.Version)
	}
	if len(versions) == 0 {
		return nil, ErrProviderPluginInstallationNotFound
	}
	if err := r.db.WithContext(ctx).
		Where("plugin_id = ?", pluginID).
		Delete(&ProviderPluginInstallation{}).Error; err != nil {
		return nil, err
	}
	return versions, nil
}

// MarkInterruptedResiduals moves stale staged/probing rows (left by a Station
// crash mid-install) to failed/interrupted. It returns the number of rows.
func (r *ProviderPluginInstallationRepository) MarkInterruptedResiduals(ctx context.Context) (int64, error) {
	res := r.db.WithContext(ctx).Model(&ProviderPluginInstallation{}).
		Where("status IN ?", []string{ProviderPluginStatusStaged, ProviderPluginStatusProbing}).
		Updates(map[string]any{
			"status":     ProviderPluginStatusFailed,
			"last_error": ProviderPluginErrorInterrupted,
			"updated_at": time.Now().UTC(),
		})
	return res.RowsAffected, res.Error
}
