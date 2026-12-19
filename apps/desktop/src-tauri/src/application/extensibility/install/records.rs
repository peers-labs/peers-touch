//! Durable records for the unified plugin install kernel (UEA C1).
//!
//! The single source of truth for locally installed plugins is
//! `<data>/plugins/records.json`; in-process registries and UI stores are only
//! projections. The store is path-injected so unit tests use a unique temporary
//! directory instead of the real app data layout; the Tauri composition root
//! resolves `<data>/plugins` via `storage::app_file_path("desktop", Data, …)`.
//!
//! This absorbs the in-flight `plugin_sources/records.rs` M1 foundation. The
//! record vocabulary is the canonical `peers.plugin/v1` plugin type enum
//! (six kinds) from `model/domain/extensibility/schema/plugin.schema.json`, not
//! the interim two-class `applet|agent` taxonomy.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::infrastructure::storage;

/// Canonical plugin kind, mirroring `plugin.schema.json` `type` enum.
///
/// The install kernel is type-agnostic: it validates and materialises every
/// kind. Kind-specific loaders/adapters are bound by later milestones (B0/B1/B2).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum PluginType {
    #[default]
    Applet,
    Storefront,
    Skill,
    Agent,
    Mcp,
    Provider,
}

impl PluginType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Applet => "applet",
            Self::Storefront => "storefront",
            Self::Skill => "skill",
            Self::Agent => "agent",
            Self::Mcp => "mcp",
            Self::Provider => "provider",
        }
    }
}

/// Transport kind of a plugin source.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum SourceKind {
    #[default]
    Git,
    Local,
}

impl SourceKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Git => "git",
            Self::Local => "local",
        }
    }
}

/// Lifecycle state of an installed plugin revision.
///
/// Install never implies enabled/consent: a freshly installed package lands in
/// [`InstallState::Installed`] and must be explicitly enabled after the
/// type-specific consent gate (C2/C3/C4).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum InstallState {
    #[default]
    Installed,
    Enabled,
    Disabled,
}

impl InstallState {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Installed => "installed",
            Self::Enabled => "enabled",
            Self::Disabled => "disabled",
        }
    }
}

/// A registered plugin source (an official Git tap, a user Git URL, or a local
/// directory).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SourceRecord {
    pub id: String,
    pub name: String,
    /// Git URL or absolute local directory.
    pub locator: String,
    #[serde(default)]
    pub kind: SourceKind,
    /// Optional branch/tag/commit pin for Git sources.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reference: Option<String>,
    #[serde(default = "default_true")]
    pub enabled: bool,
    pub added_at: i64,
}

/// One materialised, immutable revision. `dir` is relative to the plugins root so
/// the records file stays relocatable; the absolute path is resolved on demand.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RevisionRecord {
    /// Full resolved commit SHA for Git; content fingerprint for local sources.
    pub revision: String,
    /// Relative materialised directory, e.g. `installed/peers.hello/<rev>`.
    pub dir: String,
    /// Tree fingerprint (sha256) of the materialised plugin directory.
    pub integrity: String,
    pub installed_at: i64,
}

/// One runtime binding inside a composite (D16) package. Each binding carries
/// its own consent/enablement so permissions are granted per binding.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct RuntimeInstall {
    pub runtime_id: String,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub binding: String,
    /// Relative directory of this runtime inside the composite revision dir.
    #[serde(default)]
    pub dir: String,
    #[serde(default)]
    pub consented: bool,
    #[serde(default)]
    pub enabled: bool,
}

