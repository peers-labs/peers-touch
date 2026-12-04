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
                    "presentation":computer_use::window::presentation(&window),
                })
                .to_string(),
            })
        }
        Err(error) => AppResult::fail(ErrorCode::InternalError, error, None),
    }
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
            let result = stop_request(&state, &ptid, input.session_ref.trim(), &token);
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
    command_result(
        "agent_computer_use_hide",
        computer_use::window::hide(&window),
    )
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

fn stop_request(
    state: &Arc<AppState>,
    ptid: &str,
    session_ref: &str,
    token: &str,
) -> AppResult<StubPayload> {
    let local = match computer_use::stop_session(ptid, session_ref) {
        Ok(snapshot) => snapshot,
        Err(error) => return AppResult::fail(ErrorCode::Conflict, error, None),
    };
    let cancellation = crate::application::agent_turn::cancel_agent_turn(
        state.station.client(),
        &local.turn_id,
        token,
    );
    let response = cancellation
        .data
        .as_ref()
        .and_then(|data| serde_json::from_str::<serde_json::Value>(&data.status).ok());
    let confirmed = cancellation.ok
        && response
            .as_ref()
            .is_some_and(|response| cancellation_confirmed(response, &local.turn_id));
    // This acknowledges a control request, not successful cancellation. Both
    // authorities' actual outcomes remain explicit for the caller.
    AppResult::success(StubPayload {
        command: "agent_computer_use_stop".into(),
        status: serde_json::json!({
            "local": local,
            "station": {
                "confirmed": confirmed,
                "error": cancellation.error,
                "response": cancellation.data,
            },
        })
        .to_string(),
    })
}

fn cancellation_confirmed(response: &serde_json::Value, turn_id: &str) -> bool {
    response.get("ok").and_then(serde_json::Value::as_bool) == Some(true)
        && response.get("turn_id").and_then(serde_json::Value::as_str) == Some(turn_id)
        && response
            .get("status")
            .and_then(serde_json::Value::as_str)
            .is_some_and(|status| !status.is_empty())
}

#[cfg(test)]
mod tests {
    use super::cancellation_confirmed;
    use serde_json::json;

    #[test]
    fn stop_requires_original_turn_confirmation_from_station() {
        for response in [
            json!(null),
            json!({}),
            json!({"ok":true}),
            json!({"ok":true,"turn_id":"another","status":"cancelled"}),
            json!({"ok":false,"turn_id":"turn","status":"cancelled"}),
        ] {
            assert!(!cancellation_confirmed(&response, "turn"));
        }
        assert!(cancellation_confirmed(
            &json!({"ok":true,"turn_id":"turn","status":"cancelled"}),
            "turn"
        ));
    }
}
