package providerplugin

import (
	"encoding/json"
	"errors"
	"sort"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	model "github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

func toProtoKind(kind string) model.ProviderPluginKind {
	switch kind {
	case persistence.ProviderPluginKindModel:
		return model.ProviderPluginKind_PROVIDER_PLUGIN_KIND_MODEL
	case persistence.ProviderPluginKindRuntime:
		return model.ProviderPluginKind_PROVIDER_PLUGIN_KIND_RUNTIME
	default:
		return model.ProviderPluginKind_PROVIDER_PLUGIN_KIND_UNSPECIFIED
	}
}

func toProtoStatus(status string) model.ProviderPluginStatus {
	switch status {
	case persistence.ProviderPluginStatusStaged:
		return model.ProviderPluginStatus_PROVIDER_PLUGIN_STATUS_STAGED
	case persistence.ProviderPluginStatusProbing:
		return model.ProviderPluginStatus_PROVIDER_PLUGIN_STATUS_PROBING
	case persistence.ProviderPluginStatusActive:
		return model.ProviderPluginStatus_PROVIDER_PLUGIN_STATUS_ACTIVE
	case persistence.ProviderPluginStatusDegraded:
		return model.ProviderPluginStatus_PROVIDER_PLUGIN_STATUS_DEGRADED
	case persistence.ProviderPluginStatusDisabled:
		return model.ProviderPluginStatus_PROVIDER_PLUGIN_STATUS_DISABLED
	case persistence.ProviderPluginStatusFailed:
		return model.ProviderPluginStatus_PROVIDER_PLUGIN_STATUS_FAILED
	default:
		return model.ProviderPluginStatus_PROVIDER_PLUGIN_STATUS_UNSPECIFIED
	}
}

func toProtoErrorCategory(code string) model.ProviderPluginErrorCategory {
	switch code {
	case persistence.ProviderPluginErrorManifestInvalid:
		return model.ProviderPluginErrorCategory_PROVIDER_PLUGIN_ERROR_MANIFEST_INVALID
	case persistence.ProviderPluginErrorArchiveUnsafe:
		return model.ProviderPluginErrorCategory_PROVIDER_PLUGIN_ERROR_ARCHIVE_UNSAFE
	case persistence.ProviderPluginErrorPackageMissing:
		return model.ProviderPluginErrorCategory_PROVIDER_PLUGIN_ERROR_PACKAGE_MISSING
	case persistence.ProviderPluginErrorSpawnFailed:
		return model.ProviderPluginErrorCategory_PROVIDER_PLUGIN_ERROR_SPAWN_FAILED
	case persistence.ProviderPluginErrorHandshakeFailed:
		return model.ProviderPluginErrorCategory_PROVIDER_PLUGIN_ERROR_HANDSHAKE_FAILED
	case persistence.ProviderPluginErrorIdentityMismatch:
		return model.ProviderPluginErrorCategory_PROVIDER_PLUGIN_ERROR_IDENTITY_MISMATCH
	case persistence.ProviderPluginErrorCapabilityRejected:
		return model.ProviderPluginErrorCategory_PROVIDER_PLUGIN_ERROR_CAPABILITY_REJECTED
	case persistence.ProviderPluginErrorProtocolUnsupported:
		return model.ProviderPluginErrorCategory_PROVIDER_PLUGIN_ERROR_PROTOCOL_UNSUPPORTED
	case persistence.ProviderPluginErrorCrashBudgetExhausted:
		return model.ProviderPluginErrorCategory_PROVIDER_PLUGIN_ERROR_CRASH_BUDGET_EXHAUSTED
	case persistence.ProviderPluginErrorRegistrationFailed:
		return model.ProviderPluginErrorCategory_PROVIDER_PLUGIN_ERROR_REGISTRATION_FAILED
	case persistence.ProviderPluginErrorInterrupted:
		return model.ProviderPluginErrorCategory_PROVIDER_PLUGIN_ERROR_INTERRUPTED
	case persistence.ProviderPluginErrorEnrollmentInvalid,
		persistence.ProviderPluginErrorEnrollmentRevoked,
		persistence.ProviderPluginErrorEnrollmentTimeout,
		persistence.ProviderPluginErrorEnrollmentUnsupported,
		persistence.ProviderPluginErrorEnrollmentUnavailable:
		return model.ProviderPluginErrorCategory_PROVIDER_PLUGIN_ERROR_ENROLLMENT
	default:
		return model.ProviderPluginErrorCategory_PROVIDER_PLUGIN_ERROR_NONE
	}
}

// enrollmentCategoryForKind maps the typed enrollment kind to a bounded
// persistence category.
func enrollmentCategoryForKind(kind EnrollmentErrorKind) string {
	switch kind {
	case EnrollmentRevoked:
		return persistence.ProviderPluginErrorEnrollmentRevoked
	case EnrollmentTimeout:
		return persistence.ProviderPluginErrorEnrollmentTimeout
	case EnrollmentUnsupported:
		return persistence.ProviderPluginErrorEnrollmentUnsupported
	case EnrollmentUnavailable:
		return persistence.ProviderPluginErrorEnrollmentUnavailable
	case EnrollmentInvalid:
		fallthrough
	default:
		return persistence.ProviderPluginErrorEnrollmentInvalid
	}
}

// EnrollmentReasonFromCategory returns the bounded kind string carried in
// last_error_reason (e.g. enrollment_revoked) for frontend i18n.
func EnrollmentReasonFromCategory(category string) string {
	if strings.HasPrefix(category, "enrollment_") {
		return category
	}
	return ""
}

// categoryFromError maps a launch/validation failure to a bounded ledger code.
func categoryFromError(err error) string {
	if err == nil {
		return persistence.ProviderPluginErrorNone
	}
	// Typed enrollment failures take precedence over substring matching so
	// they never collapse into spawn_failed.
	var enrollmentErr *EnrollmentError
	if errors.As(err, &enrollmentErr) {
		return enrollmentCategoryForKind(enrollmentErr.Kind)
	}
	msg := err.Error()
	switch {
	case containsAny(msg, "manifest", "schemaVersion", "capability", "id must", "protocol range", "entry"):
		// Capability rejection from the SDK validator is the drift case.
		if containsAny(msg, "unknown provider capability", "capability") {
			return persistence.ProviderPluginErrorCapabilityRejected
		}
		return persistence.ProviderPluginErrorManifestInvalid
	case containsAny(msg, "zip", "archive", "path traversal", "symlink", "entry path", "quota", "exceeds"):
		return persistence.ProviderPluginErrorArchiveUnsafe
	case containsAny(msg, "identity differs"):
		return persistence.ProviderPluginErrorIdentityMismatch
	case containsAny(msg, "Describe", "handshake", "protocol"):
		return persistence.ProviderPluginErrorHandshakeFailed
	case containsAny(msg, "executable", "no such file", "spawn", "start"):
		return persistence.ProviderPluginErrorSpawnFailed
	case containsAny(msg, "already registered", "registration"):
		return persistence.ProviderPluginErrorRegistrationFailed
	default:
		return persistence.ProviderPluginErrorSpawnFailed
	}
}

func containsAny(s string, subs ...string) bool {
	for _, sub := range subs {
		if sub != "" && strings.Contains(s, sub) {
			return true
		}
	}
	return false
}

func stringSlice(raw json.RawMessage) []string {
	if len(raw) == 0 {
		return nil
	}
	var out []string
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil
	}
	return out
}

