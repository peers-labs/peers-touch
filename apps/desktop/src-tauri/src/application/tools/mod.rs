use crate::application::plugins;
use crate::contracts::StubPayload;
use crate::error::{AppResult, ErrorCode};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub(crate) mod shell_process;
mod workspace_file;
use shell_process::{spawn_shell, ExecutionControl};
use workspace_file::WorkspaceFile;
pub(crate) mod result_failure;
mod file_diff;
use file_diff::bounded_unified_diff;

/// Typed device execution failure codes surfaced verbatim through the
/// capability receipt error_code. Keep in sync with
/// ClientCapabilityReceiptErrorCode in model/domain/agent/agent.proto.
pub(crate) const ERR_PATH_OUTSIDE_ROOT: &str = "CLIENT_CAPABILITY_PATH_OUTSIDE_ROOT";
pub(crate) const ERR_COMMAND_NOT_ALLOWED: &str = "CLIENT_CAPABILITY_COMMAND_NOT_ALLOWED";
pub(crate) const ERR_COMMAND_TIMEOUT: &str = "CLIENT_CAPABILITY_COMMAND_TIMEOUT";
pub(crate) const ERR_EXECUTION_FAILED: &str = "CLIENT_CAPABILITY_EXECUTION_FAILED";

#[derive(Debug)]
pub(crate) struct ToolError {
    pub(crate) code: &'static str,
    pub(crate) message: String,
}

impl ToolError {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    pub(crate) fn execution_failed(message: impl Into<String>) -> Self {
        Self::new(ERR_EXECUTION_FAILED, message)
    }

    fn outside_root(message: impl Into<String>) -> Self {
        Self::new(ERR_PATH_OUTSIDE_ROOT, message)
    }

    fn command_not_allowed(message: impl Into<String>) -> Self {
        Self::new(ERR_COMMAND_NOT_ALLOWED, message)
    }
}

impl std::fmt::Display for ToolError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.message)
    }
}

/// One-shot commands are bounded: wall time and per-stream output. The
/// bounds are deliberately tight for the local allowlist (build/test probes).
const SHELL_TIMEOUT_MS: u64 = 60_000;
const SHELL_OUTPUT_CAP_BYTES: usize = 64 * 1024;
// Full Access runs real builds/tests: they legitimately run for minutes and
// produce large logs. The authorization is per-session and machine-local.
const FULL_ACCESS_SHELL_TIMEOUT_MS: u64 = 600_000;
const FULL_ACCESS_SHELL_OUTPUT_CAP_BYTES: usize = 1024 * 1024;

/// Machine-local shell authorization for one capability session. The device
/// user grants it explicitly (composer); neither Station nor the model can
/// raise it — it lives only in the desktop worker, never in a tool envelope.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum ShellMode {
    /// Hard command allowlist + write-subcommand denials + argv containment.
    #[default]
    Standard,
    /// Arbitrary executable argv (git commit/push, package installs, build
    /// tools), still spawned with cwd inside the granted workspace. Commands
    /// run via execvp-style Command (no shell), so argv is never a shell
    /// injection vector; the containment boundary is the working directory.
    FullAccess,
}

impl ShellMode {
    pub fn from_u8(value: u8) -> Self {
        match value {
            1 => ShellMode::FullAccess,
            _ => ShellMode::Standard,
        }
    }

    pub fn as_u8(self) -> u8 {
        match self {
            ShellMode::Standard => 0,
            ShellMode::FullAccess => 1,
        }
    }

    fn timeout_ms(self) -> u64 {
        match self {
            ShellMode::Standard => SHELL_TIMEOUT_MS,
            ShellMode::FullAccess => FULL_ACCESS_SHELL_TIMEOUT_MS,
        }
    }

    fn output_cap_bytes(self) -> usize {
        match self {
            ShellMode::Standard => SHELL_OUTPUT_CAP_BYTES,
            ShellMode::FullAccess => FULL_ACCESS_SHELL_OUTPUT_CAP_BYTES,
        }
    }
}

fn success_payload(command: &str, data: serde_json::Value) -> AppResult<StubPayload> {
    AppResult::success(StubPayload {
        command: command.to_string(),
        status: data.to_string(),
    })
}

fn invalid_argument(message: &str) -> AppResult<StubPayload> {
    AppResult::fail(ErrorCode::InvalidArgument, message, None)
}

pub fn tools_list_entries(actor_ptid: &str) -> Result<Vec<Value>, String> {
    let mut tools = builtin_tool_registry_entries();
    let _ = actor_ptid;
    if let Ok(mut plugin_tools) = plugins::plugin_tool_registry_entries() {
        tools.append(&mut plugin_tools);
    }
    Ok(tools)
}

pub fn tools_list(actor_ptid: &str) -> AppResult<StubPayload> {
    let mut tools = builtin_tool_registry_entries();
    let _ = actor_ptid;
    match plugins::plugin_tool_registry_entries() {
        Ok(mut plugin_tools) => tools.append(&mut plugin_tools),
        Err(error) => {
            tracing::error!(error = %error, "Failed to project plugin tools into tool registry");
            return AppResult::fail(
                ErrorCode::InternalError,
                format!("Failed to list plugin tools: {error}"),
                None,
            );
        }
    }
    success_payload("tools_list", json!({ "tools": tools }))
}

