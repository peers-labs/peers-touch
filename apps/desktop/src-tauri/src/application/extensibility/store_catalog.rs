//! D21 store catalog read model.
//!
//! The storefront renders a browsable catalog, but the host does not yet host a
//! remote `catalog.json` (OPP §5.2, undecided). The truthful phase-1 source of
//! catalog entries is the manifests inside the registered plugin taps themselves:
//! each tap is materialised through the same transport the installer uses, then
//! every `plugin.json` is discovered and projected to the SDK `StoreEntry` shape.
//! Installed records overlay their installed/version state and also surface
//! plugins whose tap is currently unreachable, so the store never hides what the
//! user already has.
//!
//! This module is a read model over the shared [`PluginInstallKernel`]; it keeps
//! no second store and performs no writes.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use serde_json::Value;

use super::install::records::{InstalledRecord, SourceRecord};
use super::install::{
    fetch_source, FetchedSource, PluginInstallKernel, PluginManifest, SourceSpec,
};
use super::store_gateway::{entry_to_store_json, manifest_permissions};

static CATALOG_TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Collect store entries for all registered sources, optionally narrowed to one
/// source id. A source that cannot be fetched or scanned is logged and skipped;
/// already-installed plugins are always projected afterward so a transient
/// offline tap never hides the installed surface.
pub fn collect_store_entries(
    kernel: &PluginInstallKernel,
    source_filter: Option<&str>,
) -> Result<Vec<Value>, String> {
    let sources = kernel
        .list_sources()
        .map_err(|error| format!("store.listEntries failed to read sources: {error}"))?;
    let installed = kernel
        .list_installed()
        .map_err(|error| format!("store.listEntries failed to read installs: {error}"))?;
    let installed_by_id: HashMap<&str, &InstalledRecord> = installed
        .iter()
        .map(|record| (record.id.as_str(), record))
        .collect();

    let mut entries: Vec<Value> = Vec::new();
    let mut seen_ids: HashSet<String> = HashSet::new();

    for source in sources {
        if let Some(filter) = source_filter {
            if source.id != filter {
                continue;
            }
        }
        if let Err(error) = scan_source(&source, &installed_by_id, &mut entries, &mut seen_ids) {
            tracing::warn!(
                event = "store_catalog_source_skipped",
                source_id = %source.id,
                locator = %source.locator,
                error = %error,
            );
        }
    }

    // Surface installed plugins that no reachable tap advertised (offline tap,
    // removed source, or legacy install). Respect the optional source filter.
    for record in &installed {
        if seen_ids.contains(&record.id) {
            continue;
        }
        if let Some(filter) = source_filter {
            if record.source_id != filter {
                continue;
            }
        }
        if let Some(entry) = installed_record_to_entry(record, kernel.root()) {
            entries.push(entry);
            seen_ids.insert(record.id.clone());
        }
    }

    Ok(entries)
}

/// Fetch a source tap, retrying the default HEAD when a pinned ref (for example
/// the storefront SDK's hardcoded release branch) does not exist. The catalog is
/// a read model, so degrading to the default revision is preferable to showing
/// an empty store; the resolved revision is returned and later installs pin it.
fn fetch_tap(spec: &SourceSpec, staging_root: &Path) -> Result<FetchedSource, String> {
    let primary = staging_root.join("primary");
    fs::create_dir_all(&primary).map_err(|error| {
        format!(
            "cannot create catalog staging dir {}: {error}",
            primary.display()
        )
    })?;
    match fetch_source(spec, &primary) {
        Ok(fetched) => Ok(fetched),
        Err(primary_error) if spec.reference.is_some() => {
            tracing::warn!(
                event = "store_catalog_ref_fallback",
                locator = %spec.locator,
                reference = spec.reference.as_deref().unwrap_or_default(),
                error = %primary_error,
            );
            let fallback = staging_root.join("fallback");
            fs::create_dir_all(&fallback).map_err(|error| {
                format!(
                    "cannot create fallback staging dir {}: {error}",
                    fallback.display()
                )
            })?;
            let mut default_spec = spec.clone();
            default_spec.reference = None;
            fetch_source(&default_spec, &fallback)
                .map_err(|error| format!("fetch source {:?} failed: {error}", spec.locator))
        }
        Err(error) => Err(format!("fetch source {:?} failed: {error}", spec.locator)),
    }
}