func toVersionInfo(row *persistence.ProviderPluginInstallation) *model.ProviderPluginVersionInfo {
	info := &model.ProviderPluginVersionInfo{
		PluginId:     row.PluginID,
		Version:      row.Version,
		Kind:         toProtoKind(row.Kind),
		Status:       toProtoStatus(row.Status),
		Capabilities: stringSlice(row.Capabilities),
		Protocols:    stringSlice(row.Protocols),
		Name:         row.Name,
		Sha256:       row.ArchiveSHA256,
		RestartCount: int32(row.RestartCount),
		LastError:    toProtoErrorCategory(row.LastError),
	}
	if !row.InstalledAt.IsZero() {
		info.InstalledAtUnix = row.InstalledAt.Unix()
	}
	if row.ActivatedAt != nil {
		info.ActivatedAtUnix = row.ActivatedAt.Unix()
	}
	info.EnrollmentRequired = row.EnrollmentRequired
	if row.EnrolledAt != nil {
		info.EnrolledAtUnix = row.EnrolledAt.Unix()
	}
	info.LastErrorReason = EnrollmentReasonFromCategory(row.LastError)
	info.EnrollmentState = enrollmentStateCoarse(row)
	return info
}

// enrollmentStateCoarse derives state from the ledger columns alone. It is
// used for single action responses where the just-completed gate guarantees
// the projection; list views use EnrollmentStateForRow for token accuracy.
func enrollmentStateCoarse(row *persistence.ProviderPluginInstallation) model.ProviderPluginEnrollmentState {
	if row == nil || !row.EnrollmentRequired {
		return model.ProviderPluginEnrollmentState_PROVIDER_PLUGIN_ENROLLMENT_LEGACY
	}
	if row.EnrolledAt == nil || row.LastEnrollmentID == "" {
		return model.ProviderPluginEnrollmentState_PROVIDER_PLUGIN_ENROLLMENT_PENDING
	}
	return model.ProviderPluginEnrollmentState_PROVIDER_PLUGIN_ENROLLMENT_ENROLLED
}

