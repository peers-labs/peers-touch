use crate::contracts::{
    McpCreateInput, McpExecuteToolInput, McpNameInput, McpToggleInput, McpUpdateInput, StubPayload,
};
use crate::domain::storage::database::{DatabaseOpenSpec, EncryptionLevel};
use crate::error::{AppResult, ErrorCode};
use crate::infrastructure::storage;
use crate::infrastructure::storage::key_provider::PlatformKeyProvider;
use crate::model::agent::{
    DeleteMcpServerRequest, DeleteMcpServerResponse, GetMcpServerRequest, GetMcpServerResponse,
    ListMcpServersRequest, ListMcpServersResponse, McpServer, McpServerSecrets, McpServerStatus,
    McpToolDescriptor, McpTransport, RefreshMcpServerRequest, RefreshMcpServerResponse,
    ToolExecutionOwner, UpsertMcpServerRequest, UpsertMcpServerResponse,
};
use reqwest::Method;
use rusqlite::{params, OptionalExtension, TransactionBehavior};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use crate::application::tools::shell_process::ExecutionControl;

mod contents;
mod http;
mod station_projection;
mod stdio;
use contents::normalize_tool_contents;
use http::{execute_http_like_tool, probe_http_like_server};
use stdio::{execute_stdio_tool, probe_stdio_server};
pub use station_projection::*;

const MCP_PROTOCOL_VERSION: &str = "2024-11-05";
const MCP_TEST_TIMEOUT: Duration = Duration::from_secs(8);
const MCP_RESERVED_ENV_PREFIX: &str = "PEERS_TOUCH_";
const MCP_MAX_FRAME_BYTES: usize = 8 * 1024 * 1024;
const MCP_MAX_HTTP_RESPONSE_BYTES: u64 = 8 * 1024 * 1024;
const MCP_STORE_SCHEMA_VERSION: i32 = 1;
const MCP_CONFIG_REVISION_KEY: &str = "configRevision";
const MCP_SERVER_LIST_PATH: &str = "/sub-agent/agent/mcp/server/list";
const MCP_SERVER_GET_PATH: &str = "/sub-agent/agent/mcp/server/get";
const MCP_SERVER_UPSERT_PATH: &str = "/sub-agent/agent/mcp/server/upsert";
const MCP_SERVER_REFRESH_PATH: &str = "/sub-agent/agent/mcp/server/refresh";
const MCP_SERVER_DELETE_PATH: &str = "/sub-agent/agent/mcp/server/delete";

#[derive(Clone, Default)]
struct McpToolExecutionPolicy {
    workspace_root: Option<PathBuf>,
    allowed_roots: Vec<PathBuf>,
}

#[derive(Clone)]
struct McpServerRecord {
    name: String,
    data: Value,
    enabled: bool,
}

struct McpStore {
    actor_ptid: String,
    servers: Vec<McpServerRecord>,
}

#[derive(Clone)]
struct McpServerSnapshot {
    index: Option<usize>,
    record: Option<McpServerRecord>,
}

impl McpStore {
    fn load(actor_ptid: &str) -> Result<Self, String> {
        let actor_ptid = require_actor_ptid(actor_ptid)?;
        let connection = mcp_store_connection(&actor_ptid)?;
        let content = connection
            .query_row(
                "SELECT payload FROM mcp_store_state WHERE singleton = 1",
                [],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|error| format!("read encrypted MCP store: {error}"))?;
        let raw_servers = match content {
            Some(content) => serde_json::from_str::<Vec<Value>>(&content)
                .map_err(|error| format!("parse encrypted MCP store: {error}"))?,
            None => migrate_legacy_store(&connection)?,
        };
        let mut servers = raw_servers
            .into_iter()
            .map(record_from_value)
            .collect::<Result<Vec<_>, _>>()?;
        let runtime_epoch = mcp_runtime_epoch();
        let mut changed = false;
        for server in &mut servers {
            let Some(data) = server.data.as_object_mut() else {
                continue;
            };
            if data.get("status").and_then(Value::as_str) == Some("connected")
                && data.get("runtimeEpoch").and_then(Value::as_str) != Some(runtime_epoch)
            {
                data.insert("status".to_string(), json!("disconnected"));
                data.insert("lastError".to_string(), json!("MCP_RUNTIME_RESTARTED"));
                changed = true;
            }
        }
        let store = Self {
            actor_ptid,
            servers,
        };
        if changed {
            persist_store(&store)?;
        }
        Ok(store)
    }
}

