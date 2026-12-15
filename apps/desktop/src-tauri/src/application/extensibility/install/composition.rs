//! D16 composite-package single-transaction installation.
//!
//! A composite plugin declares multiple `runtimes[]` (UI surface, independent
//! backend process, agent bundle, …). All bindings are materialised into ONE
//! staging composition directory and committed with a single atomic rename and
//! a single records.json transition. If ANY runtime is invalid or fails
//! materialisation, the whole staging tree is discarded and no destination
//! directory or record remains — there is no partially installed composite.
//!
//! Consent/enablement is tracked per runtime binding; installing never grants
//! consent for any binding.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::Value;

use super::error::InstallError;
use super::manifest::{copy_plugin_tree, fingerprint_tree, PluginManifest};
use super::records::{now_secs, InstallState, InstalledRecord, PluginSourceStore, RuntimeInstall};
use super::signing::{self, SignaturePolicy, TrustAnchorSet};

static COMPOSITION_COUNTER: AtomicU64 = AtomicU64::new(0);

/// One declared runtime binding from `plugin.json.runtimes[]`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RuntimeSpec {
    pub runtime_id: String,
    pub kind: String,
    pub binding: String,
    /// Source directory relative to the plugin root.
    pub source_dir: String,
}

/// Parse `runtimes[]` from a raw manifest. Each entry needs `runtimeId` and
/// `sourceDir`; `kind`/`binding` default to safe values.
pub fn parse_runtimes(manifest: &Value) -> Result<Vec<RuntimeSpec>, InstallError> {
    let array = manifest
        .get("runtimes")
        .and_then(Value::as_array)
        .ok_or_else(|| InstallError::ManifestInvalid {
            path: "runtimes".to_string(),
            detail: "composite package requires a runtimes[] array".to_string(),
        })?;
    if array.is_empty() {
        return Err(InstallError::ManifestInvalid {
            path: "runtimes".to_string(),
            detail: "runtimes[] must contain at least one binding".to_string(),
        });
    }
    let mut seen = std::collections::HashSet::new();
    let mut specs = Vec::with_capacity(array.len());
    for (index, entry) in array.iter().enumerate() {
        let object = entry
            .as_object()
            .ok_or_else(|| InstallError::ManifestInvalid {
                path: format!("runtimes[{index}]"),
                detail: "runtime binding must be an object".to_string(),
            })?;
        let runtime_id = object
            .get("runtimeId")
            .and_then(Value::as_str)
            .or_else(|| object.get("id").and_then(Value::as_str))
            .unwrap_or("")
            .trim()
            .to_string();
        if runtime_id.is_empty() {
            return Err(InstallError::ManifestInvalid {
                path: format!("runtimes[{index}].runtimeId"),
                detail: "runtimeId is required".to_string(),
            });
        }
        if !seen.insert(runtime_id.clone()) {
            return Err(InstallError::ManifestInvalid {
                path: format!("runtimes[{index}].runtimeId"),
                detail: format!("duplicate runtimeId {runtime_id:?}"),
            });
        }
        let source_dir = object
            .get("sourceDir")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        if source_dir.is_empty() || source_dir == "." {
            return Err(InstallError::ManifestInvalid {
                path: format!("runtimes[{index}].sourceDir"),
                detail: "each runtime needs a non-root sourceDir".to_string(),
            });
        }
        if source_dir.contains("..") || source_dir.starts_with('/') || source_dir.contains('\\') {
            return Err(InstallError::InvalidRequest {
                detail: format!("runtime {runtime_id:?} has unsafe sourceDir {source_dir:?}"),
            });
        }
        let kind = object
            .get("kind")
            .and_then(Value::as_str)
            .unwrap_or("native")
            .to_string();
        let binding = object
            .get("binding")
            .and_then(Value::as_str)
            .unwrap_or("B3-spi")
            .to_string();
        specs.push(RuntimeSpec {
            runtime_id,
            kind,
            binding,
            source_dir,
        });
    }
    Ok(specs)
}

