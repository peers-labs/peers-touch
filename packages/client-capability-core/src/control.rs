use crate::proto::{AgentHookToolInput, ToolArtifactRole};
use serde_json::Value;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

/// Observations and a stop signal owned by one admitted dispatch. A stop
/// cannot grant execution or change the immutable request/fencing tuple.
#[derive(Default)]
pub struct ExecutionControl {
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    #[test]
    fn execution_budget_is_required_and_cannot_be_extended() {
        let control = ExecutionControl::default();
        assert_eq!(
            control.remaining_execution_budget().unwrap_err(),
            "CLIENT_CAPABILITY_EXECUTION_DEADLINE_REQUIRED"
        );
        control.bind_execution_deadline(10_100, 10_000).unwrap();
        assert_eq!(
            control.bind_execution_deadline(20_000, 10_000).unwrap_err(),
            "CLIENT_CAPABILITY_EXECUTION_DEADLINE_ALREADY_BOUND"
        );
        assert!(control.remaining_execution_budget().unwrap() <= Duration::from_millis(100));
    }

    #[test]
    fn an_expired_signed_deadline_has_no_execution_budget() {
        let control = ExecutionControl::default();
        control.bind_execution_deadline(999, 1000).unwrap();
        assert_eq!(
            control.remaining_execution_budget().unwrap_err(),
            "CLIENT_CAPABILITY_EXECUTION_DEADLINE_EXPIRED"
        );
    }

    #[test]
    fn invalid_deadline_does_not_bind_a_new_budget() {
        let control = ExecutionControl::default();
        assert_eq!(
            control
                .bind_execution_deadline(i64::MAX, i64::MIN)
                .unwrap_err(),
            "CLIENT_CAPABILITY_EXECUTION_DEADLINE_INVALID"
        );
        assert_eq!(
            control.remaining_execution_budget().unwrap_err(),
            "CLIENT_CAPABILITY_EXECUTION_DEADLINE_REQUIRED"
        );
    }

    #[test]
    fn only_a_positive_original_receipt_read_releases_dispatch_cancellation() {
        let control = ExecutionControl::default();
        control.cancelled.store(true, Ordering::Release);
        assert!(control.resource_start_cancelled());
        let applied = Arc::new(AtomicBool::new(false));
        let reads = Arc::new(AtomicUsize::new(0));
        control
            .retain_applied_receipt_check({
                let applied = applied.clone();
                let reads = reads.clone();
                move || {
                    reads.fetch_add(1, Ordering::SeqCst);
                    applied.load(Ordering::Acquire)
                }
            })
            .unwrap();
        assert!(control.resource_start_cancelled());
        assert!(control.resource_start_cancelled());
        assert_eq!(reads.load(Ordering::SeqCst), 2);
        applied.store(true, Ordering::Release);
        assert!(!control.resource_start_cancelled());
        assert!(!control.resource_start_cancelled());
        assert_eq!(
            reads.load(Ordering::SeqCst),
            3,
            "immutable APPLIED read is cached"
        );
        assert!(
            control.cancelled.load(Ordering::Acquire),
            "the original stop signal stays set"
        );
        assert_eq!(
            control.retain_applied_receipt_check(|| true).unwrap_err(),
            "CLIENT_CAPABILITY_RECEIPT_CHECK_ALREADY_BOUND"
        );
    }
}

pub trait ToolOutputCapture: Send + Sync {
    fn append(&self, stderr: bool, bytes: &[u8]) -> Result<(), String>;
    fn finish(&self, stderr: bool) -> Result<Option<Value>, String>;
    fn resource(
        &self,
        name: &str,
        mime: &str,
        role: ToolArtifactRole,
        bytes: &[u8],
    ) -> Result<Value, String>;
}

impl ExecutionControl {
    /// The fence supplies a read of the original immutable receipt, not a
    /// second lifecycle flag. A completed start releases dispatch cancellation;
    /// the resource retains its own Stop, deadline and shutdown controls.
    pub fn retain_applied_receipt_check(
        &self,
        check: impl Fn() -> bool + Send + Sync + 'static,
    ) -> Result<(), String> {
        self.applied_receipt_check
            .set(Box::new(check))
            .map_err(|_| "CLIENT_CAPABILITY_RECEIPT_CHECK_ALREADY_BOUND".into())
    }

