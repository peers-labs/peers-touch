// `ExecuteTurnRequest` / `ExecuteTurnResponse` exist in `model::agent`, but Station's
// `HandleExecuteTurn` binds JSON to ad-hoc Go structs (not generated protos) and the JSON
// payload includes fields not present on the proto (platform, workspace_root, …).
// `TypedHandler` protobuf mode requires `proto.Message` request types. Keep JSON until the
// subserver handler and proto definitions are aligned with the desktop contract.
// TODO(agent): align `agent.proto` + Station `HandleExecuteTurn` with the full turn payload, then use `request_proto`.
mod directions;
mod cancellation;
pub use cancellation::{cancel_agent_turn, cancel_agent_turn_command, EncodedCancelTurnRequest};
mod hooks;
pub use hooks::{
    agent_hooks_delete, agent_hooks_list, agent_hooks_put, agent_hooks_runs,
    agent_hooks_selection, EncodedHookRequest,
};
mod artifact_preview;
mod artifact_reader;
mod placement;
pub use placement::{agent_conversation_placement, EncodedConversationPlacementRequest};
mod artifact_bundle;
pub use directions::{
    agent_turn_direction_cancel, agent_turn_direction_list, agent_turn_direction_submit,
    EncodedTurnDirectionRequest,
};

use crate::application::error_resolver::ProviderKind;
use crate::application::station_runtime::client::{
    self as station_client, ReplayPolicy, StationClient,
};
use crate::application::{agent_workspace, desktop_executor_worker, error_resolver, tools};
use client_capability_core::resource_registry::media;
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
    AgentTurnTraceGetInput, AgentTurnTraceListInput, StubPayload, TopicCommentCreateInput,
    TopicCommentDeleteInput, TopicCommentListInput,
};
use crate::error::{AppResult, ErrorCode};
use crate::model::agent;
use prost::Message;
use reqwest::{Client, Method};
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::future::Future;
use std::io::{BufRead, Read};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use tokio::sync::watch;
use tokio_util::sync::CancellationToken;

const AGENT_TURN_STREAM_EVENT: &str = "agent:turn-stream-event";
const AGENT_REPLAY_BACKOFF_MS: [u64; 5] = [500, 1_000, 2_000, 4_000, 8_000];
const AGENT_STREAM_ADMISSION_TIMEOUT: Duration = Duration::from_secs(30);
const TOOL_DECISION_PATH: &str = "/sub-agent/agent/tool/decision";
// Mirrors Station's maxToolDenialReasonBytes for the recovery+answer denial
// reason; the canonical hash already covers answer before recovery fields.
const TOOL_DENIAL_REASON_MAX_BYTES: usize = 4_000;

// #region debug-point B-D:native-replay-transport
fn report_native_replay_debug(
    hypothesis_id: &'static str,
    location: &'static str,
    message: &'static str,
    data: Value,
) {
    let Ok(url) = std::env::var("DEBUG_SERVER_URL") else {
        return;
    };
    let session_id =
        std::env::var("DEBUG_SESSION_ID").unwrap_or_else(|_| "native-replay-timeout".to_string());
    let run_id = std::env::var("DEBUG_RUN_ID").unwrap_or_else(|_| "post-fix".to_string());
    tauri::async_runtime::spawn(async move {
        let _ = Client::new()
            .post(url)
            .json(&json!({
                "sessionId": session_id,
                "runId": run_id,
                "hypothesisId": hypothesis_id,
                "location": location,
                "msg": format!("[DEBUG] {message}"),
                "data": data,
            }))
            .send()
            .await;
    });
}
// #endregion

struct ReplayStreamRegistration {
    generation: u64,
    cancel: watch::Sender<bool>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum LiveStreamControl {
    Active,
    CancelTurn,
    DisconnectTransport,
}

#[derive(Clone, Debug, Eq, Hash, PartialEq)]
struct AgentStreamKey {
    window_label: String,
    ptid: String,
    stream_id: String,
}

pub struct ReplayCancellation {
    key: AgentStreamKey,
    generation: u64,
    receiver: watch::Receiver<bool>,
}

struct LiveStreamRegistration {
    generation: u64,
    control: watch::Sender<LiveStreamControl>,
}

pub struct LiveStreamCancellation {
    key: AgentStreamKey,
    generation: u64,
    receiver: watch::Receiver<LiveStreamControl>,
}

fn replay_stream_registry() -> &'static Mutex<HashMap<AgentStreamKey, ReplayStreamRegistration>> {
    static REGISTRY: OnceLock<Mutex<HashMap<AgentStreamKey, ReplayStreamRegistration>>> =
        OnceLock::new();
    REGISTRY.get_or_init(|| Mutex::new(HashMap::new()))
}

fn live_stream_registry() -> &'static Mutex<HashMap<AgentStreamKey, LiveStreamRegistration>> {
    static REGISTRY: OnceLock<Mutex<HashMap<AgentStreamKey, LiveStreamRegistration>>> =
        OnceLock::new();
    REGISTRY.get_or_init(|| Mutex::new(HashMap::new()))
}

fn stream_key(window_label: &str, ptid: &str, stream_id: &str) -> AgentStreamKey {
    AgentStreamKey {
        window_label: window_label.to_string(),
        ptid: ptid.to_string(),
        stream_id: stream_id.to_string(),
    }
}

pub fn register_agent_turn_replay_stream(
    window_label: &str,
    ptid: &str,
    stream_id: &str,
) -> ReplayCancellation {
    static NEXT_GENERATION: AtomicU64 = AtomicU64::new(1);
    let generation = NEXT_GENERATION.fetch_add(1, Ordering::Relaxed);
    let (cancel, receiver) = watch::channel(false);
    let key = stream_key(window_label, ptid, stream_id);
    if let Ok(mut registry) = replay_stream_registry().lock() {
        let previous_key = registry
            .keys()
            .find(|candidate| {
                candidate.window_label == window_label && candidate.stream_id == stream_id
            })
            .cloned();
        if let Some(previous) = previous_key.and_then(|key| registry.remove(&key)) {
            let _ = previous.cancel.send(true);
        }
        registry.insert(key.clone(), ReplayStreamRegistration { generation, cancel });
    }
    ReplayCancellation {
        key,
        generation,
        receiver,
    }
}

pub fn cancel_agent_turn_replay_stream(window_label: &str, stream_id: &str) {
    if let Ok(mut registry) = replay_stream_registry().lock() {
        let key = registry
            .keys()
            .find(|key| key.window_label == window_label && key.stream_id == stream_id)
            .cloned();
        if let Some(registration) = key.and_then(|key| registry.remove(&key)) {
            let _ = registration.cancel.send(true);
        }
    }
}

fn unregister_agent_turn_replay_stream(key: &AgentStreamKey, generation: u64) {
    if let Ok(mut registry) = replay_stream_registry().lock() {
        if registry
            .get(key)
            .is_some_and(|registration| registration.generation == generation)
        {
            registry.remove(key);
        }
    }
}

pub fn register_agent_turn_live_stream(
    window_label: &str,
    ptid: &str,
    stream_id: &str,
) -> LiveStreamCancellation {
    static NEXT_GENERATION: AtomicU64 = AtomicU64::new(1);
    let generation = NEXT_GENERATION.fetch_add(1, Ordering::Relaxed);
    let (control, receiver) = watch::channel(LiveStreamControl::Active);
    let key = stream_key(window_label, ptid, stream_id);
    if let Ok(mut registry) = live_stream_registry().lock() {
        let previous_key = registry
            .keys()
            .find(|candidate| {
                candidate.window_label == window_label && candidate.stream_id == stream_id
            })
            .cloned();
        if let Some(previous) = previous_key.and_then(|key| registry.remove(&key)) {
            let _ = previous.control.send(LiveStreamControl::CancelTurn);
        }
        registry.insert(
            key.clone(),
            LiveStreamRegistration {
                generation,
                control,
            },
        );
    }
    LiveStreamCancellation {
        key,
        generation,
        receiver,
    }
}

pub fn cancel_agent_turn_live_stream(window_label: &str, stream_id: &str) {
    if let Ok(mut registry) = live_stream_registry().lock() {
        let key = registry
            .keys()
            .find(|key| key.window_label == window_label && key.stream_id == stream_id)
            .cloned();
        if let Some(registration) = key.and_then(|key| registry.remove(&key)) {
            let _ = registration.control.send(LiveStreamControl::CancelTurn);
        }
    }
}

pub fn disconnect_agent_turn_live_stream(window_label: &str, stream_id: &str) {
    if let Ok(mut registry) = live_stream_registry().lock() {
        let key = registry
            .keys()
            .find(|key| key.window_label == window_label && key.stream_id == stream_id)
            .cloned();
        if let Some(registration) = key.and_then(|key| registry.remove(&key)) {
            let _ = registration
                .control
                .send(LiveStreamControl::DisconnectTransport);
        }
    }
}

fn unregister_agent_turn_live_stream(key: &AgentStreamKey, generation: u64) {
    if let Ok(mut registry) = live_stream_registry().lock() {
        if registry
            .get(key)
            .is_some_and(|registration| registration.generation == generation)
        {
            registry.remove(key);
        }
    }
}
pub fn submit_tool_decision(
    station_client: &StationClient,
    input: AgentToolDecisionIntentInput,
    token: &str,
) -> AppResult<StubPayload> {
    if input.approval_id.trim().is_empty()
        || input.tool_call_id.trim().is_empty()
        || input.decision_id.trim().is_empty()
        || input.idempotency_key.trim().is_empty()
    {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "agent.toolDecisionInvalid",
            None,
        );
    }

    if let Some(recovery) = &input.recovery {
        // Recovery is denial-only. A non-empty `answer` is allowed as the
        // optional rejection reason for a non-clarification tool; Station
        // persists it and injects it into the model-facing denial note.
        if input.approved ||
            recovery.conversation_id.trim().is_empty() || recovery.turn_id.trim().is_empty() ||
            recovery.source_attempt_id.trim().is_empty() || recovery.expected_conversation_version == 0 {
            return AppResult::fail(ErrorCode::InvalidArgument, "agent.toolDecisionInvalid", None);
        }
        if input.answer.len() > TOOL_DENIAL_REASON_MAX_BYTES {
            return AppResult::fail(ErrorCode::InvalidArgument, "agent.toolDecisionInvalid", None);
        }
    }
    let payload_hash = tool_decision_payload_hash(&input);
    let request = agent::SubmitToolApprovalDecisionRequest {
        approval_id: input.approval_id,
        tool_call_id: input.tool_call_id,
        decision_id: input.decision_id,
        expected_revision: input.expected_revision,
        approved: input.approved,
        idempotency_key: input.idempotency_key,
        payload_hash,
        answer: input.answer,
        grant_scope: input.grant_scope,
        recovery: input.recovery.map(|recovery| agent::ToolApprovalRecoveryIntent {
            conversation_id: recovery.conversation_id,
            turn_id: recovery.turn_id,
            source_attempt_id: recovery.source_attempt_id,
            expected_conversation_version: recovery.expected_conversation_version,
        }),
    };
    let response = match station_client
        .request_proto_with_policy::<_, agent::SubmitToolApprovalDecisionResponse>(
            Method::POST,
            TOOL_DECISION_PATH,
            token,
            None,
            Some(&request),
            tool_decision_transport_policy(),
        ) {
        Ok(response) => response,
        Err(error) => return error.into_app_result("agent.toolDecisionSubmitFailed"),
    };

    if response.approval_id != request.approval_id
        || response.tool_call_id != request.tool_call_id
        || response.decision_id != request.decision_id
        || response.approved != request.approved
        || response.idempotency_key != request.idempotency_key
        || response.payload_hash != request.payload_hash
    {
        return AppResult::fail(
            ErrorCode::InternalError,
            "agent.toolDecisionResponseMismatch",
            None,
        );
    }
    if !tool_decision_recovery_matches(&request, &response) {
        return AppResult::fail(ErrorCode::InternalError, "agent.toolDecisionResponseMismatch", None);
    }

    let error_code = agent::ToolApprovalDecisionErrorCode::try_from(response.error_code)
        .unwrap_or(agent::ToolApprovalDecisionErrorCode::Unspecified)
        .as_str_name();
    let outcome_error = tool_decision_outcome_json(response.outcome_error.as_ref());
    success_payload(
        "agent_submit_tool_decision",
        json!({
            "accepted": response.accepted,
            "decision_revision_decimal": response.decision_revision.to_string(),
            "decision_revision": response.decision_revision,
            "approval_id": response.approval_id,
            "tool_call_id": response.tool_call_id,
            "decision_id": response.decision_id,
            "approved": response.approved,
            "idempotency_key": response.idempotency_key,
            "payload_hash": response.payload_hash,
            "error_code": error_code,
            "outcome_error": outcome_error,
            "recovery": response.recovery.as_ref().map(|ack| json!({
                "conversation_id": ack.conversation_id, "turn_id": ack.turn_id,
                "source_attempt_id": ack.source_attempt_id, "attempt_id": ack.attempt_id,
                "continuation_id": ack.continuation_id, "conversation_version": ack.conversation_version,
                "agent_id": ack.agent_id,
            })),
        }),
    )
}

fn tool_decision_transport_policy() -> station_client::StationTransportPolicy {
    station_client::StationTransportPolicy::TurnExecution
}

fn tool_decision_outcome_json(error: Option<&agent::ErrorPayload>) -> Option<Value> {
    error.map(|error| {
        json!({
            "error": error.error,
            "error_type": error.error_type,
            "locale_key": error.locale_key,
            "retryable": error.retryable,
            "terminal": error.terminal,
            "details": error.details,
        })
    })
}

fn tool_decision_payload_hash(input: &AgentToolDecisionIntentInput) -> String {
    let mut canonical = format!(
        "{}\0{}\0{}\0{}\0{}",
        input.approval_id, input.tool_call_id, input.decision_id,
        input.expected_revision, input.approved,
    );
    if !input.answer.is_empty() {
        canonical.push('\0');
        canonical.push_str(&input.answer);
    }
    // Mirror the Station canonical hash exactly; non-default scopes only.
    if !input.grant_scope.is_empty() && input.grant_scope != "ONCE" {
        canonical.push_str("\0grant_scope\0");
        canonical.push_str(&input.grant_scope);
    }
    if let Some(recovery) = &input.recovery {
        canonical.push_str(&format!("\0recovery\0{}\0{}\0{}\0{}",
            recovery.conversation_id, recovery.turn_id, recovery.source_attempt_id,
            recovery.expected_conversation_version));
    }
    hex::encode(Sha256::digest(canonical.as_bytes()))
}