/// Resolve the tap-relative subdirectory that contains `plugin.json` for one
/// plugin id. This lets `store.install` install any discovered type without a
/// hardcoded layout or an SDK-supplied subdir.
pub fn find_plugin_subdir(
    kernel: &PluginInstallKernel,
    source_id: &str,
    plugin_id: &str,
) -> Result<Option<String>, String> {
    let source = kernel
        .store()
        .get_source(source_id)
        .map_err(|error| format!("store.install cannot read source {source_id:?}: {error}"))?
        .ok_or_else(|| format!("store.install source {source_id:?} is not registered"))?;
    let staging = unique_temp_dir();
    fs::create_dir_all(&staging).map_err(|error| {
        format!(
            "cannot create catalog staging dir {}: {error}",
            staging.display()
        )
    })?;
    let spec = SourceSpec {
        kind: source.kind,
        locator: source.locator.clone(),
        reference: source.reference.clone(),
    };
    let outcome = fetch_tap(&spec, &staging).and_then(|fetched| {
        Ok(
            find_manifest_subdir(&fetched.tap_dir, plugin_id).map(|path| {
                path.to_string_lossy()
                    .replace(std::path::MAIN_SEPARATOR, "/")
            }),
        )
    });
    if let Err(cleanup) = fs::remove_dir_all(&staging) {
        tracing::warn!(
            event = "store_catalog_cleanup_failed",
            dir = %staging.display(),
            error = %cleanup,
        );
    }
    outcome
}

fn scan_source(
    source: &SourceRecord,
    installed_by_id: &HashMap<&str, &InstalledRecord>,
    entries: &mut Vec<Value>,
    seen_ids: &mut HashSet<String>,
) -> Result<(), String> {
    let staging = unique_temp_dir();
    fs::create_dir_all(&staging).map_err(|error| {
        format!(
            "cannot create catalog staging dir {}: {error}",
            staging.display()
        )
    })?;

    let result = (|| -> Result<(), String> {
        let spec = SourceSpec {
            kind: source.kind,
            locator: source.locator.clone(),
            reference: source.reference.clone(),
        };
        let fetched = fetch_tap(&spec, &staging)
            .map_err(|error| format!("fetch source {:?} failed: {error}", source.id))?;
        scan_tap_dir(
            &fetched.tap_dir,
            source,
            &fetched.revision,
            installed_by_id,
            entries,
            seen_ids,
        );
        Ok(())
    })();

    if let Err(cleanup) = fs::remove_dir_all(&staging) {
        tracing::warn!(
            event = "store_catalog_cleanup_failed",
            dir = %staging.display(),
            error = %cleanup,
        );
    }
    result
}

/// Walk a materialised tap for `plugin.json` manifests and project valid ones.
pub fn scan_tap_dir(
    tap_dir: &Path,
    source: &SourceRecord,
    revision: &str,
    installed_by_id: &HashMap<&str, &InstalledRecord>,
    entries: &mut Vec<Value>,
    seen_ids: &mut HashSet<String>,
) {
    walk_manifests(
        tap_dir,
        0,
        tap_dir,
        source,
        revision,
        installed_by_id,
        entries,
        seen_ids,
    );
}

const MAX_MANIFEST_DEPTH: usize = 5;

/// Locate the tap-relative directory of the `plugin.json` whose id matches.
fn find_manifest_subdir(tap_dir: &Path, plugin_id: &str) -> Option<PathBuf> {
    fn walk(dir: &Path, depth: usize, tap_root: &Path, plugin_id: &str) -> Option<PathBuf> {
        if depth > MAX_MANIFEST_DEPTH {
            return None;
        }
        let Ok(read_dir) = fs::read_dir(dir) else {
            return None;
        };
        for entry in read_dir.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if path.is_dir() {
                if matches!(name.as_str(), ".git" | "node_modules" | "target") {
                    continue;
                }
                if let Some(found) = walk(&path, depth + 1, tap_root, plugin_id) {
                    return Some(found);
                }
            } else if name == "plugin.json" {
                let Ok(bytes) = fs::read(&path) else {
                    continue;
                };
                let Ok(manifest) = PluginManifest::parse(&bytes) else {
                    continue;
                };
                if manifest.id == plugin_id {
                    let plugin_dir = path.parent().unwrap_or(dir);
                    return plugin_dir
                        .strip_prefix(tap_root)
                        .ok()
                        .map(Path::to_path_buf);
                }
            }
        }
        None
    }
    walk(tap_dir, 0, tap_dir, plugin_id)
}

