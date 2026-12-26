use crate::application::applet_store;
use crate::application::applets as application_applets;

use crate::application::session_resolver;
use crate::contracts::{
    AppletActionInput, AppletConfigSetInput, AppletCreateSessionInput, AppletIdInput,
    AppletInvokeInput, AppletStoreGetVersionInput, AppletStoreInstallInput,
    AppletStoreListCatalogInput, AppletStoreListInstalledInput, AppletStoreMaterializeBundleInput,
    AppletStoreUninstallInput, AppletStoreUploadAuditInput, StubPayload,
};
use crate::domain::applets::AccessContext;
use crate::domain::identity::{ActiveSession, ActorRef};
use crate::error::AppResult;
use crate::error::ErrorCode;
use crate::infrastructure::storage::StorageKind;
use crate::state::AppState;
use serde::Deserialize;
use serde_json::json;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::State;
use tauri::Window;

const PRODUCT_WINDOW_E2E_ENV: &str = "PEERS_APPLET_PRODUCT_WINDOW_E2E";
const PRODUCT_WINDOW_E2E_APPLET_ID_ENV: &str = "PEERS_APPLET_PRODUCT_WINDOW_E2E_APPLET_ID";
const PRODUCT_WINDOW_E2E_ACTOR_PTID_ENV: &str = "PEERS_APPLET_PRODUCT_WINDOW_E2E_ACTOR_PTID";
const PRODUCT_WINDOW_E2E_TOKEN_ENV: &str = "PEERS_APPLET_PRODUCT_WINDOW_E2E_TOKEN";
const PRODUCT_WINDOW_E2E_PROVIDER_BASE_URL_ENV: &str =
    "PEERS_APPLET_PRODUCT_WINDOW_E2E_PROVIDER_BASE_URL";
const PRODUCT_WINDOW_E2E_PRODUCT_APP_ENV: &str = "PEERS_APPLET_PRODUCT_WINDOW_E2E_PRODUCT_APP";
const PRODUCT_WINDOW_E2E_EVIDENCE_ENV: &str = "PEERS_APPLET_PRODUCT_WINDOW_E2E_EVIDENCE";
const PRODUCT_WINDOW_E2E_LIFECYCLE_EVIDENCE_ENV: &str =
    "PEERS_APPLET_PRODUCT_WINDOW_E2E_LIFECYCLE_EVIDENCE";
const PRODUCT_WINDOW_E2E_LIFECYCLE_ENV: &str = "PEERS_APPLET_PRODUCT_WINDOW_E2E_LIFECYCLE";
const PRODUCT_WINDOW_E2E_SECONDARY_APPLET_ID_ENV: &str =
    "PEERS_APPLET_PRODUCT_WINDOW_E2E_SECONDARY_APPLET_ID";
const PRODUCT_WINDOW_E2E_CLOSE_AFTER_RENDER_ENV: &str =
    "PEERS_APPLET_PRODUCT_WINDOW_E2E_CLOSE_AFTER_RENDER";
const PRODUCT_WINDOW_E2E_CLOSE_AFTER_RENDER_DELAY_MS_ENV: &str =
    "PEERS_APPLET_PRODUCT_WINDOW_E2E_CLOSE_AFTER_RENDER_DELAY_MS";
const PRODUCT_WINDOW_E2E_LOGIN_METHOD: &str = "product-window-certification";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppletProductWindowRenderedInput {
    pub applet_id: String,
    pub ready_source: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppletProductWindowLifecycleInput {
    pub evidence: serde_json::Value,
}

fn product_window_e2e_enabled() -> bool {
    std::env::var(PRODUCT_WINDOW_E2E_ENV)
        .map(|value| matches!(value.as_str(), "1" | "true" | "TRUE" | "yes" | "YES"))
        .unwrap_or(false)
}

fn product_window_e2e_product_app_enabled() -> bool {
    std::env::var(PRODUCT_WINDOW_E2E_PRODUCT_APP_ENV)
        .map(|value| matches!(value.as_str(), "1" | "true" | "TRUE" | "yes" | "YES"))
        .unwrap_or(false)
}

fn product_window_e2e_lifecycle_enabled() -> bool {
    std::env::var(PRODUCT_WINDOW_E2E_LIFECYCLE_ENV)
        .map(|value| matches!(value.as_str(), "1" | "true" | "TRUE" | "yes" | "YES"))
        .unwrap_or(false)
}

fn product_window_e2e_close_after_render_enabled() -> bool {
    std::env::var(PRODUCT_WINDOW_E2E_CLOSE_AFTER_RENDER_ENV)
        .map(|value| matches!(value.as_str(), "1" | "true" | "TRUE" | "yes" | "YES"))
        .unwrap_or(false)
}

fn status_payload(command: &str, data: serde_json::Value) -> AppResult<StubPayload> {
    AppResult::success(StubPayload {
        command: command.to_string(),
        status: data.to_string(),
    })
}

fn product_window_timestamp_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0)
}

