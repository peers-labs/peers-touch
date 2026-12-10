//! Transient transport for one original TurnAttempt, owned by ActiveWorker.
//! No ToolCall, durable queue, executable argument or filesystem path crosses it.

use super::workspace_grants::WorkspaceRoot;
use crate::application::tools::shell_process::{OwnedPipe, PipeBudget, ProcessTree, CLEANUP_TAIL};
use crate::model::agent::{
    ClientCapabilityLease, NativeRuntimePipeFrame, NativeRuntimePipeObservation,
};
use client_capability_core::resource_registry::ResourceRegistry;
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use tauri::Manager;

pub(super) const MAX_PIPES: usize = 8;
const CHUNK_LIMIT: usize = 256 * 1024;
const LOST_POLL: Duration = Duration::from_secs(15);
const HELPER_CLEANUP: Duration = Duration::from_secs(20);
const WAIT: Duration = Duration::from_millis(10);

struct Exchange {
    input_ack: u64,
    input: Option<(u64, Arc<Vec<u8>>)>,
    input_hash: [u8; 32],
    input_closed: bool,
    output_sequence: u64,
    output_ack: u64,
    output: Vec<u8>,
    last_poll: Instant,
    exited: bool,
    exit_code: i32,
    failed: bool,
}

struct Shared {
    exchange: Mutex<Exchange>,
    changed: Condvar,
    cancelled: AtomicBool,
}

impl Shared {
    fn check(&self) -> Result<(), String> {
        if self.cancelled.load(Ordering::Acquire) {
            return Err("NATIVE_DEVICE_PIPE_STOPPED".into());
        }
        Ok(())
    }

    fn wait<'a>(
        &self,
        exchange: std::sync::MutexGuard<'a, Exchange>,
    ) -> std::sync::MutexGuard<'a, Exchange> {
        self.changed
            .wait_timeout(exchange, WAIT)
            .unwrap_or_else(|error| error.into_inner())
            .0
    }
}

pub(super) struct NativeExecution {
    original: NativeRuntimePipeFrame,
    shared: Arc<Shared>,
    thread: Option<JoinHandle<()>>,
}

pub(super) fn helper_path(app: Option<&tauri::AppHandle>) -> Result<PathBuf, String> {
    let name = if cfg!(windows) {
        "native-cli-runtime.exe"
    } else {
        "native-cli-runtime"
    };
    if let Some(app) = app {
        let bundled = app
            .path()
            .resource_dir()
            .map_err(|_| "NATIVE_DEVICE_HELPER_UNAVAILABLE")?
            .join("native-runtime")
            .join(name);
        if bundled.is_file() {
            return Ok(bundled);
        }
    }
    #[cfg(debug_assertions)]
    if let Some(path) = option_env!("PT_NATIVE_RUNTIME_HELPER") {
        let path = PathBuf::from(path);
        if path.is_absolute() && path.is_file() {
            return Ok(path);
        }
    }
    Err("NATIVE_DEVICE_HELPER_UNAVAILABLE".into())
}

