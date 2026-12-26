use crate::application::desktop_executor_worker::CapabilityWorkerSupervisor;
use crate::application::agent_turn as application_agent_turn;
use crate::application::session_resolver;
use crate::contracts::{
    AgentConversationArchiveInput, AgentConversationCreateInput, AgentConversationGetInput,
    AgentConversationListInput, AgentConversationMessagesInput, AgentConversationRestoreInput,
    AgentConversationRuntimeRebindInput, AgentConversationRuntimeResetInput,
    AgentConversationUpdateInput, AgentEditAndResendInput,
    AgentExecuteTurnInput, AgentGroupCreateInput, AgentGroupDeleteInput, AgentGroupUpdateInput,
    AgentMessageTranslateInput, AgentRegenerateTurnInput, AgentRetryTurnInput,
    AgentSelectActiveBranchInput, AgentTaskArchiveInput, AgentTaskCreateInput, AgentTaskDeleteInput, AgentTaskListInput,
    AgentTaskStatusInput, AgentTaskSubtaskAddInput, AgentTaskSubtaskCompleteInput,
    RailOrderSetInput, UnifiedWorkListInput,
    AgentThreadCreateInput, AgentThreadListInput, AgentThreadMessagesInput,
    AgentTombstoneMessageInput, AgentToolDecisionIntentInput, AgentTurnArtifactInput,
    AgentTurnArtifactListInput, AgentTurnArtifactLocalInput, AgentTurnAttributionsInput, AgentNativeArtifactCaptureInput,
    AgentTurnDiagnosticsInput, AgentTurnQueueCancelInput, AgentTurnQueueControlInput,
    AgentTurnQueueEditInput, AgentTurnQueueListInput,
    AgentTurnReplayStreamCancelInput, AgentTurnReplayStreamInput,
    AgentTurnTraceGetInput, AgentTurnTraceListInput, AgentTurnTransportCancelInput, StubPayload,
    TopicCommentCreateInput, TopicCommentDeleteInput, TopicCommentListInput,
};
use crate::error::AppResult;
use crate::error::ErrorCode;
use crate::state::AppState;
use std::sync::Arc;
use tauri::{Manager, State, Window};

#[tauri::command]
pub fn agent_execute_turn(
    mut input: AgentExecuteTurnInput,
    state: State<'_, Arc<AppState>>,
    supervisor: State<'_, Arc<CapabilityWorkerSupervisor>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    let actor_ptid = session_resolver::ptid_for_window(state.inner(), &window).unwrap_or_default();
    // The persisted workspace preference is authoritative over renderer input.
    input.permission_mode =
        crate::interface::tauri_commands::agent_workspace::resolve_turn_permission_mode(
            supervisor.inner(),
            &actor_ptid,
        );
    application_agent_turn::agent_execute_turn(state.station.client(), input, &token, &actor_ptid)
}

#[tauri::command]
pub fn agent_execute_turn_stream(
    mut input: AgentExecuteTurnInput,
    state: State<'_, Arc<AppState>>,
    supervisor: State<'_, Arc<CapabilityWorkerSupervisor>>,
    window: Window,
    app: tauri::AppHandle,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    let ptid = session_resolver::ptid_for_window(state.inner(), &window).unwrap_or_default();
    if ptid.is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authenticated PTID required", None);
    }
    input.permission_mode =
        crate::interface::tauri_commands::agent_workspace::resolve_turn_permission_mode(
            supervisor.inner(),
            &ptid,
        );
    let stream_id = input
        .stream_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| format!("agent-turn-{}", ulid::Ulid::new()));
    let window_label = window.label().to_string();
    let cancellation =
        application_agent_turn::register_agent_turn_live_stream(&window_label, &ptid, &stream_id);
    let stream_id_for_task = stream_id.clone();
    let station_client = state.station.client().clone();
    tauri::async_runtime::spawn_blocking(move || {
        application_agent_turn::agent_execute_turn_stream(
            &station_client,
            app,
            stream_id_for_task.clone(),
            input,
            token,
            ptid,
            cancellation,
        );
    });
    AppResult::success(StubPayload {
        command: "agent_execute_turn_stream".to_string(),
        status: serde_json::json!({ "stream_id": stream_id }).to_string(),
    })
}