fn tool_decision_recovery_matches(
    request: &agent::SubmitToolApprovalDecisionRequest,
    response: &agent::SubmitToolApprovalDecisionResponse,
) -> bool {
    if !response.accepted {
        return response.recovery.is_none();
    }
    match &request.recovery {
        Some(intent) => response.recovery.as_ref().is_some_and(|ack| {
            ack.conversation_id == intent.conversation_id && ack.turn_id == intent.turn_id &&
            ack.source_attempt_id == intent.source_attempt_id &&
            !ack.attempt_id.is_empty() && ack.attempt_id != ack.source_attempt_id &&
            !ack.continuation_id.is_empty() && !ack.agent_id.is_empty() &&
            Some(ack.conversation_version) == intent.expected_conversation_version.checked_add(1)
        }),
        None => response.recovery.is_none(),
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AgentTurnStreamEventPayload {
    stream_id: String,
    ptid: String,
    event: String,
    data: Value,
}

struct CollectedTurn {
    text: String,
    model: String,
    done: bool,
    error: Option<String>,
}

impl CollectedTurn {
    fn new() -> Self {
        Self {
            text: String::new(),
            model: String::new(),
            done: false,
            error: None,
        }
    }

    fn apply_event(&mut self, event: &str, data: &Value) {
        match event {
            "text" => {
                if let Some(text) = string_field(data, "text")
                    .or_else(|| string_field(data, "content"))
                    .or_else(|| string_field(data, "result"))
                {
                    self.text.push_str(&text);
                }
                if let Some(m) = string_field(data, "model") {
                    self.model = m;
                }
            }
            "thinking" => {}
            "done" => {
                if let Some(m) = string_field(data, "model") {
                    self.model = m;
                }
                self.done = true;
            }
            "error" => {
                self.error = Some(
                    string_field(data, "error")
                        .or_else(|| string_field(data, "message"))
                        .unwrap_or_else(|| "Unknown stream error".to_string()),
                );
            }
            _ => {}
        }
    }
}

fn collect_turn_text_via_stream(
    station_client: &StationClient,
    body: &Value,
    token: &str,
) -> Result<(String, String), String> {
    let mut response = station_client
        .open_json_stream(
            "/sub-agent/agent/turn/stream",
            token.trim(),
            body,
            Duration::from_secs(120),
            ReplayPolicy::Never,
            CancellationToken::new(),
        )
        .map_err(|error| format!("Station turn stream request failed: {error}"))?;

    if !(200..300).contains(&response.status) {
        return Err(format!(
            "Station turn stream returned HTTP {}",
            response.status
        ));
    }

    let mut bytes = [0_u8; 4096];
    let mut buffer = String::new();
    let mut collected = CollectedTurn::new();

    loop {
        let read = response
            .body
            .read(&mut bytes)
            .map_err(|error| format!("failed to read Station turn stream: {error}"))?;
        if read == 0 {
            break;
        }
        buffer.push_str(&String::from_utf8_lossy(&bytes[..read]));
        while let Some(frame_end) = buffer.find("\n\n") {
            let frame = buffer[..frame_end].to_string();
            buffer = buffer[frame_end + 2..].to_string();
            if let Some((event, data)) = parse_sse_frame(&frame) {
                collected.apply_event(&event, &data);
            }
        }
        if collected.done {
            break;
        }
    }

    if !buffer.trim().is_empty() {
        if let Some((event, data)) = parse_sse_frame(&buffer) {
            collected.apply_event(&event, &data);
        }
    }

    if let Some(err) = collected.error {
        return Err(err);
    }

    if collected.text.is_empty() {
        return Err("agent turn produced no text response".to_string());
    }

    Ok((collected.text, collected.model))
}

pub fn agent_execute_turn(
    station_client: &StationClient,
    mut input: AgentExecuteTurnInput,
    token: &str,
    _actor_id: &str,
) -> AppResult<StubPayload> {
    if let Err(error) = apply_resolved_agent_workspace(&mut input) {
        return AppResult::fail(ErrorCode::InternalError, error, None);
    }

    let provider = input.provider.as_deref().unwrap_or("").trim().to_string();
    tracing::info!(
        command = "agent_execute_turn",
        agent_id = %input.agent_id,
        conversation_id = %input.conversation_id,
        "Executing agent turn via Station"
    );

    let body = build_turn_request_body(input.clone(), true);

    match collect_turn_text_via_stream(station_client, &body, token) {
        Ok((content, model_name)) => {
            let effective_model = if model_name.is_empty() {
                input.model.as_deref().unwrap_or("").to_string()
            } else {
                model_name
            };
            tracing::info!(
                command = "agent_execute_turn",
                content_len = content.len(),
                model = %effective_model,
                "Turn execution succeeded"
            );
            let result = json!({
                "response_message": {
                    "role": "assistant",
                    "content": content,
                },
                "turn": {
                    "agent_id": input.agent_id,
                    "conversation_id": input.conversation_id,
                    "final_response": content,
                    "status": "TURN_STATUS_COMPLETED",
                    "model": effective_model,
                },
                "trace": {
                    "model": effective_model,
                },
            });
            let status =
                serde_json::to_string(&result).unwrap_or_else(|_| r#"{"status":"ok"}"#.to_string());
            AppResult::success(StubPayload {
                command: "agent_execute_turn".to_string(),
                status,
            })
        }
        Err(err) => {
            tracing::error!(command = "agent_execute_turn", error = %err, "Station turn stream failed");
            resolved_turn_failure(&provider, &err, None)
        }
    }
}

pub fn agent_turn_trace_list(
    station_client: &StationClient,
    input: AgentTurnTraceListInput,
    token: &str,
) -> AppResult<StubPayload> {
    let agent_id = input.agent_id.trim().to_string();
    if agent_id.is_empty() {
        return AppResult::fail(ErrorCode::InvalidArgument, "agent_id is required", None);
    }
    let body = json!({
        "agent_id": agent_id,
        "conversation_id": input.conversation_id.unwrap_or_default(),
        "page": input.page.unwrap_or(1),
        "page_size": input.page_size.unwrap_or(20),
    });

    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/turn/trace/list",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_turn_trace_list", result),
        Err(err) => {
            tracing::error!(command = "agent_turn_trace_list", error = %err, "Turn trace list query failed");
            err.into_app_result("Failed to list agent turn traces")
        }
    }
}

pub fn agent_turn_artifact_list(
    station_client: &StationClient,
    input: AgentTurnArtifactListInput,
    token: &str,
) -> AppResult<Vec<u8>> {
    let request = agent::ListTurnArtifactsRequest {
        conversation_id: input.conversation_id,
        turn_ids: input.turn_ids,
    };
    match station_client.request_proto::<_, agent::ListTurnArtifactsResponse>(
        Method::POST,
        "/sub-agent/agent/turn/artifact/list",
        token,
        None,
        Some(&request),
    ) {
        Ok(response) => AppResult::success(response.encode_to_vec()),
        Err(error) => error.into_app_result("agent.turnArtifactListFailed"),
    }
}

pub fn agent_turn_artifact_retry(
    station_client: &StationClient,
    input: AgentNativeArtifactCaptureInput,
    token: &str,
) -> AppResult<Vec<u8>> {
    if input.conversation_id.is_empty() || input.turn_id.is_empty()
        || input.attempt_id.is_empty() || input.original_event_seq == 0 {
        return AppResult::fail(ErrorCode::InvalidArgument, "Original capture event is required.", None);
    }
    let request = agent::RetryNativeArtifactCaptureRequest {
        conversation_id: input.conversation_id, turn_id: input.turn_id,
        attempt_id: input.attempt_id, original_event_seq: input.original_event_seq,
    };
    match station_client.request_proto::<_, agent::RetryNativeArtifactCaptureResponse>(
        Method::POST, "/sub-agent/agent/turn/artifact/retry", token, None, Some(&request),
    ) {
        Ok(response) => AppResult::success(response.encode_to_vec()),
        Err(error) => error.into_app_result("Failed to retrieve original output"),
    }
}

fn local_file_matches_artifact(path: &std::path::Path, size: u64, sha256: &str) -> bool {
    if !std::fs::symlink_metadata(path).is_ok_and(|meta| meta.is_file() && meta.len() == size) {
        return false;
    }
    let Ok(file) = std::fs::File::open(path) else {
        return false;
    };
    let mut digest = Sha256::new();
    let mut version = file.take(size.saturating_add(1));
    std::io::copy(&mut version, &mut digest).is_ok_and(|read| read == size)
        && hex::encode(digest.finalize()) == sha256
}

pub fn agent_turn_artifact_upload(
    station_client: &StationClient,
    actor_ptid: &str,
    input: AgentTurnArtifactInput,
    token: &str,
) -> AppResult<Vec<u8>> {
    let scoped = match resolve_scoped_turn_artifact(station_client, &input, token) {
        Ok(artifact) => artifact,
        Err(failure) => return failure,
    };
    let prepare_request = agent::PrepareTurnArtifactUploadRequest {
        artifact_id: input.artifact_id.clone(),
        content_type: scoped.as_ref().map(|artifact| artifact.mime_type.as_str())
            .filter(|mime| !mime.is_empty()).unwrap_or("application/octet-stream").to_string(),
    };
    let prepared = match station_client
        .request_proto::<_, agent::PrepareTurnArtifactUploadResponse>(
            Method::POST,
            "/sub-agent/agent/turn/artifact/upload/prepare",
            token,
            None,
            Some(&prepare_request),
        ) {
        Ok(response) => response,
        Err(error) => return error.into_app_result("agent.turnArtifactUploadPrepareFailed"),
    };
    let artifact = match prepared.artifact {
        Some(artifact) => artifact,
        None => {
            return AppResult::fail(
                ErrorCode::InternalError,
                "Station returned no turn artifact",
                None,
            )
        }
    };
    if let Err(failure) = validate_artifact_read_scope(&input, &artifact) {
        return failure;
    }
    if (artifact.kind == agent::TurnArtifactKind::Image as i32 || artifact.tool_source.is_some() || artifact.native_source.is_some())
        && artifact.locator.as_ref().is_some_and(|locator| !locator.station_object_ref.is_empty())
    {
        // A replayed receipt reuses its original verified Station copy.
        return AppResult::success(
            agent::CompleteTurnArtifactUploadResponse { artifact: Some(artifact) }.encode_to_vec(),
        );
    }
    let Some(locator) = artifact.locator.as_ref() else {
        return AppResult::fail(
            ErrorCode::InternalError,
            "artifact locator is missing",
            None,
        );
    };
    let device_id = station_client.device_id().unwrap_or_default();
    if locator.client_device_id != device_id || locator.client_local_ref.is_empty() {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "artifact is not available on this device",
            None,
        );
    }
    let local = match desktop_executor_worker::resolve_local_artifact(
        actor_ptid,
        &device_id,
        &locator.client_local_ref,
    ) {
        Ok(local) => local,
        Err(error) => return AppResult::fail(ErrorCode::NotFound, error, None),
    };
    if artifact.browser_source.is_some() {
        if let Err(error) = read_local_browser_artifact(actor_ptid, &device_id, &artifact) {
            return AppResult::fail(ErrorCode::Conflict, error, None);
        }
    }
    let retained = if local.tool_source.is_some() {
        if local.tool_source != artifact.tool_source || local.sha256 != artifact.sha256
            || local.name != artifact.name || local.size != artifact.size || local.mime_type != artifact.mime_type {
            return AppResult::fail(ErrorCode::Conflict, "The original tool resource does not match this artifact.", None);
        }
        match desktop_executor_worker::storage::open_resource_registry(actor_ptid, &device_id)
            .and_then(|registry| {
                registry.verify_tool_artifact(&local)?;
                registry.open_tool_artifact(&local)
            }) {
            Ok(reader) => Some(reader),
            Err(error) => return AppResult::fail(ErrorCode::Conflict, error, None),
        }
    } else { None };
    if retained.is_none() && !local_file_matches_artifact(
        std::path::Path::new(&local.locator),
        artifact.size,
        &artifact.sha256,
    ) {
        return AppResult::fail(
            ErrorCode::Conflict,
            "The file in the workspace has changed since this turn.",
            None,
        );
    }
    // Turn artifacts upload in the background without a UI progress sink.
    let upload = match retained {
        Some(reader) => station_client.upload_multipart_reader(
            &prepared.upload_endpoint, token, &local.name, &local.mime_type,
            Box::new(reader), local.size,
        ),
        None => station_client.upload_multipart(
        &prepared.upload_endpoint,
        token,
        &local.locator,
        "personal",
        "private",
        None,
        None,
        None,
        ),
    };
    let uploaded = match upload {
        Ok(uploaded) => uploaded,
        Err(error) => return error.into_app_result("agent.turnArtifactUploadFailed"),
    };
    let Some(object_ref) = uploaded.get("key").and_then(Value::as_str) else {
        return AppResult::fail(
            ErrorCode::InternalError,
            "OSS upload returned no object key",
            None,
        );
    };
    let complete = agent::CompleteTurnArtifactUploadRequest {
        artifact_id: input.artifact_id,
        station_object_ref: object_ref.to_string(),
    };
    match station_client.request_proto::<_, agent::CompleteTurnArtifactUploadResponse>(
        Method::POST,
        &prepared.complete_endpoint,
        token,
        None,
        Some(&complete),
    ) {
        Ok(response) => AppResult::success(response.encode_to_vec()),
        Err(error) => error.into_app_result("agent.turnArtifactUploadCompleteFailed"),
    }
}

pub struct TurnArtifactDownload {
    pub name: String,
    pub mime_type: String,
    pub reader: Box<dyn Read + Send>,
}

impl TurnArtifactDownload {
    pub fn save(self, path: &std::path::Path, check: impl Fn() -> Result<(), String>) -> Result<(), String> {
        artifact_reader::save_original(self.reader, path, check)
    }
}

pub struct TurnArtifactPreviewContent {
    pub name: String,
    pub mime_type: String,
    pub bytes: Vec<u8>,
}

pub struct TurnArtifactPreview {
    pub download: TurnArtifactPreviewContent,
    pub resources: Vec<agent::ArtifactResourceBody>,
    pub byte_offset: u64,
    pub next_byte_offset: Option<u64>,
    pub total_size: u64,
    pub sha256: String,
}

pub fn agent_turn_artifact_preview(
    station: &StationClient, actor: &str, input: AgentTurnArtifactInput, token: &str,
) -> Result<TurnArtifactPreview, AppResult<Vec<u8>>> {
    if input.conversation_id.is_empty() {
        return Err(AppResult::fail(ErrorCode::InvalidArgument, "The selected task is required.", None));
    }
    let artifact = resolve_scoped_turn_artifact(station, &input, token)?
        .ok_or_else(|| AppResult::fail(ErrorCode::NotFound, "The original artifact is unavailable.", None))?;
    if artifact.resource_bundle.is_some() {
        if input.byte_offset.is_some() || input.byte_limit.is_some() {
            return Err(AppResult::fail(ErrorCode::InvalidArgument, "HTML preview requires its complete original bundle.", None));
        }
        let original = authorize_station_artifact(station, &input, token)?;
        if original != artifact {
            return Err(AppResult::fail(ErrorCode::Conflict, "The original bundle source changed.", None));
        }
        let (bytes, resources) = artifact_bundle::read(station, token, &original)
            .map_err(|error| AppResult::fail(ErrorCode::Conflict, error, None))?;
        return Ok(TurnArtifactPreview {
            download: TurnArtifactPreviewContent { name: artifact.name, mime_type: artifact.mime_type, bytes },
            resources, byte_offset: 0, next_byte_offset: None, total_size: artifact.size, sha256: artifact.sha256,
        });
    }
    if let (Some(offset), Some(limit)) = (input.byte_offset, input.byte_limit) {
        if (artifact.tool_source.is_none() && artifact.native_source.is_none())
            || limit == 0 || limit > 64 * 1024 || offset > artifact.size {
            return Err(AppResult::fail(ErrorCode::InvalidArgument, "Byte ranges require a retained original tool resource.", None));
        }
        let device = station.device_id().unwrap_or_default();
        let local = artifact.locator.as_ref().filter(|locator| artifact.native_source.is_none() && locator.client_device_id == device)
            .map(|locator| {
                let registry = desktop_executor_worker::storage::open_resource_registry(actor, &device)?;
                let local = registry.resolve_artifact(&locator.client_local_ref)?;
                if local.tool_source != artifact.tool_source || local.size != artifact.size
                    || local.sha256 != artifact.sha256 || local.name != artifact.name || local.mime_type != artifact.mime_type {
                    return Err("The original resource source changed.".into());
                }
                registry.read_tool_artifact_range(&local, offset, limit as usize)
            });
        let mut bytes = match local {
            Some(Ok(bytes)) => bytes,
            _ => {
                let remote = authorize_station_artifact(station, &input, token)?;
                if remote != artifact {
                    return Err(AppResult::fail(ErrorCode::Conflict, "The original resource source changed.", None));
                }
                let key = remote.locator.as_ref().map(|locator| locator.station_object_ref.as_str())
                    .filter(|key| !key.is_empty())
                    .ok_or_else(|| AppResult::fail(ErrorCode::NotFound, "The original resource has no Station copy.", None))?;
                station.read_owned_oss_file_range(token, key, &artifact.sha256, artifact.size, offset, limit as usize)
                    .map_err(|error| error.into_app_result("agent.turnArtifactPreviewFailed"))?
            }
        };
        let has_more = offset + (bytes.len() as u64) < artifact.size;
        artifact_preview::complete_document_range(&mut bytes, has_more)
            .map_err(|reason| AppResult::fail(ErrorCode::InvalidArgument, reason, None))?;
        let next = offset + bytes.len() as u64;
        return Ok(TurnArtifactPreview {
            resources: Vec::new(),
            download: TurnArtifactPreviewContent { name: artifact.name, mime_type: artifact.mime_type, bytes },
            byte_offset: offset, next_byte_offset: (next < artifact.size).then_some(next),
            total_size: artifact.size, sha256: artifact.sha256,
        });
    }
    if input.byte_offset.is_some() || input.byte_limit.is_some() {
        return Err(AppResult::fail(ErrorCode::InvalidArgument, "Both byte offset and byte limit are required.", None));
    }
    let preview_media = media::is_preview_media(&artifact.mime_type);
    if !preview_media {
        if artifact_preview::document_mime(&artifact.name).is_none() {
            return Err(AppResult::fail(
                ErrorCode::InvalidArgument, "This format has no document preview. Download its original file.", None,
            ));
        }
        if artifact.size > artifact_preview::DOCUMENT_PREVIEW_LIMIT {
            return Err(AppResult::fail(
                ErrorCode::InvalidArgument, "This document exceeds the 8 MiB preview limit. Download its original file.", None,
            ));
        }
    }
    let download = agent_turn_artifact_download(station, actor, input, token)?;
    let cap = if preview_media { media::MEDIA_PREVIEW_LIMIT } else { artifact_preview::DOCUMENT_PREVIEW_LIMIT };
    let mut bytes = Vec::new();
    download.reader.take(cap + 1).read_to_end(&mut bytes)
        .map_err(|error| AppResult::fail(ErrorCode::Conflict, error.to_string(), None))?;
    if bytes.len() as u64 > cap || download.name != artifact.name || bytes.len() as u64 != artifact.size
        || hex::encode(Sha256::digest(&bytes)) != artifact.sha256 {
        return Err(AppResult::fail(ErrorCode::Conflict, "The artifact changed during the read. Open it again.", None));
    }
    if !preview_media {
        artifact_preview::validate_document(&bytes)
            .map_err(|reason| AppResult::fail(ErrorCode::InvalidArgument, reason, None))?;
    } else {
        media::validate_preview_media(&bytes, &artifact.mime_type)
            .map_err(|reason| AppResult::fail(ErrorCode::Conflict, reason, None))?;
    }
    Ok(TurnArtifactPreview {
        resources: Vec::new(),
        download: TurnArtifactPreviewContent { name: download.name, mime_type: download.mime_type, bytes },
        byte_offset: 0, next_byte_offset: None, total_size: artifact.size, sha256: artifact.sha256,
    })
}

pub fn agent_turn_artifact_download(
    station_client: &StationClient,
    actor_ptid: &str,
    input: AgentTurnArtifactInput,
    token: &str,
) -> Result<TurnArtifactDownload, AppResult<Vec<u8>>> {
    let scoped = resolve_scoped_turn_artifact(station_client, &input, token)?;
    if let Some(artifact) = scoped.as_ref().filter(|artifact| artifact.resource_bundle.is_some()) {
        let original = authorize_station_artifact(station_client, &input, token)?;
        if original != *artifact {
            return Err(AppResult::fail(ErrorCode::Conflict, "The original bundle source changed.", None));
        }
        let (entry, resources) = artifact_bundle::read(station_client, token, &original)
            .map_err(|error| AppResult::fail(ErrorCode::Conflict, error, None))?;
        let archive = artifact_bundle::archive(original.resource_bundle.as_ref().unwrap(), &entry, &resources)
            .map_err(|error| AppResult::fail(ErrorCode::Conflict, error, None))?;
        return Ok(TurnArtifactDownload {
            name: format!("{}.zip", original.name), mime_type: "application/zip".into(),
            reader: Box::new(std::io::Cursor::new(archive)),
        });
    }
    if let Some(artifact) = scoped.as_ref().filter(|artifact| artifact.browser_source.is_some()) {
        let device_id = station_client.device_id().unwrap_or_default();
        if let Ok(bytes) = read_local_browser_artifact(actor_ptid, &device_id, artifact) {
            return Ok(TurnArtifactDownload {
                name: artifact.name.clone(), mime_type: artifact.mime_type.clone(),
                reader: Box::new(artifact_reader::ArtifactReader::new(
                    Box::new(std::io::Cursor::new(bytes)), artifact.size, artifact.sha256.clone(),
                )),
            });
        }
        if artifact.locator.as_ref().is_none_or(|locator| locator.station_object_ref.is_empty()) {
            return Err(AppResult::fail(
                ErrorCode::NotFound,
                "The original screenshot is unavailable. Reconnect its device or capture a new screenshot in this task.",
                None,
            ));
        }
    }
    if let Some(artifact) = scoped.as_ref().filter(|artifact| artifact.browser_source.is_none()) {
        let device_id = station_client.device_id().unwrap_or_default();
        if let Some(locator) = artifact.locator.as_ref().filter(|locator| locator.client_device_id == device_id) {
            if let Ok(local) = desktop_executor_worker::resolve_local_artifact(actor_ptid, &device_id, &locator.client_local_ref) {
                if local.artifact_ref == locator.client_local_ref && local.name == artifact.name && local.sha256 == artifact.sha256
                    && local.size == artifact.size && local.mime_type == artifact.mime_type && local.browser_source.is_none() {
                    if local.tool_source != artifact.tool_source {
                        return Err(AppResult::fail(ErrorCode::Conflict, "The original tool resource source changed.", None));
                    }
                    let reader: Result<Box<dyn Read + Send>, String> = if local.tool_source.is_some() {
                        desktop_executor_worker::storage::open_resource_registry(actor_ptid, &device_id)
                            .and_then(|registry| registry.open_tool_artifact(&local))
                            .map(|reader| Box::new(reader) as Box<dyn Read + Send>)
                    } else {
                        std::fs::File::open(&local.locator).map(|reader| Box::new(reader) as Box<dyn Read + Send>)
                            .map_err(|error| error.to_string())
                    };
                    if let Ok(reader) = reader {
                            return Ok(TurnArtifactDownload {
                                name: artifact.name.clone(),
                                mime_type: if artifact.mime_type.is_empty() {
                                    artifact_preview::document_mime(&artifact.name).unwrap_or("application/octet-stream").to_string()
                                } else { artifact.mime_type.clone() },
                                reader: Box::new(artifact_reader::ArtifactReader::new(
                                    reader, artifact.size, artifact.sha256.clone(),
                                )),
                            });
                    }
                }
            }
        }
    }
    let artifact = authorize_station_artifact(station_client, &input, token)?;
    if scoped.as_ref().is_some_and(|expected| *expected != artifact) {
        return Err(AppResult::fail(ErrorCode::Conflict, "The original resource source changed.", None));
    }
    let object_ref = artifact.locator.as_ref().map(|locator| locator.station_object_ref.as_str())
        .filter(|key| !key.is_empty())
        .ok_or_else(|| AppResult::fail(ErrorCode::NotFound, "The original resource has no Station copy.", None))?;
    let reader = station_client.open_owned_oss_file(token, object_ref, &artifact.sha256, artifact.size)
        .map_err(|error| error.into_app_result("agent.turnArtifactDownloadFailed"))?;
    let mut reader: Box<dyn Read + Send> = Box::new(artifact_reader::ArtifactReader::new(
        reader, artifact.size, artifact.sha256.clone(),
    ));
    if artifact.browser_source.is_some() {
        let mut bytes = Vec::new();
        reader.take(20 * 1024 * 1024 + 1).read_to_end(&mut bytes)
            .map_err(|error| AppResult::fail(ErrorCode::Conflict, error.to_string(), None))?;
        client_capability_core::resource_registry::validate_browser_png(&bytes)
            .map_err(|error| AppResult::fail(ErrorCode::Conflict, error, None))?;
        reader = Box::new(std::io::Cursor::new(bytes));
    }
    let mime_type = if artifact.mime_type.is_empty() {
        artifact_preview::document_mime(&artifact.name).unwrap_or("application/octet-stream").to_string()
    } else { artifact.mime_type };
    Ok(TurnArtifactDownload {
        name: artifact.name,
        mime_type,
        reader,
    })
}

