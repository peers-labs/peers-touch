use crate::application::station_runtime::client::{self as station_client, StationClient};
use crate::contracts::{
    AgentCreateInput, AgentDeleteInput, AgentDuplicateInput, AgentIdInput, AgentSearchInput,
    AgentSelectInput, AgentUpdateInput, StubPayload,
};
use crate::error::{AppResult, ErrorCode};
use crate::infrastructure::actor_bucket::actor_bucket_id;
use crate::infrastructure::storage::{self, StorageKind};
use crate::model::agent;
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

const DEFAULT_AGENT_NAME: &str = "assistant";

#[derive(Clone)]
struct AgentRecord {
    id: String,
    data: Value,
}

#[derive(Default)]
struct AgentStore {
    agents: Vec<AgentRecord>,
    selected_agent: String,
    default_agent: String,
}

#[derive(Serialize, Deserialize)]
struct AgentStoreFile {
    #[serde(rename = "selectedAgent")]
    selected_agent: String,
    #[serde(rename = "defaultAgent", default)]
    default_agent: String,
    agents: Vec<Value>,
}

impl AgentStore {
    fn load(actor_ptid: &str) -> Self {
        let path = match agent_store_path(actor_ptid) {
            Ok(path) => path,
            Err(error) => {
                tracing::warn!(error = %error, "Failed to resolve agent store path; using seeded store");
                return Self::seeded();
            }
        };
        let content = match fs::read_to_string(&path) {
            Ok(content) => content,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Self::seeded(),
            Err(error) => {
                tracing::warn!(error = %error, path = %path.display(), "Failed to read agent store; using seeded store");
                return Self::seeded();
            }
        };
        match serde_json::from_str::<AgentStoreFile>(&content) {
            Ok(file) => Self::from_file(file),
            Err(error) => {
                tracing::warn!(error = %error, path = %path.display(), "Failed to parse agent store; using seeded store");
                Self::seeded()
            }
        }
    }

    fn seeded() -> Self {
        Self {
            selected_agent: DEFAULT_AGENT_NAME.to_string(),
            default_agent: DEFAULT_AGENT_NAME.to_string(),
            agents: vec![AgentRecord {
                id: "agent-1".to_string(),
                data: normalize_agent_value(json!({
                    "id":"agent-1",
                    "name": DEFAULT_AGENT_NAME,
                    "title":"i18n:agent.default.title",
                    "description":"",
                    "avatar":"🤖",
                    "scope":"general",
                    "isDefault": true,
                    "favorite": false,
                    "sortOrder": 0
                })),
            }],
        }
    }

    fn from_file(file: AgentStoreFile) -> Self {
        let mut agents = file
            .agents
            .into_iter()
            .filter_map(record_from_value)
            .collect::<Vec<_>>();
        if agents.is_empty() {
            return Self::seeded();
        }
        let default_agent = resolve_default_agent(&agents, &file.default_agent);
        mark_default_agent(&mut agents, &default_agent);
        normalize_agent_order(&mut agents);
        sort_agent_records(&mut agents);
        let selected_agent = if agents
            .iter()
            .any(|item| agent_name(item) == file.selected_agent)
        {
            file.selected_agent
        } else {
            default_agent.clone()
        };
        Self {
            agents,
            selected_agent,
            default_agent,
        }
    }

    fn to_file(&self) -> AgentStoreFile {
        AgentStoreFile {
            selected_agent: self.selected_agent.clone(),
            default_agent: self.default_agent.clone(),
            agents: self
                .agents
                .iter()
                .map(|item| {
                    let mut data = item.data.clone();
                    if let Some(obj) = data.as_object_mut() {
                        obj.insert("id".to_string(), json!(item.id));
                    }
                    data
                })
                .collect(),
        }
    }

    fn next_agent_id(&self) -> String {
        let next = self
            .agents
            .iter()
            .filter_map(|item| item.id.strip_prefix("agent-")?.parse::<usize>().ok())
            .max()
            .unwrap_or(0)
            + 1;
        format!("agent-{next}")
    }

    fn next_sort_order(&self) -> i64 {
        self.agents.iter().map(agent_sort_order).max().unwrap_or(-1) + 1
    }
}

struct AgentStores {
    buckets: HashMap<String, AgentStore>,
}

static AGENT_STORES: OnceLock<Mutex<AgentStores>> = OnceLock::new();

fn agent_stores() -> &'static Mutex<AgentStores> {
    AGENT_STORES.get_or_init(|| {
        Mutex::new(AgentStores {
            buckets: HashMap::new(),
        })
    })
}

fn with_agent_app_result<F>(actor_ptid: &str, f: F) -> AppResult<StubPayload>
where
    F: FnOnce(&mut AgentStore) -> AppResult<StubPayload>,
{
    with_agent_store(actor_ptid, false, f)
}

fn with_agent_mutation<F>(actor_ptid: &str, f: F) -> AppResult<StubPayload>
where
    F: FnOnce(&mut AgentStore) -> AppResult<StubPayload>,
{
    with_agent_store(actor_ptid, true, f)
}

fn with_agent_store<F>(actor_ptid: &str, persist: bool, f: F) -> AppResult<StubPayload>
where
    F: FnOnce(&mut AgentStore) -> AppResult<StubPayload>,
{
    let key = match actor_bucket_id(actor_ptid) {
        Ok(key) => key,
        Err(error) => return invalid_argument(error),
    };
    let mut stores = match agent_stores().lock() {
        Ok(g) => g,
        Err(e) => return store_lock_error(e),
    };
    let store = stores
        .buckets
        .entry(key)
        .or_insert_with(|| AgentStore::load(actor_ptid));
    let result = f(store);
    if persist && result.ok {
        if let Err(error) = persist_store(actor_ptid, store) {
            return persist_error(error);
        }
    }
    result
}

fn success_payload(command: &str, data: serde_json::Value) -> AppResult<StubPayload> {
    AppResult::success(StubPayload {
        command: command.to_string(),
        status: data.to_string(),
    })
}

fn station_failure(
    error: station_client::StationClientError,
    context: &str,
) -> AppResult<StubPayload> {
    error.into_app_result(context)
}

fn require_token(token: &str) -> Result<(), AppResult<StubPayload>> {
    if token.trim().is_empty() {
        return Err(AppResult::fail(
            ErrorCode::Unauthorized,
            "authentication required",
            None,
        ));
    }
    Ok(())
}

