use super::{ShellMode, ToolError};
use serde_json::{json, Value};
use crate::model::agent::ToolArtifactRole;
use std::io::Read;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

#[cfg(windows)]
#[path = "windows_process_job.rs"]
mod windows_process_job;

/// Observations and a stop signal owned by one admitted dispatch. A stop
/// cannot grant execution or change the immutable request/fencing tuple.
#[derive(Default)]
pub(crate) struct ExecutionControl {
    pub cancelled: AtomicBool,
    pub stdout_bytes: AtomicU64,
    pub stderr_bytes: AtomicU64,
    execution_deadline: OnceLock<Instant>,
    output_capture: Mutex<Option<Arc<dyn ToolOutputCapture>>>,
}

pub(crate) trait ToolOutputCapture: Send + Sync {
    fn append(&self, stderr: bool, bytes: &[u8]) -> Result<(), String>;
    fn finish(&self, stderr: bool) -> Result<Option<Value>, String>;
    fn resource(&self, name: &str, mime: &str, role: ToolArtifactRole, bytes: &[u8]) -> Result<Value, String>;
}

impl ExecutionControl {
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
    job: Option<windows_process_job::ProcessJob>,
    stopped: bool,
}

impl ProcessTree {
    pub fn spawn(mut command: Command) -> std::io::Result<Self> {
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            command.process_group(0);
        }
        #[cfg(windows)]
        {
            return windows_process_job::spawn(command)
                .map(|(child, job)| Self { child, job: Some(job), stopped: false });
        }
        #[cfg(not(windows))]
        {
        let child = command.spawn()?;
        Ok(Self {
            #[cfg(unix)]
            pid: child.id(),
            child,
            stopped: false,
        })
        }
    }

    pub fn stop(&mut self) {
        if self.stopped {
            return;
        }
        self.stopped = true;
        #[cfg(unix)]
        {
            // The child leads a new process group, never the app's group.
            unsafe {
                libc::kill(-(self.pid as i32), libc::SIGKILL);
            }
        }
        #[cfg(windows)]
        {
            // The kernel retains membership after the leader exits. Closing
            // this non-inherited handle also kills members if termination fails.
            if let Some(job) = self.job.take() {
                job.stop();
            }
        }
        let _ = self.child.kill();
    }
}

impl Drop for ProcessTree {
    fn drop(&mut self) {
        self.stop();
        let _ = self.child.wait();
    }
}

struct CapturedOutput {
    preview: Vec<u8>,
    total: u64,
    artifact: Option<Value>,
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
    loop {
        let n = match reader.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => n,
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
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
    Ok(CapturedOutput { preview, total, artifact })
}

pub(crate) fn spawn_shell(
    command: &str,
    raw_args: &[String],
    cwd: &Path,
    shell_mode: ShellMode,
    timeout_ms: u64,
    control: Option<Arc<ExecutionControl>>,
) -> Result<Value, ToolError> {
    let control = control.unwrap_or_default();
    if control.cancelled.load(Ordering::Acquire) {
        return Err(ToolError::execution_failed(
            "execution was stopped before process launch",
        ));
    }
    let started = Instant::now();
    let mut cmd = Command::new(command);
    cmd.args(raw_args)
        .current_dir(cwd)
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
    let stdout_control = control.clone();
    let stdout_thread =
        std::thread::spawn(move || drain(stdout, output_cap, &stdout_control, false));
    let stderr_control = control.clone();
    let stderr_thread =
        std::thread::spawn(move || drain(stderr, output_cap, &stderr_control, true));
    let mut timed_out = false;
    let mut cancelled = false;
    let mut wait_error = None;
    let exit_code = loop {
        match process.child.try_wait() {
            Ok(Some(status)) => break status.code().unwrap_or(-1),
            Ok(None) => {
                cancelled = control.cancelled.load(Ordering::Acquire);
                timed_out = started.elapsed() >= Duration::from_millis(timeout_ms);
                if cancelled || timed_out {
                    process.stop();
                    break process
                        .child
                        .wait()
                        .ok()
                        .and_then(|status| status.code())
                        .unwrap_or(-1);
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(error) => {
                wait_error = Some(error.to_string());
                process.stop();
                break -1;
            }
        }
    };
    // A one-shot execution also owns descendants left behind after its
    // leader exits. Close their pipes before joining the drainers.
    process.stop();
    let stdout = stdout_thread
        .join()
        .map_err(|_| ToolError::execution_failed("stdout capture panicked"))?
        .map_err(ToolError::execution_failed)?;
    let stderr = stderr_thread
        .join()
        .map_err(|_| ToolError::execution_failed("stderr capture panicked"))?
        .map_err(ToolError::execution_failed)?;
    let failure_reason = if cancelled {
        "execution cancelled"
    } else if timed_out {
        "execution deadline exceeded"
    } else if let Some(error) = wait_error.as_deref() {
        error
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
        "artifacts": artifacts,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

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
    fn stop_reaches_running_process_and_preserves_output() {
        let control = Arc::new(ExecutionControl::default());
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
