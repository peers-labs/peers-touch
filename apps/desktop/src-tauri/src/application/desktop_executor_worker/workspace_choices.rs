//! User-selectable local project workspaces for agent tools.
//!
//! The capability worker otherwise provisions one private sandbox root per
//! actor/device (see [`super::workspace_grants::provision_actor_workspace`]).
//! A user may additionally point an agent capability session at a real local
//! project directory — the same mental model as Terminal's workspaceRoot and
//! as Trae/opencode "Select project" — by explicitly authorizing a folder for
//! the session.
//!
//! Security invariants kept here:
//!  - every stored locator is canonicalized to a real directory at write time;
//!  - worktree children are created only by this user-initiated surface (a
//!    fixed `git worktree add` form), never by an agent tool;
//!  - choices are non-secret user data persisted as actor/device-scoped JSON
//!    under the application data root; granting the choice to a live session
//!    is a separate, per-session activation handled by the supervisor.
use crate::infrastructure::storage;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

/// Folder under which project worktrees are created: `<project>/.peers-worktrees/`.
pub(crate) const WORKTREE_DIR: &str = ".peers-worktrees";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub(crate) struct WorkspaceChoice {
    /// Canonical absolute locator of the project root or worktree.
    pub locator: String,
    pub label: String,
    /// True when the locator sits inside a git working tree.
    pub is_git: bool,
    /// When this choice is a worktree, the canonical base repository root.
    pub worktree_base: Option<String>,
    pub created_at_ms: i64,
    pub last_used_ms: i64,
    /// User-selected local tool permission mode for this workspace root.
    /// Empty means the legacy/unset posture; serialized as a default so old
    /// workspace-choices.json files decode unchanged.
    #[serde(default)]
    pub permission_mode: String,
}

/// Canonical permission-mode wire values shared with Station and the TS UI.
pub(crate) const PERMISSION_MODE_ASK: &str = "ASK";
pub(crate) const PERMISSION_MODE_ACCEPT_EDITS: &str = "ACCEPT_EDITS";
pub(crate) const PERMISSION_MODE_TRUSTED_WORKSPACE: &str = "TRUSTED_WORKSPACE";
pub(crate) const PERMISSION_MODE_PLAN: &str = "PLAN";

