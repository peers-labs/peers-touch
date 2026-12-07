use serde::Deserialize;
use std::sync::Arc;
use tauri::{State, Window};

use crate::application::auth::service as auth_service;
use crate::application::session_resolver;
use crate::application::station_binding::{self, StationBindingError};
#[cfg(feature = "acceptance-webdriver")]
use crate::application::station_runtime::client::{
    ReplayPolicy, StationRequest, StationRequestBody, StationRoutePolicy, StationRouteSecurity,
    TrafficClass,
};
use crate::contracts::StubPayload;
use crate::error::{AppResult, ErrorCode};
use crate::infrastructure::station_discovery::{self, StationDiscoveryError};
use crate::infrastructure::station_registry::StationEntry;
use crate::state::AppState;

#[derive(Debug, Deserialize)]
pub struct StationDiscoveryInput {
    pub input: String,
    #[serde(default)]
    pub expected_station_peer_id: Option<String>,
    #[serde(default)]
    pub seed_id: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct StationSelectionInput {
    pub station_peer_id: String,
    #[serde(default)]
    pub route_id: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct StationIdentityInput {
    pub station_peer_id: String,
}

#[cfg(feature = "acceptance-webdriver")]
#[derive(Debug, Deserialize)]
pub struct AcceptanceStationRouteProbeInput {
    pub route_policy: StationRoutePolicy,
}

#[cfg(feature = "acceptance-webdriver")]
#[derive(Debug, Deserialize)]
pub struct AcceptanceStationDirectRouteOverrideInput {
    #[serde(default)]
    pub dial_multiaddr: Option<String>,
}

#[cfg(feature = "acceptance-webdriver")]
#[tauri::command]
pub fn acceptance_station_route_probe(
    input: AcceptanceStationRouteProbeInput,
    state: State<'_, Arc<AppState>>,
) -> AppResult<StubPayload> {
    use std::io::Read;
    use std::time::Duration;
    use tokio_util::sync::CancellationToken;

    let mut response = match state.station.client().execute_raw(StationRequest {
        method: reqwest::Method::GET,
        path_and_query: "/app-meta/version".to_string(),
        headers: Default::default(),
        body: StationRequestBody::Empty,
        timeout: Duration::from_secs(15),
        admission_timeout: Duration::from_secs(15),
        traffic_class: TrafficClass::Interactive,
        route_security: StationRouteSecurity::VerifiedRoute,
        route_policy: input.route_policy,
        replay_policy: ReplayPolicy::SafeRead,
        cancellation: CancellationToken::new(),
        expected_scope: None,
    }) {
        Ok(response) => response,
        Err(error) => {
            return error.into_app_result("Acceptance Station route probe failed");
        }
    };
    let status = response.status;
    let mut body = Vec::new();
    if let Err(error) = response.body.read_to_end(&mut body) {
        return AppResult::fail(
            ErrorCode::InternalError,
            "Acceptance Station route probe body read failed",
            Some(serde_json::json!({
                "code": "station_body_read_failed",
                "reason": error.to_string(),
            })),
        );
    }
    if !(200..300).contains(&status) {
        return AppResult::fail(
            ErrorCode::InternalError,
            format!("Acceptance Station route probe returned HTTP {status}"),
            Some(serde_json::json!({
                "code": "station_probe_http_status",
                "status": status,
            })),
        );
    }
    let version = serde_json::from_slice::<serde_json::Value>(&body).unwrap_or_default();
    AppResult::success(StubPayload {
        command: "acceptance_station_route_probe".to_string(),
        status: serde_json::json!({
            "routePolicy": input.route_policy,
            "httpStatus": status,
            "bodyByteLength": body.len(),
            "version": version,
        })
        .to_string(),
    })
}

#[cfg(feature = "acceptance-webdriver")]
#[tauri::command]
pub fn acceptance_station_transport_diagnostics(
    state: State<'_, Arc<AppState>>,
) -> AppResult<StubPayload> {
    AppResult::success(StubPayload {
        command: "acceptance_station_transport_diagnostics".to_string(),
        status: serde_json::to_string(&state.station.diagnostics()).unwrap_or_default(),
    })
}

#[cfg(feature = "acceptance-webdriver")]
#[tauri::command]
pub fn acceptance_station_direct_route_override(
    input: AcceptanceStationDirectRouteOverrideInput,
    state: State<'_, Arc<AppState>>,
) -> AppResult<StubPayload> {
    if let Err(error) = state
        .station
        .set_acceptance_direct_route_override(input.dial_multiaddr.as_deref())
    {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            error,
            Some(serde_json::json!({
                "code": "station_acceptance_direct_override_invalid",
            })),
        );
    }
    AppResult::success(StubPayload {
        command: "acceptance_station_direct_route_override".to_string(),
        status: serde_json::json!({
            "active": input.dial_multiaddr.is_some(),
        })
        .to_string(),
    })
}

#[tauri::command]
pub fn station_list(state: State<'_, Arc<AppState>>) -> AppResult<StubPayload> {
    let registry = state.station.registry();
    let binding_service = state.station.binding();
    let binding = binding_service.state();
    let active_station_peer_id = binding.station_peer_id.clone();
    station_list_result(registry.list(), active_station_peer_id, binding)
}

fn station_list_result(
    entries: Vec<StationEntry>,
    active_station_peer_id: Option<String>,
    binding: station_binding::StationBindingState,
) -> AppResult<StubPayload> {
    let payload = serde_json::json!({
        "entries": entries,
        "active_station_peer_id": active_station_peer_id,
        "binding": binding,
    });
    AppResult::success(StubPayload {
        command: "station_list".to_string(),
        status: serde_json::to_string(&payload).unwrap_or_default(),
    })
}

#[tauri::command]
pub fn station_local_candidates() -> AppResult<StubPayload> {
    station_local_candidates_result()
}

pub(crate) fn station_local_candidates_result() -> AppResult<StubPayload> {
    // Read-only local environment projection. No disk, network or registry
    // access; these origins stay unverified suggestions until signed discovery.
    let candidates = crate::infrastructure::station_candidates::read_local_candidates();
    let payload = serde_json::json!({ "candidates": candidates });
    AppResult::success(StubPayload {
        command: "station_local_candidates".to_string(),
        status: serde_json::to_string(&payload).unwrap_or_default(),
    })
}

#[tauri::command]
pub fn station_set_active(
    input: StationSelectionInput,
    state: State<'_, Arc<AppState>>,
) -> AppResult<StubPayload> {
    station_set_active_with_state(input, state.inner())
}

pub(crate) fn station_set_active_with_state(
    input: StationSelectionInput,
    state: &AppState,
) -> AppResult<StubPayload> {
    let station_peer_id = input.station_peer_id.trim();
    if station_peer_id.is_empty() {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "station_peer_id is required",
            None,
        );
    }
    let _transition = match state.identity_transition.lock() {
        Ok(guard) => guard,
        Err(_) => {
            return AppResult::fail(
                ErrorCode::InternalError,
                "Failed to coordinate identity transition",
                None,
            )
        }
    };
    let binding = match state.station.switch_station_with_teardown(
        station_peer_id,
        input.route_id.as_deref(),
        &|station_changed| {
            if !station_changed {
                return Ok(());
            }
            auth_service::detach_for_station_switch(state).map_err(|error| {
                StationBindingError::new(
                    "station_session_clear_failed",
                    error
                        .error
                        .map(|error| error.message)
                        .unwrap_or_else(|| "Station session cleanup failed".to_string()),
                    true,
                )
            })?;
            Ok(())
        },
    ) {
        Ok(binding) => binding,
        Err(error) => return binding_error(error),
    };
    let payload = serde_json::json!({
        "active_station_peer_id": binding.station_peer_id,
        "active_route_id": binding.active_route_id,
        "binding": binding,
    });
    AppResult::success(StubPayload {
        command: "station_set_active".to_string(),
        status: serde_json::to_string(&payload).unwrap_or_default(),
    })
}

