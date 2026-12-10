//! Task-scoped native resources under the original device capability executor.
//! Cua owns the OS implementation and private-worker process. This adapter
//! binds that resource to the admitted request; it never runs a model or owns
//! Station task state.
mod host;
mod session;
mod tools;
pub(crate) mod control;
pub(crate) mod mirror;
pub(crate) mod window;
mod window_target;

use crate::application::tools::shell_process::ExecutionControl;
use crate::model::agent::ClientCapabilityRequest;
use serde::Serialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, OnceLock, Weak};

pub(crate) use host::configure;
pub(crate) use host::is_available;
pub(crate) use host::readiness;
pub(crate) use host::{mac_permissions, request_mac_permissions};
pub(crate) const SIDE_EFFECT_UNKNOWN: &str = "CLIENT_CAPABILITY_SIDE_EFFECT_UNKNOWN";

static BRIDGES: OnceLock<Mutex<HashMap<String, Weak<ComputerUseBridge>>>> = OnceLock::new();
/// The physical desktop is shared even when account/device identities differ.
static NATIVE_INPUT: Mutex<()> = Mutex::new(());

fn bridges() -> &'static Mutex<HashMap<String, Weak<ComputerUseBridge>>> {
    BRIDGES.get_or_init(|| Mutex::new(HashMap::new()))
}

pub(crate) struct ComputerUseBridge {
    actor_ptid: String,
    device_id: String,
    app: Option<tauri::AppHandle>,
    control_windows: Mutex<HashSet<String>>,
    sessions: Mutex<HashMap<session::TaskScope, Arc<session::ComputerSession>>>,
    /// Pipe-only composition tests model a grant without invoking TCC or OS input.
    #[cfg(test)]
    permission_probe: Mutex<Option<fn() -> bool>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ComputerUseSnapshot {
    pub session_ref: String,
    pub conversation_id: String,
    pub turn_id: String,
    pub attempt_id: String,
    pub state: String,
    pub app_name: String,
    pub window_title: String,
    pub tool_name: String,
    pub last_admitted_tool_call_id: String,
    pub error: Option<String>,
    pub retirement_reason: Option<String>,
    pub action_outcome_unknown: bool,
}

impl ComputerUseBridge {
    pub(crate) fn new(
        actor_ptid: &str,
        device_id: &str,
        app: Option<tauri::AppHandle>,
    ) -> Result<Arc<Self>, String> {
        if !actor_ptid.starts_with("ptid:") || device_id.is_empty() {
            return Err("COMPUTER_DEVICE_IDENTITY_REQUIRED".into());
        }
        let bridge = Arc::new(Self {
            actor_ptid: actor_ptid.into(),
            device_id: device_id.into(),
            app,
            control_windows: Mutex::new(HashSet::new()),
            sessions: Mutex::new(HashMap::new()),
            #[cfg(test)]
            permission_probe: Mutex::new(None),
        });
        let mut registry = bridges()
            .lock()
            .map_err(|_| "COMPUTER_REGISTRY_LOCK_FAILED")?;
        registry.retain(|_, entry| entry.strong_count() > 0);
        registry.insert(
            format!("{actor_ptid}\0{device_id}"),
            Arc::downgrade(&bridge),
        );
        Ok(bridge)
    }