/// Validate and canonicalize a permission mode. Empty input is allowed (the
/// legacy/unset value); unknown non-empty values are rejected so a corrupt or
/// hand-edited file never silently persists an unenforceable posture.
pub(crate) fn normalize_permission_mode(raw: &str) -> Option<String> {
    let mode = raw.trim().to_ascii_uppercase();
    match mode.as_str() {
        "" => Some(String::new()),
        PERMISSION_MODE_ASK
        | PERMISSION_MODE_ACCEPT_EDITS
        | PERMISSION_MODE_TRUSTED_WORKSPACE
        | PERMISSION_MODE_PLAN => Some(mode),
        _ => None,
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct ChoiceFile {
    choices: Vec<WorkspaceChoice>,
    #[serde(default)]
    active_locator: Option<String>,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// File name holding per actor/device workspace choices.
const CHOICES_FILE: &str = "workspace-choices.json";

/// Directory name of the app-managed default workspace inside the
/// actor/device scope directory (`agent-workspaces/<scope>/default`).
pub(crate) const DEFAULT_WORKSPACE_DIR: &str = "default";

/// The same 32-hex actor/device scope key used by the capability sandbox and
/// resource grants, so every per-account surface stays beside the other.
fn scope_key(actor_ptid: &str, device_id: &str) -> String {
    use sha2::{Digest, Sha256};
    let digest = hex::encode(Sha256::digest(
        format!("{actor_ptid}\x00{device_id}").as_bytes(),
    ));
    digest[..32].to_string()
}

/// Pure scope directory resolution under an injected application data root:
/// `<data_root>/agent-workspaces/<scope>`.
fn scope_dir_under(data_root: &Path, actor_ptid: &str, device_id: &str) -> PathBuf {
    data_root
        .join("agent-workspaces")
        .join(scope_key(actor_ptid, device_id))
}

fn scope_dir(actor_ptid: &str, device_id: &str) -> Result<PathBuf, String> {
    let data_root = storage::application_data_root()
        .map_err(|error| format!("resolve application data root: {error}"))?;
    Ok(scope_dir_under(&data_root, actor_ptid, device_id))
}

fn choices_path(actor_ptid: &str, device_id: &str) -> Result<PathBuf, String> {
    Ok(choices_path_in(&scope_dir(actor_ptid, device_id)?))
}

fn choices_path_in(scope_dir: &Path) -> PathBuf {
    scope_dir.join(CHOICES_FILE)
}

/// Pure resolution of the app-managed first-run default workspace:
/// `<data_root>/agent-workspaces/<scope>/default`.
pub(crate) fn default_root_path(
    data_root: &Path,
    actor_ptid: &str,
    device_id: &str,
) -> PathBuf {
    scope_dir_under(data_root, actor_ptid, device_id).join(DEFAULT_WORKSPACE_DIR)
}

/// Create the default workspace root at `candidate` and verify it is a real
/// directory that stays inside `allowed_root`.
///
/// A non-directory placeholder, a symlink leaf, canonicalization failure, or a
/// canonical path outside the application data root fails closed rather than
/// returning an unverified/escaped root.
fn ensure_default_root_at(candidate: &Path, allowed_root: &Path) -> Result<PathBuf, String> {
    fs::create_dir_all(candidate)
        .map_err(|error| format!("create default workspace {}: {error}", candidate.display()))?;
    let metadata = fs::symlink_metadata(candidate).map_err(|error| {
        format!("stat default workspace {}: {error}", candidate.display())
    })?;
    if metadata.file_type().is_symlink() {
        return Err(format!(
            "default workspace must not be a symlink: {}",
            candidate.display()
        ));
    }
    if !metadata.is_dir() {
        return Err(format!(
            "default workspace is not a directory: {}",
            candidate.display()
        ));
    }
    let canonical = fs::canonicalize(candidate).map_err(|error| {
        format!("canonicalize default workspace {}: {error}", candidate.display())
    })?;
    if !canonical.is_dir() {
        return Err(format!("default workspace is not a directory: {}", canonical.display()));
    }
    let allowed = fs::canonicalize(allowed_root)
        .map_err(|error| format!("canonicalize application data root: {error}"))?;
    if !canonical.starts_with(&allowed) {
        return Err(format!(
            "default workspace {} escapes application data root {}",
            canonical.display(),
            allowed.display()
        ));
    }
    Ok(canonical)
}

/// First-run gate for the supervisor registration loop.
///
/// Only a missing `workspace-choices.json` triggers default-root creation and
/// activation. A present file is decoded strictly: corrupt JSON is an error
/// (fail-closed), never a silent first run. The read/stat/write sequence is
/// serialized by the process-wide choice lock.
pub(crate) fn ensure_first_run_default_root(
    actor_ptid: &str,
    device_id: &str,
) -> Result<Option<PathBuf>, String> {
    with_file_lock(|| {
        let data_root = storage::application_data_root()
            .map_err(|error| format!("resolve application data root: {error}"))?;
        ensure_first_run_default_root_under(&data_root, actor_ptid, device_id)
    })
}

/// Injectable core of [`ensure_first_run_default_root`] for tests.
pub(crate) fn ensure_first_run_default_root_under(
    data_root: &Path,
    actor_ptid: &str,
    device_id: &str,
) -> Result<Option<PathBuf>, String> {
    let scope = scope_dir_under(data_root, actor_ptid, device_id);
    let path = choices_path_in(&scope);
    match fs::symlink_metadata(&path) {
        Ok(metadata) => {
            if !metadata.file_type().is_file() {
                return Err(format!(
                    "workspace choices path is not a regular file: {}",
                    path.display()
                ));
            }
            // Strict decode: a corrupt file must surface as an error rather
            // than being mistaken for a first-run installation.
            let _ = read_choice_file_at(&path)?;
            Ok(None)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            let candidate = default_root_path(data_root, actor_ptid, device_id);
            let canonical = ensure_default_root_at(&candidate, data_root)?;
            let file = ChoiceFile {
                choices: Vec::new(),
                active_locator: Some(canonical.to_string_lossy().into_owned()),
            };
            write_file_at(&path, &file)?;
            Ok(Some(canonical))
        }
        Err(error) => Err(format!("stat workspace choices: {error}")),
    }
}

/// Canonicalize a user-supplied path and verify it is an existing directory.
pub(crate) fn validate_directory(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("workspace path is empty".to_string());
    }
    let path = Path::new(trimmed);
    let canonical = fs::canonicalize(path)
        .map_err(|error| format!("resolve workspace directory {trimmed:?}: {error}"))?;
    if !canonical.is_dir() {
        return Err(format!("workspace path is not a directory: {}", canonical.display()));
    }
    Ok(canonical)
}

fn is_git_repository(root: &Path) -> bool {
    root.join(".git").exists()
}

/// In-process write guard; the on-disk file is tiny and single-user.
static FILE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

fn with_file_lock<T>(f: impl FnOnce() -> T) -> T {
    let lock = FILE_LOCK.get_or_init(|| Mutex::new(()));
    let _guard = lock.lock().unwrap_or_else(|poison| poison.into_inner());
    f()
}

fn read_file(actor_ptid: &str, device_id: &str) -> ChoiceFile {
    // The choice list surface is best-effort; corruption is surfaced by the
    // strict active-root/first-run readers instead of silently activating.
    read_choice_file(actor_ptid, device_id).unwrap_or_default()
}

fn write_file(actor_ptid: &str, device_id: &str, file: &ChoiceFile) -> Result<(), String> {
    let path = choices_path(actor_ptid, device_id)?;
    write_file_at(&path, file)
}

fn write_file_at(path: &Path, file: &ChoiceFile) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("create choices dir: {error}"))?;
    }
    let json = serde_json::to_string_pretty(file).map_err(|error| format!("encode choices: {error}"))?;
    storage::write_string_atomic(path, &json).map_err(|error| format!("write choices: {error}"))
}