/// The active installation of a plugin id plus the immediately previous
/// revisions retained for rollback.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InstalledRecord {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub plugin_type: PluginType,
    pub version: String,
    /// Source this revision was installed from; empty for inline requests.
    #[serde(default)]
    pub source_id: String,
    /// Full resolved commit SHA or local content fingerprint.
    pub revision: String,
    /// Relative materialised directory, e.g. `installed/peers.hello/<rev>`.
    pub dir: String,
    /// Tree fingerprint (sha256) of the materialised plugin directory.
    pub integrity: String,
    #[serde(default)]
    pub state: InstallState,
    pub installed_at: i64,
    #[serde(default)]
    pub updated_at: i64,
    /// Prior active revisions, newest first, bounded by the kernel.
    #[serde(default)]
    pub history: Vec<RevisionRecord>,
    /// D16 composite runtime bindings; empty for single-runtime packages.
    #[serde(default)]
    pub runtimes: Vec<RuntimeInstall>,
    /// Verifier/operator-supplied trust tier (0 = L0 official … 3 = L3 untrusted).
    ///
    /// This is deliberately **not** derived from a self-asserted `trustLevel` in
    /// `plugin.json`: it is set only by signature verification or by the verified
    /// Station catalog registration response. `None` means unknown and every
    /// consumer must fail closed to [`TRUST_TIER_UNTRUSTED`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trust_tier: Option<u8>,
    /// Verifier/operator-supplied default risk vocabulary (`low`/`medium`/`high`).
    /// Same provenance rule as [`Self::trust_tier`]; `None` defaults to `medium`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub risk_level: Option<String>,
    /// Original operator-observed trust label used for byte-faithful legacy
    /// registry projection (e.g. the legacy `trustLevel` string such as
    /// `"community"`/`"official"`). Policy decisions use [`Self::trust_tier`];
    /// this preserves the wire value so the cutover registry JSON stays equal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trust_label: Option<String>,
    /// Marketplace provenance for packages delivered through the skills market.
    /// Used by the kernel-side uninstall to match the same `(market, file)` tuple
    /// the legacy store used. `None` for Git/local/imported packages.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub market_id: Option<String>,
    /// Marketplace artifact path paired with [`Self::market_id`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_path: Option<String>,
}

/// Fail-safe trust tier used when no verifier-supplied tier is recorded (L3).
pub const TRUST_TIER_UNTRUSTED: u8 = 3;
/// Fail-safe default risk level used when no verifier-supplied risk is recorded.
pub const DEFAULT_RISK_LEVEL: &str = "medium";

impl InstalledRecord {
    /// Trust tier for policy decisions, failing closed to L3 when unknown.
    pub fn resolved_trust_tier(&self) -> u8 {
        match self.trust_tier {
            Some(tier) if tier <= TRUST_TIER_UNTRUSTED => tier,
            _ => TRUST_TIER_UNTRUSTED,
        }
    }

    /// Default risk level for projection/consent, failing safe to `medium`.
    pub fn resolved_risk_level(&self) -> &str {
        match self.risk_level.as_deref() {
            Some("low") | Some("medium") | Some("high") => self.risk_level.as_deref().unwrap(),
            _ => DEFAULT_RISK_LEVEL,
        }
    }

    /// Trust label for legacy-shape registry projection. Prefers the preserved
    /// operator-observed label (byte equality); falls back to a canonical tier
    /// label only for native v1 installs that never had a legacy string.
    pub fn projection_trust_level(&self) -> &str {
        if let Some(label) = self.trust_label.as_deref() {
            if !label.trim().is_empty() {
                return label;
            }
        }
        match self.resolved_trust_tier() {
            0 => "official",
            1 => "verified",
            2 => "community",
            _ => "untrusted",
        }
    }

    /// The active revision as a [`RevisionRecord`].
    pub fn active_revision(&self) -> RevisionRecord {
        RevisionRecord {
            revision: self.revision.clone(),
            dir: self.dir.clone(),
            integrity: self.integrity.clone(),
            installed_at: self.installed_at,
        }
    }
}

/// On-disk root document.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RecordsFile {
    #[serde(default = "default_schema_version")]
    pub schema_version: u32,
    #[serde(default)]
    pub sources: Vec<SourceRecord>,
    #[serde(default)]
    pub installed: Vec<InstalledRecord>,
    /// Builtin source ids whose one-time bootstrap has already run.
    ///
    /// This marker makes first-launch seeding idempotent without resurrecting
    /// a builtin source the operator explicitly removed: an id is recorded
    /// once its bootstrap pass has processed it, whether or not a record was
    /// inserted (e.g. the operator had already added the same id).
    #[serde(default)]
    pub builtin_seeded: Vec<String>,
}

