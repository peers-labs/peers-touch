// TW-D6 model-callable browser tools.
//
// Adapter between the client capability executor (sync, dispatched by
// capability id) and the managed browser worker. The worker remains the only
// owner of the CDP host and control lease; this module only:
//   1. resolves the task-bound agent session (creating it + the Station truth
//      row on first use),
//   2. forwards one tool action,
//   3. returns a bounded model-facing observation.
// Recoverable page outcomes (human takeover held, stale snapshot ref) stay
// bounded business results so the model can wait/re-observe instead of
// terminating the turn; only infrastructure faults become executor errors.
use crate::application::agent_browser_session;
use client_capability_core::resource_registry::ResourceRegistry;
use crate::application::station_runtime::client::StationClient;
use crate::error::AppResult;
use crate::model::agent::v1 as agent;
use prost::Message;
use serde_json::{json, Value};
use tauri::AppHandle;
use ulid::Ulid;
use std::sync::Arc;
use std::time::Duration;
use client_capability_core::control::ExecutionControl;

use super::{BrowserError, SnapshotResult};
use super::agent_execution::{AgentExecution, was_stopped};

/// Station-facing context the executor needs to bind agent-created browser
/// sessions to the owning task/device/account. Cloned per worker registration.
pub(crate) struct AgentBrowserBridge {
    app: AppHandle,
    station: StationClient,
    token: String,
    device_id: String,
    resources: ResourceRegistry,
}

impl AgentBrowserBridge {
    pub(crate) fn new(
        app: AppHandle,
        station: StationClient,
        token: String,
        device_id: String,
        resources: ResourceRegistry,
    ) -> Self {
        Self {
            app,
            station,
            token,
            device_id,
            resources,
        }
    }

    /// Executes one dispatched browser capability. `tool_name` is the
    /// model-facing name (browser_navigate/snapshot/screenshot/click/fill/
    /// submit); `arguments` is the model tool input; conversation/turn come
    /// from the signed dispatch envelope.
    pub(crate) fn execute(
        &self,
        request: &agent::ClientCapabilityRequest,
        arguments: &Value,
        control: Option<Arc<ExecutionControl>>,
    ) -> Result<Value, String> {
        if request.target_device_id != self.device_id || request.conversation_id.is_empty() {
            return Err("BROWSER_TASK_SCOPE_MISMATCH".to_string());
        }
        let execution = AgentExecution::from_request(request, control)?;
        execution.check().map_err(browser_exec_error)?;
        let (session_id, tab_id) = self.resolve_tab(
            arguments, request.tool_name == "browser_navigate", request, &execution,
        )?;
        let mutation = super::debug_tools::mutates(&request.tool_name, arguments);
        let scope = self.station.active_scope().ok_or("BROWSER_STATION_SCOPE_UNAVAILABLE")?;
        let _control = match block_on(execution.run(super::acquire_dispatched_agent_control(&session_id, &scope, request, mutation))) {
            Ok(guard) => guard,
            Err(error) => return business_or_exec_error(error),
        };
        let recovery = request.tool_name == "browser_navigate"
            || (request.tool_name == "browser_history" && arguments.get("action").and_then(Value::as_str) == Some("reload"));
        if let Err(error) = super::require_execution_state(&session_id, &tab_id, mutation, recovery) {
            return business_or_exec_error(error);
        }
        let mut scoped = arguments.clone();
        let scoped_object = scoped.as_object_mut().ok_or_else(|| "BROWSER_ARGUMENTS_REQUIRED".to_string())?;
        scoped_object.insert("session_id".to_string(), json!(session_id.clone()));
        scoped_object.insert("tab_id".to_string(), json!(tab_id.clone()));
        let arguments = &scoped;
        let result = match request.tool_name.as_str() {
            "browser_navigate" => self.navigate(arguments, request, &execution),
            "browser_snapshot" => self.snapshot_existing(arguments, request, &execution),
            "browser_screenshot" => self.screenshot(arguments, request, &execution),
            "browser_click" => self.interact("click", arguments, request, &execution),
            "browser_fill" => self.interact("fill", arguments, request, &execution),
            "browser_submit" => self.interact("submit", arguments, request, &execution),
            _ => self.debug(arguments, request, &execution),
        };
        let result = result.and_then(|value| {
            execution.check().map_err(browser_exec_error)?;
            Ok(value)
        });
        if result.as_ref().is_err_and(|error| was_stopped(error)) {
            let stopped = block_on(async {
                tokio::time::timeout(
                    Duration::from_secs(2), super::stop_agent_action(&self.app, &session_id, &tab_id),
                ).await
            });
            match stopped {
                Ok(Ok(meta)) => self.report_tabs(&session_id, &meta, request)
                    .map_err(|error| format!("BROWSER_STOP_UNCONFIRMED: {error}"))?,
                Ok(Err(error)) => return Err(format!("BROWSER_STOP_UNCONFIRMED: {}", browser_exec_error(error))),
                Err(_) => return Err("BROWSER_STOP_UNCONFIRMED: page stop acknowledgement timed out".to_string()),
            }
        }
        result
    }