fn authorize_station_artifact(
    station_client: &StationClient, input: &AgentTurnArtifactInput, token: &str,
) -> Result<agent::TurnArtifact, AppResult<Vec<u8>>> {
    let request = agent::GetTurnArtifactDownloadRequest {
        artifact_id: input.artifact_id.clone(),
    };
    let response = station_client
        .request_proto::<_, agent::GetTurnArtifactDownloadResponse>(
            Method::POST,
            "/sub-agent/agent/turn/artifact/download",
            token,
            None,
            Some(&request),
        )
        .map_err(|error| error.into_app_result("agent.turnArtifactDownloadFailed"))?;
    let artifact = response.artifact.ok_or_else(|| {
        AppResult::fail(
            ErrorCode::InternalError,
            "Station returned no turn artifact",
            None,
        )
    })?;
    validate_artifact_read_scope(input, &artifact)?;
    Ok(artifact)
}

fn resolve_scoped_turn_artifact(
    station: &StationClient, input: &AgentTurnArtifactInput, token: &str,
) -> Result<Option<agent::TurnArtifact>, AppResult<Vec<u8>>> {
    if input.conversation_id.is_empty() {
        if !input.expected_browser_source.is_empty() || !input.expected_tool_source.is_empty()
            || !input.expected_native_source.is_empty() {
            return Err(AppResult::fail(ErrorCode::InvalidArgument, "The selected task is required.", None));
        }
        return Ok(None);
    }
    let response = station.request_proto::<_, agent::ListTurnArtifactsResponse>(
        Method::POST, "/sub-agent/agent/turn/artifact/list", token, None,
        Some(&agent::ListTurnArtifactsRequest {
            conversation_id: input.conversation_id.clone(), turn_ids: Vec::new(),
        }),
    ).map_err(|error| error.into_app_result("agent.turnArtifactListFailed"))?;
    let artifact = response.artifacts.into_iter().find(|artifact| artifact.artifact_id == input.artifact_id)
        .ok_or_else(|| AppResult::fail(ErrorCode::NotFound, "This artifact is unavailable in the selected task.", None))?;
    validate_artifact_read_scope(input, &artifact)?;
    Ok(Some(artifact))
}

fn validate_artifact_read_scope(
    input: &AgentTurnArtifactInput, artifact: &agent::TurnArtifact,
) -> Result<(), AppResult<Vec<u8>>> {
    let failure = || AppResult::fail(
        ErrorCode::InvalidArgument, "The artifact source does not match the selected task.", None,
    );
    if input.artifact_id != artifact.artifact_id
        || (!input.conversation_id.is_empty() && input.conversation_id != artifact.conversation_id) {
        return Err(failure());
    }
    if let Some(source) = artifact.native_source.as_ref() {
        let expected = agent::NativeArtifactSource::decode(input.expected_native_source.as_slice())
            .map_err(|_| failure())?;
        let locator = artifact.locator.as_ref().ok_or_else(failure)?;
        if input.conversation_id.is_empty() || source != &expected
            || source.conversation_id != artifact.conversation_id || source.turn_id != artifact.turn_id
            || source.attempt_id.is_empty() || source.native_thread_id.is_empty()
            || source.native_item_id.is_empty()
            || source.original_event_seq == 0 || source.output_reference.is_empty()
            || source.producing_event_seq >= source.original_event_seq
            || source.original_item_sha256.len() != 64
            || !source.original_item_sha256.bytes().all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
            || source.execution_location.as_ref().is_none_or(|location| location.kind == 0 || location.resource_integrity_hash.is_empty())
            || ![agent::ToolArtifactRole::After as i32, agent::ToolArtifactRole::Output as i32].contains(&source.role)
            || !artifact.tool_call_id.is_empty() || artifact.tool_source.is_some() || artifact.browser_source.is_some()
            || !input.expected_tool_source.is_empty() || !input.expected_browser_source.is_empty()
            || !locator.client_local_ref.is_empty() || !locator.client_device_id.is_empty()
            || locator.station_object_ref.is_empty()
            || (artifact.kind == agent::TurnArtifactKind::Image as i32
                && (media::image_format(&artifact.mime_type).is_none() || artifact.size == 0
                    || artifact.size > media::MEDIA_PREVIEW_LIMIT)) {
            return Err(failure());
        }
        return Ok(());
    }
    if !input.expected_native_source.is_empty() { return Err(failure()); }
    if artifact.browser_source.is_none() {
        if !input.expected_browser_source.is_empty() {
            return Err(failure());
        }
        if let Some(source) = artifact.tool_source.as_ref() {
            let expected = agent::ToolArtifactSource::decode(input.expected_tool_source.as_slice())
                .map_err(|_| failure())?;
            let locator = artifact.locator.as_ref().ok_or_else(failure)?;
            if input.conversation_id.is_empty() || *source != expected
                || source.conversation_id != artifact.conversation_id
                || source.turn_id != artifact.turn_id || source.tool_call_id != artifact.tool_call_id
                || source.device_id != locator.client_device_id || source.request_id.is_empty()
                || source.attempt_id.is_empty() || source.capability_session_id.is_empty()
                || source.fencing_token == 0 || source.role == 0 || locator.client_local_ref != artifact.artifact_id {
                return Err(failure());
            }
        } else if !input.expected_tool_source.is_empty() {
            return Err(failure());
        }
        if artifact.kind == agent::TurnArtifactKind::Image as i32
            && (artifact.tool_source.is_none() || media::image_format(&artifact.mime_type).is_none()
                || artifact.size == 0 || artifact.size > media::MEDIA_PREVIEW_LIMIT) {
            return Err(failure());
        }
        return Ok(());
    }
    let source = artifact.browser_source.as_ref().ok_or_else(failure)?;
    let locator = artifact.locator.as_ref().ok_or_else(failure)?;
    let expected = agent::BrowserArtifactSource::decode(input.expected_browser_source.as_slice())
        .map_err(|_| failure())?;
    if input.conversation_id.is_empty() || input.expected_browser_source.is_empty()
        || artifact.kind != agent::TurnArtifactKind::Image as i32 || artifact.tool_source.is_some()
        || !input.expected_tool_source.is_empty()
        || source != &expected || source.conversation_id != artifact.conversation_id
        || source.turn_id != artifact.turn_id || source.tool_call_id != artifact.tool_call_id
        || source.device_id != locator.client_device_id || source.attempt_id.is_empty()
        || source.capability_session_id.is_empty() || source.browser_session_id.is_empty()
        || source.tab_id.is_empty() || source.generation == 0
        || locator.client_local_ref != artifact.artifact_id || artifact.mime_type != "image/png"
        || artifact.size == 0 || artifact.size > 20 * 1024 * 1024 {
        return Err(failure());
    }
    Ok(())
}

fn read_local_browser_artifact(
    actor_ptid: &str, device_id: &str, artifact: &agent::TurnArtifact,
) -> Result<Vec<u8>, String> {
    let locator = artifact.locator.as_ref()
        .ok_or_else(|| "CLIENT_BROWSER_ARTIFACT_SOURCE_INVALID".to_string())?;
    if locator.client_device_id != device_id {
        return Err("CLIENT_BROWSER_ARTIFACT_ORIGINAL_DEVICE_REQUIRED".to_string());
    }
    let registry = desktop_executor_worker::storage::open_resource_registry(actor_ptid, device_id)?;
    let local = registry.resolve_artifact(&locator.client_local_ref)?;
    if local.artifact_ref != artifact.artifact_id || local.name != artifact.name
        || local.size != artifact.size || local.sha256 != artifact.sha256
        || local.mime_type != artifact.mime_type || local.browser_source != artifact.browser_source {
        return Err("CLIENT_BROWSER_ARTIFACT_SOURCE_MISMATCH".to_string());
    }
    registry.read_browser_artifact(&local)
}

pub fn agent_turn_artifact_open_local(
    station_client: &StationClient,
    actor_ptid: &str,
    input: AgentTurnArtifactLocalInput,
) -> AppResult<StubPayload> {
    let device_id = station_client.device_id().unwrap_or_default();
    let artifact = match desktop_executor_worker::resolve_local_artifact(
        actor_ptid,
        &device_id,
        &input.client_local_ref,
    ) {
        Ok(artifact) => artifact,
        Err(error) => return AppResult::fail(ErrorCode::NotFound, error, None),
    };
    if artifact.browser_source.is_some() || artifact.tool_source.is_some() {
        return AppResult::fail(
            ErrorCode::InvalidArgument, "Open the original resource in the task viewer or download its verified bytes.", None,
        );
    }
    let path = std::path::Path::new(&artifact.locator);
    if !input.reveal && !local_file_matches_artifact(path, artifact.size, &artifact.sha256) {
        return AppResult::fail(
            ErrorCode::Conflict,
            "The file in the workspace has changed. Use the Station copy if one is available.",
            None,
        );
    }
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = Command::new("open");
        if input.reveal {
            command.arg("-R");
        }
        command.arg(path);
        command
    };
    #[cfg(target_os = "windows")]
    let mut command = {
        let mut command = Command::new("explorer");
        if input.reveal {
            command.arg(format!("/select,{}", path.display()));
        } else {
            command.arg(path);
        }
        command
    };
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    let mut command = {
        let mut command = Command::new("xdg-open");
        command.arg(if input.reveal {
            path.parent().unwrap_or(path)
        } else {
            path
        });
        command
    };
    match command.spawn() {
        Ok(_) => success_payload(
            "agent_turn_artifact_open_local",
            json!({"opened": true, "revealed": input.reveal}),
        ),
        Err(error) => AppResult::fail(
            ErrorCode::InternalError,
            format!("failed to open local artifact: {error}"),
            None,
        ),
    }
}

pub fn agent_turn_queue_list(
    station_client: &StationClient,
    input: AgentTurnQueueListInput,
    token: &str,
) -> AppResult<StubPayload> {
    let conversation_id = input.conversation_id.trim().to_string();
    if conversation_id.is_empty() {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "conversation_id is required",
            None,
        );
    }
    let request = agent::ListQueuedTurnsRequest { conversation_id };
    match station_client.request_proto::<_, agent::ListQueuedTurnsResponse>(
        Method::POST,
        "/sub-agent/agent/turn/queue/list",
        token,
        None,
        Some(&request),
    ) {
        Ok(response) => success_payload(
            "agent_turn_queue_list",
            json!({
                "entries": response.entries.iter().map(turn_queue_entry_json).collect::<Vec<_>>(),
                "queue_capacity": response.queue_capacity,
                "conversation_version": response.conversation_version,
                "paused": response.paused,
            }),
        ),
        Err(error) => error.into_app_result("agent.turnQueueListFailed"),
    }
}

pub fn agent_turn_queue_cancel(
    station_client: &StationClient,
    input: AgentTurnQueueCancelInput,
    token: &str,
) -> AppResult<StubPayload> {
    let request = agent::CancelQueuedTurnRequest {
        conversation_id: input.conversation_id,
        queue_entry_id: input.queue_entry_id,
        idempotency_key: input.idempotency_key,
        expected_conversation_version: input.expected_conversation_version,
    };
    match station_client.request_proto::<_, agent::CancelQueuedTurnResponse>(
        Method::POST,
        "/sub-agent/agent/turn/queue/cancel",
        token,
        None,
        Some(&request),
    ) {
        Ok(response) => success_payload(
            "agent_turn_queue_cancel",
            json!({
                "entry": response.entry.as_ref().map(turn_queue_entry_json),
                "conversation_version": response.conversation_version,
                "replayed": response.replayed,
            }),
        ),
        Err(error) => error.into_app_result("agent.turnQueueCancelFailed"),
    }
}

pub fn agent_turn_queue_edit(
    station_client: &StationClient,
    input: AgentTurnQueueEditInput,
    token: &str,
) -> AppResult<StubPayload> {
    let request = agent::EditQueuedTurnRequest {
        conversation_id: input.conversation_id,
        queue_entry_id: input.queue_entry_id,
        user_input: input.user_input,
        idempotency_key: input.idempotency_key,
        expected_entry_revision: input.expected_entry_revision,
        expected_conversation_version: input.expected_conversation_version,
        // This existing Desktop command edits text only; the original Owner
        // retains the queued model/material snapshot when this field is absent.
        request_snapshot: None,
    };
    match station_client.request_proto::<_, agent::EditQueuedTurnResponse>(
        Method::POST,
        "/sub-agent/agent/turn/queue/edit",
        token,
        None,
        Some(&request),
    ) {
        Ok(response) => success_payload(
            "agent_turn_queue_edit",
            json!({
                "entry": response.entry.as_ref().map(turn_queue_entry_json),
                "conversation_version": response.conversation_version,
                "replayed": response.replayed,
            }),
        ),
        Err(error) => error.into_app_result("agent.turnQueueEditFailed"),
    }
}

pub fn agent_turn_queue_control(
    station_client: &StationClient,
    input: AgentTurnQueueControlInput,
    token: &str,
) -> AppResult<StubPayload> {
    let conversation_id = input.conversation_id.trim().to_string();
    if conversation_id.is_empty() {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "conversation_id is required",
            None,
        );
    }
    if input.idempotency_key.trim().is_empty() || input.expected_conversation_version == 0 {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "idempotency key and observed conversation version are required",
            None,
        );
    }
    let action = match input.action.as_str() {
        "pause" => agent::TurnQueueControlAction::Pause as i32,
        "resume" => agent::TurnQueueControlAction::Resume as i32,
        "reorder" => agent::TurnQueueControlAction::Reorder as i32,
        "run_now" => agent::TurnQueueControlAction::RunNow as i32,
        "stop_current" => agent::TurnQueueControlAction::StopCurrent as i32,
        "stop_all" => agent::TurnQueueControlAction::StopAll as i32,
        other => {
            return AppResult::fail(
                ErrorCode::InvalidArgument,
                format!("unsupported queue control action: {other}"),
                None,
            );
        }
    };
    let request = agent::ControlTurnQueueRequest {
        conversation_id,
        idempotency_key: input.idempotency_key,
        expected_conversation_version: input.expected_conversation_version,
        action,
        queue_entry_id: input.queue_entry_id.unwrap_or_default(),
        expected_entry_revision: input.expected_entry_revision.unwrap_or_default(),
        ordered_queue_entry_ids: input.ordered_queue_entry_ids,
        current_turn_id: input.current_turn_id.unwrap_or_default(),
    };
    match station_client.request_proto::<_, agent::ControlTurnQueueResponse>(
        Method::POST,
        "/sub-agent/agent/turn/queue/control",
        token,
        None,
        Some(&request),
    ) {
        Ok(response) => success_payload(
            "agent_turn_queue_control",
            json!({
                "command_id": response.command_id,
                "status": response.status,
                "stopped_turn_id": response.stopped_turn_id,
                "stopped_turn_status": response.stopped_turn_status,
                "replayed": response.replayed,
                "queue": response.queue.as_ref().map(|queue| json!({
                    "entries": queue.entries.iter().map(turn_queue_entry_json).collect::<Vec<_>>(),
                    "queue_capacity": queue.queue_capacity,
                    "conversation_version": queue.conversation_version,
                    "paused": queue.paused,
                    "run_next_queue_entry_id": queue.run_next_queue_entry_id,
                })),
            }),
        ),
        Err(error) => error.into_app_result("agent.turnQueueControlFailed"),
    }
}

pub fn agent_turn_trace_get(
    station_client: &StationClient,
    input: AgentTurnTraceGetInput,
    token: &str,
) -> AppResult<StubPayload> {
    let trace_id = input.trace_id.unwrap_or_default().trim().to_string();
    let turn_id = input.turn_id.unwrap_or_default().trim().to_string();
    if trace_id.is_empty() && turn_id.is_empty() {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "trace_id or turn_id is required",
            None,
        );
    }
    let body = json!({
        "trace_id": trace_id,
        "turn_id": turn_id,
    });

    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/turn/trace/get",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_turn_trace_get", result),
        Err(err) => {
            tracing::error!(command = "agent_turn_trace_get", error = %err, "Turn trace get query failed");
            err.into_app_result("Failed to get agent turn trace")
        }
    }
}

pub fn agent_turn_diagnostics_export(
    station_client: &StationClient,
    input: AgentTurnDiagnosticsInput,
    token: &str,
) -> AppResult<Vec<u8>> {
    let turn_id = input.turn_id.trim().to_string();
    if turn_id.is_empty() {
        return AppResult::fail(ErrorCode::InvalidArgument, "turn_id is required", None);
    }
    // #region debug-point A-E:diagnostics-export-boundary
    let turn_id_hash = hex::encode(Sha256::digest(turn_id.as_bytes()));
    let request_started = Instant::now();
    report_native_replay_debug(
        "E",
        "agent_turn/mod.rs:agent_turn_diagnostics_export:entry",
        "diagnostics export started",
        json!({
            "turnIdHash": turn_id_hash,
            "tokenPresent": !token.trim().is_empty(),
        }),
    );
    // #endregion
    let request = agent::ExportTurnDiagnosticsRequest { turn_id };
    match station_client.request_proto::<_, agent::ExportTurnDiagnosticsResponse>(
        Method::POST,
        "/sub-agent/agent/turn/diagnostics/export",
        token,
        None,
        Some(&request),
    ) {
        Ok(response) => {
            // #region debug-point A-D:diagnostics-export-success
            let encoded = response.encode_to_vec();
            let replay = response.replay.as_ref();
            report_native_replay_debug(
                "A-D",
                "agent_turn/mod.rs:agent_turn_diagnostics_export:success",
                "diagnostics export decoded",
                json!({
                    "turnIdHash": turn_id_hash,
                    "durationMs": request_started.elapsed().as_millis(),
                    "encodedBytes": encoded.len(),
                    "replayPresent": replay.is_some(),
                    "attemptCount": replay.map(|value| value.attempts.len()).unwrap_or_default(),
                    "toolCallCount": replay.map(|value| value.tool_calls.len()).unwrap_or_default(),
                    "messageCount": replay.map(|value| value.messages.len()).unwrap_or_default(),
                }),
            );
            // #endregion
            AppResult::success(encoded)
        }
        Err(err) => {
            // #region debug-point A-E:diagnostics-export-error
            report_native_replay_debug(
                "A-E",
                "agent_turn/mod.rs:agent_turn_diagnostics_export:error",
                "diagnostics export failed",
                json!({
                    "turnIdHash": turn_id_hash,
                    "durationMs": request_started.elapsed().as_millis(),
                    "error": err.to_string(),
                    "errorType": std::any::type_name_of_val(&err),
                }),
            );
            // #endregion
            tracing::error!(command = "agent_turn_diagnostics_export", error = %err);
            err.into_app_result("Failed to export agent turn diagnostics")
        }
    }
}

pub fn agent_turn_attributions_get(
    station_client: &StationClient,
    input: AgentTurnAttributionsInput,
    token: &str,
) -> AppResult<Vec<u8>> {
    let turn_ids = input
        .turn_ids
        .into_iter()
        .map(|turn_id| turn_id.trim().to_string())
        .filter(|turn_id| !turn_id.is_empty())
        .collect::<Vec<_>>();
    if turn_ids.is_empty() || turn_ids.len() > 100 {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "between 1 and 100 turn_ids are required",
            None,
        );
    }
    let request = agent::GetTurnAttributionsRequest { turn_ids };
    match station_client.request_proto::<_, agent::GetTurnAttributionsResponse>(
        Method::POST,
        "/sub-agent/agent/turn/attribution/get",
        token,
        None,
        Some(&request),
    ) {
        Ok(response) => AppResult::success(response.encode_to_vec()),
        Err(error) => error.into_app_result("agent.turnAttributionFailed"),
    }
}

pub fn agent_execute_turn_stream(
    station_client: &StationClient,
    app: AppHandle,
    stream_id: String,
    mut input: AgentExecuteTurnInput,
    token: String,
    ptid: String,
    mut cancellation: LiveStreamCancellation,
) {
    let provider = input.provider.as_deref().unwrap_or("").trim().to_string();
    let window_label = cancellation.key.window_label.clone();
    let result = match apply_resolved_agent_workspace(&mut input) {
        Err(error) => Err(error),
        Ok(()) => {
            if input.available_tools.is_none() {
                if let Ok(tool_entries) = tools::tools_list_entries(&ptid) {
                    input.available_tools = Some(tool_entries);
                }
            }
            let body = build_turn_request_body(input, true);
            stream_station_turn(
                station_client,
                &app,
                &window_label,
                &stream_id,
                &body,
                &token,
                &ptid,
                &mut cancellation.receiver,
                provider.as_str(),
            )
        }
    };
    if let Err(error) = result {
        emit_resolved_error_to(&app, &window_label, &stream_id, &ptid, &provider, &error);
    }
    unregister_agent_turn_live_stream(&cancellation.key, cancellation.generation);
}

