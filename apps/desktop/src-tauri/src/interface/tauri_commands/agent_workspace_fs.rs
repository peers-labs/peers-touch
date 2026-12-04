//! Read-only filesystem browsing for the currently authorized local agent
//! workspace. Every path is confined to the canonical active workspace root;
//! the private Station sandbox (no local root) is explicitly unsupported here
//! and must be served by a Station capability instead.
use crate::application::desktop_executor_worker::CapabilityWorkerSupervisor;
use crate::application::desktop_executor_worker::workspace_grants::workspace_resource_ref;
use crate::error::{AppError, AppResult, ErrorCode};
use crate::state::AppState;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;
use std::time::UNIX_EPOCH;
use tauri::{State, Window};

const MAX_READ_BYTES: u64 = 10 * 1024 * 1024;

fn fail(code: ErrorCode, message: &str, cause: String) -> AppError {
    AppError {
        code,
        message: message.to_string(),
        details: Some(serde_json::json!({ "cause": cause })),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFsPathInput {
    /// Workspace-relative path using `/`; empty or "." means the root.
    #[serde(default)]
    pub path: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFsReadInput {
    pub path: String,
    pub expected_root: Option<String>,
    pub expected_sha256: Option<String>,
    pub side: Option<String>,
    pub revision: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceEntryPayload {
    pub name: String,
    pub relative_path: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    pub size: u64,
    pub modified_ms: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceListPayload {
    pub root: String,
    pub root_name: String,
    pub is_git: bool,
    pub path: String,
    pub entries: Vec<WorkspaceEntryPayload>,
    /// Local projection of the original current-root grant identities.
    pub tool_path_roots: std::collections::HashMap<&'static str, String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFilePayload {
    pub path: String,
    pub content: String,
    pub truncated: bool,
    pub size: u64,
    pub root: String,
    pub sha256: String,
    pub side: String,
    pub revision: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceChangePayload {
    /// Raw porcelain XY status, e.g. "M ", "??", "A ".
    pub status: String,
    pub path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceChangesPayload {
    pub is_git: bool,
    pub changes: Vec<WorkspaceChangePayload>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceDiffPayload {
    pub path: String,
    /// True for untracked files whose full content is shown as an addition.
    pub untracked: bool,
    pub diff: String,
    pub root: String,
    pub base_revision: String,
}

fn active_root(
    supervisor: &CapabilityWorkerSupervisor,
    actor_ptid: &str,
) -> Result<PathBuf, AppError> {
    let device_id = supervisor
        .device_id_for_actor(actor_ptid)
        .map_err(|error| fail(ErrorCode::Conflict, "agent.workspaceOperationFailed", error))?;
    let root = supervisor
        .active_workspace(actor_ptid, &device_id)
        .map_err(|error| fail(ErrorCode::Conflict, "agent.workspaceOperationFailed", error))?
        .ok_or_else(|| AppError {
            code: ErrorCode::Unavailable,
            message: "agent.workspaceRemoteSandbox".to_string(),
            details: Some(serde_json::json!({
                "cause": "file browsing requires a local authorized workspace"
            })),
        })?;
    root.canonicalize()
        .map_err(|error| fail(ErrorCode::Conflict, "agent.workspaceOperationFailed", format!("invalid workspace root: {error}")))
}

/// Resolve a workspace-relative path and guarantee it stays inside root.
fn resolve_inside(root: &Path, relative: &str) -> Result<PathBuf, AppError> {
    let trimmed = relative.trim().trim_start_matches('/');
    let candidate = if trimmed.is_empty() || trimmed == "." {
        root.to_path_buf()
    } else {
        root.join(trimmed)
    };
    let canonical = candidate.canonicalize().map_err(|error| AppError {
        code: ErrorCode::NotFound,
        message: "agent.workspacePathNotFound".to_string(),
        details: Some(serde_json::json!({ "path": trimmed, "cause": error.to_string() })),
    })?;
    if canonical != root && !canonical.starts_with(root) {
        return Err(AppError {
            code: ErrorCode::Forbidden,
            message: "agent.workspacePathOutsideRoot".to_string(),
            details: Some(serde_json::json!({ "path": trimmed })),
        });
    }
    Ok(canonical)
}

fn relative_posix(root: &Path, path: &Path) -> String {
    path.strip_prefix(root)
        .map(|rel| {
            rel.components()
                .map(|c| c.as_os_str().to_string_lossy())
                .collect::<Vec<_>>()
                .join("/")
        })
        .unwrap_or_default()
}

fn is_git_repo(root: &Path) -> bool {
    root.join(".git").exists()
}

pub(crate) fn list_directory(
    supervisor: &CapabilityWorkerSupervisor,
    actor_ptid: &str,
    relative: &str,
) -> Result<WorkspaceListPayload, AppError> {
    let root = active_root(supervisor, actor_ptid)?;
    let dir = resolve_inside(&root, relative)?;
    if !dir.is_dir() {
        return Err(AppError {
            code: ErrorCode::InvalidArgument,
            message: "agent.workspacePathNotDirectory".to_string(),
            details: Some(serde_json::json!({ "path": relative })),
        });
    }

    let read = fs::read_dir(&dir)
        .map_err(|error| fail(ErrorCode::Conflict, "agent.workspaceOperationFailed", error.to_string()))?;

    let mut entries: Vec<WorkspaceEntryPayload> = Vec::new();
    for entry in read.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        // Hide the internal git database; other dot-directories stay visible
        // (they are project configuration the user manages).
        if name == ".git" {
            continue;
        }
        let is_symlink = entry.file_type().map(|kind| kind.is_symlink()).unwrap_or(false);
        let metadata = match entry.metadata() {
            Ok(metadata) => metadata,
            Err(_) => continue,
        };
        let modified_ms = metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map(|duration| duration.as_millis() as i64)
            .unwrap_or(0);
        entries.push(WorkspaceEntryPayload {
            name,
            relative_path: relative_posix(&root, &entry.path()),
            is_dir: metadata.is_dir(),
            is_symlink,
            size: metadata.len(),
            modified_ms,
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    let root_name = root
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| "workspace".to_string());

    let root_path = root.to_str().ok_or_else(||
        fail(ErrorCode::Conflict, "agent.workspaceOperationFailed", "workspace root is not UTF-8".to_string()))?;
    let device = supervisor.device_id_for_actor(actor_ptid)
        .map_err(|error| fail(ErrorCode::Conflict, "agent.workspaceOperationFailed", error))?;
    let tool_path_roots = [
        ("local_file_read", "filesystem.read"),
        ("local_workspace_list", "filesystem.list"),
        ("local_file_write", "filesystem.write"),
        ("local_file_edit", "filesystem.edit"),
        ("local_file_patch", "filesystem.patch"),
    ].into_iter().map(|(tool, capability)| (tool, workspace_resource_ref(actor_ptid, &device, capability, root_path))).collect();
    Ok(WorkspaceListPayload {
        root: root_path.to_string(),
        root_name: root_name,
        is_git: is_git_repo(&root),
        path: relative_posix(&root, &dir),
        entries,
        tool_path_roots,
    })
}

fn decode_snapshot(bytes: Vec<u8>, relative: &str) -> Result<(String, String, u64), AppError> {
    if bytes.len() as u64 > MAX_READ_BYTES {
        return Err(fail(ErrorCode::Unavailable, "agent.workspaceFileTooLarge",
            format!("file exceeds the {MAX_READ_BYTES} byte attachment limit")));
    }
    let size = bytes.len() as u64;
    let sha256 = hex::encode(Sha256::digest(&bytes));
    if bytes.contains(&0) {
        return Err(fail(ErrorCode::Unavailable, "agent.workspaceBinaryFile", relative.to_string()));
    }
    let content = String::from_utf8(bytes).map_err(|error|
        fail(ErrorCode::Unavailable, "agent.workspaceBinaryFile", format!("invalid UTF-8: {error}")))?;
    Ok((content, sha256, size))
}

fn validate_file_relative_path(relative: &str) -> Result<(), AppError> {
    if relative.is_empty() || relative.split('/').any(|part| part.is_empty() || part == "." || part == "..")
        || relative.contains('\\') || relative.contains(':') || relative.chars().any(char::is_control) {
        return Err(fail(ErrorCode::InvalidArgument, "agent.workspacePathOutsideRoot", relative.to_string()));
    }
    Ok(())
}

fn read_snapshot(
    supervisor: &CapabilityWorkerSupervisor,
    actor_ptid: &str,
    input: &WorkspaceFsReadInput,
) -> Result<WorkspaceFilePayload, AppError> {
    use std::io::Read;
    let root = active_root(supervisor, actor_ptid)?;
    let root_text = root.to_string_lossy().to_string();
    if input.expected_root.as_ref().is_some_and(|expected| expected != &root_text) {
        return Err(fail(ErrorCode::Conflict, "agent.workspaceChanged", "workspace identity changed".to_string()));
    }
    let relative = &input.path;
    validate_file_relative_path(relative)?;
    let side = input.side.as_deref().unwrap_or("worktree");
    let mut revision = String::new();
    let bytes = if side == "base" {
        revision = input.revision.clone().unwrap_or_default();
        if !(revision.len() == 40 || revision.len() == 64)
            || !revision.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err(fail(ErrorCode::InvalidArgument, "agent.workspaceOperationFailed", "immutable base revision required".to_string()));
        }
        let mut child = Command::new("git").arg("-C").arg(&root)
            .args(["cat-file", "blob", &format!("{revision}:{relative}")])
            .stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null())
            .spawn().map_err(|error| fail(ErrorCode::Conflict, "agent.workspaceGitUnavailable", error.to_string()))?;
        let mut bytes = Vec::new();
        let read = child.stdout.take().expect("piped git stdout").take(MAX_READ_BYTES + 1).read_to_end(&mut bytes);
        if read.is_err() || bytes.len() as u64 > MAX_READ_BYTES { let _ = child.kill(); }
        let status = child.wait().map_err(|error| fail(ErrorCode::Conflict, "agent.workspaceGitUnavailable", error.to_string()))?;
        read.map_err(|error| fail(ErrorCode::Conflict, "agent.workspaceOperationFailed", error.to_string()))?;
        if !status.success() && bytes.len() as u64 <= MAX_READ_BYTES {
            return Err(fail(ErrorCode::NotFound, "agent.workspacePathNotFound", relative.to_string()));
        }
        bytes
    } else if side == "worktree" {
        // Directory capabilities prevent a concurrent symlink replacement from
        // redirecting the opened file outside the already authorized root.
        let dir = cap_std::fs::Dir::open_ambient_dir(&root, cap_std::ambient_authority())
            .map_err(|error| fail(ErrorCode::Conflict, "agent.workspaceOperationFailed", error.to_string()))?;
        let file = dir.open(relative)
            .map_err(|error| fail(ErrorCode::NotFound, "agent.workspacePathNotFound", error.to_string()))?;
        if !file.metadata().map_err(|error| fail(ErrorCode::Conflict, "agent.workspaceOperationFailed", error.to_string()))?.is_file() {
            return Err(fail(ErrorCode::InvalidArgument, "agent.workspacePathNotFile", relative.to_string()));
        }
        let mut bytes = Vec::new();
        file.take(MAX_READ_BYTES + 1).read_to_end(&mut bytes)
            .map_err(|error| fail(ErrorCode::Conflict, "agent.workspaceOperationFailed", error.to_string()))?;
        bytes
    } else {
        return Err(fail(ErrorCode::InvalidArgument, "agent.workspaceOperationFailed", "invalid source side".to_string()));
    };
    let (content, sha256, size) = decode_snapshot(bytes, relative)?;
    if input.expected_sha256.as_ref().is_some_and(|expected| expected != &sha256) {
        return Err(fail(ErrorCode::Conflict, "agent.workspaceChanged", "file snapshot changed; reopen before selecting".to_string()));
    }
    if active_root(supervisor, actor_ptid)? != root {
        return Err(fail(ErrorCode::Conflict, "agent.workspaceChanged", "workspace identity changed".to_string()));
    }
    Ok(WorkspaceFilePayload {
        path: relative.clone(), content, truncated: false, size, root: root_text,
        sha256, side: side.to_string(), revision,
    })
}

fn run_git(root: &Path, args: &[&str]) -> Option<String> {
    let output = Command::new("git")
        .arg("-C")
        .arg(root)
        .args(args)
        .output()
        .ok()?;
    if !output.status.success() && output.status.code() != Some(1) {
        return None;
    }
    Some(String::from_utf8_lossy(&output.stdout).into_owned())
}

pub(crate) fn git_changes(
    supervisor: &CapabilityWorkerSupervisor,
    actor_ptid: &str,
) -> Result<WorkspaceChangesPayload, AppError> {
    let root = active_root(supervisor, actor_ptid)?;
    if !is_git_repo(&root) {
        return Ok(WorkspaceChangesPayload { is_git: false, changes: Vec::new() });
    }
    // NUL-terminated records survive paths with spaces; rename pairs carry a
    // second NUL-separated path.
    let raw = run_git(
        &root,
        &["status", "--porcelain=v1", "--untracked-files=all", "-z"],
    )
    .ok_or_else(|| AppError {
        code: ErrorCode::Conflict,
        message: "agent.workspaceGitUnavailable".to_string(),
        details: None,
    })?;

    let mut tokens = raw.split('\0').filter(|token| !token.is_empty());
    let mut changes: Vec<WorkspaceChangePayload> = Vec::new();
    while let Some(record) = tokens.next() {
        if record.len() < 3 {
            continue;
        }
        let status = record[..2].to_string();
        let mut path = record[3..].to_string();
        // Rename/copy records ("R "/"C ") are followed by the new path.
        if status.starts_with('R') || status.starts_with('C') {
            if let Some(new_path) = tokens.next() {
                path = new_path.to_string();
            }
        }
        changes.push(WorkspaceChangePayload { status, path });
    }

    Ok(WorkspaceChangesPayload { is_git: true, changes })
}

pub(crate) fn git_diff(
    supervisor: &CapabilityWorkerSupervisor,
    actor_ptid: &str,
    relative: &str,
) -> Result<WorkspaceDiffPayload, AppError> {
    let root = active_root(supervisor, actor_ptid)?;
    validate_file_relative_path(relative)?;
    // A deleted tracked file still has a real Git base. Validate its existing
    // parent without requiring the deleted leaf to exist.
    let mut parent = Path::new(relative).parent().unwrap_or(Path::new(""));
    while !parent.as_os_str().is_empty() && root.join(parent).symlink_metadata().is_err() {
        parent = parent.parent().unwrap_or(Path::new(""));
    }
    resolve_inside(&root, &parent.to_string_lossy())?;
    let display_path = relative.to_string();

    // Untracked file: render the full content as an addition against /dev/null.
    let status_output = run_git(
        &root,
        &["status", "--porcelain=v1", "--untracked-files=all", "--", &display_path],
    );
    let untracked = status_output
        .as_deref()
        .map(|output| output.starts_with("??"))
        .unwrap_or(false);

    let base_revision = run_git(&root, &["rev-parse", "--verify", "HEAD"]).unwrap_or_default().trim().to_string();
    let diff = if untracked {
        run_git(
            &root,
            &["diff", "--no-index", "--no-color", "--no-ext-diff", "--no-textconv", "--", "/dev/null", &display_path],
        )
        .unwrap_or_default()
    } else {
        run_git(&root, &["diff", "--no-color", "--no-ext-diff", "--no-textconv", &base_revision, "--", &display_path]).unwrap_or_default()
    };

    Ok(WorkspaceDiffPayload {
        path: display_path,
        untracked,
        diff,
        root: root.to_string_lossy().to_string(),
        base_revision,
    })
}

fn require_actor(
    state: &Arc<AppState>,
    window: &Window,
) -> Result<String, AppError> {
    let token = crate::application::session_resolver::token_for_window(state, window).unwrap_or_default();
    let actor_ptid = crate::application::session_resolver::ptid_for_window(state, window).unwrap_or_default();
    if token.trim().is_empty() || !actor_ptid.starts_with("ptid:") {
        return Err(AppError {
            code: ErrorCode::Unauthorized,
            message: "authentication required".to_string(),
            details: None,
        });
    }
    Ok(actor_ptid)
}

fn into_app_result<T: Serialize>(result: Result<T, AppError>) -> AppResult<T> {
    match result {
        Ok(payload) => AppResult::success(payload),
        Err(error) => AppResult {
            ok: false,
            data: None,
            error: Some(error),
        },
    }
}

#[tauri::command]
pub fn agent_workspace_fs_list(
    input: WorkspaceFsPathInput,
    state: State<'_, Arc<AppState>>,
    supervisor: State<'_, Arc<CapabilityWorkerSupervisor>>,
    window: Window,
) -> AppResult<WorkspaceListPayload> {
    let actor_ptid = match require_actor(state.inner(), &window) {
        Ok(actor_ptid) => actor_ptid,
        Err(error) => return into_app_result::<WorkspaceListPayload>(Err(error)),
    };
    into_app_result(list_directory(supervisor.inner(), &actor_ptid, &input.path))
}

#[tauri::command]
pub fn agent_workspace_fs_read(
    input: WorkspaceFsReadInput,
    state: State<'_, Arc<AppState>>,
    supervisor: State<'_, Arc<CapabilityWorkerSupervisor>>,
    window: Window,
) -> AppResult<WorkspaceFilePayload> {
    let actor_ptid = match require_actor(state.inner(), &window) {
        Ok(actor_ptid) => actor_ptid,
        Err(error) => return into_app_result::<WorkspaceFilePayload>(Err(error)),
    };
    into_app_result(read_snapshot(supervisor.inner(), &actor_ptid, &input))
}

#[cfg(test)]
mod snapshot_tests {
    use super::*;

    #[test]
    fn original_utf8_bytes_keep_crlf_bom_and_digest() {
        let bytes = "\u{feff}one\r\n二\r\n".as_bytes().to_vec();
        let expected = hex::encode(Sha256::digest(&bytes));
        let (content, digest, size) = decode_snapshot(bytes.clone(), "a.txt").unwrap();
        assert_eq!(content.as_bytes(), bytes);
        assert_eq!(digest, expected);
        assert_eq!(size, bytes.len() as u64);
    }

    #[test]
    fn malformed_utf8_and_nul_are_not_rewritten() {
        assert!(decode_snapshot(vec![0xff], "a.txt").is_err());
        assert!(decode_snapshot(b"text\0binary".to_vec(), "a.txt").is_err());
        assert!(decode_snapshot(vec![b'a'; MAX_READ_BYTES as usize + 1], "a.txt").is_err());
    }

    #[test]
    fn file_source_paths_cannot_change_scope_or_git_object_syntax() {
        for path in ["", "/tmp/a", "../a", "src/../a", "src//a", "C:\\a", "HEAD:a", "src/a\nb"] {
            assert!(validate_file_relative_path(path).is_err(), "{path}");
        }
        assert!(validate_file_relative_path("src/name with spaces.rs").is_ok());
    }
}

#[tauri::command]
pub fn agent_workspace_git_changes(
    state: State<'_, Arc<AppState>>,
    supervisor: State<'_, Arc<CapabilityWorkerSupervisor>>,
    window: Window,
) -> AppResult<WorkspaceChangesPayload> {
    let actor_ptid = match require_actor(state.inner(), &window) {
        Ok(actor_ptid) => actor_ptid,
        Err(error) => return into_app_result::<WorkspaceChangesPayload>(Err(error)),
    };
    into_app_result(git_changes(supervisor.inner(), &actor_ptid))
}

#[tauri::command]
pub fn agent_workspace_git_diff(
    input: WorkspaceFsPathInput,
    state: State<'_, Arc<AppState>>,
    supervisor: State<'_, Arc<CapabilityWorkerSupervisor>>,
    window: Window,
) -> AppResult<WorkspaceDiffPayload> {
    let actor_ptid = match require_actor(state.inner(), &window) {
        Ok(actor_ptid) => actor_ptid,
        Err(error) => return into_app_result::<WorkspaceDiffPayload>(Err(error)),
    };
    into_app_result(git_diff(supervisor.inner(), &actor_ptid, &input.path))
}
