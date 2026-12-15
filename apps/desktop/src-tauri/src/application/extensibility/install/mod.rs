//! Unified plugin install kernel (UEA C1, Desktop slice).
//!
//! Responsibilities:
//!
//! - register Git/local sources and install a plugin revision from a tap
//!   subdirectory;
//! - validate `peers.plugin/v1` identity/version/type, fingerprint the tree;
//! - stage → atomically rename into `installed/<id>/<rev>/`;
//! - persist [`InstalledRecord`] in `records.json` (the local SoT) with bounded
//!   rollback history;
//! - symmetric uninstall and explicit enable/disable state transitions.
//!
//! The kernel is type-agnostic: consent gates and kind-specific loaders are
//! bound by C2/C3/C4. Install lands in [`InstallState::Installed`] and never
//! implies enabled.

pub mod composition;
pub mod error;
pub mod manifest;
pub mod records;
pub mod signing;
pub mod source;

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::infrastructure::storage::{self, StorageKind};

pub use error::{FetchedSource, InstallError};
pub use manifest::PluginManifest;
pub use records::{
    now_secs, InstallState, InstalledRecord, PluginSourceError, PluginSourceStore, PluginType,
    RevisionRecord, SourceKind, SourceRecord,
};
pub use signing::{
    sign_manifest, ManifestSignature, SignaturePolicy, TrustAnchor, TrustAnchorSet,
    SIGNATURE_FILE,
};
pub use source::{fetch_source, GitTransport, PluginSourceTransport, SourceSpec};

/// Maximum prior revisions retained per plugin for rollback.
const MAX_HISTORY: usize = 5;

static STAGING_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Request to install one plugin from a source tap.
#[derive(Debug, Clone)]
pub struct InstallRequest {
    pub spec: SourceSpec,
    /// Subdirectory of the tap containing `plugin.json`; `.` means the tap root.
    pub plugin_subdir: String,
    /// Optional registered source id recorded on the installation.
    pub source_id: Option<String>,
}

impl InstallRequest {
    pub fn new(spec: SourceSpec, plugin_subdir: impl Into<String>) -> Self {
        Self {
            spec,
            plugin_subdir: plugin_subdir.into(),
            source_id: None,
        }
    }

    pub fn with_source_id(mut self, source_id: impl Into<String>) -> Self {
        self.source_id = Some(source_id.into());
        self
    }
}

/// The install kernel rooted at `<data>/plugins`.
pub struct PluginInstallKernel {
    store: PluginSourceStore,
    trust_anchors: TrustAnchorSet,
    signature_policy: SignaturePolicy,
}