static MCP_STORE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static MCP_RUNTIME_EPOCH: OnceLock<String> = OnceLock::new();
static MCP_PROJECTION_EPOCH: AtomicU64 = AtomicU64::new(1);
fn mcp_store_lock() -> &'static Mutex<()> {
    MCP_STORE_LOCK.get_or_init(|| Mutex::new(()))
}

fn mcp_runtime_epoch() -> &'static str {
    MCP_RUNTIME_EPOCH
        .get_or_init(|| format!("mcp-runtime-{}", ulid::Ulid::new()))
        .as_str()
}

fn success_payload(command: &str, data: serde_json::Value) -> AppResult<StubPayload> {
    AppResult::success(StubPayload {
        command: command.to_string(),
        status: data.to_string(),
    })
}

fn invalid_argument(message: &str) -> AppResult<StubPayload> {
    AppResult::fail(ErrorCode::InvalidArgument, message, None)
}

fn store_lock_error(e: impl std::fmt::Display) -> AppResult<StubPayload> {
    tracing::error!(error = %e, "Failed to acquire MCP store lock");
    AppResult::fail(
        ErrorCode::InternalError,
        format!("Failed to access MCP store: {}", e),
        None,
    )
}

fn require_actor_ptid(actor_ptid: &str) -> Result<String, String> {
    let actor_ptid = actor_ptid.trim();
    if !actor_ptid.starts_with("ptid:") {
        return Err("MCP store requires an authenticated actor PTID".to_string());
    }
    Ok(actor_ptid.to_string())
}

fn mcp_store_spec(actor_ptid: &str) -> Result<DatabaseOpenSpec, String> {
    let actor_ptid = require_actor_ptid(actor_ptid)?;
    let app_name = std::env::var("PT_PROFILE")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "desktop".to_string());
    Ok(DatabaseOpenSpec {
        app_name: app_name.clone(),
        domain: "agent-mcp".to_string(),
        profile: "main".to_string(),
        user_scope: actor_ptid.clone(),
        encryption_level: EncryptionLevel::L2,
        key_ref: format!("agent-mcp/{app_name}/{}", scope_hash(&actor_ptid)),
        schema_version: MCP_STORE_SCHEMA_VERSION,
    })
}

fn mcp_store_connection(actor_ptid: &str) -> Result<rusqlite::Connection, String> {
    let spec = mcp_store_spec(actor_ptid)?;
    let connection = storage::open_database(&spec, PlatformKeyProvider::shared())
        .map_err(|error| format!("open encrypted MCP store: {error}"))?;
    connection
        .execute_batch(
            "CREATE TABLE IF NOT EXISTS mcp_store_state (
                singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
                payload TEXT NOT NULL,
                updated_at_ms INTEGER NOT NULL
             );",
        )
        .map_err(|error| format!("initialize encrypted MCP store: {error}"))?;
    Ok(connection)
}

fn legacy_mcp_store_path() -> Result<PathBuf, String> {
    let dir = storage::app_file_path(
        "desktop",
        crate::infrastructure::storage::StorageKind::Data,
        &["mcp"],
    )
    .map_err(|error| format!("resolve legacy MCP store directory: {error:?}"))?;
    Ok(dir.join("servers.json"))
}

fn migrate_legacy_store(connection: &rusqlite::Connection) -> Result<Vec<Value>, String> {
    let path = legacy_mcp_store_path()?;
    let values = match fs::read_to_string(&path) {
        Ok(content) => serde_json::from_str::<Vec<Value>>(&content)
            .map_err(|error| format!("parse legacy MCP store: {error}"))?,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        Err(error) => return Err(format!("read legacy MCP store: {error}")),
    };
    if values.is_empty() {
        return Ok(values);
    }
    let values = values
        .into_iter()
        .map(record_from_value)
        .collect::<Result<Vec<_>, _>>()?
        .into_iter()
        .map(|record| record.data)
        .collect::<Vec<_>>();
    let payload = serde_json::to_string(&values)
        .map_err(|error| format!("serialize legacy MCP store migration: {error}"))?;
    connection
        .execute(
            "INSERT INTO mcp_store_state(singleton, payload, updated_at_ms)
             VALUES(1, ?1, ?2)
             ON CONFLICT(singleton) DO UPDATE
             SET payload = excluded.payload, updated_at_ms = excluded.updated_at_ms",
            params![payload, now_unix_ms()],
        )
        .map_err(|error| format!("commit legacy MCP store migration: {error}"))?;
    fs::remove_file(&path).map_err(|error| format!("remove legacy MCP store: {error}"))?;
    Ok(values)
}

