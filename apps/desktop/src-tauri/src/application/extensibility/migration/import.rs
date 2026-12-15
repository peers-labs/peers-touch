//! One-time C7 importer: legacy `application/plugins/plugins.json` -> the v1
//! kernel's `records.json` plus a materialised, verbatim legacy manifest.
//!
//! This is the write side of the cutover. The v1 `records.json` is the only
//! long-lived source of truth after import; the legacy `plugins.json` is read
//! once and never written again by this path. Each imported revision directory
//! keeps `legacy-manifest.json`, the exact legacy manifest document, because the
//! v1 `peers.plugin/v1` manifest deliberately carries no inline `tools[]`
//! (tools arrive via B0 contributions / MCP discovery). The preserved document
//! is what lets the new projection and executor reproduce the legacy tool
//! registry and static runtimes until those are re-authored on the new chain.
//!
//! Trust is mapped conservatively by [`super::legacy`]: a self-asserted
//! `"official"` label is capped at L1, and the original label is preserved on
//! [`InstalledRecord::trust_label`] so the projected registry JSON stays
//! byte-faithful. Retired HTTP connector tools are still projected for
//! equivalence but the executor must refuse them until re-authored as D17
//! independent backends behind the D15 gateway.

use std::path::Path;

use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::application::extensibility::install::manifest::fingerprint_tree;
use crate::application::extensibility::install::records::{
    now_secs, InstallState, InstalledRecord, PluginSourceStore, PluginType,
};
use crate::infrastructure::storage;

use super::legacy::reconcile_legacy_manifest;

/// Source id recorded on imported records, identifying the one-time migration.
pub const LEGACY_STORE_SOURCE_ID: &str = "legacy-plugins-json";
/// File name of the preserved verbatim legacy manifest inside a revision dir.
pub const LEGACY_MANIFEST_FILE: &str = "legacy-manifest.json";

/// One planned (and, after [`import_store_json`], materialised) legacy plugin.
#[derive(Debug, Clone, Serialize)]
pub struct ImportedPlugin {
    /// The canonical v1 record persisted to `records.json`.
    pub record: InstalledRecord,
    /// Raw `pluginId` from the legacy document; wire identity (tool names and
    /// capability hashes) must keep using this, not the canonical record id.
    pub raw_plugin_id: String,
    /// Tool names carrying a `static` runtime (declarative content candidates).
    pub static_tools: Vec<String>,
    /// Tool names carrying a retired `http` runtime (require D17 re-authoring).
    pub http_tools: Vec<String>,
    /// Reconciliation issues (trust caps, id normalization, unknown values).
    pub issues: Vec<String>,
}

/// Outcome of importing a legacy store document.
#[derive(Debug, Clone, Default, Serialize)]
pub struct ImportReport {
    pub imported: Vec<ImportedPlugin>,
    /// Human-readable reasons for rows that could not be imported.
    pub skipped: Vec<String>,
}

