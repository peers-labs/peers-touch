#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(all(target_os = "macos", feature = "custom-protocol"))]
tauri::embed_plist::embed_info_plist!("../Info.plist");

#[cfg(feature = "acceptance-webdriver")]
mod acceptance;
mod application;
mod bootstrap;
mod contracts;
mod domain;
mod error;
mod infrastructure;
mod interface;
mod messaging;
mod model;
mod secure_content;
mod social;
mod state;

// Prost-generated `peers.actor` (session_api) and auth/oauth use `super::super::peers_touch::...`
// when including `peers_touch.model.actor.v1.ActorRef`. Mirror that path at the crate root.
pub mod peers_touch {
    pub mod model {
        pub mod actor {
            pub mod v1 {
                pub use crate::model::actor::v1::*;
            }
        }
        pub mod chat {
            pub mod v1 {
                pub use crate::model::chat::v1::*;
            }
        }
        pub mod common {
            pub mod v1 {
                pub use crate::model::common::v1::*;
            }
        }
    }
}

use interface::tauri_commands::{
    account, actor, admin, agent_events, agent_growth, agent_hooks, agent_logical_artifact,
    agent_orchestration, agent_turn, agent_workspace, agent_workspace_fs, agents,
    applets, auth, bot, capability_authority, channels, computer_use, conversation, cron, crypto,
    desktop_capture, evaluation, extensibility, federation, frontend_log, frontend_telemetry, home, host_events,
    i18n, ice, key_exchange, mcp, memory, messaging as messaging_commands, messaging_files,
    messaging_recovery, native_surface, notebook, notification, oauth2, oss,
    presence, profile, provider, realtime, runtime_evidence, runtime_diagnostics, search, skills,
    browser,
    skills_market, social as social_commands, station, system, terminal, tool_grant, tools,
    x_config,
};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{Emitter, Manager};

const MESSAGING_PROJECTION_CHANGED_EVENT: &str = "messaging:projection-changed";

#[cfg(all(feature = "acceptance-webdriver", target_os = "macos"))]
fn configure_acceptance_window_level(window: &tauri::WebviewWindow) -> std::io::Result<()> {
    use dispatch2::DispatchQueue;
    use objc2_app_kit::{NSNormalWindowLevel, NSWindow, NSWindowCollectionBehavior};

    let ns_window = window.ns_window().map_err(|error| {
        std::io::Error::other(format!("acceptance native window lookup failed: {error}"))
    })? as usize;
    DispatchQueue::main().exec_async(move || {
        let ns_window = unsafe { &*(ns_window as *mut NSWindow) };
        let collection_behavior = ns_window.collectionBehavior()
            | NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::FullScreenAuxiliary;
        ns_window.setCollectionBehavior(collection_behavior);
        // Preserve AppKit's document tier so Quick Look and external apps can
        // become visible after the user's file action.
        ns_window.setLevel(NSNormalWindowLevel);
    });
    Ok(())
}

#[cfg(all(feature = "acceptance-webdriver", not(target_os = "macos")))]
fn configure_acceptance_window_level(_window: &tauri::WebviewWindow) -> std::io::Result<()> {
    Ok(())
}

#[cfg(all(feature = "acceptance-webdriver", target_os = "macos"))]
#[tauri::command]
fn acceptance_yield_activation(target_pid: i32) -> error::AppResult<serde_json::Value> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSApplication, NSRunningApplication};
    if let Err(reason) = application::acceptance_console::require_live_console() {
        return error::AppResult::fail(error::ErrorCode::Unauthorized, reason, None);
    }

    let Some(main_thread) = MainThreadMarker::new() else {
        return error::AppResult::fail(
            error::ErrorCode::InternalError,
            "acceptance activation yield must run on the AppKit main thread",
            Some(serde_json::json!({ "targetPid": target_pid })),
        );
    };
    let Some(target) = NSRunningApplication::runningApplicationWithProcessIdentifier(target_pid)
    else {
        return error::AppResult::fail(
            error::ErrorCode::NotFound,
            "acceptance activation target process is unavailable",
            Some(serde_json::json!({ "targetPid": target_pid })),
        );
    };

    NSApplication::sharedApplication(main_thread).yieldActivationToApplication(&target);
    error::AppResult::success(serde_json::json!({ "targetPid": target_pid }))
}

#[cfg(all(feature = "acceptance-webdriver", target_os = "macos"))]
#[tauri::command]
#[allow(deprecated)]
fn acceptance_request_activation() -> error::AppResult<serde_json::Value> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::NSApplication;
    if let Err(reason) = application::acceptance_console::require_live_console() {
        return error::AppResult::fail(error::ErrorCode::Unauthorized, reason, None);
    }

    let Some(main_thread) = MainThreadMarker::new() else {
        return error::AppResult::fail(
            error::ErrorCode::InternalError,
            "acceptance activation request must run on the AppKit main thread",
            None,
        );
    };

    NSApplication::sharedApplication(main_thread).activateIgnoringOtherApps(true);
    error::AppResult::success(serde_json::json!({ "requested": true }))
}

#[cfg(feature = "acceptance-webdriver")]
fn acceptance_input_mode_is_exclusive(
    mode: Option<&str>,
    isolation: Option<&str>,
    execution_policy: Option<&str>,
    operator_authorization: Option<&str>,
) -> Result<bool, String> {
    match mode.unwrap_or("semantic-nonintrusive") {
        "semantic-nonintrusive" => Ok(false),
        "exclusive-native-input" => {
            let authorized_development = isolation == Some("shared-user-session")
                && execution_policy == Some("development")
                && operator_authorization.is_some_and(|reference| !reference.trim().is_empty());
            if isolation == Some("isolated-gui-session") || authorized_development {
                Ok(true)
            } else {
                Err("exclusive-native-input requires \
                     PT_ACCEPTANCE_DESKTOP_INPUT_ISOLATION=isolated-gui-session"
                    .to_string())
            }
        }
        value => Err(format!(
            "unsupported Desktop input mode {value:?}; expected \
             semantic-nonintrusive or exclusive-native-input"
        )),
    }
}

#[cfg(feature = "acceptance-webdriver")]
fn configure_acceptance_window(
    window: &tauri::WebviewWindow,
    _exclusive_native_input: bool,
) -> std::io::Result<()> {
    let state = window.state::<Arc<application::window_sizing::WindowSizingState>>();
    application::window_sizing::initialize_acceptance_placement(
        &window.as_ref().window(), &state,
    ).map_err(std::io::Error::other)?;
    #[cfg(not(target_os = "macos"))]
    window.show().map_err(|error| {
        std::io::Error::other(format!("acceptance window show failed: {error}"))
    })?;
    #[cfg(target_os = "macos")]
    if _exclusive_native_input {
        application::acceptance_console::require_live_console().map_err(std::io::Error::other)?;
        window.show().map_err(|error| {
            std::io::Error::other(format!("acceptance window show failed: {error}"))
        })?;
    }
    configure_acceptance_window_level(window)?;
    Ok(())
}

#[cfg(all(test, feature = "acceptance-webdriver"))]
mod acceptance_window_tests {
    use super::acceptance_input_mode_is_exclusive;

    #[test]
    fn semantic_input_is_the_default() {
        assert!(!acceptance_input_mode_is_exclusive(None, None, None, None).expect("mode should parse"));
        assert!(
            !acceptance_input_mode_is_exclusive(Some("semantic-nonintrusive"), None, None, None)
                .expect("mode should parse")
        );
    }

