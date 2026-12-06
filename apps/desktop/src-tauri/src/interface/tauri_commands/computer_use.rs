use crate::application::{computer_use, session_resolver};
use crate::contracts::{
    AgentComputerUseExpandInput, AgentComputerUsePauseInput, AgentComputerUseReturnInput,
    AgentComputerUseStopInput, StubPayload,
};
use crate::error::{AppResult, ErrorCode};
use crate::state::AppState;
use std::sync::Arc;
use tauri::{Manager, State, Window};

fn actor(state: &Arc<AppState>, window: &Window) -> Result<String, String> {
    let token = session_resolver::token_for_window(state, window).unwrap_or_default();
    let ptid = session_resolver::ptid_for_window(state, window).unwrap_or_default();
    if token.trim().is_empty() || ptid.is_empty() {
        return Err("authentication required".into());
    }
    Ok(ptid)
}

#[tauri::command]
pub fn agent_computer_use_status(
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let ptid = match actor(state.inner(), &window) {
        Ok(ptid) => ptid,
        Err(error) => return AppResult::fail(ErrorCode::Unauthorized, error, None),
    };
    match computer_use::snapshots(&ptid) {
        Ok(sessions) => {
            let error = computer_use::readiness().err();
            let sessions: Vec<_> = sessions.iter().map(|snapshot|
                computer_use::window::project_snapshot(window.app_handle(), snapshot)).collect();
            AppResult::success(StubPayload {
                command: "agent_computer_use_status".into(),
                status: serde_json::json!({
                    "available":error.is_none(), "reason":error, "sessions":sessions,
                    "macPermissions":computer_use::mac_permissions(),
                    "presentation":computer_use::window::presentation(&window),
                })
                .to_string(),
            })
        }
        Err(error) => AppResult::fail(ErrorCode::InternalError, error, None),
    }
}

#[tauri::command]
pub async fn agent_computer_use_request_permissions(
    input: Option<PermissionRequestInput>,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> Result<AppResult<StubPayload>, String> {
    let ptid = match actor(state.inner(), &window) {
        Ok(ptid) => ptid,
        Err(error) => return Ok(AppResult::fail(ErrorCode::Unauthorized, error, None)),
    };
    let input = input.unwrap_or_default();
    let result = computer_use::request_mac_permissions(
        window.app_handle(), &ptid, input.session_ref.as_deref(), input.direct_capture,
    ).await;
    if actor(state.inner(), &window).as_deref() != Ok(ptid.as_str()) {
        return Ok(AppResult::fail(ErrorCode::Unauthorized, "authentication changed", None));
    }
    Ok(match result {
        Ok(()) => agent_computer_use_status(state, window),
        Err(error) => AppResult::fail(ErrorCode::Conflict, error, None),
    })
}

#[derive(Default, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PermissionRequestInput {
    #[serde(default)]
    direct_capture: bool,
    session_ref: Option<String>,
}

#[tauri::command]
pub fn agent_computer_use_pause(
    input: AgentComputerUsePauseInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let ptid = match actor(state.inner(), &window) {
        Ok(ptid) => ptid,
        Err(error) => return AppResult::fail(ErrorCode::Unauthorized, error, None),
    };
    match computer_use::set_paused(&ptid, &input.session_ref, input.paused) {
        Ok(()) => agent_computer_use_status(state, window),
        Err(error) => AppResult::fail(ErrorCode::Conflict, error, None),
    }
}