/// Plan the import of a legacy `plugins.json` document without touching disk.
///
/// `now` is the fallback install timestamp for rows lacking `installedAt`.
pub fn plan_store(store_json: &str, now: i64) -> Result<ImportReport, String> {
    if store_json.len() > 64 * 1024 * 1024 {
        return Err("LEGACY_STORE_TOO_LARGE".to_string());
    }
    let root: Value = serde_json::from_str(store_json)
        .map_err(|error| format!("invalid legacy store JSON: {error}"))?;
    let entries = match root.get("plugins").and_then(Value::as_array) {
        Some(plugins) => plugins,
        None if root.is_array() => root.as_array().expect("root is array"),
        None => {
            return Err("legacy store must be an object with a plugins array".to_string());
        }
    };

    let mut report = ImportReport::default();
    for (index, entry) in entries.iter().enumerate() {
        let manifest = entry
            .get("manifest")
            .cloned()
            .unwrap_or_else(|| entry.clone());
        let Some(object) = manifest.as_object() else {
            report
                .skipped
                .push(format!("entry {index}: manifest is not an object"));
            continue;
        };
        let raw_id = object
            .get("pluginId")
            .and_then(Value::as_str)
            .or_else(|| object.get("plugin_id").and_then(Value::as_str))
            .unwrap_or_default()
            .to_string();
        if raw_id.trim().is_empty() {
            report
                .skipped
                .push(format!("entry {index}: missing pluginId"));
            continue;
        }

        let manifest_text = serde_json::to_string(&manifest)
            .map_err(|error| format!("failed to serialise legacy manifest {raw_id}: {error}"))?;
        let reconciliation = match reconcile_legacy_manifest(&manifest_text) {
            Ok(report) => report,
            Err(error) => {
                report
                    .skipped
                    .push(format!("{raw_id}: reconciliation failed: {error}"));
                continue;
            }
        };
        if reconciliation.canonical_id.is_empty() {
            report.skipped.push(format!(
                "{raw_id}: canonical id is empty after normalization"
            ));
            continue;
        }

        let (static_tools, http_tools) = tool_census(&manifest);
        let installed_at = parse_installed_at(entry.get("installedAt")).unwrap_or(now);
        let version = object
            .get("version")
            .and_then(Value::as_str)
            .filter(|value| !value.trim().is_empty())
            .unwrap_or("0.0.0")
            .to_string();

        let content_hex = sha256_hex(manifest_text.as_bytes());
        let dir = format!("installed/{}/{}", reconciliation.canonical_id, content_hex);
        let plugin_type = match reconciliation.recommended_type {
            "mcp" => PluginType::Mcp,
            _ => PluginType::Skill,
        };

        // Integrity is finalised after materialisation (tree fingerprint); the
        // planner carries the content revision and a placeholder integrity that
        // `import_store_json` replaces before persisting.
        let record = InstalledRecord {
            id: reconciliation.canonical_id.clone(),
            name: object
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or(&raw_id)
                .to_string(),
            plugin_type,
            version,
            source_id: LEGACY_STORE_SOURCE_ID.to_string(),
            revision: content_hex,
            dir,
            integrity: String::new(),
            // Imported rows preserve existence but not the new consent state:
            // install never implies enablement/consent. A3 maps legacy active
            // rows through the explicit cutover gate.
            state: InstallState::Installed,
            installed_at,
            updated_at: installed_at,
            history: Vec::new(),
            runtimes: Vec::new(),
            trust_tier: Some(reconciliation.trust_tier),
            risk_level: Some(reconciliation.risk_level.clone()),
            trust_label: reconciliation.trust_label.clone(),
            market_id: None,
            file_path: None,
        };

        report.imported.push(ImportedPlugin {
            record,
            raw_plugin_id: reconciliation.source_id.clone(),
            static_tools,
            http_tools,
            issues: reconciliation.issues,
        });
    }
    Ok(report)
}

/// Plan, materialise each legacy manifest into the v1 root, and upsert records.
///
/// Idempotent: re-importing identical content yields the same revision dir and
/// an equivalent record. One malformed row is skipped and reported; an I/O or
/// records failure returns `Err` because the store would otherwise be partial.
pub fn import_store_json(
    store: &PluginSourceStore,
    store_json: &str,
    now: i64,
) -> Result<ImportReport, String> {
    let mut report = plan_store(store_json, now)?;
    for plugin in &mut report.imported {
        let relative_dir = plugin.record.dir.clone();
        let revision_dir = store.resolve_dir(&relative_dir);
        std::fs::create_dir_all(&revision_dir)
            .map_err(|error| format!("cannot create {}: {error}", revision_dir.display()))?;

        // Recover the exact manifest document for the preserved artifact.
        let manifest = preserved_manifest(store_json, &plugin.raw_plugin_id).ok_or_else(|| {
            format!(
                "legacy manifest for {} vanished during planning",
                plugin.raw_plugin_id
            )
        })?;
        let manifest_path = revision_dir.join(LEGACY_MANIFEST_FILE);
        let manifest_payload = serde_json::to_string_pretty(&manifest)
            .map_err(|error| format!("failed to encode legacy manifest: {error}"))?;
        storage::write_string_atomic(&manifest_path, &manifest_payload)
            .map_err(|error| format!("failed to write {}: {error:?}", manifest_path.display()))?;

        let integrity = fingerprint_tree(&revision_dir)
            .map_err(|error| format!("fingerprint {}: {error}", revision_dir.display()))?;
        plugin.record.integrity = integrity;
        store
            .upsert_installed(plugin.record.clone())
            .map_err(|error| format!("failed to persist record {}: {error}", plugin.record.id))?;
    }
    Ok(report)
}

