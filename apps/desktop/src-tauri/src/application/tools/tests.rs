use super::filesystem::{execute_file_edit, execute_file_write};
use super::*;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::PathBuf;

// Exercise dispatch through the same real resource capture as the worker.
fn execute_builtin_local_tool(
    tool_name: &str,
    arguments: Value,
    workspace_root: Option<&str>,
    allowed_roots: Option<&[String]>,
    call_id: Option<&str>,
    shell_mode: ShellMode,
) -> Result<Value, ToolError> {
    use crate::application::desktop_executor_worker::resource_registry::{
        RegistryOutputCapture, ResourceRegistry,
    };
    use crate::model::agent::{ToolArtifactRole, ToolArtifactSource};
    use std::sync::Arc;
    let storage = unique_temp_dir("agent-tools-capture");
    let registry =
        ResourceRegistry::open_test(&storage.join("registry.sqlite"), "ptid:test:one", "device")
            .unwrap();
    let control = Arc::new(ExecutionControl::default());
    control.bind_execution_deadline(60_000, 0).unwrap();
    control
        .retain_output(Arc::new(RegistryOutputCapture::new(
            registry,
            ToolArtifactSource {
                conversation_id: "topic".into(),
                turn_id: "turn".into(),
                attempt_id: "attempt".into(),
                tool_call_id: call_id.unwrap_or("call").into(),
                device_id: "device".into(),
                capability_session_id: "session".into(),
                request_id: "request".into(),
                fencing_token: 7,
                role: ToolArtifactRole::Output as i32,
            },
        )))
        .unwrap();
    let result = super::execute_builtin_local_tool_with_control(
        tool_name,
        arguments,
        workspace_root,
        allowed_roots,
        call_id,
        shell_mode,
        Some(control),
    );
    fs::remove_dir_all(storage).unwrap();
    result
}