impl Default for RecordsFile {
    fn default() -> Self {
        Self {
            schema_version: default_schema_version(),
            sources: Vec::new(),
            installed: Vec::new(),
            builtin_seeded: Vec::new(),
        }
    }
}

#[derive(Debug)]
pub enum PluginSourceError {
    Io(String),
    Parse(String),
    Invalid(String),
    NotFound(String),
    Conflict(String),
}

impl std::fmt::Display for PluginSourceError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Io(message) => write!(f, "plugin source I/O error: {message}"),
            Self::Parse(message) => write!(f, "plugin records parse error: {message}"),
            Self::Invalid(message) => write!(f, "invalid plugin source data: {message}"),
            Self::NotFound(message) => write!(f, "plugin source not found: {message}"),
            Self::Conflict(message) => write!(f, "plugin source conflict: {message}"),
        }
    }
}

impl std::error::Error for PluginSourceError {}

fn default_true() -> bool {
    true
}

fn default_schema_version() -> u32 {
    1
}

pub fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Atomic JSON records store rooted at `<data>/plugins`.
pub struct PluginSourceStore {
    base_dir: PathBuf,
    records_path: PathBuf,
    /// Serialises read-modify-write within one process. Cross-process safety is
    /// provided by the atomic temp+rename write in `write_string_atomic`.
    write_lock: Mutex<()>,
}

impl PluginSourceStore {
    pub fn new(base_dir: impl Into<PathBuf>) -> Self {
        let base_dir = base_dir.into();
        let records_path = base_dir.join("records.json");
        Self {
            base_dir,
            records_path,
            write_lock: Mutex::new(()),
        }
    }

    pub fn base_dir(&self) -> &Path {
        &self.base_dir
    }

    pub fn records_path(&self) -> &Path {
        &self.records_path
    }

    /// Absolute materialised directory for a relative record dir.
    pub fn resolve_dir(&self, relative_dir: &str) -> PathBuf {
        self.base_dir.join(relative_dir)
    }

