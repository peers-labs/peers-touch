use crate::application::provider as application_provider;
use crate::application::session_resolver;
use crate::contracts::{
    ProviderCheckInput, ProviderCreateInput, ProviderIdInput, ProviderModelDiscoverInput,
    ProviderUpdateInput, StubPayload,
};
use crate::error::{AppResult, ErrorCode};
use crate::state::AppState;
use serde::Deserialize;
use std::sync::Arc;
use tauri::{State, Window};

fn resolve_auth(
    state: &State<'_, Arc<AppState>>,
    window: &Window,
) -> Result<(String, String), AppResult<StubPayload>> {
    let scope = session_resolver::ptid_for_window(state.inner(), window).unwrap_or_default();
    let scope = scope.trim().to_string();
    if scope.is_empty() {
        return Err(AppResult::fail(
            ErrorCode::Unauthorized,
            "No active session",
            None,
        ));
    }

    let token = session_resolver::token_for_window(state.inner(), window).unwrap_or_default();
    let token = token.trim().to_string();
    if token.is_empty() {
        return Err(AppResult::fail(
            ErrorCode::Unauthorized,
            "No auth token available",
            None,
        ));
    }

    Ok((scope, token))
}

#[tauri::command]
pub fn provider_list(state: State<'_, Arc<AppState>>, window: Window) -> AppResult<StubPayload> {
    let (scope, token) = match resolve_auth(&state, &window) {
        Ok(auth) => auth,
        Err(error) => return error,
    };
    application_provider::provider_list(state.station.client(), &scope, &token)
}

#[tauri::command]
pub fn provider_runtime_default_get(
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let (_, token) = match resolve_auth(&state, &window) {
        Ok(auth) => auth,
        Err(error) => return error,
    };
    application_provider::runtime_default_get(state.station.client(), &token)
}

#[derive(Debug, Deserialize)]
pub struct RuntimeDefaultCommandInput {
    #[serde(default)]
    pub provider_id: String,
    #[serde(default)]
    pub model_id: String,
    #[serde(default)]
    pub expected_revision: i64,
    pub execution_selection: Option<crate::contracts::AgentExecutionSelectionInput>,
}

#[tauri::command]
pub fn provider_runtime_default_set(
    input: RuntimeDefaultCommandInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let (_, token) = match resolve_auth(&state, &window) {
        Ok(auth) => auth,
        Err(error) => return error,
    };
    application_provider::runtime_default_set(
        state.station.client(),
        &token,
        application_provider::RuntimeDefaultInput {
            provider_id: input.provider_id,
            model_id: input.model_id,
            expected_revision: input.expected_revision,
            execution_selection: input.execution_selection,
        },
    )
}

#[tauri::command]
pub fn provider_get(
    input: ProviderIdInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let (scope, token) = match resolve_auth(&state, &window) {
        Ok(auth) => auth,
        Err(error) => return error,
    };
    application_provider::provider_get(state.station.client(), &scope, &token, input)
}

#[tauri::command]
pub fn provider_update(
    input: ProviderUpdateInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let (scope, token) = match resolve_auth(&state, &window) {
        Ok(auth) => auth,
        Err(error) => return error,
    };
    application_provider::provider_update(state.station.client(), &scope, &token, input)
}

#[tauri::command]
pub fn provider_check(
    input: ProviderCheckInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let (scope, token) = match resolve_auth(&state, &window) {
        Ok(auth) => auth,
        Err(error) => return error,
    };
    application_provider::provider_check(state.station.client(), &scope, &token, input)
}

#[tauri::command]
pub fn provider_policy(
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let (_, token) = match resolve_auth(&state, &window) {
        Ok(auth) => auth,
        Err(error) => return error,
    };
    application_provider::provider_policy(state.station.client(), &token)
}

#[tauri::command]
pub fn provider_personal_list(
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let (_, token) = match resolve_auth(&state, &window) {
        Ok(auth) => auth,
        Err(error) => return error,
    };
    application_provider::provider_personal_list(state.station.client(), &token)
}