    fn debug(&self, arguments: &Value, request: &agent::ClientCapabilityRequest, execution: &AgentExecution)
        -> Result<Value, String>
    {
        let (session_id, tab_id) = self.resolve_tab(arguments, false, request, execution)?;
        let (value, meta) = match block_on(execution.run(super::debug_tools::execute(
            &session_id, &tab_id, &request.tool_name, arguments,
        ))) {
            Ok(result) => result, Err(error) => return business_or_exec_error(error),
        };
        self.report_tabs(&session_id, &meta, request)?;
        Ok(json!({ "session_id": session_id, "tab_id": meta.tab_id, "generation": meta.generation,
            "untrusted_page_data": value }))
    }

    fn navigate(
        &self,
        arguments: &Value,
        request: &agent::ClientCapabilityRequest,
        execution: &AgentExecution,
    ) -> Result<Value, String> {
        let url = require_string(arguments, "url")?;
        let (session_id, tab_id) = self.resolve_tab(arguments, true, request, execution)?;
        let meta = match block_on(execution.run(super::navigate(
            self.app.clone(),
            &session_id,
            tab_id.clone(),
            url.to_string(),
        ))) {
            Ok(meta) => meta,
            Err(error) => return business_or_exec_error(error),
        };
        self.report_tabs(&session_id, &meta, request)?;
        let snapshot = match block_on(execution.run(super::snapshot(&session_id, tab_id))) {
            Ok(snapshot) => snapshot,
            Err(error) => return business_or_exec_error(error),
        };
        Ok(observation_json(&session_id, snapshot))
    }

    fn snapshot_existing(
        &self,
        arguments: &Value,
        request: &agent::ClientCapabilityRequest,
        execution: &AgentExecution,
    ) -> Result<Value, String> {
        let (session_id, tab_id) = self.resolve_tab(arguments, false, request, execution)?;
        let snapshot = match block_on(execution.run(super::snapshot(&session_id, tab_id))) {
            Ok(snapshot) => snapshot,
            Err(error) => return business_or_exec_error(error),
        };
        self.report_tabs(&session_id, &snapshot.tab, request)?;
        Ok(observation_json(&session_id, snapshot))
    }

