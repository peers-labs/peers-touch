//! Piped processes are resources of the existing TerminalSession owner.
//! The capability executor supplies identity/grants; this module cannot
//! admit Turns or alter the original start receipt.
use super::{now_ms, registry, Lifecycle, OutputRing, TerminalMeta, TerminalRead, TerminalResource};
use crate::application::tools::shell_command::prepare_command;
use crate::application::tools::shell_process::{
    OwnedPipe, PipeBudget, ProcessTree, CLEANUP_TAIL,
};
use client_capability_core::control::ExecutionControl;
use crate::application::tools::{ShellMode, ToolError};
use crate::model::agent::{
    ClientCapabilityRequest, TerminalProcessControl, TerminalProcessIdentity,
    TerminalProcessObservation, TerminalSessionStatus,
};
use base64::Engine;
use serde_json::{json, Value};
use std::io::Read;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

const MAX_BACKGROUND_SESSIONS: usize = 16;
const READ_LIMIT: usize = 8 * 1024;

fn worker_generation() -> &'static str {
    static GENERATION: OnceLock<String> = OnceLock::new();
    GENERATION.get_or_init(|| ulid::Ulid::new().to_string())
}

pub(crate) struct BackgroundSession {
    actor_ptid: String,
    identity: TerminalProcessIdentity,
    command: String,
    args: Vec<String>,
    cwd: String,
    pid: u32,
    started_at_ms: u64,
    ring: Mutex<OutputRing>,
    observation: Mutex<TerminalProcessObservation>,
    stopped: AtomicBool,
    acknowledged: AtomicBool,
    next_observation_at_ms: AtomicU64,
    retry_count: AtomicU32,
    monitor: Mutex<Option<JoinHandle<()>>>,
}

impl BackgroundSession {
    pub(super) fn meta(&self) -> TerminalMeta {
        let observation = self.observation.lock().expect("process observation");
        let lifecycle = match TerminalSessionStatus::try_from(observation.status) {
            Ok(TerminalSessionStatus::Running) => Lifecycle::Running,
            Ok(TerminalSessionStatus::Exited) => Lifecycle::Exited(observation.exit_code.unwrap_or(-1)),
            Ok(TerminalSessionStatus::Killed) => Lifecycle::Killed(observation.exit_code.unwrap_or(-1)),
            _ => Lifecycle::Unknown,
        };
        TerminalMeta {
            session_id: self.identity.session_id.clone(),
            command: self.command.clone(), args: self.args.clone(), cwd: self.cwd.clone(),
            pid: self.pid, status: lifecycle.status().into(), exit_code: observation.exit_code,
            output_bytes: self.ring.lock().expect("process ring").total,
            started_at_ms: self.started_at_ms,
        }
    }

    pub(super) fn read(&self, cursor: u64, limit: usize) -> TerminalRead {
        let ring = self.ring.lock().expect("process ring");
        let effective = cursor.max(ring.oldest_cursor()).min(ring.total);
        let (resync, bytes) = ring.read_bounded(effective, limit);
        let resync = resync || cursor < ring.oldest_cursor();
        let next_cursor = effective + bytes.len() as u64;
        drop(ring);
        TerminalRead {
            meta: self.meta(), chunk_b64: base64::engine::general_purpose::STANDARD.encode(bytes),
            next_cursor, resync,
        }
    }

    pub(crate) fn stop(&self) {
        // Suppression is visible before the monitor can publish its exit.
        let mut observation = self.observation.lock().expect("process observation");
        if !observation.notification_suppressed
            && observation.status == TerminalSessionStatus::Running as i32 {
            observation.notification_suppressed = true;
            observation.sequence += 1;
            observation.observed_at = Some(timestamp(now_ms()));
            self.next_observation_at_ms.store(0, Ordering::Release);
        }
        self.stopped.store(true, Ordering::Release);
    }

    pub(crate) fn stop_and_join(&self) {
        self.stop();
        if let Some(thread) = self.monitor.lock().expect("process monitor").take() {
            let _ = thread.join();
        }
    }
}