fn normalize_station_visibility(value: Value) -> Value {
    match value.as_str() {
        Some("workspace") | Some("AGENT_VISIBILITY_WORKSPACE") => json!("workspace"),
        _ => json!("private"),
    }
}

fn normalize_station_i64(value: Value) -> Value {
    value
        .as_i64()
        .or_else(|| value.as_str().and_then(|raw| raw.parse::<i64>().ok()))
        .map(Value::from)
        .unwrap_or_else(|| Value::from(0))
}

fn station_agent_to_desktop(agent: Value) -> Value {
    let config = agent
        .get("config_json")
        .or_else(|| agent.get("configJson"))
        .and_then(Value::as_str)
        .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
        .unwrap_or_else(|| json!({}));
    let mut desktop = config.as_object().cloned().unwrap_or_default();
    let field = |snake: &str, camel: &str| {
        agent
            .get(snake)
            .or_else(|| agent.get(camel))
            .cloned()
            .unwrap_or(Value::Null)
    };
    desktop.insert("id".to_string(), field("agent_id", "agentId"));
    desktop.insert("name".to_string(), field("name", "name"));
    desktop.insert("title".to_string(), field("title", "title"));
    desktop.insert(
        "description".to_string(),
        field("description", "description"),
    );
    desktop.insert(
        "soulMd".to_string(),
        field("identity_prompt", "identityPrompt"),
    );
    desktop.insert(
        "agentsMd".to_string(),
        field("agent_config_prompt", "agentConfigPrompt"),
    );
    desktop.insert("provider".to_string(), field("provider_id", "providerId"));
    desktop.insert("model".to_string(), field("model_name", "modelName"));
    desktop.insert("effort".to_string(), field("effort", "effort"));
    desktop.insert(
        "thinkingMode".to_string(),
        field("thinking_mode", "thinkingMode"),
    );
    desktop.insert(
        "visibility".to_string(),
        normalize_station_visibility(field("visibility", "visibility")),
    );
    desktop.insert(
        "version".to_string(),
        normalize_station_i64(field("version", "version")),
    );
    desktop.insert("builtinKey".to_string(), field("builtin_key", "builtinKey"));
    // Keep uint64 core revisions lossless across the native/Web boundary.
    desktop.insert(
        "coreRevision".to_string(),
        field("core_revision", "coreRevision"),
    );
    // The Lark hook line versions agent keys as strings so large revisions
    // survive the native/Web JSON boundary.
    let version = field("version", "version");
    desktop.insert(
        "hookAgentVersion".to_string(),
        Value::String(match &version {
            Value::String(value) => value.clone(),
            _ => version.as_i64().unwrap_or(0).to_string(),
        }),
    );
    desktop.insert("createdAt".to_string(), field("created_at", "createdAt"));
    desktop.insert("updatedAt".to_string(), field("updated_at", "updatedAt"));
    normalize_agent_value(Value::Object(desktop))
}

fn desktop_agent_config(data: &Value) -> String {
    let mut config = data.as_object().cloned().unwrap_or_default();
    for key in [
        "id",
        "name",
        "title",
        "description",
        "systemPrompt",
        "soulMd",
        "agentsMd",
        "provider",
        "model",
        "effort",
        "thinkingMode",
        "visibility",
        "version",
        "builtinKey",
        "coreRevision",
        "hookAgentVersion",
        "createdAt",
        "updatedAt",
    ] {
        config.remove(key);
    }
    Value::Object(config).to_string()
}

fn station_agent_body(data: &Value, agent_id: Option<&str>) -> Value {
    let string_value = |key: &str| {
        data.get(key)
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string()
    };
    let visibility =
        normalize_station_visibility(data.get("visibility").cloned().unwrap_or(Value::Null));
    let mut body = json!({
        "name": string_value("name"),
        "title": string_value("title"),
        "description": string_value("description"),
        "provider_id": string_value("provider"),
        "model_name": string_value("model"),
        "effort": string_value("effort"),
        "thinking_mode": string_value("thinkingMode"),
        "visibility": visibility,
        "identity_prompt": string_value("soulMd"),
        "agent_config_prompt": string_value("agentsMd"),
        "config_json": desktop_agent_config(data),
        "version": data.get("version").and_then(Value::as_i64).unwrap_or(0),
    });
    if let Some(agent_id) = agent_id {
        body["agent_id"] = json!(agent_id);
    }
    body
}

fn station_agent(
    station_client: &StationClient,
    token: &str,
    agent_id: &str,
) -> Result<Value, station_client::StationClientError> {
    let result = station_client.request_json_auth(
        Method::POST,
        "/sub-agent/agent/get",
        token,
        None,
        Some(&json!({"agent_id": agent_id})),
    )?;
    Ok(station_agent_to_desktop(
        result.get("agent").cloned().unwrap_or(result),
    ))
}

fn create_station_agent(
    station_client: &StationClient,
    actor_ptid: &str,
    token: &str,
    data: Value,
    command: &str,
) -> AppResult<StubPayload> {
    match station_client.request_json_auth(
        Method::POST,
        "/sub-agent/agent/create",
        token,
        None,
        Some(&station_agent_body(&normalize_agent_value(data), None)),
    ) {
        Ok(result) => {
            let agent = station_agent_to_desktop(result.get("agent").cloned().unwrap_or(result));
            let _ = agents_list(station_client, actor_ptid, token);
            success_payload(command, agent)
        }
        Err(error) => station_failure(error, "Failed to create Agent"),
    }
}

fn replace_station_projection(actor_ptid: &str, agents: &[Value]) -> Result<(), String> {
    let records = agents
        .iter()
        .cloned()
        .filter_map(record_from_value)
        .collect::<Vec<_>>();
    let key = actor_bucket_id(actor_ptid)?;
    let mut stores = agent_stores()
        .lock()
        .map_err(|error| format!("failed to acquire Agent projection: {error}"))?;
    let store = stores
        .buckets
        .entry(key)
        .or_insert_with(|| AgentStore::load(actor_ptid));
    store.agents = records;
    reconcile_agent_store_selection(store);
    sort_agent_records(&mut store.agents);
    persist_store(actor_ptid, store)
}

fn invalid_argument(message: &str) -> AppResult<StubPayload> {
    AppResult::fail(ErrorCode::InvalidArgument, message, None)
}

