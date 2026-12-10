use super::file_diff::bounded_unified_diff;
use client_capability_core::control::ExecutionControl;
use super::workspace_file::WorkspaceFile;
use super::workspace_path::{resolve_guarded_path, workspace_base};
use super::{optional_string, required_file_text, required_string, ToolError};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::Path;

pub(super) fn execute_file_read(
    arguments: &Value,
    workspace_root: Option<&str>,
    allowed_roots: Option<&[String]>,
) -> Result<Value, ToolError> {
    let path = required_string(arguments, "path").map_err(ToolError::execution_failed)?;
    let max_bytes = bounded_usize(arguments, "max_bytes", 64 * 1024, 200_000)?;
    let offset_line = bounded_usize(arguments, "offset_line", 1, 1_000_000)?;
    let max_lines = bounded_usize(arguments, "max_lines", 200, 2000)?;
    let target = guarded_file(workspace_root, allowed_roots, &path)?;
    let Some(bytes) = target.bounded_bytes(8 * 1024 * 1024)? else {
        return Ok(json!({"path": path, "exists": false, "error": "file not found"}));
    };
    let text = std::str::from_utf8(&bytes)
        .map_err(|_| ToolError::execution_failed("file is not UTF-8; use a binary resource"))?;
    let all_lines = text.split_inclusive('\n').collect::<Vec<_>>();
    let mut lines = Vec::new();
    let mut content = String::new();
    let mut encoded_bytes = 0;
    for (index, line) in all_lines.iter().enumerate().skip(offset_line - 1) {
        let numbered = json!({"line": index + 1, "text": line.trim_end_matches('\n')});
        let encoded_line = numbered.to_string().len() + json!(line).to_string().len();
        // Both representations and JSON escaping count toward the receipt.
        // Reserve the remaining 128KiB for arguments, metadata and the fence.
        if lines.len() >= max_lines
            || content.len() + line.len() > max_bytes
            || encoded_bytes + encoded_line > 128 * 1024
        {
            if lines.is_empty() {
                return Err(ToolError::execution_failed(
                    "a single line exceeds max_bytes or the encoded output limit; use a binary resource",
                ));
            }
            break;
        }
        content.push_str(line);
        encoded_bytes += encoded_line;
        lines.push(numbered);
    }
    let next = offset_line - 1 + lines.len();
    let truncated = next < all_lines.len();
    Ok(json!({
        "path": target.locator().display().to_string(), "exists": true,
        "sha256": hex::encode(Sha256::digest(&bytes)),
        "bytesRead": content.len(), "content": content, "lines": lines,
        "offset_line": offset_line, "truncated": truncated,
        "next_line": if truncated { Some(next + 1) } else { None },
    }))
}

fn guarded_file(
    workspace_root: Option<&str>,
    allowed_roots: Option<&[String]>,
    path: &str,
) -> Result<WorkspaceFile, ToolError> {
    let base = workspace_base(workspace_root).map_err(ToolError::execution_failed)?;
    // Existing absolute or extra-root reads retain the original grant model.
    // Opening through the directory capability enforces containment at I/O.
    if !Path::new(path).is_absolute() && !base.join(path).exists() {
        return WorkspaceFile::prepare(&base, path, false);
    }
    let resolved = resolve_guarded_path(workspace_root, allowed_roots, path)?;
    let root = if resolved.starts_with(&base) {
        base
    } else {
        allowed_roots
            .unwrap_or_default()
            .iter()
            .filter_map(|root| Path::new(root).canonicalize().ok())
            .find(|root| resolved.starts_with(root))
            .ok_or_else(|| {
                ToolError::outside_root("file is outside the approved Agent access roots")
            })?
    };
    let relative = resolved
        .strip_prefix(&root)
        .map_err(|_| ToolError::outside_root("file is outside the approved Agent access roots"))?;
    WorkspaceFile::prepare(
        &root,
        relative
            .to_str()
            .ok_or_else(|| ToolError::execution_failed("file path must be UTF-8"))?,
        false,
    )
}

pub(super) fn bounded_usize(
    arguments: &Value,
    key: &str,
    default: usize,
    maximum: usize,
) -> Result<usize, ToolError> {
    match arguments.get(key) {
        None => Ok(default),
        Some(value) => value
            .as_u64()
            .filter(|n| *n > 0 && *n <= maximum as u64)
            .map(|n| n as usize)
            .ok_or_else(|| {
                ToolError::execution_failed(format!("{key} must be between 1 and {maximum}"))
            }),
    }
}

