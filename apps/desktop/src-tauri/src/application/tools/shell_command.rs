use super::filesystem::execute_workspace_list;
use super::shell_process::spawn_shell;
use client_capability_core::control::ExecutionControl;
use super::workspace_path::workspace_base;
use super::{
    required_string, ShellMode, ToolError, FULL_ACCESS_SHELL_TIMEOUT_MS, SHELL_TIMEOUT_MS,
};
use serde_json::{json, Value};

pub(super) fn execute_shell_safe(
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

pub(super) fn execute_shell_command(
    arguments: &Value,
    workspace_root: Option<&str>,
    _allowed_roots: Option<&[String]>,
    shell_mode: ShellMode,
    control: Option<std::sync::Arc<ExecutionControl>>,
) -> Result<Value, ToolError> {
    let (command, args, cwd, timeout_ms) =
        prepare_command(arguments, workspace_root, shell_mode)?;
    spawn_shell(&command, &args, &cwd, shell_mode, timeout_ms, control)
}

/// One command-policy owner for foreground and TerminalSession processes.
pub(crate) fn prepare_command(
    arguments: &Value,
    workspace_root: Option<&str>,
    shell_mode: ShellMode,
) -> Result<(String, Vec<String>, std::path::PathBuf, u64), ToolError> {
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
        return Ok((command, full_args, cwd, timeout_ms));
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
    Ok((command, raw_args, cwd, timeout_ms))
}