fn store_lock_error(e: impl std::fmt::Display) -> AppResult<StubPayload> {
    tracing::error!(error = %e, "Failed to acquire agents store lock");
    AppResult::fail(
        ErrorCode::InternalError,
        format!("Failed to access agents store: {}", e),
        None,
    )
}

fn persist_error(error: impl std::fmt::Display) -> AppResult<StubPayload> {
    tracing::error!(error = %error, "Failed to persist agent store");
    AppResult::fail(
        ErrorCode::InternalError,
        format!("Failed to persist agent store: {error}"),
        None,
    )
}

/// Resolve a D14 applet `agentRef` against the **persisted Station projection**
/// only. Unlike [`AgentStore::load`], this never falls back to the seeded local
/// `agent-1`, which must not be presented as a Station agent. Returns the
/// concrete Station agent id for `default` (the configured/default record) or
/// an explicit ref matching an id/name. `None` means fail closed.
pub fn resolve_applet_agent_id(actor_ptid: Option<&str>, agent_ref: &str) -> Option<String> {
    let actor = actor_ptid?.trim();
    if actor.is_empty() {
        return None;
    }
    let path = agent_store_path(actor).ok()?;
    let content = fs::read_to_string(&path).ok()?;
    let file: AgentStoreFile = serde_json::from_str(&content).ok()?;
    let agents: Vec<AgentRecord> = file
        .agents
        .into_iter()
        .filter_map(record_from_value)
        .collect();
    if agents.is_empty() {
        return None;
    }
    let reference = agent_ref.trim();
    if reference.eq_ignore_ascii_case("default") {
        return agents
            .iter()
            .find(|agent| agent_name(agent) == file.default_agent)
            .or_else(|| agents.iter().find(|agent| agent_is_default(agent)))
            .or_else(|| agents.first())
            .map(|agent| agent.id.clone())
            .filter(|id| !id.is_empty());
    }
    agents
        .iter()
        .find(|agent| agent.id == reference || agent_name(agent) == reference)
        .map(|agent| agent.id.clone())
}

fn agent_store_path(actor_ptid: &str) -> Result<PathBuf, String> {
    let scope = crate::infrastructure::local_scope::user_scope_for_actor_ptid(actor_ptid);
    storage::app_file_path(
        "desktop",
        StorageKind::Data,
        &["agents", &scope, "agents.json"],
    )
    .map_err(|error| format!("failed to resolve agent store path: {error:?}"))
}

fn persist_store(actor_ptid: &str, store: &AgentStore) -> Result<(), String> {
    let path = agent_store_path(actor_ptid)?;
    let content = serde_json::to_string_pretty(&store.to_file())
        .map_err(|error| format!("failed to serialize agent store: {error}"))?;
    storage::write_string_atomic(&path, &content)
        .map_err(|error| format!("failed to write agent store: {error}"))
}

fn record_from_value(data: Value) -> Option<AgentRecord> {
    let data = normalize_agent_value(data);
    let id = data.get("id").and_then(Value::as_str)?.trim().to_string();
    if id.is_empty() {
        return None;
    }
    Some(AgentRecord { id, data })
}

fn normalize_agent_value(mut data: Value) -> Value {
    let Some(obj) = data.as_object_mut() else {
        return json!({
            "id": "",
            "name": DEFAULT_AGENT_NAME,
        });
    };
    obj.entry("id".to_string()).or_insert_with(|| json!(""));
    obj.entry("name".to_string())
        .or_insert_with(|| json!(DEFAULT_AGENT_NAME));
    obj.entry("title".to_string()).or_insert_with(|| json!(""));
    obj.entry("description".to_string())
        .or_insert_with(|| json!(""));
    obj.entry("avatar".to_string()).or_insert_with(|| json!(""));
    obj.entry("backgroundColor".to_string())
        .or_insert_with(|| json!(""));
    obj.entry("systemPrompt".to_string())
        .or_insert_with(|| json!(""));
    obj.entry("soulMd".to_string()).or_insert_with(|| json!(""));
    obj.entry("agentsMd".to_string())
        .or_insert_with(|| json!(""));
    obj.entry("model".to_string()).or_insert_with(|| json!(""));
    obj.entry("provider".to_string())
        .or_insert_with(|| json!(""));
    obj.entry("effort".to_string())
        .or_insert_with(|| json!("medium"));
    obj.entry("thinkingMode".to_string())
        .or_insert_with(|| json!("auto"));
    obj.entry("visibility".to_string())
        .or_insert_with(|| json!("private"));
    obj.entry("isolationEnabled".to_string())
        .or_insert_with(|| json!(false));
    obj.entry("isolationMode".to_string())
        .or_insert_with(|| json!("shared"));
    obj.entry("isolationRetentionDays".to_string())
        .or_insert_with(|| json!(7));
    obj.entry("workspaceMode".to_string())
        .or_insert_with(|| json!("agent"));
    obj.entry("allowedRoots".to_string())
        .or_insert_with(|| json!("[]"));
    obj.entry("tags".to_string()).or_insert_with(|| json!(""));
    obj.entry("pinned".to_string())
        .or_insert_with(|| json!(false));
    obj.entry("favorite".to_string())
        .or_insert_with(|| json!(false));
    obj.entry("sortOrder".to_string())
        .or_insert_with(|| json!(0));
    obj.entry("openingMessage".to_string())
        .or_insert_with(|| json!(""));
    obj.entry("openingQuestions".to_string())
        .or_insert_with(|| json!(""));
    obj.entry("isDefault".to_string())
        .or_insert_with(|| json!(false));
    obj.entry("createdAt".to_string())
        .or_insert_with(|| json!(""));
    obj.entry("updatedAt".to_string())
        .or_insert_with(|| json!(""));
    obj.entry("version".to_string()).or_insert_with(|| json!(0));
    data
}

fn agent_name(record: &AgentRecord) -> String {
    record
        .data
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or(DEFAULT_AGENT_NAME)
        .to_string()
}

fn agent_is_default(record: &AgentRecord) -> bool {
    record
        .data
        .get("isDefault")
        .and_then(Value::as_bool)
        .unwrap_or(false)
}

fn agent_sort_order(record: &AgentRecord) -> i64 {
    record
        .data
        .get("sortOrder")
        .and_then(Value::as_i64)
        .unwrap_or(0)
}

fn agent_is_pinned(record: &AgentRecord) -> bool {
    record
        .data
        .get("pinned")
        .and_then(Value::as_bool)
        .unwrap_or(false)
}

