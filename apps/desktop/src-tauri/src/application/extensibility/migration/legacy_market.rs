//! Kernel write path for signature-verified skills-market plugin packages.
//!
//! This is the A4b migration of `application/plugins::install_plugin_from_content`
//! and `uninstall_plugin_by_market_package` onto the unified install kernel.
//! A marketplace artifact is still a legacy-shape document (`{ "plugin": { …,
//! tools[] } }`); the kernel stores it as an `InstalledRecord` plus the verbatim
//! `legacy-manifest.json` so the existing projection/executor semantics keep
//! working. The `(market_id, file_path)` tuple is preserved on the record so
//! uninstall matches the same package the legacy store would have removed.
//!
//! Trust is mapped conservatively by [`super::legacy`]; promotion of a
//! signature-verified catalog pack to L0/L1 from the catalog trust anchor is
//! tracked separately (UEA-B signature verification) and must not be derived
//! from the manifest's self-asserted `trustLevel`.

use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::application::extensibility::cutover::advance_kernel_projection;
use crate::application::extensibility::install::manifest::fingerprint_tree;
use crate::application::extensibility::install::records::{
    now_secs, InstallState, InstalledRecord, PluginSourceStore, PluginType,
};
use crate::application::extensibility::migration::legacy::reconcile_legacy_manifest;
use crate::infrastructure::storage;

use super::import::LEGACY_MANIFEST_FILE;

/// Result of a kernel marketplace install.
#[derive(Debug, Clone)]
pub struct KernelMarketInstall {
    pub record: InstalledRecord,
    pub raw_plugin_id: String,
    pub name: String,
    pub is_new: bool,
}

/// Install one legacy marketplace package into the kernel store.
///
/// `content` may be the raw manifest or the `{ "plugin": … }` wrapper accepted
/// by the legacy parser. Reinstalling the same content is idempotent.
pub fn install_market_package(
    store: &PluginSourceStore,
    content: &str,
    market_id: Option<String>,
    file_path: Option<String>,
) -> Result<KernelMarketInstall, String> {
    let root_value: Value =
        serde_json::from_str(content).map_err(|error| format!("invalid plugin JSON: {error}"))?;
    let manifest = root_value.get("plugin").cloned().unwrap_or(root_value);
    let manifest_object = manifest
        .as_object()
        .ok_or_else(|| "legacy plugin manifest must be an object".to_string())?;

    let manifest_text = serde_json::to_string(&manifest)
        .map_err(|error| format!("failed to encode plugin manifest: {error}"))?;
    let reconciliation = reconcile_legacy_manifest(&manifest_text)?;
    if reconciliation.canonical_id.is_empty() {
        return Err("PLUGIN_ID_NORMALIZATION_EMPTY".to_string());
    }

    let canonical_id = reconciliation.canonical_id.clone();
    let is_new = store
        .get_installed(&canonical_id)
        .map_err(|error| error.to_string())?
        .is_none();
    let content_hex = sha256_hex(manifest_text.as_bytes());
    let relative_dir = format!("installed/{canonical_id}/{content_hex}");
    let revision_dir = store.resolve_dir(&relative_dir);
    std::fs::create_dir_all(&revision_dir)
        .map_err(|error| format!("cannot create {}: {error}", revision_dir.display()))?;

    let manifest_path = revision_dir.join(LEGACY_MANIFEST_FILE);
    let pretty = serde_json::to_string_pretty(&manifest)
        .map_err(|error| format!("failed to encode legacy manifest: {error}"))?;
    storage::write_string_atomic(&manifest_path, &pretty)
        .map_err(|error| format!("failed to write {}: {error:?}", manifest_path.display()))?;
    let integrity = fingerprint_tree(&revision_dir)
        .map_err(|error| format!("fingerprint {}: {error}", revision_dir.display()))?;

    let now = now_secs();
    let name = manifest_object
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or(&reconciliation.source_id)
        .to_string();
    let version = manifest_object
        .get("version")
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .unwrap_or("0.0.0")
        .to_string();
    let plugin_type = match reconciliation.recommended_type {
        "mcp" => PluginType::Mcp,
        _ => PluginType::Skill,
    };

    let record = InstalledRecord {
        id: canonical_id,
        name: name.clone(),
        plugin_type,
        version,
        source_id: "skills-market".to_string(),
        revision: content_hex,
        dir: relative_dir,
        integrity,
        state: InstallState::Installed,
        installed_at: now,
        updated_at: now,
        history: Vec::new(),
        runtimes: Vec::new(),
        trust_tier: Some(reconciliation.trust_tier),
        risk_level: Some(reconciliation.risk_level.clone()),
        trust_label: reconciliation.trust_label.clone(),
        market_id,
        file_path,
    };
    store
        .upsert_installed(record.clone())
        .map_err(|error| error.to_string())?;
    advance_kernel_projection();

    Ok(KernelMarketInstall {
        record,
        raw_plugin_id: reconciliation.source_id,
        name,
        is_new,
    })
}

