// TW-D6 Tauri surface for device-held browser sessions.
//
// Worker commands drive the verified CDP host; the agent_* commands are
// authenticated typed proxies that persist only session metadata on
// Station. Page content never crosses the metadata boundary.

use std::sync::Arc;

use base64::Engine;
use prost::Message;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State, Window};

use crate::application::agent_browser_session as session_rpc;
use crate::application::browser::{
    self, BrowserMeta, HistoryDirection, HostInfo, SnapshotResult, TabMeta,
};
use crate::application::session_resolver;
use crate::error::{AppResult, ErrorCode};
use crate::model::agent::v1 as agent;
use crate::state::AppState;

#[tauri::command]
pub fn browser_host_info() -> AppResult<HostInfo> {
    AppResult::success(browser::host_info())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserSessionCreateInput {
    session_id: String,
}

#[tauri::command]
pub async fn browser_session_create(
    app: AppHandle,
    input: BrowserSessionCreateInput,
) -> AppResult<BrowserMeta> {
    match browser::create_session(app, input.session_id).await {
        Ok(meta) => AppResult::success(meta),
        Err(error) => browser_fail(error),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserSessionInput {
    session_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserTabOpenInput {
    session_id: String,
    url: String,
}

#[tauri::command]
pub async fn browser_tab_open(input: BrowserTabOpenInput) -> AppResult<TabMeta> {
    let _control = match browser::acquire_human_control(&input.session_id).await {
        Ok(guard) => guard, Err(error) => return browser_fail(error),
    };
    match browser::open_tab(&input.session_id, input.url).await {
        Ok(meta) => AppResult::success(meta),
        Err(error) => browser_fail(error),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserTabCloseInput {
    session_id: String,
    tab_id: String,
}

#[tauri::command]
pub async fn browser_tab_close(input: BrowserTabCloseInput) -> AppResult<bool> {
    let _control = match browser::acquire_lifecycle_control(&input.session_id).await {
        Ok(guard) => guard, Err(error) => return browser_fail(error),
    };
    match browser::close_tab(&input.session_id, input.tab_id).await {
        Ok(()) => AppResult::success(true),
        Err(error) => browser_fail(error),
    }
}

#[tauri::command]
pub async fn browser_tab_list(input: BrowserSessionInput) -> AppResult<Vec<TabMeta>> {
    match browser::list_tabs(&input.session_id).await {
        Ok(tabs) => AppResult::success(tabs),
        Err(error) => browser_fail(error),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserNavigateInput {
    session_id: String,
    tab_id: String,
    url: String,
}

#[tauri::command]
pub async fn browser_navigate(app: AppHandle, input: BrowserNavigateInput) -> AppResult<TabMeta> {
    let _control = match browser::acquire_human_control(&input.session_id).await {
        Ok(guard) => guard, Err(error) => return browser_fail(error),
    };
    match browser::navigate(app, &input.session_id, input.tab_id, input.url).await {
        Ok(meta) => AppResult::success(meta),
        Err(error) => browser_fail(error),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserHistoryInput {
    session_id: String,
    tab_id: String,
    /// "back" | "forward" | "reload"
    direction: String,
}

#[tauri::command]
pub async fn browser_history(app: AppHandle, input: BrowserHistoryInput) -> AppResult<TabMeta> {
    let _control = match browser::acquire_human_control(&input.session_id).await {
        Ok(guard) => guard, Err(error) => return browser_fail(error),
    };
    let direction = match input.direction.as_str() {
        "back" => HistoryDirection::Back,
        "forward" => HistoryDirection::Forward,
        "reload" => HistoryDirection::Reload,
        _ => {
            return AppResult::fail(
                ErrorCode::InvalidArgument,
                "direction must be back, forward or reload",
                None,
            );
        }
    };
    match browser::history(app, &input.session_id, input.tab_id, direction).await {
        Ok(meta) => AppResult::success(meta),
        Err(error) => browser_fail(error),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserTabRefInput {
    session_id: String,
    tab_id: String,
}

#[tauri::command]
pub async fn browser_snapshot(input: BrowserTabRefInput) -> AppResult<SnapshotResult> {
    match browser::snapshot(&input.session_id, input.tab_id).await {
        Ok(snapshot) => AppResult::success(snapshot),
        Err(error) => browser_fail(error),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserElementInput {
    session_id: String,
    tab_id: String,
    element_ref: String,
    #[serde(default)]
    expected_lease_version: u64,
}

#[tauri::command]
pub async fn browser_click(app: AppHandle, input: BrowserElementInput) -> AppResult<TabMeta> {
    let _control = match browser::acquire_agent_control(&input.session_id, input.expected_lease_version, true).await {
        Ok(guard) => guard, Err(error) => return browser_fail(error),
    };
    match browser::click(app, &input.session_id, input.tab_id, input.element_ref).await {
        Ok(meta) => AppResult::success(meta),
        Err(error) => browser_fail(error),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserFillInput {
    session_id: String,
    tab_id: String,
    element_ref: String,
    value: String,
    #[serde(default)]
    expected_lease_version: u64,
}

#[tauri::command]
pub async fn browser_fill(app: AppHandle, input: BrowserFillInput) -> AppResult<TabMeta> {
    let _control = match browser::acquire_agent_control(&input.session_id, input.expected_lease_version, true).await {
        Ok(guard) => guard, Err(error) => return browser_fail(error),
    };
    match browser::fill(
        app,
        &input.session_id,
        input.tab_id,
        input.element_ref,
        input.value,
    )
    .await
    {
        Ok(meta) => AppResult::success(meta),
        Err(error) => browser_fail(error),
    }
}

#[tauri::command]
pub async fn browser_submit(app: AppHandle, input: BrowserElementInput) -> AppResult<TabMeta> {
    let _control = match browser::acquire_agent_control(&input.session_id, input.expected_lease_version, true).await {
        Ok(guard) => guard, Err(error) => return browser_fail(error),
    };
    match browser::submit(app, &input.session_id, input.tab_id, input.element_ref).await {
        Ok(meta) => AppResult::success(meta),
        Err(error) => browser_fail(error),
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserScreenshotResult {
    mime: String,
    data_b64: String,
}

#[tauri::command]
pub async fn browser_screenshot(input: BrowserTabRefInput) -> AppResult<BrowserScreenshotResult> {
    match browser::screenshot(&input.session_id, input.tab_id).await {
        Ok(bytes) => AppResult::success(BrowserScreenshotResult {
            mime: "image/png".to_string(),
            data_b64: base64::engine::general_purpose::STANDARD.encode(bytes),
        }),
        Err(error) => browser_fail(error),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserScreencastInput {
    session_id: String,
    tab_id: String,
    width: i64,
    height: i64,
}

#[tauri::command]
pub async fn browser_screencast_start(
    app: AppHandle,
    input: BrowserScreencastInput,
) -> AppResult<bool> {
    match browser::start_screencast(app, &input.session_id, input.tab_id, input.width, input.height).await {
        Ok(()) => AppResult::success(true),
        Err(error) => browser_fail(error),
    }
}

#[tauri::command]
pub async fn browser_screencast_stop(input: BrowserTabRefInput) -> AppResult<bool> {
    match browser::stop_screencast(&input.session_id, input.tab_id).await {
        Ok(()) => AppResult::success(true),
        Err(error) => browser_fail(error),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserMouseInput {
    session_id: String,
    tab_id: String,
    /// "moved" | "pressed" | "released"
    kind: String,
    x: f64,
    y: f64,
    #[serde(default = "default_mouse_button")]
    button: String,
    buttons: i64,
    click_count: i64,
}

fn default_mouse_button() -> String {
    "left".to_string()
}

#[tauri::command]
pub async fn browser_send_mouse(input: BrowserMouseInput) -> AppResult<bool> {
    match browser::send_mouse(
        &input.session_id,
        input.tab_id,
        input.kind,
        input.x,
        input.y,
        input.button,
        input.buttons,
        input.click_count,
    )
    .await
    {
        Ok(()) => AppResult::success(true),
        Err(error) => browser_fail(error),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserWheelInput {
    session_id: String,
    tab_id: String,
    x: f64,
    y: f64,
    delta_x: f64,
    delta_y: f64,
}

#[tauri::command]
pub async fn browser_send_wheel(input: BrowserWheelInput) -> AppResult<bool> {
    match browser::send_wheel(
        &input.session_id,
        input.tab_id,
        input.x,
        input.y,
        input.delta_x,
        input.delta_y,
    )
    .await
    {
        Ok(()) => AppResult::success(true),
        Err(error) => browser_fail(error),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserKeyInput {
    session_id: String,
    tab_id: String,
    /// "down" | "up"
    kind: String,
    key: String,
    code: String,
    modifiers: i64,
}

#[tauri::command]
pub async fn browser_send_key(input: BrowserKeyInput) -> AppResult<bool> {
    match browser::send_key(
        &input.session_id,
        input.tab_id,
        input.kind,
        input.key,
        input.code,
        input.modifiers,
    )
    .await
    {
        Ok(()) => AppResult::success(true),
        Err(error) => browser_fail(error),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserTextInput {
    session_id: String,
    tab_id: String,
    text: String,
}

#[tauri::command]
pub async fn browser_insert_text(input: BrowserTextInput) -> AppResult<bool> {
    match browser::insert_text(&input.session_id, input.tab_id, input.text).await {
        Ok(()) => AppResult::success(true),
        Err(error) => browser_fail(error),
    }
}

#[tauri::command]
pub async fn browser_inspect(input: BrowserSessionInput) -> AppResult<BrowserMeta> {
    match browser::inspect(&input.session_id).await {
        Ok(meta) => AppResult::success(meta),
        Err(error) => browser_fail(error),
    }
}

#[tauri::command]
pub async fn browser_remove(app: AppHandle, input: BrowserSessionInput) -> AppResult<bool> {
    match browser::remove_session(app, &input.session_id).await {
        Ok(()) => AppResult::success(true),
        Err(error) => browser_fail(error),
    }
}

#[tauri::command]
pub fn browser_session_list() -> AppResult<Vec<BrowserMeta>> {
    AppResult::success(browser::list_sessions())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserControlInput {
    session_id: String,
    conversation_id: String,
    request_id: String,
    tab_id: String,
    expected_lease_version: u64,
    action: String,
    #[serde(default)]
    replacement_session_id: String,
}

#[tauri::command]
pub async fn browser_control(
    app: AppHandle, input: BrowserControlInput,
    state: State<'_, Arc<AppState>>, window: Window,
) -> Result<AppResult<BrowserMeta>, String> {
    let token = match station_token(&state, &window) {
        Ok(token) => token,
        Err(error) => return Ok(AppResult { ok: false, data: None, error: error.error }),
    };
    let station = state.station.client().clone();
    Ok(browser_control_with_station(app, input, station, token).await)
}

pub(crate) async fn browser_control_with_station(
    app: AppHandle, input: BrowserControlInput,
    station: crate::application::station_runtime::client::StationClient, token: String,
) -> AppResult<BrowserMeta> {
    let list_station = station.clone();
    let list_token = token.clone();
    let list_request = agent::ListBrowserSessionsRequest { conversation_id: input.conversation_id.clone(), ..Default::default() };
    let listed = match tauri::async_runtime::spawn_blocking(move ||
        session_rpc::list(&list_station, &list_token, &list_request)
    ).await {
        Ok(result) => result,
        Err(error) => return AppResult::fail(ErrorCode::InternalError, format!("read browser control inventory: {error}"), None),
    };
    if !listed.ok {
        return AppResult { ok: false, data: None, error: listed.error };
    }
    let sessions = match agent::ListBrowserSessionsResponse::decode(listed.data.unwrap_or_default().as_slice()) {
        Ok(response) => response.sessions,
        Err(error) => return AppResult::fail(ErrorCode::InvalidArgument, format!("decode browser inventory: {error}"), None),
    };
    let Some(original) = sessions.iter().find(|row| row.session_id == input.session_id &&
        row.handoff.as_ref().is_some_and(|handoff| handoff.request_id == input.request_id)) else {
        return AppResult::fail(ErrorCode::InvalidArgument, "The original task browser handoff is unavailable.", None);
    };
    let handoff = original.handoff.as_ref().expect("matched handoff");
    let repeated = original.lease_version == input.expected_lease_version.saturating_add(1) &&
        ((input.action == "takeover" && handoff.state == "human") ||
         (input.action == "return" && handoff.state == "returned" && handoff.tab_id == input.tab_id));
    if !repeated && (original.lease_version != input.expected_lease_version ||
        match input.action.as_str() {
            "takeover" => handoff.state != "waiting" || handoff.tab_id != input.tab_id,
            "return" => handoff.state != "human" || handoff.tab_id != input.tab_id,
            "replace" => handoff.state != "waiting" && handoff.state != "human",
            _ => true,
        }) {
        return AppResult::fail(ErrorCode::InvalidArgument, "Browser control changed; reload its original pending task.", None);
    }
    let target_id = if input.action == "replace" { input.replacement_session_id.clone() } else { input.session_id.clone() };
    if !sessions.iter().any(|row| row.session_id == target_id && row.device_id == original.device_id) {
        return AppResult::fail(ErrorCode::InvalidArgument, "Use this task's browser on the original device.", None);
    }
    let worker = match browser::inspect(&target_id).await {
        Ok(meta) => meta,
        Err(error) => return browser_fail(error),
    };
    if !worker.tabs.iter().any(|tab| tab.tab_id == input.tab_id) {
        return AppResult::fail(ErrorCode::InvalidArgument, "The selected browser tab is no longer alive.", None);
    }
    if input.action == "replace" {
        let selected = sessions.iter().find(|row| row.session_id == target_id).expect("matched target");
        let origin = worker.tabs.iter().find(|tab| tab.tab_id == input.tab_id)
            .and_then(|tab| reqwest::Url::parse(&tab.url).ok()).map(|url| url.origin().ascii_serialization());
        if origin.as_deref() != Some(handoff.origin.as_str()) ||
            (selected.session_id != original.session_id && selected.handoff.is_some()) {
            return AppResult::fail(ErrorCode::InvalidArgument, "Select an available tab from the original site.", None);
        }
    }
    let expected_worker_version = if input.action == "replace" { worker.lease_version } else { input.expected_lease_version };
    let Some(receipt_version) = input.expected_lease_version.checked_add(1) else {
        return AppResult::fail(ErrorCode::InvalidArgument, "Browser lease version is invalid.", None);
    };
    let request_id = input.request_id.clone();
    let expected_tab_id = input.tab_id.clone();
    let return_to_agent = input.action == "return";
    let result = browser::transfer_control(app, &target_id, expected_worker_version, &request_id,
        receipt_version, &expected_tab_id, return_to_agent,
        move |tabs| async move {
            let request = agent::UpdateBrowserSessionRequest {
                session_id: input.session_id,
                expected_lease_version: input.expected_lease_version,
                handoff_request_id: input.request_id,
                control_action: input.action,
                tab_id: input.tab_id,
                replacement_session_id: input.replacement_session_id,
                tabs,
                ..Default::default()
            };
            let result = tauri::async_runtime::spawn_blocking(move ||
                session_rpc::update(&station, &token, &request)
            ).await.map_err(|error| browser::BrowserError { code: "BROWSER_CONTROL_COMMIT_FAILED",
                message: format!("Browser control receipt is unknown: {error}") })?;
            if !result.ok {
                return Err(browser::BrowserError { code: "BROWSER_CONTROL_COMMIT_FAILED",
                    message: format!("The original browser handoff could not be confirmed: {:?}", result.error) });
            }
            let response = agent::UpdateBrowserSessionResponse::decode(result.data.unwrap_or_default().as_slice())
                .map_err(|error| browser::BrowserError { code: "BROWSER_CONTROL_COMMIT_FAILED", message: error.to_string() })?;
            response.session.ok_or_else(|| browser::BrowserError { code: "BROWSER_CONTROL_COMMIT_FAILED",
                message: "Station did not return the original browser control receipt".to_string() })
        }).await;
    match result {
        Ok(meta) => AppResult::success(meta),
        Err(error) => browser_fail(error),
    }
}

// ── Station metadata proxies (authenticated proto) ──────────────────────

fn station_token(
    state: &State<'_, Arc<AppState>>,
    window: &Window,
) -> Result<String, AppResult<Vec<u8>>> {
    let token = session_resolver::token_for_window(state.inner(), window).unwrap_or_default();
    if token.trim().is_empty() {
        return Err(AppResult::fail(
            ErrorCode::Unauthorized,
            "authentication required",
            None,
        ));
    }
    Ok(token)
}

#[derive(Debug, Deserialize)]
pub struct AgentBrowserCreateInput {
    session_id: String,
    conversation_id: String,
    #[serde(default)]
    turn_id: String,
    device_id: String,
    engine: String,
}

#[tauri::command]
pub fn agent_browser_session_create(
    input: AgentBrowserCreateInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<Vec<u8>> {
    let token = match station_token(&state, &window) { Ok(token) => token, Err(error) => return error };
    let request = agent::CreateBrowserSessionRequest {
        session_id: input.session_id,
        conversation_id: input.conversation_id,
        turn_id: input.turn_id,
        device_id: input.device_id,
        engine: input.engine,
    };
    session_rpc::create(state.station.client(), &token, &request)
}

#[derive(Debug, Deserialize)]
pub struct AgentBrowserTabInput {
    #[allow(dead_code)]
    tab_id: String,
    #[allow(dead_code)]
    generation: u64,
    #[allow(dead_code)]
    url: String,
    #[allow(dead_code)]
    title: String,
}

#[derive(Debug, Deserialize)]
pub struct AgentBrowserUpdateInput {
    session_id: String,
    status: i32,
    lease: i32,
    #[serde(default)]
    tabs: Vec<AgentBrowserTabInput>,
    #[serde(default)]
    expected_lease_version: u64,
}

#[tauri::command]
pub fn agent_browser_session_update(
    input: AgentBrowserUpdateInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<Vec<u8>> {
    let token = match station_token(&state, &window) { Ok(token) => token, Err(error) => return error };
    let tabs = input
        .tabs
        .into_iter()
        .map(|tab| agent::BrowserTab {
            tab_id: tab.tab_id,
            generation: tab.generation,
            url: tab.url,
            title: tab.title,
        })
        .collect();
    let request = agent::UpdateBrowserSessionRequest {
        session_id: input.session_id,
        status: input.status,
        lease: input.lease,
        tabs,
        expected_lease_version: input.expected_lease_version,
        ..Default::default()
    };
    session_rpc::update(state.station.client(), &token, &request)
}

#[derive(Debug, Deserialize)]
pub struct AgentBrowserListInput {
    conversation_id: String,
}

#[tauri::command]
pub fn agent_browser_session_list(
    input: AgentBrowserListInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<Vec<u8>> {
    let token = match station_token(&state, &window) { Ok(token) => token, Err(error) => return error };
    let request = agent::ListBrowserSessionsRequest {
        conversation_id: input.conversation_id,
        ..Default::default()
    };
    session_rpc::list(state.station.client(), &token, &request)
}

#[derive(Debug, Deserialize)]
pub struct AgentBrowserReconcileInput {
    device_id: String,
    #[serde(default)]
    live_session_ids: Vec<String>,
}

#[tauri::command]
pub fn agent_browser_session_reconcile(
    input: AgentBrowserReconcileInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<Vec<u8>> {
    let token = match station_token(&state, &window) { Ok(token) => token, Err(error) => return error };
    let request = agent::ReconcileBrowserSessionsRequest {
        device_id: input.device_id,
        live_session_ids: input.live_session_ids,
    };
    session_rpc::reconcile(state.station.client(), &token, &request)
}

// Station proxies receive snake_case fields from the TS layer, unlike the
// local worker commands which use camelCase. A dedicated input keeps the two
// wire contracts from sharing a struct that silently drops `session_id`.
#[derive(Debug, Deserialize)]
pub struct AgentBrowserSessionInput {
    session_id: String,
}

#[tauri::command]
pub fn agent_browser_session_remove(
    input: AgentBrowserSessionInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<Vec<u8>> {
    let token = match station_token(&state, &window) { Ok(token) => token, Err(error) => return error };
    let request = agent::RemoveBrowserSessionRequest {
        session_id: input.session_id,
    };
    session_rpc::remove(state.station.client(), &token, &request)
}

fn browser_fail<T: Serialize>(error: browser::BrowserError) -> AppResult<T> {
    let code = match error.code {
        "BROWSER_INVALID_ARGUMENT" => ErrorCode::InvalidArgument,
        "BROWSER_HOST_UNAVAILABLE" => ErrorCode::Unavailable,
        "BROWSER_SNAPSHOT_REF_STALE" | "BROWSER_HUMAN_TAKEOVER_HELD" |
        "BROWSER_CONTROL_LEASE_STALE" | "BROWSER_FRESH_SCREENSHOT_REQUIRED" => ErrorCode::Conflict,
        _ => ErrorCode::InternalError,
    };
    AppResult::fail(code, error.message, Some(serde_json::json!({ "code": error.code })))
}