pub async fn agent_replay_turn_stream(
    station_client: &StationClient,
    app: AppHandle,
    window_label: String,
    stream_id: String,
    token: String,
    ptid: String,
    conversation_id: String,
    turn_id: String,
    attempt_id: String,
    after_sequence: i64,
    replay_only: bool,
    mut cancellation: ReplayCancellation,
) {
    let mut replay_cursor = after_sequence;
    if let Err(error) = replay_station_turn_events_with_retry(
        station_client,
        &app,
        &window_label,
        &stream_id,
        &token,
        &ptid,
        &conversation_id,
        &turn_id,
        &attempt_id,
        &mut replay_cursor,
        replay_only,
        &mut cancellation.receiver,
    )
    .await
    {
        emit_turn_stream_event_to(
            &app,
            &window_label,
            &stream_id,
            &ptid,
            "recovery_failed",
            json!({
                "type": "recovery_failed",
                "error": error,
                "turnId": turn_id,
                "conversationId": conversation_id,
                "seq": replay_cursor
            }),
        );
    }
    unregister_agent_turn_replay_stream(&cancellation.key, cancellation.generation);
}

fn build_turn_request_body(input: AgentExecuteTurnInput, stream: bool) -> Value {
    let mut body = json!({
        "client_idempotency_key": input.client_idempotency_key,
        "conversation_id": input.conversation_id,
        "agent_id": input.agent_id,
        "user_input": input.user_input,
        "attachments": input.attachments.unwrap_or_default(),
        "stream": stream,
        "effort": input.effort.unwrap_or_else(|| "medium".to_string()),
        "context_window_size": input.context_window_size.unwrap_or(128000),
        "max_retries": input.max_retries.unwrap_or(3),
    });
    if let Some(provider) = input.provider.filter(|value| !value.trim().is_empty()) {
        body["provider"] = json!(provider);
    }
    if let Some(model) = input.model.filter(|value| !value.trim().is_empty()) {
        body["model"] = json!(model);
    }
    if let Some(selection) = input.execution_selection {
        body["execution_selection"] = json!(selection);
    }
    if let Some(requested_budget) = input.requested_budget {
        body["requested_budget"] = json!(requested_budget);
    }
    if let Some(admission_intent) = input.admission_intent {
        body["admission_intent"] = json!(admission_intent);
    }
    if let Some(thinking_mode) = input.thinking_mode.filter(|value| !value.trim().is_empty()) {
        body["thinking_mode"] = json!(thinking_mode);
    }
    if let Some(permission_mode) = input
        .permission_mode
        .filter(|value| !value.trim().is_empty())
    {
        body["permission_mode"] = json!(permission_mode);
    }
    if let Some(session_id) = input
        .client_capability_session_id
        .filter(|value| !value.trim().is_empty())
    {
        body["client_capability_session_id"] = json!(session_id);
    }
    if let Some(tools) = input.available_tools.filter(|value| !value.is_empty()) {
        body["available_tools"] = json!(tools);
    }
    if let Some(true) = input.memory_disabled {
        body["memory_disabled"] = json!(true);
    }
    body
}

fn apply_resolved_agent_workspace(input: &mut AgentExecuteTurnInput) -> Result<(), String> {
    let workspace = agent_workspace::resolve_agent_workspace(input)?;
    input.workspace_root = Some(workspace.path.to_string_lossy().to_string());
    Ok(())
}

fn stream_station_turn(
    station_client: &StationClient,
    app: &AppHandle,
    window_label: &str,
    stream_id: &str,
    body: &Value,
    token: &str,
    ptid: &str,
    cancellation: &mut watch::Receiver<LiveStreamControl>,
    provider_id: &str,
) -> Result<(), String> {
    let effective_provider = body
        .get("provider")
        .and_then(|v| v.as_str())
        .unwrap_or(provider_id);

    let request_cancellation = CancellationToken::new();
    let response = station_client
        .open_json_stream(
            "/sub-agent/agent/turn/stream",
            token.trim(),
            body,
            Duration::from_secs(24 * 60 * 60),
            ReplayPolicy::Never,
            request_cancellation.clone(),
        )
        .map_err(|error| format!("Station turn stream request failed: {error}"))?;
    let admission_control = live_stream_control(cancellation);
    let admitted_turn_id = response
        .headers
        .get("x-agent-turn-id")
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or_default()
        .to_string();
    if !(200..300).contains(&response.status) {
        return Err(format!(
            "Station turn stream returned HTTP {}",
            response.status
        ));
    }
    if admission_control == LiveStreamControl::CancelTurn {
        if admitted_turn_id.is_empty() {
            return Err("agent.error.streamIdentityMissing".to_string());
        }
        crate::application::computer_use::stop_turn(ptid, &admitted_turn_id);
        return cancel_live_stream_turn(station_client, &admitted_turn_id, token);
    }
    if admission_control == LiveStreamControl::DisconnectTransport && admitted_turn_id.is_empty() {
        return Err("agent.error.streamIdentityMissing".to_string());
    }
    let _stream_fence =
        watch_transport_cancellation(cancellation.clone(), request_cancellation, |control| {
            *control != LiveStreamControl::Active
        });

    let mut error_emitted = false;
    let mut terminal_received = false;
    let mut last_sequence = 0_i64;
    // The running cursor starts from the admitted id; the original stays
    // borrowed by the synthetic turn_identity event emitted below.
    let mut turn_id = admitted_turn_id.clone();
    let mut transport_error: Option<String> = None;
    let mut transport_disconnect_requested =
        admission_control == LiveStreamControl::DisconnectTransport;
    let mut conversation_id = body
        .get("conversation_id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();

    // Publish the admitted Turn identity the moment the Station header arrives,
    // before the executor emits its first body event. The webview binds this to
    // the optimistic turn; without it, a snapshot reconcile during a slow
    // provider connect projects the same turn twice.
    if !admitted_turn_id.is_empty() {
        emit_turn_stream_event_to(
            app,
            window_label,
            stream_id,
            ptid,
            "turn_identity",
            json!({
                "type": "turn_identity",
                "turnId": admitted_turn_id,
                "conversationId": conversation_id,
            }),
        );
    }

    let mut body = response.body;
    let mut buffer = Vec::new();
    let mut chunk_buffer = [0_u8; 4096];
    'stream: loop {
        if transport_disconnect_requested {
            break;
        }
        match live_stream_control(cancellation) {
            LiveStreamControl::CancelTurn => {
                if turn_id.is_empty() {
                    return Ok(());
                }
                crate::application::computer_use::stop_turn(ptid, &turn_id);
                return cancel_live_stream_turn(station_client, &turn_id, token);
            }
            LiveStreamControl::DisconnectTransport => {
                transport_disconnect_requested = true;
                break;
            }
            LiveStreamControl::Active => {}
        }
        let read = match body.read(&mut chunk_buffer) {
            Ok(read) => read,
            Err(error) => {
                transport_error = Some(format!("failed to read Station turn stream: {error}"));
                break;
            }
        };
        if read == 0 {
            break;
        }
        buffer.extend_from_slice(&chunk_buffer[..read]);
        while let Some((event, data)) = take_sse_frame(&mut buffer)? {
            update_turn_cursor(
                &data,
                &mut turn_id,
                &mut conversation_id,
                &mut last_sequence,
            );
            let data = bind_turn_stream_identity(data, &turn_id, &conversation_id);
            match live_stream_control(cancellation) {
                LiveStreamControl::CancelTurn => {
                    if turn_id.is_empty() {
                        return Ok(());
                    }
                    crate::application::computer_use::stop_turn(ptid, &turn_id);
                    return cancel_live_stream_turn(station_client, &turn_id, token);
                }
                LiveStreamControl::DisconnectTransport => {
                    transport_disconnect_requested = true;
                    break 'stream;
                }
                LiveStreamControl::Active => {}
            }
            if matches!(event.as_str(), "done" | "error" | "cancelled") {
                terminal_received = true;
                crate::application::computer_use::end_turn(ptid, &turn_id);
            }
            if event == "error" {
                if error_emitted {
                    continue;
                }
                error_emitted = true;
                let payload = station_stream_error_payload(effective_provider, data);
                emit_turn_stream_event_to(app, window_label, stream_id, ptid, "error", payload);
            } else {
                emit_turn_stream_event_to(app, window_label, stream_id, ptid, &event, data);
            }
            if terminal_received {
                return Ok(());
            }
        }
    }
    if should_flush_live_stream_tail(transport_disconnect_requested, &buffer) {
        let frame = String::from_utf8(buffer)
            .map_err(|error| format!("Station turn stream returned invalid UTF-8: {error}"))?;
        if let Some((event, data)) = parse_sse_frame(&frame) {
            update_turn_cursor(
                &data,
                &mut turn_id,
                &mut conversation_id,
                &mut last_sequence,
            );
            let data = bind_turn_stream_identity(data, &turn_id, &conversation_id);
            if matches!(event.as_str(), "done" | "error" | "cancelled") {
                terminal_received = true;
                crate::application::computer_use::end_turn(ptid, &turn_id);
            }
            if event == "error" {
                let payload = station_stream_error_payload(effective_provider, data);
                emit_turn_stream_event_to(app, window_label, stream_id, ptid, "error", payload);
            } else {
                emit_turn_stream_event_to(app, window_label, stream_id, ptid, &event, data);
            }
        }
    }
    if !terminal_received && live_stream_control(cancellation) != LiveStreamControl::CancelTurn {
        if (turn_id.is_empty() || conversation_id.is_empty()) && transport_error.is_some() {
            return Err(transport_error.unwrap_or_else(|| {
                "Station stream closed before turn identity was received".to_string()
            }));
        }
        emit_turn_stream_event_to(
            app,
            window_label,
            stream_id,
            ptid,
            "connection_lost",
            json!({
                "type": "connection_lost",
                "reason": if transport_disconnect_requested {
                    "transport_disconnect_requested".to_string()
                } else {
                    transport_error.unwrap_or_else(|| "station_stream_closed".to_string())
                },
                "turnId": turn_id,
                "conversationId": conversation_id,
                "seq": last_sequence,
                "recoveryHandoff": true
            }),
        );
    }
    if live_stream_control(cancellation) == LiveStreamControl::CancelTurn && !turn_id.is_empty() {
        crate::application::computer_use::stop_turn(ptid, &turn_id);
        return cancel_live_stream_turn(station_client, &turn_id, token);
    }
    Ok(())
}

struct StreamTransportFence(CancellationToken);

impl Drop for StreamTransportFence {
    fn drop(&mut self) {
        self.0.cancel();
    }
}

fn watch_transport_cancellation<T: Clone + Send + Sync + 'static>(
    mut receiver: watch::Receiver<T>,
    transport: CancellationToken,
    cancelled: fn(&T) -> bool,
) -> StreamTransportFence {
    let stop = CancellationToken::new();
    let stopped = stop.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            if cancelled(&receiver.borrow()) {
                transport.cancel();
                return;
            }
            tokio::select! {
                _ = stopped.cancelled() => return,
                changed = receiver.changed() => {
                    if changed.is_err() { transport.cancel(); return; }
                }
            }
        }
    });
    StreamTransportFence(stop)
}

fn deadline_transport_cancellation(
    transport: CancellationToken,
    timeout: Duration,
) -> StreamTransportFence {
    let stop = CancellationToken::new();
    let stopped = stop.clone();
    tauri::async_runtime::spawn(async move {
        tokio::select! {
            _ = stopped.cancelled() => {}
            _ = tokio::time::sleep(timeout) => transport.cancel(),
        }
    });
    StreamTransportFence(stop)
}

enum CancellableStreamItem<T> {
    Item(T),
    Cancelled,
}

enum LiveStreamItem<T> {
    Item(T),
    Control(LiveStreamControl),
}

async fn await_stream_admission<F, T>(
    response: F,
    cancellation: &mut watch::Receiver<LiveStreamControl>,
    timeout: Duration,
) -> Result<(T, LiveStreamControl), String>
where
    F: Future<Output = T>,
{
    tokio::pin!(response);
    let deadline = tokio::time::Instant::now() + timeout;
    let mut requested_control = live_stream_control(cancellation);
    loop {
        tokio::select! {
            output = &mut response => {
                let current_control = live_stream_control(cancellation);
                return Ok((output, if current_control == LiveStreamControl::Active {
                    requested_control
                } else {
                    current_control
                }));
            }
            _ = tokio::time::sleep_until(deadline) => {
                return Err("agent.error.streamAdmissionTimeout".to_string());
            }
            changed = cancellation.changed() => {
                if changed.is_err() {
                    requested_control = LiveStreamControl::CancelTurn;
                } else {
                    requested_control = live_stream_control(cancellation);
                }
            }
        }
    }
}

async fn next_live_stream_item_or_control<F, T>(
    item: F,
    cancellation: &mut watch::Receiver<LiveStreamControl>,
) -> LiveStreamItem<T>
where
    F: Future<Output = T>,
{
    let current_control = live_stream_control(cancellation);
    if current_control != LiveStreamControl::Active {
        return LiveStreamItem::Control(current_control);
    }
    tokio::select! {
        item = item => LiveStreamItem::Item(item),
        changed = cancellation.changed() => {
            if changed.is_err() {
                LiveStreamItem::Control(LiveStreamControl::CancelTurn)
            } else {
                LiveStreamItem::Control(live_stream_control(cancellation))
            }
        }
    }
}

fn live_stream_control(cancellation: &watch::Receiver<LiveStreamControl>) -> LiveStreamControl {
    *cancellation.borrow()
}

async fn next_stream_item_or_cancel<F, T>(
    item: F,
    cancellation: &mut watch::Receiver<bool>,
) -> CancellableStreamItem<T>
where
    F: Future<Output = T>,
{
    if replay_is_cancelled(cancellation) {
        return CancellableStreamItem::Cancelled;
    }
    tokio::select! {
        item = item => CancellableStreamItem::Item(item),
        changed = cancellation.changed() => {
            let _ = changed;
            CancellableStreamItem::Cancelled
        }
    }
}

fn cancel_live_stream_turn(
    station_client: &StationClient,
    turn_id: &str,
    token: &str,
) -> Result<(), String> {
    let result = cancel_agent_turn(station_client, &agent::CancelTurnRequest {
        turn_id: turn_id.into(), ..Default::default()
    }, token);
    if result.ok && result.data.as_ref().and_then(|bytes| {
        agent::CancelTurnResponse::decode(bytes.as_slice()).ok()
    }).as_ref().is_some_and(|response| {
        response.disposition == agent::TurnCancellationDisposition::Cancelled as i32
            && response.cancellation_event_seq > 0
            && response.turn.as_ref().is_some_and(|turn| {
                turn.turn_id == turn_id && turn.status == agent::AgentTurnStatus::Cancelled as i32
            })
    }) {
        return Ok(());
    }
    let message = result
        .error
        .map(|error| error.message)
        .unwrap_or_else(|| "Agent turn cancellation failed".to_string());
    Err(message)
}

fn update_turn_cursor(
    data: &Value,
    turn_id: &mut String,
    conversation_id: &mut String,
    last_sequence: &mut i64,
) {
    if let Some(value) = data
        .get("turnId")
        .or_else(|| data.get("turn_id"))
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
    {
        *turn_id = value.to_string();
    }
    if let Some(value) = data
        .get("conversationId")
        .or_else(|| data.get("conversation_id"))
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
    {
        *conversation_id = value.to_string();
    }
    let sequence = data
        .get("seq")
        .and_then(|value| value.as_i64().or_else(|| value.as_str()?.parse().ok()))
        .unwrap_or_default();
    if sequence > *last_sequence {
        *last_sequence = sequence;
    }
}

fn bind_turn_stream_identity(mut data: Value, turn_id: &str, conversation_id: &str) -> Value {
    let Some(payload) = data.as_object_mut() else {
        return data;
    };
    if !turn_id.is_empty() && !payload.contains_key("turnId") && !payload.contains_key("turn_id") {
        payload.insert("turnId".to_string(), json!(turn_id));
    }
    if !conversation_id.is_empty()
        && !payload.contains_key("conversationId")
        && !payload.contains_key("conversation_id")
    {
        payload.insert("conversationId".to_string(), json!(conversation_id));
    }
    data
}

fn replay_is_cancelled(cancellation: &watch::Receiver<bool>) -> bool {
    *cancellation.borrow()
}

async fn wait_for_replay_retry(delay: Duration, cancellation: &mut watch::Receiver<bool>) -> bool {
    if replay_is_cancelled(cancellation) {
        return true;
    }
    tokio::select! {
        _ = tokio::time::sleep(delay) => false,
        changed = cancellation.changed() => {
            changed.is_err() || replay_is_cancelled(cancellation)
        }
    }
}

async fn replay_station_turn_events_with_retry(
    station_client: &StationClient,
    app: &AppHandle,
    window_label: &str,
    stream_id: &str,
    token: &str,
    ptid: &str,
    conversation_id: &str,
    turn_id: &str,
    attempt_id: &str,
    replay_cursor: &mut i64,
    replay_only: bool,
    cancellation: &mut watch::Receiver<bool>,
) -> Result<(), String> {
    let mut last_error = None;
    for attempt in 0..=AGENT_REPLAY_BACKOFF_MS.len() {
        if replay_is_cancelled(cancellation) {
            return Ok(());
        }
        if attempt > 0
            && wait_for_replay_retry(
                Duration::from_millis(AGENT_REPLAY_BACKOFF_MS[attempt - 1]),
                cancellation,
            )
            .await
        {
            return Ok(());
        }
        emit_turn_stream_event_to(
            app,
            window_label,
            stream_id,
            ptid,
            "reconnecting",
            json!({
                "type": "reconnecting",
                "attempt": attempt + 1,
                "turnId": turn_id,
                "conversationId": conversation_id,
                "seq": *replay_cursor
            }),
        );
        emit_turn_stream_event_to(
            app,
            window_label,
            stream_id,
            ptid,
            "replaying",
            json!({
                "type": "replaying",
                "turnId": turn_id,
                "conversationId": conversation_id,
                "seq": *replay_cursor
            }),
        );
        let replay_client = station_client.clone();
        let replay_app = app.clone();
        let replay_window_label = window_label.to_string();
        let replay_stream_id = stream_id.to_string();
        let replay_token = token.to_string();
        let replay_ptid = ptid.to_string();
        let replay_conversation_id = conversation_id.to_string();
        let replay_turn_id = turn_id.to_string();
        let replay_attempt_id = attempt_id.to_string();
        let mut replay_cancellation = cancellation.clone();
        let mut leg_cursor = *replay_cursor;
        let (outcome, delivered_cursor) = tauri::async_runtime::spawn_blocking(move || {
            let outcome = replay_station_turn_events(
                &replay_client,
                &replay_app,
                &replay_window_label,
                &replay_stream_id,
                &replay_token,
                &replay_ptid,
                &replay_conversation_id,
                &replay_turn_id,
                &replay_attempt_id,
                &mut leg_cursor,
                replay_only,
                &mut replay_cancellation,
            );
            (outcome, leg_cursor)
        })
        .await
        .map_err(|error| format!("Station replay task failed: {error}"))?;
        *replay_cursor = (*replay_cursor).max(delivered_cursor);
        match outcome {
            Ok(
                ReplayOutcome::Terminal | ReplayOutcome::Cancelled | ReplayOutcome::BoundedReadComplete,
            ) => return Ok(()),
            Err(error) => last_error = Some(error),
        }
    }
    Err(format!(
        "Station turn replay failed after {} attempts: {}",
        AGENT_REPLAY_BACKOFF_MS.len() + 1,
        last_error.unwrap_or_else(|| "unknown replay failure".to_string())
    ))
}

#[derive(Debug, PartialEq, Eq)]
enum ReplayOutcome {
    Terminal,
    Cancelled,
    BoundedReadComplete,
}