pub fn builtin_tool_registry_entries() -> Vec<Value> {
    vec![
        builtin_tool(
            "local_file_read",
            "filesystem",
            "Read a UTF-8 file from the approved local workspace.",
            "high",
            true,
            "desktop-rust",
            json!({
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "File path relative to the approved workspace"},
                    "max_bytes": {"type": "integer", "description": "Maximum bytes to read", "minimum": 1, "maximum": 200000}
                },
                "required": ["path"]
            }),
        ),
        builtin_tool(
            "local_workspace_list",
            "filesystem",
            "List files in a directory inside the approved local workspace.",
            "medium",
            true,
            "desktop-rust",
            json!({
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "Directory path relative to the approved workspace"},
                    "limit": {"type": "integer", "description": "Maximum entries", "minimum": 1, "maximum": 200}
                },
                "required": ["path"]
            }),
        ),
        builtin_tool(
            "local_clipboard_read",
            "clipboard",
            "Read plain text from the local clipboard.",
            "high",
            true,
            "desktop-rust",
            json!({"type": "object", "properties": {}}),
        ),
        builtin_tool(
            "local_clipboard_write",
            "clipboard",
            "Write plain text into the local clipboard.",
            "high",
            true,
            "desktop-rust",
            json!({
                "type": "object",
                "properties": {
                    "text": {"type": "string", "description": "Clipboard text to write", "maxLength": 200000}
                },
                "required": ["text"]
            }),
        ),
        builtin_tool(
            "local_shell_safe",
            "shell",
            "Run an allow-listed local workspace operation without arbitrary shell execution.",
            "high",
            true,
            "desktop-rust",
            json!({
                "type": "object",
                "properties": {
                    "operation": {"type": "string", "enum": ["pwd", "list_dir"]},
                    "path": {"type": "string", "description": "Directory path for list_dir"}
                },
                "required": ["operation"]
            }),
        ),
        builtin_tool(
            "local_file_write",
            "filesystem",
            "Create or overwrite a UTF-8 file, including missing parent directories, inside the approved workspace after user approval.",
            "high",
            true,
            "desktop-rust",
            json!({
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "File path relative to the approved workspace"},
                    "content": {"type": "string", "description": "Complete UTF-8 file content"}
                },
                "required": ["path", "content"]
            }),
        ),
        builtin_tool(
            "local_file_edit",
            "filesystem",
            "Apply one exact text replacement inside an existing workspace file after user approval.",
            "high",
            true,
            "desktop-rust",
            json!({
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "File path relative to the approved workspace"},
                    "old_string": {"type": "string", "description": "Exact text to replace; must occur exactly once"},
                    "new_string": {"type": "string", "description": "Replacement text"}
                },
                "required": ["path", "old_string", "new_string"]
            }),
        ),
        builtin_tool(
            "local_shell_exec",
            "shell",
            "Run an allow-listed read-only or build command inside the approved workspace after user approval.",
            "high",
            true,
            "desktop-rust",
            json!({
                "type": "object",
                "properties": {
                    "command": {
                        "type": "string",
                        "enum": ["find", "grep", "rg", "cat", "ls", "make", "pnpm", "npm", "go", "cargo", "git"]
                    },
                    "args": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "Arguments; write flags and shell metacharacters are rejected"
                    }
                },
                "required": ["command"]
            }),
        ),
        builtin_tool(
            "memory_search",
            "memory",
            "Search Station-backed Agent memory.",
            "low",
            false,
            "station",
            json!({
                "type": "object",
                "properties": {
                    "query": {"type": "string"},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 20}
                },
                "required": ["query"]
            }),
        ),
        builtin_tool(
            "station_search",
            "search",
            "Search through the Station-backed search provider.",
            "medium",
            false,
            "station",
            json!({
                "type": "object",
                "properties": {
                    "query": {"type": "string"},
                    "source": {"type": "string"},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 20}
                },
                "required": ["query"]
            }),
        ),
    ]
}

fn builtin_tool(
    name: &str,
    category: &str,
    description: &str,
    risk_level: &str,
    needs_approval: bool,
    execution_owner: &str,
    schema: Value,
) -> Value {
    json!({
        "name": name,
        "displayName": name,
        "description": description,
        "category": category,
        "enabled": true,
        "needs_approval": needs_approval,
        "riskLevel": risk_level,
        "executionOwner": execution_owner,
        "source": "builtin",
        "executable": execution_owner == "desktop-rust",
        "schema": schema
    })
}

pub fn execute_builtin_local_tool(
    tool_name: &str,
    arguments: Value,
    workspace_root: Option<&str>,
    allowed_roots: Option<&[String]>,
    call_id: Option<&str>,
    shell_mode: ShellMode,
) -> Result<Value, ToolError> {
    execute_builtin_local_tool_with_control(
        tool_name,
        arguments,
        workspace_root,
        allowed_roots,
        call_id,
        shell_mode,
        None,
    )
}

pub(crate) fn execute_builtin_local_tool_with_control(
    tool_name: &str,
    arguments: Value,
    workspace_root: Option<&str>,
    allowed_roots: Option<&[String]>,
    call_id: Option<&str>,
    shell_mode: ShellMode,
    control: Option<std::sync::Arc<ExecutionControl>>,
) -> Result<Value, ToolError> {
    let started = Instant::now();
    let output = match tool_name {
        "local_file_read" => execute_file_read(&arguments, workspace_root, allowed_roots),
        "local_workspace_list" => execute_workspace_list(&arguments, workspace_root, allowed_roots),
        "local_clipboard_read" => execute_clipboard_read(),
        "local_clipboard_write" => execute_clipboard_write(&arguments),
        "local_shell_safe" => execute_shell_safe(&arguments, workspace_root, allowed_roots),
        "local_file_write" => execute_file_write(
            &arguments, workspace_root, allowed_roots,
            control.as_deref().ok_or_else(|| ToolError::execution_failed("CLIENT_TOOL_RESOURCE_CAPTURE_REQUIRED"))?,
        ),
        "local_file_edit" => execute_file_edit(
            &arguments, workspace_root, allowed_roots,
            control.as_deref().ok_or_else(|| ToolError::execution_failed("CLIENT_TOOL_RESOURCE_CAPTURE_REQUIRED"))?,
        ),
        "local_shell_exec" => execute_shell_command(
            &arguments,
            workspace_root,
            allowed_roots,
            shell_mode,
            control,
        ),
        other => Err(ToolError::execution_failed(format!(
            "unsupported builtin local tool: {other}"
        ))),
    }?;
    let mut result = json!({
        "ok": true,
        "toolName": tool_name,
        "callId": call_id.unwrap_or_default(),
        "arguments": arguments,
        "durationMs": started.elapsed().as_millis() as u64,
        "output": output,
        "audit": {
            "source": "builtin",
            "toolName": tool_name,
            "executionOwner": "desktop-rust",
            "approvalRequired": shell_mode == ShellMode::Standard,
            "shellAccess": if shell_mode == ShellMode::FullAccess { "full" } else { "standard" },
            "executedAt": now_rfc3339()
        }
    });
    if tool_name == "local_shell_exec" && (
        result["output"]["exit_code"] != 0
        || result["output"]["timed_out"] == true
        || result["output"]["cancelled"] == true
        || result["output"]["cleanup_confirmed"] != true
    ) {
        let output = &result["output"];
        let reason = output["failure_reason"]
            .as_str()
            .unwrap_or("command failed");
        let error = ToolError::new(
            if output["timed_out"] == true {
                ERR_COMMAND_TIMEOUT
            } else {
                ERR_EXECUTION_FAILED
            },
            reason,
        );
        result["ok"] = Value::Bool(false);
        result["failure"] =
            result_failure::builtin_failure_result(tool_name, call_id.unwrap_or_default(), &error)
                ["failure"]
                .clone();
    }
    Ok(result)
}