fn read_applet_manifest_from_dir(
    directory: &Path,
) -> Result<serde_json::Value, AppResult<StubPayload>> {
    for file_name in ["applet.json", "manifest.json"] {
        let manifest_path = directory.join(file_name);
        if !manifest_path.is_file() {
            continue;
        }
        let raw = fs::read_to_string(&manifest_path).map_err(|error| {
            AppResult::fail(
                ErrorCode::InternalError,
                "error.applet.importManifestReadFailed",
                Some(json!({
                    "path": manifest_path.to_string_lossy(),
                    "reason": error.to_string()
                })),
            )
        })?;
        return serde_json::from_str::<serde_json::Value>(&raw).map_err(|error| {
            AppResult::fail(
                ErrorCode::InvalidArgument,
                "error.applet.importManifestInvalidJson",
                Some(json!({
                    "path": manifest_path.to_string_lossy(),
                    "reason": error.to_string()
                })),
            )
        });
    }

    Err(AppResult::fail(
        ErrorCode::InvalidArgument,
        "error.applet.importManifestMissing",
        Some(json!({ "directory": directory.to_string_lossy() })),
    ))
}

fn seed_product_window_e2e_provider() {
    let base_url = std::env::var(PRODUCT_WINDOW_E2E_PROVIDER_BASE_URL_ENV)
        .or_else(|_| std::env::var("PEERS_APPLET_E2E_BASE_URL"))
        .unwrap_or_default();
    if base_url.trim().is_empty() {
        return;
    }
    // E2E provider now managed via Station. The env var signals that a Station
    // with the appropriate provider is expected to be available.
    tracing::info!(base_url = %base_url, "Product window E2E provider expected on Station");
}

fn bind_product_window_e2e_session(
    state: &Arc<AppState>,
    window: &Window,
    actor_ptid: &str,
    token: &str,
) {
    state.sessions.bind(ActiveSession::new(
        window.label(),
        format!("{}:{}", PRODUCT_WINDOW_E2E_LOGIN_METHOD, actor_ptid),
        ActorRef::new_person(actor_ptid.to_string()),
        token.to_string(),
    ));
}

fn applet_context(
    state: &Arc<AppState>,
    window: &Window,
) -> Result<AccessContext, AppResult<StubPayload>> {
    let token = session_resolver::token_for_window(state, window).unwrap_or_default();
    if token.trim().is_empty() {
        return Err(AppResult::fail(
            ErrorCode::Unauthorized,
            "authentication required",
            None,
        ));
    }
    let actor_ptid = session_resolver::ptid_for_window(state, window);
    Ok(AccessContext { actor_ptid, token })
}

