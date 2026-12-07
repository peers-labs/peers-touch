use super::{ShellMode, ToolError};
use serde_json::{json, Value};
use crate::model::agent::{AgentHookToolInput, ToolArtifactRole};
use std::io::{Read, Write};
use std::path::Path;
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

#[cfg(windows)]
#[path = "windows_process_job.rs"]
pub(crate) mod windows_process_job;

#[cfg(windows)]
#[path = "windows_pipe.rs"]
mod windows_pipe;

/// Observations and a stop signal owned by one admitted dispatch. A stop
/// cannot grant execution or change the immutable request/fencing tuple.
#[derive(Default)]
pub(crate) struct ExecutionControl {
    pub cancelled: AtomicBool,
    pub stdout_bytes: AtomicU64,
    pub stderr_bytes: AtomicU64,
    execution_deadline: OnceLock<Instant>,
    applied_receipt_check: OnceLock<Box<dyn Fn() -> bool + Send + Sync>>,
    applied_receipt_observed: OnceLock<()>,
    output_capture: Mutex<Option<Arc<dyn ToolOutputCapture>>>,
    command_input: OnceLock<Vec<u8>>,
    http_hook_input: OnceLock<AgentHookToolInput>,
}

pub(crate) trait ToolOutputCapture: Send + Sync {
    fn append(&self, stderr: bool, bytes: &[u8]) -> Result<(), String>;
    fn finish(&self, stderr: bool) -> Result<Option<Value>, String>;
    fn resource(&self, name: &str, mime: &str, role: ToolArtifactRole, bytes: &[u8]) -> Result<Value, String>;
}

impl ExecutionControl {
    pub(crate) fn bind_http_hook_input(&self, input: AgentHookToolInput) -> Result<(), String> {
        if input.action_kind != "http" || input.hook_run_id.is_empty()
            || input.payload_json.is_empty() || input.payload_json.len() > 1024 * 1024 {
            return Err("CLIENT_HOOK_HTTP_INPUT_INVALID".into());
        }
        self.http_hook_input.set(input).map_err(|_| "CLIENT_HOOK_HTTP_INPUT_ALREADY_BOUND".into())
    }

    pub(crate) fn http_hook_input(&self) -> Option<&AgentHookToolInput> {
        self.http_hook_input.get()
    }

    pub(crate) fn bind_command_input(&self, input: &[u8]) -> Result<(), String> {
        if input.is_empty() || input.len() > 1024 * 1024 {
            return Err("CLIENT_HOOK_COMMAND_INPUT_INVALID".into());
        }
        self.command_input.set(input.to_vec())
            .map_err(|_| "CLIENT_HOOK_COMMAND_INPUT_ALREADY_BOUND".into())
    }

    /// The fence supplies a read of the original immutable receipt, not a
    /// second lifecycle flag. A completed start releases dispatch cancellation;
    /// the resource retains its own Stop, deadline and shutdown controls.
    pub(crate) fn retain_applied_receipt_check(
        &self, check: impl Fn() -> bool + Send + Sync + 'static,
    ) -> Result<(), String> {
        self.applied_receipt_check.set(Box::new(check))
            .map_err(|_| "CLIENT_CAPABILITY_RECEIPT_CHECK_ALREADY_BOUND".into())
    }

    pub(crate) fn resource_start_cancelled(&self) -> bool {
        if !self.cancelled.load(Ordering::Acquire)
            || self.applied_receipt_observed.get().is_some() {
            return false;
        }
        if self.applied_receipt_check.get().is_some_and(|check| check()) {
            // APPLIED is immutable. Cache only a verified positive read so the
            // process monitor does not repeatedly reopen the encrypted ledger.
            let _ = self.applied_receipt_observed.set(());
            return false;
        }
        true
    }

    /// Bind the validated request's clock once, before admission can wait on
    /// receipts or resources. Transport phases consume this same deadline.
    pub(crate) fn bind_execution_deadline(&self, deadline_ms: i64, now_ms: i64) -> Result<(), String> {
        let remaining_ms = deadline_ms.checked_sub(now_ms)
            .ok_or("CLIENT_CAPABILITY_EXECUTION_DEADLINE_INVALID")?.max(0) as u64;
        let deadline = Instant::now().checked_add(Duration::from_millis(remaining_ms))
            .ok_or("CLIENT_CAPABILITY_EXECUTION_DEADLINE_INVALID")?;
        self.execution_deadline.set(deadline)
            .map_err(|_| "CLIENT_CAPABILITY_EXECUTION_DEADLINE_ALREADY_BOUND".into())
    }

    pub(crate) fn execution_deadline(&self) -> Result<Instant, String> {
        self.execution_deadline.get().copied()
            .ok_or_else(|| "CLIENT_CAPABILITY_EXECUTION_DEADLINE_REQUIRED".into())
    }

    pub(crate) fn remaining_execution_budget(&self) -> Result<Duration, String> {
        self.execution_deadline()?.checked_duration_since(Instant::now())
            .filter(|remaining| !remaining.is_zero())
            .ok_or_else(|| "CLIENT_CAPABILITY_EXECUTION_DEADLINE_EXPIRED".into())
    }