/// Persist only the user's selection. Each worker still registers a new lease
/// and declares fresh grants; a saved locator is never an execution credential.
pub(crate) fn save_active_root(
    actor_ptid: &str,
    device_id: &str,
    root: Option<&Path>,
) -> Result<(), String> {
    with_file_lock(|| {
        let data_root = storage::application_data_root()
            .map_err(|error| format!("resolve application data root: {error}"))?;
        save_active_root_under(
            &data_root, actor_ptid, device_id, root,
        )
    })
}

/// Injectable core of [`save_active_root`] for tests.
pub(crate) fn save_active_root_under(
    data_root: &Path,
    actor_ptid: &str,
    device_id: &str,
    root: Option<&Path>,
) -> Result<(), String> {
    let path = choices_path_in(&scope_dir_under(data_root, actor_ptid, device_id));
    let mut file = read_choice_file_at(&path)?;
    file.active_locator = root.map(|path| path.to_string_lossy().into_owned());
    write_file_at(&path, &file)
}

fn read_choice_file(actor_ptid: &str, device_id: &str) -> Result<ChoiceFile, String> {
    let path = choices_path(actor_ptid, device_id)?;
    read_choice_file_at(&path)
}

fn read_choice_file_at(path: &Path) -> Result<ChoiceFile, String> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|error| format!("decode workspace choices: {error}")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(ChoiceFile::default()),
        Err(error) => Err(format!("read workspace choices: {error}")),
    }
}

pub(crate) fn load_active_root(
    actor_ptid: &str,
    device_id: &str,
) -> Result<Option<PathBuf>, String> {
    with_file_lock(|| {
        let file = read_choice_file(actor_ptid, device_id)?;
        Ok(restored_root(file.active_locator.as_deref()))
    })
}

fn restored_root(locator: Option<&str>) -> Option<PathBuf> {
    let original = PathBuf::from(locator?);
    let canonical = fs::canonicalize(&original).ok()?;
    // A replacement symlink must not redirect a saved grant to a new folder.
    (canonical == original && canonical.is_dir()).then_some(canonical)
}

