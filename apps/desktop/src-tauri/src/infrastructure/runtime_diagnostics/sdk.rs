//! Reuse Sentry's panic/backtrace and Tauri context/termination integrations.
//! A local transport is mandatory: no DSN or ambient environment can enable upload.
use super::record;
use serde_json::json;
use std::{sync::Arc, time::Duration};

struct LocalTransport;

impl sentry::Transport for LocalTransport {
    fn send_envelope(&self, _envelope: sentry::Envelope) {
        // before_send stores the bounded error projection. SDK envelopes can
        // contain attachments/private memory and are not a second log store.
    }
    fn flush(&self, _timeout: Duration) -> bool { true }
}

pub fn initialize() -> (sentry::ClientInitGuard, tauri_plugin_sentry::Sentry) {
    let plugin = tauri_plugin_sentry::Sentry::with_options(tauri_plugin_sentry::Options {
        javascript: tauri_plugin_sentry::JavaScriptOptions::no_injection(),
        breadcrumbs: tauri_plugin_sentry::BreadcrumbOptions::disabled(),
    });
    let mut options = sentry::ClientOptions::new().add_integration(plugin.clone());
        // A syntactically valid local DSN activates SDK processing. LocalTransport
        // never opens a socket and ignores every envelope.
    options.dsn = "https://local@localhost/1".parse().ok();
    options.release = option_env!("PT_BUILD_SOURCE_COMMIT").map(Into::into);
    options.transport = Some(Arc::new(|_: &sentry::ClientOptions| {
            Arc::new(LocalTransport) as Arc<dyn sentry::Transport>
        }));
    options.before_send = Some(Arc::new(|event| {
            if !matches!(event.level, sentry::Level::Error | sentry::Level::Fatal) {
                return None;
            }
            let panic = event.exception.values.iter().any(|exception|
                exception.mechanism.as_ref().is_some_and(|mechanism| mechanism.ty == "panic"));
            let frames: Vec<_> = event.exception.values.iter().flat_map(|exception| {
                exception.stacktrace.as_ref().into_iter().flat_map(|trace| trace.frames.iter())
            }).rev().filter(|frame| !frame.function.as_deref().is_some_and(|function|
                function.starts_with("sentry_") || function.starts_with("backtrace::")
                    || function.starts_with("std::panicking::")))
                .take(12).map(|frame| {
                json!({"function": frame.function.as_deref().map(|s| s.chars().take(120).collect::<String>()),
                    "file": frame.filename.as_deref().and_then(|s| std::path::Path::new(s).file_name())
                        .map(|s| s.to_string_lossy().chars().take(80).collect::<String>()),
                    "line": frame.lineno})
            }).collect();
            record("sdk_error", json!({"eventId": event.event_id.to_string(),
                "level": format!("{:?}", event.level), "source": if panic {"panic"} else {"error"},
                "operationId": super::current_operation(), "commandId": super::current_command(),
                "frames": frames,
                "privacy": "messages-values-user-request-and-attachments-excluded"}));
            // Processing ends locally; don't enqueue a transport event as well.
            None
        }));
    (sentry::init(options), plugin)
}