#[tauri::command]
pub async fn agent_computer_use_stop(
    input: AgentComputerUseStopInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> Result<AppResult<StubPayload>, String> {
    let ptid = match actor(state.inner(), &window) {
        Ok(ptid) => ptid,
        Err(error) => return Ok(AppResult::fail(ErrorCode::Unauthorized, error, None)),
    };
    let state = state.inner().clone();
    let token = session_resolver::token_for_window(&state, &window).unwrap_or_default();
    let app = window.app_handle().clone();
    Ok(
        match tauri::async_runtime::spawn_blocking(move || {
            let result = computer_use::control::stop_request(&state, &ptid, input.session_ref.trim(), &token);
            if let Some(value) = result
                .data
                .as_ref()
                .and_then(|data| serde_json::from_str::<serde_json::Value>(&data.status).ok())
            {
                computer_use::window::publish(&app, &ptid, value);
            }
            result
        })
        .await
        {
            Ok(result) => result,
            Err(error) => AppResult::fail(ErrorCode::InternalError, error.to_string(), None),
        },
    )
}

#[tauri::command]
pub fn agent_computer_use_open(
    input: AgentComputerUseStopInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let ptid = match actor(state.inner(), &window) {
        Ok(ptid) => ptid,
        Err(error) => return AppResult::fail(ErrorCode::Unauthorized, error, None),
    };
    command_result(
        "agent_computer_use_open",
        computer_use::window::reopen(window.app_handle(), &ptid, &input.session_ref),
    )
}

#[tauri::command]
pub fn agent_computer_use_expand(
    input: AgentComputerUseExpandInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let ptid = match actor(state.inner(), &window) {
        Ok(ptid) => ptid,
        Err(error) => return AppResult::fail(ErrorCode::Unauthorized, error, None),
    };
    match computer_use::window::set_expanded(
        window.app_handle(), &ptid, &window, input.expanded, Some(input.expected_revision), Some(input.intent),
    ) {
        Ok(value) => AppResult::success(StubPayload {
            command: "agent_computer_use_expand".into(),
            status: serde_json::to_string(&value).unwrap(),
        }),
        Err(error) => AppResult::fail(ErrorCode::Conflict, error, None),
    }
}

#[tauri::command]
pub fn agent_computer_use_hide(
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    if let Err(error) = actor(state.inner(), &window) {
        return AppResult::fail(ErrorCode::Unauthorized, error, None);
    }
    if let Some(session_ref) = window.label().strip_prefix("computer-use-mirror-") {
        return command_result("agent_computer_use_hide",
            computer_use::mirror::hide(window.app_handle(), session_ref));
    }
    command_result(
        "agent_computer_use_hide",
        computer_use::window::hide(&window),
    )
}

#[tauri::command]
pub fn agent_computer_use_mirror(
    input: AgentComputerUseStopInput, state: State<'_, Arc<AppState>>, window: Window,
) -> AppResult<StubPayload> {
    let ptid = match actor(state.inner(), &window) {
        Ok(ptid) => ptid,
        Err(error) => return AppResult::fail(ErrorCode::Unauthorized, error, None),
    };
    command_result("agent_computer_use_mirror",
        computer_use::mirror::open(window.app_handle(), &ptid, &input.session_ref))
}

#[tauri::command]
pub fn agent_computer_use_frame(
    state: State<'_, Arc<AppState>>, window: Window,
) -> AppResult<StubPayload> {
    let ptid = match actor(state.inner(), &window) {
        Ok(ptid) => ptid,
        Err(error) => return AppResult::fail(ErrorCode::Unauthorized, error, None),
    };
    match computer_use::mirror::frame(window.app_handle(), &ptid, &window) {
        Ok(frame) => AppResult::success(StubPayload {
            command: "agent_computer_use_frame".into(), status: serde_json::to_string(&frame).unwrap(),
        }),
        Err(error) => AppResult::fail(ErrorCode::Conflict, error, None),
    }
}

#[tauri::command]
pub fn agent_computer_use_return(
    input: AgentComputerUseReturnInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let ptid = match actor(state.inner(), &window) {
        Ok(ptid) => ptid,
        Err(error) => return AppResult::fail(ErrorCode::Unauthorized, error, None),
    };
    command_result(
        "agent_computer_use_return",
        computer_use::window::return_to_task(
            window.app_handle(),
            &ptid,
            &window,
            &input.conversation_id,
        ),
    )
}

fn command_result(command: &str, result: Result<(), String>) -> AppResult<StubPayload> {
    match result {
        Ok(()) => AppResult::success(StubPayload {
            command: command.into(),
            status: "{}".into(),
        }),
        Err(error) => AppResult::fail(ErrorCode::Conflict, error, None),
    }
}

#[cfg(test)]
mod permission_tests {
    use super::PermissionRequestInput;

    #[test]
    fn direct_capture_requires_an_explicit_existing_host_request() {
        let basic: PermissionRequestInput = serde_json::from_str("{}").unwrap();
        assert!(!basic.direct_capture);
        assert!(basic.session_ref.is_none());
        let explicit: PermissionRequestInput = serde_json::from_str(
            r#"{"direct_capture":true,"session_ref":"original-session"}"#,
        ).unwrap();
        assert!(explicit.direct_capture);
        assert_eq!(explicit.session_ref.as_deref(), Some("original-session"));
        assert!(serde_json::from_str::<PermissionRequestInput>(
            r#"{"direct_capture":true,"pid":123,"window_id":456}"#,
        ).is_err());
    }
}