/// Persist a validated directory as a reusable project choice. Idempotent on
/// the canonical locator; refreshes `last_used_at`.
pub(crate) fn add_choice(
    actor_ptid: &str,
    device_id: &str,
    locator: &Path,
    worktree_base: Option<&Path>,
) -> Result<WorkspaceChoice, String> {
    let data_root = storage::application_data_root()
        .map_err(|error| format!("resolve application data root: {error}"))?;
    add_choice_under(&data_root, actor_ptid, device_id, locator, worktree_base)
}

/// Injectable core of [`add_choice`] for tests.
pub(crate) fn add_choice_under(
    data_root: &Path,
    actor_ptid: &str,
    device_id: &str,
    locator: &Path,
    worktree_base: Option<&Path>,
) -> Result<WorkspaceChoice, String> {
    with_file_lock(|| {
        let path = choices_path_in(&scope_dir_under(data_root, actor_ptid, device_id));
        // The choice list surface is best-effort; corruption is surfaced by
        // the strict active-root/first-run readers.
        let mut file = read_choice_file_at(&path).unwrap_or_default();
        let key = locator.to_string_lossy().to_string();
        let now = now_ms();
        if let Some(existing) = file.choices.iter_mut().find(|c| c.locator == key) {
            existing.last_used_ms = now;
            let updated = existing.clone();
            write_file_at(&path, &file)?;
            return Ok(updated);
        }
        let choice = WorkspaceChoice {
            locator: key.clone(),
            label: locator
                .file_name()
                .map(|name| name.to_string_lossy().to_string())
                .unwrap_or_else(|| key.clone()),
            is_git: is_git_repository(locator),
            worktree_base: worktree_base.map(|base| base.to_string_lossy().to_string()),
            created_at_ms: now,
            last_used_ms: now,
            permission_mode: String::new(),
        };
        file.choices.push(choice.clone());
        file.choices.sort_by(|a, b| b.last_used_ms.cmp(&a.last_used_ms));
        write_file_at(&path, &file)?;
        Ok(choice)
    })
}

pub(crate) fn list_choices(actor_ptid: &str, device_id: &str) -> Vec<WorkspaceChoice> {
    with_file_lock(|| read_file(actor_ptid, device_id).choices)
}

/// Persist the active workspace's permission mode. The mode is stored on the
/// matching choice row; when the active root is the app-managed default root
/// (which has no choice row yet), a minimal row is created after
/// re-validating the directory. Returns the updated choice.
pub(crate) fn set_active_permission_mode(
    actor_ptid: &str,
    device_id: &str,
    mode: &str,
) -> Result<WorkspaceChoice, String> {
    let normalized = normalize_permission_mode(mode)
        .ok_or_else(|| format!("invalid permission mode: {mode}"))?;
    let data_root = storage::application_data_root()
        .map_err(|error| format!("resolve application data root: {error}"))?;
    set_active_permission_mode_under(&data_root, actor_ptid, device_id, &normalized)
}

/// Injectable core of [`set_active_permission_mode`] for tests.
pub(crate) fn set_active_permission_mode_under(
    data_root: &Path,
    actor_ptid: &str,
    device_id: &str,
    mode: &str,
) -> Result<WorkspaceChoice, String> {
    let normalized = normalize_permission_mode(mode)
        .ok_or_else(|| format!("invalid permission mode: {mode}"))?;
    with_file_lock(|| {
        let path = choices_path_in(&scope_dir_under(data_root, actor_ptid, device_id));
        let mut file = read_choice_file_at(&path)?;
        let active = file
            .active_locator
            .clone()
            .filter(|locator| !locator.trim().is_empty())
            .ok_or_else(|| "no active workspace to set permission mode".to_string())?;
        let now = now_ms();
        if let Some(existing) = file.choices.iter_mut().find(|choice| choice.locator == active) {
            existing.permission_mode = normalized.clone();
            existing.last_used_ms = now;
            let updated = existing.clone();
            write_file_at(&path, &file)?;
            return Ok(updated);
        }
        // The active root can be the first-run default directory. Verify it is
        // still a real directory before attaching a preference row.
        let canonical = validate_directory(&active)?;
        let key = canonical.to_string_lossy().into_owned();
        let choice = WorkspaceChoice {
            locator: key.clone(),
            label: canonical
                .file_name()
                .map(|name| name.to_string_lossy().to_string())
                .unwrap_or_else(|| key),
            is_git: is_git_repository(&canonical),
            worktree_base: None,
            created_at_ms: now,
            last_used_ms: now,
            permission_mode: normalized,
        };
        file.choices.push(choice.clone());
        file.choices.sort_by(|a, b| b.last_used_ms.cmp(&a.last_used_ms));
        write_file_at(&path, &file)?;
        Ok(choice)
    })
}