    pub fn retain_resource(
        &self, name: &str, mime: &str, role: ToolArtifactRole, bytes: &[u8],
    ) -> Result<Value, String> {
        self.capture()?.ok_or("CLIENT_TOOL_RESOURCE_CAPTURE_REQUIRED")?
            .resource(name, mime, role, bytes)
    }
    pub fn retain_output(&self, capture: Arc<dyn ToolOutputCapture>) -> Result<(), String> {
        let mut slot = self.output_capture.lock().map_err(|_| "CLIENT_TOOL_OUTPUT_LOCK_FAILED")?;
        if slot.is_some() { return Err("CLIENT_TOOL_OUTPUT_ALREADY_BOUND".into()); }
        *slot = Some(capture);
        Ok(())
    }

    fn capture(&self) -> Result<Option<Arc<dyn ToolOutputCapture>>, String> {
        self.output_capture.lock().map(|slot| slot.clone()).map_err(|_| "CLIENT_TOOL_OUTPUT_LOCK_FAILED".into())
    }
}

pub(crate) struct ProcessTree {
    pub child: Child,
    #[cfg(unix)]
    pid: u32,
    #[cfg(windows)]
    job: Option<Arc<windows_process_job::ProcessJob>>,
    stopped: bool,
    cleanup_deadline: Option<Instant>,
}

impl ProcessTree {
    #[cfg(windows)]
    pub(crate) fn native_job_custody(&self) -> Arc<windows_process_job::ProcessJob> {
        self.job.as_ref().expect("original command Job retained").clone()
    }

    pub fn spawn(mut command: Command) -> std::io::Result<Self> {
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            command.process_group(0);
        }
        #[cfg(windows)]
        {
            return windows_process_job::spawn(command)
                .map(|(child, job)| Self { child, job: Some(job), stopped: false, cleanup_deadline: None });
        }
        #[cfg(not(windows))]
        {
        let child = command.spawn()?;
        Ok(Self {
            #[cfg(unix)]
            pid: child.id(),
            child,
            stopped: false,
            cleanup_deadline: None,
        })
        }
    }

    pub fn stop_until(&mut self, deadline: Instant) -> Result<(), String> {
        let deadline = *self.cleanup_deadline.get_or_insert(deadline);
        if self.stopped {
            return Ok(());
        }
        #[cfg(unix)]
        {
            // Reap an already-exited leader before checking its group. Darwin
            // can return EPERM for an empty group until that zombie is reaped.
            let mut leader_exited = match self.freeze_leader_until(deadline) {
                Ok(exited) => exited,
                Err(error) => {
                    // Failed confirmation cannot grant successful cleanup, but
                    // still terminate owned members without a renewed wait.
                    let killed = unsafe { libc::kill(-(self.pid as i32), libc::SIGKILL) };
                    let group_error = if killed == 0 { None } else { Some(std::io::Error::last_os_error()) };
                    let leader = match self.child.try_wait() {
                        Ok(Some(_)) => Ok(()),
                        Ok(None) => self.child.kill(),
                        Err(error) => Err(error),
                    };
                    return Err(format!("{error}; best_effort_group_kill={killed}; \
                        group_error={group_error:?}; leader_kill={leader:?}"));
                }
            };
            // The child leads a new process group, never the app's group.
            loop {
                if unsafe { libc::kill(-(self.pid as i32), libc::SIGKILL) } == 0 {
                    break;
                }
                let error = std::io::Error::last_os_error();
                if error.raw_os_error() == Some(libc::ESRCH) {
                    break;
                }
                #[cfg(target_os = "macos")]
                if error.raw_os_error() == Some(libc::EPERM) {
                    // Output can arrive while the leader is still transitioning
                    // to a reapable zombie. Reuse the caller's cleanup deadline.
                    leader_exited |= self.child.try_wait().map_err(|error| error.to_string())?.is_some();
                    let (members, query_errno) = macos_process_group_members(self.pid);
                    if leader_exited && members == 0 && query_errno == 0 {
                        break;
                    }
                    if query_errno == 0 {
                        if let Some(remaining) = deadline.checked_duration_since(Instant::now()) {
                            std::thread::sleep(remaining.min(Duration::from_millis(5)));
                            continue;
                        }
                    }
                    return Err(format!(
                        "stop command process group: {error}; leader_reaped={leader_exited}; \
                         group_members={members}; group_query_errno={query_errno}; \
                         cleanup_deadline_expired={}", Instant::now() >= deadline,
                    ));
                }
                let _ = (leader_exited, deadline);
                return Err(format!("stop command process group: {error}"));
            }
        }
        #[cfg(windows)]
        {
            // The kernel retains membership after the leader exits. Closing
            // this non-inherited handle also kills members if termination fails.
            if let Some(job) = self.job.as_ref() {
                job.stop_until(deadline).map_err(|error| format!("stop command Job: {error}"))?;
            }
        }
        if self.child.try_wait().map_err(|error| error.to_string())?.is_none() {
            self.child.kill().map_err(|error| format!("stop command leader: {error}"))?;
        }
        self.stopped = true;
        Ok(())
    }

    pub fn reap_until(&mut self, deadline: Instant) -> Result<ExitStatus, String> {
        let deadline = self.cleanup_deadline.map_or(deadline, |first| first.min(deadline));
        loop {
            if let Some(status) = self.child.try_wait().map_err(|error| error.to_string())? {
                return Ok(status);
            }
            let remaining = deadline.checked_duration_since(Instant::now())
                .ok_or("COMMAND_CLEANUP_UNCONFIRMED")?;
            std::thread::sleep(remaining.min(Duration::from_millis(5)));
        }
    }

    pub fn cleanup_until(&mut self, deadline: Instant) -> Result<ExitStatus, String> {
        let stop = self.stop_until(deadline);
        self.reap_after_stop_until(stop, deadline)
    }

    fn reap_after_stop_until(
        &mut self, stop: Result<(), String>, deadline: Instant,
    ) -> Result<ExitStatus, String> {
        // Failed stop confirmation still owns terminal reaping. Reuse the first
        // deadline and preserve that failure even if the killed leader exits.
        let reap = self.reap_until(deadline);
        match (stop, reap) {
            (Ok(()), result) => result,
            (Err(stop), Ok(_)) => Err(stop),
            (Err(stop), Err(reap)) => Err(format!("{stop}; reap: {reap}")),
        }
    }

    #[cfg(unix)]
    fn freeze_leader_until(&mut self, deadline: Instant) -> Result<bool, String> {
        let mut submitted = false;
        loop {
            if self.child.try_wait().map_err(|error| error.to_string())?.is_some() {
                return Ok(true);
            }
            let remaining = deadline.checked_duration_since(Instant::now())
                .ok_or("COMMAND_LEADER_STOP_UNCONFIRMED: cleanup deadline expired")?;
            if !submitted {
                // Freeze the unreaped leader before killing descendants. Group
                // delivery is not atomic: killed children can wake their shell.
                if unsafe { libc::kill(self.pid as i32, libc::SIGSTOP) } == 0 {
                    submitted = true;
                } else {
                    let error = std::io::Error::last_os_error();
                    #[cfg(target_os = "macos")]
                    let exiting = error.raw_os_error() == Some(libc::EPERM);
                    #[cfg(not(target_os = "macos"))]
                    let exiting = false;
                    if error.raw_os_error() != Some(libc::ESRCH) && !exiting {
                        return Err(format!("freeze command leader: {error}"));
                    }
                }
            }
            if submitted {
                // WNOWAIT observes suspension/exit without stealing Child's
                // terminal status or making its cached PID unsafe to signal.
                let mut info: libc::siginfo_t = unsafe { std::mem::zeroed() };
                let result = unsafe { libc::waitid(libc::P_PID, self.pid as libc::id_t, &mut info,
                    libc::WSTOPPED | libc::WEXITED | libc::WNOHANG | libc::WNOWAIT) };
                if result == 0 {
                    if unsafe { info.si_pid() } == self.pid as libc::pid_t
                        && info.si_code == libc::CLD_STOPPED {
                        return Ok(false);
                    }
                } else {
                    let error = std::io::Error::last_os_error();
                    if error.raw_os_error() != Some(libc::EINTR) {
                        return Err(format!("observe command leader stop: {error}"));
                    }
                }
            }
            std::thread::sleep(remaining.min(Duration::from_millis(5)));
        }
    }
}

