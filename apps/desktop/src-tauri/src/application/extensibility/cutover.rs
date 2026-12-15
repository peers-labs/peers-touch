//! C7 runtime projection seam: the unified install kernel is the single source
//! of plugin capabilities.
//!
//! After the cutover the legacy `application/plugins` store is deleted. On an
//! upgraded machine the old `<data>/plugins/plugins.json` is imported once into
//! `records.json` plus materialised `legacy-manifest.json` revisions by
//! [`ensure_legacy_imported`]; the marker file makes this idempotent and the
//! process-local stat cache avoids re-reading the store on hot paths. The
//! legacy file is never deleted or mutated.
//!
//! The kernel projection/executor is equivalent to the old registry and
//! capability identity (proven by the cutover parity and exact-source
//! Journeys); retired HTTP connectors are projected but refused at execution
//! until re-authored as D17 independent backends.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::UNIX_EPOCH;

use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::application::extensibility::install::records::PluginSourceStore;
use crate::application::extensibility::migration::import::import_legacy_store_file;
use crate::application::extensibility::migration::legacy_executor::list_imported_capabilities;
use crate::application::extensibility::projection::legacy_import::project_imported_store;
use crate::application::extensibility::projection::registry::project_registry_entries;
use crate::infrastructure::storage::{self, StorageKind};

/// Marker file storing the sha256 of the last imported legacy store document.
const IMPORT_MARKER_FILE: &str = "legacy-import.sha256";

/// Process-global version of the kernel capability projection. Advanced whenever
/// a kernel legacy-package install/uninstall/import changes the records the
/// kernel projection reads. The supervisor polls this to hot-reload workers.
static KERNEL_PROJECTION_EPOCH: AtomicU64 = AtomicU64::new(1);

pub fn kernel_projection_epoch() -> u64 {
    KERNEL_PROJECTION_EPOCH.load(Ordering::Acquire)
}

pub fn advance_kernel_projection() {
    KERNEL_PROJECTION_EPOCH.fetch_add(1, Ordering::AcqRel);
}

/// Epoch polled by the supervisor; the kernel is now the only source.
pub fn projection_epoch() -> u64 {
    kernel_projection_epoch()
}

/// Resolve the production plugins root (`<data>/plugins`), the same directory
/// that holds `records.json` and (for upgrades) the legacy `plugins.json`.
pub fn plugins_root() -> Result<PathBuf, String> {
    storage::app_file_path("desktop", StorageKind::Data, &["plugins"])
        .map_err(|error| format!("failed to resolve plugins data root: {error:?}"))
}

/// Project plugin registry entries from the kernel, ensuring the one-time
/// legacy import is current.
pub fn plugin_tool_entries() -> Result<Vec<Value>, String> {
    kernel_entries()
}

/// Kernel-sourced registry entries, ensuring the legacy import is current.
pub fn kernel_entries() -> Result<Vec<Value>, String> {
    let root = plugins_root()?;
    let store = PluginSourceStore::new(&root);
    ensure_legacy_imported(&root, &store)?;
    let tools = project_imported_store(&store)?;
    Ok(project_registry_entries(&tools))
}

/// `(capability_id, version) -> canonical definition bytes` for advertisement.
/// Built once per advertisement instead of scanning the store per contract.
pub fn plugin_definition_index(
    actor_ptid: &str,
) -> Result<HashMap<(String, String), Vec<u8>>, String> {
    let root = plugins_root()?;
    let store = PluginSourceStore::new(&root);
    ensure_legacy_imported(&root, &store)?;
    Ok(list_imported_capabilities(&store, actor_ptid)?
        .into_iter()
        .map(|item| {
            (
                (item.refs.capability_id, item.refs.version),
                item.definition_bytes,
            )
        })
        .collect())
}

/// Process-local stat cache so the hot list/dispatch paths do not read and hash
/// the legacy store on every call. The on-disk marker remains the durable,
/// cross-process guard; this only skips the stat+read when `mtime`/`len` are
/// unchanged within this process.
static IMPORT_STAT_CACHE: OnceLock<Mutex<HashMap<PathBuf, ImportCacheEntry>>> = OnceLock::new();

#[derive(Clone)]
struct ImportCacheEntry {
    mtime_nanos: u128,
    len: u64,
    digest: String,
}

/// Import the legacy `plugins.json` into the kernel when its content changed
/// since the last successful import marker. Idempotent and non-destructive.
pub fn ensure_legacy_imported(root: &Path, store: &PluginSourceStore) -> Result<(), String> {
    let legacy_path = root.join("plugins.json");
    let Ok(metadata) = std::fs::metadata(&legacy_path) else {
        // Missing legacy store is the normal no-legacy case.
        return Ok(());
    };
    let mtime_nanos = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let len = metadata.len();

    if let Some(entry) = cached_entry(&legacy_path) {
        if entry.mtime_nanos == mtime_nanos && entry.len == len {
            return Ok(());
        }
    }

    let content = std::fs::read_to_string(&legacy_path)
        .map_err(|error| format!("failed to read legacy plugins store: {error}"))?;
    let digest = sha256_hex(content.as_bytes());
    let marker_path = root.join(IMPORT_MARKER_FILE);
    let marker_matches = std::fs::read_to_string(&marker_path)
        .map(|previous| previous.trim() == digest)
        .unwrap_or(false);
    if !marker_matches {
        import_legacy_store_file(&legacy_path, store)?;
        storage::write_string_atomic(&marker_path, &digest)
            .map_err(|error| format!("failed to write import marker: {error:?}"))?;
        advance_kernel_projection();
    }
    remember_entry(
        legacy_path,
        ImportCacheEntry {
            mtime_nanos,
            len,
            digest,
        },
    );
    Ok(())
}

fn cached_entry(path: &Path) -> Option<ImportCacheEntry> {
    let cache = IMPORT_STAT_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    cache
        .lock()
        .expect("import cache lock poisoned")
        .get(path)
        .cloned()
}

fn remember_entry(path: PathBuf, entry: ImportCacheEntry) {
    let cache = IMPORT_STAT_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    cache
        .lock()
        .expect("import cache lock poisoned")
        .insert(path, entry);
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::application::extensibility::test_support;

    #[test]
    fn kernel_entries_project_imported_legacy_store_and_are_stable() {
        test_support::with_temp_storage_root(|| {
            test_support::seed_legacy_store();

            let kernel = kernel_entries().expect("kernel entries");
            assert_eq!(kernel.len(), 1);
            assert_eq!(kernel[0]["name"], "plugin.demo.summarize");
            assert_eq!(kernel[0]["trustLevel"], "community");
            assert_eq!(kernel[0]["riskLevel"], "medium");
            assert_eq!(kernel[0]["needs_approval"], true);

            // A second call is served from the marker/cache and stays stable.
            let again = kernel_entries().expect("second kernel entries");
            assert_eq!(again, kernel);
        });
    }
}