    fn screenshot(
        &self,
        arguments: &Value,
        request: &agent::ClientCapabilityRequest,
        execution: &AgentExecution,
    ) -> Result<Value, String> {
        let (session_id, tab_id) = self.resolve_tab(arguments, false, request, execution)?;
        let (bytes, meta) = match block_on(execution.run(super::capture_screenshot(&session_id, tab_id.clone()))) {
            Ok(capture) => capture,
            Err(error) => return business_or_exec_error(error),
        };
        self.report_tabs(&session_id, &meta, request)?;
        execution.check().map_err(browser_exec_error)?;
        let source = agent::BrowserArtifactSource {
            conversation_id: request.conversation_id.clone(),
            turn_id: request.turn_id.clone(),
            attempt_id: request.attempt_id.clone(),
            tool_call_id: request.tool_call_id.clone(),
            device_id: request.target_device_id.clone(),
            capability_session_id: request.capability_session_id.clone(),
            browser_session_id: session_id.clone(),
            tab_id: tab_id.clone(),
            generation: meta.generation,
        };
        let local = self.resources.store_browser_artifact(&bytes, source)?;
        super::acknowledge_fresh_screenshot(&session_id)
            .map_err(|error| format!("{}: {}", error.code, error.message))?;
        Ok(json!({
            "captured": true,
            "mime": "image/png",
            "byte_size": local.size,
            "session_id": session_id,
            "tab_id": tab_id.clone(),
            "generation": meta.generation,
            "artifacts": [{
                "client_local_ref": local.artifact_ref, "name": local.name,
                "sha256": local.sha256, "size": local.size, "mime_type": local.mime_type,
            }],
        }))
    }

    fn interact(
        &self,
        action: &str,
        arguments: &Value,
        request: &agent::ClientCapabilityRequest,
        execution: &AgentExecution,
    ) -> Result<Value, String> {
        let element_ref = require_string(arguments, "element_ref")?;
        let snapshot_ref = require_string(arguments, "snapshot_ref")?;
        if !element_ref.starts_with(&format!("{snapshot_ref}-")) {
            return Ok(business_result(
                "BROWSER_SNAPSHOT_REF_STALE",
                "element_ref does not belong to snapshot_ref; re-snapshot and retry",
            ));
        }
        let (session_id, tab_id) = self.resolve_tab(arguments, false, request, execution)?;
        let action_result = match action {
            "click" => block_on(execution.run(super::click(
                self.app.clone(),
                &session_id,
                tab_id.clone(),
                element_ref.to_string(),
            ))),
            "fill" => {
                let value = require_string(arguments, "value")?;
                block_on(execution.run(super::fill(
                    self.app.clone(),
                    &session_id,
                    tab_id.clone(),
                    element_ref.to_string(),
                    value.to_string(),
                )))
            }
            "submit" => block_on(execution.run(super::submit(
                self.app.clone(),
                &session_id,
                tab_id.clone(),
                element_ref.to_string(),
            ))),
            other => return Err(format!("BROWSER_INTERACTION_UNSUPPORTED: {other}")),
        };
        let meta = match action_result {
            Ok(meta) => meta,
            Err(error) => return business_or_exec_error(error),
        };
        self.report_tabs(&session_id, &meta, request)?;
        // Every interaction invalidates the observation generation; return the
        // post-action observation so the model continues from current truth.
        let snapshot = match block_on(execution.run(super::snapshot(&session_id, tab_id))) {
            Ok(snapshot) => snapshot,
            Err(error) => return business_or_exec_error(error),
        };
        Ok(observation_json(&session_id, snapshot))
    }

    fn resolve_tab(
        &self,
        arguments: &Value,
        allow_create: bool,
        request: &agent::ClientCapabilityRequest,
        execution: &AgentExecution,
    ) -> Result<(String, String), String> {
        execution.check().map_err(browser_exec_error)?;
        if let Some(session_id) = arguments
            .get("session_id")
            .and_then(|v| v.as_str())
            .filter(|v| !v.is_empty())
        {
            let owned = self.owned_session(session_id, request)?;
            let tabs = block_on(execution.run(super::list_tabs(session_id)))
                .map_err(|error| format!("{}: {}", error.code, error.message))?;
            let requested = arguments
                .get("tab_id")
                .and_then(Value::as_str)
                .filter(|id| !id.is_empty());
            let tab = tabs
                .iter()
                .find(|tab| {
                    requested.is_none_or(|id| tab.tab_id == id)
                        && owned.tabs.iter().any(|row| row.tab_id == tab.tab_id)
                })
                .ok_or_else(|| {
                    "BROWSER_TAB_REQUIRED: no owned live tab in this task".to_string()
                })?;
            return Ok((session_id.to_string(), tab.tab_id.clone()));
        }
        if !allow_create {
            return Err(
                "BROWSER_SESSION_REQUIRED: call browser_navigate to open the task browser first"
                    .to_string(),
            );
        }
        let session_id = format!("brows-{}", Ulid::new().to_string());
        let meta = block_on(execution.run(super::create_session(self.app.clone(), session_id.clone())))
            .map_err(|error| format!("{}: {}", error.code, error.message))?;
        let setup = (|| {
            let tab = meta
                .tabs
                .first()
                .ok_or_else(|| "BROWSER_EXECUTION_FAILED: new session has no tab".to_string())?;
            self.register_station(&session_id, request)?;
            self.report_tabs(&session_id, tab, request)?;
            Ok((session_id.clone(), tab.tab_id.clone()))
        })();
        if setup.is_err() {
            let _ = block_on(super::remove_session(self.app.clone(), &session_id));
            let _ = agent_browser_session::remove(
                &self.station,
                &self.token,
                &agent::RemoveBrowserSessionRequest { session_id },
            );
        }
        setup
    }