#[test]
fn public_mutation_entry_refuses_unbound_capture_without_writing() {
    let base = unique_temp_dir("agent-tools-no-capture");
    fs::create_dir_all(&base).unwrap();
    for (tool, arguments) in [
        ("local_file_write", json!({"path":"note.txt","content":"unexpected"})),
        ("local_file_edit", json!({"path":"note.txt","old_string":"old","new_string":"unexpected"})),
        ("local_file_patch", json!({"files":[{"path":"note.txt","before_sha256":null,"content":"unexpected"}]})),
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
    let failure = super::file_patch::execute(
        &json!({"files":[{"path":"new.txt","before_sha256":null,"content":"replacement\n"}]}),
        root, &control,
    ).unwrap_err();
    assert_eq!(failure.message, "CLIENT_CAPABILITY_EXECUTION_DEADLINE_EXPIRED");
    assert_eq!(fs::read(base.join("note.txt")).unwrap(), original);
    assert!(!base.join("new.txt").exists());
    fs::remove_dir_all(base).unwrap();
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
        .find(|tool| tool.get("name").and_then(Value::as_str) == Some("memory"))
        .expect("Station memory should be registered");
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

    let result = execute_builtin_local_tool(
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
    let denied = execute_builtin_local_tool(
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

    let result = execute_builtin_local_tool(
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
fn file_write_and_edit_stay_inside_workspace() {
    let base = unique_temp_dir("agent-tools-write");
    fs::create_dir_all(base.join("docs")).expect("temp workspace");

    let write = execute_builtin_local_tool(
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

    let edit = execute_builtin_local_tool(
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
    let traversal = execute_builtin_local_tool(
        "local_file_write",
        json!({"path": "../escape.txt", "content": "x"}),
        Some(base.to_str().unwrap()),
        Some(&[]),
        Some("call_travel"),
        ShellMode::Standard,
    );
    assert!(traversal.is_err(), "parent traversal must be rejected");
    let absolute = execute_builtin_local_tool(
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
    let ambiguous = execute_builtin_local_tool(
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
        let result = execute_builtin_local_tool(
            "local_shell_exec",
            json!({"command": command, "args": ["-lc", "echo hi"]}),
            root,
            Some(&[]),
            Some("call"),
            ShellMode::Standard,
        );
        assert!(result.is_err(), "{command} must be rejected");
    }
    assert!(execute_builtin_local_tool(
        "local_shell_exec",
        json!({"command": "git", "args": ["commit", "-m", "x"]}),
        root,
        Some(&[]),
        Some("call"),
        ShellMode::Standard
    )
    .is_err());
    assert!(execute_builtin_local_tool(
        "local_shell_exec",
        json!({"command": "pnpm", "args": ["install"]}),
        root,
        Some(&[]),
        Some("call"),
        ShellMode::Standard
    )
    .is_err());
    assert!(execute_builtin_local_tool(
        "local_shell_exec",
        json!({"command": "make", "args": ["deploy"]}),
        root,
        Some(&[]),
        Some("call"),
        ShellMode::Standard
    )
    .is_err());
    assert!(execute_builtin_local_tool(
        "local_shell_exec",
        json!({"command": "find", "args": ["-delete", "."]}),
        root,
        Some(&[]),
        Some("call"),
        ShellMode::Standard
    )
    .is_err());
    assert!(execute_builtin_local_tool(
        "local_shell_exec",
        json!({"command": "cat", "args": ["/etc/hosts"]}),
        root,
        Some(&[]),
        Some("call"),
        ShellMode::Standard
    )
    .is_err());
    assert!(execute_builtin_local_tool(
        "local_shell_exec",
        json!({"command": "ls", "args": ["; rm -rf /"]}),
        root,
        Some(&[]),
        Some("call"),
        ShellMode::Standard
    )
    .is_err());

    // A read-only allowlisted command executes inside the workspace.
    let ok = execute_builtin_local_tool(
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

    let traversal = execute_builtin_local_tool(
        "local_file_write",
        json!({"path": "../escape.txt", "content": "x"}),
        root,
        Some(&[]),
        Some("call"),
        ShellMode::Standard,
    )
    .expect_err("traversal rejected");
    assert_eq!(traversal.code, ERR_PATH_OUTSIDE_ROOT);

    let unknown = execute_builtin_local_tool(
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

    let ok = execute_builtin_local_tool(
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
    let failed = execute_builtin_local_tool(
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
    let result = execute_builtin_local_tool(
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

    let edited = execute_builtin_local_tool(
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

    let created = execute_builtin_local_tool(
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
    let registry =
        ResourceRegistry::open_test(&base.join("registry.sqlite"), "ptid:test:one", "device")
            .unwrap();
    let control = ExecutionControl::default();
    control.bind_execution_deadline(60_000, 0).unwrap();
    control
        .retain_output(Arc::new(RegistryOutputCapture::new(
            registry.clone(),
            ToolArtifactSource {
                conversation_id: "topic".into(),
                turn_id: "turn".into(),
                attempt_id: "attempt".into(),
                tool_call_id: "call".into(),
                device_id: "device".into(),
                capability_session_id: "session".into(),
                request_id: "request".into(),
                fencing_token: 7,
                role: ToolArtifactRole::Output as i32,
            },
        )))
        .unwrap();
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
    let created = registry
        .resolve_artifact(
            written["artifacts"][0]["client_local_ref"]
                .as_str()
                .unwrap(),
        )
        .unwrap();
    assert_eq!(registry.read_tool_artifact(&created).unwrap(), original);
    let before = registry
        .resolve_artifact(edited["artifacts"][0]["client_local_ref"].as_str().unwrap())
        .unwrap();
    let after = registry
        .resolve_artifact(edited["artifacts"][1]["client_local_ref"].as_str().unwrap())
        .unwrap();
    assert_eq!(
        before.tool_source.as_ref().unwrap().role,
        ToolArtifactRole::Before as i32
    );
    assert_eq!(
        after.tool_source.as_ref().unwrap().role,
        ToolArtifactRole::After as i32
    );
    assert_eq!(registry.read_tool_artifact(&before).unwrap(), original);
    assert_eq!(registry.read_tool_artifact(&after).unwrap(), replaced);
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
    let result = execute_builtin_local_tool(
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

#[test]
fn paged_read_preserves_unicode_lines_and_uses_one_based_cursor() {
    let base = unique_temp_dir("agent-tools-pages");
    fs::create_dir_all(&base).unwrap();
    fs::write(base.join("note.txt"), "中文一\n中文二\nlast").unwrap();
    let root = Some(base.to_str().unwrap());
    let first = execute_builtin_local_tool(
        "local_file_read",
        json!({"path":"note.txt","max_lines":1,"max_bytes":20}),
        root,
        None,
        None,
        ShellMode::Standard,
    )
    .unwrap();
    assert_eq!(first["output"]["content"], "中文一\n");
    assert_eq!(first["output"]["sha256"], hex::encode(Sha256::digest("中文一\n中文二\nlast".as_bytes())));
    assert_eq!(first["output"]["lines"][0]["line"], 1);
    assert_eq!(first["output"]["next_line"], 2);
    let second = execute_builtin_local_tool(
        "local_file_read",
        json!({"path":"note.txt","offset_line":2,"max_lines":2}),
        root,
        None,
        None,
        ShellMode::Standard,
    )
    .unwrap();
    assert_eq!(second["output"]["content"], "中文二\nlast");
    assert_eq!(second["output"]["sha256"], first["output"]["sha256"]);
    assert_eq!(second["output"]["truncated"], false);
    assert_eq!(second["output"]["next_line"], Value::Null);
    assert!(execute_builtin_local_tool(
        "local_file_read",
        json!({"path":"note.txt","max_bytes":2}),
        root,
        None,
        None,
        ShellMode::Standard
    )
    .is_err());
    assert!(execute_builtin_local_tool(
        "local_file_read",
        json!({"path":"note.txt","offset_line":0}),
        root,
        None,
        None,
        ShellMode::Standard
    )
    .is_err());
    let missing = execute_builtin_local_tool(
        "local_file_read",
        json!({"path":"missing.txt"}),
        root,
        None,
        None,
        ShellMode::Standard,
    )
    .unwrap();
    assert_eq!(missing["output"]["exists"], false);
    fs::remove_dir_all(base).unwrap();
}

#[test]
fn glob_and_regex_search_return_actual_bounded_workspace_matches() {
    let base = unique_temp_dir("agent-tools-search");
    fs::create_dir_all(base.join("src")).unwrap();
    fs::create_dir_all(base.join("node_modules")).unwrap();
    fs::write(base.join("src/main.rs"), "fn alpha() {}\nfn beta() {}\n").unwrap();
    fs::write(base.join("src/extra.rs"), "fn gamma() {}\n").unwrap();
    fs::write(base.join("src/readme.txt"), "fn excluded() {}\n").unwrap();
    fs::write(base.join("node_modules/skip.rs"), "fn dependency() {}\n").unwrap();
    let root = Some(base.to_str().unwrap());
    let glob = execute_builtin_local_tool(
        "local_file_glob",
        json!({"pattern":"**/*.rs"}),
        root,
        None,
        None,
        ShellMode::Standard,
    )
    .unwrap();
    assert_eq!(glob["output"]["matches"].as_array().unwrap().len(), 2);
    let found = execute_builtin_local_tool(
        "local_file_search",
        json!({"pattern":"^fn (alpha|beta)","glob":"**/*.rs","limit":1}),
        root,
        None,
        None,
        ShellMode::Standard,
    )
    .unwrap();
    assert_eq!(found["output"]["matches"].as_array().unwrap().len(), 1);
    assert_eq!(found["output"]["matches"][0]["line"], 1);
    assert_eq!(found["output"]["matches"][0]["text"], "fn alpha() {}");
    assert_eq!(found["output"]["truncated"], true);
    assert!(execute_builtin_local_tool(
        "local_file_search",
        json!({"pattern":"["}),
        root,
        None,
        None,
        ShellMode::Standard
    )
    .is_err());
    fs::remove_dir_all(base).unwrap();
}

#[cfg(unix)]
#[test]
fn search_skips_symlink_escape_and_read_refuses_it() {
    use std::os::unix::fs::symlink;
    let base = unique_temp_dir("agent-tools-search-scope");
    let outside = unique_temp_dir("agent-tools-search-outside");
    fs::create_dir_all(&base).unwrap();
    fs::create_dir_all(&outside).unwrap();
    fs::write(outside.join("secret.rs"), "unapproved bytes").unwrap();
    symlink(&outside, base.join("escaped")).unwrap();
    symlink(outside.join("secret.rs"), base.join("leaf.rs")).unwrap();
    let root = Some(base.to_str().unwrap());
    let found = execute_builtin_local_tool(
        "local_file_glob",
        json!({"pattern":"**/*.rs"}),
        root,
        None,
        None,
        ShellMode::Standard,
    )
    .unwrap();
    assert_eq!(found["output"]["matches"], json!([]));
    assert!(execute_builtin_local_tool(
        "local_file_read",
        json!({"path":"leaf.rs"}),
        root,
        None,
        None,
        ShellMode::Standard
    )
    .is_err());
    fs::remove_dir_all(base).unwrap();
    fs::remove_dir_all(outside).unwrap();
}

#[test]
fn patch_checks_every_base_before_writing_and_retains_real_diff() {
    let base = unique_temp_dir("agent-tools-patch");
    fs::create_dir_all(&base).unwrap();
    fs::write(base.join("one.txt"), "one\n").unwrap();
    fs::write(base.join("two.txt"), "two\n").unwrap();
    let root = Some(base.to_str().unwrap());
    let original_hash = hex::encode(Sha256::digest(b"one\n"));
    let conflict = execute_builtin_local_tool(
        "local_file_patch",
        json!({"files":[
            {"path":"one.txt","before_sha256":original_hash,"content":"changed\n"},
            {"path":"two.txt","before_sha256":"stale","content":"changed\n"}
        ]}),
        root,
        None,
        None,
        ShellMode::Standard,
    );
    assert!(conflict.unwrap_err().message.contains("base conflict"));
    assert_eq!(fs::read(base.join("one.txt")).unwrap(), b"one\n");
    assert_eq!(fs::read(base.join("two.txt")).unwrap(), b"two\n");
    let patched = execute_builtin_local_tool("local_file_patch", json!({"files":[
            {"path":"one.txt","before_sha256":original_hash,"edits":[{"old_string":"one","new_string":"ONE"}]},
            {"path":"new.txt","before_sha256":null,"content":"new\n"}
        ]}), root, None, None, ShellMode::Standard).unwrap();
    assert_eq!(patched["ok"], true);
    assert_eq!(patched["output"]["atomic"], false);
    assert_eq!(patched["output"]["files"][0]["status"], "applied");
    assert_eq!(
        patched["output"]["files"][0]["diff_stats"],
        json!({"added":1,"deleted":1})
    );
    assert_eq!(patched["output"]["artifacts"].as_array().unwrap().len(), 3);
    assert_eq!(fs::read(base.join("one.txt")).unwrap(), b"ONE\n");
    assert_eq!(fs::read(base.join("new.txt")).unwrap(), b"new\n");
    fs::remove_dir_all(base).unwrap();
}

#[test]
fn patch_nested_files_retain_leaf_names_and_distinct_original_artifacts() {
    let base = unique_temp_dir("agent-tools-nested-patch");
    fs::create_dir_all(base.join("coding")).unwrap();
    fs::create_dir_all(base.join("other")).unwrap();
    fs::write(base.join("coding/totals.py"), b"original one\n").unwrap();
    fs::write(base.join("other/totals.py"), b"original two\n").unwrap();
    let patched = execute_builtin_local_tool(
        "local_file_patch",
        json!({"files":[
            {"path":"coding/totals.py",
             "before_sha256":hex::encode(Sha256::digest(b"original one\n")),
             "content":"changed one\n"},
            {"path":"other/totals.py",
             "before_sha256":hex::encode(Sha256::digest(b"original two\n")),
             "content":"changed two\n"}
        ]}),
        Some(base.to_str().unwrap()),
        None,
        None,
        ShellMode::Standard,
    )
    .unwrap();
    let output = &patched["output"];
    assert_eq!(output["files"][0]["path"], "coding/totals.py");
    assert_eq!(output["files"][1]["path"], "other/totals.py");
    let artifacts = output["artifacts"].as_array().unwrap();
    assert_eq!(artifacts.len(), 4);
    let mut identities = std::collections::HashSet::new();
    for (artifact, bytes) in artifacts.iter().zip([
        b"original one\n".as_slice(),
        b"changed one\n".as_slice(),
        b"original two\n".as_slice(),
        b"changed two\n".as_slice(),
    ]) {
        assert_eq!(artifact["name"], "totals.py");
        assert_eq!(artifact["sha256"], hex::encode(Sha256::digest(bytes)));
        assert_eq!(artifact["size"], bytes.len());
        assert!(identities.insert(artifact["client_local_ref"].as_str().unwrap()));
    }
    assert_eq!(fs::read(base.join("coding/totals.py")).unwrap(), b"changed one\n");
    assert_eq!(fs::read(base.join("other/totals.py")).unwrap(), b"changed two\n");
    fs::remove_dir_all(base).unwrap();
}

#[test]
fn patch_rejects_duplicates_overlaps_and_new_parents_before_mutation() {
    let base = unique_temp_dir("agent-tools-patch-conflicts");
    fs::create_dir_all(&base).unwrap();
    fs::write(base.join("note"), "abcdef").unwrap();
    let hash = hex::encode(Sha256::digest(b"abcdef"));
    let root = Some(base.to_str().unwrap());
    for files in [
        json!([
            {"path":"note","before_sha256":hash,"content":"x"},
            {"path":"note","before_sha256":hash,"content":"y"}
        ]),
        json!([{"path":"note","before_sha256":hash,"edits":[
            {"old_string":"abc","new_string":"x"},{"old_string":"bc","new_string":"y"}
        ]}]),
        json!([
            {"path":"note","before_sha256":hash,"content":"x"},
            {"path":"new/child","before_sha256":null,"content":"y"}
        ]),
    ] {
        assert!(execute_builtin_local_tool(
            "local_file_patch",
            json!({"files":files}),
            root,
            None,
            None,
            ShellMode::Standard
        )
        .is_err());
        assert_eq!(fs::read(base.join("note")).unwrap(), b"abcdef");
        assert!(!base.join("new").exists());
    }
    fs::remove_dir_all(base).unwrap();
}

#[test]
fn patch_rejects_separator_aliases_before_any_mutation() {
    let base = unique_temp_dir("agent-tools-patch-alias");
    fs::create_dir_all(base.join("dir")).unwrap();
    fs::write(base.join("dir/note"), b"original").unwrap();
    let hash = hex::encode(Sha256::digest(b"original"));
    let result = execute_builtin_local_tool(
        "local_file_patch",
        json!({"files":[
            {"path":"dir/note","before_sha256":hash,"content":"first"},
            {"path":"dir//note","before_sha256":hash,"content":"second"}
        ]}),
        Some(base.to_str().unwrap()), None, None, ShellMode::Standard,
    );
    assert!(result.is_err(), "duplicate aliases must fail during preflight");
    assert_eq!(fs::read(base.join("dir/note")).unwrap(), b"original");
    fs::remove_dir_all(base).unwrap();
}

#[test]
fn read_pages_account_for_json_escaping_within_the_original_receipt_limit() {
    let base = unique_temp_dir("agent-tools-encoded-limit");
    fs::create_dir_all(&base).unwrap();
    fs::write(
        base.join("escaped.txt"),
        ("\u{0001}".repeat(1000) + "\n").repeat(200),
    )
    .unwrap();
    let result = execute_builtin_local_tool(
        "local_file_read",
        json!({"path":"escaped.txt","max_bytes":200000,"max_lines":2000}),
        Some(base.to_str().unwrap()),
        None,
        None,
        ShellMode::Standard,
    )
    .unwrap();
    assert!(result.to_string().len() < 256 * 1024);
    assert_eq!(result["output"]["truncated"], true);
    assert!(result["output"]["next_line"].as_u64().unwrap() > 1);
    fs::remove_dir_all(base).unwrap();
}

#[test]
fn partial_patch_retains_originals_and_reports_cancellation_without_rewriting_siblings() {
    use crate::application::desktop_executor_worker::resource_registry::{
        RegistryOutputCapture, ResourceRegistry,
    };
    use crate::application::tools::shell_process::ToolOutputCapture;
    use crate::model::agent::{ToolArtifactRole, ToolArtifactSource};
    use std::sync::{Arc, Weak};
    struct CancelAfterFirst {
        inner: RegistryOutputCapture,
        control: Weak<ExecutionControl>,
    }
    impl ToolOutputCapture for CancelAfterFirst {
        fn append(&self, stderr: bool, bytes: &[u8]) -> Result<(), String> {
            self.inner.append(stderr, bytes)
        }
        fn finish(&self, stderr: bool) -> Result<Option<Value>, String> {
            self.inner.finish(stderr)
        }
        fn resource(
            &self,
            name: &str,
            mime: &str,
            role: ToolArtifactRole,
            bytes: &[u8],
        ) -> Result<Value, String> {
            let result = self.inner.resource(name, mime, role, bytes)?;
            if role == ToolArtifactRole::After {
                self.control
                    .upgrade()
                    .unwrap()
                    .cancelled
                    .store(true, std::sync::atomic::Ordering::Release);
            }
            Ok(result)
        }
    }
    let base = unique_temp_dir("agent-tools-partial-patch");
    fs::create_dir_all(&base).unwrap();
    fs::write(base.join("one"), b"one\n").unwrap();
    fs::write(base.join("two"), b"two\n").unwrap();
    let registry =
        ResourceRegistry::open_test(&base.join("registry.sqlite"), "ptid:test:one", "device")
            .unwrap();
    let source = ToolArtifactSource {
        conversation_id: "topic".into(),
        turn_id: "turn".into(),
        attempt_id: "attempt".into(),
        tool_call_id: "call".into(),
        device_id: "device".into(),
        capability_session_id: "session".into(),
        request_id: "request".into(),
        fencing_token: 7,
        role: ToolArtifactRole::Output as i32,
    };
    let control = Arc::new(ExecutionControl::default());
    control.bind_execution_deadline(60_000, 0).unwrap();
    control
        .retain_output(Arc::new(CancelAfterFirst {
            inner: RegistryOutputCapture::new(registry.clone(), source),
            control: Arc::downgrade(&control),
        }))
        .unwrap();
    let result = super::execute_builtin_local_tool_with_control(
        "local_file_patch",
        json!({"files":[
            {"path":"one","before_sha256":hex::encode(Sha256::digest(b"one\n")),"content":"ONE\n"},
            {"path":"two","before_sha256":hex::encode(Sha256::digest(b"two\n")),"content":"TWO\n"}
        ]}),
        Some(base.to_str().unwrap()),
        None,
        Some("call"),
        ShellMode::Standard,
        Some(control),
    )
    .unwrap();
    assert_eq!(result["ok"], false);
    assert_eq!(result["output"]["files"][0]["status"], "applied");
    assert_eq!(result["output"]["files"][1]["status"], "failed");
    assert_eq!(
        result["output"]["error"],
        "CLIENT_CAPABILITY_EXECUTION_CANCELLED"
    );
    assert_eq!(fs::read(base.join("one")).unwrap(), b"ONE\n");
    assert_eq!(fs::read(base.join("two")).unwrap(), b"two\n");
    let artifacts = result["output"]["artifacts"].as_array().unwrap();
    assert_eq!(artifacts.len(), 3);
    let originals = artifacts
        .iter()
        .map(|artifact| {
            let original = registry
                .resolve_artifact(artifact["client_local_ref"].as_str().unwrap())
                .unwrap();
            let bytes = registry.read_tool_artifact(&original).unwrap();
            (original.tool_source.unwrap().role, bytes)
        })
        .collect::<Vec<_>>();
    assert!(originals.contains(&(ToolArtifactRole::Before as i32, b"one\n".to_vec())));
    assert!(originals.contains(&(ToolArtifactRole::Before as i32, b"two\n".to_vec())));
    assert!(originals.contains(&(ToolArtifactRole::After as i32, b"ONE\n".to_vec())));
    fs::remove_dir_all(base).unwrap();
}

fn unique_temp_dir(prefix: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_else(|_| Duration::from_secs(0))
        .as_nanos();
    std::env::temp_dir().join(format!("{prefix}-{nanos}"))
}