/// Uninstall the kernel record matching the legacy `(market_id, file_path)`
/// tuple. Returns whether a package was removed. Removes the materialised
/// revision directory as well because the record owns the whole id tree.
pub fn uninstall_market_package(
    store: &PluginSourceStore,
    market_id: &str,
    file_path: &str,
) -> Result<bool, String> {
    let records = store
        .list_installed()
        .map_err(|error| error.to_string())?;
    let Some(record) = records.iter().find(|item| {
        item.market_id.as_deref() == Some(market_id) && item.file_path.as_deref() == Some(file_path)
    }) else {
        return Ok(false);
    };
    let id = record.id.clone();
    store
        .remove_installed(&id)
        .map_err(|error| error.to_string())?;
    let id_dir = store.base_dir().join("installed").join(&id);
    if let Err(error) = std::fs::remove_dir_all(&id_dir) {
        tracing::warn!(
            error = %error,
            path = %id_dir.display(),
            "failed to remove kernel plugin revision directory after uninstall"
        );
    }
    advance_kernel_projection();
    Ok(true)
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

    fn package_content() -> String {
        crate::application::extensibility::test_support::sample_legacy_plugin()
    }

    fn temp_store(tag: &str) -> PluginSourceStore {
        let dir = std::env::temp_dir().join(format!(
            "uea-market-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        PluginSourceStore::new(dir)
    }

    #[test]
    fn installs_and_uninstalls_market_package_by_tuple() {
        let store = temp_store("crud");
        let installed = install_market_package(
            &store,
            &package_content(),
            Some("market-1".into()),
            Some("plugins/demo.zip".into()),
        )
        .unwrap();
        assert_eq!(installed.raw_plugin_id, "demo");
        assert!(installed.is_new);
        assert_eq!(installed.record.market_id.as_deref(), Some("market-1"));

        // Projection sees the tool through the kernel provider.
        let tools = project_imported_store(&store).unwrap();
        assert_eq!(tools.len(), 1);
        assert_eq!(tools[0].plugin_id, "demo");

        // Reinstall is idempotent (same canonical record, not a duplicate).
        let again = install_market_package(
            &store,
            &package_content(),
            Some("market-1".into()),
            Some("plugins/demo.zip".into()),
        )
        .unwrap();
        assert!(!again.is_new);
        assert_eq!(store.list_installed().unwrap().len(), 1);

        // A different file tuple does not match; the real tuple removes it.
        assert!(!uninstall_market_package(&store, "market-1", "other.zip").unwrap());
        assert!(uninstall_market_package(&store, "market-1", "plugins/demo.zip").unwrap());
        assert!(store.list_installed().unwrap().is_empty());
        assert!(!store.base_dir().join("installed/demo").exists());

        let _ = fs::remove_dir_all(store.base_dir());
    }

    #[test]
    fn rejects_manifest_without_id() {
        let store = temp_store("invalid");
        let error = install_market_package(&store, r#"{"name":"no-id","tools":[]}"#, None, None)
            .unwrap_err();
        assert!(error.contains("pluginId") || error.contains("invalid"));
        let _ = fs::remove_dir_all(store.base_dir());
    }
}