fn execute_file_read(
    arguments: &Value,
    workspace_root: Option<&str>,
    allowed_roots: Option<&[String]>,
) -> Result<Value, ToolError> {
    let path = required_string(arguments, "path").map_err(ToolError::execution_failed)?;
    let max_bytes = arguments
        .get("max_bytes")
        .and_then(Value::as_u64)
        .unwrap_or(64 * 1024)
        .min(200_000) as usize;
    let resolved = resolve_guarded_path(workspace_root, allowed_roots, &path)?;
    // A missing file is a normal probe during create-and-edit workflows:
    // return a soft error in the tool result so the model can react instead
    // of aborting the whole turn.
    if !resolved.is_file() {
        return Ok(json!({
            "path": resolved.display().to_string(),
            "exists": false,
            "error": "file not found",
        }));
    }
    let bytes = fs::read(&resolved)
        .map_err(|error| ToolError::execution_failed(format!("failed to read file: {error}")))?;
    let truncated = bytes.len() > max_bytes;
    let slice = &bytes[..bytes.len().min(max_bytes)];
    let content = String::from_utf8_lossy(slice).to_string();
    Ok(json!({
        "path": resolved.display().to_string(),
        "content": content,
        "truncated": truncated,
        "bytesRead": slice.len()
    }))
}

fn execute_workspace_list(
    arguments: &Value,
    workspace_root: Option<&str>,
    allowed_roots: Option<&[String]>,
) -> Result<Value, ToolError> {
    let path = optional_string(arguments, "path").unwrap_or_else(|| ".".to_string());
    let limit = arguments
        .get("limit")
        .and_then(Value::as_u64)
        .unwrap_or(100)
        .min(200) as usize;
    let resolved = resolve_guarded_path(workspace_root, allowed_roots, &path)?;
    if !resolved.is_dir() {
        return Err(ToolError::execution_failed(format!(
            "path is not a directory: {}",
            resolved.display()
        )));
    }
    let mut entries = Vec::new();
    for entry in fs::read_dir(&resolved).map_err(|error| {
        ToolError::execution_failed(format!("failed to list directory: {error}"))
    })? {
        if entries.len() >= limit {
            break;
        }
        let entry = entry.map_err(|error| {
            ToolError::execution_failed(format!("failed to read directory entry: {error}"))
        })?;
        let metadata = entry.metadata().map_err(|error| {
            ToolError::execution_failed(format!("failed to read entry metadata: {error}"))
        })?;
        entries.push(json!({
            "name": entry.file_name().to_string_lossy(),
            "path": entry.path().display().to_string(),
            "kind": if metadata.is_dir() { "directory" } else { "file" },
            "size": metadata.len()
        }));
    }
    Ok(json!({
        "path": resolved.display().to_string(),
        "entries": entries
    }))
}

fn execute_clipboard_read() -> Result<Value, ToolError> {
    let mut clipboard = arboard::Clipboard::new().map_err(|error| {
        ToolError::execution_failed(format!("native clipboard is unavailable: {error}"))
    })?;
    let text = clipboard.get_text().map_err(|error| {
        ToolError::execution_failed(format!("native clipboard read failed: {error}"))
    })?;
    Ok(json!({ "text": text }))
}

fn execute_clipboard_write(arguments: &Value) -> Result<Value, ToolError> {
    let text = required_string(arguments, "text").map_err(ToolError::execution_failed)?;
    let mut clipboard = arboard::Clipboard::new().map_err(|error| {
        ToolError::execution_failed(format!("native clipboard is unavailable: {error}"))
    })?;
    clipboard.set_text(text.clone()).map_err(|error| {
        ToolError::execution_failed(format!("native clipboard write failed: {error}"))
    })?;
    Ok(json!({ "written": true, "bytes": text.len() }))
}

fn execute_shell_safe(
    arguments: &Value,
    workspace_root: Option<&str>,
    allowed_roots: Option<&[String]>,
) -> Result<Value, ToolError> {
    let operation = required_string(arguments, "operation").map_err(ToolError::execution_failed)?;
    match operation.as_str() {
        "pwd" => Ok(json!({
            "workspace": workspace_base(workspace_root)
                .map_err(ToolError::execution_failed)?
                .display()
                .to_string()
        })),
        "list_dir" => execute_workspace_list(arguments, workspace_root, allowed_roots),
        other => Err(ToolError::command_not_allowed(format!(
            "unsupported safe shell operation: {other}"
        ))),
    }
}

/// Maximum file content accepted by local_file_write/edit. Larger
/// blobs need a dedicated chunked protocol and must fail closed here.
const MAX_WRITE_BYTES: usize = 64 * 1024;

