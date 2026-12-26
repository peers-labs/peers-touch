use std::sync::Arc;

use tauri::{State, Window};

use crate::application::tool_grant::{
    self, ToolGrantListInput, ToolGrantRevokeInput,
};
use crate::application::session_resolver;
use crate::error::{AppResult, ErrorCode};
use crate::state::AppState;

fn authenticated_token(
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

#[tauri::command]
pub fn agent_tool_grant_list(
    input: ToolGrantListInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<Vec<u8>> {
    match authenticated_token(&state, &window) {
        Ok(token) => tool_grant::list_tool_grants(state.station.client(), input, &token),
        Err(error) => error,
    }
}

#[tauri::command]
pub fn agent_tool_grant_revoke(
    input: ToolGrantRevokeInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<Vec<u8>> {
    match authenticated_token(&state, &window) {
        Ok(token) => tool_grant::revoke_tool_grant(state.station.client(), input, &token),
        Err(error) => error,
    }
}
