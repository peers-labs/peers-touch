//! Shared test fixtures for the UEA cutover after the legacy
//! `application/plugins` module was removed. These seed a temp Desktop data root
//! and a representative legacy plugin document. The env-lock serialises tests
//! that mutate `PEERS_STORAGE_ROOT`.

use std::path::PathBuf;

/// Run `f` with `PEERS_STORAGE_ROOT` pointed at a fresh temp directory.
pub fn with_temp_storage_root(f: impl FnOnce()) {
    let _guard = crate::infrastructure::storage::test_storage_env_lock();
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("system time")
        .as_nanos();
    let base = std::env::temp_dir().join(format!(
        "peers-touch-uea-test-{}-{nanos}",
        std::process::id()
    ));
    std::fs::create_dir_all(&base).expect("temp storage root");
    let previous = std::env::var_os("PEERS_STORAGE_ROOT");
    std::env::set_var("PEERS_STORAGE_ROOT", base.to_str().expect("utf8 path"));
    f();
    match previous {
        Some(value) => std::env::set_var("PEERS_STORAGE_ROOT", value),
        None => std::env::remove_var("PEERS_STORAGE_ROOT"),
    }
    let _ = std::fs::remove_dir_all(&base);
}

/// Write a legacy `plugins.json` containing [`sample_legacy_plugin`] and return
/// the path. Mirrors the on-disk shape the one-time importer consumes.
pub fn seed_legacy_store() -> PathBuf {
    let root = crate::application::extensibility::cutover::plugins_root()
        .expect("plugins root under temp storage");
    std::fs::create_dir_all(&root).expect("plugins root");
    let wrapper: serde_json::Value =
        serde_json::from_str(&sample_legacy_plugin()).expect("sample manifest");
    let manifest = wrapper.get("plugin").cloned().unwrap_or(wrapper);
    let store = serde_json::json!({
        "plugins": [{
            "installedAt": "2026-12-13T10:00:00Z",
            "marketId": "market",
            "filePath": null,
            "manifest": manifest
        }]
    });
    let path = root.join("plugins.json");
    std::fs::write(&path, serde_json::to_string_pretty(&store).unwrap()).expect("write store");
    path
}

/// The canonical constrained static plugin used by cutover/Journey tests.
pub fn sample_legacy_plugin() -> String {
    r#"{
      "plugin": {
        "pluginId": "demo",
        "name": "Demo Plugin",
        "description": "A constrained plugin",
        "version": "1.0.0",
        "trustLevel": "community",
        "riskLevel": "medium",
        "source": "market",
        "tools": [
          {
            "name": "summarize",
            "description": "Return a static summary",
            "needsApproval": true,
            "riskLevel": "medium",
            "schema": {"type":"object","properties":{"text":{"type":"string"}}},
            "runtime": {"kind":"static","response":{"summary":"ok"}}
          }
        ]
      }
    }"#
    .to_string()
}