fn walk_manifests(
    dir: &Path,
    depth: usize,
    tap_root: &Path,
    source: &SourceRecord,
    revision: &str,
    installed_by_id: &HashMap<&str, &InstalledRecord>,
    entries: &mut Vec<Value>,
    seen_ids: &mut HashSet<String>,
) {
    if depth > MAX_MANIFEST_DEPTH {
        return;
    }
    let Ok(read_dir) = fs::read_dir(dir) else {
        return;
    };
    for entry in read_dir.flatten() {
        let path = entry.path();
        let file_name = entry.file_name();
        let name = file_name.to_string_lossy();
        if path.is_dir() {
            if matches!(name.as_ref(), ".git" | "node_modules" | "target") {
                continue;
            }
            walk_manifests(
                &path,
                depth + 1,
                tap_root,
                source,
                revision,
                installed_by_id,
                entries,
                seen_ids,
            );
        } else if name == "plugin.json" {
            if let Some(value) =
                manifest_to_entry(&path, tap_root, source.id.as_str(), revision, installed_by_id)
            {
                if seen_ids.insert(value["id"].as_str().unwrap_or_default().to_string()) {
                    entries.push(value);
                }
            }
        }
    }
}

fn manifest_to_entry(
    manifest_path: &Path,
    tap_root: &Path,
    source_id: &str,
    revision: &str,
    installed_by_id: &HashMap<&str, &InstalledRecord>,
) -> Option<Value> {
    let bytes = fs::read(manifest_path).ok()?;
    let manifest = PluginManifest::parse(&bytes).ok()?;
    let raw: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    let description = raw
        .get("description")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let permissions = manifest_permissions(&raw);

    let installed_record = installed_by_id.get(manifest.id.as_str()).copied();
    let installed = installed_record.is_some();
    let update_available =
        installed_record.is_some_and(|record| record.version != manifest.version);

    let mut entry = entry_to_store_json(
        &manifest.id,
        manifest.plugin_type.as_str(),
        &manifest.name,
        &description,
        &manifest.version,
        source_id,
        revision,
        &permissions,
        installed,
        update_available,
    );
    // Tap-relative manifest directory is the exact `pluginSubdir` the
    // installer accepts, so shell market surfaces can install without
    // re-discovering the layout.
    if let Some(subdir) = manifest_path
        .parent()
        .and_then(|parent| parent.strip_prefix(tap_root).ok())
    {
        let subdir = subdir.to_string_lossy().replace(std::path::MAIN_SEPARATOR, "/");
        if let Some(object) = entry.as_object_mut() {
            object.insert("subdir".to_string(), Value::String(subdir));
        }
    }
    Some(entry)
}

/// Project an installed record that no reachable tap advertised. Enrich the
/// description/permissions from its materialised manifest when available.
fn installed_record_to_entry(record: &InstalledRecord, kernel_root: &Path) -> Option<Value> {
    let mut description = String::new();
    let mut permissions = Vec::new();
    let record_dir = Path::new(&record.dir);
    let manifest_path = if record_dir.is_absolute() {
        record_dir.join("plugin.json")
    } else {
        kernel_root.join(record_dir).join("plugin.json")
    };
    if let Ok(bytes) = fs::read(&manifest_path) {
        if let Ok(raw) = serde_json::from_slice::<Value>(&bytes) {
            description = raw
                .get("description")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            permissions = manifest_permissions(&raw);
        }
    }
    Some(entry_to_store_json(
        &record.id,
        record.plugin_type.as_str(),
        &record.name,
        &description,
        &record.version,
        &record.source_id,
        &record.revision,
        &permissions,
        true,
        false,
    ))
}

fn unique_temp_dir() -> PathBuf {
    let counter = CATALOG_TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    std::env::temp_dir().join(format!(
        "peers-store-catalog-{}-{}-{}",
        std::process::id(),
        counter,
        now_millis()
    ))
}