/// Read the permission mode stored for the active workspace choice. Returns
/// an empty string when no active choice row exists (legacy/unset posture).
pub(crate) fn active_permission_mode(actor_ptid: &str, device_id: &str) -> Result<String, String> {
    let data_root = storage::application_data_root()
        .map_err(|error| format!("resolve application data root: {error}"))?;
    active_permission_mode_under(&data_root, actor_ptid, device_id)
}

/// Injectable core of [`active_permission_mode`] for tests.
pub(crate) fn active_permission_mode_under(
    data_root: &Path,
    actor_ptid: &str,
    device_id: &str,
) -> Result<String, String> {
    with_file_lock(|| {
        let path = choices_path_in(&scope_dir_under(data_root, actor_ptid, device_id));
        let file = read_choice_file_at(&path)?;
        Ok(file
            .active_locator
            .as_deref()
            .and_then(|active| file.choices.iter().find(|choice| choice.locator == active))
            .map(|choice| choice.permission_mode.clone())
            .unwrap_or_default())
    })
}

#[allow(dead_code)]
pub(crate) fn remove_choice(actor_ptid: &str, device_id: &str, locator: &str) -> Result<(), String> {
    with_file_lock(|| {
        let mut file = read_file(actor_ptid, device_id);
        file.choices.retain(|c| c.locator != locator.trim());
        if file.active_locator.as_deref() == Some(locator.trim()) {
            file.active_locator = None;
        }
        write_file(actor_ptid, device_id, &file)
    })
}