/// Read and import the legacy store from its on-disk location into a v1 store.
pub fn import_legacy_store_file(
    legacy_path: &Path,
    store: &PluginSourceStore,
) -> Result<ImportReport, String> {
    let content = std::fs::read_to_string(legacy_path).map_err(|error| {
        format!(
            "failed to read legacy store {}: {error}",
            legacy_path.display()
        )
    })?;
    import_store_json(store, &content, now_secs())
}

/// Load the preserved legacy manifest for one record revision, if present.
pub fn load_preserved_manifest(
    store: &PluginSourceStore,
    record: &InstalledRecord,
) -> Result<Option<Value>, String> {
    let path = store.resolve_dir(&record.dir).join(LEGACY_MANIFEST_FILE);
    match std::fs::read_to_string(&path) {
        Ok(content) => serde_json::from_str(&content).map(Some).map_err(|error| {
            format!(
                "invalid preserved legacy manifest {}: {error}",
                path.display()
            )
        }),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("failed to read {}: {error}", path.display())),
    }
}

fn preserved_manifest(store_json: &str, raw_plugin_id: &str) -> Option<Value> {
    let root: Value = serde_json::from_str(store_json).ok()?;
    let entries = root.get("plugins").and_then(Value::as_array)?;
    entries.iter().find_map(|entry| {
        let manifest = entry
            .get("manifest")
            .cloned()
            .unwrap_or_else(|| entry.clone());
        let id = manifest
            .get("pluginId")
            .and_then(Value::as_str)
            .or_else(|| manifest.get("plugin_id").and_then(Value::as_str))?;
        (id == raw_plugin_id).then_some(manifest)
    })
}

fn tool_census(manifest: &Value) -> (Vec<String>, Vec<String>) {
    let mut static_tools = Vec::new();
    let mut http_tools = Vec::new();
    if let Some(tools) = manifest.get("tools").and_then(Value::as_array) {
        for tool in tools {
            let Some(name) = tool.get("name").and_then(Value::as_str) else {
                continue;
            };
            match tool
                .get("runtime")
                .and_then(|runtime| runtime.get("kind"))
                .and_then(Value::as_str)
            {
                Some("http") => http_tools.push(name.to_string()),
                _ => static_tools.push(name.to_string()),
            }
        }
    }
    (static_tools, http_tools)
}