fn replay_delivery_outcome(
    replay_only: bool,
    catchup_done: bool,
    terminal: bool,
) -> Option<ReplayOutcome> {
    if replay_only {
        return catchup_done.then_some(ReplayOutcome::BoundedReadComplete);
    }
    terminal.then_some(ReplayOutcome::Terminal)
}

fn replay_event_is_terminal(event: &str, data: &Value) -> bool {
    if matches!(event, "done" | "error" | "cancelled") {
        return true;
    }
    if event != "snapshot" {
        return false;
    }
    matches!(
        data.get("status")
            .and_then(Value::as_str)
            .unwrap_or_default(),
        "completed" | "failed" | "cancelled" | "interrupted"
    )
}

fn replay_event_closes_stream(event: &str, data: &Value, live_tail_established: bool) -> bool {
    replay_event_is_terminal(event, data) && (live_tail_established || event == "snapshot")
}

fn build_replay_request_body(
    conversation_id: &str,
    turn_id: &str,
    attempt_id: &str,
    after_sequence: i64,
    replay_only: bool,
) -> Value {
    let mut body = json!({
        "conversation_id": conversation_id,
        "turn_id": turn_id,
        "afterSequence": after_sequence,
    });
    if !attempt_id.trim().is_empty() {
        body["attempt_id"] = json!(attempt_id.trim());
    }
    if replay_only {
        body["replay_only"] = json!(true);
    }
    body
}

fn take_sse_frame(buffer: &mut Vec<u8>) -> Result<Option<(String, Value)>, String> {
    let lf_boundary = buffer.windows(2).position(|window| window == b"\n\n");
    let crlf_boundary = buffer.windows(4).position(|window| window == b"\r\n\r\n");
    let boundary = match (lf_boundary, crlf_boundary) {
        (Some(lf), Some(crlf)) if lf <= crlf => Some((lf, 2)),
        (Some(_), Some(crlf)) => Some((crlf, 4)),
        (Some(lf), None) => Some((lf, 2)),
        (None, Some(crlf)) => Some((crlf, 4)),
        (None, None) => None,
    };
    let Some((index, delimiter_len)) = boundary else {
        return Ok(None);
    };
    let remainder = buffer.split_off(index + delimiter_len);
    let frame = std::mem::replace(buffer, remainder);
    let frame = String::from_utf8(frame[..index].to_vec())
        .map_err(|error| format!("Station turn replay returned invalid UTF-8: {error}"))?;
    Ok(parse_sse_frame(&frame))
}

fn should_flush_live_stream_tail(transport_disconnect_requested: bool, buffer: &[u8]) -> bool {
    !transport_disconnect_requested && !buffer.is_empty()
}

fn emit_replay_event(
    app: &AppHandle,
    window_label: &str,
    stream_id: &str,
    ptid: &str,
    event: String,
    data: Value,
    replay_turn_id: &mut String,
    replay_conversation_id: &mut String,
    last_sequence: &mut i64,
    live_tail_established: &mut bool,
) -> bool {
    update_turn_cursor(&data, replay_turn_id, replay_conversation_id, last_sequence);
    let data = bind_turn_stream_identity(data, replay_turn_id, replay_conversation_id);
    let terminal = replay_event_is_terminal(&event, &data);
    if terminal {
        crate::application::computer_use::end_turn(ptid, replay_turn_id);
    }
    if event == "snapshot" && terminal && !*live_tail_established {
        *live_tail_established = true;
        emit_turn_stream_event_to(
            app,
            window_label,
            stream_id,
            ptid,
            "reconciling",
            json!({
                "type": "reconciling",
                "turnId": replay_turn_id,
                "conversationId": replay_conversation_id,
                "seq": last_sequence
            }),
        );
        emit_turn_stream_event_to(
            app,
            window_label,
            stream_id,
            ptid,
            "connected",
            json!({
                "type": "connected",
                "turnId": replay_turn_id,
                "conversationId": replay_conversation_id,
                "seq": last_sequence
            }),
        );
        emit_turn_stream_event_to(app, window_label, stream_id, ptid, &event, data);
        return true;
    }
    if event == "catchup_done" && !*live_tail_established {
        *live_tail_established = true;
        emit_turn_stream_event_to(
            app,
            window_label,
            stream_id,
            ptid,
            "reconciling",
            json!({
                "type": "reconciling",
                "turnId": replay_turn_id,
                "conversationId": replay_conversation_id,
                "seq": last_sequence
            }),
        );
        emit_turn_stream_event_to(app, window_label, stream_id, ptid, &event, data);
        emit_turn_stream_event_to(
            app,
            window_label,
            stream_id,
            ptid,
            "connected",
            json!({
                "type": "connected",
                "turnId": replay_turn_id,
                "conversationId": replay_conversation_id,
                "seq": last_sequence
            }),
        );
        return false;
    }
    let closes_stream = replay_event_closes_stream(&event, &data, *live_tail_established);
    emit_turn_stream_event_to(app, window_label, stream_id, ptid, &event, data);
    closes_stream
}

fn replay_station_turn_events(
    station_client: &StationClient,
    app: &AppHandle,
    window_label: &str,
    stream_id: &str,
    token: &str,
    ptid: &str,
    conversation_id: &str,
    turn_id: &str,
    attempt_id: &str,
    last_sequence: &mut i64,
    replay_only: bool,
    cancellation: &mut watch::Receiver<bool>,
) -> Result<ReplayOutcome, String> {
    if conversation_id.trim().is_empty() || turn_id.trim().is_empty() {
        return Err("Station stream closed before turn identity was received".to_string());
    }
    if replay_is_cancelled(cancellation) {
        return Ok(ReplayOutcome::Cancelled);
    }
    let transport_cancellation = CancellationToken::new();
    let _stream_fence = watch_transport_cancellation(
        cancellation.clone(),
        transport_cancellation.clone(),
        |cancelled| *cancelled,
    );
    let mut response = station_client
        .open_json_stream(
            "/sub-agent/agent/conversation/events",
            token.trim(),
            &build_replay_request_body(
                conversation_id, turn_id, attempt_id, *last_sequence, replay_only,
            ),
            Duration::from_secs(24 * 60 * 60),
            ReplayPolicy::SafeRead,
            transport_cancellation.clone(),
        )
        .map_err(|error| format!("Station turn replay request failed: {error}"))?;
    if !(200..300).contains(&response.status) {
        return Err(format!(
            "Station turn replay returned HTTP {}",
            response.status
        ));
    }
    // #region debug-point D:station-replay-response
    report_native_replay_debug(
        "D",
        "agent_turn::replay_station_turn_events",
        "Station replay response accepted",
        json!({ "status": response.status }),
    );
    // #endregion
    let mut buffer = Vec::new();
    let mut chunk = [0_u8; 4096];
    let mut live_tail_established = false;
    let mut catchup_fence = Some(deadline_transport_cancellation(
        transport_cancellation.clone(),
        AGENT_STREAM_ADMISSION_TIMEOUT,
    ));
    let catchup_deadline = Instant::now() + AGENT_STREAM_ADMISSION_TIMEOUT;
    let mut replay_turn_id = turn_id.to_string();
    let mut replay_conversation_id = conversation_id.to_string();
    loop {
        if replay_is_cancelled(cancellation) {
            return Ok(ReplayOutcome::Cancelled);
        }
        if !live_tail_established && Instant::now() >= catchup_deadline {
            return Err("Station turn replay catchup timed out".to_string());
        }
        let read = match response.body.read(&mut chunk) {
            Ok(read) => read,
            Err(_) if replay_is_cancelled(cancellation) => return Ok(ReplayOutcome::Cancelled),
            Err(_) if !live_tail_established && transport_cancellation.is_cancelled() => {
                return Err("Station turn replay catchup timed out".to_string())
            }
            Err(error) => return Err(format!("failed to read Station turn replay: {error}")),
        };
        if read == 0 {
            break;
        }
        buffer.extend_from_slice(&chunk[..read]);
        while let Some((event, data)) = take_sse_frame(&mut buffer)? {
            let catchup_done = event == "catchup_done";
            let terminal = emit_replay_event(
                app,
                window_label,
                stream_id,
                ptid,
                event,
                data,
                &mut replay_turn_id,
                &mut replay_conversation_id,
                last_sequence,
                &mut live_tail_established,
            );
            if let Some(outcome) = replay_delivery_outcome(replay_only, catchup_done, terminal) {
                return Ok(outcome);
            }
            if live_tail_established {
                catchup_fence.take();
            }
        }
    }
    if !buffer.is_empty() {
        let frame = String::from_utf8(buffer)
            .map_err(|error| format!("Station turn replay returned invalid UTF-8: {error}"))?;
        if let Some((event, data)) = parse_sse_frame(&frame) {
            let catchup_done = event == "catchup_done";
            let terminal = emit_replay_event(
                app,
                window_label,
                stream_id,
                ptid,
                event,
                data,
                &mut replay_turn_id,
                &mut replay_conversation_id,
                last_sequence,
                &mut live_tail_established,
            );
            if let Some(outcome) = replay_delivery_outcome(replay_only, catchup_done, terminal) {
                return Ok(outcome);
            }
        }
    }
    let state = if live_tail_established {
        "after live tail establishment"
    } else {
        "before catchup_done"
    };
    Err(format!("Station turn replay closed {state}"))
}

fn read_sse_frame<R: BufRead>(reader: &mut R) -> Result<Option<(String, Value)>, String> {
    let mut frame = String::new();
    loop {
        let mut line = String::new();
        let read = reader
            .read_line(&mut line)
            .map_err(|error| format!("failed to read SSE frame: {error}"))?;
        if read == 0 {
            return Ok(parse_sse_frame(&frame));
        }
        if line == "\n" || line == "\r\n" {
            if let Some(parsed) = parse_sse_frame(&frame) {
                return Ok(Some(parsed));
            }
            frame.clear();
            continue;
        }
        frame.push_str(&line);
    }
}

fn string_field(data: &Value, key: &str) -> Option<String> {
    data.get(key)
        .and_then(Value::as_str)
        .map(str::to_string)
        .filter(|value| !value.is_empty())
}

fn parse_sse_frame(frame: &str) -> Option<(String, Value)> {
    let mut event = "message".to_string();
    let mut data_lines = Vec::new();
    for line in frame.lines() {
        let line = line.trim_end_matches('\r');
        if let Some(value) = line.strip_prefix("event:") {
            event = value.trim().to_string();
        } else if let Some(value) = line.strip_prefix("data:") {
            data_lines.push(value.trim_start().to_string());
        }
    }
    if data_lines.is_empty() {
        return None;
    }
    let data = data_lines.join("\n");
    let parsed = serde_json::from_str::<Value>(&data).unwrap_or_else(|_| json!({ "raw": data }));
    Some((event, parsed))
}

fn resolved_turn_failure(
    provider_id: &str,
    raw_message: &str,
    details: Option<&Value>,
) -> AppResult<StubPayload> {
    let error_text = extract_station_error_message(raw_message, details);
    let resolved = error_resolver::resolve_error(provider_id, &error_text);
    let mut details_obj = json!({});
    if let Some(detail) = resolved.detail {
        details_obj["detail"] = json!(detail);
    }
    if let Some(action) = resolved.action {
        details_obj["resolution"] = json!(action);
    }
    if let Some(provider_id) = resolved.provider_id {
        details_obj["providerId"] = json!(provider_id);
    }
    AppResult::fail(
        ErrorCode::InternalError,
        resolved.message,
        Some(details_obj),
    )
}

fn extract_station_error_message(raw: &str, details: Option<&Value>) -> String {
    if let Some(body) = details
        .and_then(|value| value.get("body"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        return body.to_string();
    }
    raw.to_string()
}

fn emit_resolved_error_to(
    app: &AppHandle,
    window_label: &str,
    stream_id: &str,
    ptid: &str,
    provider_id: &str,
    raw_error: &str,
) {
    let wrapped =
        error_resolver::wrap_stream_error(provider_id, ProviderKind::Direct, raw_error, None);
    emit_turn_stream_event_to(app, window_label, stream_id, ptid, "error", wrapped);
}

fn station_stream_error_payload(provider_id: &str, data: Value) -> Value {
    let has_error_type = |payload: &Value| {
        payload
            .get("error_type")
            .and_then(Value::as_str)
            .is_some_and(|value| !value.trim().is_empty())
    };
    let typed = has_error_type(&data) || data.get("outcome_error").is_some_and(has_error_type);
    if typed {
        return data;
    }
    let raw = data
        .get("error")
        .and_then(Value::as_str)
        .unwrap_or("Unknown error");
    error_resolver::wrap_stream_error(provider_id, ProviderKind::Direct, raw, None)
}

fn emit_turn_stream_event_to(
    app: &AppHandle,
    window_label: &str,
    stream_id: &str,
    ptid: &str,
    event: &str,
    data: Value,
) {
    let emit_result = app.emit_to(
        window_label,
        AGENT_TURN_STREAM_EVENT,
        AgentTurnStreamEventPayload {
            stream_id: stream_id.to_string(),
            ptid: ptid.to_string(),
            event: event.to_string(),
            data,
        },
    );
    // #region debug-point B:event-emission
    if matches!(
        event,
        "reconnecting" | "replaying" | "reconciling" | "connected" | "snapshot" | "catchup_done"
    ) {
        report_native_replay_debug(
            "B",
            "agent_turn::emit_turn_stream_event_to",
            "Native replay event emitted",
            json!({
                "eventType": event,
                "windowLabel": window_label,
                "emitOk": emit_result.is_ok(),
            }),
        );
    }
    // #endregion
    if let Err(error) = emit_result {
        tracing::warn!(
            error = %error,
            window_label,
            "Failed to emit Agent replay stream event"
        );
    }
}

fn success_payload(command: &str, data: Value) -> AppResult<StubPayload> {
    AppResult::success(StubPayload {
        command: command.to_string(),
        status: data.to_string(),
    })
}

pub fn agent_conversation_list(
    station_client: &StationClient,
    input: AgentConversationListInput,
    token: &str,
) -> AppResult<StubPayload> {
    let agent_id = input.agent_id.trim().to_string();
    if agent_id.is_empty() {
        return AppResult::fail(ErrorCode::InvalidArgument, "agent_id is required", None);
    }
    let body = json!({
        "agent_id": agent_id,
        "status": input.status.unwrap_or_default(),
        "page": input.page.unwrap_or(1),
        "page_size": input.page_size.unwrap_or(50),
    });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/conversation/list",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_conversation_list", result),
        Err(err) => {
            tracing::error!(command = "agent_conversation_list", error = %err, "Conversation list failed");
            err.into_app_result("Failed to list agent conversations")
        }
    }
}

pub fn agent_conversation_get(
    station_client: &StationClient,
    input: AgentConversationGetInput,
    token: &str,
) -> AppResult<StubPayload> {
    let conversation_id = input.conversation_id.trim().to_string();
    if conversation_id.is_empty() {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "conversation_id is required",
            None,
        );
    }
    let body = json!({ "conversation_id": conversation_id });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/conversation/get",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_conversation_get", result),
        Err(err) => {
            tracing::error!(command = "agent_conversation_get", error = %err, "Conversation get failed");
            err.into_app_result("Failed to get agent conversation")
        }
    }
}

pub fn agent_conversation_create(
    station_client: &StationClient,
    input: AgentConversationCreateInput,
    token: &str,
) -> AppResult<StubPayload> {
    let agent_id = input.agent_id.trim().to_string();
    if agent_id.is_empty() {
        return AppResult::fail(ErrorCode::InvalidArgument, "agent_id is required", None);
    }
    let mut body = json!({
        "agent_id": agent_id,
    });
    if let Some(title) = input.title.filter(|s| !s.trim().is_empty()) {
        body["title"] = json!(title);
    }
    if let Some(desc) = input.description.filter(|s| !s.trim().is_empty()) {
        body["description"] = json!(desc);
    }
    if let Some(model) = input.model_name.filter(|s| !s.trim().is_empty()) {
        body["model_name"] = json!(model);
    }
    if let Some(provider) = input.provider_id.filter(|s| !s.trim().is_empty()) {
        body["provider_id"] = json!(provider);
    }
    if let Some(selection) = input.execution_selection {
        body["execution_selection"] = json!(selection);
    }
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/conversation/create",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_conversation_create", result),
        Err(err) => {
            tracing::error!(command = "agent_conversation_create", error = %err, "Conversation create failed");
            err.into_app_result("Failed to create agent conversation")
        }
    }
}

pub fn agent_conversation_messages(
    station_client: &StationClient,
    input: AgentConversationMessagesInput,
    token: &str,
) -> AppResult<StubPayload> {
    let conversation_id = input.conversation_id.trim().to_string();
    if conversation_id.is_empty() {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "conversation_id is required",
            None,
        );
    }
    let body = json!({
        "conversation_id": conversation_id,
        "after_seq": input.after_seq.unwrap_or(0),
        "before_seq": input.before_seq.unwrap_or(0),
        "limit": input.limit.unwrap_or(50),
    });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/conversation/messages",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_conversation_messages", result),
        Err(err) => {
            tracing::error!(command = "agent_conversation_messages", error = %err, "Conversation messages failed");
            err.into_app_result("Failed to list agent conversation messages")
        }
    }
}

pub fn agent_conversation_update(
    station_client: &StationClient,
    input: AgentConversationUpdateInput,
    token: &str,
) -> AppResult<StubPayload> {
    let conversation_id = input.conversation_id.trim().to_string();
    if conversation_id.is_empty() || input.expected_version == 0 {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "conversation_id and expected_version are required",
            None,
        );
    }
    let mut body = json!({
        "conversation_id": conversation_id,
        "expected_version": input.expected_version,
    });
    if let Some(title) = input.title {
        body["title"] = json!(title);
    }
    if let Some(description) = input.description {
        body["description"] = json!(description);
    }
    if let Some(meta) = input.meta {
        body["meta"] = json!(meta);
    }
    if let Some(branch) = input.active_branch_message_id {
        body["active_branch_message_id"] = json!(branch);
    }
    if let Some(model) = input.model_name {
        body["model_name"] = json!(model);
    }
    if let Some(provider) = input.provider_id {
        body["provider_id"] = json!(provider);
    }
    if let Some(selection) = input.execution_selection {
        body["execution_selection"] = json!(selection);
    }
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/conversation/update",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_conversation_update", result),
        Err(err) => err.into_app_result("Failed to update agent conversation"),
    }
}

pub fn agent_thread_create(
    station_client: &StationClient,
    input: AgentThreadCreateInput,
    token: &str,
) -> AppResult<StubPayload> {
    let conversation_id = input.conversation_id.trim().to_string();
    let source_message_id = input.source_message_id.trim().to_string();
    if conversation_id.is_empty() || source_message_id.is_empty() {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "conversation_id and source_message_id are required",
            None,
        );
    }
    let body = json!({
        "conversation_id": conversation_id,
        "source_message_id": source_message_id,
        "title": input.title.unwrap_or_default(),
    });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/thread/create",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_thread_create", result),
        Err(err) => {
            tracing::error!(command = "agent_thread_create", error = %err, "Thread create failed");
            err.into_app_result("Failed to create agent thread")
        }
    }
}

pub fn agent_thread_list(
    station_client: &StationClient,
    input: AgentThreadListInput,
    token: &str,
) -> AppResult<StubPayload> {
    let conversation_id = input.conversation_id.trim().to_string();
    if conversation_id.is_empty() {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "conversation_id is required",
            None,
        );
    }
    let body = json!({ "conversation_id": conversation_id });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/thread/list",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_thread_list", result),
        Err(err) => {
            tracing::error!(command = "agent_thread_list", error = %err, "Thread list failed");
            err.into_app_result("Failed to list agent threads")
        }
    }
}

pub fn agent_thread_messages(
    station_client: &StationClient,
    input: AgentThreadMessagesInput,
    token: &str,
) -> AppResult<StubPayload> {
    let thread_id = input.thread_id.trim().to_string();
    if thread_id.is_empty() {
        return AppResult::fail(ErrorCode::InvalidArgument, "thread_id is required", None);
    }
    let body = json!({
        "thread_id": thread_id,
        "after_seq": input.after_seq.unwrap_or(0),
    });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/thread/messages",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_thread_messages", result),
        Err(err) => {
            tracing::error!(command = "agent_thread_messages", error = %err, "Thread messages failed");
            err.into_app_result("Failed to list agent thread messages")
        }
    }
}