fn spawn(
    actor_ptid: &str, request: &ClientCapabilityRequest, arguments: &Value,
    workspace_root: &str, resource_ref: &str, shell_mode: ShellMode,
    control: Arc<ExecutionControl>,
) -> Result<Arc<BackgroundSession>, ToolError> {
    if request.turn_id.is_empty() || request.attempt_id.is_empty()
        || request.request_id.is_empty() || request.target_device_id.is_empty()
        || request.conversation_id.is_empty() || request.capability_session_id.is_empty()
        || request.tool_call_id.is_empty() || request.fencing_token == 0
        || request.capability_lease_revision == 0 || resource_ref.is_empty()
    {
        return Err(ToolError::execution_failed("background start requires original dispatch identity"));
    }
    let (command, args, cwd, timeout_ms) =
        prepare_command(arguments, Some(workspace_root), shell_mode)?;
    let deadline = control.execution_deadline().map_err(ToolError::execution_failed)?
        .min(Instant::now() + Duration::from_millis(timeout_ms));
    if control.cancelled.load(Ordering::Acquire) {
        return Err(ToolError::execution_failed("process cancelled before launch"));
    }
    // Reserve the resource under the original registry lock before spawning.
    let mut sessions = registry().lock().expect("terminal registry");
    // Retire only acknowledged terminal resources when the bounded pool needs
    // room. Unacknowledged exits retain their original notification proof.
    let retired: Vec<_> = sessions.iter().filter_map(|(id, entry)| match entry {
        TerminalResource::Background(session) if session.actor_ptid == actor_ptid
            && session.identity.capability_session_id == request.capability_session_id
            && session.acknowledged.load(Ordering::Acquire)
            && session.started_at_ms.saturating_add(600_000) < now_ms()
            && session.meta().status != "running" => Some((session.started_at_ms, id.clone())),
        _ => None,
    }).collect();
    let count = sessions.values().filter(|entry| matches!(entry,
        TerminalResource::Background(session) if session.actor_ptid == actor_ptid
            && session.identity.capability_session_id == request.capability_session_id)).count();
    if count >= MAX_BACKGROUND_SESSIONS {
        if let Some((_, id)) = retired.into_iter().min() {
            sessions.remove(&id);
        } else {
            return Err(ToolError::execution_failed("terminal background resource capacity reached"));
        }
    }
    let mut cmd = Command::new(&command);
    cmd.args(&args).current_dir(&cwd).stdout(Stdio::piped()).stderr(Stdio::piped());
    // Registry contention consumes the original budget. Recheck at the last
    // boundary before creating a process, rather than launching an expired job.
    if Instant::now() >= deadline {
        return Err(ToolError::execution_failed("CLIENT_CAPABILITY_EXECUTION_DEADLINE_EXPIRED"));
    }
    if control.cancelled.load(Ordering::Acquire) {
        return Err(ToolError::execution_failed("process cancelled before launch"));
    }
    let mut process = ProcessTree::spawn(cmd)
        .map_err(|error| ToolError::execution_failed(format!("start process: {error}")))?;
    let stdout = process.child.stdout.take()
        .ok_or_else(|| ToolError::execution_failed("process stdout missing"))?;
    let stderr = process.child.stderr.take()
        .ok_or_else(|| ToolError::execution_failed("process stderr missing"))?;
    let pipe_budget = PipeBudget::new(deadline + CLEANUP_TAIL);
    let stdout = OwnedPipe::new(stdout, pipe_budget.clone())
        .map_err(|error| ToolError::execution_failed(format!("configure process stdout: {error}")))?;
    let stderr = OwnedPipe::new(stderr, pipe_budget.clone())
        .map_err(|error| ToolError::execution_failed(format!("configure process stderr: {error}")))?;
    let identity = TerminalProcessIdentity {
        session_id: format!("terms-{}", ulid::Ulid::new()),
        execution_id: ulid::Ulid::new().to_string(),
        conversation_id: request.conversation_id.clone(), turn_id: request.turn_id.clone(),
        attempt_id: request.attempt_id.clone(), tool_call_id: request.tool_call_id.clone(),
        request_id: request.request_id.clone(), device_id: request.target_device_id.clone(),
        capability_session_id: request.capability_session_id.clone(),
        capability_lease_revision: request.capability_lease_revision,
        fencing_token: request.fencing_token, dispatch_sequence: request.dispatch_sequence,
        worker_generation: worker_generation().into(), resource_ref: resource_ref.into(),
    };
    let observation = TerminalProcessObservation {
        identity: Some(identity.clone()), sequence: 1,
        status: TerminalSessionStatus::Running as i32, exit_code: None, output_bytes: 0,
        observed_at: Some(timestamp(now_ms())), notification_suppressed: false,
    };
    let session = Arc::new(BackgroundSession {
        actor_ptid: actor_ptid.into(), identity, command, args,
        cwd: cwd.to_string_lossy().into(), pid: process.child.id(), started_at_ms: now_ms(),
        ring: Mutex::new(OutputRing::new()), observation: Mutex::new(observation),
        stopped: AtomicBool::new(false), acknowledged: AtomicBool::new(false),
        next_observation_at_ms: AtomicU64::new(0), retry_count: AtomicU32::new(0),
        monitor: Mutex::new(None),
    });
    let running = session.clone();
    let thread = std::thread::Builder::new().name("terminal-process".into())
        .spawn(move || monitor(running, process, stdout, stderr, deadline, control, pipe_budget))
        .map_err(|error| ToolError::execution_failed(format!("start process monitor: {error}")))?;
    *session.monitor.lock().expect("process monitor") = Some(thread);
    sessions.insert(session.identity.session_id.clone(), TerminalResource::Background(session.clone()));
    Ok(session)
}