fn agent_is_favorite(record: &AgentRecord) -> bool {
    record
        .data
        .get("favorite")
        .and_then(Value::as_bool)
        .unwrap_or(false)
}

fn normalize_agent_order(agents: &mut [AgentRecord]) {
    for (index, agent) in agents.iter_mut().enumerate() {
        if let Some(obj) = agent.data.as_object_mut() {
            if !obj.get("sortOrder").and_then(Value::as_i64).is_some() {
                obj.insert("sortOrder".to_string(), json!(index as i64));
            }
        }
    }
}

fn sort_agent_records(agents: &mut [AgentRecord]) {
    agents.sort_by(|a, b| {
        agent_is_pinned(b)
            .cmp(&agent_is_pinned(a))
            .then_with(|| agent_is_favorite(b).cmp(&agent_is_favorite(a)))
            .then_with(|| agent_sort_order(a).cmp(&agent_sort_order(b)))
            .then_with(|| agent_name(a).cmp(&agent_name(b)))
    });
}

fn resolve_default_agent(agents: &[AgentRecord], stored_default: &str) -> String {
    if !stored_default.trim().is_empty()
        && agents.iter().any(|item| agent_name(item) == stored_default)
    {
        return stored_default.to_string();
    }
    agents
        .iter()
        .find(|item| agent_is_default(item))
        .map(agent_name)
        .or_else(|| agents.first().map(agent_name))
        .unwrap_or_else(|| DEFAULT_AGENT_NAME.to_string())
}

fn reconcile_agent_store_selection(store: &mut AgentStore) {
    store.default_agent = resolve_default_agent(&store.agents, &store.default_agent);
    if !store
        .agents
        .iter()
        .any(|item| agent_name(item) == store.selected_agent)
    {
        store.selected_agent = store.default_agent.clone();
    }
    mark_default_agent(&mut store.agents, &store.default_agent);
}

fn mark_default_agent(agents: &mut [AgentRecord], default_agent: &str) {
    for agent in agents {
        let is_default = agent_name(agent) == default_agent;
        if let Some(obj) = agent.data.as_object_mut() {
            obj.insert("isDefault".to_string(), json!(is_default));
        }
    }
}

fn set_default_agent(store: &mut AgentStore, name: String) {
    store.default_agent = name.clone();
    mark_default_agent(&mut store.agents, &name);
}

pub fn agents_list(
    station_client: &StationClient,
    actor_ptid: &str,
    token: &str,
) -> AppResult<StubPayload> {
    if let Err(error) = require_token(token) {
        return error;
    }
    // The original Station owner arbitrates creation across all clients.
    // Neither an empty directory nor a display name identifies the builtin.
    let assistant = match station_client.request_proto::<
        agent::EnsurePersonalAssistantRequest,
        agent::EnsurePersonalAssistantResponse,
    >(
        Method::POST,
        "/sub-agent/agent/personal-assistant/ensure",
        token,
        None,
        Some(&agent::EnsurePersonalAssistantRequest {}),
    ) {
        Ok(result) => result,
        Err(error) => return station_failure(error, "Failed to ensure personal assistant"),
    };
    let Some(assistant) = assistant.agent else {
        return AppResult::fail(
            ErrorCode::InternalError,
            "Missing personal assistant receipt",
            None,
        );
    };
    let result = match station_client.request_json_auth(
        Method::POST,
        "/sub-agent/agent/list",
        token,
        None,
        Some(&json!({"page": 1, "page_size": 100})),
    ) {
        Ok(result) => result,
        Err(error) => return station_failure(error, "Failed to list Agents"),
    };
    let mut agents = result
        .get("agents")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .cloned()
        .map(station_agent_to_desktop)
        .collect::<Vec<_>>();
    // A paginated roster can exclude the builtin. Include the exact Ensure
    // receipt, never a local seeded substitute.
    if !agents
        .iter()
        .any(|item| item.get("id").and_then(Value::as_str) == Some(assistant.agent_id.as_str()))
    {
        let result = match station_client.request_json_auth(
            Method::POST,
            "/sub-agent/agent/get",
            token,
            None,
            Some(&json!({ "agent_id": assistant.agent_id })),
        ) {
            Ok(result) => result,
            Err(error) => return station_failure(error, "Failed to read personal assistant"),
        };
        let Some(agent) = result.get("agent") else {
            return AppResult::fail(
                ErrorCode::InternalError,
                "Missing personal assistant readback",
                None,
            );
        };
        agents.push(station_agent_to_desktop(agent.clone()));
    }
    if let Err(error) = replace_station_projection(actor_ptid, &agents) {
        return persist_error(error);
    }
    with_agent_app_result(actor_ptid, |store| {
        success_payload(
            "agents_list",
            json!({
                "agents": agents,
                "selectedAgent": store.selected_agent,
                "defaultAgent": store.default_agent
            }),
        )
    })
}

pub fn agents_get_selected(actor_ptid: &str) -> AppResult<StubPayload> {
    with_agent_app_result(actor_ptid, |store| {
        success_payload(
            "agents_get_selected",
            json!({ "selectedAgent": store.selected_agent }),
        )
    })
}

pub fn agents_set_selected(actor_ptid: &str, input: AgentSelectInput) -> AppResult<StubPayload> {
    let name = input.name.trim();
    if name.is_empty() {
        return invalid_argument("name is required");
    }
    with_agent_mutation(actor_ptid, |store| {
        if !store.agents.iter().any(|item| agent_name(item) == name) {
            return AppResult::fail(ErrorCode::NotFound, "Agent not found", None);
        }
        store.selected_agent = name.to_string();
        success_payload(
            "agents_set_selected",
            json!({ "selectedAgent": store.selected_agent }),
        )
    })
}

pub fn agents_get_default(actor_ptid: &str) -> AppResult<StubPayload> {
    with_agent_app_result(actor_ptid, |store| {
        let agent = store
            .agents
            .iter()
            .find(|item| agent_name(item) == store.default_agent)
            .or_else(|| store.agents.first());
        let Some(agent) = agent else {
            return AppResult::fail(ErrorCode::NotFound, "Default Agent not found", None);
        };
        success_payload(
            "agents_get_default",
            json!({ "defaultAgent": store.default_agent, "agent": agent.data }),
        )
    })
}