fn agent_group_member_ids_json(ids: Option<Vec<String>>) -> String {
    serde_json::to_string(&ids.unwrap_or_default()).unwrap_or_else(|_| "[]".to_string())
}

pub fn agent_group_create(
    station_client: &StationClient,
    input: AgentGroupCreateInput,
    token: &str,
) -> AppResult<StubPayload> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return AppResult::fail(ErrorCode::InvalidArgument, "name is required", None);
    }
    let body = json!({
        "name": name,
        "description": input.description.unwrap_or_default(),
        "member_agent_ids": agent_group_member_ids_json(input.member_agent_ids),
        "orchestration_mode": input.orchestration_mode.unwrap_or_else(|| "sequential".to_string()),
    });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/ecosystem/group/create",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_group_create", result),
        Err(err) => {
            tracing::error!(command = "agent_group_create", error = %err, "Agent group create failed");
            err.into_app_result("Failed to create agent group")
        }
    }
}

pub fn agent_group_update(
    station_client: &StationClient,
    input: AgentGroupUpdateInput,
    token: &str,
) -> AppResult<StubPayload> {
    let id = input.id.trim().to_string();
    if id.is_empty() {
        return AppResult::fail(ErrorCode::InvalidArgument, "id is required", None);
    }
    let body = json!({
        "id": id,
        "name": input.name.unwrap_or_default(),
        "description": input.description.unwrap_or_default(),
        "member_agent_ids": agent_group_member_ids_json(input.member_agent_ids),
        "orchestration_mode": input.orchestration_mode.unwrap_or_else(|| "sequential".to_string()),
    });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/ecosystem/group/update",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_group_update", result),
        Err(err) => {
            tracing::error!(command = "agent_group_update", error = %err, "Agent group update failed");
            err.into_app_result("Failed to update agent group")
        }
    }
}

pub fn agent_group_delete(
    station_client: &StationClient,
    input: AgentGroupDeleteInput,
    token: &str,
) -> AppResult<StubPayload> {
    let id = input.id.trim().to_string();
    if id.is_empty() {
        return AppResult::fail(ErrorCode::InvalidArgument, "id is required", None);
    }
    let body = json!({ "id": id });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/ecosystem/group/delete",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_group_delete", result),
        Err(err) => {
            tracing::error!(command = "agent_group_delete", error = %err, "Agent group delete failed");
            err.into_app_result("Failed to delete agent group")
        }
    }
}

pub fn agent_group_list(station_client: &StationClient, token: &str) -> AppResult<StubPayload> {
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/ecosystem/group/list",
        token,
        None,
        Some(json!({})),
    ) {
        Ok(result) => success_payload("agent_group_list", result),
        Err(err) => {
            tracing::error!(command = "agent_group_list", error = %err, "Agent group list failed");
            err.into_app_result("Failed to list agent groups")
        }
    }
}

pub fn topic_comment_create(
    station_client: &StationClient,
    input: TopicCommentCreateInput,
    token: &str,
) -> AppResult<StubPayload> {
    let topic_key = input.topic_key.trim().to_string();
    let content = input.content.trim().to_string();
    if topic_key.is_empty() || content.is_empty() {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "topic_key and content are required",
            None,
        );
    }
    let body = json!({ "topic_key": topic_key, "content": content });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/ecosystem/comment/create",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("topic_comment_create", result),
        Err(err) => {
            tracing::error!(command = "topic_comment_create", error = %err, "Topic comment create failed");
            err.into_app_result("Failed to create topic comment")
        }
    }
}

pub fn topic_comment_delete(
    station_client: &StationClient,
    input: TopicCommentDeleteInput,
    token: &str,
) -> AppResult<StubPayload> {
    let topic_key = input.topic_key.trim().to_string();
    let comment_id = input.comment_id.trim().to_string();
    if topic_key.is_empty() || comment_id.is_empty() {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "topic_key and comment_id are required",
            None,
        );
    }
    let body = json!({ "topic_key": topic_key, "comment_id": comment_id });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/ecosystem/comment/delete",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("topic_comment_delete", result),
        Err(err) => {
            tracing::error!(command = "topic_comment_delete", error = %err, "Topic comment delete failed");
            err.into_app_result("Failed to delete topic comment")
        }
    }
}

pub fn topic_comment_list(
    station_client: &StationClient,
    input: TopicCommentListInput,
    token: &str,
) -> AppResult<StubPayload> {
    let topic_key = input.topic_key.trim().to_string();
    if topic_key.is_empty() {
        return AppResult::fail(ErrorCode::InvalidArgument, "topic_key is required", None);
    }
    let body = json!({ "topic_key": topic_key });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/ecosystem/comment/list",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("topic_comment_list", result),
        Err(err) => {
            tracing::error!(command = "topic_comment_list", error = %err, "Topic comment list failed");
            err.into_app_result("Failed to list topic comments")
        }
    }
}

pub fn agent_task_create(
    station_client: &StationClient,
    input: AgentTaskCreateInput,
    token: &str,
) -> AppResult<StubPayload> {
    let title = input.title.trim().to_string();
    let agent_id = input.agent_id.trim().to_string();
    if title.is_empty() || agent_id.is_empty() {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "title and agent_id are required",
            None,
        );
    }
    let body = json!({
        "title": title,
        "description": input.description.unwrap_or_default(),
        "agent_id": agent_id,
        "priority": input.priority.unwrap_or_else(|| "medium".to_string()),
        "topic_key": input.topic_key.unwrap_or_default(),
    });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/task/create",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_task_create", result),
        Err(err) => {
            tracing::error!(command = "agent_task_create", error = %err, "Agent task create failed");
            err.into_app_result("Failed to create agent task")
        }
    }
}

pub fn agent_task_list(
    station_client: &StationClient,
    input: AgentTaskListInput,
    token: &str,
) -> AppResult<StubPayload> {
    let body = json!({
        "agent_id": input.agent_id.unwrap_or_default(),
        "include_archived": input.include_archived.unwrap_or(false),
    });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/task/list",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_task_list", result),
        Err(err) => {
            tracing::error!(command = "agent_task_list", error = %err, "Agent task list failed");
            err.into_app_result("Failed to list agent tasks")
        }
    }
}

pub fn agent_task_status(
    station_client: &StationClient,
    input: AgentTaskStatusInput,
    token: &str,
) -> AppResult<StubPayload> {
    let id = input.id.trim().to_string();
    let status = input.status.trim().to_string();
    if id.is_empty() || status.is_empty() {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "id and status are required",
            None,
        );
    }
    let body = json!({
        "id": id,
        "status": status,
        "result": input.result.unwrap_or_default(),
        "error": input.error.unwrap_or_default(),
    });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/task/status",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_task_status", result),
        Err(err) => {
            tracing::error!(command = "agent_task_status", error = %err, "Agent task status failed");
            err.into_app_result("Failed to update agent task status")
        }
    }
}

pub fn agent_task_delete(
    station_client: &StationClient,
    input: AgentTaskDeleteInput,
    token: &str,
) -> AppResult<StubPayload> {
    let id = input.id.trim().to_string();
    if id.is_empty() {
        return AppResult::fail(ErrorCode::InvalidArgument, "id is required", None);
    }
    let body = json!({ "id": id });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/task/delete",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_task_delete", result),
        Err(err) => {
            tracing::error!(command = "agent_task_delete", error = %err, "Agent task delete failed");
            err.into_app_result("Failed to delete agent task")
        }
    }
}

pub fn agent_task_archive(
    station_client: &StationClient,
    input: AgentTaskArchiveInput,
    token: &str,
) -> AppResult<StubPayload> {
    let id = input.id.trim().to_string();
    if id.is_empty() {
        return AppResult::fail(ErrorCode::InvalidArgument, "id is required", None);
    }
    let body = json!({ "id": id });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/task/archive",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_task_archive", result),
        Err(err) => {
            tracing::error!(command = "agent_task_archive", error = %err, "Agent task archive failed");
            err.into_app_result("Failed to archive agent task")
        }
    }
}

pub fn agent_task_restore(
    station_client: &StationClient,
    input: AgentTaskArchiveInput,
    token: &str,
) -> AppResult<StubPayload> {
    let id = input.id.trim().to_string();
    if id.is_empty() {
        return AppResult::fail(ErrorCode::InvalidArgument, "id is required", None);
    }
    let body = json!({ "id": id });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/task/restore",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_task_restore", result),
        Err(err) => {
            tracing::error!(command = "agent_task_restore", error = %err, "Agent task restore failed");
            err.into_app_result("Failed to restore agent task")
        }
    }
}

pub fn agent_unified_work_list(
    station_client: &StationClient,
    input: UnifiedWorkListInput,
    token: &str,
) -> AppResult<StubPayload> {
    let body = json!({
        "include_archived": input.include_archived.unwrap_or(false),
        "conversation_limit_per_agent": input.conversation_limit_per_agent.unwrap_or(20),
    });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/unified-work/list",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_unified_work_list", result),
        Err(err) => {
            tracing::error!(command = "agent_unified_work_list", error = %err, "Unified work list failed");
            err.into_app_result("Failed to list unified work items")
        }
    }
}

/// Normalize the Station `RailOrder` JSON (snake_case proto names) into the
/// stable `{ task_keys, agent_ids, revision }` status payload the desktop hook
/// consumes. Missing/null rows become an empty revision-0 order.
fn normalize_rail_order(value: Option<&Value>) -> Value {
    let order = value.cloned().unwrap_or_else(|| json!({}));
    let string_list = |key: &str| -> Vec<String> {
        order
            .get(key)
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(Value::as_str)
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default()
    };
    json!({
        "task_keys": string_list("task_keys"),
        "agent_ids": string_list("agent_ids"),
        "revision": order.get("revision").and_then(Value::as_i64).unwrap_or(0),
    })
}

pub fn agent_rail_order_get(
    station_client: &StationClient,
    token: &str,
) -> AppResult<StubPayload> {
    match station_client.request_json(
        Method::GET,
        "/sub-agent/agent/rail-order",
        token,
        None,
        None,
    ) {
        Ok(result) => {
            let order = normalize_rail_order(result.get("rail_order"));
            success_payload("agent_rail_order_get", json!({ "rail_order": order }))
        }
        Err(err) => {
            tracing::error!(command = "agent_rail_order_get", error = %err, "Rail order get failed");
            err.into_app_result("Failed to load rail order")
        }
    }
}

pub fn agent_rail_order_set(
    station_client: &StationClient,
    input: RailOrderSetInput,
    token: &str,
) -> AppResult<StubPayload> {
    let body = json!({
        "task_keys": input.task_keys,
        "agent_ids": input.agent_ids,
        "expected_revision": input.expected_revision,
    });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/rail-order",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => {
            let order = normalize_rail_order(result.get("rail_order"));
            success_payload("agent_rail_order_set", json!({ "rail_order": order }))
        }
        Err(err) => {
            tracing::error!(command = "agent_rail_order_set", error = %err, "Rail order set failed");
            err.into_app_result("Failed to save rail order")
        }
    }
}

pub fn agent_task_subtask_add(
    station_client: &StationClient,
    input: AgentTaskSubtaskAddInput,
    token: &str,
) -> AppResult<StubPayload> {
    let task_id = input.task_id.trim().to_string();
    let title = input.title.trim().to_string();
    if task_id.is_empty() || title.is_empty() {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "task_id and title are required",
            None,
        );
    }
    let body = json!({ "task_id": task_id, "title": title });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/task/subtask/add",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_task_subtask_add", result),
        Err(err) => {
            tracing::error!(command = "agent_task_subtask_add", error = %err, "Agent task subtask add failed");
            err.into_app_result("Failed to add subtask")
        }
    }
}

pub fn agent_task_subtask_complete(
    station_client: &StationClient,
    input: AgentTaskSubtaskCompleteInput,
    token: &str,
) -> AppResult<StubPayload> {
    let task_id = input.task_id.trim().to_string();
    let subtask_id = input.subtask_id.trim().to_string();
    if task_id.is_empty() || subtask_id.is_empty() {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "task_id and subtask_id are required",
            None,
        );
    }
    let body = json!({ "task_id": task_id, "subtask_id": subtask_id });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/task/subtask/complete",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_task_subtask_complete", result),
        Err(err) => {
            tracing::error!(command = "agent_task_subtask_complete", error = %err, "Agent task subtask complete failed");
            err.into_app_result("Failed to complete subtask")
        }
    }
}

pub fn agent_message_translate(
    station_client: &StationClient,
    input: AgentMessageTranslateInput,
    token: &str,
) -> AppResult<StubPayload> {
    let message_id = input.message_id.trim().to_string();
    if message_id.is_empty() {
        return AppResult::fail(ErrorCode::InvalidArgument, "message_id is required", None);
    }
    let body = json!({ "message_id": message_id, "translation": input.translation });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/conversation/message/translate",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_message_translate", result),
        Err(err) => {
            tracing::error!(command = "agent_message_translate", error = %err, "Message translate persist failed");
            err.into_app_result("Failed to persist message translation")
        }
    }
}

pub fn agent_conversation_archive(
    station_client: &StationClient,
    input: AgentConversationArchiveInput,
    token: &str,
) -> AppResult<StubPayload> {
    let conversation_id = input.conversation_id.trim().to_string();
    if conversation_id.is_empty() || input.expected_version == 0 {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "conversation_id and expected_version are required",
            None,
        );
    }
    let body = json!({
        "conversation_id": conversation_id,
        "permanent": input.permanent.unwrap_or(false),
        "expected_version": input.expected_version,
    });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/conversation/archive",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_conversation_archive", result),
        Err(err) => {
            tracing::error!(command = "agent_conversation_archive", error = %err, "Conversation archive failed");
            err.into_app_result("Failed to archive agent conversation")
        }
    }
}

pub fn agent_conversation_delete_batch(
    station_client: &StationClient,
    input: crate::contracts::AgentConversationDeleteBatchInput,
    token: &str,
) -> AppResult<StubPayload> {
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/conversation/delete-batch",
        token,
        None,
        Some(json!(input)),
    ) {
        Ok(result) => success_payload("agent_conversation_delete_batch", result),
        Err(err) => err.into_app_result("Failed to delete agent conversations"),
    }
}

pub fn agent_conversation_restore(
    station_client: &StationClient,
    input: AgentConversationRestoreInput,
    token: &str,
) -> AppResult<StubPayload> {
    let conversation_id = input.conversation_id.trim().to_string();
    if conversation_id.is_empty() || input.expected_version == 0 {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "conversation_id and expected_version are required",
            None,
        );
    }
    let body = json!({
        "conversation_id": conversation_id,
        "expected_version": input.expected_version,
    });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/conversation/restore",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_conversation_restore", result),
        Err(err) => {
            tracing::error!(command = "agent_conversation_restore", error = %err, "Conversation restore failed");
            err.into_app_result("Failed to restore agent conversation")
        }
    }
}

pub fn agent_conversation_runtime_reset(
    station_client: &StationClient,
    input: AgentConversationRuntimeResetInput,
    token: &str,
) -> AppResult<StubPayload> {
    let conversation_id = input.conversation_id.trim().to_string();
    let client_idempotency_key = input.client_idempotency_key.trim().to_string();
    if conversation_id.is_empty()
        || input.expected_conversation_version == 0
        || client_idempotency_key.is_empty()
        || !input.destructive_confirmed
    {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "conversation_id, expected_conversation_version, client_idempotency_key, and destructive confirmation are required",
            None,
        );
    }
    let body = json!({
        "conversation_id": conversation_id,
        "expected_conversation_version": input.expected_conversation_version,
        "client_idempotency_key": client_idempotency_key,
        "destructive_confirmed": input.destructive_confirmed,
    });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/conversation/runtime/reset",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_conversation_runtime_reset", result),
        Err(err) => {
            tracing::error!(
                command = "agent_conversation_runtime_reset",
                error = %err,
                "Conversation runtime reset failed",
            );
            err.into_app_result("Failed to reset agent conversation runtime")
        }
    }
}

