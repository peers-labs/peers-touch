use super::{host, tools, ComputerUseSnapshot, SIDE_EFFECT_UNKNOWN};
use crate::application::tools::shell_process::ExecutionControl;
use crate::model::agent::ClientCapabilityRequest;
use cua_driver_sdk::{
    ConfiguredDriverOptions, CuaDriver, CuaDriverSession, DriverError, PrivateWorkerOptions,
    RuntimeAuthorizationOptions, SessionPermissionMode, TrustedSessionOptions,
};
use serde_json::Value;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, TryLockError};
use std::time::{Duration, Instant};

#[derive(Clone, Hash, PartialEq, Eq)]
pub(super) struct TaskScope {
    capability_session_id: String,
    device_id: String,
    conversation_id: String,
    pub turn_id: String,
    attempt_id: String,
}

impl TaskScope {
    pub(super) fn from_request(
        request: &ClientCapabilityRequest,
        device: &str,
    ) -> Result<Self, String> {
        if request.target_device_id != device
            || [
                &request.capability_session_id,
                &request.conversation_id,
                &request.turn_id,
                &request.attempt_id,
            ]
            .iter()
            .any(|value| value.is_empty())
        {
            return Err("COMPUTER_TASK_SCOPE_MISMATCH".into());
        }
        Ok(Self {
            capability_session_id: request.capability_session_id.clone(),
            device_id: device.into(),
            conversation_id: request.conversation_id.clone(),
            turn_id: request.turn_id.clone(),
            attempt_id: request.attempt_id.clone(),
        })
    }
}

pub(super) struct ComputerSession {
    scope: TaskScope,
    driver: Arc<CuaDriver>,
    session: Arc<CuaDriverSession>,
    paused: AtomicBool,
    stopping: Arc<AtomicBool>,
    started: Instant,
    last_use: Mutex<Instant>,
    snapshot: Mutex<ComputerUseSnapshot>,
    windows: Mutex<tools::WindowReferences>,
}

impl ComputerSession {
    pub(super) fn create(scope: TaskScope) -> Result<Self, String> {
        let binary = host::binary()?;
        let driver = CuaDriver::create_private_worker(PrivateWorkerOptions {
            binary_path: binary.path.to_string_lossy().into_owned(),
            host_bundle_id: binary.host_bundle_id,
            startup_timeout_ms: Some(5_000),
            shutdown_timeout_ms: Some(2_000),
            configured_driver: ConfiguredDriverOptions {
                claude_code_compatibility: false,
                authorization: RuntimeAuthorizationOptions {
                    allowed_modes: vec![SessionPermissionMode::Standard],
                    compatibility_mode: SessionPermissionMode::Standard,
                    compatibility_capability_manifest_path: None,
                    compatibility_bounded_manifest_path: None,
                    unrestricted_acknowledged: false,
                    max_session_ttl_seconds: 1_800,
                    max_idle_ttl_seconds: 300,
                },
            },
            environment: Vec::new(),
            inherit_stderr: false,
        })
        .map_err(driver_error)?;
        Self::from_driver(scope, driver)
    }

    pub(super) fn from_driver(scope: TaskScope, driver: Arc<CuaDriver>) -> Result<Self, String> {
        let session_ref = format!("computer_{}", ulid::Ulid::new());
        let session = driver
            .create_trusted_session(TrustedSessionOptions {
                public_session: session_ref.clone(),
                mode: SessionPermissionMode::Standard,
                ttl_seconds: 1_800,
                idle_ttl_seconds: 300,
                capability_manifest_path: None,
                bounded_manifest_path: None,
            })
            .map_err(driver_error)?;
        Ok(Self {
            snapshot: Mutex::new(ComputerUseSnapshot {
                session_ref,
                conversation_id: scope.conversation_id.clone(),
                turn_id: scope.turn_id.clone(),
                attempt_id: scope.attempt_id.clone(),
                state: "ready".into(),
                app_name: String::new(),
                window_title: String::new(),
                tool_name: String::new(),
                last_admitted_tool_call_id: String::new(),
                error: None,
                retirement_reason: None,
                action_outcome_unknown: false,
            }),
            scope,
            driver,
            session,
            paused: AtomicBool::new(false),
            stopping: Arc::new(AtomicBool::new(false)),
            started: Instant::now(),
            last_use: Mutex::new(Instant::now()),
            windows: Mutex::new(tools::WindowReferences::default()),
        })
    }

    pub(super) fn session_ref(&self) -> String {
        self.snapshot
            .lock()
            .map(|snapshot| snapshot.session_ref.clone())
            .unwrap_or_default()
    }

    pub(super) fn snapshot(&self) -> Result<ComputerUseSnapshot, String> {
        self.snapshot
            .lock()
            .map(|snapshot| snapshot.clone())
            .map_err(|_| "COMPUTER_STATUS_LOCK_FAILED".into())
    }