#[tauri::command]
pub fn agent_cancel_turn_stream(
    input: AgentTurnTransportCancelInput,
    window: Window,
) -> AppResult<StubPayload> {
    let stream_id = input.stream_id.trim();
    if stream_id.is_empty() {
        return AppResult::fail(ErrorCode::InvalidArgument, "stream_id is required", None);
    }
    application_agent_turn::cancel_agent_turn_live_stream(window.label(), stream_id);
    AppResult::success(StubPayload {
        command: "agent_cancel_turn_stream".to_string(),
        status: serde_json::json!({ "stream_id": stream_id }).to_string(),
    })
}

#[tauri::command]
pub fn agent_disconnect_turn_stream(
    input: AgentTurnTransportCancelInput,
    window: Window,
) -> AppResult<StubPayload> {
    let stream_id = input.stream_id.trim();
    if stream_id.is_empty() {
        return AppResult::fail(ErrorCode::InvalidArgument, "stream_id is required", None);
    }
    application_agent_turn::disconnect_agent_turn_live_stream(window.label(), stream_id);
    AppResult::success(StubPayload {
        command: "agent_disconnect_turn_stream".to_string(),
        status: serde_json::json!({ "stream_id": stream_id }).to_string(),
    })
}

#[tauri::command]
pub fn agent_cancel_turn(
    input: application_agent_turn::EncodedCancelTurnRequest,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<Vec<u8>> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    let ptid = session_resolver::ptid_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() || ptid.is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::cancel_agent_turn_command(state.station.client(), input, &token,
        |request| crate::application::computer_use::stop_turn(&ptid, request.turn_id.trim()))
}

#[tauri::command]
pub fn agent_replay_turn_stream(
    input: AgentTurnReplayStreamInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
    app: tauri::AppHandle,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    let ptid = session_resolver::ptid_for_window(state.inner(), &window).unwrap_or_default();
    if ptid.is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authenticated PTID required", None);
    }
    let stream_id = input.stream_id.trim().to_string();
    if stream_id.is_empty()
        || input.conversation_id.trim().is_empty()
        || input.turn_id.trim().is_empty()
        || input.after_seq < 0
    {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "stream_id, conversation_id, turn_id, and a non-negative after_seq are required",
            None,
        );
    }
    let window_label = window.label().to_string();
    let cancellation =
        application_agent_turn::register_agent_turn_replay_stream(&window_label, &ptid, &stream_id);
    let stream_id_for_task = stream_id.clone();
    let station_client = state.station.client().clone();
    tauri::async_runtime::spawn(async move {
        application_agent_turn::agent_replay_turn_stream(
            &station_client,
            app,
            window_label,
            stream_id_for_task,
            token,
            ptid,
            input.conversation_id,
            input.turn_id,
            input.attempt_id.unwrap_or_default(),
            input.after_seq,
            input.replay_only,
            cancellation,
        )
        .await;
    });
    AppResult::success(StubPayload {
        command: "agent_replay_turn_stream".to_string(),
        status: serde_json::json!({ "stream_id": stream_id }).to_string(),
    })
}

#[tauri::command]
pub fn agent_cancel_turn_replay_stream(
    input: AgentTurnReplayStreamCancelInput,
    window: Window,
) -> AppResult<StubPayload> {
    let stream_id = input.stream_id.trim();
    if stream_id.is_empty() {
        return AppResult::fail(ErrorCode::InvalidArgument, "stream_id is required", None);
    }
    application_agent_turn::cancel_agent_turn_replay_stream(window.label(), stream_id);
    AppResult::success(StubPayload {
        command: "agent_cancel_turn_replay_stream".to_string(),
        status: serde_json::json!({ "stream_id": stream_id }).to_string(),
    })
}

