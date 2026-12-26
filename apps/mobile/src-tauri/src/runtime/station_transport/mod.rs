use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine as _;
use reqwest::header::{ACCEPT, AUTHORIZATION, CONTENT_TYPE};
use reqwest::multipart::{Form, Part};
use reqwest::{Client, Method, RequestBuilder, Response, Url};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::async_runtime::{channel, JoinHandle};
use tauri::{AppHandle, Emitter, Runtime, State};

use crate::error::{MobileError, MobileResult};
use crate::platform::secure_storage::SecureStorage;
use crate::runtime::oauth::session::{authenticated_native_session, AuthenticatedNativeSession};
use crate::secure_content::proto::social::v1::{TimelineSort, TimelineType};

mod agent;
pub(crate) mod capability;
pub(crate) mod artifact;
pub(crate) mod material;
mod realtime;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const REALTIME_TIMEOUT: Duration = Duration::from_secs(45);
const MAX_JSON_REQUEST_BYTES: usize = 1024 * 1024;
const MAX_BINARY_REQUEST_BYTES: usize = 32 * 1024 * 1024;
const MAX_RESPONSE_BYTES: usize = 32 * 1024 * 1024;
const MAX_REALTIME_CHUNK_BYTES: usize = 1024 * 1024;
const REALTIME_EVENT: &str = "mobile:station-realtime";
const MOMENTS_RESOURCE_PATH: &[&str] = &["api", "v1", "social", "moments"];
const SOCIAL_RELATIONSHIP_TARGET_QUERY: &str = "target_actor_ptid";

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ActorProfileUpdateInput {
    #[serde(skip_serializing_if = "Option::is_none")]
    display_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    note: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    avatar: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    header: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    region: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    timezone: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    default_visibility: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    manually_approves_followers: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    message_permission: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    auto_expire_days: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    discoverability: Option<String>,
    observed_revision: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct NotificationPreferencePatchInput {
    category: i32,
    enabled: bool,
    push_enabled: bool,
    sound_enabled: bool,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct NotificationPreferencesUpdateInput {
    updates: Vec<NotificationPreferencePatchInput>,
    observed_revision: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ConversationMemberSettingsUpdateInput {
    conversation_id: String,
    settings: ConversationMemberSettingsInput,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ConversationMemberSettingsInput {
    #[serde(skip_serializing_if = "Option::is_none")]
    nickname: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    muted: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pinned: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    alert_enabled: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    background: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StationTransportExecuteInput {
    request_id: String,
    station_peer_id: String,
    actor_ptid: String,
    session_id: String,
    operation: StationOperation,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StationTransportCancelInput {
    request_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "operationId", rename_all = "snake_case", deny_unknown_fields)]
enum StationOperation {
    Agent {
        operation: agent::AgentOperation,
        body_bytes: Vec<u8>,
    },
    ActorProfileGet {},
    ActorProfileUpdate {
        input: ActorProfileUpdateInput,
    },
    ActorProfileGetPeer {
        ptid: String,
    },
    ActorSearch {
        query: String,
    },
    FederationContextsList {},
    FederationResolve {
        federation_id: String,
        handle: String,
    },
    FederationCatalogSearch {
        federation_id: String,
        prefix: String,
        page_size: u32,
    },
    NotificationList {
        limit: u32,
        cursor: Option<String>,
    },
    NotificationUnreadCounts {},
    NotificationMarkRead {
        notification_ids: Vec<String>,
    },
    NotificationMarkAllRead {
        category: i32,
    },
    NotificationDelete {
        notification_ids: Vec<String>,
    },
    NotificationPreferencesGet {},
    NotificationPreferencesUpdate {
        input: NotificationPreferencesUpdateInput,
    },
    ConversationMembersList {
        conversation_id: String,
    },
    ConversationMemberSettingsGet {
        conversation_id: String,
    },
    ConversationMemberSettingsUpdate {
        input: ConversationMemberSettingsUpdateInput,
    },
    SocialFriendRequestsList {
        state: i32,
        limit: u32,
        offset: u32,
    },
    SocialFollow {
        target_actor_ptid: String,
    },
    SocialUnfollow {
        target_actor_ptid: String,
    },
    SocialBlockedList {
        limit: u32,
        cursor: Option<String>,
    },
    SocialFriendshipStatus {
        target_actor_ptid: String,
    },
    SocialCirclesList {
        limit: u32,
        cursor: Option<String>,
    },
    SocialCircleCreate {
        name: String,
        description: Option<String>,
        member_ptids: Vec<String>,
    },
    SocialCircleUpdate {
        circle_id: String,
        name: String,
        description: Option<String>,
    },
    SocialCircleDelete {
        circle_id: String,
    },
    SocialCircleMembersList {
        circle_id: String,
        limit: u32,
        cursor: Option<String>,
    },
    SocialCircleMembersAdd {
        circle_id: String,
        member_ptids: Vec<String>,
    },
    SocialCircleMembersRemove {
        circle_id: String,
        member_ptids: Vec<String>,
    },
    MomentsTimeline {
        timeline_type: i32,
        actor_ptid: Option<String>,
        sort: Option<i32>,
        cursor: Option<String>,
        limit: u32,
    },
    MomentsPostGet {
        post_id: String,
        home_station: Option<String>,
    },
    MomentsPrivateDelete {
        post_id: String,
    },
    MomentsCommentsList {
        post_id: String,
        cursor: Option<String>,
        limit: u32,
        anchor_comment_id: Option<String>,
    },
    OssDownload {
        key: String,
    },
    PresenceHeartbeat {
        reason: String,
    },
    PresenceOffline {
        reason: String,
    },
    RealtimeSignalSend {
        recipient_ptid: String,
        session_ulid: String,
        kind: String,
        payload_b64: String,
        call_id: String,
        device_id: String,
    },
    RealtimeCallResolutionGet {
        call_id: String,
        peer_actor_ptid: String,
    },
    GroupCallJoin {
        group_ulid: String,
    },
    GroupCallStatus {
        group_ulid: String,
    },
    GroupCallDecline {
        group_ulid: String,
        room_sid: String,
    },
    TurnIceServers {},
}

impl StationOperation {
    fn id(&self) -> &'static str {
        match self {
            Self::Agent { .. } => "agent",
            Self::ActorProfileGet {} => "actor_profile_get",
            Self::ActorProfileUpdate { .. } => "actor_profile_update",
            Self::ActorProfileGetPeer { .. } => "actor_profile_get_peer",
            Self::ActorSearch { .. } => "actor_search",
            Self::FederationContextsList {} => "federation_contexts_list",
            Self::FederationResolve { .. } => "federation_resolve",
            Self::FederationCatalogSearch { .. } => "federation_catalog_search",
            Self::NotificationList { .. } => "notification_list",
            Self::NotificationUnreadCounts {} => "notification_unread_counts",
            Self::NotificationMarkRead { .. } => "notification_mark_read",
            Self::NotificationMarkAllRead { .. } => "notification_mark_all_read",
            Self::NotificationDelete { .. } => "notification_delete",
            Self::NotificationPreferencesGet {} => "notification_preferences_get",
            Self::NotificationPreferencesUpdate { .. } => "notification_preferences_update",
            Self::ConversationMembersList { .. } => "conversation_members_list",
            Self::ConversationMemberSettingsGet { .. } => "conversation_member_settings_get",
            Self::ConversationMemberSettingsUpdate { .. } => "conversation_member_settings_update",
            Self::SocialFriendRequestsList { .. } => "social_friend_requests_list",
            Self::SocialFollow { .. } => "social_follow",
            Self::SocialUnfollow { .. } => "social_unfollow",
            Self::SocialBlockedList { .. } => "social_blocked_list",
            Self::SocialFriendshipStatus { .. } => "social_friendship_status",
            Self::SocialCirclesList { .. } => "social_circles_list",
            Self::SocialCircleCreate { .. } => "social_circle_create",
            Self::SocialCircleUpdate { .. } => "social_circle_update",
            Self::SocialCircleDelete { .. } => "social_circle_delete",
            Self::SocialCircleMembersList { .. } => "social_circle_members_list",
            Self::SocialCircleMembersAdd { .. } => "social_circle_members_add",
            Self::SocialCircleMembersRemove { .. } => "social_circle_members_remove",
            Self::MomentsTimeline { .. } => "moments_timeline",
            Self::MomentsPostGet { .. } => "moments_post_get",
            Self::MomentsPrivateDelete { .. } => "moments_private_delete",
            Self::MomentsCommentsList { .. } => "moments_comments_list",
            Self::OssDownload { .. } => "oss_download",
            Self::PresenceHeartbeat { .. } => "presence_heartbeat",
            Self::PresenceOffline { .. } => "presence_offline",
            Self::RealtimeSignalSend { .. } => "realtime_signal_send",
            Self::RealtimeCallResolutionGet { .. } => "realtime_call_resolution_get",
            Self::GroupCallJoin { .. } => "group_call_join",
            Self::GroupCallStatus { .. } => "group_call_status",
            Self::GroupCallDecline { .. } => "group_call_decline",
            Self::TurnIceServers {} => "turn_ice_servers",
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StationTransportResponse {
    pub(crate) status: u16,
    pub(crate) content_type: String,
    pub(crate) body_bytes: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct NativeFileUpload {
    pub reference: String,
    pub url: String,
    pub size: u64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StationRealtimeStartInput {
    request_id: String,
    station_peer_id: String,
    actor_ptid: String,
    session_id: String,
    subscription: realtime::Subscription,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StationRealtimeStopInput {
    stream_id: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StationRealtimeHandle {
    stream_id: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StationRealtimeEvent {
    stream_id: u64,
    purpose: realtime::Purpose,
    kind: &'static str,
    chunk_bytes: Vec<u8>,
}

struct ActiveRealtime {
    stream_id: u64,
    request_id: String,
    task: Option<JoinHandle<()>>,
}

enum ActiveRequest {
    Running(JoinHandle<()>),
    Cancelled,
}

pub struct StationTransportRuntime {
    realtime: Mutex<HashMap<realtime::Purpose, ActiveRealtime>>,
    requests: Mutex<HashMap<String, ActiveRequest>>,
    next_stream_id: AtomicU64,
}

impl Default for StationTransportRuntime {
    fn default() -> Self {
        Self {
            realtime: Mutex::new(HashMap::new()),
            requests: Mutex::new(HashMap::new()),
            next_stream_id: AtomicU64::new(0),
        }
    }
}

impl StationTransportRuntime {
    fn reserve_realtime(
        &self,
        purpose: realtime::Purpose,
        request_id: String,
    ) -> MobileResult<(u64, Option<u64>)> {
        let stream_id = self
            .next_stream_id
            .fetch_add(1, Ordering::AcqRel)
            .checked_add(1)
            .ok_or_else(|| transport_error("realtime_stream", "generation_overflow"))?;
        let mut active = self
            .realtime
            .lock()
            .map_err(|_| transport_error("realtime_stream", "runtime_lock"))?;
        let previous = active.insert(
            purpose,
            ActiveRealtime {
                stream_id,
                request_id,
                task: None,
            },
        );
        let previous_id = previous.map(|previous| {
            if let Some(task) = previous.task {
                task.abort();
            }
            previous.stream_id
        });
        Ok((stream_id, previous_id))
    }

    fn install_realtime<R: Runtime>(
        &self,
        app: AppHandle<R>,
        purpose: realtime::Purpose,
        stream_id: u64,
        session: AuthenticatedNativeSession,
        mut response: Response,
    ) -> MobileResult<StationRealtimeHandle> {
        let mut active = self
            .realtime
            .lock()
            .map_err(|_| transport_error("realtime_stream", "runtime_lock"))?;
        let slot = active
            .get_mut(&purpose)
            .filter(|slot| slot.stream_id == stream_id)
            .ok_or_else(|| transport_error("realtime_stream", "retired_generation"))?;
        let stream_app = app.clone();
        let task = tauri::async_runtime::spawn(async move {
            emit_realtime(&stream_app, purpose, stream_id, "connected", Vec::new());
            let ending = loop {
                match response.chunk().await {
                    Ok(Some(chunk)) if chunk.len() <= MAX_REALTIME_CHUNK_BYTES => {
                        if !realtime::session_is_current(&stream_app, &session) {
                            break "closed";
                        }
                        emit_realtime(&stream_app, purpose, stream_id, "chunk", chunk.to_vec());
                    }
                    Ok(Some(_)) | Err(_) => {
                        break "error";
                    }
                    Ok(None) => {
                        break "closed";
                    }
                }
            };
            emit_realtime(&stream_app, purpose, stream_id, ending, Vec::new());
            use tauri::Manager;
            if let Ok(mut active) = stream_app
                .state::<StationTransportRuntime>()
                .realtime
                .lock()
            {
                if active
                    .get(&purpose)
                    .is_some_and(|slot| slot.stream_id == stream_id)
                {
                    active.remove(&purpose);
                }
            };
        });
        slot.task = Some(task);
        Ok(StationRealtimeHandle { stream_id })
    }

    fn stop_realtime<R: Runtime>(&self, app: &AppHandle<R>, stream_id: u64) -> MobileResult<()> {
        let mut active = self
            .realtime
            .lock()
            .map_err(|_| transport_error("realtime_stream", "runtime_lock"))?;
        let purpose = active
            .iter()
            .find_map(|(purpose, stream)| (stream.stream_id == stream_id).then_some(*purpose));
        if let Some(purpose) = purpose {
            if let Some(stream) = active.remove(&purpose) {
                if let Some(task) = stream.task {
                    task.abort();
                }
                emit_realtime(app, purpose, stream_id, "closed", Vec::new());
            }
        }
        Ok(())
    }

    fn install_request(&self, request_id: String, task: JoinHandle<()>) -> MobileResult<()> {
        let mut requests = self
            .requests
            .lock()
            .map_err(|_| transport_error("request", "runtime_lock"))?;
        match requests.remove(&request_id) {
            Some(ActiveRequest::Cancelled) => {
                task.abort();
                Err(transport_error("request", "cancelled"))
            }
            Some(ActiveRequest::Running(previous)) => {
                requests.insert(request_id, ActiveRequest::Running(previous));
                task.abort();
                Err(transport_error("request", "duplicate_request_id"))
            }
            None => {
                requests.insert(request_id, ActiveRequest::Running(task));
                Ok(())
            }
        }
    }

    fn finish_request(&self, request_id: &str) -> MobileResult<()> {
        let mut requests = self
            .requests
            .lock()
            .map_err(|_| transport_error("request", "runtime_lock"))?;
        if matches!(requests.get(request_id), Some(ActiveRequest::Running(_))) {
            requests.remove(request_id);
        }
        Ok(())
    }

    fn cancel_request(&self, request_id: String) -> MobileResult<()> {
        // Cancellation also retires the reserved or installed stream for this
        // request, including the race after its HTTP response has arrived.
        self.realtime
            .lock()
            .map_err(|_| transport_error("realtime_stream", "runtime_lock"))?
            .retain(|_, stream| {
                if stream.request_id != request_id {
                    return true;
                }
                if let Some(task) = &stream.task {
                    task.abort();
                }
                false
            });
        let mut requests = self
            .requests
            .lock()
            .map_err(|_| transport_error("request", "runtime_lock"))?;
        match requests.remove(&request_id) {
            Some(ActiveRequest::Running(task)) => task.abort(),
            Some(ActiveRequest::Cancelled) => {
                requests.insert(request_id, ActiveRequest::Cancelled);
            }
            None => {
                requests.insert(request_id, ActiveRequest::Cancelled);
            }
        }
        Ok(())
    }
}

#[tauri::command]
pub async fn station_transport_execute(
    runtime: State<'_, StationTransportRuntime>,
    storage: State<'_, SecureStorage>,
    input: StationTransportExecuteInput,
) -> MobileResult<StationTransportResponse> {
    let request_id = clean_required(input.request_id, 128, "request_id")?;
    let session = authenticated_native_session(
        &storage,
        &input.station_peer_id,
        &input.actor_ptid,
        &input.session_id,
    )?;
    let (sender, mut receiver) = channel(1);
    let task = tauri::async_runtime::spawn(async move {
        let result = execute_operation(&session, input.operation).await;
        let _ = sender.send(result).await;
    });
    runtime.install_request(request_id.clone(), task)?;
    let result = receiver
        .recv()
        .await
        .ok_or_else(|| transport_error("request", "cancelled"));
    runtime.finish_request(&request_id)?;
    let response = result??;
    authenticated_native_session(
        &storage,
        &input.station_peer_id,
        &input.actor_ptid,
        &input.session_id,
    )?;
    Ok(response)
}

#[tauri::command]
pub fn station_transport_cancel(
    runtime: State<'_, StationTransportRuntime>,
    input: StationTransportCancelInput,
) -> MobileResult<()> {
    runtime.cancel_request(clean_required(input.request_id, 128, "request_id")?)
}

#[tauri::command]
pub async fn station_realtime_start<R: Runtime>(
    app: AppHandle<R>,
    runtime: State<'_, StationTransportRuntime>,
    storage: State<'_, SecureStorage>,
    input: StationRealtimeStartInput,
) -> MobileResult<StationRealtimeHandle> {
    let request_id = clean_required(input.request_id, 128, "request_id")?;
    let session = authenticated_native_session(
        &storage,
        &input.station_peer_id,
        &input.actor_ptid,
        &input.session_id,
    )?;
    let purpose = input.subscription.purpose();
    let (stream_id, previous_id) = runtime.reserve_realtime(purpose, request_id.clone())?;
    if let Some(previous_id) = previous_id {
        emit_realtime(&app, purpose, previous_id, "closed", Vec::new());
    }
    let station_peer_id = session.station_peer_id().to_string();
    let actor_ptid = session.actor_ptid().to_string();
    let session_id = session.session_id().to_string();
    let (sender, mut receiver) = channel(1);
    let task = tauri::async_runtime::spawn(async move {
        let result = realtime::open(&session, input.subscription).await;
        let _ = sender.send(result).await;
    });
    if let Err(error) = runtime.install_request(request_id.clone(), task) {
        runtime.stop_realtime(&app, stream_id)?;
        return Err(error);
    }
    let response = receiver
        .recv()
        .await
        .ok_or_else(|| transport_error("realtime_stream", "cancelled"));
    runtime.finish_request(&request_id)?;
    let response = match response.and_then(|response| response) {
        Ok(response) => response,
        Err(error) => {
            runtime.stop_realtime(&app, stream_id)?;
            return Err(error);
        }
    };
    // Logout, credential rotation and Station changes fence the open handshake.
    let session =
        match authenticated_native_session(&storage, &station_peer_id, &actor_ptid, &session_id) {
            Ok(session) => session,
            Err(error) => {
                runtime.stop_realtime(&app, stream_id)?;
                return Err(error);
            }
        };
    runtime.install_realtime(app, purpose, stream_id, session, response)
}

#[tauri::command]
pub fn station_realtime_stop<R: Runtime>(
    app: AppHandle<R>,
    runtime: State<'_, StationTransportRuntime>,
    input: StationRealtimeStopInput,
) -> MobileResult<()> {
    runtime.stop_realtime(&app, input.stream_id)
}

async fn execute_operation(
    session: &AuthenticatedNativeSession,
    operation: StationOperation,
) -> MobileResult<StationTransportResponse> {
    let operation_id = operation.id();
    let client = authenticated_client(REQUEST_TIMEOUT, operation_id)?;
    let request = build_request(&client, session, operation)?;
    let response = request
        .send()
        .await
        .map_err(|error| request_error(operation_id, &error))?;
    response_projection(operation_id, response).await
}

/// Fetch a Station OSS object's raw bytes through the authenticated transport.
/// The native avatar disk cache uses this so profile images stay on disk and
/// never round-trip through JS base64 / localStorage.
pub(crate) async fn fetch_oss_resource_bytes(
    storage: &SecureStorage,
    station_peer_id: &str,
    actor_ptid: &str,
    session_id: &str,
    key: &str,
) -> MobileResult<Vec<u8>> {
    let session = authenticated_native_session(storage, station_peer_id, actor_ptid, session_id)?;
    let response = execute_operation(
        &session,
        StationOperation::OssDownload {
            key: key.to_string(),
        },
    )
    .await?;
    if !(200..300).contains(&response.status) {
        return Err(transport_error(
            "avatar_cache",
            &format!("http_{}", response.status),
        ));
    }
    Ok(response.body_bytes)
}

pub(crate) async fn execute_native_json(
    session: &AuthenticatedNativeSession,
    operation_id: &'static str,
    path: &'static str,
    body: Vec<u8>,
) -> MobileResult<(u16, Vec<u8>)> {
    let client = authenticated_client(REQUEST_TIMEOUT, operation_id)?;
    let response = json_request(&client, session, Method::POST, path, body)?
        .send()
        .await
        .map_err(|error| request_error(operation_id, &error))?;
    let projection = response_projection(operation_id, response).await?;
    Ok((projection.status, projection.body_bytes))
}

/// Native only; no renderer-supplied route, account, credentials or headers.
pub(crate) async fn execute_native_protobuf(
    session: &AuthenticatedNativeSession,
    path: &str,
    query: &[(&str, &str)],
    body: Option<Vec<u8>>,
) -> MobileResult<StationTransportResponse> {
    const OP: &str = "native_protobuf";
    const MEDIA: &str = "application/protobuf";
    let mut url = fixed_url(session, path)?;
    if !query.is_empty() {
        url.query_pairs_mut().extend_pairs(query.iter().copied());
    }
    let method = if body.is_some() {
        Method::POST
    } else {
        Method::GET
    };
    let client = authenticated_client(REQUEST_TIMEOUT, OP)?;
    let mut request = authenticated_request_with_accept(&client, session, method, url, MEDIA);
    if let Some(body) = body {
        bounded_bytes(&body, MAX_BINARY_REQUEST_BYTES, OP)?;
        request = request.header(CONTENT_TYPE, MEDIA).body(body);
    }
    let response = request
        .send()
        .await
        .map_err(|error| request_error(OP, &error))?;
    response_projection_bounded(OP, response, 4 * 1024 * 1024).await
}

pub(crate) async fn upload_native_file(
    session: &AuthenticatedNativeSession,
    operation_id: &'static str,
    path: &Path,
    filename: &str,
    mime_type: &str,
    bucket: &'static str,
    visibility: &'static str,
    expected_size: u64,
    expected_sha256_hex: &str,
) -> MobileResult<NativeFileUpload> {
    if expected_size == 0 || expected_size > MAX_BINARY_REQUEST_BYTES as u64 {
        return Err(transport_error(operation_id, "file_size_invalid"));
    }
    let metadata = std::fs::symlink_metadata(path)
        .map_err(|_| transport_error(operation_id, "file_missing"))?;
    if metadata.file_type().is_symlink() || !metadata.is_file() || metadata.len() != expected_size {
        return Err(transport_error(operation_id, "file_invalid"));
    }
    let filename = clean_header_value(filename.to_string(), 512, "filename")?;
    let file = Part::file(path)
        .await
        .map_err(|_| transport_error(operation_id, "file_open"))?
        .file_name(filename)
        .mime_str(mime_type)
        .map_err(|_| transport_error(operation_id, "file_mime"))?;
    let form = Form::new()
        .text("bucket", bucket)
        .text("visibility", visibility)
        .part("file", file);
    let client = authenticated_client(REQUEST_TIMEOUT, operation_id)?;
    let response = authenticated_request(
        &client,
        session,
        Method::POST,
        fixed_url(session, "/sub-oss/upload")?,
    )
    .multipart(form)
    .send()
    .await
    .map_err(|error| request_error(operation_id, &error))?;
    let projection = response_projection(operation_id, response).await?;
    if !(200..300).contains(&projection.status) {
        return Err(transport_error(
            operation_id,
            &format!("http_{}", projection.status),
        ));
    }
    let uploaded: NativeFileUploadResponse = serde_json::from_slice(&projection.body_bytes)
        .map_err(|_| transport_error(operation_id, "response_decode"))?;
    if uploaded.size != expected_size {
        return Err(transport_error(operation_id, "response_size_mismatch"));
    }
    let reference = if uploaded.cid.trim().is_empty() {
        uploaded.url.trim().to_string()
    } else {
        uploaded.cid.trim().to_string()
    };
    if reference.is_empty() {
        return Err(transport_error(operation_id, "response_reference_missing"));
    }
    let sha256_hex = uploaded
        .sha256
        .map(|value| value.trim().to_ascii_lowercase())
        .filter(|value| !value.is_empty());
    if sha256_hex
        .as_deref()
        .is_some_and(|value| value != expected_sha256_hex)
    {
        return Err(transport_error(operation_id, "response_hash_mismatch"));
    }
    Ok(NativeFileUpload {
        reference,
        url: uploaded.url.trim().to_string(),
        size: uploaded.size,
    })
}

#[derive(Debug, Deserialize)]
struct NativeFileUploadResponse {
    #[serde(default)]
    cid: String,
    #[serde(default)]
    url: String,
    size: u64,
    #[serde(default)]
    sha256: Option<String>,
}

fn build_request(
    client: &Client,
    session: &AuthenticatedNativeSession,
    operation: StationOperation,
) -> MobileResult<RequestBuilder> {
    let request = match operation {
        StationOperation::Agent {
            operation,
            body_bytes,
        } => operation.request(client, session, body_bytes)?,
        StationOperation::ActorProfileGet {} => authenticated_request(
            client,
            session,
            Method::GET,
            fixed_url(session, "/actor/profile")?,
        ),
        StationOperation::ActorProfileUpdate { input } => {
            validate_optional_text(input.display_name.as_deref(), 512, "display_name")?;
            validate_optional_text_allow_empty(input.note.as_deref(), 32 * 1024, "note")?;
            validate_optional_text_allow_empty(input.avatar.as_deref(), 4096, "avatar")?;
            validate_optional_text_allow_empty(input.header.as_deref(), 4096, "header")?;
            validate_optional_text_allow_empty(input.region.as_deref(), 256, "region")?;
            validate_optional_text_allow_empty(input.timezone.as_deref(), 256, "timezone")?;
            validate_optional_text(
                input.default_visibility.as_deref(),
                128,
                "default_visibility",
            )?;
            validate_optional_text(
                input.message_permission.as_deref(),
                128,
                "message_permission",
            )?;
            validate_optional_text(input.discoverability.as_deref(), 64, "discoverability")?;
            validate_revision(&input.observed_revision, "actor_profile_update")?;
            let body = typed_json_body(&input, "actor_profile_update")?;
            json_request(client, session, Method::POST, "/actor/profile", body)?
        }
        StationOperation::ActorProfileGetPeer { ptid } => authenticated_request(
            client,
            session,
            Method::GET,
            url_with_segments(
                session,
                &["actor", "actors"],
                &[clean_id(ptid, "ptid")?, "profile".to_string()],
            )?,
        ),
        StationOperation::ActorSearch { query } => {
            let mut url = fixed_url(session, "/api/v1/social/users/search")?;
            url.query_pairs_mut()
                .append_pair("q", &clean_required(query, 512, "query")?);
            authenticated_request(client, session, Method::GET, url)
        }
        StationOperation::FederationContextsList {} => authenticated_request(
            client,
            session,
            Method::GET,
            fixed_url(session, "/sub-federation/federations")?,
        ),
        StationOperation::FederationResolve {
            federation_id,
            handle,
        } => {
            let mut url = fixed_url(session, "/actor/federation/resolve")?;
            url.query_pairs_mut()
                .append_pair("federation_id", &clean_id(federation_id, "federation_id")?)
                .append_pair("handle", &clean_required(handle, 512, "handle")?);
            authenticated_request(client, session, Method::GET, url)
        }
        StationOperation::FederationCatalogSearch {
            federation_id,
            prefix,
            page_size,
        } => {
            bounded_limit(page_size, 100, "federation_catalog_search")?;
            let body = serde_json::to_vec(&json!({
                "federation_id": clean_id(federation_id, "federation_id")?,
                "prefix": clean_required(prefix, 512, "prefix")?,
                "page_size": page_size,
            }))
            .map_err(|_| transport_error("federation_catalog_search", "encode"))?;
            json_request(
                client,
                session,
                Method::POST,
                "/sub-federation/catalog/search",
                body,
            )?
        }
        StationOperation::NotificationList { limit, cursor } => {
            let mut url = fixed_url(session, "/notification/list")?;
            bounded_limit(limit, 200, "notification_list")?;
            url.query_pairs_mut()
                .append_pair("limit", &limit.to_string());
            if let Some(cursor) = clean_optional(cursor.unwrap_or_default(), 2048, "cursor")? {
                url.query_pairs_mut().append_pair("cursor", &cursor);
            }
            authenticated_request(client, session, Method::GET, url)
        }
        StationOperation::NotificationUnreadCounts {} => authenticated_request(
            client,
            session,
            Method::GET,
            fixed_url(session, "/notification/unread-counts")?,
        ),
        StationOperation::NotificationMarkRead { notification_ids } => json_request(
            client,
            session,
            Method::POST,
            "/notification/mark-read",
            list_body(
                "notification_ids",
                notification_ids,
                "notification_mark_read",
            )?,
        )?,
        StationOperation::NotificationMarkAllRead { category } => json_request(
            client,
            session,
            Method::POST,
            "/notification/mark-all-read",
            serde_json::to_vec(&json!({ "category": category }))
                .map_err(|_| transport_error("notification_mark_all_read", "encode"))?,
        )?,
        StationOperation::NotificationDelete { notification_ids } => json_request(
            client,
            session,
            Method::POST,
            "/notification/delete",
            list_body("notification_ids", notification_ids, "notification_delete")?,
        )?,
        StationOperation::NotificationPreferencesGet {} => authenticated_request(
            client,
            session,
            Method::GET,
            fixed_url(session, "/notification/preferences")?,
        ),
        StationOperation::NotificationPreferencesUpdate { input } => {
            validate_revision(&input.observed_revision, "notification_preferences_update")?;
            if input.updates.is_empty() {
                return Err(transport_error(
                    "notification_preferences_update",
                    "updates_empty",
                ));
            }
            let mut categories = HashSet::with_capacity(input.updates.len());
            for update in &input.updates {
                if update.category == 0 || !categories.insert(update.category) {
                    return Err(transport_error(
                        "notification_preferences_update",
                        "category_invalid",
                    ));
                }
            }
            let body = typed_json_body(&input, "notification_preferences_update")?;
            json_request(
                client,
                session,
                Method::POST,
                "/notification/preferences",
                body,
            )?
        }
        StationOperation::ConversationMembersList { conversation_id } => {
            let mut url = fixed_url(session, "/conversation/members")?;
            url.query_pairs_mut().append_pair(
                "conversation_id",
                &clean_id(conversation_id, "conversation_id")?,
            );
            authenticated_request(client, session, Method::GET, url)
        }
        StationOperation::ConversationMemberSettingsGet { conversation_id } => {
            let mut url = fixed_url(session, "/conversation/member/settings")?;
            url.query_pairs_mut().append_pair(
                "conversation_id",
                &clean_id(conversation_id, "conversation_id")?,
            );
            authenticated_request(client, session, Method::GET, url)
        }
        StationOperation::ConversationMemberSettingsUpdate { mut input } => {
            input.conversation_id = clean_id(input.conversation_id, "conversation_id")?;
            validate_optional_text(input.settings.nickname.as_deref(), 512, "nickname")?;
            validate_optional_text(input.settings.background.as_deref(), 512, "background")?;
            let body = typed_json_body(&input, "conversation_member_settings_update")?;
            json_request(
                client,
                session,
                Method::PUT,
                "/conversation/member/settings",
                body,
            )?
        }
        StationOperation::SocialFriendRequestsList {
            state,
            limit,
            offset,
        } => {
            bounded_limit(limit, 200, "social_friend_requests_list")?;
            let mut url = fixed_url(session, "/api/v1/social/friend-requests")?;
            url.query_pairs_mut()
                .append_pair("state", &state.to_string())
                .append_pair("limit", &limit.to_string())
                .append_pair("offset", &offset.to_string());
            authenticated_request(client, session, Method::GET, url)
        }
        StationOperation::SocialFollow { target_actor_ptid } => relationship_mutation_request(
            client,
            session,
            "/api/v1/social/relationships/follow",
            target_actor_ptid,
            "social_follow",
        )?,
        StationOperation::SocialUnfollow { target_actor_ptid } => relationship_mutation_request(
            client,
            session,
            "/api/v1/social/relationships/unfollow",
            target_actor_ptid,
            "social_unfollow",
        )?,
        StationOperation::SocialBlockedList { limit, cursor } => {
            bounded_limit(limit, 200, "social_blocked_list")?;
            let mut url = fixed_url(session, "/api/v1/social/relationships/blocked")?;
            url.query_pairs_mut()
                .append_pair("limit", &limit.to_string());
            if let Some(cursor) = clean_optional(cursor.unwrap_or_default(), 2048, "cursor")? {
                url.query_pairs_mut().append_pair("cursor", &cursor);
            }
            authenticated_request(client, session, Method::GET, url)
        }
        StationOperation::SocialFriendshipStatus { target_actor_ptid } => {
            let mut url = fixed_url(session, "/api/v1/social/relationships/status")?;
            url.query_pairs_mut().append_pair(
                SOCIAL_RELATIONSHIP_TARGET_QUERY,
                &clean_id(target_actor_ptid, SOCIAL_RELATIONSHIP_TARGET_QUERY)?,
            );
            authenticated_request(client, session, Method::GET, url)
        }
        StationOperation::SocialCirclesList { limit, cursor } => {
            bounded_limit(limit, 200, "social_circles_list")?;
            let mut url = fixed_url(session, "/api/v1/social/circles")?;
            url.query_pairs_mut()
                .append_pair("limit", &limit.to_string());
            if let Some(cursor) = clean_optional(cursor.unwrap_or_default(), 2048, "cursor")? {
                url.query_pairs_mut().append_pair("cursor", &cursor);
            }
            authenticated_request(client, session, Method::GET, url)
        }
        StationOperation::SocialCircleCreate {
            name,
            description,
            member_ptids,
        } => {
            let name = clean_required(name, 512, "name")?;
            let description =
                clean_optional(description.unwrap_or_default(), 32 * 1024, "description")?;
            let body = circle_mutation_body(
                None,
                Some(name),
                description,
                Some(member_ptids),
                "social_circle_create",
            )?;
            json_request(
                client,
                session,
                Method::POST,
                "/api/v1/social/circles",
                body,
            )?
        }
        StationOperation::SocialCircleUpdate {
            circle_id,
            name,
            description,
        } => {
            let circle_id = clean_u64_id(circle_id, "circle_id")?;
            let description = description
                .map(|value| clean_text_allow_empty(value, 32 * 1024, "description"))
                .transpose()?;
            let url = url_with_segments(
                session,
                &["api", "v1", "social", "circles"],
                std::slice::from_ref(&circle_id),
            )?;
            let body = circle_mutation_body(
                Some(circle_id),
                Some(clean_required(name, 512, "name")?),
                description,
                None,
                "social_circle_update",
            )?;
            authenticated_request(client, session, Method::PUT, url)
                .header(CONTENT_TYPE, "application/json")
                .body(body)
        }
        StationOperation::SocialCircleDelete { circle_id } => {
            let circle_id = clean_u64_id(circle_id, "circle_id")?;
            let url = url_with_segments(
                session,
                &["api", "v1", "social", "circles"],
                std::slice::from_ref(&circle_id),
            )?;
            authenticated_request(client, session, Method::DELETE, url)
                .header(CONTENT_TYPE, "application/json")
                .body(
                    serde_json::to_vec(&json!({ "circle_id": circle_id }))
                        .map_err(|_| transport_error("social_circle_delete", "encode"))?,
                )
        }
        StationOperation::SocialCircleMembersList {
            circle_id,
            limit,
            cursor,
        } => {
            bounded_limit(limit, 200, "social_circle_members_list")?;
            let circle_id = clean_u64_id(circle_id, "circle_id")?;
            let mut url = url_with_segments(
                session,
                &["api", "v1", "social", "circles"],
                &[circle_id, "members".to_string()],
            )?;
            url.query_pairs_mut()
                .append_pair("limit", &limit.to_string());
            if let Some(cursor) = clean_optional(cursor.unwrap_or_default(), 2048, "cursor")? {
                url.query_pairs_mut().append_pair("cursor", &cursor);
            }
            authenticated_request(client, session, Method::GET, url)
        }
        StationOperation::SocialCircleMembersAdd {
            circle_id,
            member_ptids,
        } => circle_members_request(
            client,
            session,
            Method::POST,
            circle_id,
            member_ptids,
            "social_circle_members_add",
        )?,
        StationOperation::SocialCircleMembersRemove {
            circle_id,
            member_ptids,
        } => circle_members_request(
            client,
            session,
            Method::DELETE,
            circle_id,
            member_ptids,
            "social_circle_members_remove",
        )?,
        StationOperation::MomentsTimeline {
            timeline_type,
            actor_ptid,
            sort,
            cursor,
            limit,
        } => {
            bounded_limit(limit, 200, "moments_timeline")?;
            let timeline_type = TimelineType::try_from(timeline_type)
                .map_err(|_| transport_error("moments_timeline", "invalid_type"))?;
            let mut url = fixed_url(session, "/api/v1/social/timeline")?;
            // Station's query binder consumes protobuf enum names, not ordinals.
            url.query_pairs_mut()
                .append_pair("type", timeline_type.as_str_name())
                .append_pair("limit", &limit.to_string());
            if let Some(actor) = actor_ptid {
                let actor = clean_id(actor, "actor_ptid")?;
                url.query_pairs_mut().append_pair("actor_ptid", &actor);
            }
            if let Some(sort) = sort {
                let sort = TimelineSort::try_from(sort)
                    .map_err(|_| transport_error("moments_timeline", "invalid_sort"))?;
                url.query_pairs_mut().append_pair("sort", sort.as_str_name());
            }
            if let Some(cursor) = clean_optional(cursor.unwrap_or_default(), 2048, "cursor")? {
                url.query_pairs_mut().append_pair("cursor", &cursor);
            }
            authenticated_request(client, session, Method::GET, url)
        }
        StationOperation::MomentsPostGet {
            post_id,
            home_station,
        } => {
            let post_id = clean_id(post_id, "post_id")?;
            let segments = match home_station {
                Some(home) => vec![
                    "by-ref".into(),
                    clean_required(home, 255, "home_station")?,
                    post_id,
                ],
                None => vec![post_id],
            };
            authenticated_request(
                client,
                session,
                Method::GET,
                url_with_segments(session, MOMENTS_RESOURCE_PATH, &segments)?,
            )
        }
        StationOperation::MomentsPrivateDelete { post_id } => {
            let post_id = clean_id(post_id, "post_id")?;
            if !post_id
                .parse::<ulid::Ulid>()
                .is_ok_and(|id| id.to_string() == post_id)
            {
                return Err(transport_error(
                    "moments_private_delete",
                    "private_id_required",
                ));
            }
            authenticated_request(
                client,
                session,
                Method::DELETE,
                url_with_segments(session, MOMENTS_RESOURCE_PATH, &[post_id])?,
            )
        }
        StationOperation::MomentsCommentsList {
            post_id,
            cursor,
            limit,
            anchor_comment_id,
        } => {
            bounded_limit(limit, 100, "moments_comments_list")?;
            let cursor = clean_optional(cursor.unwrap_or_default(), 2048, "cursor")?;
            let anchor = clean_optional(
                anchor_comment_id.unwrap_or_default(),
                512,
                "anchor_comment_id",
            )?;
            if cursor.is_some() && anchor.is_some() {
                return Err(transport_error(
                    "moments_comments_list",
                    "anchor_with_cursor",
                ));
            }
            let mut url = url_with_segments(
                session,
                MOMENTS_RESOURCE_PATH,
                &[clean_id(post_id, "post_id")?, "comments".to_string()],
            )?;
            url.query_pairs_mut()
                .append_pair("limit", &limit.to_string());
            if let Some(cursor) = cursor {
                url.query_pairs_mut().append_pair("cursor", &cursor);
            }
            if let Some(anchor) = anchor {
                url.query_pairs_mut()
                    .append_pair("anchor_comment_id", &anchor);
            }
            authenticated_request(client, session, Method::GET, url)
        }
        StationOperation::OssDownload { key } => {
            let mut url = fixed_url(session, "/sub-oss/file")?;
            url.query_pairs_mut()
                .append_pair("key", &clean_required(key, 4096, "key")?);
            authenticated_request(client, session, Method::GET, url)
                .header(ACCEPT, "application/octet-stream")
        }
        StationOperation::PresenceHeartbeat { reason } => json_request(
            client,
            session,
            Method::POST,
            "/presence/heartbeat",
            serde_json::to_vec(&json!({
                "reason": clean_required(reason, 128, "reason")?,
            }))
            .map_err(|_| transport_error("presence_heartbeat", "encode"))?,
        )?,
        StationOperation::PresenceOffline { reason } => json_request(
            client,
            session,
            Method::POST,
            "/presence/offline",
            serde_json::to_vec(&json!({
                "reason": clean_required(reason, 128, "reason")?,
            }))
            .map_err(|_| transport_error("presence_offline", "encode"))?,
        )?,
        StationOperation::RealtimeSignalSend {
            recipient_ptid,
            session_ulid,
            kind,
            payload_b64,
            call_id,
            device_id,
        } => {
            let recipient_ptid = clean_required(recipient_ptid, 512, "recipient_ptid")?;
            if !recipient_ptid.starts_with("ptid:") {
                return Err(transport_error("realtime_signal_send", "recipient_invalid"));
            }
            let session_ulid = clean_required(session_ulid, 512, "session_ulid")?;
            let kind = clean_required(kind, 32, "kind")?;
            if !matches!(
                kind.as_str(),
                "OFFER"
                    | "ANSWER"
                    | "CANDIDATE"
                    | "HANGUP"
                    | "CALL_REQUEST"
                    | "CALL_ACCEPT"
                    | "CALL_REJECT"
                    | "CALL_END"
            ) {
                return Err(transport_error("realtime_signal_send", "kind_invalid"));
            }
            let decoded = B64
                .decode(payload_b64.trim())
                .map_err(|_| transport_error("realtime_signal_send", "payload_invalid"))?;
            bounded_bytes(&decoded, 64 * 1024, "realtime_signal_send")?;
            let lifecycle = matches!(
                kind.as_str(),
                "CALL_REQUEST" | "CALL_ACCEPT" | "CALL_REJECT" | "CALL_END"
            );
            let call_id = clean_optional(call_id, 64, "call_id")?;
            let device_id = clean_optional(device_id, 255, "device_id")?;
            if lifecycle
                && (call_id.as_deref().unwrap_or_default().is_empty()
                    || device_id.as_deref() != Some(session.device_id()))
            {
                return Err(transport_error(
                    "realtime_signal_send",
                    "call_binding_invalid",
                ));
            }
            json_request(
                client,
                session,
                Method::POST,
                "/realtime/signal",
                serde_json::to_vec(&json!({
                    "recipient_ptid": recipient_ptid,
                    "session_ulid": session_ulid,
                    "kind": kind,
                    "payload_b64": payload_b64,
                    "call_id": call_id,
                    "device_id": device_id,
                }))
                .map_err(|_| transport_error("realtime_signal_send", "encode"))?,
            )?
        }
        StationOperation::RealtimeCallResolutionGet {
            call_id,
            peer_actor_ptid,
        } => {
            let mut url = fixed_url(session, "/realtime/call-resolution")?;
            url.query_pairs_mut()
                .append_pair("call_id", &clean_required(call_id, 64, "call_id")?)
                .append_pair(
                    "peer_actor_ptid",
                    &clean_required(peer_actor_ptid, 512, "peer_actor_ptid")?,
                );
            authenticated_request(client, session, Method::GET, url)
        }
        StationOperation::GroupCallJoin { group_ulid } => json_request(
            client,
            session,
            Method::POST,
            "/group-call/join",
            typed_json_body(
                &json!({ "group_ulid": clean_id(group_ulid, "group_ulid")? }),
                "group_call_join",
            )?,
        )?,
        StationOperation::GroupCallStatus { group_ulid } => json_request(
            client,
            session,
            Method::POST,
            "/group-call/status",
            typed_json_body(
                &json!({ "group_ulid": clean_id(group_ulid, "group_ulid")? }),
                "group_call_status",
            )?,
        )?,
        StationOperation::GroupCallDecline {
            group_ulid,
            room_sid,
        } => json_request(
            client,
            session,
            Method::POST,
            "/group-call/decline",
            typed_json_body(
                &json!({
                    "group_ulid": clean_id(group_ulid, "group_ulid")?,
                    "room_sid": clean_id(room_sid, "room_sid")?,
                }),
                "group_call_decline",
            )?,
        )?,
        StationOperation::TurnIceServers {} => authenticated_request(
            client,
            session,
            Method::GET,
            fixed_url(session, "/api/v1/turn/ice-servers")?,
        ),
    };
    Ok(request)
}

fn authenticated_client(timeout: Duration, operation_id: &str) -> MobileResult<Client> {
    Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(timeout)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| transport_error(operation_id, "client"))
}

fn authenticated_request(
    client: &Client,
    session: &AuthenticatedNativeSession,
    method: Method,
    url: Url,
) -> RequestBuilder {
    authenticated_request_with_accept(client, session, method, url, "application/json")
}

fn authenticated_request_with_accept(
    client: &Client,
    session: &AuthenticatedNativeSession,
    method: Method,
    url: Url,
    accept: &'static str,
) -> RequestBuilder {
    client
        .request(method, url)
        .header(AUTHORIZATION, format!("Bearer {}", session.access_token()))
        .header("X-Device-ID", session.device_id())
        .header(ACCEPT, accept)
}

fn json_request(
    client: &Client,
    session: &AuthenticatedNativeSession,
    method: Method,
    path: &str,
    body: Vec<u8>,
) -> MobileResult<RequestBuilder> {
    bounded_bytes(&body, MAX_JSON_REQUEST_BYTES, "json_request")?;
    Ok(
        authenticated_request(client, session, method, fixed_url(session, path)?)
            .header(CONTENT_TYPE, "application/json")
            .body(body),
    )
}

async fn response_projection(
    operation_id: &str,
    response: Response,
) -> MobileResult<StationTransportResponse> {
    response_projection_bounded(operation_id, response, MAX_RESPONSE_BYTES).await
}

async fn response_projection_bounded(
    operation_id: &str,
    mut response: Response,
    maximum: usize,
) -> MobileResult<StationTransportResponse> {
    let status = response.status().as_u16();
    let content_type = response
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_string();
    let mut body_bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| request_error(operation_id, &error))?
    {
        if body_bytes.len().saturating_add(chunk.len()) > maximum {
            return Err(transport_error(operation_id, "response_too_large"));
        }
        body_bytes.extend_from_slice(&chunk);
    }
    Ok(StationTransportResponse {
        status,
        content_type,
        body_bytes,
    })
}

fn fixed_url(session: &AuthenticatedNativeSession, path: &str) -> MobileResult<Url> {
    let mut url = Url::parse(session.station_origin())
        .map_err(|_| transport_error("unknown", "stored_origin_invalid"))?;
    url.set_path(path);
    url.set_query(None);
    url.set_fragment(None);
    Ok(url)
}

fn url_with_segments(
    session: &AuthenticatedNativeSession,
    fixed: &[&str],
    dynamic: &[String],
) -> MobileResult<Url> {
    let mut url = fixed_url(session, "/")?;
    {
        let mut segments = url
            .path_segments_mut()
            .map_err(|_| transport_error("unknown", "stored_origin_invalid"))?;
        segments.clear();
        segments.extend(fixed.iter().copied());
        segments.extend(dynamic.iter().map(String::as_str));
    }
    Ok(url)
}

fn typed_json_body<T: Serialize>(input: &T, operation_id: &str) -> MobileResult<Vec<u8>> {
    let encoded = serde_json::to_vec(input).map_err(|_| transport_error(operation_id, "encode"))?;
    bounded_bytes(&encoded, MAX_JSON_REQUEST_BYTES, operation_id)?;
    Ok(encoded)
}

fn relationship_mutation_request(
    client: &Client,
    session: &AuthenticatedNativeSession,
    path: &'static str,
    target_actor_ptid: String,
    operation_id: &str,
) -> MobileResult<RequestBuilder> {
    let target_actor_ptid = clean_id(target_actor_ptid, "target_actor_ptid")?;
    // Both existing Station relationship requests name only the target in proto JSON.
    let body = typed_json_body(
        &json!({ "target_actor_ptid": target_actor_ptid }),
        operation_id,
    )?;
    json_request(client, session, Method::POST, path, body)
}

fn list_body(key: &str, values: Vec<String>, operation_id: &str) -> MobileResult<Vec<u8>> {
    if values.is_empty() || values.len() > 500 {
        return Err(transport_error(operation_id, "list_invalid"));
    }
    let values = values
        .into_iter()
        .map(|value| clean_id(value, key))
        .collect::<MobileResult<Vec<_>>>()?;
    let mut body = serde_json::Map::new();
    body.insert(
        key.to_string(),
        Value::Array(values.into_iter().map(Value::String).collect()),
    );
    serde_json::to_vec(&Value::Object(body)).map_err(|_| transport_error(operation_id, "encode"))
}

fn circle_mutation_body(
    circle_id: Option<String>,
    name: Option<String>,
    description: Option<String>,
    member_ptids: Option<Vec<String>>,
    operation_id: &str,
) -> MobileResult<Vec<u8>> {
    let mut body = serde_json::Map::new();
    if let Some(circle_id) = circle_id {
        body.insert("circle_id".to_string(), Value::String(circle_id));
    }
    if let Some(name) = name {
        body.insert("name".to_string(), Value::String(name));
    }
    if let Some(description) = description {
        body.insert("description".to_string(), Value::String(description));
    }
    if let Some(member_ptids) = member_ptids {
        let member_ptids = clean_id_list(member_ptids, "member_ptids", true, operation_id)?;
        body.insert(
            "member_ptids".to_string(),
            Value::Array(member_ptids.into_iter().map(Value::String).collect()),
        );
    }
    typed_json_body(&Value::Object(body), operation_id)
}

fn circle_members_request(
    client: &Client,
    session: &AuthenticatedNativeSession,
    method: Method,
    circle_id: String,
    member_ptids: Vec<String>,
    operation_id: &str,
) -> MobileResult<RequestBuilder> {
    let circle_id = clean_u64_id(circle_id, "circle_id")?;
    let member_ptids = clean_id_list(member_ptids, "member_ptids", false, operation_id)?;
    let url = url_with_segments(
        session,
        &["api", "v1", "social", "circles"],
        &[circle_id.clone(), "members".to_string()],
    )?;
    let body = serde_json::to_vec(&json!({
        "circle_id": circle_id,
        "member_ptids": member_ptids,
    }))
    .map_err(|_| transport_error(operation_id, "encode"))?;
    bounded_bytes(&body, MAX_JSON_REQUEST_BYTES, operation_id)?;
    Ok(authenticated_request(client, session, method, url)
        .header(CONTENT_TYPE, "application/json")
        .body(body))
}

fn clean_id_list(
    values: Vec<String>,
    field: &str,
    allow_empty: bool,
    operation_id: &str,
) -> MobileResult<Vec<String>> {
    if values.len() > 500 || (!allow_empty && values.is_empty()) {
        return Err(transport_error(operation_id, "list_invalid"));
    }
    let mut seen = HashSet::with_capacity(values.len());
    values
        .into_iter()
        .map(|value| clean_id(value, field))
        .filter_map(|value| match value {
            Ok(value) if seen.insert(value.clone()) => Some(Ok(value)),
            Ok(_) => None,
            Err(error) => Some(Err(error)),
        })
        .collect()
}

fn clean_id(value: String, field: &str) -> MobileResult<String> {
    clean_required(value, 2048, field)
}

fn clean_u64_id(value: String, field: &str) -> MobileResult<String> {
    let value = clean_required(value, 20, field)?;
    let parsed = value
        .parse::<u64>()
        .map_err(|_| transport_error("input", &format!("{field}_invalid")))?;
    if parsed == 0 {
        return Err(transport_error("input", &format!("{field}_invalid")));
    }
    Ok(parsed.to_string())
}

fn clean_required(value: String, max_len: usize, field: &str) -> MobileResult<String> {
    let value = value.trim().to_string();
    if value.is_empty() || value.len() > max_len || value.contains(['\r', '\n', '\0']) {
        return Err(transport_error("input", &format!("{field}_invalid")));
    }
    Ok(value)
}

fn clean_optional(value: String, max_len: usize, field: &str) -> MobileResult<Option<String>> {
    if value.trim().is_empty() {
        return Ok(None);
    }
    clean_required(value, max_len, field).map(Some)
}

fn clean_text_allow_empty(value: String, max_len: usize, field: &str) -> MobileResult<String> {
    let value = value.trim().to_string();
    if value.len() > max_len || value.contains(['\r', '\0']) {
        return Err(transport_error("input", &format!("{field}_invalid")));
    }
    Ok(value)
}

fn clean_header_value(value: String, max_len: usize, field: &str) -> MobileResult<String> {
    let value = clean_required(value, max_len, field)?;
    if value.contains(['"', '\\']) {
        return Err(transport_error("input", &format!("{field}_invalid")));
    }
    Ok(value)
}

fn validate_optional_text(value: Option<&str>, maximum: usize, field: &str) -> MobileResult<()> {
    if let Some(value) = value {
        clean_required(value.to_string(), maximum, field)?;
    }
    Ok(())
}

fn validate_optional_text_allow_empty(
    value: Option<&str>,
    maximum: usize,
    field: &str,
) -> MobileResult<()> {
    if let Some(value) = value {
        clean_text_allow_empty(value.to_string(), maximum, field)?;
    }
    Ok(())
}

fn validate_revision(value: &str, operation_id: &str) -> MobileResult<u64> {
    let revision = value
        .parse::<u64>()
        .map_err(|_| transport_error(operation_id, "revision_invalid"))?;
    if revision == 0 {
        return Err(transport_error(operation_id, "revision_invalid"));
    }
    Ok(revision)
}

fn bounded_limit(limit: u32, maximum: u32, operation_id: &str) -> MobileResult<()> {
    if limit == 0 || limit > maximum {
        return Err(transport_error(operation_id, "limit_invalid"));
    }
    Ok(())
}

fn bounded_bytes(bytes: &[u8], maximum: usize, operation_id: &str) -> MobileResult<()> {
    if bytes.is_empty() || bytes.len() > maximum {
        return Err(transport_error(operation_id, "body_size_invalid"));
    }
    Ok(())
}

fn request_error(operation_id: &str, error: &dyn std::fmt::Display) -> MobileError {
    let kind = if error.to_string().to_ascii_lowercase().contains("timed out") {
        "deadline"
    } else {
        "network"
    };
    transport_error(operation_id, kind)
}

fn transport_error(operation_id: &str, reason: &str) -> MobileError {
    MobileError::station_transport(format!("mobile.stationTransport.{reason}.{operation_id}"))
}

fn emit_realtime<R: Runtime>(
    app: &AppHandle<R>,
    purpose: realtime::Purpose,
    stream_id: u64,
    kind: &'static str,
    chunk_bytes: Vec<u8>,
) {
    let _ = app.emit(
        REALTIME_EVENT,
        StationRealtimeEvent {
            stream_id,
            purpose,
            kind,
            chunk_bytes,
        },
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn realtime_reservations_isolate_purposes_and_late_cancellation() {
        let runtime = StationTransportRuntime::default();
        let (social, _) = runtime
            .reserve_realtime(realtime::Purpose::Social, "social".into())
            .unwrap();
        let (events, _) = runtime
            .reserve_realtime(realtime::Purpose::AgentEvents, "events".into())
            .unwrap();
        let (directory, _) = runtime
            .reserve_realtime(realtime::Purpose::AgentDirectory, "directory".into())
            .unwrap();
        let (old_turn, _) = runtime
            .reserve_realtime(realtime::Purpose::AgentTurn, "turn-old".into())
            .unwrap();
        let (new_turn, replaced) = runtime
            .reserve_realtime(realtime::Purpose::AgentTurn, "turn-new".into())
            .unwrap();
        assert_eq!(replaced, Some(old_turn));
        runtime.cancel_request("turn-old".into()).unwrap();
        {
            let slots = runtime.realtime.lock().unwrap();
            assert_eq!(slots.len(), 4);
            assert_eq!(slots[&realtime::Purpose::Social].stream_id, social);
            assert_eq!(slots[&realtime::Purpose::AgentEvents].stream_id, events);
            assert_eq!(slots[&realtime::Purpose::AgentDirectory].stream_id, directory);
            assert_eq!(slots[&realtime::Purpose::AgentTurn].stream_id, new_turn);
        }
        runtime.cancel_request("turn-new".into()).unwrap();
        let slots = runtime.realtime.lock().unwrap();
        assert_eq!(slots.len(), 3);
        assert!(!slots.contains_key(&realtime::Purpose::AgentTurn));
        assert_eq!(slots[&realtime::Purpose::AgentDirectory].stream_id, directory);
    }

    #[test]
    fn moments_operations_use_the_station_moments_resource() {
        assert_eq!(MOMENTS_RESOURCE_PATH.join("/"), "api/v1/social/moments",);
    }

    #[test]
    fn moments_timeline_sends_station_enum_names() {
        let client = Client::new();
        let session =
            crate::runtime::oauth::session::tests::capability_session("https://station.example");
        for (timeline_type, actor_ptid, sort, expected) in [
            (0, None, None, "type=TIMELINE_HOME&limit=20"),
            (
                1,
                Some("ptid:alice"),
                None,
                "type=TIMELINE_USER&limit=20&actor_ptid=ptid%3Aalice",
            ),
            (
                2,
                None,
                Some(1),
                "type=TIMELINE_PUBLIC&limit=20&sort=TIMELINE_SORT_HOT",
            ),
        ] {
            let operation = StationOperation::MomentsTimeline {
                timeline_type,
                actor_ptid: actor_ptid.map(str::to_owned),
                sort,
                cursor: Some("page+2".to_owned()),
                limit: 20,
            };
            let request = build_request(&client, &session, operation)
                .unwrap()
                .build()
                .unwrap();
            assert_eq!(request.method(), Method::GET);
            assert_eq!(request.url().path(), "/api/v1/social/timeline");
            assert_eq!(
                request.url().query().unwrap(),
                format!("{expected}&cursor=page%2B2")
            );
        }
    }

    #[test]
    fn moments_timeline_rejects_unknown_enums_instead_of_defaulting() {
        let client = Client::new();
        let session =
            crate::runtime::oauth::session::tests::capability_session("https://station.example");
        for (timeline_type, sort) in [(3, None), (2, Some(2))] {
            let operation = StationOperation::MomentsTimeline {
                timeline_type,
                actor_ptid: None,
                sort,
                cursor: None,
                limit: 20,
            };
            assert!(build_request(&client, &session, operation).is_err());
        }
    }

    #[test]
    fn relationship_status_uses_the_proto_query_field() {
        assert_eq!(SOCIAL_RELATIONSHIP_TARGET_QUERY, "target_actor_ptid",);
    }

    #[test]
    fn follow_and_unfollow_build_fixed_authenticated_post_requests() {
        let client = Client::new();
        let session =
            crate::runtime::oauth::session::tests::capability_session("https://station.example");
        for (operation_id, path) in [
            ("social_follow", "/api/v1/social/relationships/follow"),
            ("social_unfollow", "/api/v1/social/relationships/unfollow"),
        ] {
            let operation = serde_json::from_value::<StationOperation>(json!({
                "operationId": operation_id,
                "target_actor_ptid": "ptid:bob",
            }))
            .unwrap();
            assert_eq!(operation.id(), operation_id);
            let request = build_request(&client, &session, operation)
                .unwrap()
                .build()
                .unwrap();

            assert_eq!(request.method(), Method::POST);
            assert_eq!(
                request.url().as_str(),
                format!("https://station.example{path}")
            );
            assert_eq!(request.headers()[CONTENT_TYPE], "application/json");
            assert_eq!(request.headers()[ACCEPT], "application/json");
            assert_eq!(
                request.headers()[AUTHORIZATION].to_str().unwrap(),
                format!("Bearer {}", session.access_token())
            );
            assert_eq!(request.headers()["X-Device-ID"], session.device_id());
            let body = request.body().and_then(reqwest::Body::as_bytes).unwrap();
            assert_eq!(
                serde_json::from_slice::<Value>(body).unwrap(),
                json!({ "target_actor_ptid": "ptid:bob" })
            );
        }
    }

    #[test]
    fn typed_operation_rejects_unknown_body_fields() {
        let payload = json!({
            "operationId": "actor_profile_update",
            "input": {
                "display_name": "Alice",
                "access_token": "secret"
            }
        });
        assert!(serde_json::from_value::<StationOperation>(payload).is_err());
    }

    #[test]
    fn operation_ids_are_stable_and_do_not_contain_urls() {
        let operation = StationOperation::OssDownload {
            key: "cas/aa/file".to_string(),
        };
        assert_eq!(operation.id(), "oss_download");
        assert!(!operation.id().contains('/'));
        assert!(!operation.id().contains("http"));
    }

    #[test]
    fn profile_update_allows_clearing_optional_text_fields() {
        assert!(validate_optional_text_allow_empty(Some(""), 32 * 1024, "note").is_ok());
        assert!(validate_optional_text_allow_empty(Some("  "), 32 * 1024, "note").is_ok());
        assert!(validate_optional_text_allow_empty(Some("bio"), 32 * 1024, "note").is_ok());
        assert!(validate_optional_text_allow_empty(Some("a\rb"), 32 * 1024, "note").is_err());
        assert!(validate_optional_text(Some(""), 512, "display_name").is_err());
    }

    #[test]
    fn moment_delete_is_a_typed_post_scoped_operation() {
        let operation = serde_json::from_value::<StationOperation>(json!({
            "operationId": "moments_private_delete",
            "post_id": "post-1"
        }))
        .unwrap();

        assert_eq!(operation.id(), "moments_private_delete");
        assert!(matches!(
            operation,
            StationOperation::MomentsPrivateDelete { post_id } if post_id == "post-1"
        ));
    }

    #[test]
    fn operation_deserialization_rejects_proxy_controls() {
        for field in ["url", "method", "headers"] {
            let mut payload = serde_json::Map::new();
            payload.insert(
                "operationId".to_string(),
                Value::String("actor_profile_get".to_string()),
            );
            payload.insert(
                field.to_string(),
                Value::String("attacker-controlled".to_string()),
            );
            assert!(serde_json::from_value::<StationOperation>(Value::Object(payload)).is_err());
        }
    }

    #[test]
    fn circle_operation_rejects_invalid_ids_and_empty_member_mutations() {
        assert!(clean_u64_id("0".to_string(), "circle_id").is_err());
        assert!(clean_u64_id("abc".to_string(), "circle_id").is_err());
        assert_eq!(clean_u64_id("42".to_string(), "circle_id").unwrap(), "42");
        assert!(clean_id_list(
            Vec::new(),
            "member_ptids",
            false,
            "social_circle_members_add"
        )
        .is_err());
    }
}