#[tauri::command]
pub fn station_binding_complete(
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    station_binding_complete_authenticated(
        state.inner(),
        session_resolver::token_for_window(&state, &window).is_some(),
    )
}

pub(crate) fn station_binding_complete_authenticated(
    state: &AppState,
    authenticated: bool,
) -> AppResult<StubPayload> {
    if !authenticated {
        return AppResult::fail(
            ErrorCode::Unauthorized,
            "authentication required",
            Some(serde_json::json!({ "code": "station_authentication_required" })),
        );
    }
    if let Err(error) = state.station.resume_persisted() {
        return binding_error(error);
    }
    let binding = match state.station.binding().mark_bound() {
        Ok(binding) => binding,
        Err(error) => return binding_error(error),
    };
    AppResult::success(StubPayload {
        command: "station_binding_complete".to_string(),
        status: serde_json::to_string(&binding).unwrap_or_default(),
    })
}

#[tauri::command]
pub fn station_add(
    input: StationDiscoveryInput,
    state: State<'_, Arc<AppState>>,
) -> AppResult<StubPayload> {
    station_add_with_state(input, state.inner())
}

pub(crate) fn station_add_with_state(
    input: StationDiscoveryInput,
    state: &AppState,
) -> AppResult<StubPayload> {
    let endpoint = match discover(&input, state) {
        Ok(endpoint) => endpoint,
        Err(error) => return error,
    };
    if input.expected_station_peer_id.as_deref().is_some_and(|expected| {
        !endpoint.routes.iter().any(|route| route.station_peer_id == expected)
    }) {
        return AppResult::fail(
            ErrorCode::Conflict,
            "Station identity changed after preview. Check the address again.",
            None,
        );
    }
    let entries = match state.station.store_discovered_endpoint(&endpoint) {
        Ok(entries) => entries,
        Err(error) => return binding_error(error),
    };
    AppResult::success(StubPayload {
        command: "station_add".to_string(),
        status: serde_json::json!({
            "role": endpoint.role,
            "endpoint_peer_id": endpoint.endpoint_peer_id,
            "canonical_origin": endpoint.canonical_origin,
            "entries": entries,
        }).to_string(),
    })
}

