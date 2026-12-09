package providerplugin

import (
	"encoding/json"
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
	default:
		return model.ProviderPluginErrorCategory_PROVIDER_PLUGIN_ERROR_NONE
	}
}

// categoryFromError maps a launch/validation failure to a bounded ledger code.
func categoryFromError(err error) string {
	if err == nil {
		return persistence.ProviderPluginErrorNone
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
	return info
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
