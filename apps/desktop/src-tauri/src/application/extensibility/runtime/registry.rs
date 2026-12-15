//! Process-wide registry of supervised plugin backends.
//!
//! The Tauri command layer starts/stops backends by `(plugin_id, runtime_id)`;
//! the registry owns the [`ManagedBackend`] handles so a UI session can reach
//! the loopback origin and teardown is guaranteed (including on replacement).

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use super::super::install::error::InstallError;
use super::super::install::records::{InstalledRecord, PluginSourceStore, RuntimeInstall};
use super::proxy::BackendProxy;
use super::supervisor::{launch, BackendLaunchSpec, ManagedBackend};

static REGISTRY: OnceLock<Mutex<HashMap<String, ManagedBackend>>> = OnceLock::new();

fn table() -> &'static Mutex<HashMap<String, ManagedBackend>> {
    REGISTRY.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn key(plugin_id: &str, runtime_id: &str) -> String {
    format!("{plugin_id}/{runtime_id}")
}

/// Resolve the materialised workdir + launch entry for a runtime binding.
pub fn resolve_runtime(
    store: &PluginSourceStore,
    plugin_id: &str,
    runtime_id: &str,
) -> Result<(InstalledRecord, RuntimeInstall, std::path::PathBuf, String), InstallError> {
    let record = store
        .get_installed(plugin_id)?
        .ok_or_else(|| InstallError::NotFound {
            detail: plugin_id.to_string(),
        })?;
    let runtime = record
        .runtimes
        .iter()
        .find(|r| r.runtime_id == runtime_id)
        .ok_or_else(|| InstallError::NotFound {
            detail: format!("{plugin_id}/{runtime_id}"),
        })?;
    let runtime = runtime.clone();
    let workdir = store.base_dir().join(&runtime.dir);
    // Reference runtimes ship a Node `server.mjs`. A future manifest field can
    // override the entry; default keeps the R3 vocab contract working.
    let entry = if workdir.join("server.mjs").exists() {
        "server.mjs".to_string()
    } else {
        "server.js".to_string()
    };
    Ok((record, runtime, workdir, entry))
}

/// Start (or restart) a backend for an installed runtime and return its
/// loopback base URL.
pub fn start(
    store: &PluginSourceStore,
    plugin_id: &str,
    runtime_id: &str,
) -> Result<String, InstallError> {
    let (_record, _runtime, workdir, entry) = resolve_runtime(store, plugin_id, runtime_id)?;
    if !workdir.is_dir() {
        return Err(InstallError::ManifestInvalid {
            path: workdir.display().to_string(),
            detail: "runtime workdir missing".to_string(),
        });
    }
    let spec = BackendLaunchSpec::node_entry(runtime_id, &workdir, &entry);
    let backend = launch(spec)?;
    let base_url = backend.base_url.clone();

    let mut registry = table().lock().expect("runtime registry lock poisoned");
    if let Some(previous) = registry.insert(key(plugin_id, runtime_id), backend) {
        previous.stop();
    }
    Ok(base_url)
}

/// Stop a running backend. Returns whether one was running.
pub fn stop(plugin_id: &str, runtime_id: &str) -> bool {
    let mut table = table().lock().expect("runtime registry lock poisoned");
    if let Some(backend) = table.remove(&key(plugin_id, runtime_id)) {
        backend.stop();
        true
    } else {
        false
    }
}

/// Stop every supervised backend (app shutdown).
pub fn stop_all() {
    if let Ok(mut table) = table().lock() {
        for (_, backend) in table.drain() {
            backend.stop();
        }
    }
}

/// Whether a runtime currently has a live supervised process.
pub fn is_running(plugin_id: &str, runtime_id: &str) -> bool {
    let table = table().lock().expect("runtime registry lock poisoned");
    table
        .get(&key(plugin_id, runtime_id))
        .is_some_and(ManagedBackend::is_running)
}

/// Build an allowlist-bound proxy for a running backend from its manifest
/// service paths. The caller supplies the allowlist templates (e.g. from
/// applet.manifest.json services).
pub fn proxy_for(
    plugin_id: &str,
    runtime_id: &str,
    allowed_paths: Vec<String>,
) -> Result<BackendProxy, InstallError> {
    let table = table().lock().expect("runtime registry lock poisoned");
    let backend = table
        .get(&key(plugin_id, runtime_id))
        .ok_or_else(|| InstallError::NotFound {
            detail: format!("runtime not started: {plugin_id}/{runtime_id}"),
        })?;
    BackendProxy::new(&backend.base_url, allowed_paths)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn key_is_namespaced() {
        assert_eq!(key("p", "backend"), "p/backend");
    }

    #[test]
    fn stop_and_status_are_false_for_unknown_runtime() {
        assert!(!stop("nonexistent.plugin", "backend"));
        assert!(!is_running("nonexistent.plugin", "backend"));
    }
}