impl NativeExecution {
    pub(super) fn start(
        frame: NativeRuntimePipeFrame,
        lease: &ClientCapabilityLease,
        registry: &ResourceRegistry,
        helper: PathBuf,
        gate: Arc<Mutex<()>>,
        revoked: Arc<AtomicBool>,
        expiry: Arc<AtomicI64>,
        now_ms: i64,
    ) -> Result<Self, String> {
        if frame.pipe_id.is_empty()
            || frame.agent_id.is_empty()
            || frame.conversation_id.is_empty()
            || frame.attempt_id.is_empty()
            || frame.lease_id != lease.lease_id
            || frame.stop_requested
            || frame.resources.is_empty()
            || frame.resources.len() > 32
            || frame.output_ack != 0
        {
            return Err("NATIVE_DEVICE_PIPE_AUTHORITY_INVALID".into());
        }
        let mut root: Option<WorkspaceRoot> = None;
        let mut grant = None;
        let mut deadline_ms = i64::MAX;
        for reference in &frame.resources {
            let candidate = super::workspace_grants::resolve_registered_workspace(
                registry,
                reference,
                &lease.capability_session_id,
                &reference.capability_id,
                now_ms,
            )?;
            if reference.ptid != lease.ptid
                || reference.device_id != lease.device_id
                || root
                    .as_ref()
                    .is_some_and(|root| root.integrity_hash() != candidate.integrity_hash())
                || grant
                    .as_ref()
                    .is_some_and(|grant| grant != &reference.permission_grant_id)
            {
                return Err("NATIVE_DEVICE_PIPE_ROOT_MISMATCH".into());
            }
            let expires = reference
                .expires_at
                .as_ref()
                .ok_or("NATIVE_DEVICE_PIPE_GRANT_EXPIRED")?;
            let expires_ms = expires
                .seconds
                .checked_mul(1000)
                .and_then(|value| value.checked_add(i64::from(expires.nanos) / 1_000_000))
                .ok_or("NATIVE_DEVICE_PIPE_GRANT_EXPIRED")?;
            deadline_ms = deadline_ms.min(expires_ms);
            grant = Some(reference.permission_grant_id.clone());
            root = Some(candidate);
        }
        let remaining = deadline_ms
            .checked_sub(now_ms)
            .filter(|value| *value > 0)
            .ok_or("NATIVE_DEVICE_PIPE_GRANT_EXPIRED")?;
        let budget = PipeBudget::new(
            Instant::now()
                .checked_add(Duration::from_millis(remaining as u64))
                .ok_or("NATIVE_DEVICE_PIPE_GRANT_EXPIRED")?,
        );
        let shared = Arc::new(Shared {
            exchange: Mutex::new(Exchange {
                input_ack: 0,
                input: None,
                input_hash: [0; 32],
                input_closed: false,
                output_sequence: 0,
                output_ack: 0,
                output: Vec::new(),
                last_poll: Instant::now(),
                exited: false,
                exit_code: -1,
                failed: false,
            }),
            changed: Condvar::new(),
            cancelled: AtomicBool::new(false),
        });
        let mut original = frame.clone();
        original.input.clear();
        let mut execution = Self {
            original,
            shared: shared.clone(),
            thread: None,
        };
        execution.apply(&frame)?;
        let root = root.ok_or("NATIVE_DEVICE_PIPE_ROOT_MISSING")?;
        let thread = thread::Builder::new()
            .name("native-turn-pipe".into())
            .spawn(move || {
                let result = run(helper, root, &shared, &budget, &gate, &revoked, &expiry);
                let mut exchange = shared
                    .exchange
                    .lock()
                    .unwrap_or_else(|error| error.into_inner());
                exchange.exited = true;
                exchange.exit_code = result.as_ref().copied().unwrap_or(-1);
                exchange.failed = result.is_err();
                shared.changed.notify_all();
            })
            .map_err(|_| "NATIVE_DEVICE_PIPE_THREAD_FAILED")?;
        execution.thread = Some(thread);
        Ok(execution)
    }

    pub(super) fn apply(&self, frame: &NativeRuntimePipeFrame) -> Result<(), String> {
        if frame.pipe_id != self.original.pipe_id {
            return Err("NATIVE_DEVICE_PIPE_ID_MISMATCH".into());
        }
        if frame.stop_requested {
            self.cancel();
            return Ok(());
        }
        if frame.agent_id != self.original.agent_id
            || frame.conversation_id != self.original.conversation_id
            || frame.attempt_id != self.original.attempt_id
            || frame.lease_id != self.original.lease_id
            || frame.resources != self.original.resources
            || frame.input.len() > CHUNK_LIMIT
        {
            return Err("NATIVE_DEVICE_PIPE_SCOPE_MISMATCH".into());
        }
        let mut exchange = self
            .shared
            .exchange
            .lock()
            .map_err(|_| "NATIVE_DEVICE_PIPE_LOCK_FAILED")?;
        if frame.output_ack < exchange.output_ack || frame.output_ack > exchange.output_sequence {
            return Err("NATIVE_DEVICE_PIPE_OUTPUT_ACK_INVALID".into());
        }
        if let Some((sequence, bytes)) = &exchange.input {
            if *sequence != frame.input_sequence || bytes.as_slice() != frame.input {
                return Err("NATIVE_DEVICE_PIPE_INPUT_REPLAY_CHANGED".into());
            }
        } else if frame.input_sequence == exchange.input_ack {
            if !frame.input.is_empty()
                && <[u8; 32]>::from(Sha256::digest(&frame.input)) != exchange.input_hash
            {
                return Err("NATIVE_DEVICE_PIPE_INPUT_REPLAY_CHANGED".into());
            }
        } else if frame.input_sequence == exchange.input_ack + 1
            && !frame.input.is_empty()
            && !exchange.input_closed
        {
            exchange.input = Some((frame.input_sequence, Arc::new(frame.input.clone())));
        } else {
            return Err("NATIVE_DEVICE_PIPE_INPUT_SEQUENCE_INVALID".into());
        }
        if exchange.input_closed && !frame.input_closed {
            return Err("NATIVE_DEVICE_PIPE_INPUT_REOPENED".into());
        }
        if frame.output_ack == exchange.output_sequence {
            exchange.output.clear();
            exchange.output_ack = frame.output_ack;
        }
        exchange.input_closed |= frame.input_closed;
        exchange.last_poll = Instant::now();
        self.shared.changed.notify_all();
        Ok(())
    }