pub(super) fn execute_workspace_list(
    arguments: &Value,
    workspace_root: Option<&str>,
    allowed_roots: Option<&[String]>,
) -> Result<Value, ToolError> {
    let path = optional_string(arguments, "path").unwrap_or_else(|| ".".to_string());
    let limit = bounded_usize(arguments, "limit", 100, 200)?;
    let resolved = resolve_guarded_path(workspace_root, allowed_roots, &path)?;
    if !resolved.is_dir() {
        return Err(ToolError::execution_failed(format!(
            "path is not a directory: {}",
            resolved.display()
        )));
    }
    let mut entries = Vec::new();
    let directory = cap_std::fs::Dir::open_ambient_dir(&resolved, cap_std::ambient_authority())
        .map_err(|error| {
            ToolError::execution_failed(format!("failed to open directory: {error}"))
        })?;
    let mut truncated = false;
    for entry in directory.entries().map_err(|error| {
        ToolError::execution_failed(format!("failed to list directory: {error}"))
    })? {
        if entries.len() >= limit {
            truncated = true;
            break;
        }
        let entry = entry.map_err(|error| {
            ToolError::execution_failed(format!("failed to read directory entry: {error}"))
        })?;
        let metadata = directory
            .symlink_metadata(entry.file_name())
            .map_err(|error| {
                ToolError::execution_failed(format!("failed to read entry metadata: {error}"))
            })?;
        entries.push(json!({
            "name": entry.file_name().to_string_lossy(),
            "path": resolved.join(entry.file_name()).display().to_string(),
            "kind": if metadata.file_type().is_symlink() { "symlink" } else if metadata.is_dir() { "directory" } else { "file" },
            "size": metadata.len()
        }));
    }
    Ok(json!({
        "path": resolved.display().to_string(),
        "entries": entries,
        "truncated": truncated
    }))
}

/// Maximum file content accepted by local_file_write/edit. Larger
/// blobs need a dedicated chunked protocol and must fail closed here.
const MAX_WRITE_BYTES: usize = 64 * 1024;

pub(super) fn execute_file_write(
    arguments: &Value,
    workspace_root: Option<&str>,
    _allowed_roots: Option<&[String]>,
    control: &ExecutionControl,
) -> Result<Value, ToolError> {
    let path = required_string(arguments, "path").map_err(ToolError::execution_failed)?;
    let content = required_file_text(arguments, "content")?;
    control.remaining_execution_budget().map_err(ToolError::execution_failed)?;
    if content.len() > MAX_WRITE_BYTES {
        return Err(ToolError::execution_failed(format!(
            "file content exceeds {MAX_WRITE_BYTES} bytes; chunked writes are not supported"
        )));
    }
    let base = workspace_base(workspace_root).map_err(ToolError::execution_failed)?;
    let target = WorkspaceFile::prepare(&base, &path, true)?;
    let before_bytes = target.previous_bytes()?;
    let before_text = before_bytes
        .as_deref()
        .and_then(|bytes| std::str::from_utf8(bytes).ok());
    let before_hash = before_bytes
        .as_ref()
        .map(|bytes| hex::encode(Sha256::digest(bytes)));
    let before_size = before_bytes.as_ref().map(Vec::len);
    let created = before_bytes.is_none();
    let deadline = control.execution_deadline().map_err(ToolError::execution_failed)?;
    let (unified_diff, diff_truncated, diff_stats) = match (created, before_text) {
        (_, Some(before)) => bounded_unified_diff(before, content, &path, deadline)
            .map_err(ToolError::execution_failed)?,
        (true, None) => bounded_unified_diff("", content, &path, deadline)
            .map_err(ToolError::execution_failed)?,
        // An unreadable text predecessor still has a digest. Treating it as
        // an empty file would turn an overwrite into a fabricated diff.
        (false, None) => (String::new(), false, None),
    };
    let resolved = target.locator();
    let name = resolved
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or_else(|| ToolError::execution_failed("written file name is not valid UTF-8"))?;
    let mut artifacts = Vec::new();
    if let Some(bytes) = &before_bytes {
        artifacts.push(
            control
                .retain_resource(
                    name,
                    "text/plain",
                    crate::model::agent::ToolArtifactRole::Before,
                    bytes,
                )
                .map_err(ToolError::execution_failed)?,
        );
    }
    if control.cancelled.load(std::sync::atomic::Ordering::Acquire) {
        return Err(ToolError::execution_failed(
            "CLIENT_CAPABILITY_EXECUTION_CANCELLED",
        ));
    }
    control.remaining_execution_budget().map_err(ToolError::execution_failed)?;
    target.replace(content.as_bytes())?;
    let mut after_artifact = control
        .retain_resource(
            name,
            "text/plain",
            crate::model::agent::ToolArtifactRole::After,
            content.as_bytes(),
        )
        .map_err(ToolError::execution_failed)?;
    let after_size = content.len();
    let after_hash = hash_string(content);
    let change_type = if created { "created" } else { "modified" };
    after_artifact["change_type"] = json!(change_type);
    after_artifact["before_sha256"] = json!(before_hash);
    after_artifact["before_size"] = json!(before_size);
    after_artifact["unified_diff"] = json!(unified_diff);
    after_artifact["diff_truncated"] = json!(diff_truncated);
    after_artifact["diff_stats"] = json!(diff_stats);
    artifacts.push(after_artifact);
    Ok(json!({
        "path": resolved.display().to_string(),
        "before_hash": before_hash,
        "before_size": before_size,
        "after_hash": after_hash,
        "after_size": after_size,
        "created": created,
        "change_type": change_type,
        "unified_diff": unified_diff,
        "diff_truncated": diff_truncated,
        "diff_stats": diff_stats,
        "artifacts": artifacts,
    }))
}

