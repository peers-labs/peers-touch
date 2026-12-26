mod commands;
pub mod domain;
pub mod error;
pub mod messaging;
mod platform;
pub mod runtime;
pub mod secure_content;
pub mod social;
mod station_origin;

pub use platform::ios::{
    AdmissionProjection, AdmissionState, CapabilityFact, CapabilityFactState, PlatformHostPort,
    ReleaseTargetId, RuntimePortId, SystemAction, SystemActionOutcome, SystemActionState,
};

use messaging::lifecycle::MobileMessagingRuntime;
use platform::media_picker::{StagedImageRuntime, StagedImageSurface};
use platform::push_bridge::PushBridgeRuntime;
#[cfg(not(target_os = "android"))]
use platform::secure_storage::SecureStorage;
use platform::MobilePlatform;
use runtime::oauth::OAuthCoordinator;
use runtime::reliability::ReliabilityRuntime;
use runtime::station_transport::StationTransportRuntime;
use runtime::x_config::MobileXConfigRuntime;
use social::MobilePrivateSocialRuntime;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mobile_platform = MobilePlatform::from_compiled_target()
        .expect("failed to resolve the Mobile release target");
    let builder = tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol("chat-file", |context, request, responder| {
            let app = context.app_handle().clone();
            let owner = context.webview_label().to_owned();
            #[cfg(feature = "acceptance-harness")]
            let (request_id, started) = {
                use std::sync::atomic::{AtomicU64, Ordering};
                static NEXT_REQUEST: AtomicU64 = AtomicU64::new(1);
                let id = NEXT_REQUEST.fetch_add(1, Ordering::Relaxed);
                // Anonymous request facts only: never export a grant, URL,
                // source path, filename, actor identity or attachment bytes.
                log::debug!(
                    target: "attachment-preview",
                    "asset request {id} started: get={} head={} range={}",
                    request.method() == tauri::http::Method::GET,
                    request.method() == tauri::http::Method::HEAD,
                    request.headers().contains_key("range"),
                );
                (id, std::time::Instant::now())
            };
            tauri::async_runtime::spawn_blocking(move || {
                let runtime = app.state::<MobileMessagingRuntime>();
                let response =
                    messaging::file_access::asset_response(runtime.inner(), &owner, &request);
                #[cfg(feature = "acceptance-harness")]
                log::debug!(
                    target: "attachment-preview",
                    "asset request {request_id} prepared: status={} bytes={} elapsed_ms={}",
                    response.status().as_u16(),
                    response.body().len(),
                    started.elapsed().as_millis(),
                );
                responder.respond(response);
                #[cfg(feature = "acceptance-harness")]
                log::debug!(
                    target: "attachment-preview",
                    "asset request {request_id} handed off: elapsed_ms={}",
                    started.elapsed().as_millis(),
                );
            });
        })
        .register_uri_scheme_protocol("profile-image", |context, request| {
            let app = context.app_handle();
            let runtime = app.state::<StagedImageRuntime>();
            let storage = app.state::<platform::secure_storage::SecureStorage>();
            runtime.asset_response(&storage, StagedImageSurface::Profile, context.webview_label(), &request)
        })
        .register_asynchronous_uri_scheme_protocol("moment-preview", |context, request, responder| {
            let app = context.app_handle().clone();
            let owner = context.webview_label().to_owned();
            tauri::async_runtime::spawn_blocking(move || {
                let runtime = app.state::<StagedImageRuntime>();
                let storage = app.state::<platform::secure_storage::SecureStorage>();
                responder.respond(runtime.asset_response(&storage, StagedImageSurface::Moment, &owner, &request));
            });
        })
        .register_uri_scheme_protocol("avatar-cache", |context, request| {
            platform::avatar_cache::serve_cached(context.app_handle(), &request)
        })
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(log::LevelFilter::Off)
                .level_for("search", log::LevelFilter::Debug)
                .level_for("station-route", log::LevelFilter::Warn)
                .level_for("device-link", log::LevelFilter::Warn)
                .level_for(
                    "messaging-lifecycle",
                    if cfg!(feature = "acceptance-harness") {
                        log::LevelFilter::Debug
                    } else {
                        log::LevelFilter::Off
                    },
                )
                .level_for(
                    "attachment-preview",
                    if cfg!(feature = "acceptance-harness") {
                        log::LevelFilter::Debug
                    } else {
                        log::LevelFilter::Off
                    },
                )
                .filter(|metadata| {
                    matches!(
                        metadata.target(),
                        "search" | "station-route" | "device-link"
                    ) || (cfg!(feature = "acceptance-harness")
                        && matches!(
                            metadata.target(),
                            "messaging-lifecycle" | "attachment-preview"
                        ))
                })
                .targets([tauri_plugin_log::Target::new(
                    tauri_plugin_log::TargetKind::Stdout,
                )])
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_peers_platform_permissions::init())
        .plugin(tauri_plugin_peers_secure_input::init())
        .manage(mobile_platform)
        .manage(OAuthCoordinator::new().expect("failed to initialize the native OAuth coordinator"))
        .manage(MobileMessagingRuntime::default())
        .manage(MobilePrivateSocialRuntime::default())
        .manage(PushBridgeRuntime::default())
        .manage(ReliabilityRuntime::default())
        .manage(runtime::agent_capability::MobileAgentCapabilityRuntime::default())
        .manage(runtime::search::MobileSearchState::default())
        .manage(MobileXConfigRuntime::default())
        .manage(StationTransportRuntime::default());
    let builder = builder.manage(StagedImageRuntime::default());

    #[cfg(mobile)]
    let builder = builder.plugin(platform::qr_scanner::init());
    let builder = builder.manage(runtime::device_link::MobileDeviceLinkRuntime::default());

    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_peers_secure_storage::init());

    #[cfg(not(target_os = "android"))]
    let builder = builder.manage(SecureStorage::new());

    builder
        .setup(|app| {
            log::error!(target: "station-route", "SETUP CLOSURE ENTERED");
            let storage = app.state::<platform::secure_storage::SecureStorage>();
            runtime::station_route::install_transport_identity(storage.inner().clone())?;
            log::error!(target: "station-route", "setup: transport identity install invoked");
            Ok(())
        })
        .setup(platform::deep_link::install)
        .invoke_handler(commands::handlers())
        .build(tauri::generate_context!())
        .expect("failed to build Peers")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit) {
                if let Err(error) = app.state::<runtime::agent_capability::MobileAgentCapabilityRuntime>()
                    .stop(client_capability_core::proto::ClientCapabilityLeaseRevokeReason::WorkerShutdown)
                {
                    log::error!("mobile capability exit drain failed: {error}");
                }
            }
        });
}