    #[test]
    fn exclusive_input_requires_an_explicit_mode() {
        assert!(acceptance_input_mode_is_exclusive(
            Some("exclusive-native-input"),
            Some("isolated-gui-session"),
            None,
            None,
        )
        .expect("mode should parse"));
        assert!(acceptance_input_mode_is_exclusive(Some("exclusive-native-input"), None, None, None).is_err());
        assert!(acceptance_input_mode_is_exclusive(Some("legacy"), None, None, None).is_err());
    }

    #[test]
    fn shared_console_grant_cannot_admit_formal_acceptance() {
        for (policy, authorization, expected) in [
            (Some("development"), Some("user:current-mac-use"), true),
            (Some("acceptance"), Some("user:current-mac-use"), false),
            (Some("development"), None, false),
            (Some("development"), Some(" "), false),
        ] {
            assert_eq!(acceptance_input_mode_is_exclusive(
                Some("exclusive-native-input"), Some("shared-user-session"), policy, authorization,
            ).is_ok(), expected);
        }
    }

}

fn main() {
    #[cfg(all(feature = "acceptance-webdriver", target_os = "macos"))]
    infrastructure::logger::redirect_acceptance_launch_log()
        .expect("invalid acceptance launch log destination");
    if application::runtime_diagnostics::export_cli() { return; }
    #[cfg(feature = "acceptance-webdriver")]
    let exclusive_native_input = acceptance_input_mode_is_exclusive(
        std::env::var("PT_ACCEPTANCE_DESKTOP_INPUT_MODE")
            .ok()
            .as_deref(),
        std::env::var("PT_ACCEPTANCE_DESKTOP_INPUT_ISOLATION")
            .ok()
            .as_deref(),
        std::env::var("PT_ACCEPTANCE_EXECUTION_POLICY").ok().as_deref(),
        std::env::var("PT_ACCEPTANCE_DESKTOP_OPERATOR_AUTHORIZATION").ok().as_deref(),
    )
    .expect("invalid acceptance Desktop input policy");
    #[cfg(all(feature = "acceptance-webdriver", target_os = "macos"))]
    if exclusive_native_input {
        application::acceptance_console::require_live_console()
            .expect("invalid acceptance native console ownership");
    }
    let ctx = bootstrap::run();

    tracing::info!("Launching Tauri application");

    let app_state = Arc::new(ctx.app_state);
    let capability_worker_supervisor = Arc::new(
        application::desktop_executor_worker::CapabilityWorkerSupervisor::new(app_state.clone()),
    );

    let presence_supervisor = Arc::new(application::presence::PresenceSupervisor::new(
        app_state.station.client().clone(),
    ));

    let builder = tauri::Builder::default()
        .plugin(ctx.diagnostic_sdk_plugin)
        .plugin(tauri_plugin_opener::init())
        .register_uri_scheme_protocol("chat-file", |context, request| {
            let state = context.app_handle().state::<Arc<state::AppState>>();
            messaging_files::asset_response(state.inner(), context.webview_label(), &request)
        })
        .register_uri_scheme_protocol("private-media", |context, request| {
            if request.method() != tauri::http::Method::GET {
                return tauri::http::Response::builder()
                    .status(tauri::http::StatusCode::METHOD_NOT_ALLOWED)
                    .body(Vec::new())
                    .expect("private media method response");
            }
            let grant_id = request
                .uri()
                .path()
                .trim_start_matches('/')
                .split('/')
                .next()
                .unwrap_or_default();
            if grant_id
                .parse::<ulid::Ulid>()
                .map(|value| value.to_string() != grant_id)
                .unwrap_or(true)
            {
                return tauri::http::Response::builder()
                    .status(tauri::http::StatusCode::BAD_REQUEST)
                    .body(Vec::new())
                    .expect("private media bad-request response");
            }
            let state = context.app_handle().state::<Arc<state::AppState>>();
            match state
                .secure_content
                .read_private_media(context.webview_label(), grant_id)
            {
                Ok((bytes, media_type)) => tauri::http::Response::builder()
                    .status(tauri::http::StatusCode::OK)
                    .header(tauri::http::header::CONTENT_TYPE, media_type)
                    .header(tauri::http::header::CACHE_CONTROL, "no-store")
                    .body(bytes)
                    .expect("private media response"),
                Err(_) => tauri::http::Response::builder()
                    .status(tauri::http::StatusCode::NOT_FOUND)
                    .header(tauri::http::header::CACHE_CONTROL, "no-store")
                    .body(Vec::new())
                    .expect("private media not-found response"),
            }
        })
        .register_uri_scheme_protocol("station-resource", |context, request| {
            if request.method() != tauri::http::Method::GET {
                return tauri::http::Response::builder()
                    .status(tauri::http::StatusCode::METHOD_NOT_ALLOWED)
                    .body(Vec::new())
                    .expect("Station resource method response");
            }
            let state = context.app_handle().state::<Arc<state::AppState>>();
            let uri = request.uri().to_string();
            let resource = match state.station.resources().resolve(&uri) {
                Ok(resource) => resource,
                Err(_) => {
                    return tauri::http::Response::builder()
                        .status(tauri::http::StatusCode::NOT_FOUND)
                        .header(tauri::http::header::CACHE_CONTROL, "no-store")
                        .body(Vec::new())
                        .expect("Station resource scope response");
                }
            };
            let token = state
                .sessions
                .get(context.webview_label())
                .map(|session| session.jwt);
            match state
                .station
                .resources()
                .fetch_bytes(&resource, token.as_deref())
            {
                Ok((bytes, headers)) => {
                    let content_type = headers
                        .get(tauri::http::header::CONTENT_TYPE)
                        .and_then(|value| value.to_str().ok())
                        .unwrap_or("application/octet-stream");
                    tauri::http::Response::builder()
                        .status(tauri::http::StatusCode::OK)
                        .header(tauri::http::header::CONTENT_TYPE, content_type)
                        .header(tauri::http::header::CACHE_CONTROL, "no-store")
                        .body(bytes)
                        .expect("Station resource response")
                }
                Err(_) => tauri::http::Response::builder()
                    .status(tauri::http::StatusCode::BAD_GATEWAY)
                    .header(tauri::http::header::CACHE_CONTROL, "no-store")
                    .body(Vec::new())
                    .expect("Station resource transport response"),
            }
        })
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(desktop_capture::global_shortcut_plugin());

    #[cfg(feature = "acceptance-webdriver")]
    let builder = builder.plugin(tauri_plugin_wdio_webdriver::init());

    #[cfg(all(feature = "acceptance-webdriver", target_os = "linux"))]
    let builder = builder.plugin(acceptance::clipboard::init());

    #[cfg(all(feature = "acceptance-webdriver", target_os = "macos"))]
    let builder = if exclusive_native_input {
        builder
    } else {
        builder.activate_ignoring_other_apps(false)
    };

    // Dev-only socket bridge for the tauri-playwright e2e transport
    // (apps/desktop/e2e). The socket path defaults to the fixtures' path and
    // can be overridden per cell via PT_PLAYWRIGHT_SOCKET.
    #[cfg(feature = "acceptance-playwright")]
    let builder = {
        let socket_path = std::env::var("PT_PLAYWRIGHT_SOCKET")
            .unwrap_or_else(|_| "/tmp/peers-ai-agent-agent.sock".to_string());
        builder.plugin(tauri_plugin_playwright::init_with_config(
            tauri_plugin_playwright::PluginConfig::default().socket_path(socket_path),
        ))
    };

    let context = tauri::generate_context!();
    #[cfg(target_os = "linux")]
    let context = {
        let mut context = context;
        for window in &mut context.config_mut().app.windows {
            // WebKitGTK exposes dropped URIs without DOM Files. Use Tauri's
            // native event and its existing per-file asset grant on Linux.
            window.drag_drop_enabled = true;
        }
        context
    };
    #[cfg(feature = "acceptance-webdriver")]
    let context = {
        let mut context = context;
        for window in &mut context.config_mut().app.windows {
            if !exclusive_native_input {
                // Semantic startup preserves the operator's keyboard focus.
                window.focus = false;
            }
            #[cfg(target_os = "macos")]
            {
                window.background_throttling =
                    Some(tauri::utils::config::BackgroundThrottlingPolicy::Disabled);
            }
        }
        context
    };

    #[cfg(target_os = "macos")]
    let builder = builder.on_web_content_process_terminate(|webview| {
        infrastructure::runtime_diagnostics::record("webview_terminated",
            serde_json::json!({"state": "TERMINATED", "reason": "platform_does_not_report_reason",
                "webview": webview.label(), "internalStack": "UNAVAILABLE"}));
        tauri_plugin_sentry::web_content_process_terminated(webview);
        if let Err(error) = webview.reload() {
            tracing::warn!(%error, "terminated WebView reload failed");
        }
    });

    let app = builder
        .manage(ctx.diagnostics)
        .manage(app_state)
        .manage(capability_worker_supervisor)
        .manage(desktop_capture::ChatScreenshotShortcutState::default())
        .manage(Arc::new(
            interface::tauri_commands::messaging_files::NativeFilePresentations::default(),
        ))
        .manage(presence_supervisor)
        .manage(application::window_lifecycle::TrayResidency::default())
        .manage(Arc::new(
            application::window_sizing::WindowSizingState::default(),
        ))
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let tauri::WindowEvent::Focused(focused) = event {
                    application::runtime_diagnostics::foreground(*focused);
                }
            }
            application::window_lifecycle::handle_window_event(window, event);
            if let Some(sizing) = window
                .try_state::<Arc<application::window_sizing::WindowSizingState>>()
            {
                application::window_sizing::handle_window_event(
                    window,
                    event,
                    sizing.inner(),
                );
            }
        })
        .setup(move |app| {
            application::runtime_diagnostics::start(
                app.handle(),
                app.state::<Arc<infrastructure::runtime_diagnostics::Recorder>>().inner().clone(),
            );
            app.state::<Arc<state::AppState>>()
                .secure_content
                .bind_app_handle(app.handle().clone());
            {
                // The window opens on the auth surface; apply the single-close
                // traffic-light chrome until the ready surface restores all
                // three lights through the native surface commands.
                let main_window = app
                    .get_webview_window("main")
                    .ok_or_else(|| std::io::Error::other("main window is missing"))?;
                if let Err(error) = application::traffic_lights::apply(
                    &main_window,
                    application::traffic_lights::TrafficLightMode::Auth,
                ) {
                    tracing::warn!(%error, "initial native auth chrome did not settle");
                }
            }
            #[cfg(feature = "acceptance-webdriver")]
            if std::env::var_os("PT_ACCEPTANCE_WINDOW_SLOT").is_some() {
                let window = app
                    .get_webview_window("main")
                    .ok_or_else(|| std::io::Error::other("acceptance main window is missing"))?;
                configure_acceptance_window(
                    &window,
                    exclusive_native_input,
                )?;
            }
            let resource_dir = app.path()
                .resource_dir()
                .unwrap_or_else(|e| {
                    #[cfg(any(debug_assertions, feature = "acceptance-webdriver"))]
                    {
                        tracing::warn!(
                            error = %e,
                            "Resource directory unavailable; falling back to src-tauri resources path"
                        );
                        return PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources");
                    }
                    #[cfg(not(any(debug_assertions, feature = "acceptance-webdriver")))]
                    panic!("[setup] Failed to resolve resource directory: {e}");
                });
            let state = app.state::<Arc<state::AppState>>();
            let weak_state = Arc::downgrade(state.inner());
            let projection_app = app.handle().clone();
            state
                .messaging_engines
                .set_projection_notifier(Arc::new(move |change| {
                    let Some(state) = weak_state.upgrade() else {
                        return;
                    };
                    let payload = serde_json::json!({
                        "schemaVersion": 1,
                        "actorPtid": change.actor_ptid.clone(),
                        "homeStationPeerId": change.home_station_peer_id.clone(),
                        "deviceId": change.device_id.clone(),
                        "conversationId": change.conversation_id,
                        "eventId": change.event_id,
                        "laneSequence": change.lane_sequence.to_string(),
                        "kind": change.kind.as_str_name(),
                        "messageId": change.message_id,
                        "messageRemovedFromProjection": change.message_removed_from_projection,
                    });
                    for session in state
                        .sessions
                        .snapshot_all()
                        .into_iter()
                        .filter(|session| session.account_id == change.profile_id)
                    {
                        if let Err(error) = projection_app.emit_to(
                            &session.window_label,
                            MESSAGING_PROJECTION_CHANGED_EVENT,
                            &payload,
                        ) {
                            tracing::warn!(
                                window = %session.window_label,
                                error = %error,
                                "messaging: failed to emit projection change"
                            );
                        }
                    }
                }))
                .expect("messaging projection notifier must initialize");
            #[cfg(any(debug_assertions, feature = "acceptance-webdriver"))]
            interface::http_gateway::start(Arc::clone(state.inner()), app.handle().clone());
            application::desktop_executor_worker::start(Arc::clone(state.inner()));
            let capability_supervisor = app
                .state::<Arc<application::desktop_executor_worker::CapabilityWorkerSupervisor>>();
            capability_supervisor
                .attach_app(app.handle().clone())
                .map_err(|error| {
                    std::io::Error::other(format!(
                        "attach app handle to client capability supervisor: {error}"
                    ))
                })?;
            if capability_supervisor.starts_automatically() {
                capability_supervisor.start().map_err(|error| {
                    std::io::Error::other(format!(
                        "start client capability supervisor: {error}"
                    ))
                })?;
            }
            if let Err(e) = state.i18n.deploy_builtin_packs(&resource_dir) {
                tracing::error!(error = %e, "Failed to deploy built-in i18n packs");
            }

            // Allow the asset:// protocol to read locally cached media files.
            // Tauri 2 disables asset:// by default; the static scope in
            // capabilities/default.json grants the permission, these calls
            // restrict the readable filesystem area to app-owned caches.
            match infrastructure::avatar_cache::avatars_dir() {
                Ok(dir) => {
                    if let Err(e) = std::fs::create_dir_all(&dir) {
                        tracing::warn!(error = %e, dir = %dir.display(), "Failed to pre-create avatar cache dir");
                    }
                    let scope = app.asset_protocol_scope();
                    if let Err(e) = scope.allow_directory(&dir, true) {
                        tracing::error!(error = %e, dir = %dir.display(), "Failed to allow avatar dir on asset scope");
                    }
                }
                Err(e) => {
                    tracing::error!(error = %e, "Failed to resolve avatar cache dir at startup");
                }
            }
            match infrastructure::oss_cache::attachments_dir() {
                Ok(dir) => {
                    if let Err(e) = std::fs::create_dir_all(&dir) {
                        tracing::warn!(error = %e, dir = %dir.display(), "Failed to pre-create attachment cache dir");
                    }
                    let scope = app.asset_protocol_scope();
                    if let Err(e) = scope.allow_directory(&dir, true) {
                        tracing::error!(error = %e, dir = %dir.display(), "Failed to allow attachment cache dir on asset scope");
                    }
                }
                Err(e) => {
                    tracing::error!(error = %e, "Failed to resolve attachment cache dir at startup");
                }
            }

            // Install the tray first and only mark the window resident once
            // the tray is confirmed available; the
            // window close hook otherwise keeps the default quit behavior.
            // Disabled under WebDriver acceptance runs so multi-slot window
            // teardown and native permission prompts never perturb automation.
            #[cfg(not(feature = "acceptance-webdriver"))]
            {
                match application::tray::install(app.handle()) {
                    Ok(()) => app
                        .state::<application::window_lifecycle::TrayResidency>()
                        .mark_resident(),
                    Err(error) => tracing::warn!(
                        error = %error,
                        "tray unavailable; closing the main window will quit the app"
                    ),
                }
                if let Err(error) =
                    application::native_surface::init_notifications(app.handle())
                {
                    tracing::warn!(error = %error, "native notifications unavailable");
                }
                if let Err(error) = application::wake_lock::init(app.handle().clone()) {
                    tracing::warn!(error = %error, "idle auto-lock observer unavailable");
                }
            }
            Ok(())
        })
        .invoke_handler(interface::tauri_commands::device_link::with_admission(
            interface::command_dispatch::with_background_dispatch(tauri::generate_handler![
            #[cfg(feature = "acceptance-webdriver")]
            interface::command_dispatch::acceptance_command_dispatch_probe,
            #[cfg(feature = "acceptance-webdriver")]
            application::updater_verification::acceptance_updater_verify,
            #[cfg(all(feature = "acceptance-webdriver", target_os = "macos"))]
            acceptance_yield_activation,
            #[cfg(all(feature = "acceptance-webdriver", target_os = "macos"))]
            acceptance_request_activation,
            interface::tauri_commands::meta_contract_version,
            frontend_log::frontend_log,
            frontend_log::frontend_log_batch,
            runtime_diagnostics::runtime_diagnostics_heartbeat,
            runtime_diagnostics::runtime_diagnostics_record,
            runtime_diagnostics::runtime_diagnostics_status,
            runtime_diagnostics::runtime_diagnostics_flush,
            runtime_diagnostics::runtime_diagnostics_set_mode,
            runtime_diagnostics::runtime_diagnostics_export,
            #[cfg(feature = "acceptance-webdriver")]
            runtime_diagnostics::acceptance_runtime_diagnostics_probe,
            frontend_telemetry::frontend_telemetry_upload,
            i18n::i18n_load_resources,
            actor::actor_search_actors,
            actor::actor_get_my_profile,
            auth::access_start,
            auth::access_submit_invite_code,
            auth::access_submit_login,
            auth::access_decision,
            auth::access_cancel,
            auth::auth_logout,
            #[cfg(feature = "acceptance-webdriver")]
            auth::acceptance_logout_window_session,
            #[cfg(feature = "acceptance-webdriver")]
            auth::acceptance_window_session_identity,
            #[cfg(feature = "acceptance-webdriver")]
            auth::acceptance_session_persistence_state,
            auth::auth_restore_session,
            auth::auth_validate_token,
            auth::ensure_station_session,
            desktop_capture::chat_screenshot_shortcut_register,
            social_commands::social_create_moment,
            social_commands::social_get_moment,
            social_commands::social_delete_moment,
            social_commands::social_list_by_author,
            social_commands::social_get_timeline,
            social_commands::social_sync_moments_projection,
            social_commands::social_station_moderation_upsert,
            social_commands::social_station_moderation_delete,
            social_commands::social_station_moderation_list,
            social_commands::social_react,
            social_commands::social_unreact,
            social_commands::social_get_comments,
            social_commands::social_create_comment,
            social_commands::social_delete_comment,
            social_commands::social_follow,
            social_commands::social_unfollow,
            social_commands::social_get_followers,
            social_commands::social_get_following,
            social_commands::social_get_relationship,
            social_commands::social_get_relationship_status,
            social_commands::social_list_blocked_actors,
            social_commands::social_block_actor,
            social_commands::social_unblock_actor,
            social_commands::social_circle_create,
            social_commands::social_circle_rename,
            social_commands::social_circle_delete,
            social_commands::social_circle_list_mine,
            social_commands::social_circle_add_members,
            social_commands::social_circle_remove_members,
            social_commands::social_circle_list_members,
            social_commands::social_get_my_stats,
            social::social_private_moments_bootstrap,
            social::public_feed::social_public_feed_prepare,
            social::public_feed::social_public_feed_submit,
            social::public_feed::social_public_feed_status,
            social::public_feed_read::social_public_feed_read,
            #[cfg(feature = "acceptance-webdriver")]
            social::public_feed_faults::social_public_feed_acceptance_fault,
            social::social_private_moments_reconcile,
            social::social_private_moment_publish,
            social::social_private_moment_read,
            social::social_private_moment_media_open,
            social::social_private_moment_recover,
            social::social_private_moment_purge,
            social::social_private_moments_teardown,
            social::social_private_react,
            social::social_private_unreact,
            social::social_private_reaction_retry,
            social::social_private_comments_bootstrap,
            social::social_private_comment_stage,
            social::social_private_comment_prepare,
            social::social_private_comment_submit,
            social::social_private_comments_list,
            #[cfg(feature = "acceptance-webdriver")]
            social::social_private_moments_acceptance_runtime_identity,
            #[cfg(feature = "acceptance-webdriver")]
            social::social_private_moments_acceptance_maintain_prekeys,
            #[cfg(feature = "acceptance-webdriver")]
            messaging_recovery::messaging_recovery_acceptance_create_revision,
            #[cfg(feature = "acceptance-webdriver")]
            acceptance::federation_fixture::acceptance_federation_fixture_snapshot,
            #[cfg(feature = "acceptance-webdriver")]
            acceptance::federation_fixture::acceptance_federation_fixture_create,
            #[cfg(feature = "acceptance-webdriver")]
            acceptance::federation_fixture::acceptance_federation_fixture_join,
            #[cfg(feature = "acceptance-webdriver")]
            acceptance::federation_fixture::acceptance_federation_fixture_leave,
            #[cfg(feature = "acceptance-webdriver")]
            acceptance::federation_fixture::acceptance_federation_fixture_delete,
            profile::profile_get,
            profile::peer_profile_get,
            profile::profile_update,
            profile::profile_upload_avatar,
            profile::profile_upload_header,
            profile::profile_upload_avatar_oss,
            profile::profile_upload_header_oss,
            profile::pick_image_file,
            profile::profile_update_privacy,
            profile::account_sync_avatar,
            profile::sync_user_profile,
            profile::avatar_resolve_local,
            federation::federation_resolve,
            federation::federation_catalog_search,
            federation::federation_list_contexts,
            admin::admin_health,
            admin::admin_network_probe,
            admin::admin_execute_action,
            provider::provider_list,
            provider::provider_runtime_default_get,
            provider::provider_runtime_default_set,
            provider::provider_get,
            provider::provider_update,
            provider::provider_check,
            provider::provider_policy,
            provider::provider_personal_list,
            provider::provider_personal_get,
            provider::provider_create,
            provider::provider_delete,
            provider::provider_apply_preset,
            provider::provider_list_available_models,
            provider::model_discover,
            provider::model_toggle,
            provider::model_delete,
            provider::model_add,
            provider::model_update,
            agents::agents_list,
            agents::agents_get_selected,
            agents::agents_set_selected,
            agents::agents_get_default,
            agents::agents_set_default,
            agents::agents_get,
            agents::agents_create,
            agents::agents_update,
            agents::agents_delete,
            agents::agents_delete_preview,
            agents::agents_duplicate,
            agents::agents_search,
            home::agent_home_projection_get,
            home::agent_home_chat_submit,
            home::agent_home_task_submit,
            evaluation::agent_evaluation_benchmark_create,
            evaluation::agent_evaluation_benchmark_update,
            evaluation::agent_evaluation_benchmark_delete,
            evaluation::agent_evaluation_benchmark_list,
            evaluation::agent_evaluation_dataset_create,
            evaluation::agent_evaluation_dataset_update,
            evaluation::agent_evaluation_dataset_delete,
            evaluation::agent_evaluation_dataset_list,
            evaluation::agent_evaluation_case_create,
            evaluation::agent_evaluation_case_update,
            evaluation::agent_evaluation_case_delete,
            evaluation::agent_evaluation_case_list,
            evaluation::agent_evaluation_run_create,
            evaluation::agent_evaluation_run_start,
            evaluation::agent_evaluation_run_cancel,
            evaluation::agent_evaluation_run_retry,
            evaluation::agent_evaluation_run_get,
            evaluation::agent_evaluation_run_list,
            evaluation::agent_evaluation_run_events_list,
            evaluation::agent_evaluation_run_delete,
            agent_turn::agent_execute_turn,
            agent_turn::agent_execute_turn_stream,
            agent_turn::agent_cancel_turn_stream,
            agent_turn::agent_disconnect_turn_stream,
            agent_turn::agent_cancel_turn,
            computer_use::agent_computer_use_status,
            computer_use::agent_computer_use_request_permissions,
            computer_use::agent_computer_use_pause,
            computer_use::agent_computer_use_stop,
            computer_use::agent_computer_use_open,
            computer_use::agent_computer_use_mirror,
            computer_use::agent_computer_use_frame,
            computer_use::agent_computer_use_expand,
            computer_use::agent_computer_use_hide,
            computer_use::agent_computer_use_return,
            agent_turn::agent_replay_turn_stream,
            agent_turn::agent_cancel_turn_replay_stream,
            agent_turn::agent_turn_queue_list,
            agent_turn::agent_turn_queue_cancel,
            agent_turn::agent_turn_queue_edit,
            agent_turn::agent_turn_queue_control,
            agent_turn::agent_turn_direction_submit,
            agent_turn::agent_turn_direction_list,
            agent_turn::agent_turn_direction_cancel,
            agent_hooks::agent_hooks_list,
            agent_hooks::agent_hooks_put,
            agent_hooks::agent_hooks_delete,
            agent_hooks::agent_hooks_selection,
            agent_hooks::agent_hooks_runs,
            agent_turn::agent_turn_trace_list,
            agent_turn::agent_turn_trace_get,
            agent_turn::agent_turn_diagnostics_export,
            agent_turn::agent_turn_attributions_get,
            agent_turn::agent_turn_artifact_list,
            agent_turn::agent_turn_artifact_retry,
            agent_turn::agent_turn_artifact_upload,
            agent_turn::agent_turn_artifact_open_local,
            agent_turn::agent_turn_artifact_download,
            agent_turn::agent_turn_artifact_preview,
            agent_logical_artifact::agent_task_artifact_claim_version,
            agent_logical_artifact::agent_task_artifact_list,
            agent_logical_artifact::agent_task_artifact_versions,
            agent_logical_artifact::agent_task_artifact_body_get,
            agent_logical_artifact::agent_task_artifact_feedback_submit,
            agent_logical_artifact::agent_task_artifact_feedback_list,
            agent_logical_artifact::agent_task_artifact_check_record,
            agent_logical_artifact::agent_task_artifact_check_list,
            agent_logical_artifact::agent_task_artifact_accept,
            agent_logical_artifact::agent_task_artifact_acceptance_list,
            agent_turn::agent_submit_tool_decision,
            runtime_evidence::agent_runtime_profile_effective,
            capability_authority::agent_capability_manifest_list,
            capability_authority::agent_capability_binding_list,
            capability_authority::agent_capability_binding_upsert,
            capability_authority::agent_capability_binding_delete,
            capability_authority::agent_capability_readiness,
            capability_authority::agent_command_capability_snapshot,
            #[cfg(feature = "acceptance-webdriver")]
            capability_authority::agent_capability_acceptance_scenario_prepare,
            #[cfg(feature = "acceptance-webdriver")]
            capability_authority::agent_capability_acceptance_scenario_arm,
            #[cfg(feature = "acceptance-webdriver")]
            capability_authority::agent_capability_acceptance_scenario_wait,
            #[cfg(feature = "acceptance-webdriver")]
            capability_authority::agent_capability_acceptance_scenario_release,
            #[cfg(feature = "acceptance-webdriver")]
            capability_authority::agent_capability_acceptance_scenario_clock_advance,
            #[cfg(feature = "acceptance-webdriver")]
            capability_authority::agent_capability_acceptance_scenario_interrupt,
            #[cfg(feature = "acceptance-webdriver")]
            capability_authority::agent_capability_acceptance_scenario_cleanup,
            capability_authority::agent_connector_manifest_list,
            capability_authority::agent_knowledge_descriptor_create,
            capability_authority::agent_knowledge_descriptor_update,
            capability_authority::agent_knowledge_descriptor_list,
            capability_authority::agent_knowledge_descriptor_content_read,
            capability_authority::agent_knowledge_descriptor_tombstone,
            capability_authority::agent_skill_resource_read,
            capability_authority::agent_package_export,
            capability_authority::agent_package_import,
            tool_grant::agent_tool_grant_list,
            tool_grant::agent_tool_grant_revoke,
            runtime_evidence::agent_capability_sessions,
            runtime_evidence::agent_client_executor_supervisor_start,
            runtime_evidence::agent_client_executor_supervisor_stop,
            runtime_evidence::agent_runtime_activity_station,
            runtime_evidence::agent_runtime_activity_local,
            runtime_evidence::agent_capability_session_snapshot,
            agent_workspace::agent_workspace_list,
            agent_workspace::agent_workspace_add_directory,
            agent_workspace::agent_workspace_create_worktree,
            agent_workspace::agent_workspace_remove,
            agent_workspace::agent_workspace_activate,
            agent_workspace::agent_workspace_set_shell_access,
            agent_workspace::agent_workspace_set_permission_mode,
            agent_workspace_fs::agent_workspace_fs_list,
            agent_workspace_fs::agent_workspace_fs_read,
            agent_workspace_fs::agent_workspace_git_changes,
            agent_workspace_fs::agent_workspace_git_diff,
            agent_turn::agent_conversation_list,
            agent_turn::agent_conversation_get,
            agent_turn::agent_conversation_create,
            agent_turn::agent_conversation_messages,
            agent_turn::agent_conversation_update,
            agent_turn::agent_conversation_placement,
            agent_turn::agent_conversation_archive,
            agent_turn::agent_conversation_delete_batch,
            agent_turn::agent_conversation_restore,
            agent_turn::agent_conversation_runtime_reset,
            agent_turn::agent_conversation_runtime_rebind,
            agent_turn::agent_retry_turn,
            agent_turn::agent_regenerate_turn,
            agent_turn::agent_edit_and_resend,
            agent_turn::agent_select_active_branch,
            agent_turn::agent_tombstone_message,
            agent_turn::agent_thread_create,
            agent_turn::agent_thread_list,
            agent_turn::agent_thread_messages,
            agent_turn::agent_group_create,
            agent_turn::agent_group_update,
            agent_turn::agent_group_delete,
            agent_turn::agent_group_list,
            agent_turn::topic_comment_create,
            agent_turn::topic_comment_delete,
            agent_turn::topic_comment_list,
            agent_turn::agent_task_create,
            agent_turn::agent_task_list,
            agent_turn::agent_task_status,
            agent_turn::agent_task_delete,
            agent_turn::agent_task_archive,
            agent_turn::agent_task_restore,
            agent_turn::agent_unified_work_list,
            agent_turn::agent_rail_order_get,
            agent_turn::agent_rail_order_set,
            agent_turn::agent_task_subtask_add,
            agent_turn::agent_task_subtask_complete,
            agent_turn::agent_message_translate,
            agent_orchestration::agent_collaboration_create,
            agent_orchestration::agent_collaboration_get,
            agent_orchestration::agent_collaboration_list,
            agent_orchestration::agent_collaboration_list_events,
            agent_orchestration::agent_collaboration_subscribe,
            agent_orchestration::agent_collaboration_cancel_stream,
            agent_events::agent_events_subscribe,
            agent_events::agent_events_cancel,
            agent_orchestration::agent_collaboration_cancel_task,
            agent_orchestration::agent_collaboration_resume_task,
            agent_orchestration::agent_collaboration_submit_node_result,
            agent_orchestration::agent_collaboration_claim_executor_task,
            agent_orchestration::agent_collaboration_heartbeat_executor_lease,
            agent_orchestration::agent_collaboration_release_executor_lease,
            agents::agent_workspace_info,
            agents::agent_workspace_clean,
            tools::tools_list,
            search::search_suggest,
            search::search_submit,
            search::search_cancel,
            search::search_resolve,
            search::search_read_state,
            system::system_health,
            system::client_meta,
            system::open_external_url,
            system::onboarding_reset,
            system::preferences_get,
            system::preferences_set,
            system::share_create,
            system::share_delete,
            system::share_get,
            system::logs_tail,
            system::oauth_simulate_lark_start,
            system::oauth_simulate_lark_poll,
            system::oauth_simulate_lark_create_bot_session,
            system::config_section_get,
            system::config_section_set,
            system::config_field_reset,
            system::visitor_heartbeat,
            system::visitor_online,
            system::context_snapshot_get,
            system::context_action_dispatch,
            system::context_capabilities,
            system::context_health,
            skills::skills_list,
            skills::skills_search,
            skills::skills_get,
            skills::skills_get_builtin,
            skills::skills_create,
            skills::skills_update,
            skills::skills_delete,
            skills::skills_toggle,
            skills::skills_versions,
            skills::skills_rollback,
            skills_market::skills_import_url,
            skills_market::skills_import_github,
            skills_market::skills_import_zip,
            skills_market::skills_validate_zip,
            skills_market::skills_managed_resource_read,
            skills_market::skills_market_dir,
            skills_market::skills_market_open_dir,
            skills_market::skills_market_list,
            skills_market::skills_market_add,
            skills_market::skills_market_remove,
            skills_market::skills_market_sync,
            skills_market::skills_market_list_skills,
            skills_market::skills_market_detail,
            skills_market::skills_market_install,
            skills_market::skills_market_uninstall,
            notebook::notebook_list_documents,
            notebook::notebook_get_document,
            notebook::notebook_create_document,
            notebook::notebook_update_document,
            notebook::notebook_delete_document,
            notebook::notebook_list_all_documents,
            applets::applets_list,
            applets::webview_eval_script,
            applets::applets_get,
            applets::applets_store_list_catalog,
            applets::applets_store_list_installed,
            applets::applets_store_install,
            applets::applets_store_uninstall,
            applets::applets_store_get_version,
            applets::applets_store_materialize_bundle,
            applets::applets_store_upload_audit,
            applets::applets_activate,
            applets::applets_deactivate,
            applets::applets_get_config,
            applets::applets_set_config,
            applets::applets_action,
            applets::applets_product_window_launch_context,
            applets::applets_product_window_report_rendered,
            applets::applets_product_window_report_lifecycle,
            applets::applets_readiness_probe_context,
            applets::applets_pick_import_directory,
            applets::applets_create_session,
            applets::applets_ingest_host_event,
            applets::applets_invoke,
            application::embedded_browser::embedded_browser_set_bounds,
            application::embedded_browser::embedded_browser_detach,
            browser::browser_host_info,
            browser::browser_session_create,
            browser::browser_tab_open,
            browser::browser_tab_close,
            browser::browser_tab_list,
            browser::browser_navigate,
            browser::browser_history,
            browser::browser_snapshot,
            browser::browser_click,
            browser::browser_fill,
            browser::browser_submit,
            browser::browser_screenshot,
            browser::browser_screencast_start,
            browser::browser_screencast_stop,
            browser::browser_send_mouse,
            browser::browser_send_wheel,
            browser::browser_send_key,
            browser::browser_insert_text,
            browser::browser_inspect,
            browser::browser_control,
            browser::browser_remove,
            browser::browser_session_list,
            browser::agent_browser_session_create,
            browser::agent_browser_session_update,
            browser::agent_browser_session_list,
            browser::agent_browser_session_reconcile,
            browser::agent_browser_session_remove,
            terminal::terminal_session_create,
            terminal::terminal_session_write,
            terminal::terminal_session_resize,
            terminal::terminal_session_kill,
            terminal::terminal_session_remove,
            terminal::terminal_session_list,
            terminal::terminal_session_read,
            terminal::terminal_default_workspace,
            terminal::agent_terminal_session_create,
            terminal::agent_terminal_session_update,
            terminal::agent_terminal_session_list,
            terminal::agent_terminal_session_reconcile,
            terminal::agent_terminal_session_remove,
            terminal::agent_sandbox_resolve_active,
            terminal::agent_sandbox_pty_write,
            terminal::agent_sandbox_pty_read,
            terminal::agent_sandbox_pty_resize,
            terminal::agent_sandbox_pty_signal,
            mcp::mcp_list_servers,
            mcp::mcp_get_server,
            mcp::mcp_create_server,
            mcp::mcp_update_server,
            mcp::mcp_delete_server,
            mcp::mcp_toggle_server,
            mcp::mcp_refresh_server,
            mcp::agent_capability_operation_get,
            mcp::agent_capability_operation_cancel,
            mcp::agent_capability_operation_reconcile,
            mcp::agent_capability_operation_takeover,
            mcp::agent_capability_operation_cleanup_takeover,
            cron::cron_list_jobs,
            cron::cron_create_job,
            cron::cron_update_job,
            cron::cron_delete_job,
            cron::cron_toggle_job,
            cron::cron_run_job,
            cron::cron_list_runs,
            channels::channels_list_bindings,
            channels::channels_create_binding,
            channels::channels_update_binding,
            channels::channels_delete_binding,
            channels::channels_start_binding,
            channels::channels_stop_binding,
            channels::channels_set_default_binding,
            channels::channels_validate_app,
            channels::channels_check_health,
            channels::channels_start_requester_authorization,
            channels::channels_get_requester_authorization,
            channels::channels_refresh_requester_authorization,
            channels::channels_revoke_requester_authorization,
            channels::channels_cancel_requester_authorization,
            channels::channels_list_routes,
            channels::channels_upsert_route,
            channels::channels_delete_route,
            channels::channels_list_member_access,
            channels::channels_decide_member_access,
            channels::channels_list_chats,
            channels::channels_list_automations,
            channels::channels_upsert_automation,
            channels::channels_delete_automation,
            channels::channels_run_automation,
            channels::channels_send_message,
            channels::channels_list_events,
            channels::channels_get_stats,
            channels::channels_retry_delivery,
            channels::channels_export_diagnostics,
            channels::channels_start_provisioning,
            channels::channels_poll_provisioning,
            channels::channels_continue_provisioning,
            channels::channels_confirm_provisioning,
            channels::channels_cancel_provisioning,
            oauth2::oauth2_list_providers,
            oauth2::oauth2_get_provider,
            oauth2::oauth2_get_credential_info,
            oauth2::oauth2_set_credentials,
            oauth2::oauth2_authorize,
            oauth2::oauth2_list_connections,
            oauth2::oauth2_sync_connector_manifests,
            oauth2::oauth2_get_connection,
            oauth2::oauth2_disconnect,
            oauth2::oauth2_refresh_token,
            oauth2::oauth2_call_resource,
            oauth2::oauth2_reload,
            oauth2::oauth2_get_page,
            oauth2::oauth2_start_loopback,
            oauth2::oauth2_poll_loopback,
            oauth2::oauth2_resume_loopback,
            oauth2::oauth2_cancel_loopback,
            account::account_list,
            account::account_get_active,
            account::account_switch,
            account::account_upsert_oauth,
            account::account_set_pin,
            account::account_unlock,
            account::account_relink_pin,
            account::account_list_restorable,
            account::account_clear_session,
            account::account_remove_pin,
            account::account_authorize_pin_recovery,
            account::account_begin_pin_recovery,
            account::account_reset_pin,
            account::account_get_device_id,
            presence::presence_query,
            presence::presence_notify,
            oss::oss_pick_local_file,
            oss::oss_pick_local_folder,
            oss::oss_upload_local_file,
            oss::oss_upload_agent_attachment_bytes,
            oss::oss_pick_image_social,
            oss::oss_upload_attachment_social,
            oss::oss_upload_attachment_social_bytes,
            oss::oss_resolve_url,
            oss::oss_list_my_files,
            oss::oss_delete_file,
            oss::oss_restore_file,
            oss::oss_patch_file,
            oss::oss_invalidate_cache,
            memory::memory_list,
            memory::memory_get,
            memory::memory_delete,
            memory::memory_update,
            memory::memory_search,
            memory::memory_persona,
            memory::memory_stats,
            memory::memory_events,
            memory::memory_export,
            memory::memory_import,
            memory::memory_embedding_status,
            memory::memory_reembed,
            realtime::realtime_stream_start,
            realtime::realtime_stream_stop,
            realtime::realtime_call_resolution_get,
            realtime::realtime_signal_send,
            key_exchange::key_exchange_upload_bundle,
            key_exchange::key_exchange_fetch_bundle,
            interface::tauri_commands::device_link::device_link_status,
            interface::tauri_commands::device_link::device_link_decide,
            interface::tauri_commands::login_approval::login_approval_create,
            interface::tauri_commands::login_approval::login_approval_status,
            interface::tauri_commands::login_approval::login_approval_cancel,
            interface::tauri_commands::login_approval::login_approval_list_pending,
            interface::tauri_commands::login_approval::login_approval_approve,
            interface::tauri_commands::login_approval::login_approval_deny,
            crypto::crypto_ratchet_telemetry_snapshot,
            crypto::signaling_envelope_seal,
            crypto::signaling_envelope_open,
            messaging_recovery::messaging_recovery_generate_phrase,
            messaging_recovery::messaging_recovery_export_file,
            messaging_recovery::messaging_recovery_create_revision,
            messaging_recovery::messaging_recovery_restore_latest,
            messaging_recovery::messaging_recovery_status,
            messaging_recovery::messaging_recovery_list_revisions,
            ice::ice_get_servers,
            social_commands::social_friend_request_send,
            social_commands::social_friend_request_accept,
            social_commands::social_friend_request_reject,
            social_commands::social_friend_request_list,
            agent_growth::agent_growth_snapshot,
            agent_growth::agent_memory_list,
            agent_growth::agent_memory_review,
            agent_growth::agent_skill_list,
            agent_growth::agent_submit_feedback,
            agent_growth::agent_list_turn_feedback,
            agent_growth::agent_quick_completion,
            notification::notification_list,
            bot::bot_list,
            bot::bot_create,
            bot::bot_rotate_secret,
            bot::bot_set_state,
            bot::bot_set_profile,
            bot::bot_upload_avatar,
            bot::bot_agent_binding_set,
            bot::bot_agent_binding_list,
            bot::bot_agent_binding_delete,
            notification::notification_unread_counts,
            notification::notification_mark_read,
            notification::notification_mark_all_read,
            notification::notification_delete,
            notification::notification_preferences,
            notification::notification_preferences_update,
            host_events::desktop_native_event_emit,
            host_events::desktop_wake_ack,
            #[cfg(feature = "acceptance-webdriver")]
            station::acceptance_station_route_probe,
            #[cfg(feature = "acceptance-webdriver")]
            station::acceptance_station_transport_diagnostics,
            #[cfg(feature = "acceptance-webdriver")]
            station::acceptance_station_direct_route_override,
            native_surface::native_dock_set_badge,
            native_surface::native_notification_show,
            native_surface::native_window_apply_auth_surface,
            native_surface::native_window_apply_ready_surface,
            station::station_list,
            station::station_local_candidates,
            station::station_set_active,
            station::station_binding_complete,
            station::station_add,
            station::station_remove,
            station::station_probe,
            x_config::x_config_projection,
            x_config::x_config_refresh,
            x_config::x_config_discover_suggestion,
            realtime::group_call_join,
            messaging_commands::messaging_create_direct,
            messaging_commands::messaging_create_group,
            messaging_commands::messaging_membership_transition,
            messaging_commands::messaging_update_conversation,
            messaging_commands::messaging_update_member_authority,
            messaging_commands::messaging_transfer_ownership,
            messaging_commands::messaging_dissolve_conversation,
            messaging_commands::messaging_leave_conversation,
            messaging_commands::messaging_submit_leave_intent,
            messaging_commands::messaging_list_leave_intents,
            messaging_commands::messaging_commit_authorized_leave,
            messaging_commands::messaging_list_conversations,
            messaging_commands::messaging_command_status,
            messaging_commands::chat_storage_snapshot,
            messaging_commands::chat_storage_clear_cache,
            messaging_commands::chat_storage_clear_conversation,
            messaging_commands::chat_storage_set_retention,
            #[cfg(feature = "acceptance-webdriver")]
            messaging_commands::chat_storage_acceptance_seed_conversation_clear,
            #[cfg(feature = "acceptance-webdriver")]
            messaging_commands::messaging_acceptance_current_endpoint,
            #[cfg(feature = "acceptance-webdriver")]
            messaging_files::messaging_acceptance_attachment_readback,
            #[cfg(feature = "acceptance-webdriver")]
            messaging_commands::messaging_acceptance_create_restorable_command,
            #[cfg(feature = "acceptance-webdriver")]
            messaging_commands::messaging_acceptance_prepare_submitted_command,
            #[cfg(feature = "acceptance-webdriver")]
            messaging_commands::messaging_acceptance_pause_lifecycle,
            #[cfg(feature = "acceptance-webdriver")]
            messaging_commands::messaging_acceptance_command_transport_fault,
            #[cfg(feature = "acceptance-webdriver")]
            messaging_commands::messaging_acceptance_resume_lifecycle,
            #[cfg(feature = "acceptance-webdriver")]
            messaging_commands::messaging_acceptance_interaction_snapshot,
            messaging_commands::messaging_pick_attachment_source,
            messaging_commands::messaging_stage_attachment_source,
            messaging_commands::messaging_discard_attachment_source,
            messaging_commands::messaging_capture_attachment_source,
            messaging_commands::messaging_send_message,
            messaging_commands::messaging_send_intent_status,
            messaging_commands::messaging_retry_message,
            messaging_commands::messaging_submit_typing,
            messaging_commands::messaging_submit_read_cursor,
            messaging_commands::messaging_submit_edit,
            messaging_commands::messaging_submit_metadata_interaction,
            messaging_commands::messaging_list_messages,
            messaging_commands::messaging_list_service_messages,
            messaging_commands::messaging_list_thread_messages,
            messaging_commands::messaging_thread_counts,
            messaging_commands::messaging_get_member_settings,
            messaging_commands::messaging_update_member_settings,
            messaging_files::messaging_attachment_access,
            messaging_files::messaging_release_attachment,
            messaging_files::messaging_cancel_attachment,
            messaging_files::messaging_attachment_file_action,
            messaging_commands::messaging_search_messages,
            // Conversation query and settings commands
            conversation::conversation_list_events,
            conversation::conversation_get_members,
            conversation::conversation_list_messages,
            conversation::conversation_list_thread_messages,
            conversation::conversation_sync_from_station,
            key_exchange::keypackage_upload,
            key_exchange::keypackage_fetch,
            key_exchange::keypackage_count,
            conversation::device_list,
            conversation::device_revoke,
            conversation::dkx_send,
            application::error_resolver::resolve_error_action,
            extensibility::extensibility_kernel_info,
            extensibility::extensibility_list_sources,
            extensibility::extensibility_list_store_entries,
            extensibility::extensibility_register_source,
            extensibility::extensibility_restore_official_source,
            extensibility::extensibility_remove_source,
            extensibility::extensibility_list_installed,
            extensibility::extensibility_get_installed,
            extensibility::extensibility_resolve_applet,
            extensibility::extensibility_install,
            extensibility::extensibility_install_from_source,
            extensibility::extensibility_list_source_entries,
            extensibility::extensibility_install_source_plugin,
            extensibility::extensibility_uninstall,
            extensibility::extensibility_register_installation,
            extensibility::extensibility_register_host_installation,
            extensibility::extensibility_register_host_for_active_session,
            extensibility::extensibility_set_state,
            extensibility::extensibility_rollback,
            extensibility::extensibility_set_runtime_consent,
            extensibility::extensibility_runtime_start,
            extensibility::extensibility_runtime_stop,
            extensibility::extensibility_runtime_status,
            extensibility::extensibility_runtime_proxy
        ])))
        .build(context)
        .expect("error while building tauri application");
    #[cfg(all(feature = "acceptance-webdriver", target_os = "macos"))]
    let app = {
        let mut app = app;
        if !exclusive_native_input {
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
        }
        app
    };
    app.run(move |app, event| {
        // Closing the symmetric pair to AppLaunch (fired from the
        // frontend usePresence hook): when the user quits the app we
        // owe Station an explicit AppShutdown trigger per bound
        // actor, so its session is taken Offline immediately rather
        // than waiting for the client TCP to time out. We block on
        // the resulting reconcile threads so the network round-trip
        // has a chance to complete before the process exits — but
        // bound by a generous wall-clock budget so a wedged station
        // cannot prevent shutdown.
        if matches!(event, tauri::RunEvent::Resumed) {
            application::runtime_diagnostics::resume();
            // Arm the blank-webview watchdog before emitting resume; the
            // renderer acks through desktop_wake_ack once its event loop runs.
            application::wake_watchdog::arm(app);
            if let Err(error) = application::host_events::emit_resume(app, "tauri-run-event") {
                let _ = application::host_events::emit_native_event_error(
                    app,
                    "emit-desktop-resume",
                    &error.to_string(),
                );
            }
        }
        // Clicking the dock icon with the window resident-hidden reopens
        // and focuses it, mirroring the tray Show action.
        #[cfg(all(target_os = "macos", not(feature = "acceptance-webdriver")))]
        if matches!(event, tauri::RunEvent::Reopen { .. }) {
            application::tray::restore_main_window(app);
        }
        #[cfg(all(target_os = "macos", feature = "acceptance-webdriver"))]
        if exclusive_native_input && matches!(event, tauri::RunEvent::Reopen { .. })
            && application::acceptance_console::require_live_console().is_ok()
        {
            application::tray::restore_main_window(app);
        }
        if let tauri::RunEvent::ExitRequested { api, code, .. } = &event {
            // Keep the AppKit event loop alive while WebKit completion blocks
            // release views/data stores. Blocking here would deadlock teardown.
            static BROWSER_SHUTDOWN_STARTED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
            static BROWSER_SHUTDOWN_READY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
            if !BROWSER_SHUTDOWN_READY.load(std::sync::atomic::Ordering::Acquire) {
                api.prevent_exit();
                if !BROWSER_SHUTDOWN_STARTED.swap(true, std::sync::atomic::Ordering::AcqRel) {
                    let app = app.clone();
                    let code = code.unwrap_or(0);
                    tauri::async_runtime::spawn(async move {
                        match application::browser::shutdown(app.clone()).await {
                            Ok(()) => {
                                BROWSER_SHUTDOWN_READY.store(true, std::sync::atomic::Ordering::Release);
                                app.exit(code);
                            }
                            Err(error) => {
                                tracing::error!(error = %error, "browser teardown failed; app remains open for retry");
                                BROWSER_SHUTDOWN_STARTED.store(false, std::sync::atomic::Ordering::Release);
                            }
                        }
                    });
                }
                return;
            }
            application::runtime_diagnostics::stop();
            let _ = (api, code);
            let capability_supervisor = app
                .state::<Arc<application::desktop_executor_worker::CapabilityWorkerSupervisor>>();
            if let Err(error) = capability_supervisor.shutdown() {
                tracing::warn!(
                    error = %error,
                    "client capability supervisor shutdown failed"
                );
            }
            let state = app.state::<Arc<state::AppState>>();
            if let Err(error) = state.secure_content.shutdown() {
                tracing::warn!(
                    error = %error,
                    "secure content supervisor shutdown failed"
                );
            }
            if let Err(error) = state.messaging_engines.deactivate_all() {
                tracing::warn!(
                    error = %error,
                    "messaging: failed to stop all profile workers during shutdown"
                );
            }
            app.state::<Arc<interface::tauri_commands::messaging_files::NativeFilePresentations>>()
                .shutdown();
            let supervisor = app.state::<Arc<application::presence::PresenceSupervisor>>();
            let sessions = state.sessions.snapshot_all();
            tracing::info!(
                bound_sessions = sessions.len(),
                "presence: dispatching AppShutdown for bound actors"
            );
            let mut handles = Vec::new();
            for session in sessions {
                if session.actor.ptid.is_empty() || session.jwt.trim().is_empty() {
                    continue;
                }
                if let Some(h) = supervisor.notify(
                    &session.actor.ptid,
                    &session.jwt,
                    domain::presence::PresenceTrigger::AppShutdown,
                    app.clone(),
                ) {
                    handles.push(h);
                }
            }
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(3);
            let mut pending = handles;
            while !pending.is_empty() && std::time::Instant::now() < deadline {
                pending.retain(|h| !h.is_finished());
                if !pending.is_empty() {
                    std::thread::sleep(std::time::Duration::from_millis(50));
                }
            }
            if !pending.is_empty() {
                tracing::warn!(
                    remaining = pending.len(),
                    "presence: AppShutdown deadline reached, abandoning remaining reconciles"
                );
            }
            let event_stream_shutdown_failed = if let Err(error) = state.event_streams.stop_all() {
                tracing::warn!(
                    error = %error,
                    "event stream runtime did not drain before transport shutdown"
                );
                true
            } else {
                false
            };
            if let Err(error) = state.station.shutdown() {
                tracing::warn!(
                    error = %error,
                    "Station runtime shutdown failed"
                );
            }
            if event_stream_shutdown_failed {
                if let Err(error) = state.event_streams.stop_all() {
                    tracing::warn!(
                        error = %error,
                            "event stream runtime shutdown failed after transport drain"
                    );
                }
            }
        }
    });
}