pub fn agents_set_default(actor_ptid: &str, input: AgentIdInput) -> AppResult<StubPayload> {
    if input.id.trim().is_empty() {
        return invalid_argument("id is required");
    }
    with_agent_mutation(actor_ptid, |store| {
        let Some(agent) = store.agents.iter().find(|item| item.id == input.id) else {
            return AppResult::fail(ErrorCode::NotFound, "Agent not found", None);
        };
        let name = agent_name(agent);
        set_default_agent(store, name.clone());
        success_payload("agents_set_default", json!({ "defaultAgent": name }))
    })
}

pub fn agents_get(
    station_client: &StationClient,
    _actor_ptid: &str,
    token: &str,
    input: AgentIdInput,
) -> AppResult<StubPayload> {
    if input.id.trim().is_empty() {
        return invalid_argument("id is required");
    }
    if let Err(error) = require_token(token) {
        return error;
    }
    match station_agent(station_client, token, &input.id) {
        Ok(agent) => success_payload("agents_get", agent),
        Err(error) => station_failure(error, "Failed to get Agent"),
    }
}

pub fn agents_create(
    station_client: &StationClient,
    actor_ptid: &str,
    token: &str,
    input: AgentCreateInput,
) -> AppResult<StubPayload> {
    if let Err(error) = require_token(token) {
        return error;
    }
    create_station_agent(
        station_client,
        actor_ptid,
        token,
        input.data,
        "agents_create",
    )
}

pub fn agents_update(
    station_client: &StationClient,
    actor_ptid: &str,
    token: &str,
    input: AgentUpdateInput,
) -> AppResult<StubPayload> {
    tracing::info!(command = "agents_update", agent_id = %input.id, "Updating agent");
    if input.id.trim().is_empty() {
        return invalid_argument("id is required");
    }
    if let Err(error) = require_token(token) {
        return error;
    }
    let current = match station_agent(station_client, token, &input.id) {
        Ok(agent) => agent,
        Err(error) => return station_failure(error, "Failed to load Agent before update"),
    };
    let mut data = current;
    if let (Some(base), Some(update)) = (data.as_object_mut(), input.data.as_object()) {
        for (key, value) in update {
            base.insert(key.clone(), value.clone());
        }
    }
    let data = normalize_agent_value(data);
    match station_client.request_json_auth(
        Method::POST,
        "/sub-agent/agent/update",
        token,
        None,
        Some(&station_agent_body(&data, Some(&input.id))),
    ) {
        Ok(result) => {
            let updated = station_agent_to_desktop(result.get("agent").cloned().unwrap_or(result));
            let _ = agents_list(station_client, actor_ptid, token);
            success_payload("agents_update", updated)
        }
        Err(error) => station_failure(error, "Failed to update Agent"),
    }
}

pub fn agents_delete_preview(
    station_client: &StationClient,
    token: &str,
    input: AgentIdInput,
) -> AppResult<StubPayload> {
    if input.id.trim().is_empty() {
        return invalid_argument("id is required");
    }
    if let Err(error) = require_token(token) {
        return error;
    }
    match station_client.request_json_auth(
        Method::POST,
        "/sub-agent/agent/delete/preview",
        token,
        None,
        Some(&json!({"agent_id": input.id})),
    ) {
        Ok(result) => success_payload("agents_delete_preview", result),
        Err(error) => station_failure(error, "Failed to preview Agent deletion"),
    }
}

pub fn agents_delete(
    station_client: &StationClient,
    actor_ptid: &str,
    token: &str,
    input: AgentDeleteInput,
) -> AppResult<StubPayload> {
    tracing::info!(command = "agents_delete", agent_id = %input.id, "Deleting agent");
    if input.id.trim().is_empty() || input.expected_scope_hash.trim().is_empty() {
        return invalid_argument("id and expected_scope_hash are required");
    }
    if let Err(error) = require_token(token) {
        return error;
    }
    match station_client.request_json_auth(
        Method::POST,
        "/sub-agent/agent/delete",
        token,
        None,
        Some(&json!({"agent_id": input.id, "expected_scope_hash": input.expected_scope_hash})),
    ) {
        Ok(_) => {
            let _ = agents_list(station_client, actor_ptid, token);
            success_payload("agents_delete", json!({"ok": true}))
        }
        Err(error) => station_failure(error, "Failed to delete Agent"),
    }
}

pub fn agents_duplicate(
    station_client: &StationClient,
    actor_ptid: &str,
    token: &str,
    input: AgentDuplicateInput,
) -> AppResult<StubPayload> {
    if input.id.trim().is_empty() || input.name.trim().is_empty() {
        return invalid_argument("id and name are required");
    }
    if let Err(error) = require_token(token) {
        return error;
    }
    let mut data = match station_agent(station_client, token, &input.id) {
        Ok(agent) => agent,
        Err(error) => return station_failure(error, "Failed to load Agent before duplicate"),
    };
    if let Some(obj) = data.as_object_mut() {
        obj.insert("name".to_string(), json!(input.name.trim()));
        obj.insert("isDefault".to_string(), json!(false));
        obj.remove("id");
        obj.remove("version");
        obj.remove("createdAt");
        obj.remove("updatedAt");
    }
    create_station_agent(station_client, actor_ptid, token, data, "agents_duplicate")
}

pub fn agents_search(actor_ptid: &str, input: AgentSearchInput) -> AppResult<StubPayload> {
    if input.q.trim().is_empty() {
        return invalid_argument("q is required");
    }
    with_agent_app_result(actor_ptid, |store| {
        let q = input.q.to_lowercase();
        let agents = store
            .agents
            .iter()
            .filter(|item| {
                item.data
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_lowercase()
                    .contains(&q)
            })
            .map(|item| item.data.clone())
            .collect::<Vec<_>>();
        success_payload("agents_search", json!({ "agents": agents }))
    })
}

#[cfg(test)]
mod tests {
    use self::{
        local_agents_create as agents_create, local_agents_delete as agents_delete,
        local_agents_duplicate as agents_duplicate, local_agents_list as agents_list,
        local_agents_update as agents_update,
    };
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn reset_agent_stores_for_test() {
        if let Ok(mut stores) = agent_stores().lock() {
            stores.buckets.clear();
        }
    }