    /// Load the document. A missing file is the empty default; a corrupt file is
    /// a hard error (never silently reset, which could lose install state).
    pub fn load(&self) -> Result<RecordsFile, PluginSourceError> {
        let payload = match fs::read_to_string(&self.records_path) {
            Ok(payload) => payload,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                return Ok(RecordsFile::default());
            }
            Err(error) => return Err(PluginSourceError::Io(error.to_string())),
        };
        serde_json::from_str(&payload).map_err(|error| PluginSourceError::Parse(error.to_string()))
    }

    /// Atomically persist the document (creates the root directory).
    pub fn save(&self, records: &RecordsFile) -> Result<(), PluginSourceError> {
        let payload = serde_json::to_string_pretty(records)
            .map_err(|error| PluginSourceError::Parse(error.to_string()))?;
        storage::write_string_atomic(&self.records_path, &payload)
            .map_err(|error| PluginSourceError::Io(error.to_string()))
    }

    /// Read-modify-write under the in-process lock.
    pub(crate) fn mutate<F>(&self, mutate: F) -> Result<RecordsFile, PluginSourceError>
    where
        F: FnOnce(&mut RecordsFile),
    {
        self.mutate_try(|records| {
            mutate(records);
            Ok(())
        })
    }

    /// Read-modify-write under the in-process lock, allowing the transition
    /// to reject the operation (e.g. rollback with no history).
    pub(crate) fn mutate_try<F>(&self, mutate: F) -> Result<RecordsFile, PluginSourceError>
    where
        F: FnOnce(&mut RecordsFile) -> Result<(), PluginSourceError>,
    {
        let _guard = self.write_lock.lock().expect("plugin source lock poisoned");
        let mut records = self.load()?;
        mutate(&mut records)?;
        self.save(&records)?;
        Ok(records)
    }

    pub fn list_sources(&self) -> Result<Vec<SourceRecord>, PluginSourceError> {
        Ok(self.load()?.sources)
    }

    pub fn get_source(&self, id: &str) -> Result<Option<SourceRecord>, PluginSourceError> {
        Ok(self.load()?.sources.into_iter().find(|s| s.id == id))
    }

    /// Insert or replace a source by id.
    pub fn upsert_source(&self, source: SourceRecord) -> Result<SourceRecord, PluginSourceError> {
        if source.id.trim().is_empty() || source.locator.trim().is_empty() {
            return Err(PluginSourceError::Invalid(
                "source id and locator are required".to_string(),
            ));
        }
        let saved = source.clone();
        self.mutate(|records| {
            if let Some(existing) = records.sources.iter_mut().find(|s| s.id == source.id) {
                *existing = source;
            } else {
                records.sources.push(source);
            }
        })?;
        Ok(saved)
    }

    /// Remove a source by id. Returns whether it existed.
    pub fn remove_source(&self, id: &str) -> Result<bool, PluginSourceError> {
        let removed = self.load()?.sources.iter().any(|s| s.id == id);
        if !removed {
            return Ok(false);
        }
        self.mutate(|records| records.sources.retain(|s| s.id != id))?;
        Ok(true)
    }

    /// One-time bootstrap for builtin sources.
    ///
    /// Each `spec.id` is processed at most once: on its first pass the spec is
    /// inserted only when no source with that id exists (an operator-owned
    /// record with the same id is never overwritten), and the id is appended to
    /// `builtin_seeded`. Later passes — including after the operator removed
    /// the source — are no-ops, so a deliberate removal is never resurrected.
    /// Returns the full source list after the pass.
    pub fn seed_builtin_sources_once(
        &self,
        specs: &[SourceRecord],
    ) -> Result<Vec<SourceRecord>, PluginSourceError> {
        self.mutate(|records| {
            for spec in specs {
                if records.builtin_seeded.iter().any(|id| id == &spec.id) {
                    continue;
                }
                let exists = records.sources.iter().any(|s| s.id == spec.id);
                if !exists {
                    records.sources.push(spec.clone());
                }
                records.builtin_seeded.push(spec.id.clone());
            }
        })?;
        self.list_sources()
    }

    pub fn list_installed(&self) -> Result<Vec<InstalledRecord>, PluginSourceError> {
        Ok(self.load()?.installed)
    }

    pub fn get_installed(&self, id: &str) -> Result<Option<InstalledRecord>, PluginSourceError> {
        Ok(self.load()?.installed.into_iter().find(|p| p.id == id))
    }

    /// Insert or replace the active installation for a plugin id.
    pub fn upsert_installed(
        &self,
        installed: InstalledRecord,
    ) -> Result<InstalledRecord, PluginSourceError> {
        if installed.id.trim().is_empty() || installed.revision.trim().is_empty() {
            return Err(PluginSourceError::Invalid(
                "installed id and revision are required".to_string(),
            ));
        }
        let saved = installed.clone();
        self.mutate(|records| {
            if let Some(existing) = records.installed.iter_mut().find(|p| p.id == installed.id) {
                *existing = installed;
            } else {
                records.installed.push(installed);
            }
        })?;
        Ok(saved)
    }

    /// Remove an installed record by plugin id. Returns whether it existed.
    pub fn remove_installed(&self, id: &str) -> Result<bool, PluginSourceError> {
        let removed = self.load()?.installed.iter().any(|p| p.id == id);
        if !removed {
            return Ok(false);
        }
        self.mutate(|records| records.installed.retain(|p| p.id != id))?;
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempDir(PathBuf);
    impl TempDir {
        fn new(label: &str) -> Self {
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            let dir = std::env::temp_dir().join(format!(
                "pt-extensibility-records-{label}-{}-{nanos}",
                std::process::id()
            ));
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
        fn path(&self) -> &Path {
            &self.0
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn sample_source() -> SourceRecord {
        SourceRecord {
            id: "official".into(),
            name: "Peers Official".into(),
            locator: "https://example.invalid/peers-plugins".into(),
            kind: SourceKind::Git,
            reference: Some("main".into()),
            enabled: true,
            added_at: 1_700_000_000,
        }
    }

    fn sample_installed() -> InstalledRecord {
        InstalledRecord {
            id: "peers.hello".into(),
            name: "Hello".into(),
            plugin_type: PluginType::Applet,
            version: "0.1.0".into(),
            source_id: "official".into(),
            revision: "abc123".repeat(8),
            dir: "installed/peers.hello/abc123".into(),
            integrity: "sha256:deadbeef".into(),
            state: InstallState::Installed,
            installed_at: 1_700_000_001,
            updated_at: 1_700_000_001,
            history: Vec::new(),
            runtimes: Vec::new(),
            trust_tier: None,
            risk_level: None,
            trust_label: None,
            market_id: None,
            file_path: None,
        }
    }

    #[test]
    fn trust_metadata_defaults_fail_closed_and_round_trips() {
        let unknown = sample_installed();
        assert_eq!(unknown.resolved_trust_tier(), TRUST_TIER_UNTRUSTED);
        assert_eq!(unknown.resolved_risk_level(), DEFAULT_RISK_LEVEL);
        // No preserved label -> canonical tier label (fail-safe untrusted).
        assert_eq!(unknown.projection_trust_level(), "untrusted");

        // Out-of-range / unknown vocabulary never elevates trust.
        let mut bad = sample_installed();
        bad.trust_tier = Some(9);
        bad.risk_level = Some("critical".into());
        assert_eq!(bad.resolved_trust_tier(), TRUST_TIER_UNTRUSTED);
        assert_eq!(bad.resolved_risk_level(), DEFAULT_RISK_LEVEL);

        let mut official = sample_installed();
        official.trust_tier = Some(0);
        official.risk_level = Some("low".into());
        official.trust_label = Some("official".into());
        let json = serde_json::to_string(&official).unwrap();
        let restored: InstalledRecord = serde_json::from_str(&json).unwrap();
        assert_eq!(restored.resolved_trust_tier(), 0);
        assert_eq!(restored.resolved_risk_level(), "low");
        assert_eq!(restored.projection_trust_level(), "official");

        // A capped legacy "official" keeps its exact wire label for byte equality
        // while policy still sees the conservative L1 tier.
        let mut legacy_official = sample_installed();
        legacy_official.trust_tier = Some(1);
        legacy_official.trust_label = Some("official".into());
        assert_eq!(legacy_official.resolved_trust_tier(), 1);
        assert_eq!(legacy_official.projection_trust_level(), "official");
    }

    #[test]
    fn legacy_record_without_trust_fields_loads() {
        // Records written before trust metadata existed must still deserialize.
        let mut json = serde_json::to_value(sample_installed()).unwrap();
        json.as_object_mut().unwrap().remove("trust_tier");
        json.as_object_mut().unwrap().remove("risk_level");
        json.as_object_mut().unwrap().remove("trust_label");
        let restored: InstalledRecord = serde_json::from_value(json).unwrap();
        assert_eq!(restored.trust_tier, None);
        assert_eq!(restored.risk_level, None);
        assert_eq!(restored.trust_label, None);
        assert_eq!(restored.resolved_trust_tier(), TRUST_TIER_UNTRUSTED);
    }

    #[test]
    fn missing_records_file_defaults_to_empty() {
        let tmp = TempDir::new("empty");
        let store = PluginSourceStore::new(tmp.path());
        let records = store.load().unwrap();
        assert_eq!(records.schema_version, 1);
        assert!(records.sources.is_empty());
        assert!(records.installed.is_empty());
    }

    #[test]
    fn legacy_records_file_without_builtin_seeded_loads() {
        // Records written before the builtin bootstrap marker existed must
        // deserialize with an empty marker so the first launch seeds once.
        let legacy = r#"{"schema_version":1,"sources":[],"installed":[]}"#;
        let records: RecordsFile = serde_json::from_str(legacy).unwrap();
        assert!(records.builtin_seeded.is_empty());
    }

    #[test]
    fn source_crud_persists_across_store_instances() {
        let tmp = TempDir::new("source");
        let store = PluginSourceStore::new(tmp.path());
        store.upsert_source(sample_source()).unwrap();

        let mut updated = sample_source();
        updated.name = "Renamed".into();
        store.upsert_source(updated).unwrap();
        assert_eq!(store.list_sources().unwrap().len(), 1);
        assert_eq!(
            store.get_source("official").unwrap().unwrap().name,
            "Renamed"
        );

        let reopened = PluginSourceStore::new(tmp.path());
        let loaded = reopened.get_source("official").unwrap().expect("persisted");
        assert_eq!(loaded.locator, "https://example.invalid/peers-plugins");
        assert_eq!(loaded.kind, SourceKind::Git);

        assert!(reopened.remove_source("official").unwrap());
        assert!(!reopened.remove_source("official").unwrap());
        assert!(reopened.list_sources().unwrap().is_empty());
    }

    #[test]
    fn installed_crud_and_six_type_round_trip() {
        let tmp = TempDir::new("installed");
        let store = PluginSourceStore::new(tmp.path());
        store.upsert_installed(sample_installed()).unwrap();

        let mut mcp = sample_installed();
        mcp.id = "peers.github".into();
        mcp.plugin_type = PluginType::Mcp;
        store.upsert_installed(mcp).unwrap();

        let reopened = PluginSourceStore::new(tmp.path());
        let all = reopened.list_installed().unwrap();
        assert_eq!(all.len(), 2);
        let hello = reopened.get_installed("peers.hello").unwrap().unwrap();
        assert_eq!(hello.plugin_type, PluginType::Applet);
        assert_eq!(
            reopened.resolve_dir(&hello.dir),
            tmp.path().join("installed/peers.hello/abc123")
        );
        assert_eq!(
            reopened
                .get_installed("peers.github")
                .unwrap()
                .unwrap()
                .plugin_type,
            PluginType::Mcp
        );

        assert!(reopened.remove_installed("peers.hello").unwrap());
        assert_eq!(reopened.list_installed().unwrap().len(), 1);
    }

    #[test]
    fn legacy_record_without_type_defaults_to_applet() {
        let tmp = TempDir::new("legacy");
        fs::write(
            tmp.path().join("records.json"),
            r#"{"schema_version":1,"sources":[],"installed":[{
              "id":"old.app","name":"Old","version":"1.0.0",
              "revision":"deadbeef","dir":"installed/old.app/deadbeef",
              "integrity":"sha256:x","installed_at":1,"updated_at":1
            }]}"#,
        )
        .unwrap();
        let store = PluginSourceStore::new(tmp.path());
        let record = store.get_installed("old.app").unwrap().unwrap();
        assert_eq!(record.plugin_type, PluginType::Applet);
        assert_eq!(record.state, InstallState::Installed);
    }

    #[test]
    fn corrupt_records_file_is_a_hard_parse_error() {
        let tmp = TempDir::new("corrupt");
        fs::write(tmp.path().join("records.json"), "{not json").unwrap();
        let store = PluginSourceStore::new(tmp.path());
        let error = store.load().unwrap_err();
        assert!(matches!(error, PluginSourceError::Parse(_)));
    }

    #[test]
    fn rejects_empty_identity() {
        let tmp = TempDir::new("invalid");
        let store = PluginSourceStore::new(tmp.path());
        let mut source = sample_source();
        source.id = "  ".into();
        assert!(matches!(
            store.upsert_source(source),
            Err(PluginSourceError::Invalid(_))
        ));
        let mut installed = sample_installed();
        installed.revision = String::new();
        assert!(matches!(
            store.upsert_installed(installed),
            Err(PluginSourceError::Invalid(_))
        ));
    }
}