#[tauri::command]
pub fn agent_turn_queue_list(
    input: AgentTurnQueueListInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    application_agent_turn::agent_turn_queue_list(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_turn_direction_submit(
    input: application_agent_turn::EncodedTurnDirectionRequest,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<Vec<u8>> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    application_agent_turn::agent_turn_direction_submit(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_turn_direction_list(
    input: application_agent_turn::EncodedTurnDirectionRequest,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<Vec<u8>> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    application_agent_turn::agent_turn_direction_list(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_turn_direction_cancel(
    input: application_agent_turn::EncodedTurnDirectionRequest,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<Vec<u8>> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    application_agent_turn::agent_turn_direction_cancel(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_turn_queue_cancel(
    input: AgentTurnQueueCancelInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    application_agent_turn::agent_turn_queue_cancel(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_turn_queue_edit(
    input: AgentTurnQueueEditInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    application_agent_turn::agent_turn_queue_edit(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_turn_queue_control(
    input: AgentTurnQueueControlInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    application_agent_turn::agent_turn_queue_control(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_turn_trace_list(
    input: AgentTurnTraceListInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_turn_trace_list(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_turn_trace_get(
    input: AgentTurnTraceGetInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_turn_trace_get(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_turn_diagnostics_export(
    input: AgentTurnDiagnosticsInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<Vec<u8>> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_turn_diagnostics_export(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_turn_attributions_get(
    input: AgentTurnAttributionsInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<Vec<u8>> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_turn_attributions_get(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_turn_artifact_list(
    input: AgentTurnArtifactListInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<Vec<u8>> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_turn_artifact_list(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_turn_artifact_retry(
    input: AgentNativeArtifactCaptureInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<Vec<u8>> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_turn_artifact_retry(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_turn_artifact_upload(
    input: AgentTurnArtifactInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<Vec<u8>> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    let actor_ptid = session_resolver::ptid_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() || actor_ptid.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_turn_artifact_upload(
        state.station.client(),
        &actor_ptid,
        input,
        &token,
    )
}

#[tauri::command]
pub fn agent_turn_artifact_open_local(
    input: AgentTurnArtifactLocalInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let actor_ptid = session_resolver::ptid_for_window(state.inner(), &window).unwrap_or_default();
    if actor_ptid.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_turn_artifact_open_local(
        state.station.client(),
        &actor_ptid,
        input,
    )
}

#[tauri::command]
pub async fn agent_turn_artifact_download(
    input: AgentTurnArtifactInput,
    app: tauri::AppHandle,
    window: Window,
) -> AppResult<StubPayload> {
    let state = app.state::<Arc<AppState>>().inner().clone();
    let token = session_resolver::token_for_window(&state, &window).unwrap_or_default();
    let actor_ptid = session_resolver::ptid_for_window(&state, &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    let station = state.station.client().clone();
    let download_token = token.clone();
    let download = match tauri::async_runtime::spawn_blocking(move || {
        application_agent_turn::agent_turn_artifact_download(&station, &actor_ptid, input, &download_token)
    })
    .await
    {
        Ok(Ok(download)) => download,
        Ok(Err(failure)) => {
            return AppResult {
                ok: false,
                data: None,
                error: failure.error,
            }
        }
        Err(_) => {
            return AppResult::fail(ErrorCode::InternalError, "Could not download the file.", None)
        }
    };
    let session_is_current = || {
        session_resolver::token_for_window(&state, &window).as_deref() == Some(token.as_str())
    };
    let session_changed = || {
        AppResult::fail(
            ErrorCode::Unauthorized,
            "The session changed. Start the download again.",
            None,
        )
    };
    if !session_is_current() {
        return session_changed();
    }
    #[cfg(target_os = "macos")]
    let destination =
        crate::infrastructure::native_file_dialog::save_single_file(download.name.clone()).await;
    #[cfg(not(target_os = "macos"))]
    let destination = rfd::AsyncFileDialog::new()
        .set_file_name(&download.name)
        .save_file()
        .await
        .map(|handle| handle.path().to_path_buf());

    let Some(path) = destination else {
        return AppResult::success(StubPayload {
            command: "agent_turn_artifact_download".to_string(),
            status: serde_json::json!({"downloaded": false}).to_string(),
        });
    };
    if !session_is_current() {
        return session_changed();
    }
    let save_state = state.clone();
    let save_window = window.clone();
    let save_token = token.clone();
    run_blocking_agent_command(
        "agent_turn_artifact_download",
        "Could not save the downloaded file.",
        move || match download.save(&path, || {
            if session_resolver::token_for_window(&save_state, &save_window).as_deref() == Some(save_token.as_str()) {
                Ok(())
            } else {
                Err("The session changed. Start the download again.".into())
            }
        }) {
            Ok(()) => AppResult::success(StubPayload {
                command: "agent_turn_artifact_download".to_string(),
                status: serde_json::json!({"downloaded": true}).to_string(),
            }),
            Err(error) => AppResult::fail(
                ErrorCode::InternalError,
                format!("failed to save artifact: {error}"),
                None,
            ),
        },
    )
    .await
}

#[tauri::command]
pub async fn agent_turn_artifact_preview(
    input: AgentTurnArtifactInput,
    app: tauri::AppHandle,
    window: Window,
) -> AppResult<StubPayload> {
    use base64::Engine;
    use sha2::Digest;
    let state = app.state::<Arc<AppState>>().inner().clone();
    let token = session_resolver::token_for_window(&state, &window).unwrap_or_default();
    let actor = session_resolver::ptid_for_window(&state, &window).unwrap_or_default();
    if token.is_empty() || actor.is_empty() || input.conversation_id.is_empty() {
        return AppResult::fail(ErrorCode::InvalidArgument, "A signed-in task is required.", None);
    }
    let station = state.station.client().clone();
    let read_token = token.clone();
    let read = tauri::async_runtime::spawn_blocking(move || {
        application_agent_turn::agent_turn_artifact_preview(&station, &actor, input, &read_token)
    }).await;
    if session_resolver::token_for_window(&state, &window).as_deref() != Some(token.as_str()) {
        return AppResult::fail(ErrorCode::Unauthorized, "The session changed. Open the preview again.", None);
    }
    match read {
        Ok(Ok(preview)) => AppResult::success(StubPayload {
            command: "agent_turn_artifact_preview".to_string(),
            status: serde_json::json!({
                "mime_type": preview.download.mime_type,
                "base64": base64::engine::general_purpose::STANDARD.encode(&preview.download.bytes),
                "byte_offset": preview.byte_offset, "next_byte_offset": preview.next_byte_offset,
                "total_size": preview.total_size, "sha256": preview.sha256,
                "range_sha256": hex::encode(sha2::Sha256::digest(&preview.download.bytes)),
                "resources": preview.resources.iter().filter_map(|original| original.resource.as_ref().map(|resource| serde_json::json!({
                    "path": resource.path, "name": resource.name, "mime_type": resource.mime_type,
                    "size": resource.size.to_string(), "sha256": resource.sha256,
                    "station_object_ref": resource.station_object_ref,
                    "base64": base64::engine::general_purpose::STANDARD.encode(&original.body),
                }))).collect::<Vec<_>>(),
            }).to_string(),
        }),
        Ok(Err(failure)) => AppResult { ok: false, data: None, error: failure.error },
        Err(_) => AppResult::fail(ErrorCode::InternalError, "Could not read the original artifact.", None),
    }
}

#[tauri::command]
pub async fn agent_submit_tool_decision(
    input: AgentToolDecisionIntentInput,
    app: tauri::AppHandle,
    window: Window,
) -> AppResult<StubPayload> {
    let state: Arc<AppState> = app.state::<Arc<AppState>>().inner().clone();
    let token = session_resolver::token_for_window(&state, &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    let station_client = state.station.client().clone();
    run_blocking_agent_command(
        "agent_submit_tool_decision",
        "agent.toolDecisionTaskFailed",
        move || application_agent_turn::submit_tool_decision(&station_client, input, &token),
    )
    .await
}

#[tauri::command]
pub fn agent_conversation_list(
    input: AgentConversationListInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_conversation_list(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_conversation_get(
    input: AgentConversationGetInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_conversation_get(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_conversation_create(
    input: AgentConversationCreateInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_conversation_create(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_conversation_messages(
    input: AgentConversationMessagesInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_conversation_messages(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_conversation_placement(
    input: application_agent_turn::EncodedConversationPlacementRequest,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<Vec<u8>> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    application_agent_turn::agent_conversation_placement(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_conversation_update(
    input: AgentConversationUpdateInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_conversation_update(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_conversation_archive(
    input: AgentConversationArchiveInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_conversation_archive(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_conversation_delete_batch(
    input: crate::contracts::AgentConversationDeleteBatchInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_conversation_delete_batch(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_conversation_restore(
    input: AgentConversationRestoreInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_conversation_restore(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_conversation_runtime_reset(
    input: AgentConversationRuntimeResetInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_conversation_runtime_reset(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_conversation_runtime_rebind(
    input: AgentConversationRuntimeRebindInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_conversation_runtime_rebind(
        state.station.client(),
        input,
        &token,
    )
}

#[tauri::command]
pub async fn agent_retry_turn(
    input: AgentRetryTurnInput,
    app: tauri::AppHandle,
    window: Window,
) -> AppResult<StubPayload> {
    let state: Arc<AppState> = app.state::<Arc<AppState>>().inner().clone();
    let token = session_resolver::token_for_window(&state, &window).unwrap_or_default();
    let station_client = state.station.client().clone();
    run_revision_command("agent_retry_turn", move || {
        application_agent_turn::agent_retry_turn(&station_client, input, &token)
    })
    .await
}

#[tauri::command]
pub async fn agent_regenerate_turn(
    input: AgentRegenerateTurnInput,
    app: tauri::AppHandle,
    window: Window,
) -> AppResult<StubPayload> {
    let state: Arc<AppState> = app.state::<Arc<AppState>>().inner().clone();
    let token = session_resolver::token_for_window(&state, &window).unwrap_or_default();
    let station_client = state.station.client().clone();
    run_revision_command("agent_regenerate_turn", move || {
        application_agent_turn::agent_regenerate_turn(&station_client, input, &token)
    })
    .await
}

#[tauri::command]
pub async fn agent_edit_and_resend(
    input: AgentEditAndResendInput,
    app: tauri::AppHandle,
    window: Window,
) -> AppResult<StubPayload> {
    let state: Arc<AppState> = app.state::<Arc<AppState>>().inner().clone();
    let token = session_resolver::token_for_window(&state, &window).unwrap_or_default();
    let station_client = state.station.client().clone();
    run_revision_command("agent_edit_and_resend", move || {
        application_agent_turn::agent_edit_and_resend(&station_client, input, &token)
    })
    .await
}

async fn run_revision_command(
    command: &'static str,
    operation: impl FnOnce() -> AppResult<StubPayload> + Send + 'static,
) -> AppResult<StubPayload> {
    run_blocking_agent_command(command, "agent.error.revisionTaskFailed", operation).await
}

async fn run_blocking_agent_command(
    command: &'static str,
    failure_message: &'static str,
    operation: impl FnOnce() -> AppResult<StubPayload> + Send + 'static,
) -> AppResult<StubPayload> {
    match tokio::task::spawn_blocking(operation).await {
        Ok(result) => result,
        Err(error) => {
            tracing::error!(command, error = %error, "Agent blocking task failed");
            AppResult::fail(
                ErrorCode::InternalError,
                failure_message,
                Some(serde_json::json!({
                    "command": command,
                    "reason": error.to_string(),
                })),
            )
        }
    }
}

#[tauri::command]
pub fn agent_select_active_branch(
    input: AgentSelectActiveBranchInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    application_agent_turn::agent_select_active_branch(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_tombstone_message(
    input: AgentTombstoneMessageInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    application_agent_turn::agent_tombstone_message(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_thread_create(
    input: AgentThreadCreateInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_thread_create(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_thread_list(
    input: AgentThreadListInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_thread_list(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_thread_messages(
    input: AgentThreadMessagesInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_thread_messages(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_group_create(
    input: AgentGroupCreateInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_group_create(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_group_update(
    input: AgentGroupUpdateInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_group_update(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_group_delete(
    input: AgentGroupDeleteInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_group_delete(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_group_list(state: State<'_, Arc<AppState>>, window: Window) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_group_list(state.station.client(), &token)
}

#[tauri::command]
pub fn topic_comment_create(
    input: TopicCommentCreateInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::topic_comment_create(state.station.client(), input, &token)
}

#[tauri::command]
pub fn topic_comment_delete(
    input: TopicCommentDeleteInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::topic_comment_delete(state.station.client(), input, &token)
}

#[tauri::command]
pub fn topic_comment_list(
    input: TopicCommentListInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::topic_comment_list(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_task_create(
    input: AgentTaskCreateInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_task_create(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_task_list(
    input: AgentTaskListInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_task_list(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_task_status(
    input: AgentTaskStatusInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_task_status(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_task_delete(
    input: AgentTaskDeleteInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_task_delete(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_task_archive(
    input: AgentTaskArchiveInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_task_archive(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_task_restore(
    input: AgentTaskArchiveInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_task_restore(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_unified_work_list(
    input: UnifiedWorkListInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_unified_work_list(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_rail_order_get(
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_rail_order_get(state.station.client(), &token)
}

#[tauri::command]
pub fn agent_rail_order_set(
    input: RailOrderSetInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_rail_order_set(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_task_subtask_add(
    input: AgentTaskSubtaskAddInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_task_subtask_add(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_task_subtask_complete(
    input: AgentTaskSubtaskCompleteInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_task_subtask_complete(state.station.client(), input, &token)
}

#[tauri::command]
pub fn agent_message_translate(
    input: AgentMessageTranslateInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    application_agent_turn::agent_message_translate(state.station.client(), input, &token)
}