#[tauri::command]
pub fn station_probe(
    input: StationDiscoveryInput,
    state: State<'_, Arc<AppState>>,
) -> AppResult<StubPayload> {
    station_probe_with_state(input, state.inner())
}

pub(crate) fn station_probe_with_state(
    input: StationDiscoveryInput,
    state: &AppState,
) -> AppResult<StubPayload> {
    let endpoint = match discover(&input, state) {
        Ok(endpoint) => endpoint,
        Err(error) => return error,
    };
    // Discovery verifies remote identity and routes. It never commits a
    // registry entry, route refresh or active binding.
    station_probe_result(&endpoint)
}

fn discover(
    input: &StationDiscoveryInput,
    state: &AppState,
) -> Result<station_discovery::VerifiedEndpoint, AppResult<StubPayload>> {
    if input.input.trim().is_empty() {
        return Err(AppResult::fail(ErrorCode::InvalidArgument, "input is required", None));
    }
    let sign = |scope, message: &[u8]| {
        state
            .station
            .sign_transport_identity_proof(scope, message)
            .map(|proof| (proof.public_key, proof.signature))
    };
    if let Some(seed_id) = &input.seed_id {
        let material = state.x_config.suggestion_material(seed_id.trim()).map_err(|error| {
            AppResult::fail(
                ErrorCode::Conflict,
                "Station suggestion expired or changed. Refresh setup or check the address again.",
                Some(serde_json::json!({ "code": error.code })),
            )
        })?;
        let endpoint = station_discovery::discover_station_public_material(&material, sign)
            .map_err(discovery_error)?;
        if endpoint.canonical_origin != input.input.trim().trim_end_matches('/') {
            return Err(AppResult::fail(
                ErrorCode::Conflict,
                "Station suggestion address changed. Check the suggestion again.",
                Some(serde_json::json!({ "code": "station_suggestion_changed" })),
            ));
        }
        Ok(endpoint)
    } else {
        station_discovery::discover_station_input(&input.input, sign).map_err(discovery_error)
    }
}

fn station_probe_result(endpoint: &station_discovery::VerifiedEndpoint) -> AppResult<StubPayload> {
    let stations: Vec<_> = endpoint.routes.iter().map(|route| serde_json::json!({
        "station_peer_id": route.station_peer_id,
        "display_name": endpoint.display_name,
        "route_id": route.route_id,
        "endpoint_origin": route.endpoint_origin,
    })).collect();
    let payload = serde_json::json!({
        "role": endpoint.role,
        "endpoint_peer_id": endpoint.endpoint_peer_id,
        "canonical_origin": endpoint.canonical_origin,
        "stations": stations,
    });
    AppResult::success(StubPayload {
        command: "station_probe".to_string(),
        status: serde_json::to_string(&payload).unwrap_or_default(),
    })
}

#[tauri::command]
pub fn station_remove(
    input: StationIdentityInput,
    state: State<'_, Arc<AppState>>,
) -> AppResult<StubPayload> {
    station_remove_with_state(input, state.inner())
}