fn persist_store(store: &McpStore) -> Result<(), String> {
    let values = store
        .servers
        .iter()
        .map(|item| {
            let mut data = item.data.clone();
            if let Some(obj) = data.as_object_mut() {
                obj.insert("name".to_string(), json!(item.name));
                obj.insert("enabled".to_string(), json!(item.enabled));
            }
            data
        })
        .collect::<Vec<_>>();
    let content = serde_json::to_string(&values)
        .map_err(|error| format!("failed to serialize MCP store: {error}"))?;
    let mut connection = mcp_store_connection(&store.actor_ptid)?;
    let transaction = connection
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|error| format!("begin encrypted MCP store transaction: {error}"))?;
    transaction
        .execute(
            "INSERT INTO mcp_store_state(singleton, payload, updated_at_ms)
             VALUES(1, ?1, ?2)
             ON CONFLICT(singleton) DO UPDATE
             SET payload = excluded.payload, updated_at_ms = excluded.updated_at_ms",
            params![content, now_unix_ms()],
        )
        .map_err(|error| format!("write encrypted MCP store: {error}"))?;
    transaction
        .commit()
        .map_err(|error| format!("commit encrypted MCP store: {error}"))?;
    MCP_PROJECTION_EPOCH.fetch_add(1, Ordering::SeqCst);
    Ok(())
}

pub(crate) fn mcp_projection_epoch() -> u64 {
    MCP_PROJECTION_EPOCH.load(Ordering::SeqCst)
}

fn persist_error(error: impl std::fmt::Display) -> AppResult<StubPayload> {
    tracing::error!(error = %error, "Failed to persist MCP store");
    AppResult::fail(
        ErrorCode::InternalError,
        format!("Failed to persist MCP store: {error}"),
        None,
    )
}

fn snapshot_server(actor_ptid: &str, server_name: &str) -> Result<McpServerSnapshot, String> {
    let _lock = mcp_store_lock()
        .lock()
        .map_err(|error| format!("lock encrypted MCP store: {error}"))?;
    let store = McpStore::load(actor_ptid)?;
    let index = store
        .servers
        .iter()
        .position(|server| server.name == server_name);
    Ok(McpServerSnapshot {
        index,
        record: index.map(|index| store.servers[index].clone()),
    })
}

fn record_from_value(mut data: Value) -> Result<McpServerRecord, String> {
    normalize_mcp_value(&mut data)?;
    let name = data
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    if name.is_empty() {
        return Err("name is required".to_string());
    }
    let enabled = data.get("enabled").and_then(Value::as_bool).unwrap_or(true);
    Ok(McpServerRecord {
        name,
        data,
        enabled,
    })
}

fn load_store(actor_ptid: &str) -> Result<McpStore, AppResult<StubPayload>> {
    McpStore::load(actor_ptid).map_err(store_lock_error)
}