/// Install a validated composite package transactionally.
///
/// `plugin_dir` is the materialised, manifest-validated plugin root containing
/// every runtime source directory. `revision` is the immutable source revision.
pub fn install_composition(
    store: &PluginSourceStore,
    plugin_dir: &Path,
    manifest: &PluginManifest,
    raw_manifest: &Value,
    revision: &str,
    source_id: &str,
    trust_anchors: &TrustAnchorSet,
    signature_policy: SignaturePolicy,
) -> Result<InstalledRecord, InstallError> {
    // Verify the detached manifest signature before any staging/commit, so a
    // tampered composite never materialises runtimes.
    let verified_tier =
        signing::verify_manifest_dir(plugin_dir, trust_anchors, signature_policy)?;
    let specs = parse_runtimes(raw_manifest)?;

    // Validate every runtime source exists and is confined BEFORE copying.
    let canonical_root = fs::canonicalize(plugin_dir).map_err(|error| InstallError::Io {
        detail: format!(
            "cannot canonicalize plugin dir {}: {error}",
            plugin_dir.display()
        ),
    })?;
    for spec in &specs {
        let candidate = canonical_root.join(&spec.source_dir);
        let canonical =
            fs::canonicalize(&candidate).map_err(|_| InstallError::ManifestInvalid {
                path: spec.source_dir.clone(),
                detail: format!("runtime {} source directory is missing", spec.runtime_id),
            })?;
        if !canonical.starts_with(&canonical_root) || !canonical.is_dir() {
            return Err(InstallError::ManifestInvalid {
                path: spec.source_dir.clone(),
                detail: format!(
                    "runtime {} source escapes root or is not a directory",
                    spec.runtime_id
                ),
            });
        }
    }

    // One staging composition directory holds the whole package.
    let staging = create_composition_staging(store)?;
    let composition_stage = staging.join("composition");
    let outcome = copy_plugin_tree(plugin_dir, &composition_stage)
        .and_then(|_| {
            // Re-verify each runtime inside the copied tree.
            for spec in &specs {
                let copied = composition_stage.join(&spec.source_dir);
                if !copied.is_dir() {
                    return Err(InstallError::ManifestInvalid {
                        path: spec.source_dir.clone(),
                        detail: format!("runtime {} missing after copy", spec.runtime_id),
                    });
                }
            }
            Ok(())
        })
        .and_then(|_| fingerprint_tree(&composition_stage));

    let integrity = match outcome {
        Ok(hash) => hash,
        Err(error) => {
            let _ = fs::remove_dir_all(&staging);
            return Err(error);
        }
    };

    let relative_dir = format!("installed/{}/{}", manifest.id, revision);
    let destination = store.base_dir().join(&relative_dir);
    if destination.exists() {
        let _ = fs::remove_dir_all(&staging);
        return Err(InstallError::Conflict {
            detail: format!(
                "composition destination {} already exists",
                destination.display()
            ),
        });
    }
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent).map_err(|error| InstallError::Io {
            detail: format!("cannot create {}: {error}", parent.display()),
        })?;
    }
    // Single atomic commit of the entire composition.
    if let Err(error) = fs::rename(&composition_stage, &destination) {
        let _ = fs::remove_dir_all(&staging);
        return Err(InstallError::Io {
            detail: format!("cannot atomically commit composition: {error}"),
        });
    }
    // Remove the now-empty staging run directory.
    let _ = fs::remove_dir_all(&staging);

    let runtimes: Vec<RuntimeInstall> = specs
        .iter()
        .map(|spec| RuntimeInstall {
            runtime_id: spec.runtime_id.clone(),
            kind: spec.kind.clone(),
            binding: spec.binding.clone(),
            dir: format!("{}/{}", relative_dir, spec.source_dir),
            consented: false,
            enabled: false,
        })
        .collect();

    let installed_at = now_secs();
    let commit = store.mutate_try(|records| {
        // Preserve verifier-supplied trust/risk across composite upgrades.
        let (history, trust_tier, risk_level, trust_label) =
            match records.installed.iter().find(|r| r.id == manifest.id) {
                Some(existing) if existing.revision != revision => {
                    let mut next = vec![existing.active_revision()];
                    next.extend(existing.history.iter().cloned());
                    next.truncate(5);
                    (
                        next,
                        existing.trust_tier,
                        existing.risk_level.clone(),
                        existing.trust_label.clone(),
                    )
                }
                Some(existing) => (
                    existing.history.clone(),
                    existing.trust_tier,
                    existing.risk_level.clone(),
                    existing.trust_label.clone(),
                ),
                None => (Vec::new(), None, None, None),
            };
            // A freshly verified signature is authoritative for the tier.
            let trust_tier = verified_tier.or(trust_tier);
        let record = InstalledRecord {
            id: manifest.id.clone(),
            name: manifest.name.clone(),
            plugin_type: manifest.plugin_type,
            version: manifest.version.clone(),
            source_id: source_id.to_string(),
            revision: revision.to_string(),
            dir: relative_dir.clone(),
            integrity,
            state: InstallState::Installed,
            installed_at,
            updated_at: installed_at,
            history,
            runtimes: runtimes.clone(),
            trust_tier,
            risk_level,
            trust_label,
            market_id: None,
            file_path: None,
        };
        if let Some(slot) = records.installed.iter_mut().find(|r| r.id == manifest.id) {
            *slot = record;
        } else {
            records.installed.push(record);
        }
        Ok(())
    });

    if let Err(error) = commit {
        // Compensation: remove the committed composition so a record failure
        // leaves no orphan binding.
        let _ = fs::remove_dir_all(&destination);
        return Err(error.into());
    }

    store
        .get_installed(&manifest.id)?
        .ok_or_else(|| InstallError::Records {
            detail: format!("composition {} missing after commit", manifest.id),
        })
}