    fn with_temp_storage_root(f: impl FnOnce()) {
        let _guard = storage::test_storage_env_lock();
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system time")
            .as_nanos();
        let base = std::env::temp_dir().join(format!(
            "peers-touch-agent-store-{}-{nanos}",
            std::process::id()
        ));
        fs::create_dir_all(&base).expect("temp storage root");
        let previous_storage_root = std::env::var_os("PEERS_STORAGE_ROOT");
        std::env::set_var("PEERS_STORAGE_ROOT", base.to_str().expect("utf8 path"));
        reset_agent_stores_for_test();
        f();
        reset_agent_stores_for_test();
        match previous_storage_root {
            Some(value) => std::env::set_var("PEERS_STORAGE_ROOT", value),
            None => std::env::remove_var("PEERS_STORAGE_ROOT"),
        }
        let _ = fs::remove_dir_all(base);
    }

    fn local_agents_list(actor_ptid: &str) -> AppResult<StubPayload> {
        with_agent_app_result(actor_ptid, |store| {
            sort_agent_records(&mut store.agents);
            success_payload(
                "agents_list",
                json!({
                    "agents": store.agents.iter().map(|item| item.data.clone()).collect::<Vec<_>>(),
                    "selectedAgent": store.selected_agent,
                    "defaultAgent": store.default_agent
                }),
            )
        })
    }

    fn local_agents_create(actor_ptid: &str, input: AgentCreateInput) -> AppResult<StubPayload> {
        with_agent_mutation(actor_ptid, |store| {
            let id = store.next_agent_id();
            let mut data = input.data;
            if let Some(obj) = data.as_object_mut() {
                obj.insert("id".to_string(), json!(id.clone()));
                obj.insert("isDefault".to_string(), json!(false));
                obj.insert("sortOrder".to_string(), json!(store.next_sort_order()));
            }
            let data = normalize_agent_value(data);
            store.agents.push(AgentRecord {
                id,
                data: data.clone(),
            });
            success_payload("agents_create", data)
        })
    }

    fn local_agents_update(actor_ptid: &str, input: AgentUpdateInput) -> AppResult<StubPayload> {
        with_agent_mutation(actor_ptid, |store| {
            let Some(index) = store.agents.iter().position(|item| item.id == input.id) else {
                return AppResult::fail(ErrorCode::NotFound, "Agent not found", None);
            };
            let previous_name = agent_name(&store.agents[index]);
            let mut data = store.agents[index].data.clone();
            if let (Some(base), Some(update)) = (data.as_object_mut(), input.data.as_object()) {
                for (key, value) in update {
                    base.insert(key.clone(), value.clone());
                }
            }
            let mut data = normalize_agent_value(data);
            let next_name = data
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or(DEFAULT_AGENT_NAME)
                .to_string();
            if store.selected_agent == previous_name {
                store.selected_agent = next_name.clone();
            }
            if let Some(obj) = data.as_object_mut() {
                obj.insert(
                    "isDefault".to_string(),
                    json!(store.default_agent == previous_name),
                );
            }
            store.agents[index].data = data.clone();
            if store.default_agent == previous_name {
                set_default_agent(store, next_name);
            }
            sort_agent_records(&mut store.agents);
            success_payload("agents_update", data)
        })
    }

    fn local_agents_delete(actor_ptid: &str, input: AgentIdInput) -> AppResult<StubPayload> {
        with_agent_mutation(actor_ptid, |store| {
            let before = store.agents.len();
            store.agents.retain(|item| item.id != input.id);
            reconcile_agent_store_selection(store);
            success_payload(
                "agents_delete",
                json!({ "ok": before != store.agents.len() }),
            )
        })
    }

    fn local_agents_duplicate(
        actor_ptid: &str,
        input: AgentDuplicateInput,
    ) -> AppResult<StubPayload> {
        with_agent_mutation(actor_ptid, |store| {
            let Some(agent) = store.agents.iter().find(|item| item.id == input.id) else {
                return AppResult::fail(ErrorCode::NotFound, "Agent not found", None);
            };
            let id = store.next_agent_id();
            let mut data = agent.data.clone();
            if let Some(obj) = data.as_object_mut() {
                obj.insert("id".to_string(), json!(id.clone()));
                obj.insert("name".to_string(), json!(input.name));
                obj.insert("isDefault".to_string(), json!(false));
                obj.insert("sortOrder".to_string(), json!(store.next_sort_order()));
            }
            let data = normalize_agent_value(data);
            store.agents.push(AgentRecord {
                id,
                data: data.clone(),
            });
            success_payload("agents_duplicate", data)
        })
    }

    #[test]
    fn station_mapping_normalizes_agent_contract() {
        let mapped = station_agent_to_desktop(json!({
            "agent_id": "agent-1",
            "name": "assistant",
            "provider_id": "ark",
            "model_name": "ep-model",
            "effort": "medium",
            "thinking_mode": "disabled",
            "visibility": "AGENT_VISIBILITY_PRIVATE",
            "version": "2",
            "identity_prompt": "You are precise.",
            "agent_config_prompt": "Use workspace conventions.",
            "config_json": "{\"openingMessage\":\"Ready\",\"custom\":{\"enabled\":true,\"labels\":[\"keep\",\"all\"]},\"provider\":\"config-only\"}"
        }));

        assert_eq!(mapped["id"], "agent-1");
        assert_eq!(mapped["provider"], "ark");
        assert_eq!(mapped["model"], "ep-model");
        assert_eq!(mapped["effort"], "medium");
        assert_eq!(mapped["thinkingMode"], "disabled");
        assert_eq!(mapped["soulMd"], "You are precise.");
        assert_eq!(mapped["agentsMd"], "Use workspace conventions.");
        assert_eq!(mapped["visibility"], "private");
        assert_eq!(mapped["version"], 2);
        assert_eq!(mapped["openingMessage"], "Ready");

        let body = station_agent_body(&mapped, Some("agent-1"));
        assert_eq!(body["agent_id"], "agent-1");
        assert_eq!(body["visibility"], "private");
        assert_eq!(body["version"], 2);
        assert_eq!(body["provider_id"], "ark");
        assert_eq!(body["model_name"], "ep-model");
        assert_eq!(body["effort"], "medium");
        assert_eq!(body["thinking_mode"], "disabled");
        assert_eq!(body["identity_prompt"], "You are precise.");
        assert_eq!(body["agent_config_prompt"], "Use workspace conventions.");
        let config: Value = serde_json::from_str(body["config_json"].as_str().unwrap()).unwrap();
        assert_eq!(
            config,
            json!({
                "avatar": "",
                "backgroundColor": "",
                "isolationEnabled": false,
                "isolationMode": "shared",
                "isolationRetentionDays": 7,
                "workspaceMode": "agent",
                "allowedRoots": "[]",
                "tags": "",
                "pinned": false,
                "favorite": false,
                "sortOrder": 0,
                "openingMessage": "Ready",
                "openingQuestions": "",
                "isDefault": false,
                "custom": {"enabled": true, "labels": ["keep", "all"]}
            })
        );
    }

