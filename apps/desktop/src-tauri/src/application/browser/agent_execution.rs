use super::{now_ms, BrowserError};
use crate::application::tools::shell_process::ExecutionControl;
use crate::model::agent::ClientCapabilityRequest;
use std::future::Future;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

/// The signed dispatch supplies the deadline; its original worker supplies
/// the stop signal. This does not own a second browser/session lifecycle.
pub(super) struct AgentExecution {
    control: Arc<ExecutionControl>,
    deadline_ms: u64,
}

impl AgentExecution {
    pub(super) fn from_request(
        request: &ClientCapabilityRequest,
        control: Option<Arc<ExecutionControl>>,
    ) -> Result<Self, String> {
        let deadline = request.execution_deadline.as_ref()
            .filter(|deadline| deadline.seconds >= 0 && (0..1_000_000_000).contains(&deadline.nanos))
            .ok_or("BROWSER_EXECUTION_DEADLINE_REQUIRED")?;
        let deadline_ms = (deadline.seconds as u64).checked_mul(1000)
            .and_then(|ms| ms.checked_add(deadline.nanos as u64 / 1_000_000))
            .ok_or("BROWSER_EXECUTION_DEADLINE_INVALID")?;
        Ok(Self { control: control.unwrap_or_default(), deadline_ms })
    }

    pub(super) fn check(&self) -> Result<(), BrowserError> {
        if self.control.cancelled.load(Ordering::Acquire) {
            return Err(BrowserError {
                code: "BROWSER_EXECUTION_CANCELLED",
                message: "The current browser tool was stopped; page data is retained.".to_string(),
            });
        }
        if now_ms() >= self.deadline_ms {
            return Err(BrowserError {
                code: "BROWSER_EXECUTION_DEADLINE_EXCEEDED",
                message: "The current browser tool exceeded its admitted deadline.".to_string(),
            });
        }
        Ok(())
    }

    pub(super) async fn run<T>(
        &self, future: impl Future<Output = Result<T, BrowserError>>,
    ) -> Result<T, BrowserError> {
        tokio::pin!(future);
        loop {
            self.check()?;
            tokio::select! {
                result = &mut future => return result,
                _ = tokio::time::sleep(Duration::from_millis(20)) => {}
            }
        }
        // Cancellation drops the actual operation future, releasing its Page
        // lock. The caller still owns the agent control guard during cleanup.
    }
}

pub(super) fn was_stopped(error: &str) -> bool {
    error.starts_with("BROWSER_EXECUTION_CANCELLED")
        || error.starts_with("BROWSER_EXECUTION_DEADLINE_EXCEEDED")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicBool;
    use std::time::Instant;

    struct PendingAction(Arc<AtomicBool>);
    impl Future for PendingAction {
        type Output = Result<(), BrowserError>;
        fn poll(self: std::pin::Pin<&mut Self>, _: &mut std::task::Context<'_>) -> std::task::Poll<Self::Output> {
            std::task::Poll::Pending
        }
    }
    impl Drop for PendingAction {
        fn drop(&mut self) { self.0.store(true, Ordering::Release); }
    }

    #[test]
    fn stop_drops_the_actual_pending_action() {
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let control = Arc::new(ExecutionControl::default());
        let dropped = Arc::new(AtomicBool::new(false));
        let execution = AgentExecution { control: control.clone(), deadline_ms: now_ms() + 5000 };
        runtime.block_on(async {
            let stop = async {
                tokio::time::sleep(Duration::from_millis(40)).await;
                control.cancelled.store(true, Ordering::Release);
            };
            let action = execution.run(PendingAction(dropped.clone()));
            let (result, ()) = tokio::join!(action, stop);
            assert_eq!(result.unwrap_err().code, "BROWSER_EXECUTION_CANCELLED");
            assert!(dropped.load(Ordering::Acquire));
        });
    }

    #[test]
    fn deadline_drops_the_actual_pending_action() {
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let dropped = Arc::new(AtomicBool::new(false));
        let execution = AgentExecution {
            control: Arc::default(), deadline_ms: now_ms() + 40,
        };
        let started = Instant::now();
        let result = runtime.block_on(execution.run(PendingAction(dropped.clone())));
        assert_eq!(result.unwrap_err().code, "BROWSER_EXECUTION_DEADLINE_EXCEEDED");
        assert!(dropped.load(Ordering::Acquire));
        assert!(started.elapsed() < Duration::from_secs(1));
    }
}