#[tauri::command]
pub fn webview_eval_script(
    app: tauri::AppHandle,
    label: String,
    script: String,
) -> Result<(), String> {
    use tauri::Manager;
    let webview = app
        .get_webview(&label)
        .ok_or_else(|| format!("webview not found: {label}"))?;
    webview.eval(script).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn applets_product_window_launch_context(
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    if !product_window_e2e_enabled() {
        return status_payload(
            "applets_product_window_launch_context",
            json!({ "enabled": false }),
        );
    }

    let applet_id = std::env::var(PRODUCT_WINDOW_E2E_APPLET_ID_ENV)
        .unwrap_or_else(|_| "generic-complex-applet".to_string());
    let actor_ptid = std::env::var(PRODUCT_WINDOW_E2E_ACTOR_PTID_ENV)
        .unwrap_or_else(|_| "ptid:test:applet-product-window-e2e-actor".to_string());
    let token = std::env::var(PRODUCT_WINDOW_E2E_TOKEN_ENV)
        .unwrap_or_else(|_| format!("applet-product-window-e2e-token:{}", actor_ptid));
    let lifecycle_enabled = product_window_e2e_lifecycle_enabled();
    let secondary_applet_id = std::env::var(PRODUCT_WINDOW_E2E_SECONDARY_APPLET_ID_ENV)
        .unwrap_or_else(|_| "peers.note".to_string());
    let close_after_render = product_window_e2e_close_after_render_enabled();
    let close_after_render_delay_ms =
        std::env::var(PRODUCT_WINDOW_E2E_CLOSE_AFTER_RENDER_DELAY_MS_ENV)
            .ok()
            .and_then(|value| value.parse::<u64>().ok())
            .unwrap_or(3000);

    if applet_id.trim().is_empty() || actor_ptid.trim().is_empty() || token.trim().is_empty() {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "applet product-window certification env is incomplete",
            Some(json!({ "reason": "invalid_certification_env" })),
        );
    }

    seed_product_window_e2e_provider();
    bind_product_window_e2e_session(state.inner(), &window, &actor_ptid, &token);

    status_payload(
        "applets_product_window_launch_context",
        json!({
            "enabled": true,
            "appletId": applet_id,
            "actorPtid": actor_ptid,
            "name": "Applet Product Window Certification",
            "email": "",
            "loginMethod": PRODUCT_WINDOW_E2E_LOGIN_METHOD,
            "mode": if lifecycle_enabled { "lifecycle-smoothness" } else { "product-shell" },
            "secondaryAppletId": secondary_applet_id,
            "startPage": if lifecycle_enabled { "applets" } else { "" },
            "closeAfterRender": close_after_render,
            "closeAfterRenderDelayMs": close_after_render_delay_ms
        }),
    )
}

#[tauri::command]
pub fn applets_readiness_probe_context(
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    applets_product_window_launch_context(state, window)
}

#[tauri::command]
pub fn applets_product_window_report_rendered(
    input: AppletProductWindowRenderedInput,
) -> AppResult<StubPayload> {
    if !product_window_e2e_enabled() || !product_window_e2e_product_app_enabled() {
        return status_payload(
            "applets_product_window_report_rendered",
            json!({ "recorded": false, "reason": "product_window_e2e_disabled" }),
        );
    }

    let expected_applet_id = std::env::var(PRODUCT_WINDOW_E2E_APPLET_ID_ENV)
        .unwrap_or_else(|_| "generic-complex-applet".to_string());
    if input.applet_id.trim() != expected_applet_id.trim() {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "applet product-window render evidence applet mismatch",
            Some(json!({
                "expectedAppletId": expected_applet_id,
                "actualAppletId": input.applet_id,
            })),
        );
    }

    let output_path = match std::env::var(PRODUCT_WINDOW_E2E_EVIDENCE_ENV) {
        Ok(path) if !path.trim().is_empty() => PathBuf::from(path),
        _ => {
            return status_payload(
                "applets_product_window_report_rendered",
                json!({ "recorded": false, "reason": "evidence_path_missing" }),
            );
        }
    };
    if let Some(parent) = output_path.parent() {
        if let Err(error) = fs::create_dir_all(parent) {
            return AppResult::fail(
                ErrorCode::InternalError,
                "failed to create product-window render evidence directory",
                Some(json!({ "reason": error.to_string() })),
            );
        }
    }

    let ready_source = input
        .ready_source
        .filter(|source| !source.trim().is_empty())
        .unwrap_or_else(|| "host-rendered".to_string());
    let evidence = json!({
        "ok": true,
        "appletId": input.applet_id,
        "launchMode": "product-window-certification",
        "productShell": true,
        "event": "applet.product.rendered",
        "readySource": ready_source,
        "recordedAt": product_window_timestamp_millis(),
    });
    let bytes = match serde_json::to_vec_pretty(&evidence) {
        Ok(bytes) => bytes,
        Err(error) => {
            return AppResult::fail(
                ErrorCode::InternalError,
                "failed to serialize product-window render evidence",
                Some(json!({ "reason": error.to_string() })),
            );
        }
    };
    if let Err(error) = fs::write(&output_path, bytes) {
        return AppResult::fail(
            ErrorCode::InternalError,
            "failed to write product-window render evidence",
            Some(json!({
                "path": output_path.to_string_lossy(),
                "reason": error.to_string()
            })),
        );
    }

    status_payload(
        "applets_product_window_report_rendered",
        json!({ "recorded": true, "path": output_path.to_string_lossy() }),
    )
}

