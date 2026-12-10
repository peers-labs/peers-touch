use super::file_diff::bounded_unified_diff;
use client_capability_core::control::ExecutionControl;
use super::workspace_file::WorkspaceFile;
use super::workspace_path::workspace_base;
use super::{required_file_text, required_string, ToolError};
use crate::model::agent::ToolArtifactRole;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::sync::atomic::Ordering;

const MAX_FILES: usize = 20;
const MAX_FILE_BYTES: usize = 64 * 1024;

struct PreparedFile {
    name: String,
    target: WorkspaceFile,
    before: Option<Vec<u8>>,
    after: Vec<u8>,
    result: Value,
    before_artifact: Option<Value>,
}

pub(super) fn execute(
    arguments: &Value,
    workspace_root: Option<&str>,
    control: &ExecutionControl,
) -> Result<Value, ToolError> {
    control.remaining_execution_budget().map_err(ToolError::execution_failed)?;
    let members = arguments
        .get("files")
        .and_then(Value::as_array)
        .filter(|files| !files.is_empty() && files.len() <= MAX_FILES)
        .ok_or_else(|| ToolError::execution_failed("files must contain 1 to 20 patch members"))?;
    let root = workspace_base(workspace_root).map_err(ToolError::execution_failed)?;
    let mut seen = HashSet::new();
    let mut files = Vec::new();
    // No workspace write or parent creation occurs until all bases validate.
    for member in members {
        let path = required_string(member, "path").map_err(ToolError::execution_failed)?;
        let target = WorkspaceFile::prepare(&root, &path, false)?;
        let name = target
            .locator()
            .file_name()
            .and_then(|value| value.to_str())
            .ok_or_else(|| ToolError::execution_failed("patched file name is not valid UTF-8"))?
            .to_string();
        if !seen.insert(target.locator().to_path_buf()) {
            return Err(ToolError::execution_failed(format!(
                "duplicate patch target: {path}"
            )));
        }
        let before = target.bounded_bytes(MAX_FILE_BYTES)?;
        let expected = member.get("before_sha256").ok_or_else(|| {
            ToolError::execution_failed("before_sha256 is required; null means create")
        })?;
        let hash = before
            .as_ref()
            .map(|bytes| hex::encode(Sha256::digest(bytes)));
        if *expected != json!(hash) {
            return Err(ToolError::execution_failed(format!(
                "patch base conflict: {path}"
            )));
        }
        let original = before
            .as_deref()
            .map(std::str::from_utf8)
            .transpose()
            .map_err(|_| ToolError::execution_failed(format!("patch target is not UTF-8: {path}")))?
            .unwrap_or("");
        let has_content = member.get("content").is_some();
        let has_edits = member.get("edits").is_some();
        if has_content == has_edits {
            return Err(ToolError::execution_failed(
                "specify exactly one of content or edits",
            ));
        }
        let after = if has_content {
            required_file_text(member, "content")?.to_string()
        } else {
            if before.is_none() {
                return Err(ToolError::execution_failed(
                    "edits require an existing file",
                ));
            }
            let edits = member["edits"]
                .as_array()
                .filter(|edits| !edits.is_empty() && edits.len() <= 100)
                .ok_or_else(|| {
                    ToolError::execution_failed("edits must contain 1 to 100 replacements")
                })?;
            let mut spans = Vec::new();
            for edit in edits {
                let old = required_file_text(edit, "old_string")?;
                let new = required_file_text(edit, "new_string")?;
                let positions = original
                    .match_indices(old)
                    .map(|(start, _)| start)
                    .collect::<Vec<_>>();
                if old.is_empty() || positions.len() != 1 {
                    return Err(ToolError::execution_failed(format!(
                        "each old_string must occur exactly once in the original: {path}"
                    )));
                }
                spans.push((positions[0], positions[0] + old.len(), new));
            }
            spans.sort_by_key(|span| span.0);
            if spans.windows(2).any(|pair| pair[0].1 > pair[1].0) {
                return Err(ToolError::execution_failed(format!(
                    "overlapping patch edits: {path}"
                )));
            }
            let mut after = original.to_string();
            for (start, end, new) in spans.into_iter().rev() {
                after.replace_range(start..end, new);
                if after.len() > MAX_FILE_BYTES {
                    return Err(ToolError::execution_failed(
                        "patch result exceeds 65536 bytes",
                    ));
                }
            }
            after
        };
        if after.len() > MAX_FILE_BYTES {
            return Err(ToolError::execution_failed(
                "patch result exceeds 65536 bytes",
            ));
        }
        let (mut diff, mut truncated, stats) = bounded_unified_diff(
            original, &after, &path,
            control.execution_deadline().map_err(ToolError::execution_failed)?,
        ).map_err(ToolError::execution_failed)?;
        // Keep the aggregate receipt below the original 256KiB boundary.
        if diff.len() > 2048 {
            let mut end = 2048;
            while !diff.is_char_boundary(end) {
                end -= 1;
            }
            diff.truncate(end);
            truncated = true;
        }
        let result = json!({
            "path": path, "status": "pending", "before_hash": hash,
            "before_size": before.as_ref().map(Vec::len),
            "after_hash": hex::encode(Sha256::digest(after.as_bytes())),
            "after_size": after.len(), "created": before.is_none(),
            "change_type": if before.is_none() { "created" } else { "modified" },
            "unified_diff": diff, "diff_truncated": truncated, "diff_stats": stats,
        });
        files.push(PreparedFile {
            name,
            target,
            before,
            after: after.into_bytes(),
            result,
            before_artifact: None,
        });
    }
    for file in &mut files {
        file.target.validate_original(file.before.as_deref())?;
        if let Some(bytes) = &file.before {
            file.before_artifact = Some(
                control
                    .retain_resource(&file.name, "text/plain", ToolArtifactRole::Before, bytes)
                    .map_err(ToolError::execution_failed)?,
            );
        }
    }
    let mut artifacts = Vec::new();
    let mut failure = None;
    for file in &mut files {
        if let Some(artifact) = file.before_artifact.take() {
            artifacts.push(artifact);
        }
        if failure.is_some() {
            file.result["status"] = json!("not_applied");
            continue;
        }
        let applied = (|| {
            if control.cancelled.load(Ordering::Acquire) {
                return Err(ToolError::execution_failed(
                    "CLIENT_CAPABILITY_EXECUTION_CANCELLED",
                ));
            }
            file.target.validate_original(file.before.as_deref())?;
            control.remaining_execution_budget().map_err(ToolError::execution_failed)?;
            file.target.replace(&file.after)?;
            file.result["status"] = json!("applied");
            let mut artifact = control
                .retain_resource(
                    &file.name,
                    "text/plain",
                    ToolArtifactRole::After,
                    &file.after,
                )
                .map_err(ToolError::execution_failed)?;
            for (key, source) in [
                ("change_type", "change_type"),
                ("before_sha256", "before_hash"),
                ("before_size", "before_size"),
                ("unified_diff", "unified_diff"),
                ("diff_truncated", "diff_truncated"),
                ("diff_stats", "diff_stats"),
            ] {
                artifact[key] = file.result[source].clone();
            }
            artifacts.push(artifact);
            Ok::<(), ToolError>(())
        })();
        if let Err(error) = applied {
            if file.result["status"] != "applied" {
                file.result["status"] = json!("failed");
            }
            file.result["error"] = json!(error.message);
            failure = Some(error.message);
        }
    }
    Ok(json!({
        "ok": failure.is_none(), "atomic": false, "error": failure,
        "files": files.into_iter().map(|file| file.result).collect::<Vec<_>>(),
        "artifacts": artifacts,
    }))
}