    /// Bind the validated HTTP hook request once for the dispatch. The size
    /// and shape guard matches the native command-input boundary.
    pub fn bind_http_hook_input(&self, input: AgentHookToolInput) -> Result<(), String> {
        if input.action_kind != "http"
            || input.hook_run_id.is_empty()
            || input.payload_json.is_empty()
            || input.payload_json.len() > 1024 * 1024
        {
            return Err("CLIENT_HOOK_HTTP_INPUT_INVALID".into());
        }
        self.http_hook_input
            .set(input)
            .map_err(|_| "CLIENT_HOOK_HTTP_INPUT_ALREADY_BOUND".into())
    }

    pub fn http_hook_input(&self) -> Option<&AgentHookToolInput> {
        self.http_hook_input.get()
    }

    /// Bind the original command stdin payload once; an empty or oversized
    /// payload is rejected before the process starts.
    pub fn bind_command_input(&self, input: &[u8]) -> Result<(), String> {
        if input.is_empty() || input.len() > 1024 * 1024 {
            return Err("CLIENT_HOOK_COMMAND_INPUT_INVALID".into());
        }
        self.command_input
            .set(input.to_vec())
            .map_err(|_| "CLIENT_HOOK_COMMAND_INPUT_ALREADY_BOUND".into())
    }

    /// The validated original command stdin payload once bound, if any.
    pub fn command_input(&self) -> Option<&Vec<u8>> {
        self.command_input.get()
    }

    pub fn resource_start_cancelled(&self) -> bool {
        if !self.cancelled.load(Ordering::Acquire) || self.applied_receipt_observed.get().is_some()
        {
            return false;
        }
        if self
            .applied_receipt_check
            .get()
            .is_some_and(|check| check())
        {
            let _ = self.applied_receipt_observed.set(());
            return false;
        }
        true
    }

    /// Bind the validated request's clock once, before admission can wait on
    /// receipts or resources. Transport phases consume this same deadline.
    pub fn bind_execution_deadline(&self, deadline_ms: i64, now_ms: i64) -> Result<(), String> {
        let remaining_ms = deadline_ms
            .checked_sub(now_ms)
            .ok_or("CLIENT_CAPABILITY_EXECUTION_DEADLINE_INVALID")?
            .max(0) as u64;
        let deadline = Instant::now()
            .checked_add(Duration::from_millis(remaining_ms))
            .ok_or("CLIENT_CAPABILITY_EXECUTION_DEADLINE_INVALID")?;
        self.execution_deadline
            .set(deadline)
            .map_err(|_| "CLIENT_CAPABILITY_EXECUTION_DEADLINE_ALREADY_BOUND".into())
    }

    pub fn execution_deadline(&self) -> Result<Instant, String> {
        self.execution_deadline
            .get()
            .copied()
            .ok_or_else(|| "CLIENT_CAPABILITY_EXECUTION_DEADLINE_REQUIRED".into())
    }

    pub fn remaining_execution_budget(&self) -> Result<Duration, String> {
        self.execution_deadline()?
            .checked_duration_since(Instant::now())
            .filter(|remaining| !remaining.is_zero())
            .ok_or_else(|| "CLIENT_CAPABILITY_EXECUTION_DEADLINE_EXPIRED".into())
    }

    pub fn retain_resource(
        &self,
        name: &str,
        mime: &str,
        role: ToolArtifactRole,
        bytes: &[u8],
    ) -> Result<Value, String> {
        self.capture()?
            .ok_or("CLIENT_TOOL_RESOURCE_CAPTURE_REQUIRED")?
            .resource(name, mime, role, bytes)
    }

    pub fn retain_output(&self, capture: Arc<dyn ToolOutputCapture>) -> Result<(), String> {
        let mut slot = self
            .output_capture
            .lock()
            .map_err(|_| "CLIENT_TOOL_OUTPUT_LOCK_FAILED")?;
        if slot.is_some() {
            return Err("CLIENT_TOOL_OUTPUT_ALREADY_BOUND".into());
        }
        *slot = Some(capture);
        Ok(())
    }

    pub fn capture(&self) -> Result<Option<Arc<dyn ToolOutputCapture>>, String> {
        self.output_capture
            .lock()
            .map(|slot| slot.clone())
            .map_err(|_| "CLIENT_TOOL_OUTPUT_LOCK_FAILED".into())
    }
}