fn execute_file_write(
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
    let resolved = target.locator();
    let name = resolved.file_name().and_then(|value| value.to_str())
        .ok_or_else(|| ToolError::execution_failed("written file name is not valid UTF-8"))?;
    let deadline = control.execution_deadline().map_err(ToolError::execution_failed)?;
    let (unified_diff, diff_truncated, diff_stats) = match (created, before_text) {
        (_, Some(before)) => bounded_unified_diff(before, content, &path, deadline)
            .map_err(ToolError::execution_failed)?,
        (true, None) => bounded_unified_diff("", content, &path, deadline)
            .map_err(ToolError::execution_failed)?,
        // Preserve the binary predecessor without inventing text changes.
        (false, None) => (String::new(), false, None),
    };
    let mut artifacts = Vec::new();
    if let Some(bytes) = &before_bytes {
        artifacts.push(control.retain_resource(
            name, "text/plain", crate::model::agent::ToolArtifactRole::Before, bytes,
        ).map_err(ToolError::execution_failed)?);
    }
    if control.cancelled.load(std::sync::atomic::Ordering::Acquire) {
        return Err(ToolError::execution_failed("CLIENT_CAPABILITY_EXECUTION_CANCELLED"));
    }
    control.remaining_execution_budget().map_err(ToolError::execution_failed)?;
    target.replace(content.as_bytes())?;
    let mut after_artifact = control.retain_resource(
        name, "text/plain", crate::model::agent::ToolArtifactRole::After, content.as_bytes(),
    ).map_err(ToolError::execution_failed)?;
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

fn execute_file_edit(
    arguments: &Value,
    workspace_root: Option<&str>,
    _allowed_roots: Option<&[String]>,
    control: &ExecutionControl,
) -> Result<Value, ToolError> {
    let path = required_string(arguments, "path").map_err(ToolError::execution_failed)?;
    control.remaining_execution_budget().map_err(ToolError::execution_failed)?;
    let old_string = required_file_text(arguments, "old_string")?;
    let new_string = required_file_text(arguments, "new_string")?;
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
    let resolved = target.locator();
    let name = resolved
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or_else(|| ToolError::execution_failed("edited file name is not valid UTF-8"))?;
    let (unified_diff, diff_truncated, diff_stats) = bounded_unified_diff(
        before, &after, &path, control.execution_deadline().map_err(ToolError::execution_failed)?,
    ).map_err(ToolError::execution_failed)?;
    let before_artifact = control.retain_resource(
        name, "text/plain", crate::model::agent::ToolArtifactRole::Before, &before_bytes,
    ).map_err(ToolError::execution_failed)?;
    if control.cancelled.load(std::sync::atomic::Ordering::Acquire) {
        return Err(ToolError::execution_failed("CLIENT_CAPABILITY_EXECUTION_CANCELLED"));
    }
    control.remaining_execution_budget().map_err(ToolError::execution_failed)?;
    target.replace(after.as_bytes())?;
    let mut after_artifact = control.retain_resource(
        name, "text/plain", crate::model::agent::ToolArtifactRole::After, after.as_bytes(),
    ).map_err(ToolError::execution_failed)?;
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

/// Allowed top-level shell commands (executed without a shell).
fn is_allowlisted_shell_command(command: &str) -> bool {
    matches!(
        command,
        "find" | "grep" | "rg" | "cat" | "ls" | "make" | "pnpm" | "npm" | "go" | "cargo" | "git"
    )
}

/// Write/mutate subcommands rejected per top-level command. Commands
/// absent from this map accept any non-flag argument (read-only tools).
fn forbidden_shell_subcommands(command: &str) -> Option<&'static [&'static str]> {
    Some(match command {
        "pnpm" => &[
            "install", "i", "add", "update", "remove", "rm", "publish", "dlx", "create",
        ],
        "npm" => &[
            "install",
            "i",
            "ci",
            "update",
            "uninstall",
            "publish",
            "create",
        ],
        "go" => &["get", "install", "mod", "env", "generate", "clean", "work"],
        "cargo" => &["install", "publish", "new", "init", "remove", "clean"],
        "git" => &[
            "push",
            "commit",
            "merge",
            "rebase",
            "reset",
            "checkout",
            "switch",
            "stash",
            "clean",
            "apply",
            "cherry-pick",
            "revert",
            "tag",
        ],
        _ => return None,
    })
}

fn shell_raw_args(arguments: &Value) -> Vec<String> {
    arguments
        .get("args")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .map(|value| value.as_str().unwrap_or_default().to_string())
                .collect()
        })
        .unwrap_or_default()
}

fn execute_shell_command(
    arguments: &Value,
    workspace_root: Option<&str>,
    _allowed_roots: Option<&[String]>,
    shell_mode: ShellMode,
    control: Option<std::sync::Arc<ExecutionControl>>,
) -> Result<Value, ToolError> {
    let command = required_string(arguments, "command").map_err(ToolError::execution_failed)?;
    let cwd = workspace_base(workspace_root).map_err(ToolError::execution_failed)?;
    if shell_mode == ShellMode::FullAccess {
        if command.trim().is_empty() {
            return Err(ToolError::command_not_allowed("empty shell command"));
        }
        let full_args = shell_raw_args(arguments);
        if full_args.iter().any(|arg| arg.trim().is_empty()) {
            return Err(ToolError::command_not_allowed("empty shell argument"));
        }
        let timeout_ms = arguments
            .get("timeout_ms")
            .and_then(Value::as_u64)
            .unwrap_or(FULL_ACCESS_SHELL_TIMEOUT_MS)
            .min(FULL_ACCESS_SHELL_TIMEOUT_MS);
        return spawn_shell(&command, &full_args, &cwd, shell_mode, timeout_ms, control);
    }
    if !is_allowlisted_shell_command(&command) {
        return Err(ToolError::command_not_allowed(format!(
            "command '{command}' is not in the shell allowlist"
        )));
    }
    let disallowed = forbidden_shell_subcommands(&command).unwrap_or(&[]);
    // Path-reading commands and package managers must not reach outside
    // the workspace through absolute paths or parent traversal.
    let path_bearing = matches!(
        command.as_str(),
        "find" | "grep" | "rg" | "cat" | "ls" | "make"
    );
    // find can execute or mutate through these flags.
    let forbidden_flags = ["-exec", "-execdir", "-ok", "-delete", "-fls", "-fprint"];
    let raw_args = shell_raw_args(arguments);
    for arg in &raw_args {
        if arg.trim().is_empty() {
            return Err(ToolError::command_not_allowed("empty shell argument"));
        }
        if arg.contains(';')
            || arg.contains('|')
            || arg.contains('&')
            || arg.contains('`')
            || arg.contains('$')
            || arg.contains('>')
            || arg.contains('<')
            || arg.contains('\n')
            || arg.contains('\r')
        {
            return Err(ToolError::command_not_allowed(format!(
                "shell metacharacters are not allowed in argument: {arg}"
            )));
        }
        if forbidden_flags
            .iter()
            .any(|flag| arg == *flag || arg.starts_with(&format!("{flag}=")))
        {
            return Err(ToolError::command_not_allowed(format!(
                "flag is not allowed for {command}: {arg}"
            )));
        }
        if path_bearing && !arg.starts_with('-') && (arg.starts_with('/') || arg.contains("..")) {
            return Err(ToolError::outside_root(format!(
                "{command} arguments must stay inside the workspace: {arg}"
            )));
        }
    }
    // For commands with subcommands, the first non-flag argument must be
    // outside the forbidden (write) set. Make recipes are arbitrary, so
    // make additionally accepts only a small safe target allowlist.
    const SAFE_MAKE_TARGETS: &[&str] = &["test", "check", "lint", "build", "fmt", "help", "tidy"];
    let subcommand = raw_args
        .iter()
        .find(|arg| !arg.starts_with('-'))
        .map(String::as_str);
    if let Some(sub) = subcommand {
        if command == "make" && !SAFE_MAKE_TARGETS.contains(&sub) {
            return Err(ToolError::command_not_allowed(format!(
                "make target '{sub}' is not in the safe target allowlist"
            )));
        }
        if disallowed.iter().any(|forbidden| *forbidden == sub) {
            return Err(ToolError::command_not_allowed(format!(
                "'{command} {sub}' performs writes and is not allowed"
            )));
        }
    }
    let timeout_ms = arguments
        .get("timeout_ms")
        .and_then(Value::as_u64)
        .unwrap_or(SHELL_TIMEOUT_MS)
        .min(SHELL_TIMEOUT_MS);
    spawn_shell(
        &command,
        &raw_args,
        &cwd,
        ShellMode::Standard,
        timeout_ms,
        control,
    )
}