#[cfg(target_os = "macos")]
fn macos_process_group_members(pid: u32) -> (libc::c_int, libc::c_int) {
    #[link(name = "proc")]
    unsafe extern "C" {
        fn proc_listpgrppids(pgrpid: libc::pid_t, buffer: *mut libc::c_void, size: libc::c_int) -> libc::c_int;
    }
    let mut member = 0_i32;
    unsafe {
        *libc::__error() = 0;
        let count = proc_listpgrppids(pid as libc::pid_t,
            (&mut member as *mut i32).cast(), std::mem::size_of::<i32>() as i32);
        (count, *libc::__error())
    }
}

impl Drop for ProcessTree {
    fn drop(&mut self) {
        let deadline = Instant::now() + CLEANUP_TAIL;
        if let Err(error) = self.cleanup_until(deadline) {
            tracing::error!(%error, "command cleanup was not confirmed");
        }
    }
}

pub(crate) const CLEANUP_TAIL: Duration = Duration::from_millis(250);

/// Pipe endpoints remain owned by their workers. Unix nonblocking I/O lets
/// those workers close themselves even when a descendant escapes the group.
pub(crate) struct PipeBudget {
    pub cancelled: AtomicBool,
    deadline: Mutex<Instant>,
}

impl PipeBudget {
    pub fn new(deadline: Instant) -> Arc<Self> {
        Arc::new(Self { cancelled: AtomicBool::new(false), deadline: Mutex::new(deadline) })
    }

    pub fn close_by(&self, deadline: Instant) {
        let mut current = self.deadline.lock().unwrap_or_else(|error| error.into_inner());
        *current = (*current).min(deadline);
    }

    pub fn check(&self) -> std::io::Result<Duration> {
        let deadline = *self.deadline.lock().unwrap_or_else(|error| error.into_inner());
        if self.cancelled.load(Ordering::Acquire) {
            return Err(std::io::Error::new(std::io::ErrorKind::ConnectionAborted, "pipe exchange stopped"));
        }
        deadline.checked_duration_since(Instant::now()).filter(|d| !d.is_zero())
            .ok_or_else(|| std::io::Error::new(std::io::ErrorKind::TimedOut, "pipe deadline exceeded"))
    }
}

pub(crate) struct OwnedPipe<T> {
    inner: T,
    budget: Arc<PipeBudget>,
    #[cfg(unix)]
    fd: std::os::fd::RawFd,
    #[cfg(windows)]
    windows: Option<windows_pipe::PipeIo>,
}

#[cfg(unix)]
impl<T: std::os::fd::AsRawFd> OwnedPipe<T> {
    pub fn new(inner: T, budget: Arc<PipeBudget>) -> std::io::Result<Self> {
        let fd = inner.as_raw_fd();
        let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
        if flags < 0 || unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) } < 0 {
            return Err(std::io::Error::last_os_error());
        }
        Ok(Self { inner, budget, fd })
    }
}