    fn owned_session(
        &self,
        session_id: &str,
        request: &agent::ClientCapabilityRequest,
    ) -> Result<agent::BrowserSession, String> {
        let response: agent::ListBrowserSessionsResponse =
            decode_station(agent_browser_session::list(
                &self.station,
                &self.token,
                &agent::ListBrowserSessionsRequest {
                    conversation_id: request.conversation_id.clone(),
                    session_id: session_id.to_string(),
                },
            ))?;
        let session = response
            .sessions
            .into_iter()
            .find(|row| row.session_id == session_id)
            .ok_or_else(|| "BROWSER_SESSION_SCOPE_MISMATCH".to_string())?;
        self.validate_session(&session, session_id, request)?;
        let scope = self.station.active_scope().ok_or("BROWSER_STATION_SCOPE_UNAVAILABLE")?;
        super::observe_handoff_session(&scope, &self.device_id, &session).map_err(browser_exec_error)?;
        Ok(session)
    }

    fn validate_session(
        &self,
        session: &agent::BrowserSession,
        session_id: &str,
        request: &agent::ClientCapabilityRequest,
    ) -> Result<(), String> {
        if session.session_id != session_id
            || session.conversation_id != request.conversation_id
            || session.device_id != self.device_id
            || session.status != agent::BrowserSessionStatus::Active as i32
        {
            return Err("BROWSER_SESSION_SCOPE_MISMATCH".to_string());
        }
        if session.lease != agent::BrowserControlLease::Agent as i32 {
            return Err(
                "BROWSER_HUMAN_TAKEOVER_HELD: return browser control before continuing".to_string(),
            );
        }
        if session.lease_version != request.browser_lease_version {
            return Err("BROWSER_CONTROL_LEASE_STALE: re-observe the returned task browser".to_string());
        }
        Ok(())
    }

    fn register_station(
        &self,
        session_id: &str,
        request: &agent::ClientCapabilityRequest,
    ) -> Result<(), String> {
        let engine = super::host_engine();
        let response: agent::CreateBrowserSessionResponse =
            decode_station(agent_browser_session::create(
                &self.station,
                &self.token,
                &agent::CreateBrowserSessionRequest {
                    session_id: session_id.to_string(),
                    conversation_id: request.conversation_id.clone(),
                    turn_id: request.turn_id.clone(),
                    device_id: self.device_id.clone(),
                    engine,
                },
            ))?;
        let session = response
            .session
            .ok_or_else(|| "BROWSER_STATION_BINDING_MISSING".to_string())?;
        self.validate_session(&session, session_id, request)
    }