    pub(super) fn observation(&self) -> NativeRuntimePipeObservation {
        let exchange = self
            .shared
            .exchange
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        NativeRuntimePipeObservation {
            pipe_id: self.original.pipe_id.clone(),
            input_ack: exchange.input_ack,
            output_sequence: if exchange.output.is_empty() {
                0
            } else {
                exchange.output_sequence
            },
            output: exchange.output.clone(),
            exited: exchange.exited,
            exit_code: exchange.exit_code,
            failed: exchange.failed,
        }
    }

    pub(super) fn cancel(&self) {
        self.shared.cancelled.store(true, Ordering::Release);
        self.shared.changed.notify_all();
    }

    pub(super) fn join(&mut self) -> Result<(), String> {
        if let Some(thread) = self.thread.take() {
            thread
                .join()
                .map_err(|_| "NATIVE_DEVICE_PIPE_THREAD_PANICKED")?;
        }
        Ok(())
    }
}

impl Drop for NativeExecution {
    fn drop(&mut self) {
        self.cancel();
        if self.join().is_err() {
            tracing::error!("native Turn pipe shutdown was not confirmed");
        }
    }
}

fn write_input(mut pipe: impl Write, shared: &Shared) -> Result<(), String> {
    loop {
        let (sequence, bytes) = {
            let mut exchange = shared
                .exchange
                .lock()
                .map_err(|_| "NATIVE_DEVICE_PIPE_LOCK_FAILED")?;
            loop {
                shared.check()?;
                if let Some(input) = exchange.input.as_ref() {
                    break input.clone();
                }
                if exchange.input_closed {
                    return Ok(());
                }
                exchange = shared.wait(exchange);
            }
        };
        pipe.write_all(&bytes)
            .and_then(|_| pipe.flush())
            .map_err(|_| "NATIVE_DEVICE_PIPE_WRITE_FAILED")?;
        let mut exchange = shared
            .exchange
            .lock()
            .map_err(|_| "NATIVE_DEVICE_PIPE_LOCK_FAILED")?;
        exchange.input_ack = sequence;
        exchange.input_hash = Sha256::digest(bytes.as_slice()).into();
        exchange.input = None;
        shared.changed.notify_all();
    }
}

fn read_output(mut pipe: impl Read, shared: &Shared) -> Result<(), String> {
    let mut chunk = vec![0; 64 * 1024];
    loop {
        shared.check()?;
        let size = pipe
            .read(&mut chunk)
            .map_err(|_| "NATIVE_DEVICE_PIPE_READ_FAILED")?;
        if size == 0 {
            return Ok(());
        }
        let mut exchange = shared
            .exchange
            .lock()
            .map_err(|_| "NATIVE_DEVICE_PIPE_LOCK_FAILED")?;
        while !exchange.output.is_empty() {
            shared.check()?;
            exchange = shared.wait(exchange);
        }
        exchange.output_sequence += 1;
        exchange.output.extend_from_slice(&chunk[..size]);
        shared.changed.notify_all();
    }
}