#[cfg(not(unix))]
impl<T> OwnedPipe<T> {
    pub fn new(inner: T, budget: Arc<PipeBudget>) -> std::io::Result<Self> {
        Ok(Self {
            inner, budget,
            #[cfg(windows)]
            windows: None,
        })
    }
}

impl<T: Read> Read for OwnedPipe<T> {
    fn read(&mut self, bytes: &mut [u8]) -> std::io::Result<usize> {
        loop {
            let remaining = match self.budget.check() {
                Ok(remaining) => remaining,
                Err(error) => {
                    #[cfg(unix)]
                    if error.kind() == std::io::ErrorKind::TimedOut && !bytes.is_empty() {
                        // Persisting bytes already read can outlast the pipe
                        // tail. Credit only actual EOF on the same nonblocking
                        // descriptor: no open writer, unread bytes or error.
                        let mut descriptor = libc::pollfd {
                            fd: self.fd, events: libc::POLLIN, revents: 0,
                        };
                        let mut unread = 0_i32;
                        if unsafe { libc::poll(&mut descriptor, 1, 0) } == 1
                            && descriptor.revents & libc::POLLHUP != 0
                            && descriptor.revents & (libc::POLLERR | libc::POLLNVAL) == 0
                            && unsafe { libc::ioctl(self.fd, libc::FIONREAD, &mut unread) } == 0
                            && unread == 0
                            && matches!(self.inner.read(bytes), Ok(0))
                        {
                            return Ok(0);
                        }
                    }
                    return Err(error);
                }
            };
            #[cfg(windows)]
            let result = windows_pipe::perform(&mut self.windows, &self.budget, || self.inner.read(bytes));
            #[cfg(not(windows))]
            let result = self.inner.read(bytes);
            match result {
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(remaining.min(Duration::from_millis(5)));
                }
                result => return result,
            }
        }
    }
}

impl<T: Write> Write for OwnedPipe<T> {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        loop {
            let remaining = self.budget.check()?;
            #[cfg(windows)]
            let result = windows_pipe::perform(&mut self.windows, &self.budget, || self.inner.write(bytes));
            #[cfg(not(windows))]
            let result = self.inner.write(bytes);
            match result {
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(remaining.min(Duration::from_millis(5)));
                }
                result => return result,
            }
        }
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.budget.check()?;
        #[cfg(windows)]
        { windows_pipe::perform(&mut self.windows, &self.budget, || self.inner.flush()) }
        #[cfg(not(windows))]
        { self.inner.flush() }
    }
}

struct CapturedOutput {
    preview: Vec<u8>,
    total: u64,
    artifact: Option<Value>,
    complete: bool,
}

fn drain(
    mut reader: impl Read,
    cap: usize,
    control: &ExecutionControl,
    stderr: bool,
) -> Result<CapturedOutput, String> {
    let mut preview = Vec::with_capacity(cap.min(16 * 1024));
    let mut total = 0_u64;
    let mut chunk = [0_u8; 16 * 1024];
    let capture = control.capture()?;
    let mut complete = true;
    loop {
        let n = match reader.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => n,
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(error) if error.kind() == std::io::ErrorKind::TimedOut => {
                complete = false;
                break;
            }
            Err(error) => return Err(format!("read command output: {error}")),
        };
        total = total.saturating_add(n as u64);
        if let Some(capture) = &capture {
            if let Err(error) = capture.append(stderr, &chunk[..n]) {
                control.cancelled.store(true, Ordering::Release);
                return Err(error);
            }
        }
        let counter = if stderr {
            &control.stderr_bytes
        } else {
            &control.stdout_bytes
        };
        counter.store(total, Ordering::Release);
        let remaining = cap.saturating_sub(preview.len());
        preview.extend_from_slice(&chunk[..n.min(remaining)]);
    }
    let artifact = capture.map(|capture| capture.finish(stderr)).transpose()?.flatten();
    Ok(CapturedOutput { preview, total, artifact, complete })
}

