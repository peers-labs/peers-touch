use crate::{application::runtime_diagnostics as runtime, infrastructure::runtime_diagnostics as records};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::PathBuf;
use tauri::WebviewWindow;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FrontendFrame {
    file: String,
    line: u32,
    column: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FrontendObservation {
    kind: String,
    operation_id: Option<String>,
    command_id: Option<String>,
    command: Option<String>,
    action: Option<String>,
    page: Option<String>,
    section: Option<String>,
    outcome: Option<String>,
    duration_ms: Option<f64>,
    dropped: Option<u64>,
    frames: Option<Vec<FrontendFrame>>,
}

#[tauri::command]
pub fn runtime_diagnostics_heartbeat(window: WebviewWindow, visible: bool) {
    if window.label() == "main" { runtime::heartbeat(visible); }
}

#[tauri::command]
pub fn runtime_diagnostics_record(input: FrontendObservation) -> Result<(), String> {
    let allowed = ["interaction", "command_started", "command_completed", "frontend_error",
        "frontend_unhandled_rejection", "frontend_dropped"];
    if !allowed.contains(&input.kind.as_str()) { return Err("unknown diagnostic event kind".into()); }
    for id in [&input.operation_id, &input.command_id].into_iter().flatten() {
        if !records::valid_id(id) { return Err("invalid diagnostic correlation identifier".into()); }
    }
    for id in [&input.command, &input.action, &input.page,
        &input.section, &input.outcome].into_iter().flatten()
    {
        if !records::valid_metadata_id(id) { return Err("diagnostic metadata must be a bounded stable identifier".into()); }
    }
    let frames = input.frames.unwrap_or_default();
    if frames.len() > 12 || frames.iter().any(|frame|
        !records::valid_metadata_id(&frame.file) || frame.file.contains(':')
            || frame.line > 9_999_999 || frame.column > 9_999_999)
    { return Err("diagnostic stack must contain only bounded file locations".into()); }
    records::record(&input.kind, json!({"operationId": input.operation_id,
        "commandId": input.command_id,
        "command": input.command, "action": input.action, "page": input.page,
        "section": input.section, "outcome": input.outcome,
        "durationMs": input.duration_ms.filter(|v| v.is_finite() && *v >= 0.0 && *v < 86_400_000.0),
        "frontendDropped": input.dropped,
        "frames": frames.iter().map(|frame| json!({"file": frame.file,
            "line": frame.line, "column": frame.column})).collect::<Vec<_>>()}));
    Ok(())
}

#[tauri::command]
pub fn runtime_diagnostics_status() -> Value { runtime::snapshot() }

#[tauri::command]
pub fn runtime_diagnostics_flush(
    recorder: tauri::State<'_, std::sync::Arc<records::Recorder>>,
) -> Result<(), String> {
    recorder.flush()
}

#[cfg(feature = "acceptance-webdriver")]
#[tauri::command]
pub fn acceptance_runtime_diagnostics_probe(
    window: WebviewWindow, kind: String, delay_ms: u64,
) -> Result<Value, String> {
    if window.label() != "main" || delay_ms > 8_000 {
        return Err("diagnostic fault requires the owned main window and at most 8000ms".into());
    }
    match kind.as_str() {
        "main" => {
            runtime::begin_acceptance_fault("main_queue");
            let (tx, rx) = std::sync::mpsc::sync_channel(1);
            window.run_on_main_thread(move || {
                std::thread::sleep(std::time::Duration::from_millis(delay_ms));
                let _ = tx.try_send(());
            }).map_err(|e| e.to_string())?;
            rx.recv_timeout(std::time::Duration::from_secs(10)).map_err(|e| e.to_string())?;
        }
        "panic" => {
            let _ = std::panic::catch_unwind(|| panic!("acceptance-diagnostic-private-value"));
        }
        "js" => runtime::begin_acceptance_fault("js_task"),
        "resume" => runtime::resume(),
        _ => return Err("unknown diagnostic fault".into()),
    }
    Ok(json!({"completed": true, "kind": kind}))
}

#[tauri::command]
pub fn runtime_diagnostics_set_mode(
    recorder: tauri::State<'_, std::sync::Arc<records::Recorder>>, detailed: bool,
) -> Value {
    recorder.set_detailed(detailed);
    runtime::snapshot()
}

#[tauri::command]
pub fn runtime_diagnostics_export(
    recorder: tauri::State<'_, std::sync::Arc<records::Recorder>>, destination: PathBuf,
) -> Result<Value, String> {
    recorder.flush()?;
    records::export_run(&recorder.dir, &destination)
}