    pub(super) fn is_expired(&self) -> bool {
        self.started.elapsed() >= Duration::from_secs(1_800)
            || self
                .last_use
                .lock()
                .map_or(true, |last| last.elapsed() >= Duration::from_secs(300))
    }

    pub(super) fn retires_turn(&self, turn_id: &str) -> bool {
        self.scope_turn_matches(turn_id) && self.stopping.load(Ordering::Acquire)
    }

    pub(super) fn scope_turn_matches(&self, turn_id: &str) -> bool {
        self.scope.turn_id == turn_id
    }

    pub(super) fn retirement_guard(&self) -> Arc<AtomicBool> {
        self.stopping.clone()
    }

    pub(super) fn set_paused(&self, paused: bool) -> Result<(), String> {
        // Admission and pause share this boundary. Once admission crosses it,
        // the current action must finish before "paused" can be reported.
        let mut snapshot = self
            .snapshot
            .lock()
            .map_err(|_| "COMPUTER_STATUS_LOCK_FAILED")?;
        if self.stopping.load(Ordering::Acquire) {
            return Err("COMPUTER_SESSION_STOPPED".into());
        }
        self.paused.store(paused, Ordering::Release);
        snapshot.state = match (paused, snapshot.state.as_str()) {
            (true, "running" | "pausing") => "pausing",
            (false, "running" | "pausing") => "running",
            (true, _) => "paused",
            (false, _) => "ready",
        }
        .into();
        Ok(())
    }

    pub(super) fn stop(&self, reason: &str) -> Result<ComputerUseSnapshot, String> {
        {
            let mut snapshot = self
                .snapshot
                .lock()
                .map_err(|_| "COMPUTER_STATUS_LOCK_FAILED")?;
            // Private-worker shutdown is one-shot. After its latch is set,
            // Cua owns cleanup; another call cannot confirm graceful exit.
            if self.stopping.swap(true, Ordering::AcqRel) {
                return Ok(snapshot.clone());
            }
            snapshot.action_outcome_unknown |=
                matches!(snapshot.state.as_str(), "running" | "pausing");
            snapshot.state = "stopping".into();
            snapshot.error = None;
            snapshot
                .retirement_reason
                .get_or_insert_with(|| reason.into());
        }
        // Terminal SSE callbacks and Drop may already run inside Tokio. The
        // SDK's bounded async shutdown must not nest block_on in that runtime.
        let result = std::thread::scope(|scope| {
            std::thread::Builder::new()
                .name("computer-use-stop".into())
                .spawn_scoped(scope, || {
                    tauri::async_runtime::block_on(self.driver.shutdown())
                        .map_err(|error| error.to_string())
                })
                .map_err(|error| error.to_string())?
                .join()
                .map_err(|_| "COMPUTER_SHUTDOWN_THREAD_FAILED".to_string())?
        });
        self.set_state(
            if result.is_ok() {
                "stopped"
            } else {
                "stop_unconfirmed"
            },
            result.err().map(|error| error.to_string()),
        );
        self.snapshot()
    }

    fn check(&self, control: &ExecutionControl) -> Result<(), String> {
        if self.stopping.load(Ordering::Acquire) || control.cancelled.load(Ordering::Acquire) {
            return Err("CLIENT_CAPABILITY_EXECUTION_STOPPED".into());
        }
        control.remaining_execution_budget()?;
        if self.started.elapsed() >= Duration::from_secs(1_800) {
            return Err("COMPUTER_SESSION_EXPIRED".into());
        }
        Ok(())
    }

    fn set_state(&self, state: &str, error: Option<String>) {
        if let Ok(mut snapshot) = self.snapshot.lock() {
            snapshot.state = state.into();
            snapshot.error = error;
        }
    }