#[tauri::command]
pub fn applets_product_window_report_lifecycle(
    input: AppletProductWindowLifecycleInput,
) -> AppResult<StubPayload> {
    if !product_window_e2e_enabled() || !product_window_e2e_lifecycle_enabled() {
        return status_payload(
            "applets_product_window_report_lifecycle",
            json!({ "recorded": false, "reason": "product_window_lifecycle_e2e_disabled" }),
        );
    }

    let output_path = match std::env::var(PRODUCT_WINDOW_E2E_LIFECYCLE_EVIDENCE_ENV)
        .or_else(|_| std::env::var(PRODUCT_WINDOW_E2E_EVIDENCE_ENV))
    {
        Ok(path) if !path.trim().is_empty() => PathBuf::from(path),
        _ => {
            return status_payload(
                "applets_product_window_report_lifecycle",
                json!({ "recorded": false, "reason": "evidence_path_missing" }),
            );
        }
    };
    if let Some(parent) = output_path.parent() {
        if let Err(error) = fs::create_dir_all(parent) {
            return AppResult::fail(
                ErrorCode::InternalError,
                "failed to create product-window lifecycle evidence directory",
                Some(json!({ "reason": error.to_string() })),
            );
        }
    }

    let applet_id = std::env::var(PRODUCT_WINDOW_E2E_APPLET_ID_ENV)
        .unwrap_or_else(|_| "generic-complex-applet".to_string());
    let secondary_applet_id = std::env::var(PRODUCT_WINDOW_E2E_SECONDARY_APPLET_ID_ENV)
        .unwrap_or_else(|_| "peers.note".to_string());
    let evidence = json!({
        "ok": input.evidence.get("ok").and_then(serde_json::Value::as_bool).unwrap_or(false),
        "appletId": applet_id,
        "secondaryAppletId": secondary_applet_id,
        "launchMode": "product-window-certification",
        "productShell": true,
        "event": "applet.lifecycle.smoothness.completed",
        "recordedAt": product_window_timestamp_millis(),
        "detail": input.evidence,
    });
    let bytes = match serde_json::to_vec_pretty(&evidence) {
        Ok(bytes) => bytes,
        Err(error) => {
            return AppResult::fail(
                ErrorCode::InternalError,
                "failed to serialize product-window lifecycle evidence",
                Some(json!({ "reason": error.to_string() })),
            );
        }
    };
    if let Err(error) = fs::write(&output_path, bytes) {
        return AppResult::fail(
            ErrorCode::InternalError,
            "failed to write product-window lifecycle evidence",
            Some(json!({
                "path": output_path.to_string_lossy(),
                "reason": error.to_string()
            })),
        );
    }

    status_payload(
        "applets_product_window_report_lifecycle",
        json!({ "recorded": true, "path": output_path.to_string_lossy() }),
    )
}

#[tauri::command]
pub async fn applets_pick_import_directory() -> AppResult<StubPayload> {
    tracing::info!("Opening applet import directory picker");
    let picked = rfd::AsyncFileDialog::new().pick_folder().await;
    let directory: PathBuf = match picked {
        Some(handle) => handle.path().to_path_buf(),
        None => {
            return AppResult::fail(
                ErrorCode::InvalidArgument,
                "error.applet.importDirectoryCancelled",
                None,
            );
        }
    };

    let manifest = match read_applet_manifest_from_dir(&directory) {
        Ok(manifest) => manifest,
        Err(error) => return error,
    };

    status_payload(
        "applets_pick_import_directory",
        json!({
            "directory": directory.to_string_lossy(),
            "manifest": manifest
        }),
    )
}

#[tauri::command]
pub fn applets_list(state: State<'_, Arc<AppState>>, window: Window) -> AppResult<StubPayload> {
    let context = match applet_context(state.inner(), &window) {
        Ok(c) => c,
        Err(e) => return e,
    };
    application_applets::applets_list(context)
}

#[tauri::command]
pub fn applets_get(
    state: State<'_, Arc<AppState>>,
    window: Window,
    input: AppletIdInput,
) -> AppResult<StubPayload> {
    let context = match applet_context(state.inner(), &window) {
        Ok(c) => c,
        Err(e) => return e,
    };
    application_applets::applets_get(context, input)
}