fn run(
    helper: PathBuf,
    root: WorkspaceRoot,
    shared: &Arc<Shared>,
    budget: &Arc<PipeBudget>,
    gate: &Mutex<()>,
    revoked: &AtomicBool,
    expiry: &AtomicI64,
) -> Result<i32, String> {
    let mut command = Command::new(helper);
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    command.env("PEERS_TOUCH_NATIVE_JOB_CUSTODY", "1");
    let mut process = {
        let _admission = gate.lock().map_err(|_| "NATIVE_DEVICE_PIPE_GATE_FAILED")?;
        shared.check()?;
        if revoked.load(Ordering::Acquire)
            || expiry.load(Ordering::Acquire) <= super::supervisor::now_unix_ms()
        {
            return Err("NATIVE_DEVICE_PIPE_LEASE_EXPIRED".into());
        }
        root.bind_command(&mut command)?;
        ProcessTree::spawn(command).map_err(|_| "NATIVE_DEVICE_HELPER_SPAWN_FAILED")?
    };
    let stdin = OwnedPipe::new(
        process
            .child
            .stdin
            .take()
            .ok_or("NATIVE_DEVICE_PIPE_MISSING")?,
        budget.clone(),
    )
    .map_err(|_| "NATIVE_DEVICE_PIPE_OPEN_FAILED")?;
    let stdout = OwnedPipe::new(
        process
            .child
            .stdout
            .take()
            .ok_or("NATIVE_DEVICE_PIPE_MISSING")?,
        budget.clone(),
    )
    .map_err(|_| "NATIVE_DEVICE_PIPE_OPEN_FAILED")?;
    let stderr = OwnedPipe::new(
        process
            .child
            .stderr
            .take()
            .ok_or("NATIVE_DEVICE_PIPE_MISSING")?,
        budget.clone(),
    )
    .map_err(|_| "NATIVE_DEVICE_PIPE_OPEN_FAILED")?;
    #[cfg(windows)]
    let custody = process.native_job_custody();
    // Scoped threads always join, including a spawn/monitor failure. Pipes are
    // bounded by the original PipeBudget; bytes never enter diagnostic logs.
    thread::scope(|scope| {
        let writer = scope.spawn(|| {
            let result = write_input(stdin, shared);
            if result.is_err() {
                shared.cancelled.store(true, Ordering::Release);
            }
            result
        });
        let reader = scope.spawn(|| {
            let result = read_output(stdout, shared);
            if result.is_err() {
                shared.cancelled.store(true, Ordering::Release);
            }
            result
        });
        let errors = scope.spawn(|| {
            #[cfg(windows)]
            {
                let result = crate::application::tools::shell_process::windows_process_job::read_native_diagnostics(
                    stderr, |receipt| {
                        let _admission = gate.lock().map_err(|_| std::io::Error::other("native custody gate failed"))?;
                        shared.check().map_err(std::io::Error::other)?;
                        budget.check()?;
                        if revoked.load(Ordering::Acquire)
                            || expiry.load(Ordering::Acquire) <= super::supervisor::now_unix_ms() {
                            return Err(std::io::Error::other("native custody lease expired"));
                        }
                        custody.admit_native(receipt)
                    });
                if result.is_err() { shared.cancelled.store(true, Ordering::Release); }
                return result.map_err(|_| "NATIVE_DEVICE_DIAGNOSTIC_PIPE_FAILED".to_string());
            }
            #[cfg(not(windows))]
            {
            let mut stderr = stderr;
            let mut bytes = [0; 4096];
            loop {
                match stderr.read(&mut bytes) {
                    Ok(0) => return Ok::<(), String>(()),
                    Ok(_) => {},
                    Err(_) => return Err("NATIVE_DEVICE_DIAGNOSTIC_PIPE_FAILED".into()),
                }
            }
            }
        });
        let result: Result<i32, String> = (|| {
            let mut status = None;
            let mut verify_root_at = Instant::now();
            loop {
                shared.check()?;
                if revoked.load(Ordering::Acquire)
                    || expiry.load(Ordering::Acquire) <= super::supervisor::now_unix_ms()
                {
                    return Err("NATIVE_DEVICE_PIPE_LEASE_EXPIRED".into());
                }
                let exchange = shared
                    .exchange
                    .lock()
                    .map_err(|_| "NATIVE_DEVICE_PIPE_LOCK_FAILED")?;
                if exchange.last_poll.elapsed() >= LOST_POLL {
                    return Err("NATIVE_DEVICE_PIPE_WORKER_LOST".into());
                }
                drop(exchange);
                if Instant::now() >= verify_root_at {
                    root.verify()?;
                    verify_root_at = Instant::now() + Duration::from_millis(100);
                }
                if status.is_none() {
                    status = process
                        .child
                        .try_wait()
                        .map_err(|_| "NATIVE_DEVICE_HELPER_WAIT_FAILED")?;
                }
                if status.is_some()
                    && writer.is_finished()
                    && reader.is_finished()
                    && errors.is_finished()
                {
                    break;
                }
                thread::sleep(WAIT);
            }
            Ok(status.and_then(|status| status.code()).unwrap_or(-1))
        })();
        // Only after the original tree is stopped and reaped may pipe workers
        // retire and an exit observation reach Station.
        shared.cancelled.store(true, Ordering::Release);
        #[cfg(windows)]
        custody.close_native_admission();
        budget.cancelled.store(true, Ordering::Release);
        shared.changed.notify_all();
        // Closing helper input requests the existing Go owner's cancellation.
        // Its original process termination and fifteen-second daemon Stop
        // budget must finish before the outer helper tree is reclaimed.
        let orderly = if result.is_err() {
            process
                .reap_until(Instant::now() + HELPER_CLEANUP)
                .map(|_| ())
        } else {
            Ok(())
        };
        let cleanup = process.cleanup_until(Instant::now() + CLEANUP_TAIL);
        let writer = writer
            .join()
            .map_err(|_| "NATIVE_DEVICE_PIPE_WRITER_PANICKED");
        let reader = reader
            .join()
            .map_err(|_| "NATIVE_DEVICE_PIPE_READER_PANICKED");
        let errors = errors
            .join()
            .map_err(|_| "NATIVE_DEVICE_PIPE_DIAGNOSTIC_PANICKED");
        cleanup?;
        // The original Job custody may retire only after all scoped workers
        // joined and its prepared stop fact is flushed to the original journal.
        #[cfg(windows)]
        custody
            .persist_native_stop()
            .map_err(|_| "NATIVE_DEVICE_PROCESS_STOP_NOT_DURABLE")?;
        orderly?;
        let code = result?;
        writer??;
        reader??;
        errors??;
        Ok(code)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::agent::ClientResourceRef;
    use client_capability_core::resource_registry::{RegisterResource, RESOURCE_KIND_GRANT};

    fn exchange(frame: NativeRuntimePipeFrame) -> NativeExecution {
        NativeExecution {
            original: frame,
            shared: Arc::new(Shared {
                exchange: Mutex::new(Exchange {
                    input_ack: 0,
                    input: None,
                    input_hash: [0; 32],
                    input_closed: false,
                    output_sequence: 0,
                    output_ack: 0,
                    output: Vec::new(),
                    last_poll: Instant::now(),
                    exited: false,
                    exit_code: -1,
                    failed: false,
                }),
                changed: Condvar::new(),
                cancelled: AtomicBool::new(false),
            }),
            thread: None,
        }
    }

    fn frame() -> NativeRuntimePipeFrame {
        NativeRuntimePipeFrame {
            pipe_id: "original".into(),
            agent_id: "agent".into(),
            conversation_id: "conversation".into(),
            attempt_id: "attempt".into(),
            lease_id: "lease".into(),
            ..Default::default()
        }
    }

    #[test]
    fn pending_input_replay_and_output_ack_keep_original_bytes() {
        let mut frame = frame();
        let execution = exchange(frame.clone());
        frame.input_sequence = 1;
        frame.input = b"request".to_vec();
        execution.apply(&frame).unwrap();
        assert_eq!(execution.observation().input_ack, 0);
        execution.apply(&frame).unwrap();
        let mut forged = frame.clone();
        forged.input[0] ^= 1;
        assert!(execution.apply(&forged).is_err());
        forged = frame.clone();
        forged.attempt_id = "another".into();
        assert!(execution.apply(&forged).is_err());
        forged = frame.clone();
        forged.input_sequence += 1;
        assert!(execution.apply(&forged).is_err());
        {
            let mut state = execution.shared.exchange.lock().unwrap();
            state.output_sequence = 1;
            state.output = b"result".to_vec();
        }
        forged = frame.clone();
        forged.input[0] ^= 1;
        forged.output_ack = 1;
        assert!(execution.apply(&forged).is_err());
        assert_eq!(execution.observation().output, b"result");
        forged = frame.clone();
        forged.output_ack = 2;
        assert!(execution.apply(&forged).is_err());
        assert_eq!(execution.observation().output, b"result");
        frame.output_ack = 1;
        execution.apply(&frame).unwrap();
        assert!(execution.observation().output.is_empty());
    }

    #[cfg(unix)]
    struct Fixture {
        path: PathBuf,
        registry: ResourceRegistry,
        frame: NativeRuntimePipeFrame,
        lease: ClientCapabilityLease,
        helper: PathBuf,
    }

    #[cfg(unix)]
    impl Fixture {
        fn new(program: &str) -> Self {
            use std::os::unix::fs::PermissionsExt;
            let path =
                std::env::temp_dir().join(format!("peers-native-pipe-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir(&path).unwrap();
            let path = path.canonicalize().unwrap();
            let registry = ResourceRegistry::open_test(
                &path.join("registry.sqlite3"),
                "ptid:person:test",
                "device",
            )
            .unwrap();
            let root = WorkspaceRoot::open(&path).unwrap();
            let future = super::super::supervisor::now_unix_ms() + 60_000;
            let reference = ClientResourceRef {
                resource_ref: "workspace".into(),
                ptid: "ptid:person:test".into(),
                device_id: "device".into(),
                capability_session_id: "session".into(),
                capability_id: "filesystem.read".into(),
                permission_grant_id: "grant".into(),
                integrity_hash: root.integrity_hash().into(),
                expires_at: Some(prost_types::Timestamp {
                    seconds: future / 1000,
                    nanos: 0,
                }),
            };
            registry
                .register(RegisterResource {
                    opaque_ref: &reference.resource_ref,
                    capability_session_id: &reference.capability_session_id,
                    capability_id: &reference.capability_id,
                    permission_grant_id: &reference.permission_grant_id,
                    integrity_hash: &reference.integrity_hash,
                    locator: root.path().to_str().unwrap(),
                    expires_at_ms: future,
                    resource_kind: RESOURCE_KIND_GRANT,
                })
                .unwrap();
            let mut frame = frame();
            frame.resources = vec![reference];
            let lease = ClientCapabilityLease {
                ptid: "ptid:person:test".into(),
                device_id: "device".into(),
                capability_session_id: "session".into(),
                lease_id: "lease".into(),
                ..Default::default()
            };
            let helper = path.join("helper");
            std::fs::write(&helper, format!("#!/usr/bin/python3\n{program}\n")).unwrap();
            std::fs::set_permissions(&helper, std::fs::Permissions::from_mode(0o700)).unwrap();
            Self {
                path,
                registry,
                frame,
                lease,
                helper,
            }
        }

        fn start(
            &self,
            frame: NativeRuntimePipeFrame,
            revoked: Arc<AtomicBool>,
        ) -> Result<NativeExecution, String> {
            NativeExecution::start(
                frame,
                &self.lease,
                &self.registry,
                self.helper.clone(),
                Arc::new(Mutex::new(())),
                revoked,
                Arc::new(AtomicI64::new(
                    super::super::supervisor::now_unix_ms() + 60_000,
                )),
                super::super::supervisor::now_unix_ms(),
            )
        }
    }

    #[cfg(unix)]
    impl Drop for Fixture {
        fn drop(&mut self) {
            std::fs::remove_dir_all(&self.path).unwrap();
        }
    }

    #[cfg(unix)]
    #[test]
    fn real_process_transfers_full_chunks_from_original_held_root() {
        let fixture = Fixture::new("import os,sys\nbody=sys.stdin.buffer.read()\nsys.stdout.buffer.write(os.getcwd().encode()+b'\\n'+body)\nsys.stdout.buffer.flush()");
        let mut frame = fixture.frame.clone();
        frame.input_sequence = 1;
        frame.input = vec![b'x'; CHUNK_LIMIT];
        frame.input_closed = true;
        let mut execution = fixture
            .start(frame.clone(), Arc::new(AtomicBool::new(false)))
            .unwrap();
        let mut output = Vec::new();
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            let observation = execution.observation();
            if !observation.output.is_empty() {
                output.extend_from_slice(&observation.output);
                frame.output_ack = observation.output_sequence;
            }
            if observation.exited {
                assert!(!observation.failed);
                assert_eq!(observation.exit_code, 0);
                assert_eq!(observation.input_ack, 1);
                break;
            }
            if observation.input_ack == 1 {
                frame.input.clear();
            }
            execution.apply(&frame).unwrap();
            assert!(Instant::now() < deadline);
            thread::sleep(WAIT);
        }
        execution.join().unwrap();
        let mut expected = fixture.path.to_str().unwrap().as_bytes().to_vec();
        expected.push(b'\n');
        expected.extend(vec![b'x'; CHUNK_LIMIT]);
        assert_eq!(output, expected);
    }

    #[cfg(unix)]
    #[test]
    fn cancellation_closes_input_and_joins_owned_process_before_exit() {
        let fixture = Fixture::new("import os,sys\nwith open('starting','w') as file: file.write(str(os.getpid()))\nos.rename('starting','started')\nsys.stdin.buffer.read()");
        let mut execution = fixture
            .start(fixture.frame.clone(), Arc::new(AtomicBool::new(false)))
            .unwrap();
        let deadline = Instant::now() + Duration::from_secs(3);
        while !fixture.path.join("started").is_file() {
            assert!(Instant::now() < deadline);
            thread::sleep(WAIT);
        }
        let pid: i32 = std::fs::read_to_string(fixture.path.join("started"))
            .unwrap()
            .parse()
            .unwrap();
        let started = Instant::now();
        execution.cancel();
        execution.join().unwrap();
        assert!(started.elapsed() < Duration::from_secs(6));
        let observation = execution.observation();
        assert!(observation.exited && observation.failed);
        assert_eq!(unsafe { libc::kill(pid, 0) }, -1);
        assert_eq!(
            std::io::Error::last_os_error().raw_os_error(),
            Some(libc::ESRCH)
        );
    }

    #[cfg(unix)]
    #[test]
    fn blocked_output_does_not_block_poll_or_cancel_join() {
        let fixture = Fixture::new("import sys\nsys.stdout.buffer.write(b'x'*1048576)\nsys.stdout.buffer.flush()\nsys.stdin.buffer.read()");
        let mut execution = fixture
            .start(fixture.frame.clone(), Arc::new(AtomicBool::new(false)))
            .unwrap();
        let deadline = Instant::now() + Duration::from_secs(3);
        while execution.observation().output.is_empty() {
            assert!(Instant::now() < deadline);
            thread::sleep(WAIT);
        }
        let started = Instant::now();
        for _ in 0..100 {
            execution.apply(&fixture.frame).unwrap();
            assert!(execution.observation().output.len() <= CHUNK_LIMIT);
        }
        assert!(started.elapsed() < Duration::from_millis(500));
        execution.cancel();
        execution.join().unwrap();
        assert!(execution.observation().exited && execution.observation().failed);
    }

    #[cfg(unix)]
    #[test]
    fn revoked_or_replaced_root_never_launches_helper() {
        let fixture = Fixture::new("raise Exception('must not run')");
        let mut execution = fixture
            .start(fixture.frame.clone(), Arc::new(AtomicBool::new(true)))
            .unwrap();
        execution.join().unwrap();
        assert!(execution.observation().failed);
        let moved = fixture.path.with_extension("old");
        std::fs::rename(&fixture.path, &moved).unwrap();
        std::fs::create_dir(&fixture.path).unwrap();
        assert!(fixture
            .start(fixture.frame.clone(), Arc::new(AtomicBool::new(false)))
            .is_err());
        std::fs::remove_dir_all(&fixture.path).unwrap();
        std::fs::rename(moved, &fixture.path).unwrap();
    }
}
