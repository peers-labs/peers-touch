use crate::application::session_resolver;
use crate::contracts::{
    SkillImportAddressInput, SkillImportGitHubInput, SkillImportZipInput, SkillMarketAddInput,
    SkillMarketDetailInput, SkillMarketIdInput, SkillMarketListInput, SkillMarketSyncInput,
    StubPayload,
};
use crate::error::{AppResult, ErrorCode};
use crate::state::AppState;
use serde::Deserialize;
use std::sync::Arc;
use tauri::{State, Window};

use crate::application::skills_market as application_skills_market;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManagedSkillResourceInput {
    pub skill_id: String,
    pub version: i64,
    pub path: String,
    pub content_hash: Option<String>,
}

fn token_or_unauthorized(
    state: &State<'_, Arc<AppState>>,
    window: &Window,
) -> Result<String, AppResult<StubPayload>> {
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
pub fn skills_import_url(
    input: SkillImportAddressInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = match token_or_unauthorized(&state, &window) {
        Ok(token) => token,
        Err(result) => return result,
    };
    application_skills_market::skills_import_url(state.station.client(), input, &token)
}

#[tauri::command]
pub fn skills_import_github(
    input: SkillImportGitHubInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = match token_or_unauthorized(&state, &window) {
        Ok(token) => token,
        Err(result) => return result,
    };
    application_skills_market::skills_import_github(state.station.client(), input, &token)
}

#[tauri::command]
pub fn skills_import_zip(
    input: SkillImportZipInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = match token_or_unauthorized(&state, &window) {
        Ok(token) => token,
        Err(result) => return result,
    };
    application_skills_market::skills_import_zip(state.station.client(), input, &token)
}

#[tauri::command]
pub fn skills_validate_zip(input: SkillImportZipInput) -> AppResult<StubPayload> {
    application_skills_market::skills_validate_zip(input)
}

#[tauri::command]
pub fn skills_managed_resource_read(input: ManagedSkillResourceInput) -> AppResult<StubPayload> {
    application_skills_market::skills_managed_resource_read(
        input.skill_id,
        input.version,
        input.path,
        input.content_hash,
    )
}

#[tauri::command]
pub fn skills_market_dir() -> AppResult<StubPayload> {
    application_skills_market::skills_market_dir()
}

#[tauri::command]
pub fn skills_market_open_dir() -> AppResult<StubPayload> {
    application_skills_market::skills_market_open_dir()
}

#[tauri::command]
pub fn skills_market_list() -> AppResult<StubPayload> {
    application_skills_market::skills_market_list()
}

#[tauri::command]
pub fn skills_market_add(input: SkillMarketAddInput) -> AppResult<StubPayload> {
    application_skills_market::skills_market_add(input)
}

#[tauri::command]
pub fn skills_market_remove(input: SkillMarketIdInput) -> AppResult<StubPayload> {
    application_skills_market::skills_market_remove(input)
}

#[tauri::command]
pub fn skills_market_sync(
    input: SkillMarketSyncInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    let actor = session_resolver::ptid_for_window(state.inner(), &window).unwrap_or_default();
    application_skills_market::skills_market_sync(state.station.client(), &actor, input, &token)
}

#[tauri::command]
pub fn skills_market_list_skills(
    input: SkillMarketListInput, state: State<'_, Arc<AppState>>, window: Window,
) -> AppResult<StubPayload> {
    let actor = session_resolver::ptid_for_window(state.inner(), &window).unwrap_or_default();
    application_skills_market::skills_market_list_skills(&actor, input)
}

#[tauri::command]
pub fn skills_market_detail(
    input: SkillMarketDetailInput, state: State<'_, Arc<AppState>>, window: Window,
) -> AppResult<StubPayload> {
    let actor = session_resolver::ptid_for_window(state.inner(), &window).unwrap_or_default();
    application_skills_market::skills_market_detail(&actor, input)
}

#[tauri::command]
pub fn skills_market_install(
    input: SkillMarketDetailInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = match token_or_unauthorized(&state, &window) {
        Ok(token) => token,
        Err(result) => return result,
    };
    let actor_ptid = session_resolver::ptid_for_window(state.inner(), &window).unwrap_or_default();
    application_skills_market::skills_market_install(
        state.station.client(),
        &actor_ptid,
        input,
        &token,
    )
}

#[tauri::command]
pub fn skills_market_uninstall(
    input: SkillMarketDetailInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = match token_or_unauthorized(&state, &window) {
        Ok(token) => token,
        Err(result) => return result,
    };
    let actor_ptid = session_resolver::ptid_for_window(state.inner(), &window).unwrap_or_default();
    application_skills_market::skills_market_uninstall(
        state.station.client(),
        &actor_ptid,
        input,
        &token,
    )
}