fn now_millis() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::application::extensibility::install::records::SourceKind;
    use std::fs;

    fn write_manifest(root: &Path, relative: &str, id: &str, version: &str, capabilities: &[&str]) {
        let plugin_dir = root.join(relative);
        fs::create_dir_all(&plugin_dir).unwrap();
        let caps = capabilities
            .iter()
            .map(|value| format!("\"{value}\""))
            .collect::<Vec<_>>()
            .join(",");
        fs::write(
            plugin_dir.join("plugin.json"),
            format!(
                r#"{{
                  "schema": "peers.plugin/v1",
                  "id": "{id}",
                  "type": "applet",
                  "name": "{id} Name",
                  "description": "desc for {id}",
                  "version": "{version}",
                  "capabilities": [{caps}]
                }}"#
            ),
        )
        .unwrap();
    }

    fn tap_source(root: &Path) -> SourceRecord {
        SourceRecord {
            id: "local-tap".to_string(),
            name: "Local Tap".to_string(),
            locator: root.display().to_string(),
            kind: SourceKind::Local,
            reference: None,
            enabled: true,
            added_at: 1,
        }
    }

    #[test]
    fn scans_nested_manifests_and_projects_sdk_shape() {
        let tap = tempfile_like_dir("scan");
        write_manifest(
            &tap,
            "applets/peers.hello",
            "peers.hello",
            "0.1.0",
            &["storage.read"],
        );
        write_manifest(
            &tap,
            "storefront",
            "peers.storefront",
            "0.2.0",
            &["store.install"],
        );
        // Build artifact dirs must not be scanned.
        write_manifest(&tap, "node_modules/evil", "evil.pkg", "9.9.9", &[]);

        let source = tap_source(&tap);
        let installed = HashMap::new();
        let mut entries = Vec::new();
        let mut seen = HashSet::new();
        scan_tap_dir(&tap, &source, "rev1", &installed, &mut entries, &mut seen);

        let ids: Vec<&str> = entries.iter().map(|e| e["id"].as_str().unwrap()).collect();
        assert!(ids.contains(&"peers.hello"));
        assert!(ids.contains(&"peers.storefront"));
        assert!(!ids.contains(&"evil.pkg"));
        let hello = entries.iter().find(|e| e["id"] == "peers.hello").unwrap();
        assert_eq!(hello["sourceId"], "local-tap");
        assert_eq!(hello["revision"], "rev1");
        assert_eq!(hello["installed"], false);
        assert_eq!(hello["updateAvailable"], false);
        assert_eq!(hello["permissions"][0], "storage.read");
        cleanup(&tap);
    }

    #[test]
    fn overlays_installed_and_update_state() {
        let tap = tempfile_like_dir("overlay");
        write_manifest(&tap, "applets/peers.hello", "peers.hello", "0.2.0", &[]);
        let source = tap_source(&tap);

        let installed_record = InstalledRecord {
            id: "peers.hello".to_string(),
            name: "Hello".to_string(),
            plugin_type: crate::application::extensibility::install::PluginType::Applet,
            version: "0.1.0".to_string(),
            source_id: "local-tap".to_string(),
            revision: "old".to_string(),
            dir: tap.display().to_string(),
            integrity: String::new(),
            state: Default::default(),
            installed_at: 1,
            updated_at: 1,
            history: vec![],
            runtimes: vec![],
            trust_tier: None,
            risk_level: None,
            trust_label: None,
            market_id: None,
            file_path: None,
        };
        let mut installed = HashMap::new();
        installed.insert("peers.hello", &installed_record);

        let mut entries = Vec::new();
        let mut seen = HashSet::new();
        scan_tap_dir(&tap, &source, "rev2", &installed, &mut entries, &mut seen);
        let hello = &entries[0];
        assert_eq!(hello["installed"], true);
        assert_eq!(hello["updateAvailable"], true);
        cleanup(&tap);
    }

    #[test]
    fn find_plugin_subdir_discovers_nested_manifest_path() {
        let root = tempfile_like_dir("subdir-kernel");
        let tap = root.join("tap");
        write_manifest(
            &tap,
            "skills/peers.commit-changelog",
            "peers.commit-changelog",
            "0.1.0",
            &[],
        );
        let kernel = PluginInstallKernel::new(&root);
        kernel
            .register_source(
                "local-tap",
                "Local",
                SourceKind::Local,
                tap.display().to_string(),
                None,
            )
            .unwrap();
        let subdir = find_plugin_subdir(&kernel, "local-tap", "peers.commit-changelog")
            .unwrap()
            .expect("subdir should be discovered");
        assert_eq!(subdir, "skills/peers.commit-changelog");
        assert!(find_plugin_subdir(&kernel, "local-tap", "does.not-exist")
            .unwrap()
            .is_none());
        cleanup(&root);
    }

    fn tempfile_like_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "peers-store-catalog-test-{label}-{}-{}",
            std::process::id(),
            now_millis()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn cleanup(dir: &Path) {
        let _ = fs::remove_dir_all(dir);
    }
}