fn normalize_mcp_value(data: &mut Value) -> Result<(), String> {
    let obj = data
        .as_object_mut()
        .ok_or_else(|| "MCP server data must be an object".to_string())?;
    let now = now_rfc3339();
    let transport = obj
        .get("type")
        .or_else(|| obj.get("transport"))
        .and_then(Value::as_str)
        .unwrap_or("stdio")
        .trim()
        .to_ascii_lowercase();
    if !matches!(transport.as_str(), "stdio" | "http" | "sse") {
        return Err("MCP transport must be stdio, http, or sse".to_string());
    }
    obj.insert("type".to_string(), json!(transport));
    obj.entry("serverId".to_string())
        .or_insert_with(|| json!(""));
    obj.entry("executionOwner".to_string())
        .or_insert_with(|| json!("client"));
    obj.entry("title".to_string()).or_insert_with(|| json!(""));
    obj.entry("description".to_string())
        .or_insert_with(|| json!(""));
    obj.entry("version".to_string())
        .or_insert_with(|| json!(""));
    obj.entry("command".to_string())
        .or_insert_with(|| json!(""));
    obj.entry("args".to_string()).or_insert_with(|| json!([]));
    obj.entry("env".to_string()).or_insert_with(|| json!({}));
    obj.entry("url".to_string()).or_insert_with(|| json!(""));
    obj.entry("headers".to_string())
        .or_insert_with(|| json!({}));
    obj.entry("authType".to_string())
        .or_insert_with(|| json!(""));
    obj.entry("authToken".to_string())
        .or_insert_with(|| json!(""));
    obj.entry("authAccessToken".to_string())
        .or_insert_with(|| json!(""));
    obj.entry("configSchema".to_string())
        .or_insert_with(|| json!({}));
    obj.entry("settings".to_string())
        .or_insert_with(|| json!({}));
    obj.entry("metaAvatar".to_string())
        .or_insert_with(|| json!(""));
    obj.entry("metaTags".to_string())
        .or_insert_with(|| json!([]));
    obj.entry("source".to_string())
        .or_insert_with(|| json!("user"));
    obj.entry("homepage".to_string())
        .or_insert_with(|| json!(""));
    obj.entry("repository".to_string())
        .or_insert_with(|| json!(""));
    obj.entry("enabled".to_string())
        .or_insert_with(|| json!(true));
    obj.entry("status".to_string())
        .or_insert_with(|| json!("unknown"));
    obj.entry("lastTestedAt".to_string())
        .or_insert_with(|| json!(""));
    obj.entry("lastError".to_string())
        .or_insert_with(|| json!(""));
    obj.entry("tools".to_string()).or_insert_with(|| json!([]));
    obj.entry("runtimeEpoch".to_string())
        .or_insert_with(|| json!(""));
    obj.entry(MCP_CONFIG_REVISION_KEY.to_string())
        .or_insert_with(|| json!(1));
    obj.entry("createdAt".to_string())
        .or_insert_with(|| json!(now.clone()));
    obj.insert("updatedAt".to_string(), json!(now));
    Ok(())
}

fn now_rfc3339() -> String {
    let unix = now_unix_ms() / 1_000;
    let dt =
        time::OffsetDateTime::from_unix_timestamp(unix).unwrap_or(time::OffsetDateTime::UNIX_EPOCH);
    dt.format(&time::format_description::well_known::Rfc3339)
        .unwrap_or_else(|_| "1970-01-01T00:00:00Z".to_string())
}

fn now_unix_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_else(|_| Duration::from_secs(0))
        .as_millis()
        .min(i64::MAX as u128) as i64
}

fn scope_hash(value: &str) -> String {
    use sha2::{Digest, Sha256};
    hex::encode(Sha256::digest(value.as_bytes()))
}

fn value_string(data: &Value, key: &str) -> String {
    data.get(key)
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string()
}

fn value_string_array(data: &Value, key: &str) -> Vec<String> {
    data.get(key)
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default()
}