    fn report_tabs(
        &self,
        session_id: &str,
        captured: &super::TabMeta,
        request: &agent::ClientCapabilityRequest,
    ) -> Result<(), String> {
        self.owned_session(session_id, request)?;
        let tabs = block_on(super::list_tabs(session_id))
            .map_err(|error| format!("{}: {}", error.code, error.message))?;
        if !tabs
            .iter()
            .any(|tab| tab.tab_id == captured.tab_id && tab.generation == captured.generation)
        {
            return Err("BROWSER_SNAPSHOT_REF_STALE: page changed during capture".to_string());
        }
        let response: agent::UpdateBrowserSessionResponse =
            decode_station(agent_browser_session::update(
                &self.station,
                &self.token,
                &agent::UpdateBrowserSessionRequest {
                    session_id: session_id.to_string(),
                    status: agent::BrowserSessionStatus::Active as i32,
                    lease: agent::BrowserControlLease::Agent as i32,
                    expected_lease_version: request.browser_lease_version,
                    tabs: {
                        let mapped: Vec<agent::BrowserTab> = tabs
                            .into_iter()
                            .map(|tab| agent::BrowserTab {
                                tab_id: tab.tab_id,
                                generation: tab.generation,
                                url: tab.url,
                                title: tab.title,
                            })
                            .collect();
                        mapped
                    },
                    ..Default::default()
                },
            ))?;
        let session = response
            .session
            .ok_or_else(|| "BROWSER_STATION_BINDING_MISSING".to_string())?;
        self.validate_session(&session, session_id, request)?;
        if !session
            .tabs
            .iter()
            .any(|tab| tab.tab_id == captured.tab_id && tab.generation == captured.generation)
        {
            return Err("BROWSER_STATION_CAPTURE_NOT_ACKNOWLEDGED".to_string());
        }
        Ok(())
    }
}

fn decode_station<T: Message + Default>(result: AppResult<Vec<u8>>) -> Result<T, String> {
    if !result.ok {
        return Err(format!(
            "BROWSER_STATION_REQUEST_FAILED: {:?}",
            result.error
        ));
    }
    let data = result
        .data
        .ok_or_else(|| "BROWSER_STATION_RESPONSE_MISSING".to_string())?;
    T::decode(data.as_slice()).map_err(|_| "BROWSER_STATION_RESPONSE_INVALID".to_string())
}

fn block_on<F: std::future::Future>(future: F) -> F::Output {
    tauri::async_runtime::block_on(future)
}

fn browser_exec_error(error: BrowserError) -> String {
    format!("{}: {}", error.code, error.message)
}

fn require_string<'a>(arguments: &'a Value, key: &str) -> Result<&'a str, String> {
    arguments
        .get(key)
        .and_then(|v| v.as_str())
        .filter(|v| !v.trim().is_empty())
        .ok_or_else(|| format!("BROWSER_INVALID_ARGUMENT: {key} is required"))
}

/// Recoverable page/lease outcomes stay bounded so the model adapts; host and
/// argument faults are executor errors.
fn business_or_exec_error(error: BrowserError) -> Result<Value, String> {
    match error.code {
        "BROWSER_HUMAN_TAKEOVER_HELD" | "BROWSER_SNAPSHOT_REF_STALE" |
        "BROWSER_CONTROL_LEASE_STALE" | "BROWSER_FRESH_SCREENSHOT_REQUIRED" | "BROWSER_STOP_UNCONFIRMED" => {
            Ok(business_result(error.code, &error.message))
        }
        _ => Err(format!("{}: {}", error.code, error.message)),
    }
}

fn business_result(code: &str, message: &str) -> Value {
    json!({
        "is_error": true,
        "error_code": code,
        "error": message,
    })
}

fn observation_json(session_id: &str, snapshot: SnapshotResult) -> Value {
    json!({
        "session_id": session_id,
        "tab_id": snapshot.tab.tab_id,
        "url": snapshot.tab.url,
        "title": snapshot.tab.title,
        "generation": snapshot.tab.generation,
        "snapshot_ref": format!("g{}", snapshot.tab.generation),
        "lease": snapshot.lease,
        "text": snapshot.text,
        "elements": snapshot.elements.iter().map(element_json).collect::<Vec<_>>(),
    })
}

fn element_json(element: &super::ElementInfo) -> Value {
    json!({
        "ref": element.ref_id,
        "tag": element.tag,
        "input_type": element.input_type,
        "role": element.role,
        "name": element.name,
    })
}