pub(super) fn execute_file_edit(
    arguments: &Value,
    workspace_root: Option<&str>,
    _allowed_roots: Option<&[String]>,
    control: &ExecutionControl,
) -> Result<Value, ToolError> {
    let path = required_string(arguments, "path").map_err(ToolError::execution_failed)?;
    let old_string = required_file_text(arguments, "old_string")?;
    let new_string = required_file_text(arguments, "new_string")?;
    control.remaining_execution_budget().map_err(ToolError::execution_failed)?;
    if old_string.is_empty() {
        return Err(ToolError::execution_failed(
            "old_string must not be empty; use local_file_write to create files",
        ));
    }
    if old_string.len() > MAX_WRITE_BYTES || new_string.len() > MAX_WRITE_BYTES {
        return Err(ToolError::execution_failed(format!(
            "edit payload exceeds {MAX_WRITE_BYTES} bytes"
        )));
    }
    let base = workspace_base(workspace_root).map_err(ToolError::execution_failed)?;
    let target = WorkspaceFile::prepare(&base, &path, false)?;
    let before_bytes = target.previous_bytes()?.ok_or_else(|| {
        ToolError::execution_failed(format!(
            "file '{path}' does not exist; use local_file_write to create it"
        ))
    })?;
    let before = std::str::from_utf8(&before_bytes).map_err(|_| {
        ToolError::execution_failed(format!(
            "file '{path}' is not UTF-8; use a binary file tool"
        ))
    })?;
    let matches = before.matches(old_string).count();
    if matches == 0 {
        return Err(ToolError::execution_failed("old_string not found in file"));
    }
    if matches > 1 {
        return Err(ToolError::execution_failed(
            "old_string must match exactly once",
        ));
    }
    if before.len() - old_string.len() + new_string.len() > MAX_WRITE_BYTES {
        return Err(ToolError::execution_failed(format!(
            "resulting file would exceed {MAX_WRITE_BYTES} bytes"
        )));
    }
    let after = before.replacen(old_string, new_string, 1);
    let (unified_diff, diff_truncated, diff_stats) = bounded_unified_diff(
        before, &after, &path, control.execution_deadline().map_err(ToolError::execution_failed)?,
    ).map_err(ToolError::execution_failed)?;
    let resolved = target.locator();
    let name = resolved
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or_else(|| ToolError::execution_failed("edited file name is not valid UTF-8"))?;
    let before_artifact = control
        .retain_resource(
            name,
            "text/plain",
            crate::model::agent::ToolArtifactRole::Before,
            &before_bytes,
        )
        .map_err(ToolError::execution_failed)?;
    if control.cancelled.load(std::sync::atomic::Ordering::Acquire) {
        return Err(ToolError::execution_failed(
            "CLIENT_CAPABILITY_EXECUTION_CANCELLED",
        ));
    }
    control.remaining_execution_budget().map_err(ToolError::execution_failed)?;
    target.replace(after.as_bytes())?;
    let mut after_artifact = control
        .retain_resource(
            name,
            "text/plain",
            crate::model::agent::ToolArtifactRole::After,
            after.as_bytes(),
        )
        .map_err(ToolError::execution_failed)?;
    let before_hash = hash_string(before);
    let after_hash = hash_string(&after);
    after_artifact["change_type"] = json!("modified");
    after_artifact["before_sha256"] = json!(before_hash);
    after_artifact["before_size"] = json!(before.len());
    after_artifact["unified_diff"] = json!(unified_diff);
    after_artifact["diff_truncated"] = json!(diff_truncated);
    after_artifact["diff_stats"] = json!(diff_stats);
    Ok(json!({
        "path": resolved.display().to_string(),
        "before_hash": before_hash,
        "before_size": before.len(),
        "after_hash": after_hash,
        "after_size": after.len(),
        "created": false,
        "change_type": "modified",
        "unified_diff": unified_diff,
        "diff_truncated": diff_truncated,
        "diff_stats": diff_stats,
        "artifacts": [before_artifact, after_artifact],
    }))
}

fn hash_string(value: &str) -> String {
    hex::encode(Sha256::digest(value.as_bytes()))
}
