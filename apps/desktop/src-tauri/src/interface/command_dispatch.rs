//! Scheduling policy for the entire application IPC command registry.
//!
//! Tauri runs synchronous generated handlers on the WebView's calling thread.
//! Business commands may wait for storage, locks or Station; none of that work
//! belongs on the native event loop. Domain-specific admission (device linking)
//! wraps this dispatcher and reserves ordering before scheduling.

use std::{
    panic::{catch_unwind, AssertUnwindSafe},
    sync::Arc,
};
use tauri::{ipc::Invoke, Runtime};
use crate::infrastructure::runtime_diagnostics as diagnostics;

#[derive(Debug, PartialEq, Eq)]
enum DispatchFailure {
    UnknownCommand,
    HandlerPanicked,
}

fn schedule<T: Send + 'static>(
    request: T,
    handler: impl FnOnce(T) -> bool + Send + 'static,
    reject: impl FnOnce(DispatchFailure) + Send + 'static,
) {
    tauri::async_runtime::spawn_blocking(move || {
        match catch_unwind(AssertUnwindSafe(|| handler(request))) {
            Ok(true) => {}
            Ok(false) => reject(DispatchFailure::UnknownCommand),
            Err(_) => reject(DispatchFailure::HandlerPanicked),
        }
    });
}

fn requires_main_thread(command: &str) -> bool {
    // These acceptance-only commands use MainThreadMarker directly. Native
    // product capabilities marshal their own AppKit mutations to the main
    // queue; they still enter through the background business dispatcher.
    #[cfg(all(feature = "acceptance-webdriver", target_os = "macos"))]
    if matches!(
        command,
        "acceptance_yield_activation" | "acceptance_request_activation"
    ) {
        return true;
    }
    let _ = command;
    false
}

/// A bounded synchronous wait used by the native regression Journey. It enters
/// through the same generated registry as production commands, so moving only
/// an individual business command to a worker cannot satisfy this oracle.
#[cfg(feature = "acceptance-webdriver")]
#[tauri::command]
pub fn acceptance_command_dispatch_probe(delay_ms: u64) -> Result<serde_json::Value, String> {
    if delay_ms > 3_000 {
        return Err("command dispatch probe is limited to 3000ms".into());
    }
    std::thread::sleep(std::time::Duration::from_millis(delay_ms));
    #[cfg(target_os = "macos")]
    let on_main_thread = objc2::MainThreadMarker::new().is_some();
    #[cfg(not(target_os = "macos"))]
    let on_main_thread = false;
    Ok(serde_json::json!({ "completed": true, "onMainThread": on_main_thread }))
}

pub fn with_background_dispatch<R: Runtime>(
    next: impl Fn(Invoke<R>) -> bool + Send + Sync + 'static,
) -> impl Fn(Invoke<R>) -> bool + Send + Sync + 'static {
    let next = Arc::new(next);
    move |invoke| {
        if requires_main_thread(invoke.message.command()) {
            return next(invoke);
        }
        let command = invoke.message.command().to_owned();
        let operation_id = invoke.message.headers().get("x-peers-operation-id")
            .and_then(|v| v.to_str().ok()).filter(|v| diagnostics::valid_id(v)).map(str::to_owned);
        let command_id = invoke.message.headers().get("x-peers-command-id")
            .and_then(|v| v.to_str().ok()).filter(|v| diagnostics::valid_id(v)).map(str::to_owned);
        let observed = !command.starts_with("runtime_diagnostics_") && !command.starts_with("frontend_log");
        if observed {
            diagnostics::record("native_command_admitted", serde_json::json!({
                "command": command, "operationId": operation_id, "commandId": command_id,
                "context": if operation_id.is_some() {"synchronous-handler"} else {"UNLINKED"},
            }));
        }
        let resolver = invoke.resolver.clone();
        let next = next.clone();
        schedule(
            invoke,
            move |invoke| diagnostics::with_operation(operation_id, ||
                diagnostics::with_command(command_id, || next(invoke))),
            move |failure| match failure {
                DispatchFailure::UnknownCommand => {
                    resolver.reject(format!("Command {command} not found"));
                }
                DispatchFailure::HandlerPanicked => {
                    tracing::error!(%command, "application IPC command panicked");
                    resolver.reject(format!("Command {command} failed"));
                }
            },
        );
        // The worker now owns both dispatch and the eventual response. Returning
        // false here would make Tauri reject a valid command before it runs.
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{sync::mpsc, thread, time::Duration};

    #[test]
    fn a_waiting_command_does_not_block_admission_or_an_independent_command() {
        let caller = thread::current().id();
        let (started_tx, started_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let (finished_tx, finished_rx) = mpsc::channel();
        schedule(
            release_rx,
            move |release| {
                started_tx.send(thread::current().id()).unwrap();
                release.recv_timeout(Duration::from_secs(5)).unwrap();
                finished_tx.send(()).unwrap();
                true
            },
            |_| panic!("registered command must not be rejected"),
        );
        assert_ne!(
            started_rx.recv_timeout(Duration::from_secs(5)).unwrap(),
            caller
        );
        let (fast_tx, fast_rx) = mpsc::channel();
        schedule(
            (),
            move |_| {
                fast_tx.send(()).unwrap();
                true
            },
            |_| panic!("registered command must not be rejected"),
        );
        let independent = fast_rx.recv_timeout(Duration::from_secs(2));
        let pending = finished_rx.try_recv().is_err();
        release_tx.send(()).unwrap();
        finished_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(independent.is_ok(), "independent command waited behind slow work");
        assert!(pending, "slow command did not remain pending");
    }

    #[test]
    fn unknown_and_panicking_handlers_report_terminal_failure() {
        for (panics, expected) in [
            (false, DispatchFailure::UnknownCommand),
            (true, DispatchFailure::HandlerPanicked),
        ] {
            let (tx, rx) = mpsc::channel();
            schedule(
                (),
                move |_| {
                    if panics {
                        panic!("simulated command failure");
                    }
                    false
                },
                move |failure| tx.send(failure).unwrap(),
            );
            assert_eq!(rx.recv_timeout(Duration::from_secs(5)).unwrap(), expected);
            assert!(rx.try_recv().is_err());
        }
    }

    #[test]
    fn business_and_native_product_commands_use_background_dispatch() {
        for command in [
            "messaging_recovery_status",
            "messaging_get_member_settings",
            "auth_validate_token",
            "station_set_active",
            "native_window_apply_auth_surface",
            "native_window_apply_ready_surface",
            "native_dock_set_badge",
        ] {
            assert!(!requires_main_thread(command), "{command}");
        }
        let activation_is_native =
            cfg!(all(feature = "acceptance-webdriver", target_os = "macos"));
        assert_eq!(
            requires_main_thread("acceptance_yield_activation"),
            activation_is_native
        );
        assert_eq!(
            requires_main_thread("acceptance_request_activation"),
            activation_is_native
        );
    }
}