    pub(crate) fn execute(
        &self,
        request: &ClientCapabilityRequest,
        arguments: &Value,
        control: Arc<ExecutionControl>,
        record_start: &mut dyn FnMut() -> Result<(), String>,
    ) -> Result<Value, String> {
        let scope = session::TaskScope::from_request(request, &self.device_id)?;
        if control.cancelled.load(std::sync::atomic::Ordering::Acquire) {
            return Err("CLIENT_CAPABILITY_EXECUTION_STOPPED".into());
        }
        control.remaining_execution_budget()?;
        #[cfg(test)]
        let permission = self.permission_probe.lock()
            .map_err(|_| "COMPUTER_PERMISSION_PROBE_LOCK_FAILED")?
            .unwrap_or(host::permissions_granted)();
        #[cfg(not(test))]
        let permission = host::permissions_granted();
        if !permission {
            return Err("COMPUTER_OS_PERMISSION_REQUIRED".into());
        }
        self.retire_sessions(|session| session.is_expired(), "resource_expired", false);
        let session = {
            let mut sessions = self
                .sessions
                .lock()
                .map_err(|_| "COMPUTER_SESSION_LOCK_FAILED")?;
            if sessions
                .values()
                .any(|session| session.retires_turn(&request.turn_id))
            {
                return Err("CLIENT_CAPABILITY_EXECUTION_STOPPED".into());
            }
            if let Some(session) = sessions.get(&scope) {
                session.clone()
            } else {
                if sessions.len() >= 4 {
                    return Err(
                        "COMPUTER_ACTIVE_TASK_LIMIT: finish or stop an existing native task".into(),
                    );
                }
                let session = Arc::new(session::ComputerSession::create(scope.clone())?);
                sessions.insert(scope, session.clone());
                session
            }
        };
        session.execute(
            request, arguments, control.clone(), &NATIVE_INPUT, record_start,
            &mut |snapshot, target| {
                if let Some(app) = &self.app {
                    window::attach(app, &self.actor_ptid, snapshot, target, control.clone(),
                        session.retirement_guard())?;
                    let mut windows = self.control_windows.lock()
                        .map_err(|_| "COMPUTER_WINDOW_LOCK_FAILED")?;
                    windows.retain(|session_ref| window::exists(app, session_ref));
                    windows.insert(snapshot.session_ref.clone());
                }
                Ok(())
            },
        )
    }

    pub(crate) fn end_turn(&self, turn_id: &str) {
        self.retire_sessions(|session| session.scope_turn_matches(turn_id), "turn_settled", true);
    }

    fn retire_sessions(
        &self,
        select: impl Fn(&session::ComputerSession) -> bool,
        reason: &str,
        task_settled: bool,
    ) {
        // Keep the original admission fence while shutdown runs outside the
        // registry lock. Settlement/expiry releases the registry slot; Cua's
        // cleanup thread and last-reference Drop still own failed shutdown.
        let retiring = match self.sessions.lock() {
            Ok(sessions) => sessions.iter()
                .filter(|(_, session)| select(session))
                .map(|(scope, session)| (scope.clone(), session.clone()))
                .collect::<Vec<_>>(),
            Err(_) => return,
        };
        for (scope, session) in retiring {
            match session.stop(reason) {
                Ok(snapshot) => {
                    tracing::info!(%reason, session_ref = %snapshot.session_ref, state = %snapshot.state,
                        "computer session retirement observed");
                    if let Some(app) = &self.app {
                        if task_settled {
                            window::publish_terminal(app, &self.actor_ptid, &snapshot);
                        } else {
                            window::release(app, &snapshot.session_ref);
                            window::publish(app, &self.actor_ptid, serde_json::json!({ "local": snapshot }));
                        }
                    }
                    if let Ok(mut sessions) = self.sessions.lock() {
                        if sessions.get(&scope).is_some_and(|owner| Arc::ptr_eq(owner, &session)) {
                            sessions.remove(&scope);
                        }
                    }
                }
                Err(error) => tracing::error!(%reason, %error, "computer session retirement failed"),
            }
        }
    }

    pub(crate) fn snapshots(&self) -> Result<Vec<ComputerUseSnapshot>, String> {
        self.sessions
            .lock()
            .map_err(|_| "COMPUTER_SESSION_LOCK_FAILED")?
            .values()
            .map(|session| session.snapshot())
            .collect()
    }

