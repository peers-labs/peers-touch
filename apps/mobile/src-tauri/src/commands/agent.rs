use serde::{Deserialize, Serialize};
use tauri::State;
use tauri::{AppHandle, Runtime};

use crate::error::{MobileError, MobileResult};
use crate::platform::secure_storage::SecureStorage;
use crate::runtime::oauth::session::authenticated_native_session;
use crate::runtime::reliability::{agent, ReliabilityRuntime};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentMaterialInput {
    station_peer_id: String,
    actor_ptid: String,
    session_id: String,
    conversation_id: String,
    handle: String,
    operation: String,
}

#[tauri::command]
pub async fn agent_material<R: Runtime>(
    app: AppHandle<R>,
    storage: State<'_, SecureStorage>,
    input: AgentMaterialInput,
) -> MobileResult<crate::runtime::station_transport::material::MaterialResult> {
    use crate::platform::media_picker::{agent_staged_file, discard_agent_staged_file};
    use crate::runtime::station_transport::material::{transfer, MaterialResult};
    authenticated_native_session(
        &storage,
        &input.station_peer_id,
        &input.actor_ptid,
        &input.session_id,
    )?;
    if input.operation == "discard" {
        discard_agent_staged_file(
            &app,
            &input.station_peer_id,
            &input.actor_ptid,
            &input.handle,
        )?;
        return Ok(MaterialResult::failed(""));
    }
    if !matches!(input.operation.as_str(), "upload" | "resolve") {
        return Err(MobileError::invalid_input("invalid material operation"));
    }
    let file = match agent_staged_file(
        &app,
        &input.station_peer_id,
        &input.actor_ptid,
        &input.handle,
    ) {
        Ok(file) => file,
        Err(error) => {
            return Ok(MaterialResult::failed(
                if error.message == "mobile.agent.materialUnsupported" {
                    "mobile.agent.materialUnsupported"
                } else {
                    "mobile.agent.materialSourceChanged"
                },
            ))
        }
    };
    let session = authenticated_native_session(
        &storage,
        &input.station_peer_id,
        &input.actor_ptid,
        &input.session_id,
    )?;
    let result = transfer(
        &session,
        &input.actor_ptid,
        &input.conversation_id,
        &input.handle,
        file,
        input.operation == "upload",
    )
    .await?;
    authenticated_native_session(
        &storage,
        &input.station_peer_id,
        &input.actor_ptid,
        &input.session_id,
    )?;
    Ok(result)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentCommandInput {
    station_peer_id: String,
    actor_ptid: String,
    session_id: String,
    command_bytes: Vec<u8>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentReconcileInput {
    station_peer_id: String,
    actor_ptid: String,
    session_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentReplicaInput {
    station_peer_id: String,
    actor_ptid: String,
    session_id: String,
    runtime_generation: u64,
    operation: String,
    key: String,
    value: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentReplicaResult {
    value: Option<String>,
    keys: Vec<String>,
}

#[tauri::command]
pub fn agent_replica(
    runtime: State<'_, ReliabilityRuntime>,
    storage: State<'_, SecureStorage>,
    input: AgentReplicaInput,
) -> MobileResult<AgentReplicaResult> {
    authenticated_native_session(
        &storage,
        &input.station_peer_id,
        &input.actor_ptid,
        &input.session_id,
    )?;
    runtime
        .with_agent_replica(
            &input.station_peer_id,
            &input.actor_ptid,
            input.runtime_generation,
            |drafts| {
                let mut result = AgentReplicaResult {
                    value: None,
                    keys: vec![],
                };
                match input.operation.as_str() {
                    "get" => result.value = drafts.replica_get(&input.key)?,
                    "set" => drafts.replica_set(
                        &input.key,
                        input.value.as_deref().ok_or_else(|| {
                            crate::runtime::reliability::ReliabilityError::invalid(
                                "Agent replica value required",
                            )
                        })?,
                    )?,
                    "remove" => drafts.replica_remove(&input.key)?,
                    "keys" => result.keys = drafts.replica_keys(&input.key)?,
                    _ => {
                        return Err(crate::runtime::reliability::ReliabilityError::invalid(
                            "unknown Agent replica operation",
                        ))
                    }
                }
                Ok(result)
            },
        )
        .map_err(|error| MobileError::reliability(error.to_string()))
}

#[tauri::command]
pub async fn agent_command_submit(
    runtime: State<'_, ReliabilityRuntime>,
    storage: State<'_, SecureStorage>,
    input: AgentCommandInput,
) -> MobileResult<Vec<Vec<u8>>> {
    let _guard = runtime.agent_commands.lock().await;
    let session = authenticated_native_session(
        &storage,
        &input.station_peer_id,
        &input.actor_ptid,
        &input.session_id,
    )?;
    let active = runtime
        .active_for_admission(&input.station_peer_id, &input.actor_ptid)
        .map_err(|error| MobileError::reliability(error.to_string()))?;
    let generation = active.runtime_generation();
    let now = unix_ms()?;
    agent::admit(
        &active.ledger,
        &active.scope,
        generation,
        &input.command_bytes,
        now,
    )
    .map_err(|error| MobileError::ledger(error.to_string()))?;
    let results = agent::reconcile(
        &active.ledger,
        &agent::NativeAgentCommandTransport(session),
        generation,
        now,
        true,
    )
    .await
    .map_err(|error| MobileError::ledger(error.to_string()))?;
    authenticated_native_session(
        &storage,
        &input.station_peer_id,
        &input.actor_ptid,
        &input.session_id,
    )?;
    Ok(results)
}

#[tauri::command]
pub async fn agent_command_reconcile(
    runtime: State<'_, ReliabilityRuntime>,
    storage: State<'_, SecureStorage>,
    input: AgentReconcileInput,
) -> MobileResult<Vec<Vec<u8>>> {
    let _guard = runtime.agent_commands.lock().await;
    let session = authenticated_native_session(
        &storage,
        &input.station_peer_id,
        &input.actor_ptid,
        &input.session_id,
    )?;
    let active = runtime
        .active_for_scope(&input.station_peer_id, &input.actor_ptid)
        .map_err(|error| MobileError::reliability(error.to_string()))?;
    let generation = active.runtime_generation();
    let allow_dispatch = runtime
        .active_for_admission(&input.station_peer_id, &input.actor_ptid)
        .is_ok();
    let results = agent::reconcile(
        &active.ledger,
        &agent::NativeAgentCommandTransport(session),
        generation,
        unix_ms()?,
        allow_dispatch,
    )
    .await
    .map_err(|error| MobileError::ledger(error.to_string()))?;
    authenticated_native_session(
        &storage,
        &input.station_peer_id,
        &input.actor_ptid,
        &input.session_id,
    )?;
    Ok(results)
}

fn unix_ms() -> MobileResult<i64> {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .ok()
        .and_then(|duration| i64::try_from(duration.as_millis()).ok())
        .ok_or_else(|| MobileError::reliability("current time is unavailable"))
}