pub(crate) fn spawn_shell(
    command: &str,
    raw_args: &[String],
    cwd: &Path,
    shell_mode: ShellMode,
    timeout_ms: u64,
    control: Option<Arc<ExecutionControl>>,
) -> Result<Value, ToolError> {
    let started = Instant::now();
    let tool_deadline = started.checked_add(Duration::from_millis(timeout_ms))
        .ok_or_else(|| ToolError::execution_failed("command deadline invalid"))?;
    let deadline = match control.as_ref() {
        Some(control) => {
            control.remaining_execution_budget().map_err(ToolError::execution_failed)?;
            tool_deadline.min(control.execution_deadline().map_err(ToolError::execution_failed)?)
        }
        None => tool_deadline,
    };
    let control = control.unwrap_or_default();
    if control.cancelled.load(Ordering::Acquire) {
        return Err(ToolError::execution_failed(
            "execution was stopped before process launch",
        ));
    }
    if Instant::now() >= deadline {
        return Err(ToolError::execution_failed("execution deadline expired before process launch"));
    }
    let mut cmd = Command::new(command);
    cmd.args(raw_args)
        .current_dir(cwd)
        .stdin(if control.command_input.get().is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut process = ProcessTree::spawn(cmd).map_err(|error| {
        ToolError::execution_failed(format!("failed to execute {command}: {error}"))
    })?;
    let stdout = process
        .child
        .stdout
        .take()
        .ok_or_else(|| ToolError::execution_failed("stdout pipe missing"))?;
    let stderr = process
        .child
        .stderr
        .take()
        .ok_or_else(|| ToolError::execution_failed("stderr pipe missing"))?;
    let output_cap = shell_mode.output_cap_bytes().min(8 * 1024);
    let pipe_budget = PipeBudget::new(deadline + CLEANUP_TAIL);
    let stdout = OwnedPipe::new(stdout, pipe_budget.clone()).map_err(|error| {
        ToolError::execution_failed(format!("configure stdout pipe: {error}"))
    })?;
    let stderr = OwnedPipe::new(stderr, pipe_budget.clone()).map_err(|error| {
        ToolError::execution_failed(format!("configure stderr pipe: {error}"))
    })?;
    let stdout_control = control.clone();
    let stdout_thread =
        std::thread::spawn(move || drain(stdout, output_cap, &stdout_control, false));
    let stderr_control = control.clone();
    let stderr_thread =
        std::thread::spawn(move || drain(stderr, output_cap, &stderr_control, true));
    let input_thread = if let Some(input) = control.command_input.get() {
        let mut stdin = OwnedPipe::new(
            process.child.stdin.take().ok_or_else(|| ToolError::execution_failed("stdin pipe missing"))?,
            pipe_budget.clone(),
        ).map_err(|error| ToolError::execution_failed(format!("configure stdin pipe: {error}")))?;
        let input = input.clone();
        let input_control = control.clone();
        Some(std::thread::spawn(move || -> Result<(), String> {
            for chunk in input.chunks(4096) {
                if input_control.cancelled.load(Ordering::Acquire) {
                    return Err("command input cancelled".into());
                }
                stdin.write_all(chunk).map_err(|error| error.to_string())?;
            }
            stdin.flush().map_err(|error| error.to_string())
        }))
    } else { None };
    let mut timed_out;
    let mut cancelled;
    let mut wait_error = None;
    let exit_code = loop {
        cancelled = control.cancelled.load(Ordering::Acquire);
        timed_out = Instant::now() >= deadline;
        if cancelled || timed_out {
            break -1;
        }
        match process.child.try_wait() {
            Ok(Some(status)) => {
                cancelled = control.cancelled.load(Ordering::Acquire);
                timed_out = Instant::now() >= deadline;
                break status.code().unwrap_or(-1);
            }
            Ok(None) => {
                std::thread::sleep(deadline.saturating_duration_since(Instant::now())
                    .min(Duration::from_millis(20)));
            }
            Err(error) => {
                wait_error = Some(error.to_string());
                break -1;
            }
        }
    };
    let cleanup_deadline = Instant::now() + CLEANUP_TAIL;
    pipe_budget.close_by(cleanup_deadline);
    let cleanup = process.cleanup_until(cleanup_deadline);
    let input_complete = input_thread.map_or(true, |thread| matches!(thread.join(), Ok(Ok(()))));
    let stdout = stdout_thread
        .join()
        .map_err(|_| ToolError::execution_failed("stdout capture panicked"))?
        .map_err(ToolError::execution_failed)?;
    let stderr = stderr_thread
        .join()
        .map_err(|_| ToolError::execution_failed("stderr capture panicked"))?
        .map_err(ToolError::execution_failed)?;
    let cleanup_confirmed = cleanup.is_ok() && stdout.complete && stderr.complete;
    let failure_reason = if cancelled {
        "execution cancelled"
    } else if timed_out {
        "execution deadline exceeded"
    } else if let Some(error) = wait_error.as_deref() {
        error
    } else if !cleanup_confirmed {
        "command cleanup or complete output unconfirmed"
    } else if !input_complete {
        "command input incomplete"
    } else if exit_code != 0 {
        "non-zero exit code"
    } else {
        ""
    };
    let artifacts = [stdout.artifact, stderr.artifact].into_iter().flatten().collect::<Vec<_>>();
    Ok(json!({
        "command": command, "args": raw_args, "cwd": cwd.display().to_string(),
        "exit_code": exit_code,
        "stdout": String::from_utf8_lossy(&stdout.preview),
        "stderr": String::from_utf8_lossy(&stderr.preview),
        "stdout_truncated": stdout.total > stdout.preview.len() as u64,
        "stderr_truncated": stderr.total > stderr.preview.len() as u64,
        "stdout_total_bytes": stdout.total, "stderr_total_bytes": stderr.total,
        "duration_ms": started.elapsed().as_millis() as u64,
        "timed_out": timed_out, "cancelled": cancelled, "failure_reason": failure_reason,
        "cleanup_confirmed": cleanup_confirmed,
        "stdout_complete": stdout.complete, "stderr_complete": stderr.complete,
        "input_complete": input_complete,
        "artifacts": artifacts,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn completed_output_capture_delay_does_not_erase_original_pipe_eof() {
        struct DelayedCapture;
        impl ToolOutputCapture for DelayedCapture {
            fn append(&self, stderr: bool, bytes: &[u8]) -> Result<(), String> {
                assert!(!stderr);
                assert_eq!(bytes, b"{\"decision\":\"allow\"}\n");
                // The original artifact sink can spend longer than the pipe
                // cleanup tail persisting bytes already read from the child.
                std::thread::sleep(CLEANUP_TAIL * 2);
                Ok(())
            }

            fn finish(&self, _: bool) -> Result<Option<Value>, String> {
                Ok(None)
            }

            fn resource(&self, _: &str, _: &str, _: ToolArtifactRole, _: &[u8]) -> Result<Value, String> {
                Err("this proof only captures the original command stream".into())
            }
        }
        let control = Arc::new(ExecutionControl::default());
        control.bind_execution_deadline(5000, 0).unwrap();
        control.bind_command_input(b"{\"decision\":\"allow\"}\n").unwrap();
        control.retain_output(Arc::new(DelayedCapture)).unwrap();
        let result = spawn_shell(
            "/bin/cat", &[], Path::new("/tmp"), ShellMode::FullAccess, 5000, Some(control),
        ).unwrap();
        assert_eq!(result["stdout"], "{\"decision\":\"allow\"}\n");
        assert_eq!(result["exit_code"], 0);
        assert_eq!(result["input_complete"], true);
        assert_eq!(result["stdout_complete"], true, "original output: {result}");
        assert_eq!(result["stderr_complete"], true);
        assert_eq!(result["cleanup_confirmed"], true);
    }

    #[cfg(unix)]
    #[test]
    fn expired_output_budget_refuses_unread_bytes_and_keeps_cancellation() {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", "printf unread"]).stdout(Stdio::piped());
        let mut process = ProcessTree::spawn(command).unwrap();
        process.reap_until(Instant::now() + Duration::from_secs(2)).unwrap();
        let budget = PipeBudget::new(Instant::now());
        let mut output = OwnedPipe::new(process.child.stdout.take().unwrap(), budget).unwrap();
        let mut bytes = [0; 16];
        assert_eq!(output.read(&mut bytes).unwrap_err().kind(), std::io::ErrorKind::TimedOut);
        let mut original = Vec::new();
        output.inner.read_to_end(&mut original).unwrap();
        assert_eq!(original, b"unread", "expired proof consumed unconfirmed bytes");
        assert_eq!(output.read(&mut bytes).unwrap(), 0);
        output.budget.cancelled.store(true, Ordering::Release);
        assert_eq!(output.read(&mut bytes).unwrap_err().kind(), std::io::ErrorKind::ConnectionAborted);
    }

    #[cfg(unix)]
    #[test]
    fn hook_stdin_uses_original_command_and_preserves_exact_bytes() {
        let control = Arc::new(ExecutionControl::default());
        control.bind_execution_deadline(5000, 0).unwrap();
        let input = br#"{"event":"PreToolUse","value":"$(touch forbidden) `false`","id":9007199254740993}"#;
        control.bind_command_input(input).unwrap();
        assert!(control.bind_command_input(b"changed").is_err());
        let output = spawn_shell("/bin/cat", &[], Path::new("/tmp"), ShellMode::FullAccess, 5000, Some(control)).unwrap();
        assert_eq!(output["stdout"].as_str().unwrap().as_bytes(), input);
        assert_eq!(output["exit_code"], 0);
        assert_eq!(output["input_complete"], true);
        assert_eq!(output["cleanup_confirmed"], true);
    }

    #[cfg(unix)]
    #[test]
    fn hook_stdin_cancellation_joins_original_command_and_writer() {
        let control = Arc::new(ExecutionControl::default());
        control.bind_execution_deadline(5000, 0).unwrap();
        control.bind_command_input(&vec![b'x'; 1024 * 1024]).unwrap();
        let running = control.clone();
        let thread = std::thread::spawn(move || spawn_shell(
            "/bin/sh", &["-c".into(), "printf ready; sleep 30".into()],
            Path::new("/tmp"), ShellMode::FullAccess, 5000, Some(running),
        ));
        let deadline = Instant::now() + Duration::from_secs(2);
        while control.stdout_bytes.load(Ordering::Acquire) == 0 {
            assert!(Instant::now() < deadline, "original command did not start");
            std::thread::yield_now();
        }
        control.cancelled.store(true, Ordering::Release);
        let output = thread.join().unwrap().unwrap();
        assert_eq!(output["cancelled"], true);
        assert_eq!(output["input_complete"], false);
        assert_eq!(output["cleanup_confirmed"], true);
    }

    #[cfg(unix)]
    #[test]
    fn failed_stop_still_reaps_the_owned_leader_without_erasing_the_error() {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", "printf ready; sleep 30"]).stdout(Stdio::piped());
        let mut process = ProcessTree::spawn(command).unwrap();
        let mut ready = [0; 5];
        process.child.stdout.take().unwrap().read_exact(&mut ready).unwrap();
        let deadline = Instant::now() + CLEANUP_TAIL;
        process.cleanup_deadline = Some(deadline);
        assert_eq!(unsafe { libc::kill(-(process.pid as i32), libc::SIGKILL) }, 0);
        let error = process.reap_after_stop_until(
            Err("injected stop observation failure".into()), Instant::now() + CLEANUP_TAIL,
        ).unwrap_err();
        assert_eq!(error, "injected stop observation failure");
        assert!(process.child.try_wait().unwrap().is_some());
        assert_eq!(process.cleanup_deadline, Some(deadline));
        process.cleanup_until(Instant::now() + CLEANUP_TAIL).unwrap();
        assert_eq!(process.cleanup_deadline, Some(deadline));
    }

    #[cfg(unix)]
    #[test]
    fn confirmed_stopped_shell_cannot_continue_when_its_child_is_killed_first() {
        use std::io::{BufRead, BufReader};
        use std::os::fd::AsRawFd;
        let mut command = Command::new("/bin/sh");
        command.args(["-c", "sleep 30 & child=$!; printf '%s\\n' \"$child\"; wait \"$child\"; printf late"])
            .stdout(Stdio::piped()).stderr(Stdio::null());
        let mut process = ProcessTree::spawn(command).unwrap();
        let pipes = PipeBudget::new(Instant::now() + Duration::from_secs(2));
        let mut output = BufReader::new(OwnedPipe::new(process.child.stdout.take().unwrap(), pipes).unwrap());
        let mut ready = String::new();
        output.read_line(&mut ready).unwrap();
        let child: libc::pid_t = ready.trim().parse().unwrap();
        assert!(!process.freeze_leader_until(Instant::now() + CLEANUP_TAIL).unwrap());
        let mut info: libc::siginfo_t = unsafe { std::mem::zeroed() };
        assert_eq!(unsafe { libc::waitid(libc::P_PID, process.pid as libc::id_t, &mut info,
            libc::WSTOPPED | libc::WNOHANG | libc::WNOWAIT) }, 0);
        assert_eq!(info.si_code, libc::CLD_STOPPED);
        // Force the old failure ordering after positive suspension evidence.
        assert_eq!(unsafe { libc::kill(child, libc::SIGKILL) }, 0);
        let mut descriptor = libc::pollfd { fd: output.get_ref().inner.as_raw_fd(),
            events: libc::POLLIN, revents: 0 };
        assert_eq!(unsafe { libc::poll(&mut descriptor, 1, 100) }, 0,
            "stopped shell continued after its child died");
        let deadline = Instant::now() + CLEANUP_TAIL;
        process.stop_until(deadline).unwrap();
        process.reap_until(deadline).unwrap();
        let mut remainder = Vec::new();
        output.read_to_end(&mut remainder).unwrap();
        assert!(remainder.is_empty());
        process.stop_until(Instant::now() + CLEANUP_TAIL).unwrap();
        assert_eq!(process.cleanup_deadline, Some(deadline));
    }

    #[cfg(unix)]
    #[test]
    fn stopping_a_waiting_shell_never_executes_its_next_command() {
        for _ in 0..24 {
            let mut command = Command::new("/bin/sh");
            command.args(["-c", "sleep 30 & printf ready; wait; printf late"])
                .stdout(Stdio::piped()).stderr(Stdio::null());
            let mut process = ProcessTree::spawn(command).unwrap();
            let pipes = PipeBudget::new(Instant::now() + Duration::from_secs(2));
            let mut output = OwnedPipe::new(process.child.stdout.take().unwrap(), pipes.clone()).unwrap();
            let mut ready = [0; 5];
            output.read_exact(&mut ready).unwrap();
            assert_eq!(&ready, b"ready");
            let deadline = Instant::now() + CLEANUP_TAIL;
            pipes.close_by(deadline);
            process.stop_until(deadline).unwrap();
            process.reap_until(deadline).unwrap();
            let mut after_stop = Vec::new();
            output.read_to_end(&mut after_stop).unwrap();
            assert!(after_stop.is_empty(), "shell continued after stop: {after_stop:?}");
            assert!(Instant::now() <= deadline);
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn output_then_exit_is_reaped_within_one_cleanup_tail() {
        for _ in 0..48 {
            let mut command = Command::new("/bin/sh");
            command.args(["-c", "printf ready"]).stdout(Stdio::piped());
            let mut process = ProcessTree::spawn(command).unwrap();
            let mut output = [0; 5];
            process.child.stdout.take().unwrap().read_exact(&mut output).unwrap();
            assert_eq!(&output, b"ready");
            let deadline = Instant::now() + CLEANUP_TAIL;
            process.stop_until(deadline).unwrap();
            process.reap_until(deadline).unwrap();
            assert_eq!(macos_process_group_members(process.pid), (0, 0));
            assert!(Instant::now() <= deadline);
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn reaped_leader_does_not_mean_its_live_process_group_is_empty() {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", "sleep 30 & printf ready"]).stdout(Stdio::piped());
        let mut process = ProcessTree::spawn(command).unwrap();
        let mut output = [0; 5];
        process.child.stdout.take().unwrap().read_exact(&mut output).unwrap();
        process.reap_until(Instant::now() + CLEANUP_TAIL).unwrap();
        let (members, errno) = macos_process_group_members(process.pid);
        assert!(members > 0);
        assert_eq!(errno, 0);
        assert!(!process.stopped);
        let deadline = Instant::now() + CLEANUP_TAIL;
        process.stop_until(deadline).unwrap();
        process.reap_until(deadline).unwrap();
        while macos_process_group_members(process.pid) != (0, 0) {
            assert!(Instant::now() < deadline, "owned descendant survived cleanup");
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    #[test]
    fn execution_budget_is_required_and_cannot_be_extended() {
        let control = ExecutionControl::default();
        assert_eq!(control.remaining_execution_budget().unwrap_err(),
            "CLIENT_CAPABILITY_EXECUTION_DEADLINE_REQUIRED");
        control.bind_execution_deadline(10_100, 10_000).unwrap();
        assert_eq!(control.bind_execution_deadline(20_000, 10_000).unwrap_err(),
            "CLIENT_CAPABILITY_EXECUTION_DEADLINE_ALREADY_BOUND");
        assert!(control.remaining_execution_budget().unwrap() <= Duration::from_millis(100));
    }

    #[test]
    fn an_expired_signed_deadline_has_no_execution_budget() {
        let control = ExecutionControl::default();
        control.bind_execution_deadline(999, 1000).unwrap();
        assert_eq!(control.remaining_execution_budget().unwrap_err(),
            "CLIENT_CAPABILITY_EXECUTION_DEADLINE_EXPIRED");
    }

    #[test]
    fn counts_every_byte_after_preview_fills() {
        let control = ExecutionControl::default();
        let bytes = vec![b'x'; 140_001];
        let output = drain(bytes.as_slice(), 17, &control, false).unwrap();
        assert_eq!(output.preview, bytes[..17]);
        assert_eq!(output.total, bytes.len() as u64);
        assert_eq!(control.stdout_bytes.load(Ordering::Acquire), output.total);
    }

    #[cfg(unix)]
    #[test]
    fn timeout_preserves_output_and_closes_descendant_pipes() {
        let started = Instant::now();
        let result = spawn_shell(
            "sh",
            &["-c".into(), "printf partial; sleep 30 & wait".into()],
            Path::new("/tmp"),
            ShellMode::FullAccess,
            100,
            None,
        )
        .unwrap();
        assert_eq!(result["stdout"], "partial");
        assert_eq!(result["timed_out"], true);
        assert!(started.elapsed() < Duration::from_secs(3));
    }

    #[cfg(unix)]
    #[test]
    fn signed_deadline_limits_the_running_command_and_retains_output() {
        let control = Arc::new(ExecutionControl::default());
        control.bind_execution_deadline(100, 0).unwrap();
        let started = Instant::now();
        let result = spawn_shell(
            "sh", &["-c".into(), "printf partial; sleep 2; printf late".into()],
            Path::new("/tmp"), ShellMode::FullAccess, 5_000, Some(control),
        ).unwrap();
        assert_eq!(result["stdout"], "partial", "complete command result: {result}");
        assert_eq!(result["timed_out"], true);
        assert_eq!(result["cleanup_confirmed"], true);
        assert!(started.elapsed() < Duration::from_secs(1));
    }

    #[cfg(unix)]
    #[test]
    fn expired_control_refuses_launch_and_consumed_budget_is_not_reset() {
        let marker = std::env::temp_dir().join(format!("expired-shell-{}", uuid::Uuid::new_v4()));
        let control = Arc::new(ExecutionControl::default());
        control.bind_execution_deadline(0, 0).unwrap();
        let error = spawn_shell(
            "touch", &[marker.display().to_string()], Path::new("/tmp"),
            ShellMode::FullAccess, 5_000, Some(control),
        ).unwrap_err();
        assert!(error.to_string().contains("CLIENT_CAPABILITY_EXECUTION_DEADLINE_EXPIRED"));
        assert!(!marker.exists());

        let control = Arc::new(ExecutionControl::default());
        control.bind_execution_deadline(180, 0).unwrap();
        std::thread::sleep(Duration::from_millis(100));
        let started = Instant::now();
        let result = spawn_shell(
            "sh", &["-c".into(), "printf partial; sleep 2; printf late".into()],
            Path::new("/tmp"), ShellMode::FullAccess, 5_000, Some(control),
        ).unwrap();
        assert_eq!(result["stdout"], "partial", "complete command result: {result}");
        assert_eq!(result["timed_out"], true);
        assert_eq!(result["cleanup_confirmed"], true);
        assert!(started.elapsed() < Duration::from_millis(500));
    }

    #[cfg(unix)]
    #[test]
    fn tool_timeout_remains_shorter_than_a_valid_signed_budget() {
        let control = Arc::new(ExecutionControl::default());
        control.bind_execution_deadline(5_000, 0).unwrap();
        let result = spawn_shell(
            "sh", &["-c".into(), "printf partial; sleep 2; printf late".into()],
            Path::new("/tmp"), ShellMode::FullAccess, 100, Some(control),
        ).unwrap();
        assert_eq!(result["stdout"], "partial", "complete command result: {result}");
        assert_eq!(result["timed_out"], true);
        assert_eq!(result["cleanup_confirmed"], true);
    }

    #[cfg(unix)]
    #[test]
    fn escaped_stdout_does_not_keep_local_capture_workers_alive() {
        for live_leader in [true, false] {
            let script = format!(
                "import os,sys,time\nchild=os.fork()\nif child == 0:\n os.setsid()\n sys.stdout.write('partial\\n')\n sys.stdout.flush()\n time.sleep(1.5)\n os._exit(0)\n{}\n",
                if live_leader { "time.sleep(1.5)" } else { "os._exit(0)" },
            );
            let started = Instant::now();
            let result = spawn_shell(
                "python3", &["-c".into(), script], Path::new("/tmp"),
                ShellMode::FullAccess, 100, None,
            ).unwrap();
            assert_eq!(result["stdout"], "partial\n");
            assert_eq!(result["stdout_complete"], false);
            assert_eq!(result["cleanup_confirmed"], false);
            assert!(started.elapsed() < Duration::from_secs(1));
        }
    }

    #[cfg(unix)]
    #[test]
    fn stop_reaches_running_process_and_preserves_output() {
        let control = Arc::new(ExecutionControl::default());
        control.bind_execution_deadline(30_000, 0).unwrap();
        let running = control.clone();
        let handle = std::thread::spawn(move || {
            spawn_shell(
                "sh",
                &["-c".into(), "printf started; sleep 30 & wait".into()],
                Path::new("/tmp"),
                ShellMode::FullAccess,
                30_000,
                Some(running),
            )
            .unwrap()
        });
        let started = Instant::now();
        while control.stdout_bytes.load(Ordering::Acquire) == 0 {
            assert!(started.elapsed() < Duration::from_secs(3));
            std::thread::yield_now();
        }
        control.cancelled.store(true, Ordering::Release);
        let result = handle.join().unwrap();
        assert_eq!(result["cancelled"], true);
        assert_eq!(result["stdout"], "started");
        assert!(started.elapsed() < Duration::from_secs(3));
    }
}