fn parse_installed_at(value: Option<&Value>) -> Option<i64> {
    let text = value?.as_str()?;
    time::OffsetDateTime::parse(text, &time::format_description::well_known::Rfc3339)
        .ok()
        .map(|dt| dt.unix_timestamp())
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::application::extensibility::projection::legacy_import::project_imported_store;
    use std::fs;

    fn legacy_store() -> String {
        serde_json::json!({
            "plugins": [{
                "installedAt": "2026-12-13T10:00:00Z",
                "marketId": "market-1",
                "filePath": null,
                "manifest": {
                    "pluginId": "Demo.Plugin",
                    "name": "Demo Plugin",
                    "description": "A demo",
                    "version": "1.2.3",
                    "trustLevel": "official",
                    "riskLevel": "medium",
                    "source": "market",
                    "tools": [
                        {
                            "name": "summarize",
                            "description": "Summarise",
                            "schema": {"type": "object"},
                            "runtime": {"kind": "static", "response": {"ok": true}},
                            "needsApproval": false
                        },
                        {
                            "name": "fetch",
                            "description": "Fetch",
                            "schema": {"type": "object"},
                            "runtime": {"kind": "http", "url": "https://example.invalid/hook", "method": "POST"},
                            "riskLevel": "high"
                        }
                    ]
                }
            }]
        })
        .to_string()
    }

    fn temp_root(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "uea-import-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn plan_maps_trust_canonical_id_and_tool_census() {
        let report = plan_store(&legacy_store(), 123).unwrap();
        assert_eq!(report.imported.len(), 1);
        let plugin = &report.imported[0];
        assert_eq!(plugin.raw_plugin_id, "Demo.Plugin");
        assert_eq!(plugin.record.id, "demo.plugin");
        assert_eq!(plugin.record.version, "1.2.3");
        // Self-asserted official is capped at L1 but the raw label is kept.
        assert_eq!(plugin.record.trust_tier, Some(1));
        assert_eq!(plugin.record.trust_label.as_deref(), Some("official"));
        assert_eq!(plugin.record.risk_level.as_deref(), Some("medium"));
        assert_eq!(plugin.static_tools, vec!["summarize"]);
        assert_eq!(plugin.http_tools, vec!["fetch"]);
        assert!(plugin.issues.iter().any(|i| i.contains("capped at L1")));
        let expected_ts = time::OffsetDateTime::parse(
            "2026-12-13T10:00:00Z",
            &time::format_description::well_known::Rfc3339,
        )
        .unwrap()
        .unix_timestamp();
        assert_eq!(plugin.record.installed_at, expected_ts);
    }

    #[test]
    fn import_materializes_records_and_preserved_manifest_and_is_idempotent() {
        let root = temp_root("idempotent");
        let store = PluginSourceStore::new(&root);

        let first = import_store_json(&store, &legacy_store(), 123).unwrap();
        assert_eq!(first.imported.len(), 1);
        let record = &first.imported[0].record;
        assert!(record.integrity.starts_with("sha256:"));
        assert_eq!(record.state, InstallState::Installed);

        let records = store.list_installed().unwrap();
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].id, "demo.plugin");

        let preserved = load_preserved_manifest(&store, &records[0])
            .unwrap()
            .unwrap();
        assert_eq!(preserved["pluginId"], "Demo.Plugin");
        assert_eq!(preserved["tools"][1]["runtime"]["kind"], "http");

        // Re-import is deterministic and does not duplicate the record.
        let second = import_store_json(&store, &legacy_store(), 123).unwrap();
        assert_eq!(second.imported[0].record.revision, record.revision);
        assert_eq!(store.list_installed().unwrap().len(), 1);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn imported_tool_entry_is_byte_faithful_to_legacy_registry_shape() {
        use crate::application::extensibility::cutover::kernel_entries;
        use crate::application::extensibility::test_support;

        test_support::with_temp_storage_root(|| {
            test_support::seed_legacy_store();
            let entries = kernel_entries().expect("kernel entries");
            assert_eq!(entries.len(), 1);
            assert_eq!(
                entries[0],
                serde_json::json!({
                    "name": "plugin.demo.summarize",
                    "displayName": "summarize",
                    "description": "Return a static summary",
                    "source": "plugin",
                    "serverName": "demo",
                    "category": "plugin",
                    "enabled": false,
                    "needs_approval": true,
                    "riskLevel": "medium",
                    "trustLevel": "community",
                    "packageType": "plugin",
                    "executionOwner": "desktop-rust",
                    "executable": false,
                    "reasonCode": "CAPABILITY_BINDING_AND_LIVE_LEASE_REQUIRED",
                    "schema": {"type": "object", "properties": {"text": {"type": "string"}}}
                })
            );
        });
    }

    #[test]
    fn malformed_rows_are_skipped_not_fatal() {
        let json = serde_json::json!({
            "plugins": [
                {"manifest": {"name": "no-id"}},
                {"manifest": {"pluginId": "ok.plugin", "version": "1.0.0", "tools": [
                    {"name": "ping", "schema": {}, "runtime": {"kind": "static", "response": "pong"}}
                ]}}
            ]
        })
        .to_string();
        let report = plan_store(&json, 1).unwrap();
        assert_eq!(report.imported.len(), 1);
        assert_eq!(report.imported[0].record.id, "ok.plugin");
        assert_eq!(report.skipped.len(), 1);
    }
}