fn timestamp(ms: u64) -> prost_types::Timestamp {
    prost_types::Timestamp { seconds: (ms / 1000) as i64, nanos: ((ms % 1000) * 1_000_000) as i32 }
}

fn identity_json(identity: &TerminalProcessIdentity) -> Value {
    json!({
        "session_id": identity.session_id, "execution_id": identity.execution_id,
        "conversation_id": identity.conversation_id, "turn_id": identity.turn_id,
        "attempt_id": identity.attempt_id, "tool_call_id": identity.tool_call_id,
        "request_id": identity.request_id, "device_id": identity.device_id,
        "capability_session_id": identity.capability_session_id,
        "capability_lease_revision": identity.capability_lease_revision.to_string(),
        "fencing_token": identity.fencing_token.to_string(),
        "dispatch_sequence": identity.dispatch_sequence.to_string(),
        "worker_generation": identity.worker_generation, "resource_ref": identity.resource_ref,
    })
}

fn drain(session: Arc<BackgroundSession>, mut reader: impl Read) -> std::io::Result<()> {
    let mut bytes = [0u8; 4096];
    loop {
        match reader.read(&mut bytes) {
            Ok(0) => return Ok(()),
            Ok(n) => { session.ring.lock().expect("process ring").append(&bytes[..n]); }
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(error) => return Err(error),
        }
    }
}