pub fn agent_conversation_runtime_rebind(
    station_client: &StationClient,
    input: AgentConversationRuntimeRebindInput,
    token: &str,
) -> AppResult<StubPayload> {
    let conversation_id = input.conversation_id.trim().to_string();
    if conversation_id.is_empty() || input.expected_conversation_version == 0 {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "conversation_id and expected_conversation_version are required",
            None,
        );
    }
    let body = json!({
        "conversation_id": conversation_id,
        "expected_conversation_version": input.expected_conversation_version,
    });
    match station_client.request_json(
        Method::POST,
        "/sub-agent/agent/conversation/runtime/rebind",
        token,
        None,
        Some(body),
    ) {
        Ok(result) => success_payload("agent_conversation_runtime_rebind", result),
        Err(err) => {
            tracing::error!(
                command = "agent_conversation_runtime_rebind",
                error = %err,
                "Conversation runtime rebind failed",
            );
            err.into_app_result("Failed to rebind agent conversation runtime")
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum RevisionCommand {
    RetryTurn,
    RegenerateTurn,
    EditAndResend,
    SelectActiveBranch,
    TombstoneMessage,
}

impl RevisionCommand {
    fn route(
        self,
    ) -> (
        &'static str,
        &'static str,
        station_client::StationTransportPolicy,
    ) {
        use station_client::StationTransportPolicy::{Interactive, TurnExecution};

        match self {
            Self::RetryTurn => (
                "agent_retry_turn",
                "/sub-agent/agent/turn/retry",
                TurnExecution,
            ),
            Self::RegenerateTurn => (
                "agent_regenerate_turn",
                "/sub-agent/agent/turn/regenerate",
                TurnExecution,
            ),
            Self::EditAndResend => (
                "agent_edit_and_resend",
                "/sub-agent/agent/message/edit-resend",
                TurnExecution,
            ),
            Self::SelectActiveBranch => (
                "agent_select_active_branch",
                "/sub-agent/agent/conversation/select-branch",
                Interactive,
            ),
            Self::TombstoneMessage => (
                "agent_tombstone_message",
                "/sub-agent/agent/message/tombstone",
                Interactive,
            ),
        }
    }
}

fn revision_command<Input: Serialize>(
    station_client: &StationClient,
    revision: RevisionCommand,
    input: Input,
    token: &str,
) -> AppResult<StubPayload> {
    let (command, path, transport_policy) = revision.route();
    let body = match serde_json::to_value(input) {
        Ok(body) => body,
        Err(error) => {
            return AppResult::fail(
                ErrorCode::InvalidArgument,
                format!("invalid revision command: {error}"),
                None,
            )
        }
    };
    match station_client.request_json_with_policy(
        Method::POST,
        path,
        token,
        None,
        Some(body),
        transport_policy,
    ) {
        Ok(result) => success_payload(command, result),
        Err(error) => {
            tracing::error!(command, error = %error, "Agent revision command failed");
            error.into_app_result(format!("{command} failed"))
        }
    }
}

pub fn agent_retry_turn(
    station_client: &StationClient,
    input: AgentRetryTurnInput,
    token: &str,
) -> AppResult<StubPayload> {
    revision_command(station_client, RevisionCommand::RetryTurn, input, token)
}

pub fn agent_regenerate_turn(
    station_client: &StationClient,
    input: AgentRegenerateTurnInput,
    token: &str,
) -> AppResult<StubPayload> {
    revision_command(
        station_client,
        RevisionCommand::RegenerateTurn,
        input,
        token,
    )
}

pub fn agent_edit_and_resend(
    station_client: &StationClient,
    input: AgentEditAndResendInput,
    token: &str,
) -> AppResult<StubPayload> {
    revision_command(station_client, RevisionCommand::EditAndResend, input, token)
}

pub fn agent_select_active_branch(
    station_client: &StationClient,
    input: AgentSelectActiveBranchInput,
    token: &str,
) -> AppResult<StubPayload> {
    revision_command(
        station_client,
        RevisionCommand::SelectActiveBranch,
        input,
        token,
    )
}

pub fn agent_tombstone_message(
    station_client: &StationClient,
    input: AgentTombstoneMessageInput,
    token: &str,
) -> AppResult<StubPayload> {
    revision_command(
        station_client,
        RevisionCommand::TombstoneMessage,
        input,
        token,
    )
}

fn turn_queue_entry_json(entry: &agent::TurnQueueEntry) -> Value {
    json!({
        "queue_entry_id": entry.queue_entry_id,
        "conversation_id": entry.conversation_id,
        "agent_id": entry.agent_id,
        "client_idempotency_key": entry.client_idempotency_key,
        "status": agent::TurnQueueStatus::try_from(entry.status)
            .unwrap_or(agent::TurnQueueStatus::Unspecified)
            .as_str_name(),
        "queue_sequence": entry.queue_sequence,
        "queue_position": entry.queue_position,
        "admitted_turn_id": entry.admitted_turn_id,
        "user_input": entry.user_input,
        "revision": entry.revision,
        "client_capability_session_id": entry.client_capability_session_id,
        "created_at": entry.created_at.as_ref().map(|value| json!({
            "seconds": value.seconds,
            "nanos": value.nanos,
        })),
        "updated_at": entry.updated_at.as_ref().map(|value| json!({
            "seconds": value.seconds,
            "nanos": value.nanos,
        })),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    struct ConversationUpdateExecutor {
        expected: Value,
    }

    impl station_client::StationRequestExecutor for ConversationUpdateExecutor {
        fn execute(
            &self, request: station_client::StationRequest,
        ) -> Result<station_client::StationResponse, station_client::StationTransportError> {
            assert_eq!(request.method, Method::POST);
            assert_eq!(request.path_and_query, "/sub-agent/agent/conversation/update");
            let station_client::StationRequestBody::Bytes(bytes) = request.body else {
                panic!("conversation update requires a JSON body");
            };
            assert_eq!(serde_json::from_slice::<Value>(&bytes).unwrap(), self.expected);
            Ok(station_client::StationResponse {
                status: 200, headers: Default::default(),
                body: Box::new(std::io::Cursor::new(br#"{"ok":true}"#.to_vec())),
            })
        }
        fn active_scope(&self) -> Option<station_client::StationRequestScope> {
            Some(station_client::StationRequestScope {
                station_peer_id: "station".into(), lifecycle_generation: 1,
            })
        }
        fn active_station_peer_id(&self) -> Option<String> { Some("station".into()) }
        fn active_endpoint_origin(&self) -> Option<String> { None }
    }

    #[test]
    fn conversation_update_preserves_untouched_fields_and_explicit_clears() {
        for expected in [
            json!({
                "conversation_id": "topic", "expected_version": 5,
                "model_name": "model", "provider_id": "provider",
            }),
            json!({
                "conversation_id": "topic", "expected_version": 5,
                "title": "", "description": "", "meta": {},
                "active_branch_message_id": "", "model_name": "", "provider_id": "",
            }),
            json!({
                "conversation_id": "topic", "expected_version": 5,
                "title": "Keep this title", "meta": { "pinned": "true" },
            }),
            json!({
                "conversation_id": "topic", "expected_version": 5,
                "execution_selection": {
                    "kind": 2, "record_id": "original-cli", "model_id": "", "target_id": "default",
                },
            }),
        ] {
            let mut input = expected.clone();
            input["conversation_id"] = json!(" topic ");
            let executor = Arc::new(ConversationUpdateExecutor { expected });
            let client = StationClient::new(executor);
            let result = agent_conversation_update(
                &client, serde_json::from_value(input).unwrap(), "token",
            );
            assert!(result.ok, "{:?}", result.error);
        }
        let client = StationClient::testing_unavailable();
        for (id, version) in [("", 5), ("topic", 0)] {
            let input = serde_json::from_value(json!({
                "conversation_id": id, "expected_version": version,
            })).unwrap();
            assert!(!agent_conversation_update(&client, input, "token").ok);
        }
    }

    struct LinkedArtifactExecutor {
        artifact: agent::TurnArtifact,
        paths: std::sync::Mutex<Vec<String>>,
    }

    impl station_client::StationRequestExecutor for LinkedArtifactExecutor {
        fn execute(
            &self, request: station_client::StationRequest,
        ) -> Result<station_client::StationResponse, station_client::StationTransportError> {
            self.paths.lock().unwrap().push(request.path_and_query.clone());
            let body = match request.path_and_query.as_str() {
                "/sub-agent/agent/turn/artifact/list" => agent::ListTurnArtifactsResponse {
                    artifacts: vec![self.artifact.clone()],
                }.encode_to_vec(),
                "/sub-agent/agent/turn/artifact/upload/prepare" => agent::PrepareTurnArtifactUploadResponse {
                    artifact: Some(self.artifact.clone()),
                    upload_endpoint: "/sub-oss/upload".into(),
                    complete_endpoint: "/sub-agent/agent/turn/artifact/upload/complete".into(),
                }.encode_to_vec(),
                path => panic!("linked original must not be uploaded or replaced: {path}"),
            };
            Ok(station_client::StationResponse {
                status: 200, headers: Default::default(), body: Box::new(std::io::Cursor::new(body)),
            })
        }

        fn active_scope(&self) -> Option<station_client::StationRequestScope> {
            Some(station_client::StationRequestScope { station_peer_id: "station".into(), lifecycle_generation: 1 })
        }
        fn active_station_peer_id(&self) -> Option<String> { Some("station".into()) }
        fn active_endpoint_origin(&self) -> Option<String> { None }
    }

    struct NativeCaptureExecutor;

    impl station_client::StationRequestExecutor for NativeCaptureExecutor {
        fn execute(&self, request: station_client::StationRequest)
            -> Result<station_client::StationResponse, station_client::StationTransportError> {
            assert_eq!(request.method, Method::POST);
            assert_eq!(request.path_and_query, "/sub-agent/agent/turn/artifact/retry");
            let station_client::StationRequestBody::Bytes(body) = request.body else {
                panic!("native capture requires its original protobuf request");
            };
            let input = agent::RetryNativeArtifactCaptureRequest::decode(body.as_slice()).unwrap();
            assert_eq!((input.conversation_id.as_str(), input.turn_id.as_str(), input.attempt_id.as_str(),
                input.original_event_seq), ("topic", "turn", "attempt", 9));
            Ok(station_client::StationResponse { status: 200, headers: Default::default(),
                body: Box::new(std::io::Cursor::new(agent::RetryNativeArtifactCaptureResponse {
                    artifacts: Vec::new(), pending: true,
                }.encode_to_vec())) })
        }
        fn active_scope(&self) -> Option<station_client::StationRequestScope> {
            Some(station_client::StationRequestScope { station_peer_id: "station".into(), lifecycle_generation: 1 })
        }
        fn active_station_peer_id(&self) -> Option<String> { Some("station".into()) }
        fn active_endpoint_origin(&self) -> Option<String> { None }
    }

    #[test]
    fn native_recapture_uses_original_event_endpoint_without_admitting_or_executing_a_turn() {
        let station = StationClient::new(Arc::new(NativeCaptureExecutor));
        let result = agent_turn_artifact_retry(&station, AgentNativeArtifactCaptureInput {
            conversation_id: "topic".into(), turn_id: "turn".into(), attempt_id: "attempt".into(), original_event_seq: 9,
        }, "token");
        assert!(result.ok, "{:?}", result.error);
        assert!(agent::RetryNativeArtifactCaptureResponse::decode(result.data.unwrap().as_slice()).unwrap().pending);
        let unavailable = StationClient::testing_unavailable();
        for (attempt_id, original_event_seq) in [("", 9), ("attempt", 0)] {
            assert!(!agent_turn_artifact_retry(&unavailable, AgentNativeArtifactCaptureInput {
                conversation_id: "topic".into(), turn_id: "turn".into(),
                attempt_id: attempt_id.into(), original_event_seq,
            }, "token").ok);
        }
    }

    fn linked_tool_artifact(kind: agent::TurnArtifactKind, mime: &str) -> agent::TurnArtifact {
        agent::TurnArtifact {
            artifact_id: "original".into(), conversation_id: "topic".into(), turn_id: "turn".into(),
            tool_call_id: "call".into(), kind: kind as i32, mime_type: mime.into(), size: 128,
            tool_source: Some(agent::ToolArtifactSource {
                conversation_id: "topic".into(), turn_id: "turn".into(), tool_call_id: "call".into(),
                device_id: "device".into(), attempt_id: "attempt".into(), request_id: "request".into(),
                capability_session_id: "session".into(), fencing_token: 7,
                role: agent::ToolArtifactRole::McpResource as i32,
            }),
            locator: Some(agent::TurnArtifactLocator {
                client_local_ref: "original".into(), client_device_id: "device".into(),
                station_object_ref: "private/verified-original".into(), ..Default::default()
            }), ..Default::default()
        }
    }

    fn original_upload_input(artifact: &agent::TurnArtifact) -> AgentTurnArtifactInput {
        AgentTurnArtifactInput {
            artifact_id: artifact.artifact_id.clone(), conversation_id: artifact.conversation_id.clone(),
            expected_tool_source: artifact.tool_source.as_ref().map(Message::encode_to_vec).unwrap_or_default(),
            expected_native_source: artifact.native_source.as_ref().map(Message::encode_to_vec).unwrap_or_default(),
            expected_browser_source: Vec::new(), byte_offset: None, byte_limit: None,
        }
    }

    #[test]
    fn native_original_read_scope_retains_exact_attempt_and_location_without_device_receipts() {
        let artifact = agent::TurnArtifact {
            artifact_id: "native-original".into(), conversation_id: "topic".into(), turn_id: "turn".into(),
            kind: agent::TurnArtifactKind::File as i32, mime_type: "text/html".into(),
            locator: Some(agent::TurnArtifactLocator { station_object_ref: "private/original".into(), ..Default::default() }),
            native_source: Some(agent::NativeArtifactSource {
                conversation_id: "topic".into(), turn_id: "turn".into(), attempt_id: "attempt".into(),
                native_thread_id: "native-thread".into(), native_turn_id: "native-turn".into(),
                native_item_id: "native-item".into(), original_event_seq: 8, original_item_sha256: "a".repeat(64),
                output_reference: "after/page.html".into(), role: agent::ToolArtifactRole::After as i32,
                producing_event_seq: 0,
                execution_location: Some(agent::NativeExecutionLocation {
                    kind: 2, device_id: "device".into(), resource_integrity_hash: "b".repeat(64), ..Default::default()
                }),
            }), ..Default::default()
        };
        let input = original_upload_input(&artifact);
        assert!(validate_artifact_read_scope(&input, &artifact).is_ok());
        let mut exec_original = artifact.clone();
        exec_original.native_source.as_mut().unwrap().native_turn_id.clear();
        assert!(validate_artifact_read_scope(&original_upload_input(&exec_original), &exec_original).is_ok());
        assert!(validate_artifact_read_scope(&input, &exec_original).is_err());
        let mut changed = artifact.clone();
        changed.native_source.as_mut().unwrap().attempt_id = "another-attempt".into();
        assert!(validate_artifact_read_scope(&input, &changed).is_err());
        changed = artifact.clone();
        changed.locator.as_mut().unwrap().client_local_ref = "invented-device-receipt".into();
        assert!(validate_artifact_read_scope(&original_upload_input(&changed), &changed).is_err());
        let mut unscoped = input;
        unscoped.conversation_id.clear();
        assert!(validate_artifact_read_scope(&unscoped, &artifact).is_err());
    }

    #[test]
    fn linked_tool_originals_reuse_verified_station_copy_without_reupload() {
        for (kind, mime) in [
            (agent::TurnArtifactKind::File, "application/json"),
            (agent::TurnArtifactKind::File, "text/csv"),
            (agent::TurnArtifactKind::File, "audio/wav"),
            (agent::TurnArtifactKind::Image, "image/png"),
        ] {
            let artifact = linked_tool_artifact(kind, mime);
            let executor = Arc::new(LinkedArtifactExecutor {
                artifact: artifact.clone(), paths: Default::default(),
            });
            // The linked original remains usable without a local file or device.
            let client = StationClient::new(executor.clone());
            for _ in 0..3 {
                let result = agent_turn_artifact_upload(&client, "actor", original_upload_input(&artifact), "token");
                assert!(result.ok, "{mime}: {:?}", result.error);
                let response = agent::CompleteTurnArtifactUploadResponse::decode(result.data.unwrap().as_slice()).unwrap();
                assert_eq!(response.artifact, Some(artifact.clone()));
            }
            assert_eq!(*executor.paths.lock().unwrap(), [
                "/sub-agent/agent/turn/artifact/list", "/sub-agent/agent/turn/artifact/upload/prepare",
            ].repeat(3));
        }
    }

    #[test]
    fn linked_original_reuse_preserves_tool_scope_and_mutable_file_boundary() {
        let artifact = linked_tool_artifact(agent::TurnArtifactKind::File, "text/csv");
        let executor = Arc::new(LinkedArtifactExecutor { artifact: artifact.clone(), paths: Default::default() });
        let client = StationClient::new(executor.clone());
        let mut input = original_upload_input(&artifact);
        let mut foreign = artifact.tool_source.clone().unwrap();
        foreign.request_id = "other".into();
        input.expected_tool_source = foreign.encode_to_vec();
        assert!(!agent_turn_artifact_upload(&client, "actor", input, "token").ok);
        assert_eq!(*executor.paths.lock().unwrap(), ["/sub-agent/agent/turn/artifact/list"]);

        let mut unlinked = artifact.clone();
        unlinked.locator.as_mut().unwrap().station_object_ref.clear();
        let mut mutable = artifact;
        mutable.tool_source = None;
        for artifact in [unlinked, mutable] {
            let input = original_upload_input(&artifact);
            let executor = Arc::new(LinkedArtifactExecutor { artifact, paths: Default::default() });
            let client = StationClient::new(executor.clone());
            assert!(!agent_turn_artifact_upload(&client, "actor", input, "token").ok);
        }
    }

    #[test]
    fn generic_image_read_keeps_original_tool_scope_without_browser_authority() {
        let source = agent::ToolArtifactSource {
            conversation_id: "topic".into(), turn_id: "turn".into(), tool_call_id: "call".into(),
            device_id: "device".into(), attempt_id: "attempt".into(), request_id: "request".into(),
            capability_session_id: "session".into(), fencing_token: 7,
            role: agent::ToolArtifactRole::McpResource as i32,
        };
        let artifact = agent::TurnArtifact {
            artifact_id: "original".into(), conversation_id: "topic".into(), turn_id: "turn".into(),
            tool_call_id: "call".into(), kind: agent::TurnArtifactKind::Image as i32,
            mime_type: "image/jpeg".into(), size: 128, tool_source: Some(source.clone()),
            locator: Some(agent::TurnArtifactLocator {
                client_local_ref: "original".into(), client_device_id: "device".into(), ..Default::default()
            }), ..Default::default()
        };
        let input = AgentTurnArtifactInput {
            artifact_id: "original".into(), conversation_id: "topic".into(),
            expected_tool_source: source.encode_to_vec(), expected_browser_source: Vec::new(),
            expected_native_source: Vec::new(),
            byte_offset: None, byte_limit: None,
        };
        assert!(validate_artifact_read_scope(&input, &artifact).is_ok());
        let mut foreign = artifact.clone();
        foreign.tool_source.as_mut().unwrap().request_id = "other".into();
        assert!(validate_artifact_read_scope(&input, &foreign).is_err());
        foreign = artifact.clone();
        foreign.tool_source = None;
        assert!(validate_artifact_read_scope(&input, &foreign).is_err());
        foreign = artifact;
        foreign.mime_type = "image/svg+xml".into();
        assert!(validate_artifact_read_scope(&input, &foreign).is_err());
    }

    #[test]
    fn version_hash_rejects_an_overwritten_file_with_the_same_size() {
        let temp = std::env::temp_dir().join(format!("pt-agent-artifact-{}", ulid::Ulid::new()));
        std::fs::write(&temp, b"old\n").unwrap();
        let digest = hex::encode(Sha256::digest(b"old\n"));
        assert!(local_file_matches_artifact(&temp, 4, &digest));
        std::fs::write(&temp, b"new\n").unwrap();
        assert!(!local_file_matches_artifact(&temp, 4, &digest));
        std::fs::remove_file(temp).unwrap();
    }

    #[test]
    fn revision_commands_route_by_execution_semantics() {
        use station_client::StationTransportPolicy::{Interactive, TurnExecution};

        for (revision, expected) in [
            (
                RevisionCommand::RetryTurn,
                (
                    "agent_retry_turn",
                    "/sub-agent/agent/turn/retry",
                    TurnExecution,
                ),
            ),
            (
                RevisionCommand::RegenerateTurn,
                (
                    "agent_regenerate_turn",
                    "/sub-agent/agent/turn/regenerate",
                    TurnExecution,
                ),
            ),
            (
                RevisionCommand::EditAndResend,
                (
                    "agent_edit_and_resend",
                    "/sub-agent/agent/message/edit-resend",
                    TurnExecution,
                ),
            ),
            (
                RevisionCommand::SelectActiveBranch,
                (
                    "agent_select_active_branch",
                    "/sub-agent/agent/conversation/select-branch",
                    Interactive,
                ),
            ),
            (
                RevisionCommand::TombstoneMessage,
                (
                    "agent_tombstone_message",
                    "/sub-agent/agent/message/tombstone",
                    Interactive,
                ),
            ),
        ] {
            assert_eq!(revision.route(), expected);
        }
    }

    #[test]
    fn tool_decision_hash_matches_station_canonical_contract() {
        let input: AgentToolDecisionIntentInput = serde_json::from_value(json!({
            "approval_id": "approval-1", "tool_call_id": "tool-call-1",
            "decision_id": "decision-1", "expected_revision": 0, "approved": true,
            "idempotency_key": "command-1",
        })).unwrap();
        assert_eq!(
            tool_decision_payload_hash(&input),
            "4d8f48896d7fc4b24b44328c4d59f2938a5cb5a0db8fcea7f5afcdfdbfbca9ef",
        );
    }

    #[test]
    fn tool_decision_recovery_hash_binds_source_and_topic_version() {
        let mut input: AgentToolDecisionIntentInput = serde_json::from_value(json!({
            "approval_id": "approval-1", "tool_call_id": "tool-call-1",
            "decision_id": "decision-1", "expected_revision": 0, "approved": false,
            "idempotency_key": "command-1", "recovery": {
                "conversation_id": "topic", "turn_id": "turn",
                "source_attempt_id": "attempt", "expected_conversation_version": 1,
            },
        })).unwrap();
        let recovery_hash = tool_decision_payload_hash(&input);
        input.recovery.as_mut().unwrap().expected_conversation_version = 2;
        assert_ne!(recovery_hash, tool_decision_payload_hash(&input));
        input.recovery = None;
        assert_ne!(recovery_hash, tool_decision_payload_hash(&input));
    }

    #[test]
    fn tool_decision_recovery_hash_binds_optional_denial_reason() {
        let mut input: AgentToolDecisionIntentInput = serde_json::from_value(json!({
            "approval_id": "approval-1", "tool_call_id": "tool-call-1",
            "decision_id": "decision-1", "expected_revision": 0, "approved": false,
            "idempotency_key": "command-1", "answer": "only edit src",
            "recovery": {
                "conversation_id": "topic", "turn_id": "turn",
                "source_attempt_id": "attempt", "expected_conversation_version": 1,
            },
        })).unwrap();
        let reasoned_hash = tool_decision_payload_hash(&input);
        input.answer.clear();
        assert_ne!(reasoned_hash, tool_decision_payload_hash(&input));
        input.answer = "only edit src".to_string();
        assert_eq!(reasoned_hash, tool_decision_payload_hash(&input));
    }

    #[test]
    fn tool_decision_recovery_rejects_downgraded_or_foreign_acknowledgement() {
        let request = agent::SubmitToolApprovalDecisionRequest {
            recovery: Some(agent::ToolApprovalRecoveryIntent {
                conversation_id: "topic".into(), turn_id: "turn".into(),
                source_attempt_id: "attempt".into(), expected_conversation_version: 1,
            }),
            ..Default::default()
        };
        let mut response = agent::SubmitToolApprovalDecisionResponse {
            accepted: true, ..Default::default()
        };
        assert!(!tool_decision_recovery_matches(&request, &response));
        response.recovery = Some(agent::ToolApprovalRecoveryAcknowledgement {
            conversation_id: "topic".into(), turn_id: "turn".into(),
            source_attempt_id: "attempt".into(), attempt_id: "new-attempt".into(),
            continuation_id: "continuation".into(), conversation_version: 2, agent_id: "agent".into(),
        });
        assert!(tool_decision_recovery_matches(&request, &response));
        response.recovery.as_mut().unwrap().turn_id = "foreign-turn".into();
        assert!(!tool_decision_recovery_matches(&request, &response));
        response.recovery.as_mut().unwrap().turn_id = "turn".into();
        response.recovery.as_mut().unwrap().attempt_id = "attempt".into();
        assert!(!tool_decision_recovery_matches(&request, &response));
    }

    #[test]
    fn tool_decision_uses_turn_execution_transport() {
        assert_eq!(
            tool_decision_transport_policy(),
            station_client::StationTransportPolicy::TurnExecution,
        );
    }

    #[test]
    fn tool_decision_outcome_preserves_typed_denial_contract() {
        let outcome = agent::ErrorPayload {
            error: "agent.errors.toolApprovalDenied".to_string(),
            error_type: "TOOL_APPROVAL_DENIED".to_string(),
            locale_key: "agent.errors.toolApprovalDenied".to_string(),
            retryable: false,
            terminal: true,
            details: HashMap::from([
                ("tool_call_id".to_string(), "tool-call-1".to_string()),
                ("decision_id".to_string(), "decision-1".to_string()),
            ]),
        };

        assert_eq!(
            tool_decision_outcome_json(Some(&outcome)),
            Some(json!({
                "error": "agent.errors.toolApprovalDenied",
                "error_type": "TOOL_APPROVAL_DENIED",
                "locale_key": "agent.errors.toolApprovalDenied",
                "retryable": false,
                "terminal": true,
                "details": {
                    "tool_call_id": "tool-call-1",
                    "decision_id": "decision-1",
                },
            })),
        );
    }

    #[test]
    fn station_stream_error_preserves_typed_attachment_contract() {
        let payload = json!({
            "type": "error",
            "error": "agent.errors.attachmentRejected",
            "error_type": "CONTEXT_ATTACHMENT_REJECTED",
            "locale_key": "agent.errors.attachmentRejected",
            "retryable": false,
            "terminal": true,
            "details": {
                "attachment_id": "attachment-1",
                "reason_code": "attachment_content_does_not_match_mime",
            },
        });

        assert_eq!(
            station_stream_error_payload("bytedance-ark", payload.clone()),
            payload,
        );
    }

    #[test]
    fn station_stream_error_preserves_nested_typed_outcome_contract() {
        let payload = json!({
            "type": "error",
            "error": "CLIENT_INVALID_RESOURCE_REFERENCE",
            "outcome_error": {
                "error": "agent.errors.invalidResourceReference",
                "error_type": "CLIENT_INVALID_RESOURCE_REFERENCE",
                "locale_key": "agent.errors.invalidResourceReference",
                "retryable": false,
                "terminal": true,
                "details": {
                    "resource_kind": "file",
                    "resource_ref_hash": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
                },
            },
        });

        assert_eq!(
            station_stream_error_payload("bytedance-ark", payload.clone()),
            payload,
        );
    }

    #[test]
    fn parse_sse_frame_reads_event_and_json_payload() {
        let parsed = parse_sse_frame("event: text\ndata: {\"type\":\"text\",\"text\":\"hello\"}");

        let Some((event, data)) = parsed else {
            panic!("expected SSE frame to parse");
        };
        assert_eq!(event, "text");
        assert_eq!(data.get("type").and_then(Value::as_str), Some("text"));
        assert_eq!(data.get("text").and_then(Value::as_str), Some("hello"));
    }

    #[test]
    fn live_stream_identity_binds_header_turn_to_forwarded_payload() {
        let payload = bind_turn_stream_identity(
            json!({ "type": "done", "model": "model-1" }),
            "turn-1",
            "conversation-1",
        );

        assert_eq!(
            payload.get("turnId").and_then(Value::as_str),
            Some("turn-1")
        );
        assert_eq!(
            payload.get("conversationId").and_then(Value::as_str),
            Some("conversation-1"),
        );
    }

    #[test]
    fn live_stream_identity_preserves_station_payload_identity() {
        let payload = bind_turn_stream_identity(
            json!({
                "turn_id": "turn-station",
                "conversationId": "conversation-station",
            }),
            "turn-header",
            "conversation-request",
        );

        assert_eq!(
            payload.get("turn_id").and_then(Value::as_str),
            Some("turn-station"),
        );
        assert_eq!(
            payload.get("conversationId").and_then(Value::as_str),
            Some("conversation-station"),
        );
        assert!(payload.get("turnId").is_none());
        assert!(payload.get("conversation_id").is_none());
    }

    #[test]
    fn replay_revision_retains_sequence_and_binds_its_authorized_topic() {
        let (_, data) = parse_sse_frame(
            "event: message_revision\ndata: {\"turn_id\":\"turn-1\",\"attempt_id\":\"attempt-2\",\"attemptId\":\"attempt-2\",\"seq\":5,\"command_kind\":\"retry_turn\"}",
        )
        .expect("persisted retry revision");
        let mut turn_id = "turn-1".to_string();
        let mut conversation_id = "conversation-1".to_string();
        let mut cursor = 0;
        update_turn_cursor(&data, &mut turn_id, &mut conversation_id, &mut cursor);
        let payload = bind_turn_stream_identity(data, &turn_id, &conversation_id);

        assert_eq!(payload["turn_id"], "turn-1");
        assert_eq!(payload["conversationId"], "conversation-1");
        assert_eq!(payload["attemptId"], "attempt-2");
        assert_eq!(payload["command_kind"], "retry_turn");
        assert_eq!(payload["seq"], cursor);
        assert_eq!(cursor, 5);
        assert!(payload.get("turnId").is_none());
    }

    #[test]
    fn replay_backoff_is_bounded() {
        assert_eq!(AGENT_REPLAY_BACKOFF_MS, [500, 1_000, 2_000, 4_000, 8_000]);
        assert_eq!(AGENT_REPLAY_BACKOFF_MS.iter().sum::<u64>(), 15_500);
        assert_eq!(AGENT_REPLAY_BACKOFF_MS.len() + 1, 6);
    }

    #[test]
    fn stream_payload_carries_the_authenticated_ptid() {
        let payload = AgentTurnStreamEventPayload {
            stream_id: "stream-1".to_string(),
            ptid: "ptid:person:alice".to_string(),
            event: "snapshot".to_string(),
            data: json!({"status": "completed"}),
        };

        assert_eq!(
            serde_json::to_value(payload).unwrap()["ptid"],
            "ptid:person:alice"
        );
    }

    #[test]
    fn replay_request_uses_the_canonical_protojson_cursor_name() {
        assert_eq!(
            build_replay_request_body("conversation-1", "turn-1", "", 4, false),
            json!({
                "conversation_id": "conversation-1",
                "turn_id": "turn-1",
                "afterSequence": 4,
            }),
        );
    }

    #[test]
    fn replay_request_can_select_a_retained_source_attempt() {
        assert_eq!(
            build_replay_request_body("conversation-1", "turn-1", "attempt-1", 0, false),
            json!({
                "conversation_id": "conversation-1",
                "turn_id": "turn-1",
                "attempt_id": "attempt-1",
                "afterSequence": 0,
            }),
        );
    }

    #[test]
    fn bounded_replay_finishes_at_catchup_without_fabricating_terminal_execution() {
        assert_eq!(
            build_replay_request_body("conversation-1", "turn-1", "attempt-1", 0, true),
            json!({
                "conversation_id": "conversation-1", "turn_id": "turn-1",
                "attempt_id": "attempt-1", "afterSequence": 0, "replay_only": true,
            }),
        );
        assert_eq!(replay_delivery_outcome(true, false, false), None);
        assert_eq!(replay_delivery_outcome(true, false, true), None);
        assert_eq!(
            replay_delivery_outcome(true, true, false),
            Some(ReplayOutcome::BoundedReadComplete),
        );
        assert_eq!(replay_delivery_outcome(false, true, false), None);
        assert_eq!(
            replay_delivery_outcome(false, false, true),
            Some(ReplayOutcome::Terminal),
        );
    }

    #[test]
    fn catchup_done_is_not_a_terminal_turn_event() {
        assert!(!replay_event_is_terminal(
            "catchup_done",
            &json!({"type": "catchup_done", "seq": 4}),
        ));
        assert!(!replay_event_is_terminal(
            "snapshot",
            &json!({"status": "running", "seq": 4}),
        ));
        assert!(replay_event_is_terminal(
            "snapshot",
            &json!({"status": "completed", "seq": 9}),
        ));
        assert!(replay_event_is_terminal("done", &json!({"seq": 9}),));
    }

    #[test]
    fn replay_terminal_rows_close_only_after_catchup() {
        let terminal = json!({"seq": 9, "error": "station_restart_interrupted"});
        assert!(!replay_event_closes_stream("error", &terminal, false));
        assert!(replay_event_closes_stream("error", &terminal, true));
        assert!(replay_event_closes_stream(
            "snapshot",
            &json!({"status": "interrupted", "seq": 9}),
            false,
        ));
    }

    #[test]
    fn replay_stream_registration_replaces_and_cancels_the_previous_generation() {
        let first = register_agent_turn_replay_stream("main", "ptid:person:one", "stream-1");
        let second = register_agent_turn_replay_stream("main", "ptid:person:one", "stream-1");

        assert!(*first.receiver.borrow());
        assert!(!*second.receiver.borrow());
        cancel_agent_turn_replay_stream("main", "stream-1");
        assert!(*second.receiver.borrow());
    }

    #[test]
    fn replay_stream_registration_isolated_by_window_and_actor() {
        let first = register_agent_turn_replay_stream("main", "ptid:person:one", "shared");
        let second = register_agent_turn_replay_stream("secondary", "ptid:person:two", "shared");

        cancel_agent_turn_replay_stream("main", "shared");

        assert!(*first.receiver.borrow());
        assert!(!*second.receiver.borrow());
        cancel_agent_turn_replay_stream("secondary", "shared");
    }

    #[test]
    fn replay_stream_actor_switch_replaces_the_same_window_stream() {
        let first = register_agent_turn_replay_stream("main", "ptid:person:one", "switched");
        let second = register_agent_turn_replay_stream("main", "ptid:person:two", "switched");

        assert!(*first.receiver.borrow());
        assert!(!*second.receiver.borrow());
        cancel_agent_turn_replay_stream("main", "switched");
        assert!(*second.receiver.borrow());
    }

    #[test]
    fn live_stream_registration_can_be_cancelled_before_turn_identity_arrives() {
        let mut cancellation =
            register_agent_turn_live_stream("main", "ptid:person:one", "live-stream-1");

        cancel_agent_turn_live_stream("main", "live-stream-1");

        assert_eq!(
            *cancellation.receiver.borrow_and_update(),
            LiveStreamControl::CancelTurn
        );
    }

    #[tokio::test(flavor = "current_thread")]
    async fn live_stream_cancellation_unblocks_a_pending_sse_read() {
        let mut cancellation =
            register_agent_turn_live_stream("main", "ptid:person:one", "live-stream-pending");
        cancel_agent_turn_live_stream("main", "live-stream-pending");

        let read = tokio::time::timeout(
            Duration::from_millis(50),
            next_live_stream_item_or_control(
                std::future::pending::<Option<Result<Vec<u8>, String>>>(),
                &mut cancellation.receiver,
            ),
        )
        .await
        .expect("cancellation should unblock the pending stream read");

        assert!(matches!(
            read,
            LiveStreamItem::Control(LiveStreamControl::CancelTurn)
        ));
    }

    #[tokio::test(flavor = "current_thread")]
    async fn live_stream_disconnect_unblocks_read_without_requesting_turn_cancel() {
        let mut cancellation =
            register_agent_turn_live_stream("main", "ptid:person:one", "live-stream-disconnect");
        disconnect_agent_turn_live_stream("main", "live-stream-disconnect");

        let read = tokio::time::timeout(
            Duration::from_millis(50),
            next_live_stream_item_or_control(
                std::future::pending::<Option<Result<Vec<u8>, String>>>(),
                &mut cancellation.receiver,
            ),
        )
        .await
        .expect("transport disconnect should unblock the pending stream read");

        assert!(matches!(
            read,
            LiveStreamItem::Control(LiveStreamControl::DisconnectTransport)
        ));
    }

    #[tokio::test(flavor = "current_thread")]
    async fn replay_catchup_deadline_cancels_a_silent_transport() {
        let transport = CancellationToken::new();
        let _deadline =
            deadline_transport_cancellation(transport.clone(), Duration::from_millis(10));

        tokio::time::timeout(Duration::from_millis(100), transport.cancelled())
            .await
            .expect("catchup deadline must cancel a silent replay");
    }

    #[tokio::test(flavor = "current_thread")]
    async fn established_replay_can_disarm_the_catchup_deadline() {
        let transport = CancellationToken::new();
        let deadline =
            deadline_transport_cancellation(transport.clone(), Duration::from_millis(20));
        drop(deadline);

        tokio::time::sleep(Duration::from_millis(40)).await;
        assert!(!transport.is_cancelled());
    }

    #[test]
    fn live_stream_disconnect_discards_buffered_tail() {
        let buffered_terminal = b"event: done\ndata: {\"seq\":4}\n\n";

        assert!(!should_flush_live_stream_tail(true, buffered_terminal));
        assert!(should_flush_live_stream_tail(false, buffered_terminal));
        assert!(!should_flush_live_stream_tail(false, &[]));
    }

    #[tokio::test(flavor = "current_thread")]
    async fn live_stream_cancellation_waits_for_admission_identity_before_semantic_cancel() {
        let mut cancellation =
            register_agent_turn_live_stream("main", "ptid:person:one", "live-stream-admission");
        let (admission_sender, admission_receiver) =
            tokio::sync::oneshot::channel::<&'static str>();
        let admission = await_stream_admission(
            async move {
                admission_receiver
                    .await
                    .expect("admission identity source must remain alive")
            },
            &mut cancellation.receiver,
            Duration::from_secs(1),
        );
        tokio::pin!(admission);

        assert!(
            tokio::time::timeout(Duration::from_millis(10), &mut admission)
                .await
                .is_err(),
            "admission should still be pending before cancellation"
        );
        cancel_agent_turn_live_stream("main", "live-stream-admission");
        assert!(
            tokio::time::timeout(Duration::from_millis(10), &mut admission)
                .await
                .is_err(),
            "cancellation must not drop the only future carrying X-Agent-Turn-ID"
        );

        admission_sender
            .send("turn-admitted")
            .expect("admission receiver must remain attached");
        let (turn_id, control) = admission.await.expect("admission identity should arrive");

        assert_eq!(turn_id, "turn-admitted");
        assert_eq!(control, LiveStreamControl::CancelTurn);
    }

    #[tokio::test(flavor = "current_thread")]
    async fn live_stream_admission_is_bounded_when_identity_never_arrives() {
        let mut cancellation =
            register_agent_turn_live_stream("main", "ptid:person:one", "live-stream-timeout");

        let result = await_stream_admission(
            std::future::pending::<()>(),
            &mut cancellation.receiver,
            Duration::from_millis(10),
        )
        .await;

        assert_eq!(
            result.expect_err("pending admission must time out"),
            "agent.error.streamAdmissionTimeout",
        );
        cancel_agent_turn_live_stream("main", "live-stream-timeout");
    }

    #[test]
    fn live_stream_cancellation_preserves_window_and_actor_ownership() {
        let mut first = register_agent_turn_live_stream("main", "ptid:person:one", "shared-live");
        let mut second =
            register_agent_turn_live_stream("secondary", "ptid:person:two", "shared-live");

        cancel_agent_turn_live_stream("main", "shared-live");

        assert_eq!(
            *first.receiver.borrow_and_update(),
            LiveStreamControl::CancelTurn
        );
        assert_eq!(*second.receiver.borrow(), LiveStreamControl::Active);
        cancel_agent_turn_live_stream("secondary", "shared-live");
        assert_eq!(
            *second.receiver.borrow_and_update(),
            LiveStreamControl::CancelTurn
        );
    }

    #[test]
    fn turn_request_preserves_execution_selection_without_a_display_tuple() {
        let execution = json!({
            "kind": 2, "record_id": "original-cli", "model_id": "", "target_id": "default",
        });
        let input: AgentExecuteTurnInput = serde_json::from_value(json!({
            "client_idempotency_key": "request-1", "conversation_id": "conversation-1",
            "agent_id": "agent-1", "user_input": "native task",
            "execution_selection": execution,
        })).unwrap();
        let body = build_turn_request_body(input, true);
        assert_eq!(body["execution_selection"], execution);
        assert!(body.get("provider").is_none());
        assert!(body.get("model").is_none());
    }

    #[test]
    fn turn_request_preserves_selected_capability_session() {
        let input: AgentExecuteTurnInput = serde_json::from_value(json!({
            "client_idempotency_key": "request-1",
            "conversation_id": "conversation-1",
            "agent_id": "agent-1",
            "user_input": "read the selected resource",
            "client_capability_session_id": "capability-session-1"
        }))
        .expect("turn input should deserialize");

        let body = build_turn_request_body(input, true);

        assert_eq!(
            body.get("client_capability_session_id")
                .and_then(Value::as_str),
            Some("capability-session-1"),
        );
    }

    #[test]
    fn turn_request_preserves_explicit_thinking_mode() {
        let input: AgentExecuteTurnInput = serde_json::from_value(json!({
            "client_idempotency_key": "request-1",
            "conversation_id": "conversation-1",
            "agent_id": "agent-1",
            "user_input": "answer directly",
            "thinking_mode": "disabled"
        }))
        .expect("turn input should deserialize");

        let body = build_turn_request_body(input, true);

        assert_eq!(
            body.get("thinking_mode").and_then(Value::as_str),
            Some("disabled"),
        );
    }

    #[test]
    fn turn_request_preserves_explicit_permission_mode() {
        let input: AgentExecuteTurnInput = serde_json::from_value(json!({
            "client_idempotency_key": "request-1",
            "conversation_id": "conversation-1",
            "agent_id": "agent-1",
            "user_input": "edit files",
            "permission_mode": "ACCEPT_EDITS"
        }))
        .expect("turn input should deserialize");

        let body = build_turn_request_body(input, true);

        assert_eq!(
            body.get("permission_mode").and_then(Value::as_str),
            Some("ACCEPT_EDITS"),
        );
    }

    #[test]
    fn turn_request_omits_empty_permission_mode_for_legacy_clients() {
        let input: AgentExecuteTurnInput = serde_json::from_value(json!({
            "client_idempotency_key": "request-1",
            "conversation_id": "conversation-1",
            "agent_id": "agent-1",
            "user_input": "hello",
            "permission_mode": "   "
        }))
        .expect("turn input should deserialize");

        let body = build_turn_request_body(input, true);
        assert!(body.get("permission_mode").is_none());
    }

    #[test]
    fn turn_request_preserves_requested_runtime_budget() {
        let input: AgentExecuteTurnInput = serde_json::from_value(json!({
            "client_idempotency_key": "request-1",
            "conversation_id": "conversation-1",
            "agent_id": "agent-1",
            "user_input": "exercise the bounded tool loop",
            "requested_budget": {
                "max_tool_calls": 2
            }
        }))
        .expect("turn input should deserialize");

        let body = build_turn_request_body(input, true);

        assert_eq!(body["requested_budget"], json!({"max_tool_calls": 2}));
    }

    #[test]
    fn sse_reader_returns_each_frame_without_waiting_for_stream_eof() {
        let payload = b"event: text\ndata: {\"text\":\"hello\",\"seq\":1}\n\nevent: catchup_done\ndata: {\"seq\":1}\n\n";
        let mut reader = std::io::BufReader::new(&payload[..]);

        let first = read_sse_frame(&mut reader)
            .expect("first frame read should succeed")
            .expect("first frame should exist");
        assert_eq!(first.0, "text");

        let second = read_sse_frame(&mut reader)
            .expect("second frame read should succeed")
            .expect("second frame should exist");
        assert_eq!(second.0, "catchup_done");
    }
}