// EnrollmentStateForRow derives the precise list state using the generation's
// active token. With no active token a previously enrolled generation is
// REVOKED; a never-enrolled one is PENDING. A present active token whose id
// differs from the last successful enrollment is awaiting re-enrollment.
func EnrollmentStateForRow(row *persistence.ProviderPluginInstallation, hasActiveToken bool, activeTokenID string) model.ProviderPluginEnrollmentState {
	if row == nil || !row.EnrollmentRequired {
		return model.ProviderPluginEnrollmentState_PROVIDER_PLUGIN_ENROLLMENT_LEGACY
	}
	neverEnrolled := row.EnrolledAt == nil || row.LastEnrollmentID == ""
	if !hasActiveToken {
		if neverEnrolled {
			return model.ProviderPluginEnrollmentState_PROVIDER_PLUGIN_ENROLLMENT_PENDING
		}
		return model.ProviderPluginEnrollmentState_PROVIDER_PLUGIN_ENROLLMENT_REVOKED
	}
	if !neverEnrolled && row.LastEnrollmentID == activeTokenID {
		return model.ProviderPluginEnrollmentState_PROVIDER_PLUGIN_ENROLLMENT_ENROLLED
	}
	// New active token not yet used by a successful enroll (rotation/restart
	// in flight); surface PENDING rather than a stale ENROLLED.
	return model.ProviderPluginEnrollmentState_PROVIDER_PLUGIN_ENROLLMENT_PENDING
}

// groupRows groups ledger rows by plugin id with a deterministic active version.
func groupRows(rows []persistence.ProviderPluginInstallation) []*model.ProviderPluginGroup {
	byID := make(map[string][]*persistence.ProviderPluginInstallation)
	var ids []string
	for i := range rows {
		row := rows[i]
		if _, ok := byID[row.PluginID]; !ok {
			ids = append(ids, row.PluginID)
		}
		byID[row.PluginID] = append(byID[row.PluginID], &row)
	}
	sort.Strings(ids)
	groups := make([]*model.ProviderPluginGroup, 0, len(ids))
	for _, id := range ids {
		group := &model.ProviderPluginGroup{PluginId: id}
		for _, row := range byID[id] {
			group.Versions = append(group.Versions, toVersionInfo(row))
			if row.Status == persistence.ProviderPluginStatusActive ||
				row.Status == persistence.ProviderPluginStatusDegraded {
				group.ActiveVersion = row.Version
			}
		}
		groups = append(groups, group)
	}
	return groups
}