/// Set per-binding consent/enablement for a composite runtime. Returns the
/// updated record; unknown plugin/runtime is a NotFound error.
pub fn set_runtime_consent(
    store: &PluginSourceStore,
    plugin_id: &str,
    runtime_id: &str,
    consented: bool,
) -> Result<InstalledRecord, InstallError> {
    let records = store.mutate_try(|records| {
        let record = records
            .installed
            .iter_mut()
            .find(|r| r.id == plugin_id)
            .ok_or_else(|| super::records::PluginSourceError::NotFound(plugin_id.to_string()))?;
        let runtime = record
            .runtimes
            .iter_mut()
            .find(|r| r.runtime_id == runtime_id)
            .ok_or_else(|| super::records::PluginSourceError::NotFound(runtime_id.to_string()))?;
        runtime.consented = consented;
        record.updated_at = now_secs();
        Ok(())
    })?;
    records
        .installed
        .into_iter()
        .find(|r| r.id == plugin_id)
        .ok_or_else(|| InstallError::NotFound {
            detail: plugin_id.to_string(),
        })
}

fn create_composition_staging(store: &PluginSourceStore) -> Result<PathBuf, InstallError> {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let counter = COMPOSITION_COUNTER.fetch_add(1, Ordering::Relaxed);
    let dir = store
        .base_dir()
        .join(".staging")
        .join(format!("comp-{nanos}-{}-{counter}", std::process::id()));
    fs::create_dir_all(&dir).map_err(|error| InstallError::Io {
        detail: format!(
            "cannot create composition staging {}: {error}",
            dir.display()
        ),
    })?;
    Ok(dir)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    struct TempRoot(PathBuf);
    impl TempRoot {
        fn new(label: &str) -> Self {
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            let dir = std::env::temp_dir().join(format!(
                "pt-composition-{label}-{}-{nanos}",
                std::process::id()
            ));
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
        fn path(&self) -> &Path {
            &self.0
        }
    }
    impl Drop for TempRoot {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn write_plugin(root: &Path, runtimes_json: &str) -> PathBuf {
        let plugin = root.join("plugin");
        fs::create_dir_all(&plugin).unwrap();
        fs::write(
            plugin.join("plugin.json"),
            format!(r#"{{"schema":"peers.plugin/v1","id":"peers.vocab","type":"agent","name":"Vocab","version":"0.1.0","runtimes":{runtimes_json}}}"#),
        )
        .unwrap();
        for rt in ["ui", "backend", "agent"] {
            let dir = plugin.join(rt);
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join("marker.txt"), rt).unwrap();
        }
        plugin
    }

    fn valid_runtimes() -> &'static str {
        r#"[
          {"runtimeId":"ui","kind":"lynx","binding":"B1-sandboxed-ui","sourceDir":"ui"},
          {"runtimeId":"backend","kind":"native","binding":"B2-process","sourceDir":"backend"},
          {"runtimeId":"agent","kind":"agent-package","binding":"B0-content","sourceDir":"agent"}
        ]"#
    }

    #[test]
    fn composite_install_commits_all_runtimes_as_one_record() {
        let data = TempRoot::new("ok");
        let store = PluginSourceStore::new(data.path());
        let plugin = write_plugin(data.path(), valid_runtimes());
        let raw: Value =
            serde_json::from_str(&fs::read_to_string(plugin.join("plugin.json")).unwrap()).unwrap();
        let manifest =
            PluginManifest::parse(&fs::read(plugin.join("plugin.json")).unwrap()).unwrap();

        let record =
            install_composition(&store, &plugin, &manifest, &raw, "rev123", "tap", &TrustAnchorSet::default(), SignaturePolicy::Optional).unwrap();
        assert_eq!(record.runtimes.len(), 3);
        assert!(record.runtimes.iter().all(|r| !r.consented && !r.enabled));
        let base = store.base_dir();
        for rt in &record.runtimes {
            assert!(
                base.join(&rt.dir).join("marker.txt").exists(),
                "runtime dir missing: {}",
                rt.dir
            );
        }
        assert!(base.join(&record.dir).join("plugin.json").exists());
        // No staging leftovers.
        let staging = base.join(".staging");
        if staging.exists() {
            assert!(fs::read_dir(&staging).unwrap().next().is_none());
        }
    }

    #[test]
    fn missing_runtime_fails_without_record_or_destination() {
        let data = TempRoot::new("fail");
        let store = PluginSourceStore::new(data.path());
        // Declare a runtime whose source dir does not exist.
        let bad = r#"[
          {"runtimeId":"ui","kind":"lynx","binding":"B1","sourceDir":"ui"},
          {"runtimeId":"ghost","kind":"native","binding":"B2","sourceDir":"nope"}
        ]"#;
        let plugin = write_plugin(data.path(), bad);
        let raw: Value =
            serde_json::from_str(&fs::read_to_string(plugin.join("plugin.json")).unwrap()).unwrap();
        let manifest =
            PluginManifest::parse(&fs::read(plugin.join("plugin.json")).unwrap()).unwrap();

        let err = install_composition(&store, &plugin, &manifest, &raw, "rev1", "", &TrustAnchorSet::default(), SignaturePolicy::Optional).unwrap_err();
        assert!(matches!(err, InstallError::ManifestInvalid { .. }));
        assert!(store.list_installed().unwrap().is_empty());
        assert!(!data.path().join("installed").exists());
    }

    #[test]
    fn per_runtime_consent_is_independent() {
        let data = TempRoot::new("consent");
        let store = PluginSourceStore::new(data.path());
        let plugin = write_plugin(data.path(), valid_runtimes());
        let raw: Value =
            serde_json::from_str(&fs::read_to_string(plugin.join("plugin.json")).unwrap()).unwrap();
        let manifest =
            PluginManifest::parse(&fs::read(plugin.join("plugin.json")).unwrap()).unwrap();
        install_composition(&store, &plugin, &manifest, &raw, "rev1", "", &TrustAnchorSet::default(), SignaturePolicy::Optional).unwrap();

        let updated = set_runtime_consent(&store, "peers.vocab", "backend", true).unwrap();
        let backend = updated
            .runtimes
            .iter()
            .find(|r| r.runtime_id == "backend")
            .unwrap();
        assert!(backend.consented);
        let ui = updated
            .runtimes
            .iter()
            .find(|r| r.runtime_id == "ui")
            .unwrap();
        assert!(!ui.consented, "consent must be per-binding");

        assert!(matches!(
            set_runtime_consent(&store, "peers.vocab", "missing", true),
            Err(InstallError::NotFound { .. })
        ));
    }

    #[test]
    fn parse_runtimes_rejects_duplicate_and_traversal() {
        let dup: Value = serde_json::from_str(
            r#"{"runtimes":[{"runtimeId":"a","sourceDir":"a"},{"runtimeId":"a","sourceDir":"b"}]}"#,
        )
        .unwrap();
        assert!(parse_runtimes(&dup).is_err());
        let trav: Value =
            serde_json::from_str(r#"{"runtimes":[{"runtimeId":"a","sourceDir":"../etc"}]}"#)
                .unwrap();
        assert!(parse_runtimes(&trav).is_err());
        let empty: Value = serde_json::from_str(r#"{"runtimes":[]}"#).unwrap();
        assert!(parse_runtimes(&empty).is_err());
    }

    #[test]
    fn signed_composition_promotes_tier_and_tamper_is_rejected() {
        use super::signing::{sign_manifest, SignaturePolicy, TrustAnchor, TrustAnchorSet};

        // Build a minimal valid composite with one UI runtime.
        let src = TempRoot::new("signed-comp-src");
        let plugin_dir = src.path().join("peers.signedcomp");
        fs::create_dir_all(plugin_dir.join("ui")).unwrap();
        let manifest_json = r#"{"schema":"peers.plugin/v1","id":"peers.signedcomp","type":"applet","name":"Signed Comp","version":"1.0.0","runtimes":[{"runtimeId":"ui","kind":"lynx","binding":"B1-sandboxed-ui","sourceDir":"ui"}]}"#;
        fs::write(plugin_dir.join("plugin.json"), manifest_json).unwrap();
        let manifest_bytes = manifest_json.as_bytes();

        let signing_key = ed25519_dalek::SigningKey::from_bytes(&[42u8; 32]);
        let public = signing_key.verifying_key().to_bytes();
        let sig = sign_manifest(&signing_key, "comp-key", manifest_bytes);
        fs::write(
            plugin_dir.join("plugin.sig.json"),
            serde_json::to_vec_pretty(&sig).unwrap(),
        )
        .unwrap();
        let anchors = TrustAnchorSet::new(vec![TrustAnchor {
            key_id: "comp-key".into(),
            public_key: public,
            trust_tier: 1,
        }]);

        // Happy path: signed composite installs and inherits the anchor tier.
        let data = TempRoot::new("signed-comp-data");
        let store = PluginSourceStore::new(data.path());
        let manifest = PluginManifest::parse(manifest_bytes).unwrap();
        let raw: Value = serde_json::from_slice(manifest_bytes).unwrap();
        let record = install_composition(
            &store,
            &plugin_dir,
            &manifest,
            &raw,
            "rev1",
            "tap",
            &anchors,
            SignaturePolicy::Optional,
        )
        .unwrap();
        assert_eq!(record.trust_tier, Some(1));
        assert_eq!(record.runtimes.len(), 1);

        // Tamper the manifest after signing -> signature_invalid, no record.
        let tampered = r#"{"schema":"peers.plugin/v1","id":"peers.signedcomp","type":"applet","name":"Evil","version":"1.0.0","runtimes":[{"runtimeId":"ui","kind":"lynx","binding":"B1-sandboxed-ui","sourceDir":"ui"}]}"#;
        fs::write(plugin_dir.join("plugin.json"), tampered).unwrap();
        let tampered_bytes = tampered.as_bytes();
        let tampered_manifest = PluginManifest::parse(tampered_bytes).unwrap();
        let tampered_raw: Value = serde_json::from_slice(tampered_bytes).unwrap();
        let data2 = TempRoot::new("signed-comp-tamper");
        let store2 = PluginSourceStore::new(data2.path());
        let err = install_composition(
            &store2,
            &plugin_dir,
            &tampered_manifest,
            &tampered_raw,
            "rev2",
            "tap",
            &anchors,
            SignaturePolicy::Optional,
        )
        .unwrap_err();
        assert_eq!(err.kind(), "signature_invalid");
        assert!(store2.list_installed().unwrap().is_empty());
    }

    /// Exact-source journey over the real R3 peers.vocab composite artifact.
    ///
    /// Run with:
    /// `PEERS_PLUGINS_HOME=/home/shuxian/some-projects/peers-plugins cargo test --bin peers-touch-desktop composition_real_vocab -- --ignored`
    #[test]
    #[ignore = "requires PEERS_PLUGINS_HOME with the peers.vocab composite plugin"]
    fn composition_real_vocab_installs_three_bindings() {
        let home = std::env::var("PEERS_PLUGINS_HOME").unwrap_or_else(|_| {
            ["../../../../peers-plugins", "../peers-plugins"]
                .iter()
                .find_map(|candidate| {
                    let p = Path::new(candidate).join("applets/peers.vocab/plugin.json");
                    p.exists().then(|| candidate.to_string())
                })
                .expect("PEERS_PLUGINS_HOME or sibling peers-plugins")
        });
        let plugin_dir = Path::new(&home).join("applets/peers.vocab");
        let data = TempRoot::new("real-vocab");
        let store = PluginSourceStore::new(data.path());

        let plugin_bytes = fs::read(plugin_dir.join("plugin.json")).unwrap();
        let manifest = PluginManifest::parse(&plugin_bytes).unwrap();
        let raw: Value = serde_json::from_slice(&plugin_bytes).unwrap();
        let record = install_composition(
            &store,
            &plugin_dir,
            &manifest,
            &raw,
            "vocab-rev-1",
            "official",
            &TrustAnchorSet::default(),
            SignaturePolicy::Optional,
        )
        .unwrap();

        assert_eq!(record.id, "peers.vocab");
        assert_eq!(record.runtimes.len(), 3);
        let ids: Vec<&str> = record
            .runtimes
            .iter()
            .map(|r| r.runtime_id.as_str())
            .collect();
        assert_eq!(ids, vec!["ui", "backend", "agent"]);
        let base = store.base_dir();
        for runtime in &record.runtimes {
            assert!(base.join(&runtime.dir).exists(), "missing {}", runtime.dir);
        }
        let backend = record
            .runtimes
            .iter()
            .find(|r| r.runtime_id == "backend")
            .unwrap();
        assert!(base.join(&backend.dir).join("srs.mjs").exists());
    }
}