fn required_string(arguments: &Value, key: &str) -> Result<String, String> {
    optional_string(arguments, key).ok_or_else(|| format!("{key} is required"))
}

// Unlike identifiers, file content and edit operands are byte-sensitive.
fn required_file_text<'a>(arguments: &'a Value, key: &str) -> Result<&'a str, ToolError> {
    arguments
        .get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| ToolError::execution_failed(format!("{key} must be a string")))
}

fn optional_string(arguments: &Value, key: &str) -> Option<String> {
    arguments
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

fn resolve_guarded_path(
    workspace_root: Option<&str>,
    allowed_roots: Option<&[String]>,
    path: &str,
) -> Result<PathBuf, ToolError> {
    let base = workspace_base(workspace_root).map_err(ToolError::execution_failed)?;
    let candidate = Path::new(path);
    let joined = if candidate.is_absolute() {
        candidate.to_path_buf()
    } else {
        base.join(candidate)
    };
    let normalized = joined
        .canonicalize()
        .map_err(|error| ToolError::execution_failed(format!("failed to resolve path: {error}")))?;
    let allowed = approved_roots(&base, allowed_roots).map_err(ToolError::execution_failed)?;
    if !allowed.iter().any(|root| normalized.starts_with(root)) {
        return Err(ToolError::outside_root(
            "path is outside the approved Agent access roots",
        ));
    }
    Ok(normalized)
}

fn approved_roots(base: &Path, allowed_roots: Option<&[String]>) -> Result<Vec<PathBuf>, String> {
    let mut roots = vec![base.to_path_buf()];
    if let Some(extra_roots) = allowed_roots {
        for raw in extra_roots {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                continue;
            }
            let root = Path::new(trimmed)
                .canonicalize()
                .map_err(|error| format!("failed to resolve allowed root '{trimmed}': {error}"))?;
            roots.push(root);
        }
    }
    roots.sort();
    roots.dedup();
    Ok(roots)
}

/// Resolve the working directory for a persistent terminal session (TW-D5):
/// it must live inside the granted workspace roots, defaulting to the
/// workspace root itself. Terminal sessions are not allowed to anchor an
/// interactive shell outside the approved roots.
pub(crate) fn resolve_terminal_cwd(
    workspace_root: Option<&str>,
    cwd: Option<&str>,
    allowed_roots: Option<&[String]>,
) -> Result<PathBuf, ToolError> {
    let base = workspace_base(workspace_root).map_err(ToolError::execution_failed)?;
    let target = match cwd.map(str::trim).filter(|value| !value.is_empty()) {
        Some(raw) => {
            let candidate = Path::new(raw);
            if candidate.is_absolute() {
                candidate.to_path_buf()
            } else {
                base.join(candidate)
            }
        }
        None => base.clone(),
    };
    let normalized = target
        .canonicalize()
        .map_err(|error| ToolError::execution_failed(format!("failed to resolve cwd: {error}")))?;
    let allowed = approved_roots(&base, allowed_roots).map_err(ToolError::execution_failed)?;
    if !allowed.iter().any(|root| normalized.starts_with(root)) {
        return Err(ToolError::outside_root(
            "terminal cwd is outside the approved Agent access roots",
        ));
    }
    Ok(normalized)
}

fn workspace_base(workspace_root: Option<&str>) -> Result<PathBuf, String> {
    let raw = workspace_root
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .ok_or_else(|| "workspace_root is required for local workspace tools".to_string())?;
    raw.canonicalize()
        .map_err(|error| format!("failed to resolve workspace root: {error}"))
}