    #[test]
    fn agent_stores_isolate_actors() {
        let station_client =
            &crate::application::station_runtime::client::StationClient::testing_unavailable();
        with_temp_storage_root(|| {
            let a = "ptid:person:agent-a";
            let b = "ptid:person:agent-b";
            let create = AgentCreateInput {
                data: json!({ "name": "unique-x", "title": "t" }),
            };
            let created = agents_create(a, create);
            assert!(created.ok, "create a");
            let list_b = agents_list(b);
            assert!(list_b.ok, "list b");
            let payload = list_b.data.expect("payload");
            let v: Value = serde_json::from_str(&payload.status).expect("json");
            let n = v
                .get("agents")
                .and_then(|a| a.as_array())
                .map(|a| a.len())
                .unwrap_or(0);
            assert_eq!(n, 1, "B should only have the default seeded agent");
            let list_a = agents_list(a);
            assert!(list_a.ok, "list a");
            let p2 = list_a.data.expect("payload");
            let v2: Value = serde_json::from_str(&p2.status).expect("json");
            let n2 = v2
                .get("agents")
                .and_then(|a| a.as_array())
                .map(|a| a.len())
                .unwrap_or(0);
            assert_eq!(n2, 2);
        });
    }

    #[test]
    fn agent_store_survives_cache_reset() {
        let station_client =
            &crate::application::station_runtime::client::StationClient::testing_unavailable();
        with_temp_storage_root(|| {
            let actor = "ptid:person:agent-persist";
            let created = agents_create(
                actor,
                AgentCreateInput {
                    data: json!({
                        "name": "coder",
                        "title": "t",
                        "chatConfig": "{\"workspace\":{\"root\":\"/tmp/work\",\"policy\":\"workspace-only\"},\"mcpServers\":[\"local\"],\"tools\":[\"local_file_read\"],\"skills\":[\"skill-a\"]}"
                    }),
                },
            );
            assert!(created.ok, "create persisted agent");
            let selected = agents_set_selected(
                actor,
                AgentSelectInput {
                    name: "coder".to_string(),
                },
            );
            assert!(selected.ok, "select persisted agent");

            reset_agent_stores_for_test();

            let selected_after_restart = agents_get_selected(actor);
            assert!(selected_after_restart.ok, "load selected after restart");
            let selected_payload = selected_after_restart.data.expect("selected payload");
            let selected_json: Value =
                serde_json::from_str(&selected_payload.status).expect("selected json");
            assert_eq!(
                selected_json.get("selectedAgent").and_then(Value::as_str),
                Some("coder")
            );

            let list = agents_list(actor);
            assert!(list.ok, "list after restart");
            let payload = list.data.expect("list payload");
            let value: Value = serde_json::from_str(&payload.status).expect("list json");
            let agents = value
                .get("agents")
                .and_then(Value::as_array)
                .expect("agents array");
            let coder = agents
                .iter()
                .find(|item| item.get("name").and_then(Value::as_str) == Some("coder"))
                .expect("persisted coder agent");
            let chat_config = coder
                .get("chatConfig")
                .and_then(Value::as_str)
                .expect("chat config");
            assert!(chat_config.contains("local_file_read"));
            assert!(chat_config.contains("skill-a"));
        });
    }

    #[test]
    fn default_agent_is_visible_configurable_and_persistent() {
        let station_client =
            &crate::application::station_runtime::client::StationClient::testing_unavailable();
        with_temp_storage_root(|| {
            let actor = "ptid:person:agent-default";
            let created = agents_create(
                actor,
                AgentCreateInput {
                    data: json!({ "name": "coder", "title": "Coder" }),
                },
            );
            assert!(created.ok, "create configurable default agent");
            let created_payload = created.data.expect("created payload");
            let created_json: Value =
                serde_json::from_str(&created_payload.status).expect("created json");
            let coder_id = created_json
                .get("id")
                .and_then(Value::as_str)
                .expect("coder id")
                .to_string();

            let default_before = agents_get_default(actor);
            assert!(default_before.ok, "get seeded default");
            let payload = default_before.data.expect("default payload");
            let value: Value = serde_json::from_str(&payload.status).expect("default json");
            assert_eq!(
                value.get("defaultAgent").and_then(Value::as_str),
                Some(DEFAULT_AGENT_NAME)
            );
            assert_eq!(
                value["agent"].get("isDefault").and_then(Value::as_bool),
                Some(true)
            );

            let set_default = agents_set_default(actor, AgentIdInput { id: coder_id });
            assert!(set_default.ok, "set default agent");

            reset_agent_stores_for_test();

            let list = agents_list(actor);
            assert!(list.ok, "list after default restart");
            let payload = list.data.expect("list payload");
            let value: Value = serde_json::from_str(&payload.status).expect("list json");
            assert_eq!(
                value.get("defaultAgent").and_then(Value::as_str),
                Some("coder")
            );
            let agents = value
                .get("agents")
                .and_then(Value::as_array)
                .expect("agents array");
            assert_eq!(
                agents
                    .iter()
                    .find(|item| item.get("name").and_then(Value::as_str) == Some("coder"))
                    .and_then(|item| item.get("isDefault"))
                    .and_then(Value::as_bool),
                Some(true)
            );
            assert_eq!(
                agents
                    .iter()
                    .find(
                        |item| item.get("name").and_then(Value::as_str) == Some(DEFAULT_AGENT_NAME)
                    )
                    .and_then(|item| item.get("isDefault"))
                    .and_then(Value::as_bool),
                Some(false)
            );
        });
    }

