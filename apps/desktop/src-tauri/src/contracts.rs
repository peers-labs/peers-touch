use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;

pub const CONTRACT_VERSION: &str = "2026-03-24.desktop-tauri-rust.v1";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StubPayload {
    pub command: String,
    pub status: String,
}

/// Rich auth response payload carrying actor identity fields.
/// Used by all auth commands so the frontend can populate user context
/// immediately after login / session-restore without an extra round-trip.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthSessionPayload {
    pub command: String,
    pub status: String,
    pub actor_ptid: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_activation_id: Option<String>,
    #[serde(skip)]
    pub session_token: Option<String>,
    pub name: Option<String>,
    pub email: Option<String>,
    pub avatar_url: Option<String>,
    pub avatar_local_path: Option<String>,
    pub login_method: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthValidateTokenInput {
    pub token: Option<String>,
}

// --- Access gate (interactive chain) contracts ---
//
// The Station owns the access policy and emits an ordered gate chain. The
// desktop client drives the chain interactively through one generated Proto
// decoder. Tauri exposes one stable camelCase projection to the renderer.

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccessDecisionInput {
    pub attempt_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccessSubmitInviteInput {
    pub attempt_id: String,
    pub gate_id: String,
    pub gate_type: i32,
    pub action_id: String,
    pub schema_revision: u32,
    pub schema_digest: String,
    pub submission_id: String,
    pub invite_code: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccessSubmitLoginInput {
    pub attempt_id: String,
    pub gate_id: String,
    pub gate_type: i32,
    pub action_id: String,
    pub schema_revision: u32,
    pub schema_digest: String,
    pub submission_id: String,
    pub account: String,
    pub password: String,
    pub device_type: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessGateActionProjection {
    pub action_id: String,
    pub action_type: String,
    pub submit_action: String,
    pub schema_revision: u32,
    pub schema_digest: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessGateProjection {
    pub gate_id: String,
    pub gate_type: String,
    pub state: String,
    pub title: String,
    pub description: String,
    pub blocking_reason: String,
    pub submit_action: String,
    pub input_schema_json: String,
    pub alternative_actions: Vec<AccessGateActionProjection>,
    pub action_id: String,
    pub schema_revision: u32,
    pub schema_digest: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessDecisionProjection {
    pub state: String,
    pub attempt_id: String,
    pub current_gate_id: String,
    pub gates: Vec<AccessGateProjection>,
    pub actor_ptid: Option<String>,
    pub access_grant_id: String,
    pub expires_at_unix_ms: Option<u64>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccessDecisionPayload {
    pub command: String,
    pub status: String,
    pub decision: AccessDecisionProjection,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatListMessagesInput {
    pub conversation_id: String,
    pub cursor: Option<String>,
    pub limit: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatSendMessageInput {
    pub conversation_id: String,
    pub content: String,
    pub client_message_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatCompletionInput {
    pub session_id: String,
    pub provider_id: Option<String>,
    pub model: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMarkReadInput {
    pub conversation_id: String,
    pub message_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatConversationInput {
    pub conversation_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatRenameConversationInput {
    pub conversation_id: String,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatSetConversationModelInput {
    pub conversation_id: String,
    pub model: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatUpdateMessageInput {
    pub message_id: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessageInput {
    pub message_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AttachmentInput {
    pub cid: String,
    pub filename: String,
    pub mime_type: String,
    pub size: i64,
    pub thumbnail_cid: Option<String>,
    /// Sender-authoritative visibility ("public" / "chat" / "private").
    /// Plumbed through to the proto FriendMessageAttachment.visibility
    /// so the receiver can render the badge that matches the OSS file
    /// row. Optional so older callers stay source-compatible; missing
    /// value is treated as "unknown" downstream.
    #[serde(default)]
    pub visibility: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialFriendRequestSendInput {
    pub receiver_ptid: String,
    pub receiver_home_station_peer_id: String,
    pub federation_id: String,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialFriendRequestAcceptInput {
    pub request_id: String,
    pub sender_ptid: String,
    pub sender_home_station_peer_id: String,
    pub federation_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialFriendRequestRejectInput {
    pub request_id: String,
    pub sender_ptid: String,
    pub sender_home_station_peer_id: String,
    pub federation_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialFriendRequestListInput {
    pub status: Option<i32>,
    pub limit: Option<u32>,
    pub offset: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KeyExchangeUploadInput {
    pub ik_pub: String,
    pub spk_id: i32,
    pub spk_pub: String,
    pub spk_sig: String,
    pub opk_ids: Vec<i32>,
    pub opk_pubs: Vec<String>,
    #[serde(default)]
    pub supported_versions: Vec<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KeyExchangeFetchInput {
    pub ptid: String,
    pub device_id: Option<String>,
    pub home_station_peer_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProfileUpdateInput {
    pub display_name: Option<String>,
    pub note: Option<String>,
    pub avatar: Option<String>,
    pub header: Option<String>,
    pub region: Option<String>,
    pub timezone: Option<String>,
    pub tags: Option<Vec<String>>,
    pub links: Option<Vec<ProfileLinkInput>>,
    pub discoverability: Option<String>,
    pub observed_revision: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProfileLinkInput {
    pub label: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProfilePrivacyInput {
    pub visibility: String,
    pub allow_direct_message: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileUploadInput {
    pub file_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminNetworkProbeInput {
    pub target: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminExecuteActionInput {
    pub action: String,
    pub payload: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderIdInput {
    pub id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderUpdateInput {
    pub id: String,
    pub enabled: bool,
    pub api_key: Option<String>,
    pub config_json: Option<String>,
    pub runtime_config: Option<serde_json::Value>,
    pub runtime_kind: Option<String>,
    pub protocol: Option<String>,
    #[serde(default)]
    pub version: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderCheckInput {
    pub id: String,
    pub config_json: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderCreateInput {
    pub id: String,
    pub name: String,
    pub description: String,
    pub logo: String,
    pub api_key: Option<String>,
    pub config_json: String,
    pub runtime_kind: Option<String>,
    pub protocol: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillsListInput {
    pub agent_id: Option<String>,
    pub library_scope: Option<i32>,
    pub source: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillsSearchInput {
    pub agent_id: Option<String>,
    pub library_scope: Option<i32>,
    pub q: String,
    pub limit: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillIdInput {
    pub agent_id: Option<String>,
    pub library_scope: Option<i32>,
    pub id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BuiltinSkillIdInput {
    pub identifier: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillCreateInput {
    pub agent_id: Option<String>,
    pub library_scope: Option<i32>,
    pub name: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillUpdateInput {
    pub agent_id: Option<String>,
    pub library_scope: Option<i32>,
    pub id: String,
    pub name: Option<String>,
    pub description: Option<String>,
    pub content: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillToggleInput {
    pub agent_id: Option<String>,
    pub library_scope: Option<i32>,
    pub id: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillVersionsInput {
    pub agent_id: Option<String>,
    pub library_scope: Option<i32>,
    pub id: String,
    pub limit: Option<u32>,
    pub offset: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillRollbackInput {
    pub agent_id: Option<String>,
    pub library_scope: Option<i32>,
    pub id: String,
    pub target_version: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpNameInput {
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpCreateInput {
    pub data: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpUpdateInput {
    pub name: String,
    pub data: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpToggleInput {
    pub name: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpExecuteToolInput {
    pub server_name: String,
    pub tool_name: String,
    pub arguments: Option<serde_json::Value>,
    pub call_id: Option<String>,
    #[serde(default)]
    pub workspace_root: Option<String>,
    #[serde(default)]
    pub allowed_roots: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CronIdInput {
    pub id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CronCreateInput {
    pub data: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CronUpdateInput {
    pub id: String,
    pub data: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CronToggleInput {
    pub id: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CronRunsInput {
    pub job_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OAuthIdInput {
    pub id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OAuthSetCredentialsInput {
    pub id: String,
    pub client_id: String,
    pub client_secret: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OAuthAuthorizeInput {
    pub id: String,
    pub environment: Option<String>,
    pub return_to: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OAuthLoopbackStartInput {
    pub id: String,
    pub environment: Option<String>,
    pub purpose: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OAuthLoopbackPollInput {
    pub session_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnsureStationSessionInput {
    pub session_id: String,
    pub account_id: String,
    pub actor_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OAuthCallbackInput {
    pub bridge_version: String,
    pub site_id: String,
    pub purpose: String,
    pub assertion_id: String,
    pub receiver_id: String,
    pub receiver_challenge: String,
    pub receiver_verifier: String,
    pub provider: String,
    pub provider_user_id: String,
    pub union_id: Option<String>,
    pub username: Option<String>,
    pub display_name: Option<String>,
    pub email: Option<String>,
    pub email_verified: bool,
    pub avatar_url: Option<String>,
    pub ts: String,
    pub sig: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountIdInput {
    pub id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountSyncAvatarInput {
    pub avatar_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AvatarResolveLocalInput {
    pub url: Option<String>,
}

/// Input for `peer_profile_get`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PeerProfileGetInput {
    pub actor_ptid: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountUpsertOAuthInput {
    pub actor_ptid: String,
    pub provider: String,
    pub provider_user_id: String,
    pub name: Option<String>,
    pub created_at: Option<String>,
    pub email: Option<String>,
    pub avatar_url: Option<String>,
    pub profile_url: Option<String>,
}

// ── PIN / multi-account contracts ──

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountSetPinInput {
    pub account_id: String,
    pub pin: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountUnlockInput {
    pub account_id: String,
    pub pin: String,
}

/// Input for removing PIN protection from an account (Settings > Security).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountRemovePinInput {
    pub account_id: String,
    pub pin: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountAuthorizePinRecoveryInput {
    pub recovery_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountResetPinInput {
    pub recovery_id: String,
    pub new_pin: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OAuthResourceInput {
    pub id: String,
    pub resource: String,
    pub params: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryIdInput {
    pub id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryUpdateInput {
    pub id: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryListInput {
    pub params: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemorySearchInput {
    pub query: String,
    pub layers: Option<Vec<String>>,
    pub limit: Option<u32>,
    pub agent_id: Option<String>,
    pub since: Option<String>,
    pub until: Option<String>,
    pub period: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryEventsInput {
    pub params: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryExportInput {
    pub params: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryImportInput {
    pub data: serde_json::Value,
    pub skip_duplicates: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryPersonaInput {
    pub agent_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TopicIdInput {
    pub topic_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotebookIdInput {
    pub id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotebookCreateInput {
    pub topic_id: String,
    pub title: String,
    pub content: String,
    pub r#type: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotebookUpdateInput {
    pub id: String,
    pub title: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppletIdInput {
    pub id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppletStoreListCatalogInput {
    #[serde(rename = "deviceId")]
    pub device_id: Option<String>,
    #[serde(rename = "targetPlatform")]
    pub target_platform: Option<String>,
    pub channel: Option<String>,
    #[serde(rename = "searchKeyword")]
    pub search_keyword: Option<String>,
    pub limit: Option<i32>,
    pub offset: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppletStoreListInstalledInput {
    #[serde(rename = "deviceId")]
    pub device_id: Option<String>,
    #[serde(rename = "includeDisabled")]
    pub include_disabled: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppletStoreInstallInput {
    #[serde(rename = "deviceId")]
    pub device_id: Option<String>,
    #[serde(rename = "appletId")]
    pub applet_id: String,
    pub version: Option<String>,
    pub channel: Option<String>,
    pub config: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppletStoreUninstallInput {
    #[serde(rename = "deviceId")]
    pub device_id: Option<String>,
    #[serde(rename = "appletId")]
    pub applet_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppletStoreGetVersionInput {
    #[serde(rename = "appletId")]
    pub applet_id: String,
    pub version: Option<String>,
    pub channel: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppletStoreMaterializeBundleInput {
    #[serde(rename = "appletId")]
    pub applet_id: String,
    pub version: Option<String>,
    #[serde(rename = "bundleUrl")]
    pub bundle_url: String,
    #[serde(rename = "bundleSha256")]
    pub bundle_sha256: Option<String>,
    pub entry: Option<String>,
    pub assets: Option<Vec<AppletStoreBundleAssetInput>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppletStoreBundleAssetInput {
    pub path: String,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppletStoreUploadAuditInput {
    #[serde(rename = "deviceId")]
    pub device_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppletConfigSetInput {
    pub id: String,
    pub config: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppletActionInput {
    pub id: String,
    pub action: String,
    pub params: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppletCreateSessionInput {
    pub id: String,
    #[serde(rename = "sessionId")]
    pub session_id: Option<String>,
    pub manifest: AppletGatewayManifest,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppletInvokeInput {
    pub id: String,
    #[serde(rename = "sessionId")]
    pub session_id: String,
    pub capability: String,
    pub action: Option<String>,
    pub params: Option<serde_json::Value>,
    pub manifest: AppletGatewayManifest,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppletGatewayManifest {
    pub id: String,
    pub permissions: Vec<String>,
    #[serde(default)]
    pub services: Vec<AppletGatewayService>,
    #[serde(default)]
    pub skills: Vec<AppletGatewaySkill>,
    /// D14 optional applet→Agent binding. Absent for legacy applets; when
    /// present the Host must resolve it through `resolve_agent_binding`.
    #[serde(default, rename = "agentBinding")]
    pub agent_binding: Option<AppletGatewayAgentBinding>,
}

/// D14 trusted-manifest agent binding declaration.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppletGatewayAgentBinding {
    /// Capability id or the literal `default`.
    #[serde(rename = "agentRef")]
    pub agent_ref: String,
    /// Whether an explicit user consent grant is required (defaults true).
    #[serde(default = "default_true")]
    pub require_consent: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppletGatewayService {
    pub id: String,
    pub kind: String,
    pub binding: String,
    #[serde(rename = "allowedMethods")]
    pub allowed_methods: Vec<String>,
    #[serde(rename = "allowedPaths")]
    pub allowed_paths: Vec<String>,
    #[serde(rename = "publicPathPrefix")]
    pub public_path_prefix: Option<String>,
    #[serde(rename = "stationPathPrefix")]
    pub station_path_prefix: Option<String>,
    #[serde(default)]
    pub streaming: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppletGatewaySkill {
    pub id: String,
    #[serde(rename = "inputSchema")]
    pub input_schema: String,
    #[serde(default)]
    pub streaming: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub executor: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillImportAddressInput {
    pub agent_id: Option<String>,
    pub library_scope: Option<i32>,
    pub address: String,
    pub oauth_provider: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillImportGitHubInput {
    pub agent_id: Option<String>,
    pub library_scope: Option<i32>,
    pub owner: String,
    pub repo: String,
    pub branch: Option<String>,
    pub file_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillImportZipInput {
    pub agent_id: Option<String>,
    pub library_scope: Option<i32>,
    pub file_name: String,
    pub data_base64: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillMarketIdInput {
    pub id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillMarketAddInput {
    pub source_id: Option<String>,
    pub url: String,
    pub name: Option<String>,
    pub branch: Option<String>,
    pub manifest_path: Option<String>,
    pub publisher_id: Option<String>,
    pub signing_key_id: Option<String>,
    pub public_key_base64: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillMarketSyncInput {
    pub market_id: String,
    pub agent_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillMarketListInput {
    pub market_id: String,
    pub agent_id: Option<String>,
    pub q: Option<String>,
    pub cursor: Option<String>,
    pub limit: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillMarketDetailInput {
    pub agent_id: Option<String>,
    pub library_scope: Option<i32>,
    pub market_id: String,
    pub file_path: String,
    pub risk_acknowledged: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentIdInput {
    pub id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentDeleteInput {
    pub id: String,
    pub expected_scope_hash: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentCreateInput {
    pub data: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentUpdateInput {
    pub id: String,
    pub data: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentDuplicateInput {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentSearchInput {
    pub q: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentSelectInput {
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentAttachmentSourceInput {
    pub workspace_relative_path: String,
    pub source_sha256: String,
    pub side: String,
    #[serde(default)]
    pub source_revision: String,
    #[serde(default)]
    pub start_line: u32,
    #[serde(default)]
    pub end_line: u32,
    #[serde(default)]
    pub source_artifact_id: String,
    #[serde(default)]
    pub logical_artifact_version_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentAttachmentRefInput {
    pub attachment_id: String,
    pub object_ref: String,
    pub mime_type: String,
    pub size_bytes: u64,
    pub checksum: String,
    pub filename: String,
    pub authorization_scope: String,
    pub expires_at: String,
    #[serde(default)]
    pub extracted_content_ref: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<AgentAttachmentSourceInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentRuntimeBudgetInput {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_attempts: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_agent_steps: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_tool_calls: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_identical_tool_calls: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_delegation_depth: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wall_time_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_input_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_output_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_attachment_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_cost: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentExecuteTurnInput {
    pub stream_id: Option<String>,
    pub client_idempotency_key: String,
    pub conversation_id: String,
    pub agent_id: String,
    pub user_input: String,
    pub attachments: Option<Vec<AgentAttachmentRefInput>>,
    pub requested_budget: Option<AgentRuntimeBudgetInput>,
    pub provider: Option<String>,
    pub model: Option<String>,
    pub execution_selection: Option<AgentExecutionSelectionInput>,
    pub workspace_mode: Option<String>,
    pub allowed_roots: Option<Vec<String>>,
    pub effort: Option<String>,
    pub thinking_mode: Option<String>,
    /// User-selected local tool permission mode (ASK/ACCEPT_EDITS/
    /// TRUSTED_WORKSPACE/PLAN). The Tauri/gateway entry points authoritatively
    /// overwrite this from persisted workspace-choices state; the field also
    /// lets headless callers carry an explicit mode. Empty/omitted keeps the
    /// legacy Station behavior.
    pub permission_mode: Option<String>,
    pub workspace_root: Option<String>,
    pub context_window_size: Option<u32>,
    pub max_retries: Option<u32>,
    pub client_capability_session_id: Option<String>,
    pub available_tools: Option<Vec<Value>>,
    pub memory_disabled: Option<bool>,
    pub admission_intent: Option<AgentTurnAdmissionIntent>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum AgentTurnAdmissionIntent {
    #[serde(rename = "TURN_ADMISSION_INTENT_QUEUE_ONLY")]
    QueueOnly,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentComputerUsePauseInput {
    pub session_ref: String,
    pub paused: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentComputerUseStopInput {
    pub session_ref: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentComputerUseReturnInput {
    pub conversation_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentComputerUseExpandInput {
    pub expanded: bool,
    pub expected_revision: u64,
    pub intent: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTurnTransportCancelInput {
    pub stream_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTurnReplayStreamInput {
    pub stream_id: String,
    pub conversation_id: String,
    pub turn_id: String,
    pub after_seq: i64,
    pub attempt_id: Option<String>,
    #[serde(default)]
    pub replay_only: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTurnReplayStreamCancelInput {
    pub stream_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTurnQueueListInput {
    pub conversation_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTurnQueueCancelInput {
    pub conversation_id: String,
    pub queue_entry_id: String,
    pub idempotency_key: String,
    pub expected_conversation_version: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTurnQueueEditInput {
    pub conversation_id: String,
    pub queue_entry_id: String,
    pub user_input: String,
    pub idempotency_key: String,
    pub expected_entry_revision: u64,
    pub expected_conversation_version: u64,
}

/// Desktop queue control intent. `action` is a stable string so the TS layer
/// never depends on the numeric proto enum: `pause`, `resume`, `reorder`,
/// `run_now`, `stop_current`, `stop_all`. `ordered_queue_entry_ids` carries the
/// complete pending order for reorder; `queue_entry_id` +
/// `expected_entry_revision` identify the pinned entry for `run_now`;
/// `current_turn_id` is the observed active turn for stop barriers.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTurnQueueControlInput {
    pub conversation_id: String,
    pub action: String,
    #[serde(default)]
    pub queue_entry_id: Option<String>,
    #[serde(default)]
    pub expected_entry_revision: Option<u64>,
    #[serde(default)]
    pub ordered_queue_entry_ids: Vec<String>,
    #[serde(default)]
    pub current_turn_id: Option<String>,
    pub idempotency_key: String,
    pub expected_conversation_version: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTurnTraceListInput {
    pub agent_id: String,
    pub conversation_id: Option<String>,
    pub page: Option<i32>,
    pub page_size: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTurnTraceGetInput {
    pub trace_id: Option<String>,
    pub turn_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTurnDiagnosticsInput {
    pub turn_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTurnAttributionsInput {
    pub turn_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTurnArtifactListInput {
    pub conversation_id: String,
    #[serde(default)]
    pub turn_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentNativeArtifactCaptureInput {
    pub conversation_id: String,
    pub turn_id: String,
    pub attempt_id: String,
    pub original_event_seq: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTurnArtifactInput {
    pub artifact_id: String,
    #[serde(default)]
    pub conversation_id: String,
    #[serde(default)]
    pub expected_browser_source: Vec<u8>,
    #[serde(default)]
    pub expected_tool_source: Vec<u8>,
    #[serde(default)]
    pub expected_native_source: Vec<u8>,
    #[serde(default)]
    pub byte_offset: Option<u64>,
    #[serde(default)]
    pub byte_limit: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTurnArtifactLocalInput {
    pub client_local_ref: String,
    #[serde(default)]
    pub reveal: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentRuntimeProfileInput {
    pub agent_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentRuntimeActivityInput {
    pub runtime_kind: i32,
    pub runtime_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentConversationListInput {
    pub agent_id: String,
    pub status: Option<String>,
    pub page: Option<i32>,
    pub page_size: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentConversationGetInput {
    pub conversation_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentExecutionSelectionInput {
    pub kind: i32,
    pub record_id: String,
    #[serde(default)]
    pub model_id: String,
    #[serde(default)]
    pub target_id: String,
}

impl From<AgentExecutionSelectionInput> for crate::model::agent::ExecutionSelection {
    fn from(value: AgentExecutionSelectionInput) -> Self {
        Self {
            kind: value.kind, record_id: value.record_id,
            model_id: value.model_id, target_id: value.target_id,
        }
    }
}

impl From<crate::model::agent::ExecutionSelection> for AgentExecutionSelectionInput {
    fn from(value: crate::model::agent::ExecutionSelection) -> Self {
        Self {
            kind: value.kind, record_id: value.record_id,
            model_id: value.model_id, target_id: value.target_id,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentConversationCreateInput {
    pub agent_id: String,
    pub title: Option<String>,
    pub description: Option<String>,
    pub model_name: Option<String>,
    pub provider_id: Option<String>,
    pub execution_selection: Option<AgentExecutionSelectionInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentConversationUpdateInput {
    pub conversation_id: String,
    pub expected_version: u64,
    pub title: Option<String>,
    pub description: Option<String>,
    pub model_name: Option<String>,
    pub provider_id: Option<String>,
    pub execution_selection: Option<AgentExecutionSelectionInput>,
    pub meta: Option<HashMap<String, String>>,
    pub active_branch_message_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentConversationMessagesInput {
    pub conversation_id: String,
    pub after_seq: Option<i64>,
    pub before_seq: Option<i64>,
    pub limit: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentConversationArchiveInput {
    pub conversation_id: String,
    pub permanent: Option<bool>,
    pub expected_version: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentConversationDeleteBatchInput {
    pub targets: Vec<AgentConversationRestoreInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentConversationRestoreInput {
    pub conversation_id: String,
    pub expected_version: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentConversationRuntimeResetInput {
    pub conversation_id: String,
    pub expected_conversation_version: u64,
    pub client_idempotency_key: String,
    pub destructive_confirmed: bool,
}

/// Explicit recovery input for a stale DIRECT_MODEL runtime binding
/// (RUNTIME_BINDING_STALE). Releases the conversation-level binding so the
/// next turn re-admits against the current default runtime.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentConversationRuntimeRebindInput {
    pub conversation_id: String,
    pub expected_conversation_version: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentRetryTurnInput {
    pub conversation_id: String,
    pub source_turn_id: String,
    pub client_idempotency_key: String,
    pub expected_conversation_version: u64,
    pub requested_budget: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_capability_session_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentRegenerateTurnInput {
    pub conversation_id: String,
    pub source_assistant_message_id: String,
    pub client_idempotency_key: String,
    pub expected_conversation_version: u64,
    pub requested_budget: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentEditAndResendInput {
    pub conversation_id: String,
    pub source_user_message_id: String,
    pub revised_content: String,
    pub attachments: Option<Vec<AgentAttachmentRefInput>>,
    pub client_idempotency_key: String,
    pub expected_conversation_version: u64,
    pub requested_budget: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentSelectActiveBranchInput {
    pub conversation_id: String,
    pub active_branch_message_id: String,
    pub client_idempotency_key: String,
    pub expected_conversation_version: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTombstoneMessageInput {
    pub conversation_id: String,
    pub message_id: String,
    pub client_idempotency_key: String,
    pub expected_conversation_version: u64,
    pub destructive_confirmed: bool,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentThreadCreateInput {
    pub conversation_id: String,
    pub source_message_id: String,
    pub title: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentThreadListInput {
    pub conversation_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentThreadMessagesInput {
    pub thread_id: String,
    pub after_seq: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentGroupCreateInput {
    pub name: String,
    pub description: Option<String>,
    pub member_agent_ids: Option<Vec<String>>,
    pub orchestration_mode: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentGroupUpdateInput {
    pub id: String,
    pub name: Option<String>,
    pub description: Option<String>,
    pub member_agent_ids: Option<Vec<String>>,
    pub orchestration_mode: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentGroupDeleteInput {
    pub id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TopicCommentCreateInput {
    pub topic_key: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TopicCommentDeleteInput {
    pub topic_key: String,
    pub comment_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TopicCommentListInput {
    pub topic_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTaskCreateInput {
    pub title: String,
    pub description: Option<String>,
    pub agent_id: String,
    pub priority: Option<String>,
    pub topic_key: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTaskListInput {
    pub agent_id: Option<String>,
    /// Include soft-archived tasks (archive manager). Defaults to false.
    #[serde(default)]
    pub include_archived: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTaskStatusInput {
    pub id: String,
    pub status: String,
    pub result: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTaskDeleteInput {
    pub id: String,
}

/// Shared id-only input for the archive / restore soft-delete transitions.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTaskArchiveInput {
    pub id: String,
}

/// Input for the cross-agent unified work rail feed (D2-B).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct UnifiedWorkListInput {
    #[serde(default)]
    pub include_archived: Option<bool>,
    #[serde(default)]
    pub conversation_limit_per_agent: Option<i32>,
}

/// Input for the actor-scoped unified work rail manual order (L1 sync).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct RailOrderSetInput {
    #[serde(default)]
    pub task_keys: Vec<String>,
    #[serde(default)]
    pub agent_ids: Vec<String>,
    #[serde(default)]
    pub expected_revision: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTaskSubtaskAddInput {
    pub task_id: String,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTaskSubtaskCompleteInput {
    pub task_id: String,
    pub subtask_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentMessageTranslateInput {
    pub message_id: String,
    pub translation: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentCollaborationCreateInput {
    pub title: String,
    pub description: String,
    pub engine_type: i32,
    pub agent_ids: Vec<String>,
    pub judge_agent_id: Option<String>,
    pub workspace_id: Option<String>,
    pub budget_tokens: Option<f64>,
    pub budget_money: Option<f64>,
    pub budget_time_ms: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentCollaborationGetInput {
    pub task_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentCollaborationListInput {
    pub status: Option<i32>,
    pub page: Option<i32>,
    pub page_size: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentCollaborationListEventsInput {
    pub task_id: String,
    pub after_event_seq: Option<i64>,
    pub page_size: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentCollaborationSubscribeInput {
    pub stream_id: Option<String>,
    pub agent_id: String,
    pub task_id: Option<String>,
    pub after_event_seq: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentEventSubscribeInput {
    pub stream_id: Option<String>,
    #[serde(default)]
    pub agent_id: String,
    #[serde(default)]
    pub directory: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentEventCancelInput {
    pub stream_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentCollaborationCancelInput {
    pub stream_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentCollaborationCancelTaskInput {
    pub task_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentCollaborationResumeTaskInput {
    pub task_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentCollaborationSubmitNodeResultInput {
    pub task_id: String,
    pub node_id: String,
    pub result_summary: String,
    pub status: Option<String>,
    pub turn_id: Option<String>,
    pub lease_id: Option<String>,
    pub executor_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentCollaborationClaimExecutorInput {
    pub executor_id: String,
    pub lease_ttl_ms: Option<i64>,
    pub task_id: Option<String>,
    pub agent_id: Option<String>,
    pub node_id: Option<String>,
    pub capabilities: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentCollaborationHeartbeatLeaseInput {
    pub lease_id: String,
    pub executor_id: String,
    pub lease_ttl_ms: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentCollaborationReleaseLeaseInput {
    pub lease_id: String,
    pub executor_id: String,
    pub status: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentToolDecisionIntentInput {
    pub approval_id: String,
    pub tool_call_id: String,
    pub decision_id: String,
    #[serde(deserialize_with = "deserialize_tool_decision_revision")]
    pub expected_revision: u64,
    pub approved: bool,
    pub idempotency_key: String,
    #[serde(default)]
    pub answer: String,
    #[serde(default)]
    pub recovery: Option<AgentToolApprovalRecoveryIntentInput>,
    /// Remember scope for an allow decision; empty/ONCE are single-call.
    #[serde(default)]
    pub grant_scope: String,
}

fn deserialize_tool_decision_revision<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<u64, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Revision { Decimal(String), Number(u64) }
    match Revision::deserialize(deserializer)? {
        Revision::Decimal(value) => value.parse::<u64>()
            .ok().filter(|revision| revision.to_string() == value)
            .ok_or_else(|| serde::de::Error::custom("revision must be a canonical uint64")),
        Revision::Number(value) if value <= 9_007_199_254_740_991 => Ok(value),
        _ => Err(serde::de::Error::custom("numeric revision exceeds the safe transport range")),
    }
}

#[cfg(test)]
mod tool_decision_revision_tests {
    use super::AgentToolDecisionIntentInput;

    fn parse(revision: serde_json::Value) -> Result<AgentToolDecisionIntentInput, serde_json::Error> {
        serde_json::from_value(serde_json::json!({
            "approval_id": "original-approval", "tool_call_id": "original-call",
            "decision_id": "original-decision", "expected_revision": revision,
            "approved": true, "idempotency_key": "original-decision",
        }))
    }

    #[test]
    fn preserves_original_uint64_without_numeric_rounding() {
        assert_eq!(parse(serde_json::json!("18446744073709551615")).unwrap().expected_revision, u64::MAX);
        assert_eq!(parse(serde_json::json!("9007199254740993")).unwrap().expected_revision, 9_007_199_254_740_993);
        assert_eq!(parse(serde_json::json!(0)).unwrap().expected_revision, 0);
    }

    #[test]
    fn refuses_noncanonical_and_rounded_decision_revisions() {
        for value in [
            serde_json::json!(9_007_199_254_740_993_u64), serde_json::json!(-1),
            serde_json::json!(1.5), serde_json::json!("01"), serde_json::json!("+1"),
            serde_json::json!(" 1"), serde_json::json!("-1"), serde_json::json!("18446744073709551616"),
        ] {
            assert!(parse(value).is_err());
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentToolApprovalRecoveryIntentInput {
    pub conversation_id: String,
    pub turn_id: String,
    pub source_attempt_id: String,
    pub expected_conversation_version: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentWorkspaceInfoInput {
    pub agent_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentWorkspaceCleanInput {
    pub agent_id: String,
    pub scope: String,
    #[serde(default)]
    pub retention_days: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PreferencesSetInput {
    pub prefs: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExternalUrlInput {
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ContextSnapshotGetInput {
    pub slices: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ContextActionDispatchInput {
    pub action: String,
    pub payload: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShareSessionInput {
    pub session_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShareIdInput {
    pub share_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LogsTailInput {
    pub cursor: i64,
    pub limit: Option<u32>,
    pub max_bytes: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OAuthSimulateStartInput {
    pub create_bot: Option<bool>,
    pub app_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OAuthSessionInput {
    pub session_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OAuthCreateBotSessionInput {
    pub app_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConfigSectionInput {
    pub section: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConfigSectionSetInput {
    pub section: String,
    pub values: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConfigFieldResetInput {
    pub section: String,
    pub field: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderModelAddInput {
    pub provider_id: String,
    pub data: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderModelUpdateInput {
    pub provider_id: String,
    pub model_id: String,
    pub data: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderModelDeleteInput {
    pub provider_id: String,
    pub model_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderModelDiscoverInput {
    pub provider_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderModelToggleInput {
    pub provider_id: String,
    pub model_id: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FrontendLogInput {
    pub level: String,
    pub tag: String,
    pub message: String,
    pub data: Option<String>,
}

// --- Onboarding / Wizard contracts ---

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OnboardingSetInput {
    pub step: Option<String>,
    pub completed: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WizardStepInput {
    pub step: String,
    pub data: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WizardExecuteApiInput {
    pub action: String,
    pub params: Option<serde_json::Value>,
}

// --- Actor contracts ---

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActorSearchUsersInput {
    pub q: String,
    pub limit: Option<u32>,
}

// --- Friend Request contracts ---

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FriendRequestSendInput {
    pub receiver_ptid: String,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FriendRequestActionInput {
    pub request_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FriendRequestListInput {
    pub status: Option<i32>,
    pub limit: Option<u32>,
    pub offset: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FriendRequestDeleteInput {
    pub peer_ptid: String,
}

// --- Notification contracts ---

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotificationListInput {
    pub category: Option<i32>,
    pub status: Option<i32>,
    pub cursor: Option<String>,
    pub limit: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotificationMarkReadInput {
    pub notification_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotificationMarkAllReadInput {
    pub category: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotificationDeleteInput {
    pub notification_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotificationPreferencePatchInput {
    pub category: i32,
    pub enabled: bool,
    pub push_enabled: bool,
    pub sound_enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotificationPreferencesUpdateInput {
    pub updates: Vec<NotificationPreferencePatchInput>,
    pub observed_revision: u64,
}

// ===========================================================================
// Social (Moments) — Tauri command inputs
//
// All payloads here are POJOs deserialized from the JS-side `invoke()`
// call. The richer wire shapes (Audience selectors, Mention positions,
// reaction summaries) live on protobuf messages that the TS layer
// constructs and encodes BEFORE calling the BFF — this avoids
// duplicating the audience / mention discriminator logic in three
// places (TS / Rust / Go).
//
// `serde(default)` is used for optional fields so older clients keep
// working when the schema gains a non-required knob.
// ===========================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialCreateMomentInput {
    /// Encoded `CreatePostRequest` proto bytes. The TS layer composes the
    /// proto (oneof content + audience selector) and ships it as a single
    /// opaque blob; the BFF only forwards.
    pub payload: Vec<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialGetMomentInput {
    pub id: String,
    #[serde(default)]
    pub home_station: Option<String>,
}

impl SocialGetMomentInput {
    pub fn station_path(&self) -> Option<String> {
        if self.id.is_empty() || !self.id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
            return None;
        }
        match &self.home_station {
            None => Some(format!("/api/v1/social/moments/{}", self.id)),
            Some(home) if home.len() <= 255
                && home.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
                && home.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
                && self.id.bytes().all(|b| b.is_ascii_digit()) =>
                Some(format!("/api/v1/social/moments/by-ref/{home}/{}", self.id)),
            Some(_) => None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialDeleteMomentInput {
    pub id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialListByAuthorInput {
    pub author_ptid: String,
    #[serde(default)]
    pub cursor: Option<String>,
    #[serde(default)]
    pub limit: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialGetTimelineInput {
    /// One of "PUBLIC" / "HOME" / "USER" — string-typed because the
    /// station handler accepts the enum-name form on the query string.
    pub r#type: String,
    #[serde(default)]
    pub cursor: Option<String>,
    #[serde(default)]
    pub limit: Option<i32>,
    /// Optional sort knob — `"recent"` (default) or `"hot"`. Only the
    /// PUBLIC timeline honours `hot`; HOME / USER stay on recency.
    #[serde(default)]
    pub sort: Option<String>,
}

impl SocialGetTimelineInput {
    pub fn station_timeline_type(&self) -> Option<&'static str> {
        match self.r#type.as_str() {
            "PUBLIC" | "TIMELINE_PUBLIC" => Some("TIMELINE_PUBLIC"),
            "HOME" | "TIMELINE_HOME" => Some("TIMELINE_HOME"),
            "USER" | "TIMELINE_USER" => Some("TIMELINE_USER"),
            _ => None,
        }
    }
}

#[cfg(test)]
mod social_timeline_input_tests {
    use super::SocialGetTimelineInput;

    fn input(value: &str) -> SocialGetTimelineInput {
        SocialGetTimelineInput {
            r#type: value.to_string(),
            cursor: None,
            limit: None,
            sort: None,
        }
    }

    #[test]
    fn maps_client_timeline_names_to_canonical_proto_names() {
        assert_eq!(
            input("PUBLIC").station_timeline_type(),
            Some("TIMELINE_PUBLIC")
        );
        assert_eq!(input("HOME").station_timeline_type(), Some("TIMELINE_HOME"));
        assert_eq!(input("USER").station_timeline_type(), Some("TIMELINE_USER"));
    }

    #[test]
    fn rejects_unknown_timeline_names() {
        assert_eq!(input("public").station_timeline_type(), None);
        assert_eq!(input("").station_timeline_type(), None);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialSyncMomentsProjectionInput {
    #[serde(default)]
    pub home_cursor: Option<String>,
    #[serde(default)]
    pub public_cursor: Option<String>,
    #[serde(default)]
    pub limit: Option<i32>,
    #[serde(default)]
    pub public_sort: Option<i32>,
    #[serde(default)]
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialStationModerationUpsertInput {
    pub station_domain: String,
    #[serde(default)]
    pub station_peer_id: Option<String>,
    #[serde(default)]
    pub kind: Option<i32>,
    #[serde(default)]
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialStationModerationDeleteInput {
    #[serde(default)]
    pub station_domain: Option<String>,
    #[serde(default)]
    pub station_peer_id: Option<String>,
    #[serde(default)]
    pub kind: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialStationModerationListInput {
    #[serde(default)]
    pub kind: Option<i32>,
    #[serde(default)]
    pub cursor: Option<String>,
    #[serde(default)]
    pub limit: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialReactInput {
    pub post_id: String,
    /// `ReactionKind` enum value (1=LIKE, 2=LOVE, 3=LAUGH, 4=WOW, 5=SAD).
    /// 0 (`REACTION_UNSPECIFIED`) is rejected at the BFF.
    pub kind: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialUnreactInput {
    pub post_id: String,
    /// `0` clears all reactions by the viewer; otherwise removes only
    /// the specified kind.
    #[serde(default)]
    pub kind: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialGetCommentsInput {
    pub post_id: String,
    #[serde(default)]
    pub cursor: Option<String>,
    #[serde(default)]
    pub limit: Option<i32>,
    #[serde(default)]
    pub anchor_comment_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialCommentMentionInput {
    pub actor_ptid: String,
    pub offset: i32,
    pub length: i32,
    pub display: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialCreateCommentInput {
    pub post_id: String,
    pub content: String,
    /// Empty string ↔ top-level comment.
    #[serde(default)]
    pub reply_to_comment_id: Option<String>,
    /// Position-aware human-actor mentions (UTF-16 offsets). The
    /// Station validates ranges, display text, and actor resolution.
    #[serde(default)]
    pub typed_mentions: Vec<SocialCommentMentionInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialDeleteCommentInput {
    pub comment_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialFollowInput {
    pub target_actor_ptid: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialGetFollowersInput {
    /// `None` ↔ "for the calling actor".
    #[serde(default)]
    pub actor_ptid: Option<String>,
    #[serde(default)]
    pub cursor: Option<String>,
    #[serde(default)]
    pub limit: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialGetFollowingInput {
    #[serde(default)]
    pub actor_ptid: Option<String>,
    #[serde(default)]
    pub cursor: Option<String>,
    #[serde(default)]
    pub limit: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialGetRelationshipInput {
    pub target_actor_ptid: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialRelationshipMutationInput {
    pub target_actor_ptid: String,
    pub target_home_station_peer_id: String,
    #[serde(deserialize_with = "deserialize_relationship_revision")]
    pub observed_revision: i64,
}

fn deserialize_relationship_revision<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<i64, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Revision { Decimal(String), Number(i64) }
    match Revision::deserialize(deserializer)? {
        Revision::Decimal(value) => value.parse::<i64>()
            .ok().filter(|revision| *revision >= 0 && revision.to_string() == value)
            .ok_or_else(|| serde::de::Error::custom("revision must be a canonical nonnegative int64")),
        Revision::Number(value) if (0..=9_007_199_254_740_991).contains(&value) => Ok(value),
        _ => Err(serde::de::Error::custom("numeric revision exceeds the safe transport range")),
    }
}

#[cfg(test)]
mod social_relationship_input_tests {
    use super::SocialRelationshipMutationInput;

    fn parse(revision: serde_json::Value) -> Result<SocialRelationshipMutationInput, serde_json::Error> {
        serde_json::from_value(serde_json::json!({
            "target_actor_ptid": "ptid:bob",
            "target_home_station_peer_id": "home-bob",
            "observed_revision": revision,
        }))
    }

    #[test]
    fn preserves_full_int64_decimal_revisions() {
        assert_eq!(parse(serde_json::json!("9223372036854775807")).unwrap().observed_revision, i64::MAX);
        assert_eq!(parse(serde_json::json!(0)).unwrap().observed_revision, 0);
        assert_eq!(parse(serde_json::json!("9007199254740993")).unwrap().observed_revision, 9_007_199_254_740_993);
    }

    #[test]
    fn rejects_noncanonical_or_unsafe_revision_inputs() {
        for revision in [
            serde_json::json!(9_007_199_254_740_993_i64), serde_json::json!(-1),
            serde_json::json!(0.5), serde_json::json!("01"), serde_json::json!("+1"),
            serde_json::json!(" 1"), serde_json::json!("-1"), serde_json::json!("9223372036854775808"),
        ] {
            assert!(parse(revision).is_err());
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialCircleCreateInput {
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub member_ptids: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialCircleRenameInput {
    pub circle_id: String,
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialCircleDeleteInput {
    pub circle_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialCircleAddMembersInput {
    pub circle_id: String,
    pub member_ptids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialCircleRemoveMembersInput {
    pub circle_id: String,
    pub member_ptids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialCircleListInput {
    #[serde(default)]
    pub cursor: Option<String>,
    #[serde(default)]
    pub limit: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialListBlockedActorsInput {
    #[serde(default)]
    pub cursor: Option<String>,
    #[serde(default)]
    pub limit: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialCircleListMembersInput {
    pub circle_id: String,
    #[serde(default)]
    pub cursor: Option<String>,
    #[serde(default)]
    pub limit: Option<i32>,
}

// Read-only Federation context and discovery inputs.

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FederationResolveInput {
    pub federation_id: String,
    pub handle: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FederationCatalogSearchInput {
    pub federation_id: String,
    pub prefix: String,
    #[serde(default)]
    pub station_id: Option<String>,
    #[serde(default)]
    pub page_size: Option<u32>,
}