    pub(crate) fn shutdown(&self) {
        self.retire_sessions(|_| true, "worker_shutdown", false);
        if let Some(app) = &self.app {
            if let Ok(mut windows) = self.control_windows.lock() {
                for session_ref in windows.drain() {
                    window::release(app, &session_ref);
                }
            }
        }
    }
}

#[cfg(all(test, unix))]
mod retirement_tests;
#[cfg(all(test, unix))]
mod executor_tests;

impl Drop for ComputerUseBridge {
    fn drop(&mut self) {
        self.shutdown();
    }
}

pub(crate) fn snapshots(actor_ptid: &str) -> Result<Vec<ComputerUseSnapshot>, String> {
    let owners = retained_bridges()?;
    let mut output = Vec::new();
    for bridge in &owners {
        if bridge.actor_ptid != actor_ptid {
            continue;
        }
        output.extend(bridge.snapshots()?);
    }
    Ok(output)
}

pub(crate) fn set_paused(actor_ptid: &str, session_ref: &str, paused: bool) -> Result<(), String> {
    let owner = session_owner(actor_ptid, session_ref)?;
    owner.session.set_paused(paused)
}

/// Retain the retired native resource as an admission fence until the original
/// Turn settles (or its resource TTL expires). A lost Station response must not
/// permit a new worker for the same still-pending request scope.
pub(crate) fn stop_session(
    actor_ptid: &str,
    session_ref: &str,
) -> Result<ComputerUseSnapshot, String> {
    let owner = session_owner(actor_ptid, session_ref)?;
    let result = owner.session.stop("user_stopped");
    if let Some(app) = &owner.bridge.app {
        mirror::invalidate(app, session_ref, "COMPUTER_SESSION_STOPPED");
    }
    result
}

/// Observation never renews the original resource's execution or idle budget.
pub(super) fn observation_allowed(actor_ptid: &str, session_ref: &str) -> bool {
    session_owner(actor_ptid, session_ref).is_ok_and(|owner| owner.observation_allowed())
}

/// Upgrade all owners before releasing BRIDGES. Inspecting or filtering while
/// locked could drop a last strong owner and synchronously re-enter this registry.
fn retained_bridges() -> Result<Vec<Arc<ComputerUseBridge>>, String> {
    let registry = bridges().lock().map_err(|_| "COMPUTER_REGISTRY_LOCK_FAILED")?;
    Ok(registry.values().filter_map(Weak::upgrade).collect())
}

/// Holds the original executor through mirror publication. Its Drop can release
/// native views, so callers must acquire this before attachment/view locks and
/// retain it until those guards have gone.
pub(super) struct SessionOwner {
    bridge: Arc<ComputerUseBridge>,
    session: Arc<session::ComputerSession>,
}

impl SessionOwner {
    pub(super) fn observation_allowed(&self) -> bool {
        !self.session.is_expired()
            && !self.session.retirement_guard().load(std::sync::atomic::Ordering::Acquire)
            && self.session.snapshot().is_ok_and(|snapshot|
                matches!(snapshot.state.as_str(), "ready" | "running" | "pausing" | "paused"))
    }
}

pub(super) fn session_owner(actor_ptid: &str, session_ref: &str) -> Result<SessionOwner, String> {
    let owners = retained_bridges()?;
    for bridge in &owners {
        if bridge.actor_ptid != actor_ptid { continue; }
        let sessions = bridge.sessions.lock().map_err(|_| "COMPUTER_SESSION_LOCK_FAILED")?;
        if let Some(session) = sessions.values().find(|session| session.session_ref() == session_ref) {
            return Ok(SessionOwner { bridge: bridge.clone(), session: session.clone() });
        }
    }
    Err("COMPUTER_SESSION_NOT_FOUND".into())
}

pub(crate) fn stop_turn(actor_ptid: &str, turn_id: &str) {
    let refs = match snapshots(actor_ptid) {
        Ok(sessions) => sessions
            .into_iter()
            .filter(|session| session.turn_id == turn_id)
            .map(|session| session.session_ref)
            .collect::<Vec<_>>(),
        Err(_) => return,
    };
    for session_ref in refs {
        let _ = stop_session(actor_ptid, &session_ref);
    }
}

pub(crate) fn end_turn(actor_ptid: &str, turn_id: &str) {
    let owners = match retained_bridges() {
        Ok(owners) => owners,
        Err(_) => return,
    };
    for bridge in owners {
        if bridge.actor_ptid == actor_ptid { bridge.end_turn(turn_id); }
    }
}