impl PluginInstallKernel {
    /// Create a kernel at an explicit plugins root (tests / composition).
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self {
            store: PluginSourceStore::new(root),
            trust_anchors: TrustAnchorSet::default(),
            signature_policy: SignaturePolicy::Optional,
        }
    }

    /// Attach pinned manifest trust anchors and the verification policy.
    pub fn with_trust_anchors(mut self, anchors: TrustAnchorSet) -> Self {
        self.trust_anchors = anchors;
        self
    }

    /// Set whether installs require a valid signature.
    pub fn with_signature_policy(mut self, policy: SignaturePolicy) -> Self {
        self.signature_policy = policy;
        self
    }

    /// Resolve the production Desktop root `<data>/plugins`.
    ///
    /// If an operator/official provisioned `trust-anchors.json` exists in that
    /// root it is loaded; otherwise the anchor set is empty (local/migration
    /// posture). A present signature that cannot be matched to a pinned anchor
    /// is always rejected.
    pub fn for_desktop_data() -> Result<Self, InstallError> {
        let root = storage::app_file_path("desktop", StorageKind::Data, &["plugins"]).map_err(
            |error| InstallError::Io {
                detail: format!("cannot resolve plugins data root: {error}"),
            },
        )?;
        let trust_anchors = TrustAnchorSet::load_from_file(&root.join("trust-anchors.json"))?;
        Ok(Self::new(root).with_trust_anchors(trust_anchors))
    }

    pub fn root(&self) -> &Path {
        self.store.base_dir()
    }

    pub fn store(&self) -> &PluginSourceStore {
        &self.store
    }

    // ---- source registry -------------------------------------------------

    /// Register or replace a named source.
    pub fn register_source(
        &self,
        id: impl Into<String>,
        name: impl Into<String>,
        kind: SourceKind,
        locator: impl Into<String>,
        reference: Option<String>,
    ) -> Result<SourceRecord, InstallError> {
        let record = SourceRecord {
            id: id.into(),
            name: name.into(),
            locator: locator.into(),
            kind,
            reference,
            enabled: true,
            added_at: now_secs(),
        };
        Ok(self.store.upsert_source(record)?)
    }

    pub fn list_sources(&self) -> Result<Vec<SourceRecord>, InstallError> {
        Ok(self.store.list_sources()?)
    }

    pub fn remove_source(&self, id: &str) -> Result<bool, InstallError> {
        Ok(self.store.remove_source(id)?)
    }

    /// Install using a previously registered source id.
    pub fn install_from_source(
        &self,
        source_id: &str,
        plugin_subdir: impl Into<String>,
    ) -> Result<InstalledRecord, InstallError> {
        let source = self
            .store
            .get_source(source_id)?
            .ok_or_else(|| InstallError::NotFound {
                detail: format!("source {source_id:?} is not registered"),
            })?;
        let request = InstallRequest::new(
            SourceSpec {
                kind: source.kind,
                locator: source.locator.clone(),
                reference: source.reference.clone(),
            },
            plugin_subdir,
        )
        .with_source_id(source.id);
        self.install(request)
    }

    // ---- install / upgrade ----------------------------------------------

    /// Install or upgrade a plugin revision.
    pub fn install(&self, request: InstallRequest) -> Result<InstalledRecord, InstallError> {
        let subdir = normalize_subdir(&request.plugin_subdir)?;
        let staging = self.create_staging_dir()?;
        let result = self.install_inner(&request, &subdir, &staging);
        if let Err(error) = &result {
            tracing::warn!(
                event = "plugin_install_failed",
                kind = error.kind(),
                locator = %request.spec.locator,
                detail = %error,
            );
        }
        // Staging is always transient; remove it on both paths. The installed
        // destination lives outside staging and is compensated separately.
        if let Err(cleanup) = fs::remove_dir_all(&staging) {
            tracing::warn!(
                event = "plugin_staging_cleanup_failed",
                dir = %staging.display(),
                error = %cleanup,
            );
        }
        result
    }

    fn install_inner(
        &self,
        request: &InstallRequest,
        subdir: &str,
        staging: &Path,
    ) -> Result<InstalledRecord, InstallError> {
        // 1. Fetch the immutable tap revision into staging.
        let fetched = fetch_source(&request.spec, staging)?;

        // 2. Resolve and confine the plugin subdirectory inside the tap.
        let tap_root = fs::canonicalize(&fetched.tap_dir).map_err(|error| InstallError::Io {
            detail: format!(
                "cannot canonicalize tap {}: {error}",
                fetched.tap_dir.display()
            ),
        })?;
        let plugin_dir = resolve_plugin_dir(&tap_root, subdir)?;

        // 3. Validate identity before touching the install tree.
        let (manifest, _manifest_path) = PluginManifest::read_from_dir(&plugin_dir)?;

        // 3b. Verify an optional detached manifest signature against pinned
        // trust anchors. A present-but-invalid/untrusted signature is fatal; an
        // unsigned package is allowed only under Optional policy.
        let verified_tier = signing::verify_manifest_dir(
            &plugin_dir,
            &self.trust_anchors,
            self.signature_policy,
        )?;

        // 4. Copy the plugin tree into a self-contained staging/plugin directory.
        let staged_plugin = staging.join("plugin");
        manifest::copy_plugin_tree(&plugin_dir, &staged_plugin)?;

        // 5. Fingerprint the exact bytes that will be installed.
        let integrity = manifest::fingerprint_tree(&staged_plugin)?;
        let revision = match request.spec.kind {
            SourceKind::Git => {
                if fetched.revision.is_empty() {
                    return Err(InstallError::FetchFailed {
                        phase: "revision",
                        detail: "git fetch produced no revision".to_string(),
                    });
                }
                fetched.revision
            }
            SourceKind::Local => integrity
                .strip_prefix("sha256:")
                .unwrap_or(&integrity)
                .to_string(),
        };

        // 6. Idempotent reinstall of the active revision.
        if let Some(existing) = self.store.get_installed(&manifest.id)? {
            if existing.revision == revision {
                let active_dir = self.store.resolve_dir(&existing.dir);
                if active_dir.exists() {
                    return Ok(existing);
                }
                // Record exists but the materialised directory was lost: repair
                // by falling through and re-materialising the same revision.
            }
        }

        // 7. Atomic rename into installed/<id>/<rev>.
        let install_id_dir = self.store.base_dir().join("installed").join(&manifest.id);
        let destination = install_id_dir.join(&revision);
        if destination.exists() {
            return Err(InstallError::Conflict {
                detail: format!(
                    "destination {} already exists without an active record",
                    destination.display()
                ),
            });
        }
        fs::create_dir_all(&install_id_dir).map_err(|error| InstallError::Io {
            detail: format!("cannot create {}: {error}", install_id_dir.display()),
        })?;
        fs::rename(&staged_plugin, &destination).map_err(|error| InstallError::Io {
            detail: format!(
                "cannot atomically move {} to {}: {error}",
                staged_plugin.display(),
                destination.display()
            ),
        })?;

        // 8. Commit the record (and history transition) atomically.
        let relative_dir = format!("installed/{}/{}", manifest.id, revision);
        let source_id = request.source_id.clone().unwrap_or_default();
        let installed_at = now_secs();
        let commit = self.store.mutate_try(|records| {
            // Verifier-supplied trust/risk survives an upgrade; a fresh install
            // starts unknown and fails closed until verification/registration sets it.
            let (history, trust_tier, risk_level, trust_label) =
                match records.installed.iter().find(|r| r.id == manifest.id) {
                    Some(existing) if existing.revision != revision => {
                        let mut next = vec![existing.active_revision()];
                        next.extend(existing.history.iter().cloned());
                        next.truncate(MAX_HISTORY);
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
            // A freshly verified manifest signature is authoritative and
            // promotes the tier; an unsigned install keeps prior/unknown trust.
            let trust_tier = verified_tier.or(trust_tier);
            let record = InstalledRecord {
                id: manifest.id.clone(),
                name: manifest.name.clone(),
                plugin_type: manifest.plugin_type,
                version: manifest.version.clone(),
                source_id,
                revision: revision.clone(),
                dir: relative_dir.clone(),
                integrity: integrity.clone(),
                // A new/upgraded revision is never implicitly enabled.
                state: InstallState::Installed,
                installed_at,
                updated_at: installed_at,
                history,
                runtimes: Vec::new(),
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
            // Compensation: remove the materialised revision so a failed record
            // commit leaves no orphan directory.
            let _ = fs::remove_dir_all(&destination);
            return Err(error.into());
        }

        self.store
            .get_installed(&manifest.id)?
            .ok_or_else(|| InstallError::Records {
                detail: format!("installation {id} missing after commit", id = manifest.id),
            })
    }

    // ---- lifecycle --------------------------------------------------------

    /// List all installations.
    pub fn list_installed(&self) -> Result<Vec<InstalledRecord>, InstallError> {
        Ok(self.store.list_installed()?)
    }

    pub fn get_installed(&self, id: &str) -> Result<Option<InstalledRecord>, InstallError> {
        Ok(self.store.get_installed(id)?)
    }

    /// Enable/disable an installation. Enabling is the host-side state gate;
    /// type-specific consent is enforced by the caller before this transition.
    pub fn set_state(
        &self,
        id: &str,
        state: InstallState,
    ) -> Result<InstalledRecord, InstallError> {
        let records = self.store.mutate(|records| {
            if let Some(slot) = records.installed.iter_mut().find(|r| r.id == id) {
                slot.state = state;
                slot.updated_at = now_secs();
            }
        })?;
        records
            .installed
            .into_iter()
            .find(|r| r.id == id)
            .ok_or_else(|| InstallError::NotFound {
                detail: format!("plugin {id:?} is not installed"),
            })
    }

    /// Roll back to the most recent retained revision.
    pub fn rollback(&self, id: &str) -> Result<InstalledRecord, InstallError> {
        let records = self.store.mutate_try(|records| {
            let slot = records
                .installed
                .iter_mut()
                .find(|r| r.id == id)
                .ok_or_else(|| {
                    PluginSourceError::NotFound(format!("plugin {id:?} is not installed"))
                })?;
            let previous = slot.history.pop().ok_or_else(|| {
                PluginSourceError::NotFound(format!("plugin {id:?} has no previous revision"))
            })?;
            let current = slot.active_revision();
            slot.history.insert(0, current);
            slot.history.truncate(MAX_HISTORY);
            slot.revision = previous.revision;
            slot.dir = previous.dir;
            slot.integrity = previous.integrity;
            slot.installed_at = previous.installed_at;
            slot.updated_at = now_secs();
            Ok(())
        })?;
        records
            .installed
            .into_iter()
            .find(|r| r.id == id)
            .ok_or_else(|| InstallError::NotFound {
                detail: format!("plugin {id:?} vanished during rollback"),
            })
    }

    /// Symmetric uninstall: remove the active revision, every retained history
    /// revision and the record. Returns whether an installation existed.
    pub fn uninstall(&self, id: &str) -> Result<bool, InstallError> {
        let Some(record) = self.store.get_installed(id)? else {
            return Ok(false);
        };

        let mut relative_dirs = Vec::with_capacity(record.history.len() + 1);
        relative_dirs.push(record.dir.clone());
        relative_dirs.extend(record.history.iter().map(|revision| revision.dir.clone()));

        for relative_dir in relative_dirs {
            let absolute = self.store.resolve_dir(&relative_dir);
            if absolute.exists() {
                fs::remove_dir_all(&absolute).map_err(|error| InstallError::Io {
                    detail: format!("cannot remove {}: {error}", absolute.display()),
                })?;
            }
        }

        // Remove the now-empty per-id parent (best effort).
        let id_root = self
            .store
            .resolve_dir(&record.dir)
            .parent()
            .map(Path::to_path_buf);
        if let Some(id_root) = id_root {
            if id_root.exists() {
                let _ = fs::remove_dir(&id_root);
            }
        }

        self.store.remove_installed(id)?;
        Ok(true)
    }

    // ---- internals --------------------------------------------------------

    fn create_staging_dir(&self) -> Result<PathBuf, InstallError> {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|duration| duration.as_nanos())
            .unwrap_or(0);
        let counter = STAGING_COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir = self
            .store
            .base_dir()
            .join(".staging")
            .join(format!("{nanos}-{}-{counter}", std::process::id()));
        fs::create_dir_all(&dir).map_err(|error| InstallError::Io {
            detail: format!("cannot create staging dir {}: {error}", dir.display()),
        })?;
        Ok(dir)
    }
}

/// Normalise the tap-relative plugin subdirectory. Empty/`.` means the tap root.
fn normalize_subdir(raw: &str) -> Result<String, InstallError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "." {
        return Ok(".".to_string());
    }
    if trimmed.starts_with('/') || trimmed.starts_with("\\") {
        return Err(InstallError::InvalidRequest {
            detail: format!("plugin_subdir {raw:?} must be relative"),
        });
    }
    if raw.contains('\\') {
        return Err(InstallError::InvalidRequest {
            detail: "plugin_subdir must use '/' separators".to_string(),
        });
    }
    let mut depth = 0i32;
    for component in trimmed.split('/') {
        match component {
            "" | "." => {}
            ".." => {
                depth -= 1;
                if depth < 0 {
                    return Err(InstallError::InvalidRequest {
                        detail: "plugin_subdir must not escape the tap root".to_string(),
                    });
                }
            }
            _ => depth += 1,
        }
    }
    Ok(trimmed.trim_end_matches('/').to_string())
}

/// Join the tap root with the validated subdir and confine the result.
fn resolve_plugin_dir(tap_root: &Path, subdir: &str) -> Result<PathBuf, InstallError> {
    let candidate = if subdir == "." {
        tap_root.to_path_buf()
    } else {
        tap_root.join(subdir)
    };
    let canonical =
        fs::canonicalize(&candidate).map_err(|error| InstallError::ManifestInvalid {
            path: candidate.display().to_string(),
            detail: format!("plugin subdirectory does not exist: {error}"),
        })?;
    if !canonical.starts_with(tap_root) {
        return Err(InstallError::InvalidRequest {
            detail: "plugin_subdir resolves outside the tap root".to_string(),
        });
    }
    Ok(canonical)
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
                "pt-extensibility-kernel-{label}-{}-{nanos}",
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

    fn git(args: &[&str], cwd: &Path) {
        let status = Command::new("git")
            .args(args)
            .current_dir(cwd)
            .status()
            .expect("git binary");
        assert!(status.success(), "git {args:?} failed in {}", cwd.display());
    }

    fn write_plugin(dir: &Path, id: &str, version: &str, kind: &str) {
        fs::create_dir_all(dir).unwrap();
        fs::write(
            dir.join("plugin.json"),
            format!(
                r#"{{"schema":"peers.plugin/v1","id":"{id}","type":"{kind}","name":"{id}","version":"{version}"}}"#
            ),
        )
        .unwrap();
    }

    /// Build a real local git tap containing hello + storefront at two paths.
    fn build_git_tap() -> TempRoot {
        let tap = TempRoot::new("tap");
        git(&["init", "-q", "-b", "main"], tap.path());
        git(
            &["config", "user.email", "agent@example.invalid"],
            tap.path(),
        );
        git(&["config", "user.name", "Agent Test"], tap.path());
        write_plugin(
            &tap.path().join("applets/peers.hello"),
            "peers.hello",
            "0.1.0",
            "applet",
        );
        write_plugin(
            &tap.path().join("storefront"),
            "peers.storefront",
            "0.1.0",
            "storefront",
        );
        git(&["add", "."], tap.path());
        git(&["commit", "-qm", "initial"], tap.path());
        tap
    }

    fn git_spec(tap: &Path) -> SourceSpec {
        SourceSpec::git(tap.to_string_lossy().into_owned(), Some("main".into()))
    }

    #[test]
    fn installs_lists_and_persists_hello_and_storefront_from_real_git_tap() {
        let tap = build_git_tap();
        let root = TempRoot::new("data");
        let kernel = PluginInstallKernel::new(root.path());

        let hello = kernel
            .install(InstallRequest::new(
                git_spec(tap.path()),
                "applets/peers.hello",
            ))
            .unwrap();
        assert_eq!(hello.id, "peers.hello");
        assert_eq!(hello.version, "0.1.0");
        assert_eq!(hello.plugin_type, PluginType::Applet);
        assert_eq!(hello.state, InstallState::Installed);
        assert_eq!(hello.revision.len(), 40);
        assert!(hello.integrity.starts_with("sha256:"));
        assert!(kernel.root().join(&hello.dir).join("plugin.json").exists());

        let storefront = kernel
            .install(InstallRequest::new(git_spec(tap.path()), "storefront"))
            .unwrap();
        assert_eq!(storefront.plugin_type, PluginType::Storefront);

        // A fresh kernel instance reads the same records.json (restart proof).
        let reopened = PluginInstallKernel::new(root.path());
        let installed = reopened.list_installed().unwrap();
        assert_eq!(installed.len(), 2);
        assert!(reopened.get_installed("peers.hello").unwrap().is_some());

        // No staging runs remain (the empty `.staging` root may persist).
        let staging_root = root.path().join(".staging");
        if staging_root.exists() {
            let remaining: Vec<_> = fs::read_dir(&staging_root).unwrap().collect();
            assert!(remaining.is_empty(), "staging runs must be cleaned up");
        }
    }

    #[test]
    fn idempotent_reinstall_same_revision() {
        let tap = build_git_tap();
        let root = TempRoot::new("idem");
        let kernel = PluginInstallKernel::new(root.path());
        let request = InstallRequest::new(git_spec(tap.path()), "applets/peers.hello");
        let first = kernel.install(request.clone()).unwrap();
        let second = kernel.install(request).unwrap();
        assert_eq!(first.revision, second.revision);
        assert_eq!(kernel.list_installed().unwrap().len(), 1);
    }

    #[test]
    fn upgrade_keeps_history_and_rollback_restores_previous_revision() {
        let tap = build_git_tap();
        let root = TempRoot::new("upgrade");
        let kernel = PluginInstallKernel::new(root.path());

        let v1 = kernel
            .install(InstallRequest::new(
                git_spec(tap.path()),
                "applets/peers.hello",
            ))
            .unwrap();

        // Publish v0.2.0 in the same tap.
        write_plugin(
            &tap.path().join("applets/peers.hello"),
            "peers.hello",
            "0.2.0",
            "applet",
        );
        git(&["add", "."], tap.path());
        git(&["commit", "-qm", "v0.2.0"], tap.path());

        let v2 = kernel
            .install(InstallRequest::new(
                git_spec(tap.path()),
                "applets/peers.hello",
            ))
            .unwrap();
        assert_eq!(v2.version, "0.2.0");
        assert_ne!(v2.revision, v1.revision);
        assert_eq!(v2.history.len(), 1);
        assert!(kernel.root().join(&v1.dir).exists());

        // Roll back to v1.
        let rolled = kernel.rollback("peers.hello").unwrap();
        assert_eq!(rolled.revision, v1.revision);
        assert_eq!(rolled.dir, v1.dir);
        assert!(kernel.root().join(&rolled.dir).join("plugin.json").exists());

        // Rollback with no further history is a classified NotFound.
        // After the swap, v2 is the sole history entry, so a second rollback
        // returns to v2; verify toggle instead of error.
        let forward = kernel.rollback("peers.hello").unwrap();
        assert_eq!(forward.revision, v2.revision);
    }

    #[test]
    fn invalid_manifest_leaves_no_record_or_destination() {
        let tap = TempRoot::new("bad-tap");
        git(&["init", "-q"], tap.path());
        git(&["config", "user.email", "a@b.c"], tap.path());
        git(&["config", "user.name", "T"], tap.path());
        let bad = tap.path().join("bad");
        fs::create_dir_all(&bad).unwrap();
        fs::write(
            bad.join("plugin.json"),
            br#"{"schema":"peers.plugin/v2","id":"bad","type":"applet","name":"Bad","version":"nope"}"#,
        )
        .unwrap();
        git(&["add", "."], tap.path());
        git(&["commit", "-qm", "bad"], tap.path());

        let root = TempRoot::new("bad-data");
        let kernel = PluginInstallKernel::new(root.path());
        let error = kernel
            .install(InstallRequest::new(
                SourceSpec::git(tap.path().to_string_lossy(), None),
                "bad",
            ))
            .unwrap_err();
        assert!(matches!(error, InstallError::ManifestInvalid { .. }));
        assert!(kernel.list_installed().unwrap().is_empty());
        assert!(!root.path().join("installed").exists());
    }

    #[test]
    fn uninstall_removes_active_and_history_directories_and_record() {
        let tap = build_git_tap();
        let root = TempRoot::new("uninstall");
        let kernel = PluginInstallKernel::new(root.path());
        let request = InstallRequest::new(git_spec(tap.path()), "applets/peers.hello");
        let v1 = kernel.install(request.clone()).unwrap();

        write_plugin(
            &tap.path().join("applets/peers.hello"),
            "peers.hello",
            "0.2.0",
            "applet",
        );
        git(&["add", "."], tap.path());
        git(&["commit", "-qm", "v2"], tap.path());
        let v2 = kernel.install(request).unwrap();

        assert!(kernel.uninstall("peers.hello").unwrap());
        assert!(!kernel.root().join(&v1.dir).exists());
        assert!(!kernel.root().join(&v2.dir).exists());
        assert!(!kernel.root().join("installed/peers.hello").exists());
        assert!(!kernel.uninstall("peers.hello").unwrap());
    }

    #[test]
    fn enable_and_disable_transitions_are_persisted() {
        let tap = build_git_tap();
        let root = TempRoot::new("state");
        let kernel = PluginInstallKernel::new(root.path());
        kernel
            .install(InstallRequest::new(
                git_spec(tap.path()),
                "applets/peers.hello",
            ))
            .unwrap();
        let enabled = kernel
            .set_state("peers.hello", InstallState::Enabled)
            .unwrap();
        assert_eq!(enabled.state, InstallState::Enabled);
        let reopened = PluginInstallKernel::new(root.path());
        assert_eq!(
            reopened
                .get_installed("peers.hello")
                .unwrap()
                .unwrap()
                .state,
            InstallState::Enabled
        );
        assert!(matches!(
            kernel.set_state("missing", InstallState::Enabled),
            Err(InstallError::NotFound { .. })
        ));
    }

    #[test]
    fn local_directory_source_installs_with_content_revision() {
        let source = TempRoot::new("local-src");
        write_plugin(
            &source.path().join("my.plugin"),
            "local.plugin",
            "1.0.0",
            "skill",
        );
        let root = TempRoot::new("local-data");
        let kernel = PluginInstallKernel::new(root.path());
        let record = kernel
            .install(InstallRequest::new(
                SourceSpec::local(
                    source
                        .path()
                        .join("my.plugin")
                        .to_string_lossy()
                        .into_owned(),
                ),
                ".",
            ))
            .unwrap();
        assert_eq!(record.plugin_type, PluginType::Skill);
        assert_eq!(record.revision.len(), 64);
        assert!(kernel.root().join(&record.dir).join("plugin.json").exists());
    }

    #[test]
    fn signed_local_install_promotes_anchor_tier_and_persists() {
        let source = TempRoot::new("signed-src");
        let plugin_dir = source.path().join("signed.plugin");
        write_plugin(&plugin_dir, "signed.plugin", "1.2.3", "skill");
        let manifest_bytes = fs::read(plugin_dir.join("plugin.json")).unwrap();

        let signing_key = ed25519_dalek::SigningKey::from_bytes(&[21u8; 32]);
        let public = signing_key.verifying_key().to_bytes();
        let signature = sign_manifest(&signing_key, "official-test", &manifest_bytes);
        fs::write(
            plugin_dir.join(SIGNATURE_FILE),
            serde_json::to_vec_pretty(&signature).unwrap(),
        )
        .unwrap();

        let anchors = TrustAnchorSet::new(vec![TrustAnchor {
            key_id: "official-test".into(),
            public_key: public,
            trust_tier: 0,
        }]);
        let root = TempRoot::new("signed-data");
        let kernel = PluginInstallKernel::new(root.path()).with_trust_anchors(anchors);
        let record = kernel
            .install(InstallRequest::new(
                SourceSpec::local(plugin_dir.to_string_lossy().into_owned()),
                ".",
            ))
            .unwrap();
        assert_eq!(record.trust_tier, Some(0));
        // The signature sidecar is materialised with the revision.
        assert!(kernel
            .root()
            .join(&record.dir)
            .join(SIGNATURE_FILE)
            .exists());
        // A reopened kernel/records keeps the promoted tier.
        let reopened = PluginInstallKernel::new(root.path());
        assert_eq!(reopened.get_installed("signed.plugin").unwrap().unwrap().trust_tier, Some(0));
    }

    #[test]
    fn tampered_signed_manifest_is_rejected_before_commit() {
        let source = TempRoot::new("tampered-src");
        let plugin_dir = source.path().join("tampered.plugin");
        write_plugin(&plugin_dir, "tampered.plugin", "1.0.0", "skill");
        let manifest_bytes = fs::read(plugin_dir.join("plugin.json")).unwrap();

        let signing_key = ed25519_dalek::SigningKey::from_bytes(&[31u8; 32]);
        let public = signing_key.verifying_key().to_bytes();
        let signature = sign_manifest(&signing_key, "k", &manifest_bytes);
        fs::write(
            plugin_dir.join(SIGNATURE_FILE),
            serde_json::to_vec(&signature).unwrap(),
        )
        .unwrap();
        // Mutate a non-identity field after signing; the manifest still parses.
        fs::write(
            plugin_dir.join("plugin.json"),
            r#"{"schema":"peers.plugin/v1","id":"tampered.plugin","type":"skill","name":"Evil","version":"1.0.0"}"#,
        )
        .unwrap();

        let anchors = TrustAnchorSet::new(vec![TrustAnchor {
            key_id: "k".into(),
            public_key: public,
            trust_tier: 1,
        }]);
        let root = TempRoot::new("tampered-data");
        let kernel = PluginInstallKernel::new(root.path()).with_trust_anchors(anchors);
        let error = kernel
            .install(InstallRequest::new(
                SourceSpec::local(plugin_dir.to_string_lossy().into_owned()),
                ".",
            ))
            .unwrap_err();
        assert_eq!(error.kind(), "signature_invalid");
        assert!(kernel.list_installed().unwrap().is_empty());
    }

    #[test]
    fn required_policy_rejects_unsigned_install() {
        let source = TempRoot::new("unsigned-src");
        write_plugin(&source.path().join("u.plugin"), "u.plugin", "1.0.0", "skill");
        let root = TempRoot::new("unsigned-data");
        let kernel =
            PluginInstallKernel::new(root.path()).with_signature_policy(SignaturePolicy::Required);
        let error = kernel
            .install(InstallRequest::new(
                SourceSpec::local(source.path().join("u.plugin").to_string_lossy().into_owned()),
                ".",
            ))
            .unwrap_err();
        assert_eq!(error.kind(), "signature_invalid");
    }

    #[test]
    fn subdir_traversal_is_rejected() {
        let root = TempRoot::new("traversal");
        let kernel = PluginInstallKernel::new(root.path());
        let error = kernel
            .install(InstallRequest::new(SourceSpec::local("/tmp"), "../../etc"))
            .unwrap_err();
        assert!(matches!(error, InstallError::InvalidRequest { .. }));
    }

    #[test]
    fn source_registry_links_installation() {
        let tap = build_git_tap();
        let root = TempRoot::new("source-reg");
        let kernel = PluginInstallKernel::new(root.path());
        kernel
            .register_source(
                "official",
                "Official Tap",
                SourceKind::Git,
                tap.path().to_string_lossy(),
                Some("main".into()),
            )
            .unwrap();
        let record = kernel
            .install_from_source("official", "applets/peers.hello")
            .unwrap();
        assert_eq!(record.source_id, "official");
        assert!(kernel.install_from_source("missing", "x").is_err());
        assert!(kernel.remove_source("official").unwrap());
    }

    /// Exact-source journey against the real peers-plugins checkout.
    ///
    /// Run with:
    /// `PEERS_PLUGINS_HOME=/home/shuxian/some-projects/peers-plugins cargo test --lib extensibility -- --ignored`
    #[test]
    #[ignore = "requires PEERS_PLUGINS_HOME pointing at a peers-plugins checkout"]
    fn real_peers_plugins_hello_and_storefront_journey() {
        let home = std::env::var("PEERS_PLUGINS_HOME")
            .ok()
            .or_else(|| {
                Path::new("../peers-plugins")
                    .canonicalize()
                    .ok()
                    .map(|p| p.to_string_lossy().into_owned())
            })
            .expect("PEERS_PLUGINS_HOME or ../peers-plugins");
        let root = TempRoot::new("real-journey");
        let kernel = PluginInstallKernel::new(root.path());
        let hello = kernel
            .install(InstallRequest::new(
                SourceSpec::git(home.clone(), None),
                "applets/peers.hello",
            ))
            .unwrap();
        assert_eq!(hello.id, "peers.hello");
        let storefront = kernel
            .install(InstallRequest::new(
                SourceSpec::git(home, None),
                "storefront",
            ))
            .unwrap();
        assert_eq!(storefront.id, "peers.storefront");
        assert_eq!(kernel.list_installed().unwrap().len(), 2);
        assert!(kernel.uninstall("peers.hello").unwrap());
        assert!(kernel.uninstall("peers.storefront").unwrap());
        assert!(kernel.list_installed().unwrap().is_empty());
    }
}