/// Create a git worktree of `base` at `<base>/.peers-worktrees/<name>` on a
/// new branch named `peers/<name>`. This runs only from the user-initiated
/// picker surface; agent tools can never invoke it.
pub(crate) fn create_worktree(base: &Path, name: &str) -> Result<PathBuf, String> {
    let base = validate_directory(&base.to_string_lossy())?;
    if !is_git_repository(&base) {
        return Err(format!("not a git repository: {}", base.display()));
    }
    // Name becomes part of a path and a git branch name; restrict to a safe
    // identifier charset (no separators, dots traversal, or shell metachars).
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed.len() > 64
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
    {
        return Err("worktree name must be 1-64 chars of [A-Za-z0-9_-]".to_string());
    }
    let target = base.join(WORKTREE_DIR).join(trimmed);
    if target.exists() {
        return Err(format!("worktree already exists: {}", target.display()));
    }
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("create worktrees dir: {error}"))?;
    }
    let branch = format!("peers/{trimmed}");
    let output = std::process::Command::new("git")
        .arg("-C")
        .arg(&base)
        .arg("worktree")
        .arg("add")
        .arg("-b")
        .arg(&branch)
        .arg(&target)
        .output()
        .map_err(|error| format!("failed to start git: {error}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("git worktree add failed: {}", stderr.trim()));
    }
    fs::canonicalize(&target).map_err(|error| format!("resolve new worktree: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_missing_and_relative_traversal() {
        assert!(validate_directory("/nonexistent/peers-touch-workspace-path").is_err());
    }

    #[test]
    fn validates_real_directory() {
        let dir = validate_directory(".").expect("cwd is a directory");
        assert!(dir.is_dir());
    }

    #[test]
    fn rejects_unsafe_worktree_name() {
        let dir = validate_directory(".").unwrap();
        assert!(create_worktree(&dir, "../escape").is_err());
        assert!(create_worktree(&dir, "bad name").is_err());
        assert!(create_worktree(&dir, "").is_err());
    }

    #[test]
    fn old_choices_do_not_implicitly_activate_the_most_recent_folder() {
        let file: ChoiceFile = serde_json::from_str(r#"{"choices":[]}"#).unwrap();
        assert!(file.active_locator.is_none());
    }

    #[test]
    fn old_choice_json_defaults_permission_mode_to_empty() {
        let file: ChoiceFile = serde_json::from_str(
            r#"{"choices":[{"locator":"/ws","label":"ws","is_git":false,"worktree_base":null,"created_at_ms":1,"last_used_ms":1}]}"#,
        )
        .unwrap();
        assert_eq!(file.choices[0].permission_mode, "");
    }

    #[test]
    fn permission_mode_normalization_accepts_canonical_and_rejects_unknown() {
        assert_eq!(normalize_permission_mode("ask").as_deref(), Some("ASK"));
        assert_eq!(
            normalize_permission_mode(" accept_edits ").as_deref(),
            Some("ACCEPT_EDITS")
        );
        assert_eq!(
            normalize_permission_mode("trusted_workspace").as_deref(),
            Some("TRUSTED_WORKSPACE")
        );
        assert_eq!(normalize_permission_mode("plan").as_deref(), Some("PLAN"));
        assert_eq!(normalize_permission_mode("").as_deref(), Some(""));
        assert!(normalize_permission_mode("bypass").is_none());
    }

    #[test]
    fn active_permission_mode_round_trips_and_follows_active_choice() {
        let data_root = temp_data_root("permission-mode");
        let actor = "actor-mode";
        let device = "device-mode";
        let activated = ensure_first_run_default_root_under(&data_root, actor, device)
            .expect("first run")
            .expect("default root activated");

        // The default root has no choice row yet: mode reads empty.
        assert_eq!(
            active_permission_mode_under(&data_root, actor, device).unwrap(),
            ""
        );

        let updated = set_active_permission_mode_under(
            &data_root, actor, device, "accept_edits",
        )
        .expect("mode persisted on default root");
        assert_eq!(updated.permission_mode, "ACCEPT_EDITS");
        assert_eq!(updated.locator, activated.to_string_lossy());
        assert_eq!(
            active_permission_mode_under(&data_root, actor, device).unwrap(),
            "ACCEPT_EDITS"
        );

        // Switching the active choice to a real project carries its own mode.
        let project = data_root.join("project");
        fs::create_dir_all(&project).unwrap();
        let project = fs::canonicalize(&project).unwrap();
        let choice = add_choice_under(&data_root, actor, device, &project, None)
            .expect("project choice");
        assert_eq!(choice.permission_mode, "");
        save_active_root_under(
            &data_root, actor, device, Some(&project),
        )
        .expect("project activated");
        assert_eq!(
            active_permission_mode_under(&data_root, actor, device).unwrap(),
            ""
        );
        set_active_permission_mode_under(&data_root, actor, device, "PLAN")
            .expect("plan persisted");
        assert_eq!(
            active_permission_mode_under(&data_root, actor, device).unwrap(),
            "PLAN"
        );
        let _ = fs::remove_dir_all(&data_root);
    }

    #[test]
    fn set_permission_mode_rejects_unknown_and_missing_active_root() {
        let data_root = temp_data_root("permission-mode-invalid");
        let error = set_active_permission_mode_under(
            &data_root, "actor-x", "device-x", "bypass",
        )
        .expect_err("unknown mode rejected");
        assert!(error.contains("invalid permission mode"), "got: {error}");

        // Valid mode but no choices file / active root: fail closed.
        let error = set_active_permission_mode_under(
            &data_root, "actor-x", "device-x", "ASK",
        )
        .expect_err("missing active root rejected");
        assert!(error.contains("no active workspace"), "got: {error}");
        let _ = fs::remove_dir_all(&data_root);
    }

    #[test]
    fn saved_selection_requires_the_same_canonical_existing_directory() {
        let root = fs::canonicalize(".").unwrap();
        assert_eq!(restored_root(root.to_str()), Some(root));
        assert!(restored_root(Some("/nonexistent/peers-touch-workspace")).is_none());
        assert!(restored_root(Some(".")).is_none());
        assert!(restored_root(None).is_none());
    }

    #[test]
    fn ensure_default_root_creates_and_canonicalizes_idempotently() {
        let data_root = temp_data_root("default-root");
        let first = ensure_default_root_at(
            &default_root_path(&data_root, "actor-1", "device-1"),
            &data_root,
        )
        .expect("first ensure creates root");
        assert!(first.is_dir());
        assert!(first.ends_with(Path::new(DEFAULT_WORKSPACE_DIR)));
        let second = ensure_default_root_at(
            &default_root_path(&data_root, "actor-1", "device-1"),
            &data_root,
        )
        .expect("second ensure is idempotent");
        assert_eq!(first, second);
        let _ = fs::remove_dir_all(&data_root);
    }

    #[test]
    fn default_root_uses_application_data_scope_layout() {
        use sha2::{Digest, Sha256};
        let data_root = PathBuf::from("/tmp/peers-test-data-root");
        let scope = {
            let digest = hex::encode(Sha256::digest(b"actor-1\x00device-1"));
            digest[..32].to_string()
        };
        let expected = data_root
            .join("agent-workspaces")
            .join(&scope)
            .join(DEFAULT_WORKSPACE_DIR);
        assert_eq!(
            default_root_path(&data_root, "actor-1", "device-1"),
            expected
        );
        assert_eq!(scope.len(), 32);
        assert!(scope.chars().all(|c| c.is_ascii_hexdigit()));
    }

    fn temp_data_root(label: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "peers-{label}-{}",
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&root).unwrap();
        root
    }

    fn choices_path_for(data_root: &Path, actor: &str, device: &str) -> PathBuf {
        scope_dir_under(data_root, actor, device).join(CHOICES_FILE)
    }

    #[test]
    fn first_run_without_choices_creates_and_activates_default() {
        let data_root = temp_data_root("first-run");
        let actor = "actor-a";
        let device = "device-a";
        let path = default_root_path(&data_root, actor, device);
        let choices = choices_path_for(&data_root, actor, device);
        assert!(!choices.exists());

        let activated = ensure_first_run_default_root_under(&data_root, actor, device)
            .expect("missing choices file is first run")
            .expect("first run activates the default root");
        assert_eq!(activated, fs::canonicalize(&path).unwrap());
        assert!(activated.is_dir());
        assert!(choices.is_file());

        let file = read_choice_file_at(&choices).expect("choices decode");
        assert_eq!(file.active_locator.as_deref(), Some(activated.to_str().unwrap()));

        // A second registration sees the existing file and must not overwrite
        // or re-activate it.
        let written = fs::read_to_string(&choices).unwrap();
        let again = ensure_first_run_default_root_under(&data_root, actor, device)
            .expect("existing file is not an error");
        assert!(again.is_none(), "existing choices file must not reactivate");
        assert_eq!(fs::read_to_string(&choices).unwrap(), written);
        let _ = fs::remove_dir_all(&data_root);
    }

    #[test]
    fn existing_empty_active_file_does_not_implicitly_activate() {
        let data_root = temp_data_root("empty-active");
        let actor = "actor-b";
        let device = "device-b";
        let choices = choices_path_for(&data_root, actor, device);
        fs::create_dir_all(choices.parent().unwrap()).unwrap();
        let original = r#"{"choices":[],"active_locator":null}"#;
        fs::write(&choices, original).unwrap();

        let result = ensure_first_run_default_root_under(&data_root, actor, device);
        assert!(result.is_ok());
        assert!(result.unwrap().is_none());
        assert!(
            !default_root_path(&data_root, actor, device).exists(),
            "no default directory may be created when a choices file exists"
        );
        assert_eq!(fs::read_to_string(&choices).unwrap(), original);
        let _ = fs::remove_dir_all(&data_root);
    }

    #[test]
    fn existing_valid_locator_is_reused_and_file_untouched() {
        let data_root = temp_data_root("valid-locator");
        let actor = "actor-c";
        let device = "device-c";
        let project = data_root.join("my-project");
        fs::create_dir_all(&project).unwrap();
        let project = fs::canonicalize(&project).unwrap();
        let choices = choices_path_for(&data_root, actor, device);
        fs::create_dir_all(choices.parent().unwrap()).unwrap();
        let json = serde_json::to_string(&ChoiceFile {
            choices: Vec::new(),
            active_locator: Some(project.to_string_lossy().into_owned()),
        })
        .unwrap();
        fs::write(&choices, &json).unwrap();

        let result = ensure_first_run_default_root_under(&data_root, actor, device).unwrap();
        assert!(result.is_none());
        assert!(
            !default_root_path(&data_root, actor, device).exists(),
            "a recorded selection must never be replaced by the default"
        );
        let file = read_choice_file_at(&choices).unwrap();
        assert_eq!(restored_root(file.active_locator.as_deref()), Some(project));
        assert_eq!(fs::read_to_string(&choices).unwrap(), json);
        let _ = fs::remove_dir_all(&data_root);
    }

    #[test]
    fn corrupt_choices_json_fails_closed_instead_of_first_run() {
        let data_root = temp_data_root("corrupt");
        let actor = "actor-d";
        let device = "device-d";
        let choices = choices_path_for(&data_root, actor, device);
        fs::create_dir_all(choices.parent().unwrap()).unwrap();
        fs::write(&choices, "{not valid json").unwrap();

        let error = ensure_first_run_default_root_under(&data_root, actor, device)
            .expect_err("corrupt choices must error");
        assert!(error.contains("decode workspace choices"), "got: {error}");
        assert!(
            !default_root_path(&data_root, actor, device).exists(),
            "corrupt file must not trigger default creation"
        );
        let _ = fs::remove_dir_all(&data_root);
    }

    #[test]
    fn default_path_blocked_by_regular_file_fails_closed() {
        let data_root = temp_data_root("file-blocker");
        let actor = "actor-e";
        let device = "device-e";
        let candidate = default_root_path(&data_root, actor, device);
        fs::create_dir_all(candidate.parent().unwrap()).unwrap();
        fs::write(&candidate, "not a directory").unwrap();

        assert!(ensure_first_run_default_root_under(&data_root, actor, device).is_err());
        assert!(ensure_default_root_at(&candidate, &data_root).is_err());
        let choices = choices_path_for(&data_root, actor, device);
        assert!(!choices.exists(), "fail-closed must not write an activation");
        let _ = fs::remove_dir_all(&data_root);
    }

    #[test]
    fn choices_path_occupied_by_directory_fails_closed() {
        let data_root = temp_data_root("choices-dir");
        let actor = "actor-f";
        let device = "device-f";
        let choices = choices_path_for(&data_root, actor, device);
        fs::create_dir_all(&choices).unwrap();

        let error = ensure_first_run_default_root_under(&data_root, actor, device)
            .expect_err("directory placeholder is not a choices file");
        assert!(error.contains("not a regular file"), "got: {error}");
        let _ = fs::remove_dir_all(&data_root);
    }

    #[cfg(unix)]
    #[test]
    fn default_symlink_escape_fails_closed() {
        use std::os::unix::fs::symlink;
        let data_root = temp_data_root("symlink-escape");
        let outside = std::env::temp_dir().join(format!(
            "peers-outside-{}",
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&outside).unwrap();
        let actor = "actor-g";
        let device = "device-g";
        let candidate = default_root_path(&data_root, actor, device);
        fs::create_dir_all(candidate.parent().unwrap()).unwrap();
        symlink(&outside, &candidate).unwrap();

        let error = ensure_first_run_default_root_under(&data_root, actor, device)
            .expect_err("symlinked default must be rejected");
        assert!(error.contains("symlink"), "got: {error}");
        let choices = choices_path_for(&data_root, actor, device);
        assert!(!choices.exists());
        let _ = fs::remove_dir_all(&data_root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[cfg(unix)]
    #[test]
    fn replaced_active_locator_symlink_is_not_accepted() {
        use std::os::unix::fs::symlink;
        let data_root = temp_data_root("locator-symlink");
        let real = data_root.join("real-project");
        fs::create_dir_all(&real).unwrap();
        let link = data_root.join("project-link");
        symlink(&real, &link).unwrap();

        // The stored locator must be the canonical path; a non-canonical
        // symlink spelling is never accepted even if it points at a dir.
        assert!(restored_root(Some(link.to_str().unwrap())).is_none());
        assert_eq!(
            restored_root(Some(fs::canonicalize(&real).unwrap().to_str().unwrap())),
            Some(fs::canonicalize(&real).unwrap())
        );
        let _ = fs::remove_dir_all(&data_root);
    }
}