    #[test]
    fn deleting_default_agent_falls_back_without_clone_stealing_default() {
        let station_client =
            &crate::application::station_runtime::client::StationClient::testing_unavailable();
        with_temp_storage_root(|| {
            let actor = "ptid:person:agent-default-delete";
            let created = agents_create(
                actor,
                AgentCreateInput {
                    data: json!({ "name": "coder", "title": "Coder" }),
                },
            );
            assert!(created.ok, "create coder");
            let created_payload = created.data.expect("created payload");
            let created_json: Value =
                serde_json::from_str(&created_payload.status).expect("created json");
            let coder_id = created_json
                .get("id")
                .and_then(Value::as_str)
                .expect("coder id")
                .to_string();

            assert!(
                agents_set_default(
                    actor,
                    AgentIdInput {
                        id: coder_id.clone()
                    }
                )
                .ok
            );

            let cloned = agents_duplicate(
                actor,
                AgentDuplicateInput {
                    id: coder_id.clone(),
                    name: "coder copy".to_string(),
                },
            );
            assert!(cloned.ok, "clone should not become default");
            let cloned_json: Value =
                serde_json::from_str(&cloned.data.expect("clone payload").status)
                    .expect("clone json");
            assert_eq!(
                cloned_json.get("isDefault").and_then(Value::as_bool),
                Some(false)
            );

            let deleted = agents_delete(actor, AgentIdInput { id: coder_id });
            assert!(deleted.ok, "delete default");
            let default_after_delete = agents_get_default(actor);
            assert!(default_after_delete.ok, "fallback default exists");
            let value: Value =
                serde_json::from_str(&default_after_delete.data.expect("default payload").status)
                    .expect("default json");
            assert_eq!(
                value.get("defaultAgent").and_then(Value::as_str),
                Some(DEFAULT_AGENT_NAME)
            );
            assert_eq!(
                value["agent"].get("isDefault").and_then(Value::as_bool),
                Some(true)
            );
        });
    }

    #[test]
    fn deleting_selected_agent_restores_the_default_agent() {
        with_temp_storage_root(|| {
            let actor = "ptid:person:agent-selected-delete";
            let created = agents_create(
                actor,
                AgentCreateInput {
                    data: json!({ "name": "coder", "title": "Coder" }),
                },
            );
            assert!(created.ok, "create selected agent");
            let created_json: Value =
                serde_json::from_str(&created.data.expect("created payload").status)
                    .expect("created json");
            let coder_id = created_json
                .get("id")
                .and_then(Value::as_str)
                .expect("coder id")
                .to_string();

            assert!(
                agents_set_selected(
                    actor,
                    AgentSelectInput {
                        name: "coder".to_string(),
                    },
                )
                .ok,
                "select disposable agent"
            );
            assert!(
                agents_delete(actor, AgentIdInput { id: coder_id }).ok,
                "delete selected agent"
            );

            let selected = agents_get_selected(actor);
            assert!(selected.ok, "selected fallback exists");
            let selected_json: Value =
                serde_json::from_str(&selected.data.expect("selected payload").status)
                    .expect("selected json");
            assert_eq!(
                selected_json.get("selectedAgent").and_then(Value::as_str),
                Some(DEFAULT_AGENT_NAME)
            );
        });
    }

    #[test]
    fn pinned_favorite_and_order_survive_restart_with_partial_updates() {
        let station_client =
            &crate::application::station_runtime::client::StationClient::testing_unavailable();
        with_temp_storage_root(|| {
            let actor = "ptid:person:agent-order";
            let beta = agents_create(
                actor,
                AgentCreateInput {
                    data: json!({ "name": "beta", "title": "Beta" }),
                },
            );
            assert!(beta.ok, "create beta");
            let alpha = agents_create(
                actor,
                AgentCreateInput {
                    data: json!({ "name": "alpha", "title": "Alpha" }),
                },
            );
            assert!(alpha.ok, "create alpha");
            let alpha_json: Value =
                serde_json::from_str(&alpha.data.expect("alpha payload").status)
                    .expect("alpha json");
            let alpha_id = alpha_json
                .get("id")
                .and_then(Value::as_str)
                .expect("alpha id")
                .to_string();

            let updated = agents_update(
                actor,
                AgentUpdateInput {
                    id: alpha_id,
                    data: json!({ "pinned": true, "favorite": true }),
                },
            );
            assert!(updated.ok, "pin alpha");
            let updated_json: Value =
                serde_json::from_str(&updated.data.expect("updated payload").status)
                    .expect("updated json");
            assert_eq!(
                updated_json.get("title").and_then(Value::as_str),
                Some("Alpha")
            );
            assert_eq!(
                updated_json.get("pinned").and_then(Value::as_bool),
                Some(true)
            );
            assert_eq!(
                updated_json.get("favorite").and_then(Value::as_bool),
                Some(true)
            );

            reset_agent_stores_for_test();

            let list = agents_list(actor);
            assert!(list.ok, "list ordered agents");
            let payload = list.data.expect("list payload");
            let value: Value = serde_json::from_str(&payload.status).expect("list json");
            let agents = value
                .get("agents")
                .and_then(Value::as_array)
                .expect("agents array");
            assert_eq!(agents[0].get("name").and_then(Value::as_str), Some("alpha"));
            assert_eq!(agents[0].get("pinned").and_then(Value::as_bool), Some(true));
            assert_eq!(
                agents[0].get("favorite").and_then(Value::as_bool),
                Some(true)
            );
            assert_eq!(
                agents[1].get("name").and_then(Value::as_str),
                Some(DEFAULT_AGENT_NAME)
            );
            assert_eq!(agents[2].get("name").and_then(Value::as_str), Some("beta"));
        });
    }

    #[test]
    fn agent_duplicate_creates_distinct_identity() {
        let station_client =
            &crate::application::station_runtime::client::StationClient::testing_unavailable();
        with_temp_storage_root(|| {
            let actor = "ptid:person:agent-clone";
            let list = agents_list(actor);
            let payload = list.data.expect("list payload");
            let value: Value = serde_json::from_str(&payload.status).expect("list json");
            let source_id = value["agents"][0]["id"]
                .as_str()
                .expect("source id")
                .to_string();

            let cloned = agents_duplicate(
                actor,
                AgentDuplicateInput {
                    id: source_id.clone(),
                    name: "assistant-copy".to_string(),
                },
            );
            assert!(cloned.ok, "clone agent");
            let payload = cloned.data.expect("clone payload");
            let value: Value = serde_json::from_str(&payload.status).expect("clone json");
            assert_ne!(value["id"], source_id);
            assert_eq!(value["name"], "assistant-copy");
        });
    }
}
