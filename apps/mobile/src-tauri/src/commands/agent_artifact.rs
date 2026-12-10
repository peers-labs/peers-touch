use crate::error::{MobileError, MobileResult};
use crate::platform::secure_storage::SecureStorage;
use crate::runtime::oauth::session::authenticated_native_session;
use crate::runtime::reliability::ReliabilityRuntime;
use crate::runtime::station_transport::artifact::{self, ArtifactTarget};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime, State};
use tauri_plugin_peers_platform_permissions::{
    NativeFileActionRequest, NativeSystemActionState, PlatformPermissions,
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ArtifactInput {
    station_peer_id: String,
    actor_ptid: String,
    session_id: String,
    request_id: String,
    operation: String,
    target: ArtifactTarget,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactResult {
    state: String,
    reason: String,
    name: String,
    content_type: String,
    text: Option<String>,
}

#[tauri::command]
pub async fn agent_artifact<R: Runtime>(
    app: AppHandle<R>,
    storage: State<'_, SecureStorage>,
    runtime: State<'_, ReliabilityRuntime>,
    input: ArtifactInput,
) -> MobileResult<ArtifactResult> {
    ulid::Ulid::from_string(&input.request_id)
        .map_err(|_| MobileError::invalid_input("mobile.agent.artifactRequestInvalid"))?;
    let kind = match input.operation.as_str() {
        "read" => None,
        "download" => Some("save_copy"),
        "share" => Some("share"),
        _ => {
            return Err(MobileError::invalid_input(
                "mobile.agent.artifactRequestInvalid",
            ))
        }
    };
    let active = runtime
        .active_for_scope(&input.station_peer_id, &input.actor_ptid)
        .map_err(|_| MobileError::invalid_input("mobile.agent.scopeSuperseded"))?;
    let generation = active.runtime_generation();
    let session = authenticated_native_session(
        &storage,
        &input.station_peer_id,
        &input.actor_ptid,
        &input.session_id,
    )?;
    let original = artifact::read(&session, &input.actor_ptid, &input.target).await?;
    let check = || -> MobileResult<()> {
        authenticated_native_session(
            &storage,
            &input.station_peer_id,
            &input.actor_ptid,
            &input.session_id,
        )?;
        let current = runtime
            .active_for_scope(&input.station_peer_id, &input.actor_ptid)
            .map_err(|_| MobileError::invalid_input("mobile.agent.scopeSuperseded"))?;
        if current.runtime_generation() != generation {
            return Err(MobileError::invalid_input("mobile.agent.scopeSuperseded"));
        }
        Ok(())
    };
    check()?;
    if let Some(kind) = kind {
        let root = app
            .path()
            .app_cache_dir()
            .map_err(|_| MobileError::invalid_input("mobile.agent.artifactStageFailed"))?
            .join("peers-touch-file-handoff");
        let worker_root = root.clone();
        let (mut copy, name, mime) = tauri::async_runtime::spawn_blocking(move || {
            let copy = original.stage_copy(&worker_root)?;
            Ok::<_, MobileError>((copy, original.name, original.mime))
        })
        .await
        .map_err(|_| MobileError::invalid_input("mobile.agent.artifactStageFailed"))??;
        check()?;
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|_| MobileError::invalid_input("mobile.agent.artifactRequestInvalid"))?
            .as_millis() as u64;
        // A callback can be lost after the external app acquired its URI.
        if kind == "share" { copy.retain_external_handoff(); }
        let outcome = app
            .state::<PlatformPermissions<R>>()
            .execute_file_action(NativeFileActionRequest {
                request_id: &input.request_id,
                kind,
                local_path: copy.path().to_str().ok_or_else(|| {
                    MobileError::invalid_input("mobile.agent.artifactFilenameInvalid")
                })?,
                mime_type: &mime,
                deadline_ms: now.saturating_add(300_000),
                capability_sequence: None,
                capability_control: None,
            })
            .await
            .map_err(|_| MobileError::invalid_input("mobile.agent.artifactOutputFailed"))?;
        if outcome.request_id != input.request_id {
            return Err(MobileError::invalid_input(
                "mobile.agent.artifactCallbackStale",
            ));
        }
        check()?;
        return Ok(ArtifactResult {
            state: match outcome.state {
                NativeSystemActionState::Completed => "completed",
                NativeSystemActionState::Cancelled => "cancelled",
                NativeSystemActionState::Unavailable => "unavailable",
                NativeSystemActionState::Failed => "failed",
            }
            .into(),
            reason: outcome.reason.unwrap_or_default(),
            name,
            content_type: mime,
            text: None,
        });
    }
    let text = original.text().map(String::from);
    Ok(ArtifactResult {
        state: "ready".into(),
        reason: String::new(),
        name: original.name,
        content_type: original.mime,
        text,
    })
}

#[tauri::command]
pub async fn agent_artifact_cancel<R: Runtime>(
    app: AppHandle<R>,
    request_id: String,
) -> MobileResult<()> {
    ulid::Ulid::from_string(&request_id)
        .map_err(|_| MobileError::invalid_input("mobile.agent.artifactRequestInvalid"))?;
    app.state::<PlatformPermissions<R>>()
        .cancel_file_action(&request_id)
        .await
        .map_err(|_| MobileError::invalid_input("mobile.agent.artifactOutputFailed"))
}