#[tauri::command]
pub fn applets_store_list_catalog(
    state: State<'_, Arc<AppState>>,
    window: Window,
    input: AppletStoreListCatalogInput,
) -> AppResult<StubPayload> {
    let context = match applet_context(state.inner(), &window) {
        Ok(c) => c,
        Err(e) => return e,
    };
    let data_dir = match state.storage.dirs.get(&StorageKind::Data) {
        Some(dir) => dir.clone(),
        None => {
            return AppResult::fail(
                ErrorCode::InternalError,
                "Application data directory not configured",
                None,
            );
        }
    };
    applet_store::list_catalog(state.station.client(), context, input, &data_dir)
}

#[tauri::command]
pub fn applets_store_list_installed(
    state: State<'_, Arc<AppState>>,
    window: Window,
    input: AppletStoreListInstalledInput,
) -> AppResult<StubPayload> {
    let context = match applet_context(state.inner(), &window) {
        Ok(c) => c,
        Err(e) => return e,
    };
    let data_dir = match state.storage.dirs.get(&StorageKind::Data) {
        Some(dir) => dir.clone(),
        None => {
            return AppResult::fail(
                ErrorCode::InternalError,
                "Application data directory not configured",
                None,
            );
        }
    };
    applet_store::list_installed(state.station.client(), context, input, &data_dir)
}

#[tauri::command]
pub fn applets_store_install(
    state: State<'_, Arc<AppState>>,
    window: Window,
    input: AppletStoreInstallInput,
) -> AppResult<StubPayload> {
    let context = match applet_context(state.inner(), &window) {
        Ok(c) => c,
        Err(e) => return e,
    };
    applet_store::install(state.station.client(), context, input)
}

#[tauri::command]
pub fn applets_store_uninstall(
    state: State<'_, Arc<AppState>>,
    window: Window,
    input: AppletStoreUninstallInput,
) -> AppResult<StubPayload> {
    let context = match applet_context(state.inner(), &window) {
        Ok(c) => c,
        Err(e) => return e,
    };
    applet_store::uninstall(state.station.client(), context, input)
}

#[tauri::command]
pub fn applets_store_get_version(
    state: State<'_, Arc<AppState>>,
    window: Window,
    input: AppletStoreGetVersionInput,
) -> AppResult<StubPayload> {
    let context = match applet_context(state.inner(), &window) {
        Ok(c) => c,
        Err(e) => return e,
    };
    let data_dir = match state.storage.dirs.get(&StorageKind::Data) {
        Some(dir) => dir.clone(),
        None => {
            return AppResult::fail(
                ErrorCode::InternalError,
                "Application data directory not configured",
                None,
            );
        }
    };
    applet_store::get_version(state.station.client(), context, input, &data_dir)
}

#[tauri::command]
pub fn applets_store_materialize_bundle(
    state: State<'_, Arc<AppState>>,
    window: Window,
    input: AppletStoreMaterializeBundleInput,
) -> AppResult<StubPayload> {
    let context = match applet_context(state.inner(), &window) {
        Ok(c) => c,
        Err(e) => return e,
    };
    let data_dir = match state.storage.dirs.get(&StorageKind::Data) {
        Some(dir) => dir.clone(),
        None => {
            return AppResult::fail(
                ErrorCode::InternalError,
                "Application data directory not configured",
                None,
            );
        }
    };
    applet_store::materialize_bundle(state.station.resources(), context, input, &data_dir)
}

#[tauri::command]
pub fn applets_store_upload_audit(
    state: State<'_, Arc<AppState>>,
    window: Window,
    input: AppletStoreUploadAuditInput,
) -> AppResult<StubPayload> {
    let context = match applet_context(state.inner(), &window) {
        Ok(c) => c,
        Err(e) => return e,
    };
    applet_store::upload_audit(state.station.client(), context, input.device_id)
}

#[tauri::command]
pub fn applets_activate(
    state: State<'_, Arc<AppState>>,
    window: Window,
    input: AppletIdInput,
) -> AppResult<StubPayload> {
    let context = match applet_context(state.inner(), &window) {
        Ok(c) => c,
        Err(e) => return e,
    };
    application_applets::applets_activate(context, input)
}

#[tauri::command]
pub fn applets_deactivate(
    state: State<'_, Arc<AppState>>,
    window: Window,
    input: AppletIdInput,
) -> AppResult<StubPayload> {
    let context = match applet_context(state.inner(), &window) {
        Ok(c) => c,
        Err(e) => return e,
    };
    application_applets::applets_deactivate(context, input)
}