fn now_rfc3339() -> String {
    let unix = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_else(|_| Duration::from_secs(0))
        .as_secs() as i64;
    let dt =
        time::OffsetDateTime::from_unix_timestamp(unix).unwrap_or(time::OffsetDateTime::UNIX_EPOCH);
    dt.format(&time::format_description::well_known::Rfc3339)
        .unwrap_or_else(|_| "1970-01-01T00:00:00Z".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    // Exercise dispatch through the same real resource capture as the worker.
    fn execute_builtin_with_test_capture(
        tool_name: &str, arguments: Value, workspace_root: Option<&str>,
        allowed_roots: Option<&[String]>, call_id: Option<&str>, shell_mode: ShellMode,
    ) -> Result<Value, ToolError> {
        use crate::application::desktop_executor_worker::resource_registry::{RegistryOutputCapture, ResourceRegistry};
        use crate::model::agent::{ToolArtifactRole, ToolArtifactSource};
        use std::sync::Arc;
        let storage = unique_temp_dir("agent-tools-capture");
        let registry = ResourceRegistry::open_test(&storage.join("registry.sqlite"), "ptid:test:one", "device").unwrap();
        let control = Arc::new(ExecutionControl::default());
        control.bind_execution_deadline(60_000, 0).unwrap();
        control.retain_output(Arc::new(RegistryOutputCapture::new(registry, ToolArtifactSource {
            conversation_id: "topic".into(), turn_id: "turn".into(), attempt_id: "attempt".into(),
            tool_call_id: call_id.unwrap_or("call").into(), device_id: "device".into(),
            capability_session_id: "session".into(), request_id: "request".into(), fencing_token: 7,
            role: ToolArtifactRole::Output as i32,
        }))).unwrap();
        let result = super::execute_builtin_local_tool_with_control(
            tool_name, arguments, workspace_root, allowed_roots, call_id, shell_mode, Some(control),
        );
        fs::remove_dir_all(storage).unwrap();
        result
    }

    #[test]
    fn builtin_registry_exposes_policy_metadata() {
        let tools = builtin_tool_registry_entries();
        let file_tool = tools
            .iter()
            .find(|tool| tool.get("name").and_then(Value::as_str) == Some("local_file_read"))
            .expect("local_file_read should be registered");
        assert_eq!(
            file_tool.get("source").and_then(Value::as_str),
            Some("builtin")
        );
        assert_eq!(
            file_tool.get("riskLevel").and_then(Value::as_str),
            Some("high")
        );
        assert_eq!(
            file_tool.get("executionOwner").and_then(Value::as_str),
            Some("desktop-rust")
        );
        assert_eq!(
            file_tool.get("needs_approval").and_then(Value::as_bool),
            Some(true)
        );
        assert!(file_tool.get("schema").is_some());

        let memory_tool = tools
            .iter()
            .find(|tool| tool.get("name").and_then(Value::as_str) == Some("memory_search"))
            .expect("memory_search should be registered");
        assert_eq!(
            memory_tool.get("executionOwner").and_then(Value::as_str),
            Some("station")
        );
        assert_eq!(
            memory_tool.get("needs_approval").and_then(Value::as_bool),
            Some(false)
        );
    }

    #[test]
    fn local_file_read_is_sandboxed_to_workspace() {
        let base = unique_temp_dir("agent-tools-sandbox");
        fs::create_dir_all(&base).expect("temp workspace should be created");
        fs::write(base.join("allowed.txt"), "allowed").expect("allowed file should be written");

        let result = execute_builtin_with_test_capture(
            "local_file_read",
            json!({"path": "allowed.txt"}),
            Some(base.to_str().expect("temp path should be utf8")),
            None,
            Some("call_1"),
            ShellMode::Standard,
        )
        .expect("workspace file should be readable");
        assert_eq!(result.get("ok").and_then(Value::as_bool), Some(true));
        assert_eq!(
            result
                .get("output")
                .and_then(|output| output.get("content"))
                .and_then(Value::as_str),
            Some("allowed")
        );

        let outside = base
            .parent()
            .expect("temp workspace should have parent")
            .join("outside-agent-tools.txt");
        fs::write(&outside, "outside").expect("outside file should be written");
        let denied = execute_builtin_with_test_capture(
            "local_file_read",
            json!({"path": outside.display().to_string()}),
            Some(base.to_str().expect("temp path should be utf8")),
            None,
            Some("call_2"),
            ShellMode::Standard,
        );
        let denial = denied.expect_err("outside file must be denied");
        assert_eq!(denial.code, ERR_PATH_OUTSIDE_ROOT);
        assert!(denial
            .message
            .contains("outside the approved Agent access roots"));

        let _ = fs::remove_file(outside);
        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn local_file_read_allows_configured_extra_root() {
        let base = unique_temp_dir("agent-tools-workspace");
        let extra = unique_temp_dir("agent-tools-extra");
        fs::create_dir_all(&base).expect("temp workspace should be created");
        fs::create_dir_all(&extra).expect("extra root should be created");
        fs::write(extra.join("shared.txt"), "shared").expect("extra file should be written");

        let result = execute_builtin_with_test_capture(
            "local_file_read",
            json!({"path": extra.join("shared.txt").display().to_string()}),
            Some(base.to_str().expect("temp path should be utf8")),
            Some(&[extra.to_string_lossy().to_string()]),
            Some("call_3"),
            ShellMode::Standard,
        )
        .expect("configured extra root should be readable");
        assert_eq!(
            result
                .get("output")
                .and_then(|output| output.get("content"))
                .and_then(Value::as_str),
            Some("shared")
        );

        let _ = fs::remove_dir_all(base);
        let _ = fs::remove_dir_all(extra);
    }

    #[test]
    fn public_mutation_entry_refuses_unbound_capture_without_writing() {
        let base = unique_temp_dir("agent-tools-no-capture");
        fs::create_dir_all(&base).unwrap();
        for (tool, arguments) in [
            ("local_file_write", json!({"path":"note.txt","content":"unexpected"})),
            ("local_file_edit", json!({"path":"note.txt","old_string":"old","new_string":"unexpected"})),
        ] {
            let error = super::execute_builtin_local_tool(
                tool, arguments, Some(base.to_str().unwrap()), Some(&[]),
                Some("unbound"), ShellMode::Standard,
            ).unwrap_err();
            assert_eq!(error.message, "CLIENT_TOOL_RESOURCE_CAPTURE_REQUIRED");
            assert!(!base.join("note.txt").exists());
        }
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn file_write_and_edit_stay_inside_workspace() {
        let base = unique_temp_dir("agent-tools-write");
        fs::create_dir_all(&base).expect("temp workspace");

        let write = execute_builtin_with_test_capture(
            "local_file_write",
            json!({"path": "docs/note.txt", "content": "hello world"}),
            Some(base.to_str().unwrap()),
            Some(&[]),
            Some("call_write"),
            ShellMode::Standard,
        )
        .expect("write inside workspace");
        assert_eq!(
            write
                .get("output")
                .and_then(|output| output.get("created"))
                .and_then(Value::as_bool),
            Some(true)
        );

        let edit = execute_builtin_with_test_capture(
            "local_file_edit",
            json!({
                "path": "docs/note.txt",
                "old_string": "world",
                "new_string": "rust",
            }),
            Some(base.to_str().unwrap()),
            Some(&[]),
            Some("call_edit"),
            ShellMode::Standard,
        )
        .expect("exact edit should apply");
        let after = edit
            .get("output")
            .and_then(|output| output.get("after_hash"))
            .and_then(Value::as_str)
            .unwrap();
        assert!(!after.is_empty());
        assert_eq!(
            fs::read_to_string(base.join("docs/note.txt")).unwrap(),
            "hello rust"
        );

        // Parent traversal and absolute writes fail closed.
        let traversal = execute_builtin_with_test_capture(
            "local_file_write",
            json!({"path": "../escape.txt", "content": "x"}),
            Some(base.to_str().unwrap()),
            Some(&[]),
            Some("call_travel"),
            ShellMode::Standard,
        );
        assert!(traversal.is_err(), "parent traversal must be rejected");
        let absolute = execute_builtin_with_test_capture(
            "local_file_write",
            json!({"path": base.join("abs.txt").display().to_string(), "content": "x"}),
            Some(base.to_str().unwrap()),
            Some(&[]),
            Some("call_abs"),
            ShellMode::Standard,
        );
        assert!(absolute.is_err(), "absolute paths must be rejected");
        // Nothing escaped.
        assert!(!base.parent().unwrap().join("escape.txt").exists());

        // Ambiguous edits must fail rather than guess.
        fs::write(base.join("dup.txt"), "a a").unwrap();
        let ambiguous = execute_builtin_with_test_capture(
            "local_file_edit",
            json!({"path": "dup.txt", "old_string": "a", "new_string": "b"}),
            Some(base.to_str().unwrap()),
            Some(&[]),
            Some("call_dup"),
            ShellMode::Standard,
        );
        assert!(ambiguous.is_err());

        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn shell_allowlist_enforces_commands_args_and_targets() {
        let base = unique_temp_dir("agent-tools-shell");
        fs::create_dir_all(&base).expect("temp workspace");
        let root = Some(base.to_str().unwrap());

        // Unknown commands and write subcommands are rejected without execution.
        for command in ["bash", "rm", "curl"] {
            let result = execute_builtin_with_test_capture(
                "local_shell_exec",
                json!({"command": command, "args": ["-lc", "echo hi"]}),
                root,
                Some(&[]),
                Some("call"),
                ShellMode::Standard,
            );
            assert!(result.is_err(), "{command} must be rejected");
        }
        assert!(execute_builtin_with_test_capture(
            "local_shell_exec",
            json!({"command": "git", "args": ["commit", "-m", "x"]}),
            root,
            Some(&[]),
            Some("call"),
            ShellMode::Standard
        )
        .is_err());
        assert!(execute_builtin_with_test_capture(
            "local_shell_exec",
            json!({"command": "pnpm", "args": ["install"]}),
            root,
            Some(&[]),
            Some("call"),
            ShellMode::Standard
        )
        .is_err());
        assert!(execute_builtin_with_test_capture(
            "local_shell_exec",
            json!({"command": "make", "args": ["deploy"]}),
            root,
            Some(&[]),
            Some("call"),
            ShellMode::Standard
        )
        .is_err());
        assert!(execute_builtin_with_test_capture(
            "local_shell_exec",
            json!({"command": "find", "args": ["-delete", "."]}),
            root,
            Some(&[]),
            Some("call"),
            ShellMode::Standard
        )
        .is_err());
        assert!(execute_builtin_with_test_capture(
            "local_shell_exec",
            json!({"command": "cat", "args": ["/etc/hosts"]}),
            root,
            Some(&[]),
            Some("call"),
            ShellMode::Standard
        )
        .is_err());
        assert!(execute_builtin_with_test_capture(
            "local_shell_exec",
            json!({"command": "ls", "args": ["; rm -rf /"]}),
            root,
            Some(&[]),
            Some("call"),
            ShellMode::Standard
        )
        .is_err());

        // A read-only allowlisted command executes inside the workspace.
        let ok = execute_builtin_with_test_capture(
            "local_shell_exec",
            json!({"command": "ls", "args": []}),
            root,
            Some(&[]),
            Some("call"),
            ShellMode::Standard,
        )
        .expect("ls is allowlisted");
        assert_eq!(
            ok.get("output")
                .and_then(|output| output.get("exit_code"))
                .and_then(Value::as_i64),
            Some(0)
        );

        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn typed_error_codes_cover_path_and_command_violations() {
        let base = unique_temp_dir("agent-tools-codes");
        fs::create_dir_all(&base).expect("temp workspace");
        let root = Some(base.to_str().unwrap());

        let traversal = execute_builtin_with_test_capture(
            "local_file_write",
            json!({"path": "../escape.txt", "content": "x"}),
            root,
            Some(&[]),
            Some("call"),
            ShellMode::Standard,
        )
        .expect_err("traversal rejected");
        assert_eq!(traversal.code, ERR_PATH_OUTSIDE_ROOT);

        let unknown = execute_builtin_with_test_capture(
            "local_shell_exec",
            json!({"command": "bash", "args": []}),
            root,
            Some(&[]),
            Some("call"),
            ShellMode::Standard,
        )
        .expect_err("bash rejected");
        assert_eq!(unknown.code, ERR_COMMAND_NOT_ALLOWED);

        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn shell_result_is_bounded_and_echoes_cwd_duration_and_failure_reason() {
        let base = unique_temp_dir("agent-tools-shell-facts");
        fs::create_dir_all(&base).expect("temp workspace");
        let root = Some(base.to_str().unwrap());

        let ok = execute_builtin_with_test_capture(
            "local_shell_exec",
            json!({"command": "ls", "args": []}),
            root,
            Some(&[]),
            Some("call"),
            ShellMode::Standard,
        )
        .expect("ls runs");
        let output = ok.get("output").expect("output object");
        assert_eq!(output.get("exit_code").and_then(Value::as_i64), Some(0));
        assert!(output
            .get("cwd")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .contains("agent-tools-shell-facts"));
        assert!(output.get("duration_ms").and_then(Value::as_u64).is_some());
        assert_eq!(
            output.get("failure_reason").and_then(Value::as_str),
            Some("")
        );

        // Non-zero exit is a bounded fact, not an error.
        let failed = execute_builtin_with_test_capture(
            "local_shell_exec",
            json!({"command": "ls", "args": ["missing-dir-d4"]}),
            root,
            Some(&[]),
            Some("call"),
            ShellMode::Standard,
        )
        .expect("non-zero exit still returns a result");
        let failed_output = failed.get("output").unwrap();
        assert!(
            failed_output
                .get("exit_code")
                .and_then(Value::as_i64)
                .unwrap_or(0)
                > 0
        );
        assert_eq!(
            failed_output.get("failure_reason").and_then(Value::as_str),
            Some("non-zero exit code")
        );
        assert_eq!(
            failed_output
                .get("stderr_truncated")
                .and_then(Value::as_bool),
            Some(false)
        );

        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn write_over_non_utf8_preserves_digest_without_inventing_text_diff() {
        let base = unique_temp_dir("agent-tools-binary-predecessor");
        fs::create_dir_all(&base).unwrap();
        let file = base.join("converted.txt");
        let original = [0xff, 0xfe, 0x00, 0x90];
        fs::write(&file, original).unwrap();
        let result = execute_builtin_with_test_capture(
            "local_file_write",
            json!({"path": "converted.txt", "content": "converted\n"}),
            Some(base.to_str().unwrap()),
            Some(&[]),
            Some("call"),
            ShellMode::Standard,
        )
        .expect("conversion succeeds");
        let output = &result["output"];
        assert_eq!(output["change_type"], "modified");
        assert_eq!(output["before_hash"], hex::encode(Sha256::digest(original)));
        assert_eq!(output["unified_diff"], "");
        assert_eq!(output["diff_truncated"], false);
        assert_eq!(fs::read(&file).unwrap(), b"converted\n");
        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn write_emits_real_byte_diff_and_change_facts() {
        let base = unique_temp_dir("agent-tools-diff");
        fs::create_dir_all(base.join("docs")).expect("temp workspace");
        fs::write(base.join("docs/note.txt"), "line one\nline two\n").unwrap();

        let edited = execute_builtin_with_test_capture(
            "local_file_edit",
            json!({
                "path": "docs/note.txt",
                "old_string": "line two",
                "new_string": "line three",
            }),
            Some(base.to_str().unwrap()),
            Some(&[]),
            Some("call"),
            ShellMode::Standard,
        )
        .expect("edit applies");
        let output = edited.get("output").unwrap();
        assert_eq!(
            output.get("change_type").and_then(Value::as_str),
            Some("modified")
        );
        let diff = output
            .get("unified_diff")
            .and_then(Value::as_str)
            .expect("diff present");
        assert!(diff.contains("--- a/docs/note.txt"));
        assert!(diff.contains("-line two"));
        assert!(diff.contains("+line three"));
        assert_eq!(
            output.get("before_hash").and_then(Value::as_str).is_some(),
            true
        );
        let artifact = output
            .get("artifacts")
            .and_then(Value::as_array)
            .and_then(|items| items.iter().find(|item| item.get("change_type").is_some()))
            .expect("artifact entry");
        assert_eq!(
            artifact.get("change_type").and_then(Value::as_str),
            Some("modified")
        );
        assert!(artifact
            .get("before_sha256")
            .and_then(Value::as_str)
            .is_some());

        let created = execute_builtin_with_test_capture(
            "local_file_write",
            json!({"path": "new.txt", "content": "fresh\n"}),
            Some(base.to_str().unwrap()),
            Some(&[]),
            Some("call2"),
            ShellMode::Standard,
        )
        .expect("create applies");
        assert_eq!(
            created
                .get("output")
                .and_then(|o| o.get("change_type"))
                .and_then(Value::as_str),
            Some("created")
        );

        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn workspace_mutations_preserve_whitespace_and_show_eof_change() {
        use crate::application::desktop_executor_worker::resource_registry::{
            RegistryOutputCapture, ResourceRegistry,
        };
        use crate::model::agent::{ToolArtifactRole, ToolArtifactSource};
        use std::sync::Arc;
        let base = unique_temp_dir("agent-tools-exact-text");
        fs::create_dir_all(&base).unwrap();
        let registry = ResourceRegistry::open_test(
            &base.join("registry.sqlite"), "ptid:test:one", "device",
        ).unwrap();
        let control = ExecutionControl::default();
        control.bind_execution_deadline(60_000, 0).unwrap();
        control.retain_output(Arc::new(RegistryOutputCapture::new(
            registry.clone(),
            ToolArtifactSource {
                conversation_id: "topic".into(), turn_id: "turn".into(),
                attempt_id: "attempt".into(), tool_call_id: "call".into(),
                device_id: "device".into(), capability_session_id: "session".into(),
                request_id: "request".into(), fencing_token: 7,
                role: ToolArtifactRole::Output as i32,
            },
        ))).unwrap();
        let root = Some(base.to_str().unwrap());
        let original = b"  first\r\n  last  \n";
        let written = execute_file_write(
            &json!({"path":"note.txt", "content":std::str::from_utf8(original).unwrap()}),
            root,
            None,
            &control,
        )
        .unwrap();
        assert_eq!(fs::read(base.join("note.txt")).unwrap(), original);
        assert_eq!(written["after_hash"], hex::encode(Sha256::digest(original)));
        assert_eq!(
            written["unified_diff"],
            "--- a/note.txt\n+++ b/note.txt\n@@ -0,0 +1,2 @@\n+  first\r\n+  last  \n"
        );

        let edited = execute_file_edit(
            &json!({"path":"note.txt", "old_string":"  \n", "new_string":"  "}),
            root,
            None,
            &control,
        )
        .unwrap();
        let replaced = b"  first\r\n  last  ";
        assert_eq!(fs::read(base.join("note.txt")).unwrap(), replaced);
        assert_eq!(edited["after_hash"], hex::encode(Sha256::digest(replaced)));
        assert_eq!(
            edited["unified_diff"],
            "--- a/note.txt\n+++ b/note.txt\n@@ -1,2 +1,2 @@\n   first\r\n-  last  \n+  last  \n\\ No newline at end of file\n"
        );
        // Later workspace changes cannot rewrite either selected snapshot.
        fs::write(base.join("note.txt"), b"subsequent user edit").unwrap();
        let created = registry.resolve_artifact(written["artifacts"][0]["client_local_ref"].as_str().unwrap()).unwrap();
        assert_eq!(registry.read_tool_artifact(&created).unwrap(), original);
        let before = registry.resolve_artifact(edited["artifacts"][0]["client_local_ref"].as_str().unwrap()).unwrap();
        let after = registry.resolve_artifact(edited["artifacts"][1]["client_local_ref"].as_str().unwrap()).unwrap();
        assert_eq!(before.tool_source.as_ref().unwrap().role, ToolArtifactRole::Before as i32);
        assert_eq!(after.tool_source.as_ref().unwrap().role, ToolArtifactRole::After as i32);
        assert_eq!(registry.read_tool_artifact(&before).unwrap(), original);
        assert_eq!(registry.read_tool_artifact(&after).unwrap(), replaced);
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn expired_mutations_preserve_existing_bytes_and_do_not_create_files() {
        let base = unique_temp_dir("agent-tools-expired-write");
        fs::create_dir_all(&base).unwrap();
        let original = b"original\n";
        fs::write(base.join("note.txt"), original).unwrap();
        let control = ExecutionControl::default();
        control.bind_execution_deadline(0, 0).unwrap();
        let root = Some(base.to_str().unwrap());
        for path in ["note.txt", "new.txt"] {
            let failure = execute_file_write(
                &json!({"path":path, "content":"replacement\n"}), root, None, &control,
            ).unwrap_err();
            assert_eq!(failure.message, "CLIENT_CAPABILITY_EXECUTION_DEADLINE_EXPIRED");
        }
        let failure = execute_file_edit(
            &json!({"path":"note.txt", "old_string":"original", "new_string":"replacement"}),
            root, None, &control,
        ).unwrap_err();
        assert_eq!(failure.message, "CLIENT_CAPABILITY_EXECUTION_DEADLINE_EXPIRED");
        assert_eq!(fs::read(base.join("note.txt")).unwrap(), original);
        assert!(!base.join("new.txt").exists());
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn shell_command_is_killed_after_timeout() {
        let base = unique_temp_dir("agent-tools-shell-timeout");
        fs::create_dir_all(&base).expect("temp workspace");
        // cat blocks forever on an open FIFO that nobody writes to.
        std::process::Command::new("mkfifo")
            .arg(base.join("blocked.fifo"))
            .status()
            .expect("mkfifo available on linux test hosts");
        let started = Instant::now();
        let result = execute_builtin_with_test_capture(
            "local_shell_exec",
            json!({"command": "cat", "args": ["blocked.fifo"], "timeout_ms": 200}),
            Some(base.to_str().unwrap()),
            Some(&[]),
            Some("call"),
            ShellMode::Standard,
        )
        .expect("timeout must retain its qualified failure and partial output");
        assert_eq!(result["ok"], false);
        assert_eq!(result["failure"]["code"], ERR_COMMAND_TIMEOUT);
        assert_eq!(result["output"]["timed_out"], true);
        assert_eq!(result["output"]["exit_code"], -1);
        assert!(started.elapsed() < Duration::from_secs(3));

        let _ = fs::remove_dir_all(base);
    }

    fn unique_temp_dir(prefix: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_else(|_| Duration::from_secs(0))
            .as_nanos();
        std::env::temp_dir().join(format!("{prefix}-{nanos}"))
    }
}