fn value_string_map(data: &Value, key: &str) -> Vec<(String, String)> {
    data.get(key)
        .and_then(Value::as_object)
        .map(|map| {
            map.iter()
                .filter_map(|(key, value)| {
                    value.as_str().map(|value| (key.clone(), value.to_string()))
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default()
}

fn validate_stdio_execution_policy(
    command: &str,
    args: &[String],
    env: &[(String, String)],
) -> Result<(), String> {
    let command = command.trim();
    if command.is_empty() {
        return Err("stdio MCP command is required".to_string());
    }
    reject_control_chars("stdio MCP command", command)?;
    let executable = std::path::Path::new(command)
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or(command)
        .to_ascii_lowercase();
    if matches!(
        executable.as_str(),
        "sh" | "bash" | "zsh" | "fish" | "cmd" | "powershell" | "pwsh"
    ) {
        return Err("stdio MCP command must not execute through a shell".to_string());
    }
    for arg in args {
        reject_control_chars("stdio MCP argument", arg)?;
    }
    for (key, value) in env {
        if key.trim().is_empty() {
            return Err("stdio MCP env key must not be empty".to_string());
        }
        reject_control_chars("stdio MCP env key", key)?;
        reject_control_chars("stdio MCP env value", value)?;
        if key.contains('=') {
            return Err("stdio MCP env key must not contain '='".to_string());
        }
        if key
            .to_ascii_uppercase()
            .starts_with(MCP_RESERVED_ENV_PREFIX)
        {
            return Err(format!(
                "stdio MCP env key must not override reserved {MCP_RESERVED_ENV_PREFIX} variables"
            ));
        }
    }
    Ok(())
}

fn validate_http_execution_policy(
    url: &str,
    headers: &[(String, String)],
) -> Result<reqwest::Url, String> {
    let parsed = reqwest::Url::parse(url).map_err(|error| format!("invalid MCP URL: {error}"))?;
    if parsed.username() != "" || parsed.password().is_some() {
        return Err("MCP URL must not embed credentials".to_string());
    }
    let scheme = parsed.scheme();
    let host = parsed
        .host_str()
        .ok_or_else(|| "MCP URL must include a host".to_string())?;
    let is_loopback = is_loopback_host(host);
    match scheme {
        "https" => {}
        "http" if is_loopback => {}
        "http" => return Err("HTTP MCP transport only allows http for loopback hosts".to_string()),
        _ => return Err("MCP URL scheme must be https or loopback http".to_string()),
    }
    if is_blocked_literal_ip(host) && !is_loopback {
        return Err("MCP URL must not target private, link-local, or metadata IPs".to_string());
    }
    for (key, value) in headers {
        if key.trim().is_empty() {
            return Err("MCP header name must not be empty".to_string());
        }
        reject_control_chars("MCP header name", key)?;
        reject_control_chars("MCP header value", value)?;
    }
    Ok(parsed)
}

fn reject_control_chars(label: &str, value: &str) -> Result<(), String> {
    if value
        .chars()
        .any(|ch| ch == '\0' || ch == '\n' || ch == '\r')
    {
        return Err(format!("{label} must not contain control characters"));
    }
    Ok(())
}

fn is_loopback_host(host: &str) -> bool {
    if host.eq_ignore_ascii_case("localhost") {
        return true;
    }
    host.parse::<IpAddr>()
        .map(|ip| ip.is_loopback())
        .unwrap_or(false)
}

fn is_blocked_literal_ip(host: &str) -> bool {
    let Ok(ip) = host.parse::<IpAddr>() else {
        return false;
    };
    match ip {
        IpAddr::V4(ip) => {
            let octets = ip.octets();
            ip.is_private()
                || ip.is_link_local()
                || ip.is_broadcast()
                || ip.is_unspecified()
                || matches!(
                    octets,
                    [192, 0, 2, _] | [198, 51, 100, _] | [203, 0, 113, _]
                )
                || octets == [169, 254, 169, 254]
        }
        IpAddr::V6(ip) => {
            let segments = ip.segments();
            ip.is_unspecified()
                || ip.is_unique_local()
                || ip.is_unicast_link_local()
                || (segments[0] == 0x2001 && segments[1] == 0x0db8)
        }
    }
}

pub(crate) fn mcp_client_capability_contracts(
    actor_ptid: &str,
) -> Result<Vec<(String, String)>, String> {
    let _lock = mcp_store_lock()
        .lock()
        .map_err(|error| format!("failed to access MCP store: {error}"))?;
    let store = McpStore::load(actor_ptid)?;
    let mut contracts = Vec::new();
    for server in store
        .servers
        .iter()
        .filter(|server| server.enabled && value_string(&server.data, "executionOwner") == "client")
    {
        let tools = server
            .data
            .get("tools")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        for tool in tools {
            let capability_id = tool
                .get("capabilityId")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .trim();
            let capability_version = tool
                .get("capabilityVersion")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .trim();
            if capability_id.is_empty() || capability_version.is_empty() {
                continue;
            }
            contracts.push((capability_id.to_string(), capability_version.to_string()));
        }
    }
    contracts.sort();
    contracts.dedup();
    Ok(contracts)
}

pub(crate) fn mcp_execute_tool(
    actor_ptid: &str, input: McpExecuteToolInput, control: Arc<ExecutionControl>,
) -> AppResult<StubPayload> {
    let server_name = input.server_name.trim();
    let tool_name = input.tool_name.trim();
    if server_name.is_empty() {
        return invalid_argument("server_name is required");
    }
    if tool_name.is_empty() {
        return invalid_argument("tool_name is required");
    }
    let record = {
        let _lock = match mcp_store_lock().lock() {
            Ok(lock) => lock,
            Err(error) => return store_lock_error(error),
        };
        let store = match load_store(actor_ptid) {
            Ok(store) => store,
            Err(error) => return error,
        };
        let Some(item) = store.servers.iter().find(|item| item.name == server_name) else {
            return AppResult::fail(ErrorCode::NotFound, "MCP server not found", None);
        };
        if !item.enabled {
            return AppResult::fail(ErrorCode::InvalidArgument, "MCP server is disabled", None);
        }
        item.clone()
    };
    let started_at = SystemTime::now();
    let arguments = input.arguments.unwrap_or_else(|| json!({}));
    let policy = match mcp_execution_policy(
        input.workspace_root.as_deref(),
        input.allowed_roots.as_deref(),
    ) {
        Ok(policy) => policy,
        Err(error) => return invalid_argument(&error),
    };
    let result = validate_tool_arguments_policy(&arguments, &policy)
        .and_then(|_| execute_tool_on_server(&record.data, tool_name, arguments.clone(), &policy, Some(control.clone())))
        .and_then(|output| normalize_tool_contents(output, &control));
    let duration_ms = started_at
        .elapsed()
        .unwrap_or_else(|_| Duration::from_millis(0))
        .as_millis() as u64;
    match result {
        Ok(output) => {
            let is_error = output.get("isError").and_then(Value::as_bool).unwrap_or(false);
            let error = is_error.then(|| output.pointer("/contents/items").and_then(Value::as_array)
                    .map(|items| items.iter().filter_map(|item| item.get("text").and_then(Value::as_str))
                        .collect::<Vec<_>>().join("\n")).filter(|text| !text.trim().is_empty())
                    .unwrap_or_else(|| "MCP tool returned an error".into()));
            success_payload(
            "mcp_execute_tool",
            json!({
                "ok": !is_error,
                "error": error,
                "serverName": server_name,
                "toolName": tool_name,
                "callId": input.call_id.unwrap_or_default(),
                "arguments": arguments,
                "durationMs": duration_ms,
                "output": output,
                "audit": {
                    "source": "mcp",
                    "serverName": server_name,
                    "toolName": tool_name,
                    "transport": value_string(&record.data, "type"),
                    "workspaceRoot": policy.workspace_root.as_ref().map(|path| path.display().to_string()).unwrap_or_default(),
                    "allowedRootCount": policy.allowed_roots.len(),
                    "policyDecision": "allow",
                    "executedAt": now_rfc3339()
                }
            }),
        )},
        Err(error) => success_payload(
            "mcp_execute_tool",
            json!({
                "ok": false,
                "serverName": server_name,
                "toolName": tool_name,
                "callId": input.call_id.unwrap_or_default(),
                "arguments": arguments,
                "durationMs": duration_ms,
                "error": error,
                "audit": {
                    "source": "mcp",
                    "serverName": server_name,
                    "toolName": tool_name,
                    "transport": value_string(&record.data, "type"),
                    "workspaceRoot": policy.workspace_root.as_ref().map(|path| path.display().to_string()).unwrap_or_default(),
                    "allowedRootCount": policy.allowed_roots.len(),
                    "policyDecision": "deny",
                    "executedAt": now_rfc3339()
                }
            }),
        ),
    }
}

pub(crate) fn mcp_execute_capability(
    actor_ptid: &str,
    capability_id: &str,
    arguments: Value,
    call_id: Option<String>,
    workspace_root: Option<String>,
    allowed_roots: Option<Vec<String>>,
    control: Arc<ExecutionControl>,
) -> AppResult<StubPayload> {
    let resolved = {
        let _lock = match mcp_store_lock().lock() {
            Ok(lock) => lock,
            Err(error) => return store_lock_error(error),
        };
        let store = match load_store(actor_ptid) {
            Ok(store) => store,
            Err(error) => return error,
        };
        store
            .servers
            .iter()
            .filter(|server| {
                server.enabled && value_string(&server.data, "executionOwner") == "client"
            })
            .find_map(|server| {
                server
                    .data
                    .get("tools")
                    .and_then(Value::as_array)
                    .and_then(|tools| {
                        tools.iter().find_map(|tool| {
                            (tool.get("capabilityId").and_then(Value::as_str)
                                == Some(capability_id))
                            .then(|| {
                                (
                                    server.name.clone(),
                                    tool.get("name")
                                        .and_then(Value::as_str)
                                        .unwrap_or_default()
                                        .to_string(),
                                )
                            })
                        })
                    })
            })
    };
    let Some((server_name, tool_name)) = resolved else {
        return AppResult::fail(
            ErrorCode::NotFound,
            "CLIENT_CAPABILITY_MCP_TOOL_NOT_FOUND",
            None,
        );
    };
    mcp_execute_tool(
        actor_ptid,
        McpExecuteToolInput {
            server_name,
            tool_name,
            arguments: Some(arguments),
            call_id,
            workspace_root,
            allowed_roots,
        },
        control,
    )
}

fn validate_server_configuration(data: &Value) -> Result<(), String> {
    match value_string(data, "type").as_str() {
        "stdio" => validate_stdio_execution_policy(
            &value_string(data, "command"),
            &value_string_array(data, "args"),
            &value_string_map(data, "env"),
        ),
        "http" | "sse" => validate_http_execution_policy(
            &value_string(data, "url"),
            &value_string_map(data, "headers"),
        )
        .map(|_| ()),
        other => Err(format!("unsupported MCP transport: {other}")),
    }
}

fn redact_mcp_error(error: &str, data: &Value) -> String {
    let mut redacted = error.to_string();
    for key in ["env", "headers"] {
        for (_, value) in value_string_map(data, key) {
            if !value.is_empty() {
                redacted = redacted.replace(&value, "[REDACTED]");
            }
        }
    }
    for key in ["authToken", "authAccessToken"] {
        let value = value_string(data, key);
        if !value.is_empty() {
            redacted = redacted.replace(&value, "[REDACTED]");
        }
    }
    redacted
}

fn probe_server(data: &Value) -> Result<Vec<McpToolDescriptor>, String> {
    match value_string(data, "type").as_str() {
        "stdio" => probe_stdio_server(data),
        "http" => probe_http_like_server(data, false),
        "sse" => probe_http_like_server(data, true),
        other => Err(format!("unsupported MCP transport: {other}")),
    }
}

fn tool_call_request(id: i64, tool_name: &str, arguments: Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": "tools/call",
        "params": {
            "name": tool_name,
            "arguments": arguments
        }
    })
}

fn initialize_request(id: i64) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": "initialize",
        "params": {
            "protocolVersion": MCP_PROTOCOL_VERSION,
            "capabilities": {},
            "clientInfo": {
                "name": "peers-touch-desktop",
                "version": "0.1.0"
            }
        }
    })
}