#[tauri::command]
pub fn provider_personal_get(
    input: ProviderIdInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let (_, token) = match resolve_auth(&state, &window) {
        Ok(auth) => auth,
        Err(error) => return error,
    };
    application_provider::provider_personal_get(
        state.station.client(),
        &token,
        input,
    )
}

#[tauri::command]
pub fn provider_create(
    input: ProviderCreateInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let (scope, token) = match resolve_auth(&state, &window) {
        Ok(auth) => auth,
        Err(error) => return error,
    };
    application_provider::provider_create(state.station.client(), &scope, &token, input)
}

#[tauri::command]
pub fn provider_delete(
    input: ProviderIdInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let (scope, token) = match resolve_auth(&state, &window) {
        Ok(auth) => auth,
        Err(error) => return error,
    };
    application_provider::provider_delete(state.station.client(), &scope, &token, input)
}

#[tauri::command]
pub fn provider_apply_preset(
    _input: ProviderIdInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let (_scope, _token) = match resolve_auth(&state, &window) {
        Ok(auth) => auth,
        Err(error) => return error,
    };
    AppResult::fail(
        ErrorCode::InvalidArgument,
        "provider_apply_preset is deprecated; providers are managed on Station",
        None,
    )
}

#[tauri::command]
pub fn provider_list_available_models(
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let (scope, token) = match resolve_auth(&state, &window) {
        Ok(auth) => auth,
        Err(error) => return error,
    };
    application_provider::provider_list_available_models(state.station.client(), &scope, &token)
}

#[tauri::command]
pub fn model_discover(
    input: ProviderModelDiscoverInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let (scope, token) = match resolve_auth(&state, &window) {
        Ok(auth) => auth,
        Err(error) => return error,
    };
    application_provider::model_discover(state.station.client(), &scope, &token, &input.provider_id)
}

#[derive(Debug, Deserialize)]
pub struct ModelToggleInput {
    pub provider_id: String,
    pub model_id: String,
    pub enabled: bool,
}

#[tauri::command]
pub fn model_toggle(
    input: ModelToggleInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let (_scope, token) = match resolve_auth(&state, &window) {
        Ok(auth) => auth,
        Err(error) => return error,
    };
    application_provider::model_toggle(
        state.station.client(),
        &token,
        &input.provider_id,
        &input.model_id,
        input.enabled,
    )
}

#[derive(Debug, Deserialize)]
pub struct ModelDeleteInput {
    pub provider_id: String,
    pub model_id: String,
}

#[tauri::command]
pub fn model_delete(
    input: ModelDeleteInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let (_scope, token) = match resolve_auth(&state, &window) {
        Ok(auth) => auth,
        Err(error) => return error,
    };
    application_provider::model_delete(
        state.station.client(),
        &token,
        &input.provider_id,
        &input.model_id,
    )
}

#[derive(Debug, Deserialize)]
pub struct ModelAddInput {
    pub provider_id: String,
    pub data: serde_json::Value,
}

#[tauri::command]
pub fn model_add(
    input: ModelAddInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let (_scope, token) = match resolve_auth(&state, &window) {
        Ok(auth) => auth,
        Err(error) => return error,
    };
    application_provider::model_add(
        state.station.client(),
        &token,
        &input.provider_id,
        &input.data,
    )
}

#[derive(Debug, Deserialize)]
pub struct ModelUpdateInput {
    pub provider_id: String,
    pub model_id: String,
    pub data: serde_json::Value,
}

#[tauri::command]
pub fn model_update(
    input: ModelUpdateInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let (_scope, token) = match resolve_auth(&state, &window) {
        Ok(auth) => auth,
        Err(error) => return error,
    };
    application_provider::model_update(
        state.station.client(),
        &token,
        &input.provider_id,
        &input.model_id,
        &input.data,
    )
}
