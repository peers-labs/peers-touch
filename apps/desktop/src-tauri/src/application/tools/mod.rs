use crate::application::plugins;
use crate::contracts::StubPayload;
use crate::error::{AppResult, ErrorCode};
use serde_json::{json, Value};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub(crate) mod shell_process;
mod workspace_file;
use client_capability_core::control::ExecutionControl;
mod clipboard;
mod definition;
mod file_diff;
mod file_patch;
mod file_search;
mod filesystem;
pub(crate) mod result_failure;
pub(crate) mod shell_command;
pub(crate) mod workspace_path;
use clipboard::{execute_clipboard_read, execute_clipboard_write};
use filesystem::{
    execute_file_edit, execute_file_read, execute_file_write, execute_workspace_list,
};
use shell_command::{execute_shell_command, execute_shell_safe};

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
    definition::registry_entries()
}

pub(crate) fn builtin_local_tool_name(capability_id: &str, tool_name: &str) -> Option<String> {
    definition::local_tool_name(capability_id, tool_name)
}

pub(crate) fn builtin_capability_version(capability_id: &str) -> Option<String> {
    definition::capability_version(capability_id)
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
        "local_file_glob" => file_search::execute(&arguments, workspace_root, allowed_roots, false),
        "local_file_search" => {
            file_search::execute(&arguments, workspace_root, allowed_roots, true)
        }
        "local_file_patch" => file_patch::execute(
            &arguments,
            workspace_root,
            control.as_deref().ok_or_else(|| {
                ToolError::execution_failed("CLIENT_TOOL_RESOURCE_CAPTURE_REQUIRED")
            })?,
        ),
        "local_clipboard_read" => execute_clipboard_read(),
        "local_clipboard_write" => execute_clipboard_write(&arguments),
        "local_shell_safe" => execute_shell_safe(&arguments, workspace_root, allowed_roots),
        "local_file_write" => execute_file_write(
            &arguments,
            workspace_root,
            allowed_roots,
            control.as_deref().ok_or_else(|| {
                ToolError::execution_failed("CLIENT_TOOL_RESOURCE_CAPTURE_REQUIRED")
            })?,
        ),
        "local_file_edit" => execute_file_edit(
            &arguments,
            workspace_root,
            allowed_roots,
            control.as_deref().ok_or_else(|| {
                ToolError::execution_failed("CLIENT_TOOL_RESOURCE_CAPTURE_REQUIRED")
            })?,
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
    if (tool_name == "local_shell_exec"
        && (result["output"]["exit_code"] != 0
            || result["output"]["timed_out"] == true
            || result["output"]["cancelled"] == true
            || result["output"]["cleanup_confirmed"] != true))
        || result["output"]["ok"] == false
    {
        let output = &result["output"];
        let reason = output["failure_reason"]
            .as_str()
            .or_else(|| output["error"].as_str())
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
mod tests;