fn initialized_notification() -> Value {
    json!({
        "jsonrpc": "2.0",
        "method": "notifications/initialized",
        "params": {}
    })
}

fn tools_list_request(id: i64) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": "tools/list",
        "params": {}
    })
}

fn extract_tools(response: &Value) -> Result<Vec<McpToolDescriptor>, String> {
    if let Some(error) = response.get("error") {
        return Err(format!("MCP server returned error: {error}"));
    }
    let tools = response
        .get("result")
        .and_then(|result| result.get("tools"))
        .and_then(Value::as_array)
        .ok_or_else(|| "MCP tools/list response did not include result.tools".to_string())?;
    Ok(tools
        .iter()
        .filter_map(|tool| {
            let name = tool.get("name").and_then(Value::as_str)?.trim();
            if name.is_empty() {
                return None;
            }
            let input_schema = tool
                .get("inputSchema")
                .cloned()
                .unwrap_or_else(|| json!({"type": "object", "properties": {}}));
            Some(McpToolDescriptor {
                tool_name: name.to_string(),
                description: tool
                    .get("description")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .trim()
                    .to_string(),
                input_schema_json: serde_json::to_string(&input_schema)
                    .unwrap_or_else(|_| r#"{"type":"object","properties":{}}"#.to_string()),
                ..Default::default()
            })
        })
        .collect())
}

fn mcp_execution_policy(
    workspace_root: Option<&str>,
    allowed_roots: Option<&[String]>,
) -> Result<McpToolExecutionPolicy, String> {
    let Some(raw_workspace_root) = workspace_root
        .map(str::trim)
        .filter(|value| !value.is_empty())
    else {
        return Ok(McpToolExecutionPolicy::default());
    };
    let workspace_root = canonicalize_policy_root(raw_workspace_root, "workspace_root")?;
    let mut roots = vec![workspace_root.clone()];
    for raw_root in allowed_roots.into_iter().flatten() {
        let raw_root = raw_root.trim();
        if raw_root.is_empty() {
            continue;
        }
        let root = canonicalize_policy_root(raw_root, "allowed_roots")?;
        if !roots.iter().any(|existing| existing == &root) {
            roots.push(root);
        }
    }
    Ok(McpToolExecutionPolicy {
        workspace_root: Some(workspace_root),
        allowed_roots: roots,
    })
}

fn canonicalize_policy_root(raw_path: &str, label: &str) -> Result<PathBuf, String> {
    reject_control_chars(label, raw_path)?;
    let path = Path::new(raw_path);
    if !path.is_absolute() {
        return Err(format!("{label} must be an absolute path"));
    }
    path.canonicalize()
        .map_err(|error| format!("failed to canonicalize {label}: {error}"))
}

fn validate_tool_arguments_policy(
    value: &Value,
    policy: &McpToolExecutionPolicy,
) -> Result<(), String> {
    let Some(workspace_root) = &policy.workspace_root else {
        return Ok(());
    };
    match value {
        Value::String(raw) => validate_potential_path_argument(raw, workspace_root, policy),
        Value::Array(items) => {
            for item in items {
                validate_tool_arguments_policy(item, policy)?;
            }
            Ok(())
        }
        Value::Object(map) => {
            for item in map.values() {
                validate_tool_arguments_policy(item, policy)?;
            }
            Ok(())
        }
        _ => Ok(()),
    }
}

fn validate_potential_path_argument(
    raw_value: &str,
    workspace_root: &Path,
    policy: &McpToolExecutionPolicy,
) -> Result<(), String> {
    let value = raw_value.trim();
    if value.is_empty() || value.contains("://") || value.starts_with("i18n:") {
        return Ok(());
    }
    let candidate = Path::new(value);
    let looks_path_like = candidate.is_absolute()
        || value.starts_with("./")
        || value.starts_with("../")
        || value.contains('/')
        || value.contains('\\');
    if !looks_path_like {
        return Ok(());
    }
    let joined = if candidate.is_absolute() {
        candidate.to_path_buf()
    } else {
        workspace_root.join(candidate)
    };
    let resolved = canonicalize_existing_or_parent(&joined)?;
    if policy
        .allowed_roots
        .iter()
        .any(|root| resolved.starts_with(root))
    {
        return Ok(());
    }
    Err(format!(
        "MCP tool argument path is outside allowed roots: {}",
        joined.display()
    ))
}

fn canonicalize_existing_or_parent(path: &Path) -> Result<PathBuf, String> {
    if path.exists() {
        return path
            .canonicalize()
            .map_err(|error| format!("failed to canonicalize MCP argument path: {error}"));
    }
    let mut current = path;
    while let Some(parent) = current.parent() {
        if parent.exists() {
            return parent
                .canonicalize()
                .map_err(|error| format!("failed to canonicalize MCP argument parent: {error}"));
        }
        current = parent;
    }
    Err("MCP argument path has no existing parent".to_string())
}

fn execute_tool_on_server(
    data: &Value,
    tool_name: &str,
    arguments: Value,
    policy: &McpToolExecutionPolicy,
    control: Option<Arc<ExecutionControl>>,
) -> Result<Value, String> {
    if control.as_ref().is_some_and(|c| c.cancelled.load(Ordering::Acquire)) {
        return Err("MCP_EXECUTION_CANCELLED".into());
    }
    if control.as_ref().is_some_and(|c| c.http_hook_input().is_some())
        && !matches!(value_string(data, "type").as_str(), "http" | "sse") {
        return Err("CLIENT_HOOK_INPUT_TRANSPORT_UNAVAILABLE".into());
    }
    match value_string(data, "type").as_str() {
        "stdio" => execute_stdio_tool(data, tool_name, arguments, policy, control),
        "http" => execute_http_like_tool(data, tool_name, arguments, false, control),
        "sse" => execute_http_like_tool(data, tool_name, arguments, true, control),
        other => Err(format!("unsupported MCP transport: {other}")),
    }
}

fn extract_tool_result(response: &Value) -> Result<Value, String> {
    if let Some(error) = response.get("error") {
        return Err(format!("MCP server returned error: {error}"));
    }
    response
        .get("result")
        .cloned()
        .ok_or_else(|| "MCP tools/call response did not include result".to_string())
}

#[cfg(test)]
mod tests;
