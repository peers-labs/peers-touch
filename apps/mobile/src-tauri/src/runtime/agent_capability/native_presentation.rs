use std::sync::atomic::Ordering;
use std::time::Duration;

use client_capability_core::control::ExecutionControl;

use super::WorkerLifetime;

/// Waiting for an OS chooser never holds account or foreground admission.
/// The original Stop/lease can drain even when the native callback is paused.
pub(super) async fn wait_for_native<T, E>(
    action: impl std::future::Future<Output = Result<T, E>>,
    control: &ExecutionControl, lifetime: &WorkerLifetime, deadline_ms: u64,
) -> Result<T, String> {
    let mut action = Box::pin(action);
    loop {
        if control.cancelled.load(Ordering::Acquire) || lifetime.stopping.load(Ordering::Acquire) {
            return Err("CLIENT_CAPABILITY_NATIVE_PENDING_CANCELLED".into());
        }
        let now = super::now_ms()?;
        if now >= lifetime.expiry.load(Ordering::Acquire) || now as u64 >= deadline_ms {
            return Err("CLIENT_CAPABILITY_NATIVE_DEADLINE".into());
        }
        let budget = control.remaining_execution_budget()
            .map_err(|_| "CLIENT_CAPABILITY_NATIVE_DEADLINE")?
            .min(Duration::from_millis(100));
        match tokio::time::timeout(budget, action.as_mut()).await {
            Ok(result) => return result.map_err(|_| "CLIENT_CAPABILITY_NATIVE_UNAVAILABLE".into()),
            Err(_) => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[test]
    fn scope_stop_does_not_need_a_suspended_native_callback_to_finish_waiting() {
        let control = Arc::new(ExecutionControl::default());
        let now = super::super::now_ms().unwrap();
        control.bind_execution_deadline(now + 60_000, now).unwrap();
        let lifetime = Arc::new(WorkerLifetime::default());
        lifetime.expiry.store(now + 60_000, Ordering::Release);
        let current = lifetime.clone();
        let outcome = tauri::async_runtime::block_on(async {
            let stopper = tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(20)).await;
                current.stopping.store(true, Ordering::Release);
            });
            let result = wait_for_native(
                std::future::pending::<Result<(), String>>(), &control, &lifetime, (now + 60_000) as u64,
            ).await;
            stopper.await.unwrap();
            result
        });
        assert_eq!(outcome.unwrap_err(), "CLIENT_CAPABILITY_NATIVE_PENDING_CANCELLED");
    }

    #[test]
    fn lease_expiry_does_not_wait_for_a_suspended_callback() {
        let now = super::super::now_ms().unwrap();
        let control = ExecutionControl::default();
        control.bind_execution_deadline(now + 60_000, now).unwrap();
        let lifetime = WorkerLifetime::default();
        lifetime.expiry.store(now - 1, Ordering::Release);
        let result = tauri::async_runtime::block_on(wait_for_native(
            std::future::pending::<Result<(), String>>(), &control, &lifetime, (now + 60_000) as u64,
        ));
        assert_eq!(result.unwrap_err(), "CLIENT_CAPABILITY_NATIVE_DEADLINE");
    }
}
