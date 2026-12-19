//! Local, non-secret recovery progress markers.
//!
//! The 24-word phrase and the encrypted archive are never persisted here.
//! This file only records that the current profile/account has at some point
//! generated a phrase and exported an encrypted backup file. The export
//! destination is intentionally not stored: the product promise is that the
//! "saved" state is independent of where the user chose to write the file.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::infrastructure::storage::{app_file_path, resolve_user_scope, StorageKind};

const STATE_VERSION: u32 = 1;
const STATE_DIR: &[&str] = &["meta", "recovery-local"];

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryLocalState {
    pub version: u32,
    /// Set once a recovery phrase has been generated on this profile/account.
    pub phrase_generated_at_unix_ms: Option<i64>,
    /// Set once an encrypted backup file has been written anywhere.
    pub backup_file_saved_at_unix_ms: Option<i64>,
    /// Revision id of the most recent file export (non-secret identifier).
    pub last_export_revision_id: Option<String>,
    /// SHA-256 of the most recent exported envelope, hex encoded.
    pub last_export_sha256: Option<String>,
}

impl RecoveryLocalState {
    pub fn phrase_generated(&self) -> bool {
        self.phrase_generated_at_unix_ms.is_some()
    }

    pub fn backup_file_saved(&self) -> bool {
        self.backup_file_saved_at_unix_ms.is_some()
    }

    pub fn mark_phrase_generated(&mut self, now_ms: i64) {
        self.version = STATE_VERSION;
        self.phrase_generated_at_unix_ms.get_or_insert(now_ms);
    }

    pub fn mark_file_saved(&mut self, now_ms: i64, revision_id: &str, sha256_hex: &str) {
        self.version = STATE_VERSION;
        self.backup_file_saved_at_unix_ms = Some(now_ms);
        self.last_export_revision_id = Some(revision_id.to_string());
        self.last_export_sha256 = Some(sha256_hex.to_string());
    }
}

/// The launch profile is published into `PT_PROFILE` by bootstrap; fall back
/// to pointer resolution for callers that run before that publish.
fn current_profile_id() -> String {
    if let Ok(profile) = std::env::var("PT_PROFILE") {
        let profile = profile.trim();
        if !profile.is_empty() {
            return profile.to_string();
        }
    }
    crate::infrastructure::storage::active_profile::resolve_launch_profile()
        .map(|(profile, _)| profile)
        .unwrap_or_else(|_| "desktop".to_string())
}

/// Profile-scoped, account-namespaced state path. The active profile is
/// resolved by [`app_file_path`]; the actor scope keeps accounts isolated.
pub fn state_path(actor_ptid: &str) -> Result<PathBuf, String> {
    let scope = resolve_user_scope(actor_ptid);
    let mut hasher = Sha256::new();
    hasher.update(scope.as_bytes());
    let digest = hex::encode(hasher.finalize());
    let file_name = format!("{digest}.json");
    app_file_path(
        &current_profile_id(),
        StorageKind::Data,
        &[STATE_DIR[0], STATE_DIR[1], file_name.as_str()],
    )
    .map_err(|error| format!("resolve recovery local state path: {error}"))
}

pub fn load(actor_ptid: &str) -> RecoveryLocalState {
    let Ok(path) = state_path(actor_ptid) else {
        return RecoveryLocalState::default();
    };
    load_from_path(&path)
}

pub fn load_from_path(path: &Path) -> RecoveryLocalState {
    let Ok(bytes) = std::fs::read(path) else {
        return RecoveryLocalState::default();
    };
    serde_json::from_slice(&bytes).unwrap_or_default()
}

/// Persist atomically with owner-only permissions. A corrupt/unknown file is
/// ignored by [`load_from_path`], but a write failure is surfaced.
pub fn save(actor_ptid: &str, state: &RecoveryLocalState) -> Result<(), String> {
    let path = state_path(actor_ptid)?;
    save_to_path(&path, state)
}

pub fn save_to_path(path: &Path, state: &RecoveryLocalState) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("create recovery state dir: {error}"))?;
    }
    let bytes = serde_json::to_vec_pretty(state)
        .map_err(|error| format!("encode recovery local state: {error}"))?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, &bytes).map_err(|error| format!("write recovery local state: {error}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
    }
    std::fs::rename(&tmp, path).map_err(|error| format!("commit recovery local state: {error}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_path(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "peers-recovery-local-state-{}-{}",
            std::process::id(),
            name
        ));
        let _ = std::fs::create_dir_all(&dir);
        dir.join("state.json")
    }

    #[test]
    fn fresh_state_reports_neither_generated_nor_saved() {
        let state = RecoveryLocalState::default();
        assert!(!state.phrase_generated());
        assert!(!state.backup_file_saved());
    }

    #[test]
    fn markers_round_trip_and_keep_first_generated_time() {
        let path = temp_path("roundtrip");
        let _ = std::fs::remove_file(&path);
        let mut state = load_from_path(&path);
        state.mark_phrase_generated(1_700_000_000_000);
        state.mark_phrase_generated(1_700_000_000_999);
        assert_eq!(state.phrase_generated_at_unix_ms, Some(1_700_000_000_000));
        state.mark_file_saved(1_700_000_001_000, "rev-1", "abc");
        save_to_path(&path, &state).unwrap();

        let reloaded = load_from_path(&path);
        assert!(reloaded.phrase_generated());
        assert!(reloaded.backup_file_saved());
        assert_eq!(reloaded.phrase_generated_at_unix_ms, Some(1_700_000_000_000));
        assert_eq!(reloaded.backup_file_saved_at_unix_ms, Some(1_700_000_001_000));
        assert_eq!(reloaded.last_export_revision_id.as_deref(), Some("rev-1"));
        assert_eq!(reloaded.last_export_sha256.as_deref(), Some("abc"));
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn corrupt_state_falls_back_to_empty() {
        let path = temp_path("corrupt");
        std::fs::write(&path, b"{not json").unwrap();
        let state = load_from_path(&path);
        assert!(!state.phrase_generated());
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn state_path_is_profile_scoped_under_storage_root() {
        let _env = crate::infrastructure::storage::test_storage_env_lock();
        let sandbox = std::env::temp_dir().join(format!(
            "peers-recovery-path-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&sandbox).unwrap();
        std::env::set_var("PEERS_STORAGE_ROOT", &sandbox);
        std::env::set_var("PT_PROFILE", "unit-profile");
        let path = state_path("ptid:alice").expect("path resolves");
        let expected_dir = sandbox
            .join("peers-touch")
            .join("unit-profile")
            .join("data")
            .join("meta")
            .join("recovery-local");
        assert!(
            path.starts_with(&expected_dir),
            "{} is not under {}",
            path.display(),
            expected_dir.display()
        );
        assert!(path.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.ends_with(".json")));
        std::env::remove_var("PEERS_STORAGE_ROOT");
        std::env::remove_var("PT_PROFILE");
        let _ = std::fs::remove_dir_all(&sandbox);
    }
}