#[tauri::command]
pub fn applets_get_config(
    state: State<'_, Arc<AppState>>,
    window: Window,
    input: AppletIdInput,
) -> AppResult<StubPayload> {
    let context = match applet_context(state.inner(), &window) {
        Ok(c) => c,
        Err(e) => return e,
    };
    application_applets::applets_get_config(context, input)
}

#[tauri::command]
pub fn applets_set_config(
    state: State<'_, Arc<AppState>>,
    window: Window,
    input: AppletConfigSetInput,
) -> AppResult<StubPayload> {
    let context = match applet_context(state.inner(), &window) {
        Ok(c) => c,
        Err(e) => return e,
    };
    application_applets::applets_set_config(context, input)
}

#[tauri::command]
pub fn applets_action(
    state: State<'_, Arc<AppState>>,
    window: Window,
    input: AppletActionInput,
) -> AppResult<StubPayload> {
    let context = match applet_context(state.inner(), &window) {
        Ok(c) => c,
        Err(e) => return e,
    };
    application_applets::applets_action(context, input)
}

#[tauri::command]
pub fn applets_create_session(
    state: State<'_, Arc<AppState>>,
    window: Window,
    input: AppletCreateSessionInput,
) -> AppResult<StubPayload> {
    let context = match applet_context(state.inner(), &window) {
        Ok(c) => c,
        Err(e) => return e,
    };
    let data_dir = match state.storage.dirs.get(&StorageKind::Data) {
        Some(dir) => dir.clone(),
        None => {
            return AppResult::fail(
                ErrorCode::InternalError,
                "Application data directory not configured",
                None,
            );
        }
    };
    application_applets::applets_create_session(context, input, &data_dir)
}

/// Window label of the trusted shell renderer that owns the kernel event bus.
/// Tauri defaults the single configured window to `"main"`; see tauri.conf.json.
const TRUSTED_INGRESS_WINDOW_LABEL: &str = "main";

/// Defense-in-depth caller policy for the privileged event ingress.
///
/// The primary boundary is Tauri IPC/origin isolation: Lynx applets reach the
/// host only through [`applets_invoke`] and never obtain the raw ingress bridge.
/// This check additionally rejects any independent/untrusted webview or window
/// that might gain IPC access in a future topology (P3-5).
fn ensure_trusted_ingress_caller(window_label: &str) -> Result<(), String> {
    if window_label == TRUSTED_INGRESS_WINDOW_LABEL {
        Ok(())
    } else {
        Err(format!(
            "applets_ingest_host_event rejected: window '{window_label}' is not the trusted shell"
        ))
    }
}

/// Trusted-renderer ingress for host domain events into the D22 event bridge.
/// The renderer classifies `kernel/events/bus` events into the canonical
/// vocabulary; the Rust gateway authorizes per session at subscribe time and
/// projects the payload before queueing. Not callable by applet sandboxes.
#[tauri::command]
pub fn applets_ingest_host_event(
    window: Window,
    topic: String,
    payload: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    ensure_trusted_ingress_caller(window.label())?;
    let delivered =
        application_applets::ingest_host_event(&topic, payload.unwrap_or(serde_json::Value::Null))?;
    Ok(json!({ "ok": true, "delivered": delivered }))
}

#[cfg(test)]
mod ingress_caller_tests {
    use super::ensure_trusted_ingress_caller;

    #[test]
    fn accepts_only_the_main_shell_window() {
        assert!(ensure_trusted_ingress_caller("main").is_ok());
    }

    #[test]
    fn rejects_other_and_empty_window_labels() {
        for label in ["", "applet-lynx", "preview", "main-2", "Main"] {
            let result = ensure_trusted_ingress_caller(label);
            assert!(result.is_err(), "label {label:?} must be rejected");
            assert!(result.unwrap_err().contains("not the trusted shell"));
        }
    }
}

#[tauri::command]
pub fn applets_invoke(
    state: State<'_, Arc<AppState>>,
    window: Window,
    input: AppletInvokeInput,
) -> AppResult<StubPayload> {
    let context = match applet_context(state.inner(), &window) {
        Ok(c) => c,
        Err(e) => return e,
    };
    let data_dir = match state.storage.dirs.get(&StorageKind::Data) {
        Some(dir) => dir.clone(),
        None => {
            return AppResult::fail(
                ErrorCode::InternalError,
                "Application data directory not configured",
                None,
            );
        }
    };
    application_applets::applets_invoke(state.station.client(), context, input, &data_dir)
}