    pub(super) fn execute(
        &self,
        request: &ClientCapabilityRequest,
        arguments: &Value,
        control: Arc<ExecutionControl>,
        input: &Mutex<()>,
        record_start: &mut dyn FnMut() -> Result<(), String>,
        attach: &mut dyn FnMut(&ComputerUseSnapshot, &tools::NativeWindow) -> Result<(), String>,
    ) -> Result<Value, String> {
        if TaskScope::from_request(request, &self.scope.device_id)? != self.scope {
            return Err("COMPUTER_TASK_SCOPE_MISMATCH".into());
        }
        self.check(&control)?;
        let (name, arguments, window) = {
            let windows = self
                .windows
                .lock()
                .map_err(|_| "COMPUTER_WINDOWS_LOCK_FAILED")?;
            tools::prepare(&request.tool_name, arguments, &windows, &self.session_ref())?
        };
        // Wait before dispatch, without extending the original signed deadline.
        let _input = loop {
            self.check(&control)?;
            if !self.paused.load(Ordering::Acquire) {
                match input.try_lock() {
                    Ok(guard) => {
                        let mut snapshot = self
                            .snapshot
                            .lock()
                            .map_err(|_| "COMPUTER_STATUS_LOCK_FAILED")?;
                        self.check(&control)?;
                        if !self.paused.load(Ordering::Acquire) {
                            record_start()?;
                            snapshot.last_admitted_tool_call_id = request.tool_call_id.clone();
                            snapshot.tool_name = request.tool_name.clone();
                            snapshot.state = "running".into();
                            snapshot.error = None;
                            if let Some(window) = window.as_ref() {
                                snapshot.app_name = window.app_name.clone();
                                snapshot.window_title = window.title.clone();
                            }
                            break guard;
                        }
                    }
                    Err(TryLockError::Poisoned(_)) => {
                        return Err("COMPUTER_INPUT_LOCK_FAILED".into())
                    }
                    Err(TryLockError::WouldBlock) => {}
                }
            }
            std::thread::sleep(Duration::from_millis(25));
        };
        // Discovery has no target UI. Only the admitted exact window owns a
        // wrapper, and native presentation finishes before sending its action.
        if let Some(window) = window.as_ref() {
            if let Err(error) = attach(&self.snapshot()?, window) {
                if !self.stopping.load(Ordering::Acquire) {
                    self.set_state("unavailable", Some(error.clone()));
                }
                return Err(error);
            }
        }
        // Presentation can wait for AppKit. Preserve the original admission
        // deadline and cancellation before the SDK gets its first poll.
        self.check(&control)?;
        *self
            .last_use
            .lock()
            .map_err(|_| "COMPUTER_SESSION_LOCK_FAILED")? = Instant::now();
        let result = tauri::async_runtime::block_on(async {
            let call = self.session.call_tool(name.into(), arguments.to_string());
            tokio::pin!(call);
            loop {
                tokio::select! {
                    biased;
                    result = &mut call => break result.map_err(driver_error),
                    _ = tokio::time::sleep(Duration::from_millis(25)) => {
                        if self.check(&control).is_err() {
                            // The SDK retires and reaps this task's worker. An
                            // already-transmitted OS action cannot be replayed.
                            let stopped = self.driver.shutdown().await;
                            self.stopping.store(true, Ordering::Release);
                            if let Ok(mut snapshot) = self.snapshot.lock() {
                                snapshot.retirement_reason = Some("execution_interrupted".into());
                                snapshot.action_outcome_unknown = true;
                            }
                            self.set_state(if stopped.is_ok() { "stopped" } else { "stop_unconfirmed" },
                                stopped.err().map(|error| error.to_string()));
                            break Err(SIDE_EFFECT_UNKNOWN.into());
                        }
                    }
                }
            }
        });
        match result {
            Ok(result) => {
                {
                    let mut snapshot = self
                        .snapshot
                        .lock()
                        .map_err(|_| "COMPUTER_STATUS_LOCK_FAILED")?;
                    if self.stopping.load(Ordering::Acquire) {
                        return Err(SIDE_EFFECT_UNKNOWN.into());
                    }
                    snapshot.state = if self.paused.load(Ordering::Acquire) {
                        "paused"
                    } else if result.is_error {
                        "unavailable"
                    } else {
                        "ready"
                    }
                    .into();
                    snapshot.error = result.error_code.clone();
                }
                let mut windows = self
                    .windows
                    .lock()
                    .map_err(|_| "COMPUTER_WINDOWS_LOCK_FAILED")?;
                tools::normalize(request, name, result, &mut windows, &control)
            }
            Err(error) => {
                if error == SIDE_EFFECT_UNKNOWN {
                    let _ = self.stop("execution_interrupted");
                } else if !self.stopping.load(Ordering::Acquire) {
                    self.set_state("unavailable", Some(error.clone()));
                }
                Err(error)
            }
        }
    }
}

impl Drop for ComputerSession {
    fn drop(&mut self) {
        let _ = self.stop("resource_released");
    }
}

fn driver_error(error: DriverError) -> String {
    match error {
        DriverError::ActionInterrupted {
            completion: cua_driver_sdk::worker::ActionCompletion::Unknown,
            ..
        } => SIDE_EFFECT_UNKNOWN.into(),
        other => format!("COMPUTER_DRIVER_FAILURE: {other}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn task_scope_requires_original_device_and_complete_attempt() {
        let mut request = ClientCapabilityRequest {
            target_device_id: "device".into(),
            capability_session_id: "lease".into(),
            conversation_id: "conversation".into(),
            turn_id: "turn".into(),
            attempt_id: "attempt".into(),
            ..Default::default()
        };
        assert!(TaskScope::from_request(&request, "other-device").is_err());
        let original = TaskScope::from_request(&request, "device").unwrap();
        request.attempt_id = "other-attempt".into();
        assert!(TaskScope::from_request(&request, "device").unwrap() != original);
        request.attempt_id.clear();
        assert!(TaskScope::from_request(&request, "device").is_err());
    }
}