pub(crate) fn station_remove_with_state(
    input: StationIdentityInput,
    state: &AppState,
) -> AppResult<StubPayload> {
    let station_peer_id = input.station_peer_id.trim();
    if station_peer_id.is_empty() {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "station_peer_id is required",
            None,
        );
    }
    let _transition = match state.identity_transition.lock() {
        Ok(guard) => guard,
        Err(_) => {
            return AppResult::fail(
                ErrorCode::InternalError,
                "Failed to coordinate identity transition",
                None,
            )
        }
    };
    let removing_active =
        state.station.binding().state().station_peer_id.as_deref() == Some(station_peer_id);
    if removing_active {
        if let Err(error) = auth_service::detach_for_station_switch(state) {
            return AppResult::fail(
                ErrorCode::InternalError,
                "Could not clear the Station session before removal",
                error.error.map(|error| {
                    serde_json::json!({
                        "code": "station_session_clear_failed",
                        "reason": error.message,
                    })
                }),
            );
        }
    }
    let (binding, was_selected) = match state.station.remove_station(station_peer_id) {
        Ok(result) => result,
        Err(error) => return binding_error(error),
    };
    let payload = serde_json::json!({
        "removed_station_peer_id": station_peer_id,
        "was_selected": was_selected,
        "binding": binding,
    });
    AppResult::success(StubPayload {
        command: "station_remove".to_string(),
        status: serde_json::to_string(&payload).unwrap_or_default(),
    })
}

pub(crate) fn discovery_error(error: StationDiscoveryError) -> AppResult<StubPayload> {
    let code = match error.code {
        "station_unreachable" | "station_discovery_unavailable" => ErrorCode::InternalError,
        "station_no_candidates" => ErrorCode::NotFound,
        "station_connection_grant_expired"
        | "station_connection_grant_replayed"
        | "station_connection_grant_wrong_relay"
        | "station_discovery_rejected"
        | "station_source_proof_invalid"
        | "station_route_invalid" => ErrorCode::Forbidden,
        _ => ErrorCode::InvalidArgument,
    };
    AppResult::fail(
        code,
        error.message,
        Some(serde_json::json!({
            "code": error.code,
            "retryable": error.retryable,
        })),
    )
}

pub(crate) fn binding_error(error: StationBindingError) -> AppResult<StubPayload> {
    let code = match error.code.as_str() {
        "station_unselected" => ErrorCode::InvalidArgument,
        "station_not_registered" | "station_route_unavailable" => ErrorCode::NotFound,
        "station_switch_in_progress" | "station_selection_changed" => ErrorCode::Conflict,
        _ => ErrorCode::InternalError,
    };
    AppResult::fail(
        code,
        error.message,
        Some(serde_json::json!({
            "code": error.code,
            "retryable": error.retryable,
        })),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signed_suggestion_refusal_never_falls_back_to_unverified_input_or_mutates_registry() {
        let config_dir = std::env::temp_dir()
            .join(format!("station-suggestion-test-{}", uuid::Uuid::new_v4()));
        let station = crate::application::station_runtime::StationRuntime::start(&config_dir)
            .expect("test Station runtime");
        let layout = crate::infrastructure::storage::StorageLayout {
            app_name: "station-suggestion-test".into(),
            root_source: "test".into(),
            root: config_dir.clone(),
            dirs: Default::default(),
        };
        let i18n = crate::infrastructure::i18n::I18nService::new(&config_dir);
        let state = AppState::new(layout, i18n, station);
        let before = serde_json::to_value(state.station.registry().list()).unwrap();
        let binding = serde_json::to_value(state.station.binding().state()).unwrap();
        for add in [false, true] {
            let input = StationDiscoveryInput {
                input: "ptc1:malformed-unverified-fallback".into(),
                expected_station_peer_id: Some("previewed-station".into()),
                seed_id: Some("missing-seed".into()),
            };
            let result = if add {
                station_add_with_state(input, &state)
            } else {
                station_probe_with_state(input, &state)
            };
            assert!(!result.ok);
            let error = result.error.unwrap();
            assert_eq!(error.code, ErrorCode::Conflict);
            assert_eq!(
                error.details.unwrap()["code"],
                "x_config_snapshot_unavailable",
                "signed suggestion failure must not enter the unverified address parser",
            );
            assert_eq!(serde_json::to_value(state.station.registry().list()).unwrap(), before);
            assert_eq!(serde_json::to_value(state.station.binding().state()).unwrap(), binding);
        }
        drop(state);
        if config_dir.exists() {
            std::fs::remove_dir_all(config_dir).unwrap();
        }
    }

    #[test]
    fn station_binding_complete_requires_authenticated_session() {
        let config_dir =
            std::env::temp_dir().join(format!("station-binding-auth-test-{}", std::process::id()));
        let station = crate::application::station_runtime::StationRuntime::start(&config_dir)
            .expect("test Station runtime");
        let layout =
            crate::infrastructure::storage::initialize_app_storage("test").expect("test storage");
        let i18n = crate::infrastructure::i18n::I18nService::new(&config_dir);
        let state = AppState::new(layout, i18n, station);
        let result = station_binding_complete_authenticated(&state, false);
        assert!(!result.ok);
        assert_eq!(
            result.error.map(|error| error.code),
            Some(ErrorCode::Unauthorized)
        );
    }
}