fn monitor(
    session: Arc<BackgroundSession>, mut process: ProcessTree,
    stdout: impl Read + Send + 'static, stderr: impl Read + Send + 'static,
    deadline: Instant, control: Arc<ExecutionControl>, pipe_budget: Arc<PipeBudget>,
) {
    let out_session = session.clone();
    let err_session = session.clone();
    let out = std::thread::spawn(move || drain(out_session, stdout));
    let err = std::thread::spawn(move || drain(err_session, stderr));
    let mut killed = false;
    let exit = loop {
        if session.stopped.load(Ordering::Acquire)
            || control.resource_start_cancelled() || Instant::now() >= deadline {
            session.stop();
            killed = true;
            break None;
        }
        match process.child.try_wait() {
            Ok(Some(status)) => {
                // The clock or Stop can change while observing the leader.
                // A late exit cannot publish normal-completion notification.
                if session.stopped.load(Ordering::Acquire)
                    || control.resource_start_cancelled() || Instant::now() >= deadline {
                    session.stop();
                    killed = true;
                }
                break Some(status);
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
            Err(error) => {
                tracing::error!(%error, "observe background process exit");
                break None;
            }
        }
    };
    // Own descendants even if the process leader exits first.
    let cleanup_deadline = Instant::now() + CLEANUP_TAIL;
    pipe_budget.close_by(cleanup_deadline);
    let cleanup = process.cleanup_until(cleanup_deadline);
    if let Err(error) = &cleanup {
        tracing::error!(%error, "background process cleanup was not confirmed");
    }
    let exit = exit.or_else(|| cleanup.as_ref().ok().copied());
    let out_drained = matches!(out.join(), Ok(Ok(())));
    let err_drained = matches!(err.join(), Ok(Ok(())));
    let drained = cleanup.is_ok() && out_drained && err_drained;
    let output_bytes = session.ring.lock().expect("process ring").total;
    let mut observation = session.observation.lock().expect("process observation");
    observation.sequence += 1;
    observation.status = match exit {
        Some(_) if killed && drained => TerminalSessionStatus::Killed as i32,
        Some(_) if drained => TerminalSessionStatus::Exited as i32,
        _ => TerminalSessionStatus::Unknown as i32,
    };
    observation.exit_code = if observation.status == TerminalSessionStatus::Unknown as i32 {
        None
    } else { exit.and_then(|status| status.code()) };
    observation.output_bytes = output_bytes;
    observation.observed_at = Some(timestamp(now_ms()));
    session.next_observation_at_ms.store(0, Ordering::Release);
    session.retry_count.store(0, Ordering::Release);
}

fn owned(
    actor_ptid: &str, request: &ClientCapabilityRequest, session_id: &str, resource_ref: &str,
) -> Result<Arc<BackgroundSession>, ToolError> {
    let sessions = registry().lock().expect("terminal registry");
    let Some(TerminalResource::Background(session)) = sessions.get(session_id) else {
        return Err(ToolError::execution_failed("background process not found; live proof is unknown"));
    };
    if session.actor_ptid != actor_ptid
        || session.identity.device_id != request.target_device_id
        || session.identity.capability_session_id != request.capability_session_id
        || session.identity.conversation_id != request.conversation_id
        || session.identity.resource_ref != resource_ref {
        return Err(ToolError::execution_failed("background process scope does not match current grant"));
    }
    Ok(session.clone())
}

pub(crate) fn execute(
    actor_ptid: &str, request: &ClientCapabilityRequest, arguments: &Value,
    workspace_root: &str, resource_ref: &str, shell_mode: ShellMode,
    control: Arc<ExecutionControl>,
) -> Result<Value, ToolError> {
    let output = if request.tool_name == "local_process_start" {
        let session = spawn(actor_ptid, request, arguments, workspace_root, resource_ref, shell_mode, control)?;
        // A successful start never claims successful process completion.
        json!({ "process_identity": identity_json(&session.identity), "status": "running",
            "pid": session.pid, "output_cursor": 0 })
    } else {
        let id = arguments.get("session_id").and_then(Value::as_str)
            .ok_or_else(|| ToolError::execution_failed("session_id is required"))?;
        let session = owned(actor_ptid, request, id, resource_ref)?;
        match request.tool_name.as_str() {
            "local_process_stop" => session.stop(),
            "local_process_wait" => {
                let timeout = arguments.get("timeout_ms").and_then(Value::as_u64).unwrap_or(1000).min(30_000);
                let deadline = Instant::now() + control.remaining_execution_budget()
                    .map_err(ToolError::execution_failed)?.min(Duration::from_millis(timeout));
                while session.meta().status == "running" && Instant::now() < deadline {
                    if control.cancelled.load(Ordering::Acquire) { break; }
                    std::thread::sleep(Duration::from_millis(20));
                }
            }
            "local_process_read" => {}
            _ => return Err(ToolError::execution_failed("unsupported process operation")),
        }
        let cursor = arguments.get("cursor").and_then(Value::as_u64).unwrap_or(0);
        let limit = arguments.get("max_bytes").and_then(Value::as_u64)
            .unwrap_or(READ_LIMIT as u64).clamp(1, READ_LIMIT as u64) as usize;
        let read = session.read(cursor, limit);
        json!({ "process_identity": identity_json(&session.identity), "status": read.meta.status,
            "exit_code": read.meta.exit_code, "chunk_b64": read.chunk_b64,
            "next_cursor": read.next_cursor, "truncated": read.resync,
            "output_bytes": read.meta.output_bytes })
    };
    Ok(json!({ "ok": true, "toolName": request.tool_name,
        "callId": request.tool_call_id, "output": output }))
}

pub(crate) fn observations(actor_ptid: &str, capability_session_id: &str) -> Vec<TerminalProcessObservation> {
    registry().lock().expect("terminal registry").values().filter_map(|entry| {
        let TerminalResource::Background(session) = entry else { return None; };
        if session.actor_ptid != actor_ptid || session.identity.capability_session_id != capability_session_id
            || session.acknowledged.load(Ordering::Acquire)
            || session.next_observation_at_ms.load(Ordering::Acquire) > now_ms() { return None; }
        let retries = session.retry_count.fetch_add(1, Ordering::AcqRel).min(5);
        session.next_observation_at_ms.store(now_ms() + (1000 << retries), Ordering::Release);
        Some(session.observation.lock().expect("process observation").clone())
    }).collect()
}

pub(crate) fn apply_controls(actor_ptid: &str, controls: &[TerminalProcessControl]) -> Result<(), String> {
    for control in controls {
        let identity = control.identity.as_ref().ok_or("TERMINAL_PROCESS_CONTROL_IDENTITY_REQUIRED")?;
        let session = {
            let sessions = registry().lock().map_err(|_| "terminal registry poisoned")?;
            let Some(TerminalResource::Background(session)) = sessions.get(&identity.session_id) else {
                return Err("TERMINAL_PROCESS_CONTROL_RESOURCE_UNKNOWN".into());
            };
            if session.actor_ptid != actor_ptid || &session.identity != identity {
                return Err("TERMINAL_PROCESS_CONTROL_SCOPE_MISMATCH".into());
            }
            session.clone()
        };
        if control.stop_requested { session.stop(); }
        let observation = session.observation.lock().map_err(|_| "process observation poisoned")?;
        if control.accepted_sequence > observation.sequence { return Err("TERMINAL_PROCESS_CONTROL_SEQUENCE_INVALID".into()); }
        if control.accepted_sequence == observation.sequence
            && observation.status != TerminalSessionStatus::Running as i32
            && matches!(control.notification_disposition.as_str(), "admitted" | "suppressed") {
            session.acknowledged.store(true, Ordering::Release);
        }
    }
    Ok(())
}

pub(crate) fn shutdown(actor_ptid: &str, capability_session_id: &str) {
    let mut sessions = registry().lock().expect("terminal registry");
    let ids: Vec<_> = sessions.iter().filter_map(|(id, entry)| match entry {
        TerminalResource::Background(session) if session.actor_ptid == actor_ptid
            && session.identity.capability_session_id == capability_session_id => Some(id.clone()),
        _ => None,
    }).collect();
    let removed: Vec<_> = ids.iter().filter_map(|id| sessions.remove(id)).collect();
    drop(sessions);
    for entry in removed {
        if let TerminalResource::Background(session) = entry { session.stop_and_join(); }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    struct Fixture { request: ClientCapabilityRequest }
    impl Fixture {
        fn new() -> Self {
            Self { request: ClientCapabilityRequest {
                request_id: "request-test".into(), turn_id: "turn-test".into(),
                attempt_id: "attempt-test".into(), tool_call_id: "call-test".into(),
                target_device_id: "device-test".into(), conversation_id: "topic-test".into(),
                capability_session_id: ulid::Ulid::new().to_string(),
                capability_lease_revision: 1, fencing_token: 1, dispatch_sequence: 1,
                tool_name: "local_process_start".into(), ..Default::default()
            }}
        }
        fn control(&self) -> Arc<ExecutionControl> {
            let control = Arc::new(ExecutionControl::default());
            control.bind_execution_deadline(10_000, 0).unwrap();
            control
        }
        fn start(&self, script: &str, timeout_ms: u64) -> Arc<BackgroundSession> {
            spawn("ptid:person:process-test", &self.request,
                &json!({"command":"sh", "args":["-c",script], "timeout_ms": timeout_ms}),
                "/tmp", "resource-test", ShellMode::FullAccess, self.control()).unwrap()
        }
        fn settle(&self, session: &BackgroundSession) {
            let deadline = Instant::now() + Duration::from_secs(3);
            while session.meta().status == "running" {
                assert!(Instant::now() < deadline, "process did not settle");
                std::thread::sleep(Duration::from_millis(10));
            }
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            shutdown("ptid:person:process-test", &self.request.capability_session_id);
        }
    }

    #[test]
    fn registry_wait_cannot_launch_after_the_original_deadline() {
        let f = Fixture::new();
        let marker = std::env::temp_dir().join(format!("expired-process-{}", ulid::Ulid::new()));
        let held = registry().lock().unwrap();
        let barrier = Arc::new(std::sync::Barrier::new(2));
        let ready = barrier.clone();
        let request = f.request.clone();
        let output = marker.clone();
        let control = Arc::new(ExecutionControl::default());
        control.bind_execution_deadline(80, 0).unwrap();
        let deadline = control.execution_deadline().unwrap();
        let worker = std::thread::spawn(move || {
            ready.wait();
            spawn("ptid:person:process-test", &request,
                &json!({"command":"sh", "args":["-c",format!("printf launched > {}", output.display())], "timeout_ms":10000}),
                "/tmp", "resource-test", ShellMode::FullAccess, control)
        });
        barrier.wait();
        while Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(2));
        }
        drop(held);
        let result = worker.join().unwrap();
        assert!(result.is_err(), "expired dispatch launched a process");
        assert!(!marker.exists(), "expired dispatch executed its command");
    }

    #[test]
    fn nonzero_exit_retains_bounded_original_output_and_real_code() {
        let f = Fixture::new();
        let session = f.start("head -c 300000 /dev/zero; exit 7", 3000);
        f.settle(&session);
        let observation = session.observation.lock().unwrap().clone();
        assert_eq!(observation.status, TerminalSessionStatus::Exited as i32);
        assert_eq!(observation.exit_code, Some(7));
        assert_eq!(observation.output_bytes, 300000);
        assert!(!observation.notification_suppressed);
        let page = session.read(0, 1024);
        assert!(page.resync);
        let bytes = base64::engine::general_purpose::STANDARD.decode(page.chunk_b64).unwrap();
        assert_eq!(bytes, vec![0u8; 1024]);
        let following = session.read(page.next_cursor, 1024);
        assert!(!following.resync);
        assert_eq!(following.next_cursor, page.next_cursor + 1024);
    }

    #[test]
    fn wait_timeout_reports_running_and_does_not_invent_exit_zero() {
        let f = Fixture::new();
        let session = f.start("printf started; sleep 30 & wait", 3000);
        let mut request = f.request.clone();
        request.tool_name = "local_process_wait".into();
        let result = execute("ptid:person:process-test", &request,
            &json!({"session_id":session.identity.session_id, "timeout_ms":1}),
            "/tmp", "resource-test", ShellMode::FullAccess, f.control()).unwrap();
        assert_eq!(result["output"]["status"], "running");
        assert_eq!(result["output"]["exit_code"], Value::Null);
        session.stop_and_join();
        assert_eq!(session.meta().status, "killed");
        assert!(session.observation.lock().unwrap().notification_suppressed);
    }

    #[test]
    fn registered_process_survives_start_dispatch_completion_and_obeys_resource_stop() {
        let f = Fixture::new();
        let control = f.control();
        let session = spawn("ptid:person:process-test", &f.request,
            &json!({"command":"sh", "args":["-c","printf ready; sleep 30 & wait"], "timeout_ms":3000}),
            "/tmp", "resource-test", ShellMode::FullAccess, control.clone()).unwrap();
        // The real fenced-executor regression separately proves this check
        // reads the immutable APPLIED receipt before Station acknowledgement.
        control.retain_applied_receipt_check(|| true).unwrap();
        apply_controls("ptid:person:process-test", &[TerminalProcessControl {
            identity: Some(session.identity.clone()), accepted_sequence: 1,
            notification_disposition: "pending".into(), ..Default::default()
        }]).unwrap();
        // The original worker can receive the completed ToolCall control
        // while its receipt submission thread is still returning.
        control.cancelled.store(true, Ordering::Release);
        std::thread::sleep(Duration::from_millis(120));
        assert_eq!(session.meta().status, "running");
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(session.read(0, 1024).chunk_b64).unwrap();
        assert_eq!(bytes, b"ready");
        apply_controls("ptid:person:process-test", &[TerminalProcessControl {
            identity: Some(session.identity.clone()), accepted_sequence: 1,
            stop_requested: true, notification_disposition: "suppressed".into(),
            ..Default::default()
        }]).unwrap();
        f.settle(&session);
        assert_eq!(session.meta().status, "killed");
        assert!(session.observation.lock().unwrap().notification_suppressed);
    }

    #[test]
    fn pending_start_without_registered_receipt_still_obeys_dispatch_cancellation() {
        let f = Fixture::new();
        let control = f.control();
        let session = spawn("ptid:person:process-test", &f.request,
            &json!({"command":"sh", "args":["-c","sleep 30"], "timeout_ms":3000}),
            "/tmp", "resource-test", ShellMode::FullAccess, control.clone()).unwrap();
        apply_controls("ptid:person:process-test", &[TerminalProcessControl {
            identity: Some(session.identity.clone()), accepted_sequence: 0,
            notification_disposition: "pending".into(), ..Default::default()
        }]).unwrap();
        control.cancelled.store(true, Ordering::Release);
        f.settle(&session);
        assert_eq!(session.meta().status, "killed");
        assert!(session.observation.lock().unwrap().notification_suppressed);
    }

    #[test]
    fn deadline_suppresses_notification_and_closes_descendant_pipes() {
        let f = Fixture::new();
        let before = Instant::now();
        // Other tests deliberately hold the shared registry through expiry.
        // This scenario proves post-launch expiry, so allow room to launch.
        let session = f.start("printf partial; sleep 30 & wait", 250);
        f.settle(&session);
        assert!(before.elapsed() < Duration::from_secs(3));
        assert_eq!(session.meta().status, "killed");
        assert!(session.observation.lock().unwrap().notification_suppressed);
        let bytes = base64::engine::general_purpose::STANDARD.decode(session.read(0, 1024).chunk_b64).unwrap();
        assert_eq!(bytes, b"partial");
    }

    #[test]
    fn escaped_output_cannot_keep_background_shutdown_waiting_or_publish_an_exit() {
        let f = Fixture::new();
        let started = Instant::now();
        let session = f.start(
            "python3 -c 'import os,time\nif os.fork() == 0:\n os.setsid()\n os.write(1,b\"partial\\n\")\n time.sleep(1.5)\n os._exit(0)\nos._exit(0)'",
            200,
        );
        f.settle(&session);
        assert!(started.elapsed() < Duration::from_secs(1));
        assert_eq!(session.meta().status, "unknown");
        assert_eq!(session.meta().exit_code, None);
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(session.read(0, 1024).chunk_b64).unwrap();
        assert_eq!(bytes, b"partial\n");
        session.stop_and_join();
        assert!(started.elapsed() < Duration::from_secs(1));
    }

    #[test]
    fn process_scope_and_control_identity_cannot_cross_grants_or_generation() {
        let f = Fixture::new();
        let session = f.start("sleep 30", 3000);
        assert!(owned("ptid:person:other", &f.request, &session.identity.session_id, "resource-test").is_err());
        assert!(owned("ptid:person:process-test", &f.request, &session.identity.session_id, "foreign-grant").is_err());
        let mut identity = session.identity.clone();
        identity.worker_generation = "foreign-generation".into();
        assert_eq!(apply_controls("ptid:person:process-test", &[TerminalProcessControl {
            identity: Some(identity), stop_requested: true, ..Default::default()
        }]).unwrap_err(), "TERMINAL_PROCESS_CONTROL_SCOPE_MISMATCH");
        assert!(!session.stopped.load(Ordering::Acquire));
        session.stop_and_join();
        let observation = session.observation.lock().unwrap().clone();
        apply_controls("ptid:person:process-test", &[TerminalProcessControl {
            identity: observation.identity.clone(), accepted_sequence: observation.sequence,
            notification_disposition: "suppressed".into(), ..Default::default()
        }]).unwrap();
        assert!(observations("ptid:person:process-test", &f.request.capability_session_id).is_empty());
    }
}
