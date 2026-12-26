// HTTP Gateway for dev-mode frontend invocations.
//
// Replaces tauri-plugin-dev-invoke with a multi-threaded HTTP server
// powered by tiny_http + threadpool, listening on 127.0.0.1:3030.
//
// Protocol: POST JSON { "cmd": "<command_name>", "args": { ... } }
// Response: JSON serialization of the command's return value.
//
// 2026-04-09: Initial creation. Full 1:1 mapping of all 237 tauri commands.

use std::io::{self, Read, Write};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};
use x25519_dalek::{PublicKey, StaticSecret};

use crate::contracts::*;
use crate::domain::crypto::{self};
use crate::error::{AppResult, ErrorCode};
use crate::state::AppState;

// -------------------------------------------------------------------------
// Application layer imports (mirrors tauri_commands structure)
// -------------------------------------------------------------------------
use crate::application::account as app_account;
use crate::application::admin as app_admin;
use crate::application::agent_growth as app_agent_growth;
use crate::application::agent_orchestration as app_agent_orchestration;
use crate::application::agent_turn as app_agent_turn;
use crate::application::agents as app_agents;
use crate::application::applet_store as app_applet_store;
use crate::application::applets as app_applets;
use crate::application::agent_logical_artifact as app_logical_artifact;
use crate::application::agent_browser_session as app_browser_session;
use crate::application::agent_terminal_session as app_terminal_session_rpc;
use crate::application::auth::service as app_auth;
use crate::application::capability_authority as app_capability_authority;
use crate::application::tool_grant as app_tool_grant;
use crate::application::channels as app_channels;
use crate::application::evaluation as app_evaluation;
use crate::application::federation as app_federation;
use crate::application::home as app_home;
use crate::application::key_exchange::{device_install, wire};
use crate::application::mcp as app_mcp;
use crate::application::memory as app_memory;
// FIXME: removed during merge — module deleted
use crate::application::notebook as app_notebook;
use crate::application::oauth2 as app_oauth2;
use crate::application::oss as app_oss;
use crate::application::profile as app_profile;
use crate::application::provider as app_provider;
use crate::application::runtime_evidence as app_runtime_evidence;
use crate::application::skills as app_skills;
use crate::application::skills_market as app_skills_market;
use crate::application::system as app_system;
use crate::application::tools as app_tools;

// Actor & chat modules use station_client + proto directly
use crate::application::station_runtime::client::{
    ReplayPolicy, StationClient, StationRequest, StationRequestBody, StationRouteSecurity,
    TrafficClass,
};
use crate::interface::tauri_commands::actor::actor_profile_to_json;
use crate::interface::tauri_commands::oss::{
    safe_temp_filename, OssKeyInput, OssListMyFilesInput, OssResolveUrlInput,
    OssUploadAttachmentBytesInput,
};
use crate::model;
use messaging_core::outbox::CommandRetryPolicy;
use messaging_core::proto::{actor_device_ptid, actor_device_ref, actor_ref};
use prost::Message;
use reqwest::Method;
use ulid::Ulid;

const DEFAULT_PORT: u16 = 3030;
const COMMAND_POOL_SIZE: usize = 8;
const AGENT_STREAM_POOL_SIZE: usize = 8;
const MAX_FRONTEND_TELEMETRY_BATCH_EVENTS: usize = 500;
static IDENTITY_TRANSITION_WAITERS: AtomicUsize = AtomicUsize::new(0);
static IDENTITY_TRANSITION_MAX_WAITERS: AtomicUsize = AtomicUsize::new(0);

struct IdentityTransitionAttempt;

impl IdentityTransitionAttempt {
    fn enter() -> Self {
        let waiters = IDENTITY_TRANSITION_WAITERS.fetch_add(1, Ordering::SeqCst) + 1;
        let mut observed = IDENTITY_TRANSITION_MAX_WAITERS.load(Ordering::SeqCst);
        while waiters > observed {
            match IDENTITY_TRANSITION_MAX_WAITERS.compare_exchange(
                observed,
                waiters,
                Ordering::SeqCst,
                Ordering::SeqCst,
            ) {
                Ok(_) => break,
                Err(actual) => observed = actual,
            }
        }
        Self
    }
}

impl Drop for IdentityTransitionAttempt {
    fn drop(&mut self) {
        IDENTITY_TRANSITION_WAITERS.fetch_sub(1, Ordering::SeqCst);
    }
}

struct GatewayRequestDiagnostics {
    active_workers_at_enqueue: usize,
    queue_wait_ms: u128,
    queued_at_enqueue: usize,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum GatewayWorkerLane {
    Command,
    AgentStream,
}

fn gateway_worker_lane(method: &tiny_http::Method, url: &str) -> GatewayWorkerLane {
    if method == &tiny_http::Method::Post
        && matches!(url, "/agent/turn/stream" | "/agent/turn/events")
    {
        GatewayWorkerLane::AgentStream
    } else {
        GatewayWorkerLane::Command
    }
}

const AGENT_STREAM_PREAMBLE: &[u8] = b": gateway-connected\n\n";
const AGENT_STREAM_ERROR_HEADERS: [(&str, &str); 6] = [
    ("x-peers-error-code", "X-Peers-Error-Code"),
    ("x-peers-error-locale-key", "X-Peers-Error-Locale-Key"),
    ("x-peers-error-retryable", "X-Peers-Error-Retryable"),
    ("x-peers-error-terminal", "X-Peers-Error-Terminal"),
    ("x-peers-error-details", "X-Peers-Error-Details"),
    ("x-peers-required-gate", "X-Peers-Required-Gate"),
];
const AGENT_STREAM_EXPOSED_HEADERS: &str = concat!(
    "X-Agent-Turn-ID, ",
    "X-Peers-Error-Code, ",
    "X-Peers-Error-Locale-Key, ",
    "X-Peers-Error-Retryable, ",
    "X-Peers-Error-Terminal, ",
    "X-Peers-Error-Details, ",
    "X-Peers-Required-Gate",
);

struct AgentStreamBody<R> {
    inner: R,
    station_path: &'static str,
    closed: bool,
    preamble_offset: usize,
}

impl<R> AgentStreamBody<R> {
    fn new(inner: R, station_path: &'static str, include_preamble: bool) -> Self {
        Self {
            inner,
            station_path,
            closed: false,
            preamble_offset: if include_preamble {
                0
            } else {
                AGENT_STREAM_PREAMBLE.len()
            },
        }
    }
}

fn forwarded_agent_stream_error_headers(
    headers: &reqwest::header::HeaderMap,
) -> Vec<(&'static str, String)> {
    AGENT_STREAM_ERROR_HEADERS
        .iter()
        .filter_map(|(source, response)| {
            headers
                .get(*source)
                .and_then(|value| value.to_str().ok())
                .map(|value| (*response, value.to_string()))
        })
        .collect()
}

impl<R: Read> Read for AgentStreamBody<R> {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        if self.preamble_offset < AGENT_STREAM_PREAMBLE.len() {
            let remaining = &AGENT_STREAM_PREAMBLE[self.preamble_offset..];
            let read = remaining.len().min(buffer.len());
            buffer[..read].copy_from_slice(&remaining[..read]);
            self.preamble_offset += read;
            return Ok(read);
        }
        if self.closed {
            return Ok(0);
        }
        loop {
            match self.inner.read(buffer) {
                Ok(0) => {
                    self.closed = true;
                    return Ok(0);
                }
                Ok(read) => return Ok(read),
                Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
                Err(error) => {
                    self.closed = true;
                    tracing::warn!(
                        path = self.station_path,
                        error = %error,
                        "Agent stream upstream transport closed"
                    );
                    return Ok(0);
                }
            }
        }
    }
}

fn copy_agent_stream_body<R: Read, W: Write>(
    body: &mut R,
    writer: &mut W,
    chunked: bool,
) -> io::Result<()> {
    let mut buffer = [0_u8; 8 * 1024];
    loop {
        let read = body.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        if chunked {
            write!(writer, "{read:x}\r\n")?;
        }
        writer.write_all(&buffer[..read])?;
        if chunked {
            writer.write_all(b"\r\n")?;
        }
        writer.flush()?;
    }
    if chunked {
        writer.write_all(b"0\r\n\r\n")?;
    }
    writer.flush()
}

fn respond_agent_stream<R: Read>(
    request: tiny_http::Request,
    status: u16,
    turn_id: Option<&str>,
    forwarded_headers: &[(&str, String)],
    mut body: R,
) -> io::Result<()> {
    let version = request.http_version().clone();
    let chunked = version > tiny_http::HTTPVersion(1, 0);
    let status_code = tiny_http::StatusCode(status);
    let successful = (200..300).contains(&status);
    let mut writer = request.into_writer();
    write!(
        writer,
        "HTTP/{version} {status} {}\r\n",
        status_code.default_reason_phrase()
    )?;
    if successful {
        writer.write_all(b"Content-Type: text/event-stream; charset=utf-8\r\n")?;
        writer.write_all(b"Cache-Control: no-cache\r\n")?;
    } else {
        writer.write_all(b"Content-Type: application/json; charset=utf-8\r\n")?;
    }
    writer.write_all(b"Access-Control-Allow-Origin: *\r\n")?;
    write!(
        writer,
        "Access-Control-Expose-Headers: {AGENT_STREAM_EXPOSED_HEADERS}\r\n"
    )?;
    if let Some(turn_id) = turn_id {
        write!(writer, "X-Agent-Turn-ID: {turn_id}\r\n")?;
    }
    for (name, value) in forwarded_headers {
        write!(writer, "{name}: {value}\r\n")?;
    }
    if chunked {
        writer.write_all(b"Transfer-Encoding: chunked\r\n")?;
    } else {
        writer.write_all(b"Connection: close\r\n")?;
    }
    writer.write_all(b"\r\n")?;
    writer.flush()?;
    copy_agent_stream_body(&mut body, &mut writer, chunked)
}

// #region debug-point D-E:foundation-gateway-dispatch
fn report_foundation_gateway_debug(stage: &str, data: Value) {
    if std::env::var("PT_DESKTOP_E2E").as_deref() != Ok("true") {
        return;
    }
    let payload = json!({
        "sessionId": "foundation-identity-boot",
        "runId": "pre-fix",
        "hypothesisId": "D-E",
        "location": "http_gateway/mod.rs:handle_request",
        "msg": format!("[DEBUG] {stage}"),
        "data": data,
        "ts": std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_millis())
            .unwrap_or(0),
    });
    let _ = reqwest::blocking::Client::builder()
        .connect_timeout(std::time::Duration::from_millis(100))
        .timeout(std::time::Duration::from_millis(250))
        .build()
        .and_then(|client| {
            client
                .post("http://127.0.0.1:7778/event")
                .header(reqwest::header::CONTENT_TYPE, "application/json")
                .body(payload.to_string())
                .send()
        });
}
// #endregion

// #region debug-point B-D:foundation-queue-stream
fn foundation_queue_stream_request(body: &str) -> Option<(&'static str, u64)> {
    let payload: Value = serde_json::from_str(body).ok()?;
    let user_input = payload.get("user_input").and_then(Value::as_str)?;
    if user_input == "Write a detailed 1200-word numbered response about reliable queues." {
        return Some(("active", 0));
    }
    if user_input == "Overflow" {
        return Some(("overflow", 0));
    }
    let queue_index = user_input.strip_prefix("Queued ")?.parse::<u64>().ok()?;
    Some(("queued", queue_index))
}

fn report_foundation_queue_stream_debug(
    stage: &str,
    request_kind: &str,
    queue_index: u64,
    data: Value,
) {
    if std::env::var("PT_DESKTOP_E2E").as_deref() != Ok("true") {
        return;
    }
    let payload = json!({
        "sessionId": "foundation-queue-capacity",
        "runId": "post-fix-2",
        "hypothesisId": "B-D",
        "location": "http_gateway/mod.rs:handle_agent_stream_proxy",
        "msg": format!("[DEBUG] {stage}"),
        "data": {
            "requestKind": request_kind,
            "queueIndex": queue_index,
            "transport": data,
        },
        "ts": std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_millis())
            .unwrap_or(0),
    });
    let _ = reqwest::blocking::Client::builder()
        .connect_timeout(std::time::Duration::from_millis(100))
        .timeout(std::time::Duration::from_millis(250))
        .build()
        .and_then(|client| {
            client
                .post("http://127.0.0.1:7786/event")
                .header(reqwest::header::CONTENT_TYPE, "application/json")
                .body(payload.to_string())
                .send()
        });
}
// #endregion

// #region debug-point B-D:foundation-fault-ack
fn foundation_fault_stream_request(body: &str) -> bool {
    serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|payload| {
            payload
                .get("user_input")
                .and_then(Value::as_str)
                .map(|user_input| {
                    user_input
                        == "Write a detailed 2000-word numbered guide to durable event stream recovery."
                })
        })
        .unwrap_or(false)
}

fn report_foundation_fault_stream_debug(stage: &str, data: Value) {
    if std::env::var("PT_DESKTOP_E2E").as_deref() != Ok("true") {
        return;
    }
    let payload = json!({
        "sessionId": "foundation-fault-ack",
        "runId": "pre-fix",
        "hypothesisId": "B-D",
        "location": "http_gateway/mod.rs:handle_agent_stream_proxy",
        "msg": format!("[DEBUG] {stage}"),
        "data": data,
        "ts": std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_millis())
            .unwrap_or(0),
    });
    let _ = reqwest::blocking::Client::builder()
        .connect_timeout(std::time::Duration::from_millis(100))
        .timeout(std::time::Duration::from_millis(250))
        .build()
        .and_then(|client| {
            client
                .post("http://127.0.0.1:7783/event")
                .header(reqwest::header::CONTENT_TYPE, "application/json")
                .body(payload.to_string())
                .send()
        });
}
// #endregion

// #region debug-point J-M:lease-replay-gateway
fn report_lease_replay_gateway_debug(stage: &str, data: Value) {
    if std::env::var("PT_DESKTOP_E2E").as_deref() != Ok("true") {
        return;
    }
    let payload = json!({
        "sessionId": "lease-approval-stall",
        "runId": "post-fix",
        "hypothesisId": "J-M",
        "location": "http_gateway/mod.rs:handle_agent_stream_proxy",
        "msg": format!("[DEBUG] {stage}"),
        "data": data,
        "ts": std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_millis())
            .unwrap_or(0),
    });
    let _ = reqwest::blocking::Client::builder()
        .connect_timeout(std::time::Duration::from_millis(100))
        .timeout(std::time::Duration::from_millis(250))
        .build()
        .and_then(|client| {
            client
                .post("http://127.0.0.1:7777/event")
                .header(reqwest::header::CONTENT_TYPE, "application/json")
                .body(payload.to_string())
                .send()
        });
}
// #endregion

#[derive(Clone)]
enum GatewayRuntime {
    Tauri { app_handle: AppHandle },
    Headless,
}

impl GatewayRuntime {
    fn tauri(app_handle: AppHandle) -> Self {
        Self::Tauri { app_handle }
    }

    #[cfg(test)]
    fn headless() -> Self {
        Self::Headless
    }

    fn app_handle(&self, command: &'static str) -> Result<AppHandle, Value> {
        match self {
            Self::Tauri { app_handle } => Ok(app_handle.clone()),
            Self::Headless => Err(to_json(AppResult::<StubPayload>::fail(
                ErrorCode::InvalidArgument,
                format!("{command} requires a Tauri AppHandle"),
                None,
            ))),
        }
    }
}

fn resolve_bind_addr() -> String {
    let port = std::env::var("PT_GATEWAY_PORT")
        .ok()
        .and_then(|v| v.parse::<u16>().ok())
        .unwrap_or(DEFAULT_PORT);
    format!("127.0.0.1:{}", port)
}

/// Spawn a background thread that runs the HTTP gateway server.
///
/// The server listens on the port specified by PT_GATEWAY_PORT env var
/// (default 3030) and dispatches incoming POST requests to the same
/// application-layer functions used by tauri_commands.
pub fn start(state: Arc<AppState>, app_handle: AppHandle) {
    start_with_runtime(state, GatewayRuntime::tauri(app_handle));
}

fn start_with_runtime(state: Arc<AppState>, runtime: GatewayRuntime) {
    std::thread::Builder::new()
        .name("http-gateway".into())
        .spawn(move || {
            let bind_addr = resolve_bind_addr();
            let server = match tiny_http::Server::http(&bind_addr) {
                Ok(s) => {
                    tracing::info!(addr = %bind_addr, "HTTP gateway started");
                    s
                }
                Err(e) => {
                    tracing::error!(error = %e, "Failed to start HTTP gateway");
                    return;
                }
            };

            let command_pool = threadpool::ThreadPool::new(COMMAND_POOL_SIZE);
            let agent_stream_pool = threadpool::ThreadPool::new(AGENT_STREAM_POOL_SIZE);
            let server = Arc::new(server);

            loop {
                let request = match server.recv() {
                    Ok(req) => req,
                    Err(e) => {
                        tracing::warn!(error = %e, "HTTP gateway recv error");
                        continue;
                    }
                };

                let state = Arc::clone(&state);
                let runtime = runtime.clone();
                let enqueued_at = std::time::Instant::now();
                // A cancelled downstream fetch is only observed when the proxy
                // writes the next upstream frame. Keep those long-lived SSE
                // workers from blocking ordinary command and CORS requests.
                let pool = match gateway_worker_lane(request.method(), request.url()) {
                    GatewayWorkerLane::Command => &command_pool,
                    GatewayWorkerLane::AgentStream => &agent_stream_pool,
                };
                let active_workers_at_enqueue = pool.active_count();
                let queued_at_enqueue = pool.queued_count();
                pool.execute(move || {
                    handle_request(
                        request,
                        &state,
                        &runtime,
                        GatewayRequestDiagnostics {
                            active_workers_at_enqueue,
                            queue_wait_ms: enqueued_at.elapsed().as_millis(),
                            queued_at_enqueue,
                        },
                    );
                });
            }
        })
        .expect("[http_gateway] Failed to spawn server thread");
}

// -------------------------------------------------------------------------
// Request handling
// -------------------------------------------------------------------------

fn handle_request(
    mut request: tiny_http::Request,
    state: &AppState,
    runtime: &GatewayRuntime,
    diagnostics: GatewayRequestDiagnostics,
) {
    // CORS preflight
    if *request.method() == tiny_http::Method::Options {
        let response = tiny_http::Response::empty(200)
            .with_header(cors_origin())
            .with_header(cors_methods())
            .with_header(cors_headers());
        let _ = request.respond(response);
        return;
    }

    if request.method() == &tiny_http::Method::Get {
        let body = json!({"ok": false, "error": "not found"}).to_string();
        let response = tiny_http::Response::from_string(body)
            .with_status_code(404)
            .with_header(content_type_json())
            .with_header(cors_origin());
        let _ = request.respond(response);
        return;
    }

    // Only accept POST for command dispatch
    if request.method() != &tiny_http::Method::Post {
        let body = json!({"ok": false, "error": "method not allowed"}).to_string();
        let response = tiny_http::Response::from_string(body)
            .with_status_code(405)
            .with_header(content_type_json())
            .with_header(cors_origin());
        let _ = request.respond(response);
        return;
    }

    if request.url() == "/agent/turn/stream" {
        handle_agent_stream_proxy(request, state, "/sub-agent/agent/turn/stream", &diagnostics);
        return;
    }
    if request.url() == "/agent/turn/events" {
        handle_agent_stream_proxy(
            request,
            state,
            "/sub-agent/agent/conversation/events",
            &diagnostics,
        );
        return;
    }

    // Read body
    let mut body = String::new();
    if let Err(e) = request.as_reader().read_to_string(&mut body) {
        let err = json!({"ok": false, "error": format!("read body failed: {e}")}).to_string();
        let response = tiny_http::Response::from_string(err)
            .with_status_code(400)
            .with_header(content_type_json())
            .with_header(cors_origin());
        let _ = request.respond(response);
        return;
    }

    // Parse { cmd, args }
    let parsed: Value = match serde_json::from_str(&body) {
        Ok(v) => v,
        Err(e) => {
            let err = json!({"ok": false, "error": format!("invalid json: {e}")}).to_string();
            let response = tiny_http::Response::from_string(err)
                .with_status_code(400)
                .with_header(content_type_json())
                .with_header(cors_origin());
            let _ = request.respond(response);
            return;
        }
    };

    let cmd = parsed.get("cmd").and_then(|v| v.as_str()).unwrap_or("");
    let raw_args = parsed.get("args").cloned().unwrap_or(json!({}));

    // Tauri invoke wraps command params as { "input": <actual_data> }.
    // Frontend's invokeRustCommand calls invoke(cmd, { input }) so the
    // gateway always receives { "input": ... }. Unwrap that envelope
    // so dispatch functions receive the inner payload directly.
    let args = match raw_args.get("input") {
        Some(inner) => inner.clone(),
        None => raw_args,
    };

    if RECOVERY_GATEWAY_COMMANDS.contains(&cmd)
        && !recovery_request_origin_allowed(&request)
    {
        let body = json!({"ok": false, "error": "origin not allowed for recovery command"})
            .to_string();
        let response = tiny_http::Response::from_string(body)
            .with_status_code(403)
            .with_header(content_type_json())
            .with_header(cors_origin());
        let _ = request.respond(response);
        return;
    }

    let dispatch_started_at = std::time::Instant::now();
    report_foundation_gateway_debug(
        "gateway-dispatch-started",
        json!({
            "command": cmd,
            "activeWorkersAtEnqueue": diagnostics.active_workers_at_enqueue,
            "queuedAtEnqueue": diagnostics.queued_at_enqueue,
            "queueWaitMs": diagnostics.queue_wait_ms,
        }),
    );
    let result = dispatch(cmd, args, state, runtime);
    report_foundation_gateway_debug(
        "gateway-dispatch-completed",
        json!({
            "command": cmd,
            "dispatchDurationMs": dispatch_started_at.elapsed().as_millis(),
            "resultCode": result.get("code").cloned().unwrap_or(Value::Null),
            "resultOk": result.get("ok").and_then(Value::as_bool),
        }),
    );

    let response_body = result.to_string();
    let response = tiny_http::Response::from_string(response_body)
        .with_status_code(200)
        .with_header(content_type_json())
        .with_header(cors_origin());
    let _ = request.respond(response);
}

fn handle_agent_stream_proxy(
    mut request: tiny_http::Request,
    state: &AppState,
    station_path: &'static str,
    diagnostics: &GatewayRequestDiagnostics,
) {
    let Some(token) = http_gateway_bearer_token(state) else {
        let response = tiny_http::Response::from_string(
            json!({"ok": false, "error": "authentication required"}).to_string(),
        )
        .with_status_code(401)
        .with_header(content_type_json())
        .with_header(cors_origin());
        let _ = request.respond(response);
        return;
    };
    let mut body = String::new();
    if request.as_reader().read_to_string(&mut body).is_err() {
        let response = tiny_http::Response::from_string("invalid stream request")
            .with_status_code(400)
            .with_header(cors_origin());
        let _ = request.respond(response);
        return;
    }
    let queue_request = (std::env::var("PT_DESKTOP_E2E").as_deref() == Ok("true"))
        .then(|| foundation_queue_stream_request(&body))
        .flatten();
    let fault_request = std::env::var("PT_DESKTOP_E2E").as_deref() == Ok("true")
        && foundation_fault_stream_request(&body);
    let lease_replay_request = station_path == "/sub-agent/agent/conversation/events";
    let stream_started_at = std::time::Instant::now();
    if lease_replay_request {
        report_lease_replay_gateway_debug(
            "request-received",
            json!({
                "activeWorkersAtEnqueue": diagnostics.active_workers_at_enqueue,
                "queuedAtEnqueue": diagnostics.queued_at_enqueue,
                "queueWaitMs": diagnostics.queue_wait_ms,
            }),
        );
    }
    if let Some((request_kind, queue_index)) = queue_request {
        report_foundation_queue_stream_debug(
            "stream-proxy-started",
            request_kind,
            queue_index,
            json!({
                "activeWorkersAtEnqueue": diagnostics.active_workers_at_enqueue,
                "queuedAtEnqueue": diagnostics.queued_at_enqueue,
                "queueWaitMs": diagnostics.queue_wait_ms,
            }),
        );
    }
    if fault_request {
        report_foundation_fault_stream_debug(
            "gateway-stream-started",
            json!({
                "stationPath": station_path,
                "transport": "station-runtime",
                "activeWorkersAtEnqueue": diagnostics.active_workers_at_enqueue,
                "queuedAtEnqueue": diagnostics.queued_at_enqueue,
                "queueWaitMs": diagnostics.queue_wait_ms,
            }),
        );
    }
    let mut headers = reqwest::header::HeaderMap::new();
    headers.insert(
        reqwest::header::CONTENT_TYPE,
        reqwest::header::HeaderValue::from_static("application/json"),
    );
    headers.insert(
        reqwest::header::ACCEPT,
        reqwest::header::HeaderValue::from_static("text/event-stream"),
    );
    let authorization = match reqwest::header::HeaderValue::from_str(&format!("Bearer {token}")) {
        Ok(value) => value,
        Err(error) => {
            let response = tiny_http::Response::from_string(error.to_string())
                .with_status_code(400)
                .with_header(cors_origin());
            let _ = request.respond(response);
            return;
        }
    };
    headers.insert(reqwest::header::AUTHORIZATION, authorization);
    let upstream = state.station.client().execute_raw(StationRequest {
        method: reqwest::Method::POST,
        path_and_query: station_path.to_string(),
        headers,
        body: StationRequestBody::Bytes(body.into_bytes()),
        timeout: std::time::Duration::from_secs(24 * 60 * 60),
        admission_timeout: std::time::Duration::from_secs(30),
        traffic_class: TrafficClass::Realtime,
        route_security: StationRouteSecurity::VerifiedRoute,
        route_policy: crate::application::station_runtime::client::StationRoutePolicy::Auto,
        replay_policy: ReplayPolicy::Never,
        cancellation: tokio_util::sync::CancellationToken::new(),
        expected_scope: None,
    });
    let upstream = match upstream {
        Ok(response) => response,
        Err(error) => {
            if lease_replay_request {
                report_lease_replay_gateway_debug(
                    "upstream-error",
                    json!({
                        "elapsedMs": stream_started_at.elapsed().as_millis(),
                        "kind": format!("{:?}", error.kind),
                    }),
                );
            }
            if fault_request {
                report_foundation_fault_stream_debug(
                    "gateway-upstream-error",
                    json!({
                        "elapsedMs": stream_started_at.elapsed().as_millis(),
                        "kind": format!("{:?}", error.kind),
                    }),
                );
            }
            let response = tiny_http::Response::from_string(error.to_string())
                .with_status_code(502)
                .with_header(cors_origin());
            let _ = request.respond(response);
            return;
        }
    };
    let status = upstream.status;
    if lease_replay_request {
        report_lease_replay_gateway_debug(
            "upstream-admitted",
            json!({
                "elapsedMs": stream_started_at.elapsed().as_millis(),
                "status": status,
            }),
        );
    }
    let turn_id = upstream
        .headers
        .get("x-agent-turn-id")
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    let forwarded_headers = forwarded_agent_stream_error_headers(&upstream.headers);
    let include_preamble = (200..300).contains(&upstream.status);
    if fault_request {
        report_foundation_fault_stream_debug(
            "gateway-upstream-admitted",
            json!({
                "elapsedMs": stream_started_at.elapsed().as_millis(),
                "status": status,
                "turnIdPresent": turn_id.is_some(),
            }),
        );
    }
    if let Some((request_kind, queue_index)) = queue_request {
        report_foundation_queue_stream_debug(
            "stream-upstream-admitted",
            request_kind,
            queue_index,
            json!({
                "elapsedMs": stream_started_at.elapsed().as_millis(),
                "status": status,
                "turnIdPresent": turn_id.is_some(),
            }),
        );
    }
    let response_result = respond_agent_stream(
        request,
        status,
        turn_id.as_deref(),
        &forwarded_headers,
        AgentStreamBody::new(upstream.body, station_path, include_preamble),
    );
    if lease_replay_request {
        report_lease_replay_gateway_debug(
            "stream-completed",
            json!({
                "elapsedMs": stream_started_at.elapsed().as_millis(),
                "responseOk": response_result.is_ok(),
            }),
        );
    }
    if fault_request {
        report_foundation_fault_stream_debug(
            "gateway-stream-completed",
            json!({
                "elapsedMs": stream_started_at.elapsed().as_millis(),
                "responseOk": response_result.is_ok(),
            }),
        );
    }
    if let Some((request_kind, queue_index)) = queue_request {
        report_foundation_queue_stream_debug(
            "stream-proxy-completed",
            request_kind,
            queue_index,
            json!({
                "elapsedMs": stream_started_at.elapsed().as_millis(),
                "responseOk": response_result.is_ok(),
            }),
        );
    }
}

// -------------------------------------------------------------------------
// CORS & Content-Type helpers
// -------------------------------------------------------------------------

fn cors_origin() -> tiny_http::Header {
    "Access-Control-Allow-Origin: *".parse().unwrap()
}

fn cors_methods() -> tiny_http::Header {
    "Access-Control-Allow-Methods: GET, POST, OPTIONS"
        .parse()
        .unwrap()
}

fn cors_headers() -> tiny_http::Header {
    "Access-Control-Allow-Headers: Content-Type"
        .parse()
        .unwrap()
}

fn content_type_json() -> tiny_http::Header {
    "Content-Type: application/json; charset=utf-8"
        .parse()
        .unwrap()
}

// -------------------------------------------------------------------------
// State extraction helpers (equivalent to tauri_commands helpers)
// -------------------------------------------------------------------------

const HTTP_GATEWAY_SESSION_LABEL: &str = "http-gateway";

fn gateway_session(state: &AppState) -> Option<crate::domain::identity::ActiveSession> {
    state.sessions.get(HTTP_GATEWAY_SESSION_LABEL)
}

fn gateway_mcp_identity(state: &AppState) -> Result<(String, String), Value> {
    let Some(session) = gateway_session(state) else {
        return Err(to_json(AppResult::<StubPayload>::fail(
            ErrorCode::Unauthorized,
            "authentication required",
            None,
        )));
    };
    if !session.actor.ptid.starts_with("ptid:") || session.jwt.trim().is_empty() {
        return Err(to_json(AppResult::<StubPayload>::fail(
            ErrorCode::Unauthorized,
            "authentication required",
            None,
        )));
    }
    Ok((session.actor.ptid, session.jwt))
}

fn bind_gateway_session(
    state: &AppState,
    account_id: String,
    actor_ptid: String,
    token: String,
) -> Result<(), Value> {
    if !actor_ptid.starts_with("ptid:") || token.trim().is_empty() {
        return Err(to_json(AppResult::<StubPayload>::fail(
            ErrorCode::Unauthorized,
            "canonical actor PTID and session token are required",
            None,
        )));
    }
    // A fresh headless login is authoritative for the actor: bind exclusively
    // so a stale window session restored at app launch (e.g. its JWT died with
    // the Station it was minted by) can never win supervisor reconciliation
    // and pin the capability worker to a revoked token.
    state
        .sessions
        .bind_exclusive(crate::domain::identity::ActiveSession::new(
            HTTP_GATEWAY_SESSION_LABEL,
            account_id,
            crate::domain::identity::ActorRef::new_person(actor_ptid),
            token,
        ));
    Ok(())
}

fn bind_gateway_auth_result(state: &AppState, result: AppResult<AuthSessionPayload>) -> Value {
    if !result.ok {
        return to_json(result);
    }
    let Some(payload) = result.data.as_ref() else {
        return to_json(AppResult::<AuthSessionPayload>::fail(
            ErrorCode::Unauthorized,
            "authenticated response is missing session data",
            None,
        ));
    };
    let Some(actor_ptid) = payload.actor_ptid.clone() else {
        return to_json(AppResult::<AuthSessionPayload>::fail(
            ErrorCode::Unauthorized,
            "authenticated response is missing canonical actor PTID",
            None,
        ));
    };
    let Some(token) = payload.session_token.clone() else {
        return to_json(AppResult::<AuthSessionPayload>::fail(
            ErrorCode::Unauthorized,
            "authenticated response is missing session token",
            None,
        ));
    };
    let Some(account_id) =
        crate::infrastructure::auth_identity::find_account_id_by_actor_ptid(&actor_ptid)
    else {
        return to_json(AppResult::<AuthSessionPayload>::fail(
            ErrorCode::Unauthorized,
            "authenticated actor has no local account",
            None,
        ));
    };
    if let Err(error) = bind_gateway_session(state, account_id, actor_ptid, token) {
        return error;
    }
    to_json(result)
}

fn gateway_access_context(state: &AppState) -> Result<(String, String, String), Value> {
    let session = gateway_session(state).ok_or_else(|| to_json(unauthorized_error()))?;
    if !session.actor.ptid.starts_with("ptid:") || session.jwt.trim().is_empty() {
        return Err(to_json(unauthorized_error()));
    }
    Ok((session.account_id, session.actor.ptid, session.jwt))
}

fn gateway_key_exchange_context(
    state: &AppState,
) -> Result<crate::interface::tauri_commands::key_exchange::ActiveKeyExchangeContext, Value> {
    let (account_id, actor_ptid, token) = gateway_access_context(state)?;
    crate::interface::tauri_commands::key_exchange::
        active_key_exchange_context_for_account::<Value>(
            state,
            &account_id,
            &actor_ptid,
            &token,
        )
        .map_err(to_json)
}

fn gateway_recovery_session(
    state: &AppState,
) -> Result<crate::interface::tauri_commands::messaging_recovery::RecoverySession, Value> {
    let (account_id, actor_ptid, token) = gateway_access_context(state)?;
    Ok(crate::interface::tauri_commands::messaging_recovery::RecoverySession::from_gateway(
        account_id, actor_ptid, token,
    ))
}

fn gateway_session_matches(
    state: &AppState,
    account_id: &str,
    actor_ptid: &str,
    token: &str,
) -> bool {
    gateway_session(state).is_some_and(|session| {
        session.account_id == account_id
            && session.actor.ptid == actor_ptid
            && session.jwt == token
    })
}

/// Resolve the live webview session for the same actor. Backup creation needs
/// the window-backed Secure Content supervisor, so the gateway arm reuses the
/// window label/token of the newest non-gateway session for that account.
fn gateway_window_session(
    state: &AppState,
    account_id: &str,
    actor_ptid: &str,
) -> Result<
    (
        crate::interface::tauri_commands::messaging_recovery::RecoverySession,
        String,
    ),
    Value,
> {
    let active = state
        .sessions
        .snapshot_all()
        .into_iter()
        .find(|session| {
            session.window_label != HTTP_GATEWAY_SESSION_LABEL
                && session.account_id == account_id
                && session.actor.ptid == actor_ptid
        })
        .ok_or_else(|| {
            to_json(AppResult::<StubPayload>::fail(
                ErrorCode::Conflict,
                "the webview must be signed in and ready before creating a recovery backup",
                None,
            ))
        })?;
    window_session_tuple(active)
}

/// Resolve the newest active webview session without requiring a gateway
/// session. Used by the one-time phrase generation/backup arms, which must not
/// perform a competing password login (Station allows one active session).
fn gateway_active_window_session(
    state: &AppState,
    actor_hint: Option<&str>,
) -> Result<
    (
        crate::interface::tauri_commands::messaging_recovery::RecoverySession,
        String,
    ),
    Value,
> {
    let mut sessions: Vec<_> = state
        .sessions
        .snapshot_all()
        .into_iter()
        .filter(|session| session.window_label != HTTP_GATEWAY_SESSION_LABEL)
        .collect();
    if let Some(hint) = actor_hint {
        sessions.retain(|session| session.actor.ptid.split(':').any(|part| part == hint));
    }
    let active = sessions.into_iter().next().ok_or_else(|| {
        to_json(AppResult::<StubPayload>::fail(
            ErrorCode::Conflict,
            "the webview must be signed in and ready before creating a recovery backup",
            None,
        ))
    })?;
    window_session_tuple(active)
}

fn window_session_tuple(
    active: crate::domain::identity::ActiveSession,
) -> Result<
    (
        crate::interface::tauri_commands::messaging_recovery::RecoverySession,
        String,
    ),
    Value,
> {
    let label = active.window_label.clone();
    let session =
        crate::interface::tauri_commands::messaging_recovery::RecoverySession::from_gateway(
            active.account_id,
            active.actor.ptid,
            active.jwt,
        );
    Ok((session, label))
}

fn gateway_window_session_current(
    state: &AppState,
    account_id: &str,
    actor_ptid: &str,
    token: &str,
    label: &str,
) -> bool {
    state.sessions.snapshot_all().iter().any(|session| {
        session.window_label == label
            && session.account_id == account_id
            && session.actor.ptid == actor_ptid
            && session.jwt == token
    })
}

/// Browser-origin guard for actor recovery commands. Non-browser clients
/// (the Node mjs injection scripts) send no Origin header and are allowed;
/// browser pages may only reach recovery from loopback or the local dev/Tauri
/// origins, so a remote web page cannot drive identity recovery through a
/// DNS-rebound loopback gateway.
fn recovery_request_origin_allowed(request: &tiny_http::Request) -> bool {
    let Some(header) = request
        .headers()
        .iter()
        .find(|header| header.field.equiv("Origin"))
    else {
        return true;
    };
    let origin = header.value.as_str().trim();
    origin == "tauri://localhost"
        || origin == "http://tauri.localhost"
        || origin == "https://tauri.localhost"
        || origin.starts_with("http://localhost:")
        || origin.starts_with("http://127.0.0.1:")
        || origin.starts_with("http://[::1]:")
}

fn token_from_state(state: &AppState) -> Result<String, Value> {
    let Some(session) = gateway_session(state) else {
        return Err(serde_json::to_value(AppResult::<StubPayload>::fail(
            ErrorCode::Unauthorized,
            "authentication required",
            None,
        ))
        .unwrap_or(json!({"ok": false})));
    };
    Ok(session.jwt)
}

fn proxy_authenticated_station_json(
    state: &AppState,
    method: reqwest::Method,
    path: &str,
    query: Option<Vec<(&'static str, String)>>,
    body: Option<Value>,
    operation: &str,
) -> Value {
    let token = match token_from_state(state) {
        Ok(token) => token,
        Err(error) => return error,
    };
    match state.station.client().request_json_auth(
        method,
        path,
        &token,
        query.as_deref(),
        body.as_ref(),
    ) {
        Ok(response) => to_json(AppResult::success(response)),
        Err(error) => to_json(AppResult::<Value>::fail(
            ErrorCode::InternalError,
            format!("{operation}: {error}"),
            None,
        )),
    }
}

fn actor_ptid_from_state(state: &AppState) -> Option<String> {
    gateway_session(state)
        .map(|session| session.actor.ptid)
        .filter(|ptid| ptid.starts_with("ptid:"))
}

fn user_scope_from_state(state: &AppState) -> Result<String, Value> {
    let actor_ptid = actor_ptid_from_state(state).ok_or_else(|| {
        to_json(AppResult::<StubPayload>::fail(
            ErrorCode::Unauthorized,
            "authentication required",
            None,
        ))
    })?;
    Ok(crate::infrastructure::local_scope::user_scope_for_actor_ptid(&actor_ptid))
}

macro_rules! require_gateway_user_scope {
    ($state:expr) => {
        match user_scope_from_state($state) {
            Ok(scope) => scope,
            Err(error) => return error,
        }
    };
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SignalingEnvelopeSealInput {
    #[serde(alias = "peer_ik_pub")]
    peer_ik_pub: String,
    #[serde(alias = "session_ulid")]
    session_ulid: String,
    kind: String,
    plaintext: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SignalingEnvelopeOpenInput {
    #[serde(alias = "sender_ik_pub")]
    sender_ik_pub: String,
    #[serde(alias = "session_ulid")]
    session_ulid: String,
    kind: String,
    #[serde(alias = "payload_b64")]
    payload_b64: String,
}

fn local_identity_x25519_from_state(
    state: &AppState,
) -> Result<(StaticSecret, PublicKey), AppResult<StubPayload>> {
    let actor_ptid = match actor_ptid_from_state(state) {
        Some(id) if !id.trim().is_empty() => id,
        _ => {
            return Err(AppResult::fail(
                ErrorCode::Unauthorized,
                "Authentication required — please log in",
                None,
            ));
        }
    };
    let identity_key_ref =
        crate::infrastructure::local_scope::LocalScope::from_actor_ptid(actor_ptid.as_str())
            .identity_key_ref();
    let ik = match crypto::get_or_create_identity(identity_key_ref.as_str()) {
        Ok(k) => k,
        Err(reason) => {
            return Err(AppResult::fail(
                ErrorCode::InternalError,
                format!("Identity operation failed: {}", reason),
                None,
            ));
        }
    };
    let kp = crypto::ed25519_to_x25519(&ik.signing_key);
    Ok((kp.private, kp.public))
}

fn peer_x25519_pub_from_ed25519(
    label: &str,
    ed_pub_b64: &str,
) -> Result<PublicKey, AppResult<StubPayload>> {
    let raw = match B64.decode(ed_pub_b64.trim()) {
        Ok(b) => b,
        Err(e) => {
            return Err(AppResult::fail(
                ErrorCode::InvalidArgument,
                format!("Invalid base64 for {}: {}", label, e),
                None,
            ));
        }
    };
    if raw.len() != 32 {
        return Err(AppResult::fail(
            ErrorCode::InvalidArgument,
            format!("{} must decode to 32 bytes, got {}", label, raw.len()),
            None,
        ));
    }
    let mut bytes = [0u8; 32];
    bytes.copy_from_slice(&raw);
    let verifying = match ed25519_dalek::VerifyingKey::from_bytes(&bytes) {
        Ok(v) => v,
        Err(e) => {
            return Err(AppResult::fail(
                ErrorCode::InvalidArgument,
                format!("{} is not a valid Ed25519 public key: {}", label, e),
                None,
            ));
        }
    };
    crypto::ed25519_verifying_to_x25519_public(&verifying).map_err(|reason| {
        AppResult::fail(
            ErrorCode::InvalidArgument,
            format!("{}: Ed25519 -> X25519 conversion failed: {}", label, reason),
            None,
        )
    })
}

fn resolve_scope(state: &AppState) -> Result<Option<String>, Value> {
    actor_ptid_from_state(state)
        .map(Some)
        .ok_or_else(|| to_json(unauthorized_error()))
}

/// Convenience: serialize any AppResult<T: Serialize> to Value.
fn to_json<T: serde::Serialize>(r: AppResult<T>) -> Value {
    serde_json::to_value(r).unwrap_or(json!({"ok": false, "error": {"code": "INTERNAL_ERROR", "message": "serialization failed"}}))
}

/// Serializes an AppResult carrying prost response bytes as
/// `{ ok, data: { proto_b64 }, error }`. The headless acceptance harness
/// decodes the base64 wire message; proto stays the single contract and no
/// parallel JSON DTO is introduced in product code.
fn to_json_proto(result: AppResult<Vec<u8>>) -> Value {
    json!({
        "ok": result.ok,
        "data": result.data.map(|bytes| json!({ "proto_b64": B64.encode(bytes) })),
        "error": result.error,
    })
}

/// Deserialize args into T, returning a JSON error Value on failure.
fn parse_args<T: serde::de::DeserializeOwned>(args: Value) -> Result<T, Value> {
    serde_json::from_value(args).map_err(|e| {
        to_json(AppResult::<StubPayload>::fail(
            ErrorCode::InvalidArgument,
            format!("invalid args: {e}"),
            None,
        ))
    })
}

fn string_arg(args: &Value, snake_case: &str, camel_case: &str) -> String {
    args.get(snake_case)
        .or_else(|| args.get(camel_case))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

fn extensibility_command_result<T: serde::Serialize>(result: Result<T, String>) -> Value {
    match result {
        Ok(data) => to_json(AppResult::success(data)),
        Err(error) => to_json(AppResult::<Value>::fail(
            ErrorCode::InternalError,
            &error,
            None,
        )),
    }
}

fn optional_string_arg(args: &Value, snake_case: &str, camel_case: &str) -> Option<String> {
    let value = string_arg(args, snake_case, camel_case);
    (!value.trim().is_empty()).then_some(value)
}

fn dispatch_oss_upload_agent_attachment_bytes(args: Value, state: &AppState) -> Value {
    let input = match parse_args::<OssUploadAttachmentBytesInput>(args) {
        Ok(v) => v,
        Err(e) => return e,
    };
    let token = match token_from_state(state) {
        Ok(t) => t,
        Err(e) => return e,
    };
    if input.bytes.is_empty() {
        return to_json(AppResult::<StubPayload>::fail(
            ErrorCode::InvalidArgument,
            "bytes is required",
            None,
        ));
    }

    let filename = safe_temp_filename(input.filename.as_str());
    let mime_override = input.mime_type.trim().to_string();
    let temp_path = std::env::temp_dir().join(format!("peers-agent-{}-{}", Ulid::new(), filename));

    if let Err(error) = std::fs::write(&temp_path, input.bytes) {
        return to_json(AppResult::<StubPayload>::fail(
            ErrorCode::InternalError,
            format!("write temp Agent attachment: {error}"),
            None,
        ));
    }
    let cleanup = app_oss::TempFileCleanup::new(temp_path.clone(), "HTTP Agent attachment");

    let result = app_oss::upload_agent_attachment(
        state.station.resources(),
        temp_path.to_string_lossy().as_ref(),
        &token,
        &input.conversation_id,
        &filename,
        &mime_override,
    );
    cleanup.remove_now();
    to_json(result)
}

fn http_gateway_bearer_token(state: &AppState) -> Option<String> {
    gateway_session(state)
        .map(|session| session.jwt)
        .filter(|token| !token.trim().is_empty())
}

fn unauthorized_error() -> AppResult<StubPayload> {
    AppResult::fail(ErrorCode::Unauthorized, "authentication required", None)
}

/// Maps a device browser worker error onto the gateway JSON envelope with the
/// same code classification as the Tauri browser commands.
fn browser_app_failure(error: &crate::application::browser::BrowserError) -> Value {
    let code = match error.code {
        "BROWSER_INVALID_ARGUMENT" => ErrorCode::InvalidArgument,
        "BROWSER_HOST_UNAVAILABLE" => ErrorCode::Unavailable,
        "BROWSER_HUMAN_TAKEOVER_HELD" | "BROWSER_SNAPSHOT_REF_STALE" => ErrorCode::Conflict,
        _ => ErrorCode::InternalError,
    };
    to_json(AppResult::<serde_json::Value>::fail(
        code,
        error.message.clone(),
        Some(json!({ "code": error.code })),
    ))
}

fn dispatch_channel_operation(
    args: Value,
    state: &AppState,
    operation: fn(
        &crate::application::station_runtime::client::StationClient,
        app_channels::EncodedChannelRequestInput,
        &str,
    ) -> AppResult<Vec<u8>>,
) -> Value {
    let input = match parse_args::<app_channels::EncodedChannelRequestInput>(args) {
        Ok(input) => input,
        Err(error) => return error,
    };
    let token = match http_gateway_bearer_token(state) {
        Some(token) => token,
        None => {
            return to_json(AppResult::<Vec<u8>>::fail(
                ErrorCode::Unauthorized,
                "authentication required",
                None,
            ))
        }
    };
    to_json(operation(state.station.client(), input, &token))
}

fn http_gateway_admin_context(state: &AppState) -> Option<crate::domain::admin::AccessContext> {
    let session = gateway_session(state)?;
    Some(crate::domain::admin::AccessContext {
        actor_ptid: Some(session.actor.ptid),
        token: Some(session.jwt),
    })
}

fn http_gateway_applet_context(state: &AppState) -> Option<crate::domain::applets::AccessContext> {
    let session = gateway_session(state)?;
    Some(crate::domain::applets::AccessContext {
        actor_ptid: Some(session.actor.ptid),
        token: session.jwt,
    })
}

/// Resolve the application data directory for applet-store cache/materialize
/// operations, falling back to the current directory when unconfigured.
fn http_gateway_data_dir(state: &AppState) -> std::path::PathBuf {
    state
        .storage
        .dirs
        .get(&crate::infrastructure::storage::StorageKind::Data)
        .cloned()
        .unwrap_or_else(|| std::path::PathBuf::from("."))
}

// -------------------------------------------------------------------------
// Station HTTP helpers — delegates to station_client infrastructure
// -------------------------------------------------------------------------

fn station_request_json(
    station_client: &StationClient,
    method: Method,
    path: &str,
    token: &str,
    query: Option<&[(&str, String)]>,
    body: Option<Value>,
) -> Result<Value, Value> {
    station_client
        .request_json(method, path, token, query, body)
        .map_err(|e| {
            to_json(e.into_app_result::<StubPayload>(format!("station request to {} failed", path)))
        })
}

fn frontend_telemetry_upload_with_token(
    station_client: &StationClient,
    token: &str,
    args: Value,
) -> Value {
    let events = args.get("events").and_then(|value| value.as_array());
    let event_count = match events {
        Some(items) if !items.is_empty() => items.len(),
        _ => {
            return to_json(AppResult::<StubPayload>::fail(
                ErrorCode::InvalidArgument,
                "events must not be empty",
                None,
            ));
        }
    };
    if event_count > MAX_FRONTEND_TELEMETRY_BATCH_EVENTS {
        return to_json(AppResult::<StubPayload>::fail(
            ErrorCode::InvalidArgument,
            "events batch exceeds 500",
            None,
        ));
    }
    match station_request_json(
        station_client,
        Method::POST,
        "/telemetry/frontend/events/batch",
        token,
        None,
        Some(args),
    ) {
        Ok(data) => to_json(to_stub("frontend_telemetry_upload", data)),
        Err(e) => e,
    }
}

fn frontend_telemetry_query_with_token(
    station_client: &StationClient,
    token: &str,
    args: Value,
) -> Value {
    match station_request_json(
        station_client,
        Method::POST,
        "/telemetry/frontend/events/query",
        token,
        None,
        Some(args),
    ) {
        Ok(data) => to_json(to_stub("frontend_telemetry_query", data)),
        Err(error) => error,
    }
}

fn frontend_telemetry_rollup_query_with_token(
    station_client: &StationClient,
    token: &str,
    args: Value,
) -> Value {
    match station_request_json(
        station_client,
        Method::POST,
        "/telemetry/frontend/rollups/query",
        token,
        None,
        Some(args),
    ) {
        Ok(data) => to_json(to_stub("frontend_telemetry_rollup_query", data)),
        Err(error) => error,
    }
}

fn to_stub(command: &str, data: Value) -> AppResult<StubPayload> {
    AppResult::success(StubPayload {
        command: command.to_string(),
        status: data.to_string(),
    })
}

fn notification_preferences_snapshot_json(
    snapshot: &model::notification::NotificationPreferencesSnapshot,
) -> Value {
    json!({
        "preferences": snapshot.preferences.iter().map(|preference| json!({
            "actorPtid": preference.actor_ptid,
            "category": preference.category,
            "enabled": preference.enabled,
            "pushEnabled": preference.push_enabled,
            "soundEnabled": preference.sound_enabled,
            "type": preference.r#type,
        })).collect::<Vec<_>>(),
        "notificationPreferencesRevision": snapshot.notification_preferences_revision,
    })
}

fn station_list_payload(
    entries: Vec<crate::infrastructure::station_registry::StationEntry>,
    active_station_peer_id: Option<String>,
    binding: crate::application::station_binding::StationBindingState,
) -> Value {
    json!({
        "entries": entries,
        "active_station_peer_id": active_station_peer_id,
        "binding": binding,
    })
}

fn friend_request_projection(request: &model::social::SocialFriendRequest) -> Value {
    json!({
        "request_id": request.request_id.as_str(),
        "sender_ptid": request
            .sender
            .as_ref()
            .map(|actor| actor.ptid.as_str())
            .unwrap_or_default(),
        "receiver_ptid": request
            .receiver
            .as_ref()
            .map(|actor| actor.ptid.as_str())
            .unwrap_or_default(),
        "state": request.state,
        "federation_id": request.federation_id.as_str(),
        "sender_home_station_peer_id":
            request.sender_home_station_peer_id.as_str(),
        "receiver_home_station_peer_id":
            request.receiver_home_station_peer_id.as_str(),
    })
}

fn relationship_projection(relationship: &model::social::Relationship) -> Value {
    json!({
        "target_actor_ptid": relationship.target_actor_ptid.as_str(),
        "following": relationship.following,
        "followed_by": relationship.followed_by,
    })
}

fn extract_latest_ulid(payload: &Value) -> Option<String> {
    payload
        .get("messages")?
        .as_array()?
        .iter()
        .find_map(|item| {
            item.get("ulid")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
        })
}

fn filter_incremental_messages(
    payload: &Value,
    cursor: Option<&str>,
) -> (Value, usize, Option<String>) {
    let mut filtered = payload.clone();
    let mut count = 0usize;
    let mut latest: Option<String> = None;
    if let Some(messages) = payload.get("messages").and_then(|v| v.as_array()) {
        let mut out = Vec::new();
        for item in messages {
            let ulid = item
                .get("ulid")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string();
            if ulid.is_empty() {
                continue;
            }
            let keep = match cursor {
                Some(c) if !c.trim().is_empty() => ulid.as_str() > c,
                _ => true,
            };
            if keep {
                count += 1;
                if latest
                    .as_ref()
                    .map(|v| ulid.as_str() > v.as_str())
                    .unwrap_or(true)
                {
                    latest = Some(ulid.clone());
                }
                out.push(item.clone());
            }
        }
        if let Some(obj) = filtered.as_object_mut() {
            obj.insert("messages".to_string(), Value::Array(out));
        }
    }
    (filtered, count, latest)
}

// -------------------------------------------------------------------------
// Command dispatch - maps cmd string to application-layer calls
// -------------------------------------------------------------------------

fn dispatch_evaluation(
    args: Value,
    state: &AppState,
    operation: app_evaluation::EvaluationOperation,
) -> Value {
    let input = match parse_args::<app_evaluation::EncodedRequestInput>(args) {
        Ok(input) => input,
        Err(error) => return error,
    };
    let token = match http_gateway_bearer_token(state) {
        Some(token) => token,
        None => return to_json(unauthorized_error()),
    };
    to_json(app_evaluation::forward(
        state.station.client(),
        input,
        &token,
        operation,
    ))
}

// Headless gateway inputs for device-held terminal sessions. Snake_case so
// the acceptance harness speaks the same wire shape as the Station proxies;
// the Tauri webview layer keeps its camelCase inputs.
#[derive(Debug, serde::Deserialize)]
struct GwTerminalCreateInput {
    command: String,
    #[serde(default)]
    args: Vec<String>,
    cwd: Option<String>,
    workspace_root: String,
    #[serde(default)]
    allowed_roots: Vec<String>,
    cols: Option<u16>,
    rows: Option<u16>,
}

#[derive(Debug, serde::Deserialize)]
struct GwTerminalWriteInput {
    session_id: String,
    data_b64: String,
}

#[derive(Debug, serde::Deserialize)]
struct GwTerminalResizeInput {
    session_id: String,
    cols: u16,
    rows: u16,
}

#[derive(Debug, serde::Deserialize)]
struct GwTerminalSessionInput {
    session_id: String,
}

#[derive(Debug, serde::Deserialize)]
struct GwTerminalReadInput {
    session_id: String,
    #[serde(default)]
    cursor: u64,
}

#[derive(Debug, serde::Deserialize)]
struct GwTerminalWorkspaceInput {
    device_id: String,
}

// ── Headless browser bridge inputs (TW-D6) ──────────────────────────────
#[derive(Debug, serde::Deserialize)]
struct GwBrowserSessionInput {
    session_id: String,
}

#[derive(Debug, serde::Deserialize)]
struct GwBrowserTabOpenInput {
    session_id: String,
    url: String,
}

#[derive(Debug, serde::Deserialize)]
struct GwBrowserNavigateInput {
    session_id: String,
    tab_id: String,
    url: String,
    #[serde(default)]
    expected_lease_version: u64,
}

#[derive(Debug, serde::Deserialize)]
struct GwBrowserTabRefInput {
    session_id: String,
    tab_id: String,
}

#[derive(Debug, serde::Deserialize)]
struct GwBrowserElementInput {
    session_id: String,
    tab_id: String,
    element_ref: String,
    #[serde(default)]
    expected_lease_version: u64,
}

#[derive(Debug, serde::Deserialize)]
struct GwBrowserFillInput {
    session_id: String,
    tab_id: String,
    element_ref: String,
    value: String,
    #[serde(default)]
    expected_lease_version: u64,
}

#[derive(Debug, serde::Deserialize)]
struct GwBrowserStationCreateInput {
    session_id: String,
    conversation_id: String,
    #[serde(default)]
    turn_id: String,
    device_id: String,
    engine: String,
}

#[derive(Debug, serde::Deserialize)]
struct GwBrowserTabInput {
    tab_id: String,
    generation: u64,
    url: String,
    title: String,
}

#[derive(Debug, serde::Deserialize)]
struct GwBrowserStationUpdateInput {
    session_id: String,
    status: i32,
    lease: i32,
    #[serde(default)]
    tabs: Vec<GwBrowserTabInput>,
    #[serde(default)]
    expected_lease_version: u64,
}

#[derive(Debug, serde::Deserialize)]
struct GwBrowserStationListInput {
    conversation_id: String,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct GwRecoveryRestoreInput {
    recovery_phrase: String,
}

#[derive(Debug, serde::Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct GwRecoveryCreateInput {
    recovery_phrase: Option<String>,
    retry_revision_id: Option<String>,
}

/// Gateway commands that touch the actor recovery archive. In addition to the
/// bound gateway session, browser-origin requests must come from loopback or
/// the Tauri/dev-server origin; non-browser clients (Node mjs injection) send
/// no Origin header and are allowed.
const RECOVERY_GATEWAY_COMMANDS: &[&str] = &[
    "recovery_status",
    "recovery_restore_latest",
    "recovery_generate_phrase",
    "recovery_create_revision",
];

/// Dispatch a command by name, returning the result as a JSON Value.
///
/// This function mirrors the full invoke_handler list from main.rs,
/// calling the same application-layer functions that tauri_commands use.
fn dispatch(cmd: &str, args: Value, state: &AppState, runtime: &GatewayRuntime) -> Value {
    match cmd {
        // =================================================================
        // Meta
        // =================================================================
        "meta_contract_version" => to_json(AppResult::success(StubPayload {
            command: "meta_contract_version".to_string(),
            status: json!({"version": CONTRACT_VERSION}).to_string(),
        })),

        "crypto_ratchet_telemetry_snapshot" => {
            let snap = crate::domain::crypto::telemetry::snapshot();
            to_json(to_stub(
                "crypto_ratchet_telemetry_snapshot",
                json!({
                    "dr_decrypts": snap.dr_decrypts,
                    "since_unix_ms": snap.since_unix_ms,
                }),
            ))
        }
        "key_exchange_upload_bundle" => {
            let input = match parse_args::<KeyExchangeUploadInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            let actor_ptid = match actor_ptid_from_state(state) {
                Some(id) if !id.trim().is_empty() => id,
                Some(_) | None => {
                    return to_json(AppResult::<StubPayload>::fail(
                        ErrorCode::Unauthorized,
                        "authentication required",
                        None,
                    ));
                }
            };
            let device_id = match device_install::get_or_create_device_id() {
                Ok(id) => id,
                Err(e) => {
                    return to_json(AppResult::<StubPayload>::fail(
                        ErrorCode::InternalError,
                        format!("device_id: {e}"),
                        None,
                    ));
                }
            };
            if input.opk_ids.len() != input.opk_pubs.len() {
                return to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::InvalidArgument,
                    "opk_ids and opk_pubs must have the same length",
                    None,
                ));
            }
            let req = model::key_exchange::UploadDirectKeyBundleRequest {
                device: Some(actor_device_ref(actor_ptid, device_id)),
                identity_key_public: input.ik_pub,
                signed_pre_key_id: input.spk_id,
                signed_pre_key_public: input.spk_pub,
                signed_pre_key_signature: input.spk_sig,
                one_time_pre_keys: input
                    .opk_ids
                    .into_iter()
                    .zip(input.opk_pubs)
                    .map(
                        |(key_id, public_key)| model::key_exchange::DirectOneTimePreKey {
                            key_id,
                            public_key,
                        },
                    )
                    .collect(),
                supported_wire_versions: vec![messaging_core::crypto::double_ratchet::WIRE_VERSION],
            };
            match state.station.client().request_proto::<
                model::key_exchange::UploadDirectKeyBundleRequest,
                model::key_exchange::UploadDirectKeyBundleResponse,
            >(
                Method::POST,
                "/key-exchange/keys/bundle",
                &token,
                None,
                Some(&req),
            ) {
                Ok(_r) => to_json(to_stub("key_exchange_upload_bundle", json!({}))),
                Err(e) => to_json(e.into_app_result::<StubPayload>("Station request failed")),
            }
        }
        "key_exchange_fetch_bundle" => {
            let input = match parse_args::<KeyExchangeFetchInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let (_, actor_ptid, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            if input.ptid.trim().is_empty() {
                return to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::InvalidArgument,
                    "ptid is required",
                    None,
                ));
            }
            let device_id = match device_install::get_or_create_device_id() {
                Ok(device_id) => device_id,
                Err(error) => {
                    return to_json(AppResult::<StubPayload>::fail(
                        ErrorCode::InternalError,
                        format!("device_id: {error}"),
                        None,
                    ));
                }
            };
            let req = model::key_exchange::FetchDirectKeyBundlesRequest {
                actor: Some(actor_ref(input.ptid)),
                target_device_id: input.device_id.unwrap_or_default(),
                home_station_peer_id: input.home_station_peer_id.unwrap_or_default(),
                request_id: Ulid::new().to_string(),
                requester: Some(actor_device_ref(actor_ptid, device_id.clone())),
            };
            match state.station.client().request_proto_for_device::<
                model::key_exchange::FetchDirectKeyBundlesRequest,
                model::key_exchange::FetchDirectKeyBundlesResponse,
            >(
                Method::POST,
                "/key-exchange/keys/bundle/fetch",
                &token,
                None,
                Some(&req),
                &device_id,
            ) {
                Ok(r) => {
                    let mut bundles_json = Vec::with_capacity(r.bundles.len());
                    for bundle in &r.bundles {
                        let device = match bundle.device.as_ref() {
                            Some(device) => device,
                            None => {
                                return to_json(AppResult::<StubPayload>::fail(
                                    ErrorCode::InternalError,
                                    "Station returned a key bundle without a device",
                                    None,
                                ));
                            }
                        };
                        let ptid = match actor_device_ptid(device) {
                            Ok(ptid) => ptid,
                            Err(error) => {
                                return to_json(AppResult::<StubPayload>::fail(
                                    ErrorCode::InternalError,
                                    error,
                                    None,
                                ));
                            }
                        };
                        bundles_json.push(json!({
                            "ptid": ptid,
                            "device_id": device.device_id,
                            "ik_pub": bundle.identity_key_public,
                            "fingerprint": wire::identity_fingerprint_hex(&bundle.identity_key_public),
                            "spk_id": bundle.signed_pre_key_id,
                            "spk_pub": bundle.signed_pre_key_public,
                            "spk_sig": bundle.signed_pre_key_signature,
                            "opks": bundle.one_time_pre_keys.iter().map(|key| key.public_key.clone()).collect::<Vec<_>>(),
                            "opk_ids": bundle.one_time_pre_keys.iter().map(|key| key.key_id).collect::<Vec<_>>(),
                            "published_at_unix_ms": bundle.published_at_unix_ms,
                            "supported_versions": bundle.supported_wire_versions,
                        }));
                    }
                    to_json(to_stub(
                        "key_exchange_fetch_bundle",
                        json!({ "bundles": bundles_json }),
                    ))
                }
                Err(e) => to_json(e.into_app_result::<StubPayload>("Station request failed")),
            }
        }
        "signaling_envelope_seal" => {
            let input = match parse_args::<SignalingEnvelopeSealInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            if input.session_ulid.trim().is_empty() || input.kind.trim().is_empty() {
                return to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::InvalidArgument,
                    "session_ulid and kind are required",
                    None,
                ));
            }
            let (self_priv, self_pub) = match local_identity_x25519_from_state(state) {
                Ok(v) => v,
                Err(e) => return to_json(e),
            };
            let peer_pub = match peer_x25519_pub_from_ed25519("peer_ik_pub", &input.peer_ik_pub) {
                Ok(v) => v,
                Err(e) => return to_json(e),
            };
            let sealed = match crypto::signaling_envelope::seal(
                &self_priv,
                &self_pub,
                &peer_pub,
                input.session_ulid.as_str(),
                input.kind.as_str(),
                input.plaintext.as_bytes(),
            ) {
                Ok(b) => b,
                Err(reason) => {
                    return to_json(AppResult::<StubPayload>::fail(
                        ErrorCode::InternalError,
                        format!("Signaling envelope seal failed: {}", reason),
                        None,
                    ));
                }
            };
            to_json(to_stub(
                "signaling_envelope_seal",
                json!({ "payload_b64": B64.encode(&sealed) }),
            ))
        }
        "signaling_envelope_open" => {
            let input = match parse_args::<SignalingEnvelopeOpenInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            if input.session_ulid.trim().is_empty() || input.kind.trim().is_empty() {
                return to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::InvalidArgument,
                    "session_ulid and kind are required",
                    None,
                ));
            }
            let (self_priv, _self_pub) = match local_identity_x25519_from_state(state) {
                Ok(v) => v,
                Err(e) => return to_json(e),
            };
            let sender_pub =
                match peer_x25519_pub_from_ed25519("sender_ik_pub", &input.sender_ik_pub) {
                    Ok(v) => v,
                    Err(e) => return to_json(e),
                };
            let sealed = match B64.decode(input.payload_b64.trim()) {
                Ok(b) => b,
                Err(e) => {
                    return to_json(AppResult::<StubPayload>::fail(
                        ErrorCode::InvalidArgument,
                        format!("Invalid base64 for payload_b64: {}", e),
                        None,
                    ));
                }
            };
            let plaintext = match crypto::signaling_envelope::open(
                &self_priv,
                &sender_pub,
                input.session_ulid.as_str(),
                input.kind.as_str(),
                &sealed,
            ) {
                Ok(b) => b,
                Err(reason) => {
                    tracing::warn!(reason = %reason, "signaling_envelope_open: AEAD failed");
                    return to_json(AppResult::<StubPayload>::fail(
                        ErrorCode::InternalError,
                        "Signaling envelope failed to authenticate",
                        None,
                    ));
                }
            };
            let text = match String::from_utf8(plaintext) {
                Ok(s) => s,
                Err(e) => {
                    return to_json(AppResult::<StubPayload>::fail(
                        ErrorCode::InternalError,
                        format!("Decrypted signaling plaintext is not valid UTF-8: {}", e),
                        None,
                    ));
                }
            };
            to_json(to_stub(
                "signaling_envelope_open",
                json!({ "plaintext": text }),
            ))
        }
        // =================================================================
        // Frontend log (fire-and-forget, always succeeds)
        // =================================================================
        "frontend_log" => {
            if let Ok(input) = parse_args::<FrontendLogInput>(args) {
                let data_str = input.data.as_deref().unwrap_or("");
                match input.level.as_str() {
                    "error" => {
                        tracing::error!(tag = %input.tag, data = %data_str, "[frontend] {}", input.message)
                    }
                    "warn" => {
                        tracing::warn!(tag = %input.tag, data = %data_str, "[frontend] {}", input.message)
                    }
                    "debug" => {
                        tracing::debug!(tag = %input.tag, data = %data_str, "[frontend] {}", input.message)
                    }
                    _ => {
                        tracing::info!(tag = %input.tag, data = %data_str, "[frontend] {}", input.message)
                    }
                }
            }
            json!(null)
        }

        // =================================================================
        // I18n (returns AppResult<I18nResources>, not StubPayload)
        // =================================================================
        "i18n_load_resources" => match state.i18n.load_resources() {
            Ok(resources) => to_json(AppResult::success(resources)),
            Err(e) => {
                tracing::error!(error = %e, "Failed to load i18n resources");
                to_json(
                    AppResult::<crate::infrastructure::i18n::I18nResources>::fail(
                        ErrorCode::InternalError,
                        format!("Failed to load i18n resources: {}", e),
                        None,
                    ),
                )
            }
        },

        // =================================================================
        // Moments / Human social (proto-based)
        // =================================================================
        "social_create_moment" => {
            let input = match parse_args::<SocialCreateMomentInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            if input.payload.is_empty() {
                return to_json(AppResult::<Vec<u8>>::fail(
                    ErrorCode::InvalidArgument,
                    "payload (CreatePostRequest bytes) is required",
                    None,
                ));
            }
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            let req = match model::social::CreatePostRequest::decode(input.payload.as_slice()) {
                Ok(r) => r,
                Err(e) => {
                    return to_json(AppResult::<Vec<u8>>::fail(
                        ErrorCode::InvalidArgument,
                        format!("decode CreatePostRequest: {}", e),
                        None,
                    ));
                }
            };
            let resp = match state.station.client().request_proto::<
                model::social::CreatePostRequest,
                model::social::CreatePostResponse,
            >(
                Method::POST,
                "/api/v1/social/moments",
                &token,
                None,
                Some(&req),
            ) {
                Ok(r) => r,
                Err(e) => return to_json(e.into_app_result::<Vec<u8>>("create moment failed")),
            };
            to_json(AppResult::success(resp.encode_to_vec()))
        }
        "social_get_moment" => {
            let input = match parse_args::<SocialGetMomentInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let Some(path) = input.station_path() else {
                return to_json(AppResult::<Vec<u8>>::fail(
                    ErrorCode::InvalidArgument,
                    "invalid moment locator",
                    None,
                ));
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            let resp = match state
                .station
                .client()
                .request_proto::<(), model::social::GetMomentResourceResponse>(
                    Method::GET,
                    &path,
                    &token,
                    None,
                    None::<&()>,
                ) {
                Ok(r) => r,
                Err(e) => return to_json(e.into_app_result::<Vec<u8>>("get moment failed")),
            };
            to_json(AppResult::success(resp.encode_to_vec()))
        }
        "social_delete_moment" => {
            let input = match parse_args::<SocialDeleteMomentInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            if input.id.trim().is_empty() {
                return to_json(AppResult::<Vec<u8>>::fail(
                    ErrorCode::InvalidArgument,
                    "id is required",
                    None,
                ));
            }
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            let path = format!("/api/v1/social/moments/{}", input.id);
            let resp = match state
                .station
                .client()
                .request_proto::<(), model::social::DeletePostResponse>(
                    Method::DELETE,
                    &path,
                    &token,
                    None,
                    None::<&()>,
                ) {
                Ok(r) => r,
                Err(e) => return to_json(e.into_app_result::<Vec<u8>>("delete moment failed")),
            };
            to_json(AppResult::success(resp.encode_to_vec()))
        }
        "social_get_timeline" => {
            let input = match parse_args::<SocialGetTimelineInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            let mut query: Vec<(&str, String)> = vec![("type", input.r#type)];
            if let Some(cursor) = input.cursor.filter(|v| !v.is_empty()) {
                query.push(("cursor", cursor));
            }
            if let Some(limit) = input.limit {
                query.push(("limit", limit.to_string()));
            }
            if let Some(sort) = input.sort.filter(|v| !v.is_empty()) {
                query.push(("sort", sort));
            }
            let resp = match state
                .station
                .client()
                .request_proto::<(), model::social::GetTimelineResponse>(
                    Method::GET,
                    "/api/v1/social/timeline",
                    &token,
                    Some(&query),
                    None::<&()>,
                ) {
                Ok(r) => r,
                Err(e) => return to_json(e.into_app_result::<Vec<u8>>("get timeline failed")),
            };
            to_json(AppResult::success(resp.encode_to_vec()))
        }
        "social_sync_moments_projection" => {
            let input = match parse_args::<SocialSyncMomentsProjectionInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            let req = model::social::SyncMomentsProjectionRequest {
                home_cursor: input.home_cursor.unwrap_or_default(),
                public_cursor: input.public_cursor.unwrap_or_default(),
                limit: input.limit.unwrap_or(20),
                public_sort: input.public_sort.unwrap_or(0),
                reason: input.reason.unwrap_or_default(),
            };
            let resp = match state.station.client().request_proto::<
                model::social::SyncMomentsProjectionRequest,
                model::social::SyncMomentsProjectionResponse,
            >(
                Method::POST,
                "/api/v1/social/moments/sync",
                &token,
                None,
                Some(&req),
            ) {
                Ok(r) => r,
                Err(e) => {
                    return to_json(e.into_app_result::<Vec<u8>>("sync moments projection failed"));
                }
            };
            to_json(AppResult::success(resp.encode_to_vec()))
        }
        "social_list_by_author" => {
            let input = match parse_args::<SocialListByAuthorInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            if input.author_ptid.trim().is_empty() {
                return to_json(AppResult::<Vec<u8>>::fail(
                    ErrorCode::InvalidArgument,
                    "author_ptid is required",
                    None,
                ));
            }
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            let mut query: Vec<(&str, String)> = Vec::new();
            if let Some(cursor) = input.cursor.filter(|v| !v.is_empty()) {
                query.push(("cursor", cursor));
            }
            if let Some(limit) = input.limit {
                query.push(("limit", limit.to_string()));
            }
            let path = format!("/api/v1/social/users/{}/posts", input.author_ptid);
            let resp = match state
                .station
                .client()
                .request_proto::<(), model::social::ListPostsResponse>(
                    Method::GET,
                    &path,
                    &token,
                    Some(&query),
                    None::<&()>,
                ) {
                Ok(r) => r,
                Err(e) => return to_json(e.into_app_result::<Vec<u8>>("list by author failed")),
            };
            to_json(AppResult::success(resp.encode_to_vec()))
        }
        "social_circle_list_mine" => {
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            let input = match parse_args::<Option<SocialCircleListInput>>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let mut query = Vec::new();
            if let Some(input) = input {
                if let Some(cursor) = input.cursor {
                    query.push(("cursor", cursor));
                }
                if let Some(limit) = input.limit {
                    query.push(("limit", limit.to_string()));
                }
            }
            let resp = match state
                .station
                .client()
                .request_proto::<(), model::social::ListMyCirclesResponse>(
                    Method::GET,
                    "/api/v1/social/circles",
                    &token,
                    Some(&query),
                    None::<&()>,
                ) {
                Ok(r) => r,
                Err(e) => return to_json(e.into_app_result::<Vec<u8>>("list circles failed")),
            };
            to_json(AppResult::success(resp.encode_to_vec()))
        }
        "social_circle_list_members" => {
            let input = match parse_args::<SocialCircleListMembersInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let circle_id = match input.circle_id.parse::<u64>() {
                Ok(value) if value > 0 && value.to_string() == input.circle_id => value,
                _ => return to_json(AppResult::<Vec<u8>>::fail(
                    ErrorCode::InvalidArgument, "circle_id must be canonical uint64", None,
                )),
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            let mut query = Vec::new();
            if let Some(cursor) = input.cursor {
                query.push(("cursor", cursor));
            }
            if let Some(limit) = input.limit {
                query.push(("limit", limit.to_string()));
            }
            let path = format!("/api/v1/social/circles/{circle_id}/members");
            let response = match state.station.client()
                .request_proto::<(), model::social::ListCircleMembersResponse>(
                    Method::GET, &path, &token, Some(&query), None::<&()>,
                ) {
                Ok(response) => response,
                Err(error) => return to_json(error.into_app_result::<Vec<u8>>("list circle members failed")),
            };
            to_json(AppResult::success(response.encode_to_vec()))
        }
        "social_get_my_stats" => {
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            let resp = match state
                .station
                .client()
                .request_proto::<(), model::social::GetMyMomentsStatsResponse>(
                    Method::GET,
                    "/api/v1/social/me/stats",
                    &token,
                    None,
                    None::<&()>,
                ) {
                Ok(r) => r,
                Err(e) => return to_json(e.into_app_result::<Vec<u8>>("get my stats failed")),
            };
            to_json(AppResult::success(resp.encode_to_vec()))
        }
        "social_react" => {
            let input = match parse_args::<SocialReactInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            if input.post_id.trim().is_empty() {
                return to_json(AppResult::<Vec<u8>>::fail(
                    ErrorCode::InvalidArgument,
                    "post_id is required",
                    None,
                ));
            }
            if input.kind == 0 {
                return to_json(AppResult::<Vec<u8>>::fail(
                    ErrorCode::InvalidArgument,
                    "reaction kind is required (REACTION_UNSPECIFIED rejected)",
                    None,
                ));
            }
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            let req = model::social::ReactToPostRequest {
                post_id: input.post_id.clone(),
                comment_id: String::new(),
                kind: input.kind,
                command_id: String::new(),
                actor_signing_key_id: String::new(),
                actor_device_signature: Vec::new(),
            };
            let path = format!("/api/v1/social/posts/{}/react", input.post_id);
            let resp = match state.station.client().request_proto::<
                model::social::ReactToPostRequest,
                model::social::ReactToPostResponse,
            >(Method::POST, &path, &token, None, Some(&req))
            {
                Ok(r) => r,
                Err(e) => return to_json(e.into_app_result::<Vec<u8>>("react failed")),
            };
            to_json(AppResult::success(resp.encode_to_vec()))
        }
        "social_unreact" => {
            let input = match parse_args::<SocialUnreactInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            if input.post_id.trim().is_empty() {
                return to_json(AppResult::<Vec<u8>>::fail(
                    ErrorCode::InvalidArgument,
                    "post_id is required",
                    None,
                ));
            }
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            let req = model::social::UnreactToPostRequest {
                post_id: input.post_id.clone(),
                comment_id: String::new(),
                kind: input.kind,
                command_id: String::new(),
                actor_signing_key_id: String::new(),
                actor_device_signature: Vec::new(),
            };
            let path = format!("/api/v1/social/posts/{}/unreact", input.post_id);
            let resp = match state.station.client().request_proto::<
                model::social::UnreactToPostRequest,
                model::social::UnreactToPostResponse,
            >(Method::POST, &path, &token, None, Some(&req))
            {
                Ok(r) => r,
                Err(e) => return to_json(e.into_app_result::<Vec<u8>>("unreact failed")),
            };
            to_json(AppResult::success(resp.encode_to_vec()))
        }
        "social_get_comments" => {
            let input = match parse_args::<SocialGetCommentsInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            if input.post_id.trim().is_empty() {
                return to_json(AppResult::<Vec<u8>>::fail(
                    ErrorCode::InvalidArgument,
                    "post_id is required",
                    None,
                ));
            }
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            if input.cursor.as_ref().is_some_and(|value| !value.is_empty())
                && input
                    .anchor_comment_id
                    .as_ref()
                    .is_some_and(|value| !value.is_empty())
            {
                return to_json(AppResult::<Vec<u8>>::fail(
                    ErrorCode::InvalidArgument,
                    "comment cursor and anchor are mutually exclusive",
                    None,
                ));
            }
            let mut query: Vec<(&str, String)> = Vec::new();
            if let Some(cursor) = input.cursor.filter(|v| !v.is_empty()) {
                query.push(("cursor", cursor));
            }
            if let Some(limit) = input.limit {
                query.push(("limit", limit.to_string()));
            }
            if let Some(anchor) = input.anchor_comment_id.filter(|value| !value.is_empty()) {
                query.push(("anchor_comment_id", anchor));
            }
            let path = format!("/api/v1/social/moments/{}/comments", input.post_id);
            let resp = match state
                .station
                .client()
                .request_proto::<(), model::social::ListMomentCommentsResponse>(
                    Method::GET,
                    &path,
                    &token,
                    Some(&query),
                    None::<&()>,
                ) {
                Ok(r) => r,
                Err(e) => return to_json(e.into_app_result::<Vec<u8>>("get comments failed")),
            };
            to_json(AppResult::success(resp.encode_to_vec()))
        }
        "social_create_comment" => {
            let input = match parse_args::<SocialCreateCommentInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            if input.post_id.trim().is_empty() {
                return to_json(AppResult::<Vec<u8>>::fail(
                    ErrorCode::InvalidArgument,
                    "post_id is required",
                    None,
                ));
            }
            if input.content.trim().is_empty() {
                return to_json(AppResult::<Vec<u8>>::fail(
                    ErrorCode::InvalidArgument,
                    "content is required",
                    None,
                ));
            }
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            let req = model::social::CreateCommentRequest {
                post_id: input.post_id.clone(),
                content: input.content,
                reply_to_comment_id: input.reply_to_comment_id.unwrap_or_default(),
                typed_mentions: input
                    .typed_mentions
                    .into_iter()
                    .map(|mention| model::social::Mention {
                        actor_ptid: mention.actor_ptid,
                        offset: mention.offset,
                        length: mention.length,
                        display: mention.display,
                    })
                    .collect(),
            };
            let path = format!("/api/v1/social/moments/{}/comments", input.post_id);
            let resp = match state.station.client().request_proto::<
                model::social::CreateCommentRequest,
                model::social::CreateCommentResponse,
            >(Method::POST, &path, &token, None, Some(&req))
            {
                Ok(r) => r,
                Err(e) => return to_json(e.into_app_result::<Vec<u8>>("create comment failed")),
            };
            to_json(AppResult::success(resp.encode_to_vec()))
        }
        "social_delete_comment" => {
            let input = match parse_args::<SocialDeleteCommentInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            if input.comment_id.trim().is_empty() {
                return to_json(AppResult::<Vec<u8>>::fail(
                    ErrorCode::InvalidArgument,
                    "comment_id is required",
                    None,
                ));
            }
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            let path = format!("/api/v1/social/comments/{}", input.comment_id);
            let resp = match state
                .station
                .client()
                .request_proto::<(), model::social::DeleteCommentResponse>(
                    Method::DELETE,
                    &path,
                    &token,
                    None,
                    None::<&()>,
                ) {
                Ok(r) => r,
                Err(e) => {
                    return to_json(e.into_app_result::<Vec<u8>>("delete comment failed"));
                }
            };
            to_json(AppResult::success(resp.encode_to_vec()))
        }
        "social_station_moderation_upsert" => {
            let input = match parse_args::<SocialStationModerationUpsertInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            if input.station_domain.trim().is_empty()
                && input
                    .station_peer_id
                    .as_deref()
                    .unwrap_or_default()
                    .trim()
                    .is_empty()
            {
                return to_json(AppResult::<Vec<u8>>::fail(
                    ErrorCode::InvalidArgument,
                    "station_domain or station_peer_id is required",
                    None,
                ));
            }
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            let req = model::social::UpsertStationModerationPolicyRequest {
                policy: Some(model::social::StationModerationPolicy {
                    station_domain: input.station_domain,
                    station_peer_id: input.station_peer_id.unwrap_or_default(),
                    kind: input.kind.unwrap_or(1),
                    reason: input.reason.unwrap_or_default(),
                    ..Default::default()
                }),
            };
            let resp = match state.station.client().request_proto::<
                model::social::UpsertStationModerationPolicyRequest,
                model::social::UpsertStationModerationPolicyResponse,
            >(
                Method::POST,
                "/api/v1/social/moderation/stations",
                &token,
                None,
                Some(&req),
            ) {
                Ok(r) => r,
                Err(e) => {
                    return to_json(
                        e.into_app_result::<Vec<u8>>("upsert station moderation failed"),
                    );
                }
            };
            to_json(AppResult::success(resp.encode_to_vec()))
        }
        "social_station_moderation_list" => {
            let input = match parse_args::<SocialStationModerationListInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            let mut query: Vec<(&str, String)> = Vec::new();
            if let Some(kind) = input.kind {
                query.push(("kind", kind.to_string()));
            }
            if let Some(cursor) = input.cursor.filter(|v| !v.is_empty()) {
                query.push(("cursor", cursor));
            }
            if let Some(limit) = input.limit {
                query.push(("limit", limit.to_string()));
            }
            let resp = match state
                .station
                .client()
                .request_proto::<(), model::social::ListStationModerationPoliciesResponse>(
                Method::GET,
                "/api/v1/social/moderation/stations",
                &token,
                Some(&query),
                None::<&()>,
            ) {
                Ok(r) => r,
                Err(e) => {
                    return to_json(
                        e.into_app_result::<Vec<u8>>("list station moderation policies failed"),
                    );
                }
            };
            to_json(AppResult::success(resp.encode_to_vec()))
        }
        "social_station_moderation_delete" => {
            let input = match parse_args::<SocialStationModerationDeleteInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let station_domain = input.station_domain.unwrap_or_default();
            let station_peer_id = input.station_peer_id.unwrap_or_default();
            if station_domain.trim().is_empty() && station_peer_id.trim().is_empty() {
                return to_json(AppResult::<Vec<u8>>::fail(
                    ErrorCode::InvalidArgument,
                    "station_domain or station_peer_id is required",
                    None,
                ));
            }
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            let query = vec![
                ("station_domain", station_domain),
                ("station_peer_id", station_peer_id),
                ("kind", input.kind.unwrap_or(1).to_string()),
            ];
            let resp = match state
                .station
                .client()
                .request_proto::<(), model::social::DeleteStationModerationPolicyResponse>(
                Method::DELETE,
                "/api/v1/social/moderation/stations",
                &token,
                Some(&query),
                None::<&()>,
            ) {
                Ok(r) => r,
                Err(e) => {
                    return to_json(
                        e.into_app_result::<Vec<u8>>("delete station moderation failed"),
                    );
                }
            };
            to_json(AppResult::success(resp.encode_to_vec()))
        }

        // =================================================================
        // OSS (state-dependent)
        // =================================================================
        "oss_upload_agent_attachment_bytes" => {
            dispatch_oss_upload_agent_attachment_bytes(args, state)
        }
        "oss_resolve_url" => {
            let input = match parse_args::<OssResolveUrlInput>(args) {
                Ok(value) => value,
                Err(error) => return error,
            };
            let (_, actor_ptid, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            to_json(app_oss::oss_resolve_url(
                state.station.resources(),
                &input.uri,
                &token,
                &actor_ptid,
            ))
        }
        "oss_list_my_files" => {
            let input = match parse_args::<OssListMyFilesInput>(args) {
                Ok(value) => value,
                Err(error) => return error,
            };
            let token = match token_from_state(state) {
                Ok(token) => token,
                Err(error) => return error,
            };
            let query = app_oss::ListMyFilesQuery {
                bucket: input.bucket,
                visibility: input.visibility,
                mime: input.mime,
                include_deleted: input.include_deleted,
                page: input.page,
                page_size: input.page_size,
            };
            to_json(app_oss::oss_list_my_files(
                state.station.client(),
                &token,
                &query,
            ))
        }
        "oss_delete_file" => {
            let input = match parse_args::<OssKeyInput>(args) {
                Ok(value) => value,
                Err(error) => return error,
            };
            let token = match token_from_state(state) {
                Ok(token) => token,
                Err(error) => return error,
            };
            to_json(app_oss::oss_delete_file(
                state.station.client(),
                &token,
                &input.key,
            ))
        }

        // =================================================================
        // Actor (state-dependent, proto-based)
        // =================================================================
        "actor_search_actors" => {
            let input = match parse_args::<ActorSearchUsersInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            let resp = match state
                .station
                .client()
                .request_proto::<(), model::actor::ActorList>(
                    Method::GET,
                    "/api/v1/social/users/search",
                    &token,
                    Some(&[("q", input.q.clone())]),
                    None::<&()>,
                ) {
                Ok(r) => r,
                Err(e) => {
                    return to_json(e.into_app_result::<StubPayload>("Station request failed"));
                }
            };
            let items: Vec<Value> = resp
                .items
                .iter()
                .map(|a| {
                    let actor_ptid = a
                        .r#ref
                        .as_ref()
                        .map(|actor_ref| actor_ref.ptid.as_str())
                        .unwrap_or_default();
                    json!({
                        "actorPtid": actor_ptid, "username": a.username,
                        "displayName": a.display_name, "email": a.email, "avatar": a.avatar,
                        "homeStationPeerId": a.home_station_peer_id,
                    })
                })
                .collect();
            to_json(to_stub(
                "actor_search_actors",
                json!({"items": items, "total": resp.total}),
            ))
        }

        "actor_get_my_profile" => {
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            let resp = match state
                .station
                .client()
                .request_proto::<(), model::actor::ActorProfile>(
                    Method::GET,
                    "/api/v1/social/users/me",
                    &token,
                    None,
                    None::<&()>,
                ) {
                Ok(r) => r,
                Err(e) => {
                    return to_json(e.into_app_result::<StubPayload>("Station request failed"));
                }
            };
            to_json(to_stub(
                "actor_get_my_profile",
                actor_profile_to_json(&resp),
            ))
        }

        // =================================================================
        // Auth (state-dependent)
        // =================================================================
        "access_start" => to_json(app_auth::access_start(&state.station)),
        "access_submit_invite_code" => {
            let input = match parse_args::<AccessSubmitInviteInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_auth::access_submit_invite_code(&state.station, input))
        }
        "access_decision" => {
            let input = match parse_args::<AccessDecisionInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_auth::access_decision(&state.station, input))
        }
        "access_cancel" => {
            let input = match parse_args::<AccessDecisionInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_auth::access_cancel(&state.station, input))
        }
        "access_submit_login" => {
            let mut input = match parse_args::<AccessSubmitLoginInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            if input.device_type.is_none() {
                input.device_type = Some(app_auth::DESKTOP_SESSION_CLASS.to_string());
            }
            bind_gateway_auth_result(
                state,
                app_auth::access_submit_login(&state.station, input, state),
            )
        }
        "auth_logout" => {
            let result = app_auth::auth_logout(state);
            state.sessions.unbind(HTTP_GATEWAY_SESSION_LABEL);
            to_json(result)
        }
        "auth_restore_session" => bind_gateway_auth_result(
            state,
            app_auth::auth_restore_session_for_device(
                state.station.client(),
                state,
                app_auth::DESKTOP_SESSION_CLASS,
            ),
        ),
        "auth_validate_token" => {
            let input = match parse_args::<AuthValidateTokenInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_auth::auth_validate_token(
                state.station.client(),
                input,
                state,
            ))
        }
        // Dev/acceptance-only actor recovery injection. The whole gateway
        // module is cfg-gated to debug/acceptance builds, and these arms only
        // work with a bound gateway session. Backup *creation* stays on the
        // window-backed Tauri command because Secure Content leases require
        // the webview supervisor.
        "recovery_status" => {
            let session = match gateway_recovery_session(state) {
                Ok(session) => session,
                Err(error) => return error,
            };
            let account_id = session.account_id.clone();
            let actor_ptid = session.actor_ptid.clone();
            let token = session.token.clone();
            let session_current = move || {
                gateway_session_matches(state, &account_id, &actor_ptid, &token)
            };
            to_json(
                crate::interface::tauri_commands::messaging_recovery::recovery_status_core(
                    state,
                    session,
                    session_current,
                    None,
                ),
            )
        }
        "recovery_restore_latest" => {
            let input = match parse_args::<GwRecoveryRestoreInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let session = match gateway_recovery_session(state) {
                Ok(session) => session,
                Err(error) => return error,
            };
            let account_id = session.account_id.clone();
            let actor_ptid = session.actor_ptid.clone();
            let token = session.token.clone();
            let session_current = move || {
                gateway_session_matches(state, &account_id, &actor_ptid, &token)
            };
            let result =
                crate::interface::tauri_commands::messaging_recovery::recovery_restore_latest_core(
                    state,
                    session,
                    session_current,
                    zeroize::Zeroizing::new(input.recovery_phrase),
                );
            to_json(result)
        }
        "recovery_generate_phrase" => {
            let actor_hint = std::env::var("PT_TEST_ACTOR").ok();
            let (session, _label) = match gateway_active_window_session(
                state,
                actor_hint.as_deref(),
            ) {
                Ok(value) => value,
                Err(error) => return error,
            };
            to_json(
                crate::interface::tauri_commands::messaging_recovery::recovery_generate_phrase_core(
                    state,
                    session,
                ),
            )
        }
        "recovery_create_revision" => {
            let input = match parse_args::<GwRecoveryCreateInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let actor_hint = std::env::var("PT_TEST_ACTOR").ok();
            let (session, label) = match gateway_active_window_session(
                state,
                actor_hint.as_deref(),
            ) {
                Ok(value) => value,
                Err(error) => return error,
            };
            let current_account = session.account_id.clone();
            let current_ptid = session.actor_ptid.clone();
            let current_token = session.token.clone();
            let current_label = label.clone();
            let session_current = move || {
                gateway_window_session_current(
                    state,
                    &current_account,
                    &current_ptid,
                    &current_token,
                    &current_label,
                )
            };
            to_json(
                crate::interface::tauri_commands::messaging_recovery::recovery_create_revision_core(
                    state,
                    crate::interface::tauri_commands::messaging_recovery::MessagingRecoveryCreateInput {
                        recovery_phrase: input.recovery_phrase,
                        retry_revision_id: input.retry_revision_id,
                    },
                    session,
                    &label,
                    session_current,
                ),
            )
        }
        "acceptance_current_session" => {
            let (account_id, actor_ptid, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let messaging_profile_matches = state
                .messaging_engines
                .profile_worker_token(&account_id)
                .map(|worker_token| worker_token.as_deref() == Some(token.as_str()))
                .unwrap_or(false);
            to_json(to_stub(
                "acceptance_current_session",
                json!({
                    "actor_ptid": actor_ptid,
                    "token_fingerprint": hex::encode(Sha256::digest(token.as_bytes())),
                    "account_id": account_id,
                    "messaging_profile_matches": messaging_profile_matches,
                }),
            ))
        }
        "acceptance_identity_transition_metrics" => {
            if args.get("reset").and_then(Value::as_bool).unwrap_or(false) {
                IDENTITY_TRANSITION_MAX_WAITERS.store(
                    IDENTITY_TRANSITION_WAITERS.load(Ordering::SeqCst),
                    Ordering::SeqCst,
                );
            }
            to_json(to_stub(
                "acceptance_identity_transition_metrics",
                json!({
                    "current_waiters": IDENTITY_TRANSITION_WAITERS.load(Ordering::SeqCst),
                    "max_waiters": IDENTITY_TRANSITION_MAX_WAITERS.load(Ordering::SeqCst),
                }),
            ))
        }
        "social_get_relationship" => {
            let input = match parse_args::<SocialGetRelationshipInput>(args) {
                Ok(input) => input,
                Err(error) => return error,
            };
            let token = match token_from_state(state) {
                Ok(token) => token,
                Err(error) => return error,
            };
            if input.target_actor_ptid.trim().is_empty() {
                return to_json(AppResult::<Vec<u8>>::fail(
                    ErrorCode::InvalidArgument,
                    "target_actor_ptid is required",
                    None,
                ));
            }
            let query = vec![("target_actor_ptid", input.target_actor_ptid)];
            let response = match state
                .station
                .client()
                .request_proto::<(), model::social::GetRelationshipResponse>(
                    Method::GET,
                    "/api/v1/social/relationships",
                    &token,
                    Some(&query),
                    None::<&()>,
                ) {
                Ok(response) => response,
                Err(error) => {
                    return to_json(error.into_app_result::<Vec<u8>>("get relationship failed"))
                }
            };
            to_json(AppResult::success(response.encode_to_vec()))
        }
        "acceptance_friend_request_context" => {
            let token = match token_from_state(state) {
                Ok(token) => token,
                Err(error) => return error,
            };
            let target_actor_ptid = string_arg(&args, "target_actor_ptid", "targetActorPtid");
            let pending_query = vec![
                (
                    "state",
                    (model::social::FriendRequestState::Pending as i32).to_string(),
                ),
                ("limit", "200".to_string()),
                ("offset", "0".to_string()),
            ];
            let pending =
                match state
                    .station
                    .client()
                    .request_proto::<(), model::social::ListSocialFriendRequestsResponse>(
                        Method::GET,
                        "/api/v1/social/friend-requests",
                        &token,
                        Some(&pending_query),
                        None::<&()>,
                    ) {
                    Ok(response) => response,
                    Err(error) => {
                        return to_json(error.into_app_result::<StubPayload>(
                            "acceptance friend-request list failed",
                        ))
                    }
                };
            let relationship = if target_actor_ptid.is_empty() {
                None
            } else {
                let query = vec![("target_actor_ptid", target_actor_ptid)];
                match state
                    .station
                    .client()
                    .request_proto::<(), model::social::GetRelationshipResponse>(
                        Method::GET,
                        "/api/v1/social/relationships",
                        &token,
                        Some(&query),
                        None::<&()>,
                    ) {
                    Ok(response) => response.relationship.as_ref().map(relationship_projection),
                    Err(error) => {
                        return to_json(error.into_app_result::<StubPayload>(
                            "acceptance relationship readback failed",
                        ))
                    }
                }
            };
            to_json(to_stub(
                "acceptance_friend_request_context",
                json!({
                    "pending_requests": pending
                        .requests
                        .iter()
                        .map(friend_request_projection)
                        .collect::<Vec<_>>(),
                    "relationship": relationship,
                }),
            ))
        }
        "ensure_station_session" => to_json(app_auth::ensure_station_session(
            state.station.client(),
            state,
        )),

        // Note: legacy `timeline_*` dev-HTTP routes were removed in P2. The
        // new `social_*` Tauri commands target proto-typed responses and
        // are not exposed via the dev HTTP gateway (which only speaks
        // JSON / StubPayload). Native product tests use the registered
        // Tauri commands instead.

        // =================================================================
        // Profile (session token via global lock — dev HTTP gateway)
        // =================================================================
        "profile_get" => match http_gateway_bearer_token(state) {
            Some(t) => to_json(app_profile::profile_get(state.station.resources(), &t)),
            None => to_json(AppResult::<StubPayload>::fail(
                ErrorCode::Unauthorized,
                "authentication required",
                None,
            )),
        },
        "peer_profile_get" => {
            let input = match parse_args::<PeerProfileGetInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_bearer_token(state) {
                Some(t) => to_json(app_profile::peer_profile_get(
                    state.station.resources(),
                    &t,
                    &input.actor_ptid,
                )),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "profile_update" => {
            let input = match parse_args::<ProfileUpdateInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_bearer_token(state) {
                Some(t) => to_json(app_profile::profile_update(
                    state.station.resources(),
                    input,
                    &t,
                )),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "profile_upload_avatar" => {
            let input = match parse_args::<FileUploadInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_bearer_token(state) {
                Some(t) => to_json(app_profile::profile_upload_avatar(
                    state.station.resources(),
                    "",
                    input,
                    &t,
                )),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "profile_upload_header" => {
            let input = match parse_args::<FileUploadInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_bearer_token(state) {
                Some(t) => to_json(app_profile::profile_upload_header(
                    state.station.resources(),
                    "",
                    input,
                    &t,
                )),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "profile_update_privacy" => {
            let input = match parse_args::<ProfilePrivacyInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_bearer_token(state) {
                Some(t) => to_json(app_profile::profile_update_privacy("", &t, input)),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "profile_upload_avatar_oss" => {
            let input = match parse_args::<FileUploadInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_bearer_token(state) {
                Some(t) => to_json(app_profile::profile_upload_avatar_oss(
                    state.station.resources(),
                    input,
                    &t,
                    None,
                )),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "profile_upload_header_oss" => {
            let input = match parse_args::<FileUploadInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_bearer_token(state) {
                Some(t) => to_json(app_profile::profile_upload_header_oss(
                    state.station.resources(),
                    input,
                    &t,
                    None,
                )),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "presence_query" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::presence::PresenceQueryInput,
            >(args)
            {
                Ok(value) => value,
                Err(error) => return error,
            };
            match http_gateway_bearer_token(state) {
                Some(token) => match station_request_json(
                    state.station.client(),
                    Method::POST,
                    "/presence/query",
                    &token,
                    None,
                    Some(json!({ "actor_ptids": input.actor_ptids })),
                ) {
                    Ok(data) => to_json(AppResult::success(data)),
                    Err(error) => error,
                },
                None => to_json(AppResult::<Value>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "pick_image_file" => {
            let dialog = rfd::FileDialog::new()
                .set_title("Select Image")
                .add_filter("Images", &["png", "jpg", "jpeg", "gif", "webp"]);
            match dialog.pick_file() {
                Some(path) => to_json(AppResult::success(StubPayload {
                    command: "pick_image_file".to_string(),
                    status: path.to_string_lossy().to_string(),
                })),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::InvalidArgument,
                    "no file selected",
                    None,
                )),
            }
        }
        "account_sync_avatar" => {
            let input = match parse_args::<crate::contracts::AccountSyncAvatarInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            if input.avatar_url.is_empty() {
                to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::InvalidArgument,
                    "avatar_url is required",
                    None,
                ))
            } else {
                match http_gateway_bearer_token(state) {
                    Some(t) => to_json(app_profile::account_sync_avatar(
                        state.station.resources(),
                        &input,
                        &t,
                    )),
                    None => to_json(AppResult::<StubPayload>::fail(
                        ErrorCode::Unauthorized,
                        "authentication required",
                        None,
                    )),
                }
            }
        }
        "sync_user_profile" => match gateway_access_context(state) {
            Ok((_, actor_ptid, token)) => to_json(app_profile::sync_user_profile(
                state.station.resources(),
                &token,
                &actor_ptid,
            )),
            Err(error) => error,
        },

        // =================================================================
        // Admin (state-dependent)
        // =================================================================
        "admin_health" => match http_gateway_admin_context(state) {
            Some(ctx) => to_json(app_admin::admin_health(ctx)),
            None => to_json(AppResult::<StubPayload>::fail(
                ErrorCode::Unauthorized,
                "authentication required",
                None,
            )),
        },
        "admin_network_probe" => {
            let input = match parse_args::<AdminNetworkProbeInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_admin_context(state) {
                Some(ctx) => to_json(app_admin::admin_network_probe(ctx, input)),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "admin_execute_action" => {
            let input = match parse_args::<AdminExecuteActionInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_admin_context(state) {
                Some(ctx) => to_json(app_admin::admin_execute_action(ctx, input)),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }

        // =================================================================
        // Provider (state-dependent via scope)
        // =================================================================
        "provider_list" => {
            let scope = match resolve_scope(state) {
                Ok(s) => s,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            to_json(app_provider::provider_list(
                state.station.client(),
                scope.as_deref().unwrap_or(""),
                &token,
            ))
        }
        "provider_policy" => {
            let token = match token_from_state(state) { Ok(t) => t, Err(e) => return e };
            to_json(app_provider::provider_policy(state.station.client(), &token))
        }
        "provider_personal_list" => {
            let token = match token_from_state(state) { Ok(t) => t, Err(e) => return e };
            to_json(app_provider::provider_personal_list(state.station.client(), &token))
        }
        "provider_personal_get" => {
            let input = match parse_args::<ProviderIdInput>(args) { Ok(v) => v, Err(e) => return e };
            let token = match token_from_state(state) { Ok(t) => t, Err(e) => return e };
            to_json(app_provider::provider_personal_get(state.station.client(), &token, input))
        }
        "provider_runtime_default_get" => {
            let token = match token_from_state(state) { Ok(t) => t, Err(e) => return e };
            to_json(app_provider::runtime_default_get(state.station.client(), &token))
        }
        "provider_runtime_default_set" => {
            let input = match parse_args::<app_provider::RuntimeDefaultInput>(args) { Ok(v) => v, Err(e) => return e };
            let token = match token_from_state(state) { Ok(t) => t, Err(e) => return e };
            to_json(app_provider::runtime_default_set(state.station.client(), &token, input))
        }
        "provider_get" => {
            let input = match parse_args::<ProviderIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let scope = match resolve_scope(state) {
                Ok(s) => s,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            to_json(app_provider::provider_get(
                state.station.client(),
                scope.as_deref().unwrap_or(""),
                &token,
                input,
            ))
        }
        "provider_update" => {
            let input = match parse_args::<ProviderUpdateInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let scope = match resolve_scope(state) {
                Ok(s) => s,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            to_json(app_provider::provider_update(
                state.station.client(),
                scope.as_deref().unwrap_or(""),
                &token,
                input,
            ))
        }
        "provider_check" => {
            let input = match parse_args::<ProviderCheckInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let scope = match resolve_scope(state) {
                Ok(s) => s,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            to_json(app_provider::provider_check(
                state.station.client(),
                scope.as_deref().unwrap_or(""),
                &token,
                input,
            ))
        }
        "provider_create" => {
            let input = match parse_args::<ProviderCreateInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let scope = match resolve_scope(state) {
                Ok(s) => s,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            to_json(app_provider::provider_create(
                state.station.client(),
                scope.as_deref().unwrap_or(""),
                &token,
                input,
            ))
        }
        "provider_delete" => {
            let input = match parse_args::<ProviderIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let scope = match resolve_scope(state) {
                Ok(s) => s,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            to_json(app_provider::provider_delete(
                state.station.client(),
                scope.as_deref().unwrap_or(""),
                &token,
                input,
            ))
        }
        "provider_apply_preset" => {
            let input = match parse_args::<ProviderIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let _scope = match resolve_scope(state) {
                Ok(s) => s,
                Err(e) => return e,
            };
            to_json(AppResult::<StubPayload>::fail(
                ErrorCode::NotFound,
                "provider_apply_preset: not yet migrated",
                None,
            ))
        }
        // Headless bridge: provider credential vault. provider_update never
        // overwrites secrets, so credential set/status/delete are separate
        // authenticated calls to Station.
        "provider_set_credential" => {
            #[derive(serde::Deserialize)]
            struct Input {
                id: String,
                api_key: String,
            }
            let input = match parse_args::<Input>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            match app_provider::station_api::set_credential(
                state.station.client(),
                &token,
                &input.id,
                &input.api_key,
            ) {
                Ok(status) => to_json(AppResult::success(json!({ "status": status }))),
                Err(error) => to_json(AppResult::<serde_json::Value>::fail(
                    ErrorCode::InternalError,
                    format!("{error:?}"),
                    None,
                )),
            }
        }
        "provider_credential_status" => {
            let input = match parse_args::<ProviderIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            match app_provider::station_api::credential_status(
                state.station.client(),
                &token,
                &input.id,
            ) {
                Ok(status) => to_json(AppResult::success(json!({ "status": status }))),
                Err(error) => to_json(AppResult::<serde_json::Value>::fail(
                    ErrorCode::InternalError,
                    format!("{error:?}"),
                    None,
                )),
            }
        }
        // Station-side credential revocation for headless provider-switch /
        // restore-deep-link verification. Optimistic-concurrency version comes
        // from provider_get; the surface never touches the plaintext secret.
        "provider_credential_delete" => {
            #[derive(serde::Deserialize)]
            struct Input {
                id: String,
                version: i64,
            }
            let input = match parse_args::<Input>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            match app_provider::station_api::delete_credential(
                state.station.client(),
                &token,
                &input.id,
                input.version,
            ) {
                Ok(()) => to_json(AppResult::success(json!({ "deleted": true }))),
                Err(error) => to_json(AppResult::<serde_json::Value>::fail(
                    ErrorCode::InternalError,
                    format!("{error:?}"),
                    None,
                )),
            }
        }
        "provider_list_available_models" => {
            let scope = match resolve_scope(state) {
                Ok(s) => s,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            to_json(app_provider::provider_list_available_models(
                state.station.client(),
                scope.as_deref().unwrap_or(""),
                &token,
            ))
        }

        // =================================================================
        // Models (state-dependent via scope)
        // =================================================================
        "model_add" => {
            let input = match parse_args::<ProviderModelAddInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            to_json(app_provider::model_add(
                state.station.client(),
                &token,
                &input.provider_id,
                &input.data,
            ))
        }
        "model_update" => {
            let input = match parse_args::<ProviderModelUpdateInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            to_json(app_provider::model_update(
                state.station.client(),
                &token,
                &input.provider_id,
                &input.model_id,
                &input.data,
            ))
        }
        "model_delete" => {
            let input = match parse_args::<ProviderModelDeleteInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            to_json(app_provider::model_delete(
                state.station.client(),
                &token,
                &input.provider_id,
                &input.model_id,
            ))
        }
        "model_discover" => {
            let input = match parse_args::<ProviderModelDiscoverInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let scope = match resolve_scope(state) {
                Ok(s) => s,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            to_json(app_provider::model_discover(
                state.station.client(),
                scope.as_deref().unwrap_or(""),
                &token,
                &input.provider_id,
            ))
        }
        "model_toggle" => {
            let input = match parse_args::<ProviderModelToggleInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            to_json(app_provider::model_toggle(
                state.station.client(),
                &token,
                &input.provider_id,
                &input.model_id,
                input.enabled,
            ))
        }
        // =================================================================
        // Agents
        // =================================================================
        "agents_list" => {
            let (_, actor_ptid, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            to_json(app_agents::agents_list(
                state.station.client(),
                &actor_ptid,
                &token,
            ))
        }
        "agents_get_selected" => {
            let (_, actor_ptid, _) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            to_json(app_agents::agents_get_selected(&actor_ptid))
        }
        "agents_set_selected" => {
            let input = match parse_args::<AgentSelectInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let (_, actor_ptid, _) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            to_json(app_agents::agents_set_selected(&actor_ptid, input))
        }
        "agents_get_default" => {
            let (_, actor_ptid, _) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            to_json(app_agents::agents_get_default(&actor_ptid))
        }
        "agents_set_default" => {
            let input = match parse_args::<AgentIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let (_, actor_ptid, _) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            to_json(app_agents::agents_set_default(&actor_ptid, input))
        }
        "agents_get" => {
            let input = match parse_args::<AgentIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let (_, actor_ptid, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            to_json(app_agents::agents_get(
                state.station.client(),
                &actor_ptid,
                &token,
                input,
            ))
        }
        "agents_create" => {
            let input = match parse_args::<AgentCreateInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let (_, actor_ptid, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            to_json(app_agents::agents_create(
                state.station.client(),
                &actor_ptid,
                &token,
                input,
            ))
        }
        "agents_update" => {
            let input = match parse_args::<AgentUpdateInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let (_, actor_ptid, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            to_json(app_agents::agents_update(
                state.station.client(),
                &actor_ptid,
                &token,
                input,
            ))
        }
        "agents_delete" => {
            let input = match parse_args::<AgentDeleteInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let (_, actor_ptid, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            to_json(app_agents::agents_delete(
                state.station.client(),
                &actor_ptid,
                &token,
                input,
            ))
        }
        "agents_delete_preview" => {
            let input = match parse_args::<AgentIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let (_, _, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            to_json(app_agents::agents_delete_preview(state.station.client(), &token, input))
        }
        "agents_duplicate" => {
            let input = match parse_args::<AgentDuplicateInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let (_, actor_ptid, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            to_json(app_agents::agents_duplicate(
                state.station.client(),
                &actor_ptid,
                &token,
                input,
            ))
        }
        "agents_search" => {
            let input = match parse_args::<AgentSearchInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let (_, actor_ptid, _) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            to_json(app_agents::agents_search(&actor_ptid, input))
        }
        "agent_conversation_list" => {
            let input = match parse_args::<AgentConversationListInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_conversation_list(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_conversation_get" => {
            let input = match parse_args::<AgentConversationGetInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_conversation_get(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_conversation_create" => {
            let input = match parse_args::<AgentConversationCreateInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_conversation_create(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_conversation_messages" => {
            let input = match parse_args::<AgentConversationMessagesInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_conversation_messages(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_conversation_update" => {
            let input = match parse_args::<AgentConversationUpdateInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_conversation_update(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_conversation_placement" => {
            let input = match parse_args::<app_agent_turn::EncodedConversationPlacementRequest>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_conversation_placement(state.station.client(), input, &token))
        }
        "agent_conversation_archive" => {
            let input = match parse_args::<AgentConversationArchiveInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_conversation_archive(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_conversation_delete_batch" => {
            let input =
                match parse_args::<crate::contracts::AgentConversationDeleteBatchInput>(args) {
                    Ok(v) => v,
                    Err(e) => return e,
                };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_conversation_delete_batch(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_conversation_restore" => {
            let input = match parse_args::<AgentConversationRestoreInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_conversation_restore(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_conversation_runtime_reset" => {
            let input = match parse_args::<AgentConversationRuntimeResetInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_conversation_runtime_reset(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_conversation_runtime_rebind" => {
            let input = match parse_args::<AgentConversationRuntimeRebindInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_conversation_runtime_rebind(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_task_create" => {
            let input = match parse_args::<AgentTaskCreateInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_task_create(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_task_list" => {
            let input = match parse_args::<AgentTaskListInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_task_list(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_task_status" => {
            let input = match parse_args::<AgentTaskStatusInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_task_status(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_task_delete" => {
            let input = match parse_args::<AgentTaskDeleteInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_task_delete(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_task_archive" => {
            let input = match parse_args::<AgentTaskArchiveInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_task_archive(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_task_restore" => {
            let input = match parse_args::<AgentTaskArchiveInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_task_restore(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_unified_work_list" => {
            let input = match parse_args::<UnifiedWorkListInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_unified_work_list(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_rail_order_get" => {
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_rail_order_get(state.station.client(), &token))
        }
        "agent_rail_order_set" => {
            let input = match parse_args::<RailOrderSetInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_rail_order_set(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_task_subtask_add" => {
            let input = match parse_args::<AgentTaskSubtaskAddInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_task_subtask_add(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_task_subtask_complete" => {
            let input = match parse_args::<AgentTaskSubtaskCompleteInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_task_subtask_complete(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_retry_turn" => {
            let input = match parse_args::<AgentRetryTurnInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_retry_turn(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_regenerate_turn" => {
            let input = match parse_args::<AgentRegenerateTurnInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_regenerate_turn(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_edit_and_resend" => {
            let input = match parse_args::<AgentEditAndResendInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_edit_and_resend(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_select_active_branch" => {
            let input = match parse_args::<AgentSelectActiveBranchInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_select_active_branch(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_tombstone_message" => {
            let input = match parse_args::<AgentTombstoneMessageInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_tombstone_message(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_execute_turn" => {
            let mut input = match parse_args::<AgentExecuteTurnInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            if let Ok((_, actor_ptid, _)) = gateway_access_context(state) {
                if let Ok(app) = runtime.app_handle("agent_execute_turn") {
                    let supervisor = app.state::<
                        Arc<crate::application::desktop_executor_worker::CapabilityWorkerSupervisor>,
                    >();
                    if let Some(mode) =
                        crate::interface::tauri_commands::agent_workspace::resolve_turn_permission_mode(
                            supervisor.inner(),
                            &actor_ptid,
                        )
                    {
                        input.permission_mode = Some(mode);
                    }
                }
            }
            to_json(app_agent_turn::agent_execute_turn(
                state.station.client(),
                input,
                &token,
                "",
            ))
        }
        "agent_execute_turn_stream" => {
            let mut input = match parse_args::<AgentExecuteTurnInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            let stream_id = input
                .stream_id
                .as_deref()
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(str::to_string)
                .unwrap_or_else(|| format!("agent-turn-{}", Ulid::new()));
            let cancellation =
                app_agent_turn::register_agent_turn_live_stream("http-gateway", "", &stream_id);
            let stream_id_for_task = stream_id.clone();
            let app_for_task = match runtime.app_handle("agent_execute_turn_stream") {
                Ok(app_handle) => app_handle,
                Err(error) => return error,
            };
            if let Ok((_, actor_ptid, _)) = gateway_access_context(state) {
                let supervisor = app_for_task.state::<
                    Arc<crate::application::desktop_executor_worker::CapabilityWorkerSupervisor>,
                >();
                if let Some(mode) =
                    crate::interface::tauri_commands::agent_workspace::resolve_turn_permission_mode(
                        supervisor.inner(),
                        &actor_ptid,
                    )
                {
                    input.permission_mode = Some(mode);
                }
            }
            let station_client = state.station.client().clone();
            tauri::async_runtime::spawn_blocking(move || {
                app_agent_turn::agent_execute_turn_stream(
                    &station_client,
                    app_for_task,
                    stream_id_for_task.clone(),
                    input,
                    token,
                    "".to_string(),
                    cancellation,
                );
            });
            to_json(AppResult::success(StubPayload {
                command: "agent_execute_turn_stream".to_string(),
                status: json!({ "stream_id": stream_id }).to_string(),
            }))
        }
        "agent_cancel_turn" => {
            let input = match parse_args::<app_agent_turn::EncodedCancelTurnRequest>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(token) => token,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::cancel_agent_turn_command(
                state.station.client(),
                input,
                &token,
                |_| {},
            ))
        }
        "agent_turn_queue_list" => {
            let input = match parse_args::<AgentTurnQueueListInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_turn_queue_list(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_turn_queue_cancel" => {
            let input = match parse_args::<AgentTurnQueueCancelInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_turn_queue_cancel(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_turn_queue_edit" => {
            let input = match parse_args::<AgentTurnQueueEditInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_turn_queue_edit(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_turn_queue_control" => {
            let input = match parse_args::<AgentTurnQueueControlInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_turn_queue_control(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_turn_direction_submit" | "agent_turn_direction_list" | "agent_turn_direction_cancel" => {
            let input = match parse_args::<app_agent_turn::EncodedTurnDirectionRequest>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            match cmd {
                "agent_turn_direction_submit" => to_json(app_agent_turn::agent_turn_direction_submit(
                    state.station.client(), input, &token,
                )),
                "agent_turn_direction_list" => to_json(app_agent_turn::agent_turn_direction_list(
                    state.station.client(), input, &token,
                )),
                _ => to_json(app_agent_turn::agent_turn_direction_cancel(
                    state.station.client(), input, &token,
                )),
            }
        }
        "agent_submit_tool_decision" => {
            let input = match parse_args::<AgentToolDecisionIntentInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::submit_tool_decision(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_turn_trace_list" => {
            let input = match parse_args::<AgentTurnTraceListInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_turn_trace_list(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_turn_trace_get" => {
            let input = match parse_args::<AgentTurnTraceGetInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_turn_trace_get(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_turn_diagnostics_export" => {
            let input = match parse_args::<AgentTurnDiagnosticsInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_turn_diagnostics_export(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_turn_attributions_get" => {
            let input = match parse_args::<AgentTurnAttributionsInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_turn::agent_turn_attributions_get(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_submit_feedback" => {
            let input = match parse_args::<app_agent_growth::AgentFeedbackInput>(args) {
                Ok(input) => input,
                Err(error) => return error,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(token) => token,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_growth::agent_submit_feedback(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_list_turn_feedback" => {
            let input = match parse_args::<app_agent_growth::AgentTurnFeedbackListInput>(args) {
                Ok(input) => input,
                Err(error) => return error,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(token) => token,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_growth::agent_list_turn_feedback(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_runtime_profile_effective" => {
            let input = match parse_args::<AgentRuntimeProfileInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_runtime_evidence::effective_runtime_profile(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_capability_sessions" => {
            let token = match http_gateway_bearer_token(state) {
                Some(token) => token,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_runtime_evidence::station_capability_sessions(
                state.station.client(),
                &token,
            ))
        }
        "agent_client_executor_supervisor_start" => {
            if http_gateway_bearer_token(state).is_none() {
                return to_json(unauthorized_error());
            }
            let app = match runtime.app_handle("agent_client_executor_supervisor_start") {
                Ok(app) => app,
                Err(error) => return error,
            };
            let supervisor = app.state::<
                Arc<crate::application::desktop_executor_worker::CapabilityWorkerSupervisor>,
            >();
            to_json(
                app_runtime_evidence::set_client_executor_supervisor_available(
                    supervisor.inner(),
                    true,
                ),
            )
        }
        // Headless-only device bootstrap: the GUI login flow activates the
        // actor-device messaging engine as part of post-login onboarding. The
        // password login used by the E2E HTTP gateway only binds a JWT, so a
        // headless harness must run the SAME existing activation (identity
        // continuity + device signing identity + engine worker) before the
        // capability supervisor can register. This calls the production
        // application function; it adds no parallel device protocol or bypass.
        "agent_device_engine_activate" => {
            let (account_id, actor_ptid, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            match app_auth::activate_messaging_profile(state, &account_id, &actor_ptid, &token) {
                Ok(()) => to_json(AppResult::success(json!({
                    "activated": true,
                    "account_id": account_id,
                }))),
                Err(error) => to_json(AppResult::<serde_json::Value>::fail(
                    ErrorCode::InternalError,
                    format!("device engine activation failed: {error}"),
                    None,
                )),
            }
        }
        "agent_client_executor_supervisor_stop" => {
            if http_gateway_bearer_token(state).is_none() {
                return to_json(unauthorized_error());
            }
            let app = match runtime.app_handle("agent_client_executor_supervisor_stop") {
                Ok(app) => app,
                Err(error) => return error,
            };
            let supervisor = app.state::<
                Arc<crate::application::desktop_executor_worker::CapabilityWorkerSupervisor>,
            >();
            to_json(
                app_runtime_evidence::set_client_executor_supervisor_available(
                    supervisor.inner(),
                    false,
                ),
            )
        }
        "agent_workspace_list" => {
            let (_, actor_ptid, _) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let app = match runtime.app_handle("agent_workspace_list") {
                Ok(app) => app,
                Err(error) => return error,
            };
            let supervisor = app.state::<
                Arc<crate::application::desktop_executor_worker::CapabilityWorkerSupervisor>,
            >();
            to_json(
                crate::interface::tauri_commands::agent_workspace::list_workspaces(
                    supervisor.inner(),
                    &actor_ptid,
                ),
            )
        }
        "agent_workspace_add_directory" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::agent_workspace::WorkspaceDirectoryInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            let (_, actor_ptid, _) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let app = match runtime.app_handle("agent_workspace_add_directory") {
                Ok(app) => app,
                Err(error) => return error,
            };
            let supervisor = app.state::<
                Arc<crate::application::desktop_executor_worker::CapabilityWorkerSupervisor>,
            >();
            to_json(
                crate::interface::tauri_commands::agent_workspace::add_workspace_directory(
                    supervisor.inner(),
                    &actor_ptid,
                    input.path.trim(),
                ),
            )
        }
        "agent_workspace_create_worktree" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::agent_workspace::WorkspaceWorktreeInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            let (_, actor_ptid, _) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let app = match runtime.app_handle("agent_workspace_create_worktree") {
                Ok(app) => app,
                Err(error) => return error,
            };
            let supervisor = app.state::<
                Arc<crate::application::desktop_executor_worker::CapabilityWorkerSupervisor>,
            >();
            to_json(
                crate::interface::tauri_commands::agent_workspace::create_workspace_worktree(
                    supervisor.inner(),
                    &actor_ptid,
                    input.base.trim(),
                    input.name.trim(),
                ),
            )
        }
        "agent_workspace_remove" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::agent_workspace::WorkspaceLocatorInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            let (_, actor_ptid, _) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let app = match runtime.app_handle("agent_workspace_remove") {
                Ok(app) => app,
                Err(error) => return error,
            };
            let supervisor = app.state::<
                Arc<crate::application::desktop_executor_worker::CapabilityWorkerSupervisor>,
            >();
            to_json(
                crate::interface::tauri_commands::agent_workspace::remove_workspace(
                    supervisor.inner(),
                    &actor_ptid,
                    input.locator.unwrap_or_default().trim(),
                ),
            )
        }
        "agent_workspace_activate" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::agent_workspace::WorkspaceLocatorInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            let (_, actor_ptid, _) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let app = match runtime.app_handle("agent_workspace_activate") {
                Ok(app) => app,
                Err(error) => return error,
            };
            let supervisor = app.state::<
                Arc<crate::application::desktop_executor_worker::CapabilityWorkerSupervisor>,
            >();
            to_json(
                crate::interface::tauri_commands::agent_workspace::activate_workspace(
                    supervisor.inner(),
                    &actor_ptid,
                    input.locator,
                ),
            )
        }
        "agent_workspace_set_shell_access" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::agent_workspace::WorkspaceShellAccessInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            let (_, actor_ptid, _) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let app = match runtime.app_handle("agent_workspace_set_shell_access") {
                Ok(app) => app,
                Err(error) => return error,
            };
            let supervisor = app.state::<
                Arc<crate::application::desktop_executor_worker::CapabilityWorkerSupervisor>,
            >();
            to_json(
                crate::interface::tauri_commands::agent_workspace::set_workspace_shell_access(
                    supervisor.inner(),
                    &actor_ptid,
                    input.full_access,
                ),
            )
        }
        "agent_workspace_set_permission_mode" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::agent_workspace::WorkspacePermissionModeInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            let (_, actor_ptid, _) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let app = match runtime.app_handle("agent_workspace_set_permission_mode") {
                Ok(app) => app,
                Err(error) => return error,
            };
            let supervisor = app.state::<
                Arc<crate::application::desktop_executor_worker::CapabilityWorkerSupervisor>,
            >();
            to_json(
                crate::interface::tauri_commands::agent_workspace::set_workspace_permission_mode(
                    supervisor.inner(),
                    &actor_ptid,
                    &input.permission_mode,
                ),
            )
        }
        "agent_runtime_activity_station" => {
            let input = match parse_args::<AgentRuntimeActivityInput>(args) {
                Ok(input) => input,
                Err(error) => return error,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(token) => token,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_runtime_evidence::station_runtime_activity(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_runtime_activity_local" => {
            let input = match parse_args::<AgentRuntimeActivityInput>(args) {
                Ok(input) => input,
                Err(error) => return error,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(token) => token,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_runtime_evidence::local_runtime_activity(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_capability_session_snapshot" => {
            if http_gateway_bearer_token(state).is_none() {
                return to_json(unauthorized_error());
            }
            let input = if args.as_object().is_some_and(|value| value.is_empty()) {
                None
            } else {
                match parse_args::<app_runtime_evidence::AgentCapabilitySessionSnapshotInput>(args)
                {
                    Ok(input) => Some(input),
                    Err(error) => return error,
                }
            };
            let app = match runtime.app_handle("agent_capability_session_snapshot") {
                Ok(app) => app,
                Err(error) => return error,
            };
            let supervisor = app.state::<
                Arc<crate::application::desktop_executor_worker::CapabilityWorkerSupervisor>,
            >();
            if let Some(negative_control) = input.and_then(|value| value.negative_control) {
                return to_json(app_runtime_evidence::capability_negative_control(
                    negative_control,
                    supervisor.inner(),
                ));
            }
            match supervisor.snapshot() {
                Ok(snapshot) => {
                    to_json(app_runtime_evidence::capability_session_snapshot(snapshot))
                }
                Err(error) => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::InternalError,
                    "agent.capabilitySessionSnapshotFailed",
                    Some(json!({ "cause": error })),
                )),
            }
        }
        "agent_capability_manifest_list" => {
            let input =
                match parse_args::<app_capability_authority::CapabilityManifestListInput>(args) {
                    Ok(v) => v,
                    Err(e) => return e,
                };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_capability_authority::list_manifests(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_connector_manifest_list" => {
            let input = match parse_args::<app_capability_authority::EncodedRequestInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_capability_authority::list_connector_manifests(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_home_projection_get" => {
            let input = match parse_args::<app_home::EncodedRequestInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_home::get_projection(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_home_chat_submit" => {
            let input = match parse_args::<app_home::EncodedRequestInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_home::submit_chat(state.station.client(), input, &token))
        }
        "agent_home_task_submit" => {
            let input = match parse_args::<app_home::EncodedRequestInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_home::submit_task(state.station.client(), input, &token))
        }
        "agent_evaluation_benchmark_create" => dispatch_evaluation(
            args,
            state,
            app_evaluation::EvaluationOperation::CreateBenchmark,
        ),
        "agent_evaluation_benchmark_update" => dispatch_evaluation(
            args,
            state,
            app_evaluation::EvaluationOperation::UpdateBenchmark,
        ),
        "agent_evaluation_benchmark_delete" => dispatch_evaluation(
            args,
            state,
            app_evaluation::EvaluationOperation::DeleteBenchmark,
        ),
        "agent_evaluation_benchmark_list" => dispatch_evaluation(
            args,
            state,
            app_evaluation::EvaluationOperation::ListBenchmarks,
        ),
        "agent_evaluation_dataset_create" => dispatch_evaluation(
            args,
            state,
            app_evaluation::EvaluationOperation::CreateDataset,
        ),
        "agent_evaluation_dataset_update" => dispatch_evaluation(
            args,
            state,
            app_evaluation::EvaluationOperation::UpdateDataset,
        ),
        "agent_evaluation_dataset_delete" => dispatch_evaluation(
            args,
            state,
            app_evaluation::EvaluationOperation::DeleteDataset,
        ),
        "agent_evaluation_dataset_list" => dispatch_evaluation(
            args,
            state,
            app_evaluation::EvaluationOperation::ListDatasets,
        ),
        "agent_evaluation_case_create" => dispatch_evaluation(
            args,
            state,
            app_evaluation::EvaluationOperation::CreateTestCase,
        ),
        "agent_evaluation_case_update" => dispatch_evaluation(
            args,
            state,
            app_evaluation::EvaluationOperation::UpdateTestCase,
        ),
        "agent_evaluation_case_delete" => dispatch_evaluation(
            args,
            state,
            app_evaluation::EvaluationOperation::DeleteTestCase,
        ),
        "agent_evaluation_case_list" => dispatch_evaluation(
            args,
            state,
            app_evaluation::EvaluationOperation::ListTestCases,
        ),
        "agent_evaluation_run_create" => {
            dispatch_evaluation(args, state, app_evaluation::EvaluationOperation::CreateRun)
        }
        "agent_evaluation_run_start" => {
            dispatch_evaluation(args, state, app_evaluation::EvaluationOperation::StartRun)
        }
        "agent_evaluation_run_cancel" => {
            dispatch_evaluation(args, state, app_evaluation::EvaluationOperation::CancelRun)
        }
        "agent_evaluation_run_retry" => {
            dispatch_evaluation(args, state, app_evaluation::EvaluationOperation::RetryCases)
        }
        "agent_evaluation_run_get" => {
            dispatch_evaluation(args, state, app_evaluation::EvaluationOperation::GetRun)
        }
        "agent_evaluation_run_list" => {
            dispatch_evaluation(args, state, app_evaluation::EvaluationOperation::ListRuns)
        }
        "agent_evaluation_run_events_list" => dispatch_evaluation(
            args,
            state,
            app_evaluation::EvaluationOperation::ListRunEvents,
        ),
        "agent_evaluation_run_delete" => {
            dispatch_evaluation(args, state, app_evaluation::EvaluationOperation::DeleteRun)
        }
        "agent_capability_binding_list" => {
            let input =
                match parse_args::<app_capability_authority::CapabilityBindingListInput>(args) {
                    Ok(v) => v,
                    Err(e) => return e,
                };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_capability_authority::list_bindings(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_capability_binding_upsert" => {
            let input =
                match parse_args::<app_capability_authority::CapabilityBindingUpsertInput>(args) {
                    Ok(v) => v,
                    Err(e) => return e,
                };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_capability_authority::upsert_binding(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_capability_binding_delete" => {
            let input =
                match parse_args::<app_capability_authority::CapabilityBindingDeleteInput>(args) {
                    Ok(v) => v,
                    Err(e) => return e,
                };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_capability_authority::delete_binding(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_capability_readiness" => {
            let input = match parse_args::<app_capability_authority::CapabilityReadinessInput>(args)
            {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_capability_authority::readiness(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_command_capability_snapshot" => {
            let input = match parse_args::<app_capability_authority::CapabilityReadinessInput>(args)
            {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_capability_authority::command_snapshot(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_package_export" => {
            let input = match parse_args::<app_capability_authority::EncodedRequestInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_capability_authority::export_agent_package(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_package_import" => {
            let input = match parse_args::<app_capability_authority::EncodedRequestInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_capability_authority::import_agent_package(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_tool_grant_list" => {
            let input = match parse_args::<app_tool_grant::ToolGrantListInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_tool_grant::list_tool_grants(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_tool_grant_revoke" => {
            let input = match parse_args::<app_tool_grant::ToolGrantRevokeInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_tool_grant::revoke_tool_grant(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_collaboration_create" => {
            let input = match parse_args::<AgentCollaborationCreateInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_orchestration::agent_collaboration_create(
                state.station.client(),
                input,
                &token,
                "",
            ))
        }
        "agent_collaboration_get" => {
            let input = match parse_args::<AgentCollaborationGetInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_orchestration::agent_collaboration_get(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_collaboration_list" => {
            let input = match parse_args::<AgentCollaborationListInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_orchestration::agent_collaboration_list(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_collaboration_list_events" => {
            let input = match parse_args::<AgentCollaborationListEventsInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_orchestration::agent_collaboration_list_events(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_collaboration_cancel_task" => {
            let input = match parse_args::<AgentCollaborationCancelTaskInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_orchestration::agent_collaboration_cancel_task(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_collaboration_resume_task" => {
            let input = match parse_args::<AgentCollaborationResumeTaskInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_orchestration::agent_collaboration_resume_task(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_collaboration_submit_node_result" => {
            let input = match parse_args::<AgentCollaborationSubmitNodeResultInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(
                app_agent_orchestration::agent_collaboration_submit_node_result(
                    state.station.client(),
                    input,
                    &token,
                ),
            )
        }
        "agent_collaboration_claim_executor_task" => {
            let input = match parse_args::<AgentCollaborationClaimExecutorInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(
                app_agent_orchestration::agent_collaboration_claim_executor_task(
                    state.station.client(),
                    input,
                    &token,
                ),
            )
        }
        "agent_collaboration_heartbeat_executor_lease" => {
            let input = match parse_args::<AgentCollaborationHeartbeatLeaseInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(
                app_agent_orchestration::agent_collaboration_heartbeat_executor_lease(
                    state.station.client(),
                    input,
                    &token,
                ),
            )
        }
        "agent_collaboration_release_executor_lease" => {
            let input = match parse_args::<AgentCollaborationReleaseLeaseInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(
                app_agent_orchestration::agent_collaboration_release_executor_lease(
                    state.station.client(),
                    input,
                    &token,
                ),
            )
        }

        // =================================================================
        // Tools (no state)
        // =================================================================
        "tools_list" => match gateway_mcp_identity(state) {
            Ok((actor_ptid, _)) => to_json(app_tools::tools_list(&actor_ptid)),
            Err(error) => error,
        },

        // =================================================================
        // Search — closed-domain device retrieval (SRCH-D03)
        // =================================================================
        // This development gateway has no caller-bound window authority.
        // A shared logged-in gateway session cannot authorize private Search.
        "search_suggest" | "search_submit" | "search_cancel" | "search_resolve"
        | "search_read_state" => to_json(AppResult::<Value>::fail(
            ErrorCode::Unauthorized,
            "private device search requires an authenticated native window",
            None,
        )),

        // =================================================================
        // System
        // =================================================================
        "system_health" => to_json(app_system::system_health(Some(&state.meta))),
        "client_meta" => to_json(app_system::client_meta(&state.meta)),
        "open_external_url" => {
            let input = match parse_args::<ExternalUrlInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_system::open_external_url(input))
        }
        "onboarding_reset" => to_json(app_system::onboarding_reset()),
        "preferences_get" => to_json(app_system::preferences_get()),
        "preferences_set" => {
            let input = match parse_args::<PreferencesSetInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_system::preferences_set(input))
        }
        "share_create" => {
            let input = match parse_args::<ShareSessionInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_system::share_create(input))
        }
        "share_delete" => {
            let input = match parse_args::<ShareSessionInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_system::share_delete(input))
        }
        "share_get" => {
            let input = match parse_args::<ShareIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_system::share_get(input))
        }
        "logs_tail" => {
            let input = match parse_args::<LogsTailInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_system::logs_tail(input, &state.storage))
        }
        "oauth_simulate_lark_start" => {
            let input = match parse_args::<OAuthSimulateStartInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_system::oauth_simulate_lark_start(input))
        }
        "oauth_simulate_lark_poll" => {
            let input = match parse_args::<OAuthSessionInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_system::oauth_simulate_lark_poll(input))
        }
        "oauth_simulate_lark_create_bot_session" => {
            let input = match parse_args::<OAuthCreateBotSessionInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_system::oauth_simulate_lark_create_bot_session(input))
        }
        "config_section_get" => {
            let input = match parse_args::<ConfigSectionInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_system::config_section_get(input))
        }
        "config_section_set" => {
            let input = match parse_args::<ConfigSectionSetInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_system::config_section_set(input))
        }
        "config_field_reset" => {
            let input = match parse_args::<ConfigFieldResetInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_system::config_field_reset(input))
        }
        "visitor_heartbeat" => to_json(app_system::visitor_heartbeat()),
        "visitor_online" => to_json(app_system::visitor_online()),
        "context_snapshot_get" => {
            let input: Option<ContextSnapshotGetInput> = serde_json::from_value(args).ok();
            to_json(app_system::context_snapshot_get(input))
        }
        "context_action_dispatch" => {
            let input = match parse_args::<ContextActionDispatchInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_system::context_action_dispatch(input))
        }
        "context_capabilities" => to_json(app_system::context_capabilities()),
        "context_health" => to_json(app_system::context_health()),

        // =================================================================
        // Skills (no state)
        // =================================================================
        "skills_list" => {
            let input = match parse_args::<SkillsListInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_bearer_token(state) {
                Some(token) => to_json(app_skills::skills_list(
                    state.station.client(),
                    input,
                    &token,
                )),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "skills_search" => {
            let input = match parse_args::<SkillsSearchInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_bearer_token(state) {
                Some(token) => to_json(app_skills::skills_search(
                    state.station.client(),
                    input,
                    &token,
                )),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "skills_get" => {
            let input = match parse_args::<SkillIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_bearer_token(state) {
                Some(token) => to_json(app_skills::skills_get(
                    state.station.client(),
                    input,
                    &token,
                )),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "skills_get_builtin" => {
            let input = match parse_args::<BuiltinSkillIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_skills::skills_get_builtin(input))
        }
        "skills_create" => {
            let input = match parse_args::<SkillCreateInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_bearer_token(state) {
                Some(token) => to_json(app_skills::skills_create(
                    state.station.client(),
                    input,
                    &token,
                )),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "skills_update" => {
            let input = match parse_args::<SkillUpdateInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_bearer_token(state) {
                Some(token) => to_json(app_skills::skills_update(
                    state.station.client(),
                    input,
                    &token,
                )),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "skills_delete" => {
            let input = match parse_args::<SkillIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_bearer_token(state) {
                Some(token) => to_json(app_skills::skills_delete(
                    state.station.client(),
                    input,
                    &token,
                )),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "skills_toggle" => {
            let input = match parse_args::<SkillToggleInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_bearer_token(state) {
                Some(token) => to_json(app_skills::skills_toggle(
                    state.station.client(),
                    input,
                    &token,
                )),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "skills_versions" => {
            let input = match parse_args::<SkillVersionsInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_bearer_token(state) {
                Some(token) => to_json(app_skills::skills_versions(
                    state.station.client(),
                    input,
                    &token,
                )),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "skills_rollback" => {
            let input = match parse_args::<SkillRollbackInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_bearer_token(state) {
                Some(token) => to_json(app_skills::skills_rollback(
                    state.station.client(),
                    input,
                    &token,
                )),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }

        // =================================================================
        // Skills Market (no state)
        // =================================================================
        "skills_import_url" => {
            let input = match parse_args::<SkillImportAddressInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_bearer_token(state) {
                Some(token) => to_json(app_skills_market::skills_import_url(
                    state.station.client(),
                    input,
                    &token,
                )),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "skills_import_github" => {
            let input = match parse_args::<SkillImportGitHubInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_bearer_token(state) {
                Some(token) => to_json(app_skills_market::skills_import_github(
                    state.station.client(),
                    input,
                    &token,
                )),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "skills_import_zip" => {
            let input = match parse_args::<SkillImportZipInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_bearer_token(state) {
                Some(token) => to_json(app_skills_market::skills_import_zip(
                    state.station.client(),
                    input,
                    &token,
                )),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "skills_validate_zip" => {
            let input = match parse_args::<SkillImportZipInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_skills_market::skills_validate_zip(input))
        }
        "skills_market_dir" => to_json(app_skills_market::skills_market_dir()),
        "skills_market_open_dir" => to_json(app_skills_market::skills_market_open_dir()),
        "skills_market_list" => to_json(app_skills_market::skills_market_list()),
        "skills_market_add" => {
            let input = match parse_args::<SkillMarketAddInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_skills_market::skills_market_add(input))
        }
        "skills_market_remove" => {
            let input = match parse_args::<SkillMarketIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_skills_market::skills_market_remove(input))
        }
        "skills_market_sync" => {
            let input = match parse_args::<SkillMarketSyncInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = http_gateway_bearer_token(state).unwrap_or_default();
            to_json(app_skills_market::skills_market_sync(
                state.station.client(),
                &actor_ptid_from_state(state).unwrap_or_default(),
                input,
                &token,
            ))
        }
        "skills_market_list_skills" => {
            let input = match parse_args::<SkillMarketListInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_skills_market::skills_market_list_skills(
                &actor_ptid_from_state(state).unwrap_or_default(), input,
            ))
        }
        "skills_market_detail" => {
            let input = match parse_args::<SkillMarketDetailInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_skills_market::skills_market_detail(
                &actor_ptid_from_state(state).unwrap_or_default(), input,
            ))
        }
        "skills_market_install" => {
            let input = match parse_args::<SkillMarketDetailInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_bearer_token(state) {
                Some(token) => {
                    let actor_ptid = actor_ptid_from_state(state).unwrap_or_default();
                    to_json(app_skills_market::skills_market_install(
                        state.station.client(),
                        &actor_ptid,
                        input,
                        &token,
                    ))
                }
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "skills_market_uninstall" => {
            let input = match parse_args::<SkillMarketDetailInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_bearer_token(state) {
                Some(token) => {
                    let actor_ptid = actor_ptid_from_state(state).unwrap_or_default();
                    to_json(app_skills_market::skills_market_uninstall(
                        state.station.client(),
                        &actor_ptid,
                        input,
                        &token,
                    ))
                }
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }

        // =================================================================
        // Notebook (no state)
        // =================================================================
        "notebook_list_documents" => {
            let input = match parse_args::<TopicIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_notebook::notebook_list_documents(input))
        }
        "notebook_get_document" => {
            let input = match parse_args::<NotebookIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_notebook::notebook_get_document(input))
        }
        "notebook_create_document" => {
            let input = match parse_args::<NotebookCreateInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_notebook::notebook_create_document(input))
        }
        "notebook_update_document" => {
            let input = match parse_args::<NotebookUpdateInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_notebook::notebook_update_document(input))
        }
        "notebook_delete_document" => {
            let input = match parse_args::<NotebookIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_notebook::notebook_delete_document(input))
        }
        "notebook_list_all_documents" => to_json(app_notebook::notebook_list_all_documents()),

        // =================================================================
        // Applets (state-dependent)
        // =================================================================
        "applets_list" => match http_gateway_applet_context(state) {
            Some(ctx) => to_json(app_applets::applets_list(ctx)),
            None => to_json(AppResult::<StubPayload>::fail(
                ErrorCode::Unauthorized,
                "authentication required",
                None,
            )),
        },
        "applets_get" => {
            let input = match parse_args::<AppletIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_applet_context(state) {
                Some(ctx) => to_json(app_applets::applets_get(ctx, input)),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "applets_activate" => {
            let input = match parse_args::<AppletIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_applet_context(state) {
                Some(ctx) => to_json(app_applets::applets_activate(ctx, input)),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "applets_deactivate" => {
            let input = match parse_args::<AppletIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_applet_context(state) {
                Some(ctx) => to_json(app_applets::applets_deactivate(ctx, input)),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "applets_get_config" => {
            let input = match parse_args::<AppletIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_applet_context(state) {
                Some(ctx) => to_json(app_applets::applets_get_config(ctx, input)),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "applets_set_config" => {
            let input = match parse_args::<AppletConfigSetInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_applet_context(state) {
                Some(ctx) => to_json(app_applets::applets_set_config(ctx, input)),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "applets_action" => {
            let input = match parse_args::<AppletActionInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_applet_context(state) {
                Some(ctx) => to_json(app_applets::applets_action(ctx, input)),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "applets_create_session" => {
            let input = match parse_args::<AppletCreateSessionInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_applet_context(state) {
                Some(ctx) => {
                    let data_dir = state
                        .storage
                        .dirs
                        .get(&crate::infrastructure::storage::StorageKind::Data)
                        .cloned()
                        .unwrap_or_else(|| std::path::PathBuf::from("."));
                    to_json(app_applets::applets_create_session(ctx, input, &data_dir))
                }
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "applets_invoke" => {
            let input = match parse_args::<AppletInvokeInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_applet_context(state) {
                Some(ctx) => {
                    let data_dir = state
                        .storage
                        .dirs
                        .get(&crate::infrastructure::storage::StorageKind::Data)
                        .cloned()
                        .unwrap_or_else(|| std::path::PathBuf::from("."));
                    to_json(app_applets::applets_invoke(
                        state.station.client(),
                        ctx,
                        input,
                        &data_dir,
                    ))
                }
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }

        // =================================================================
        // Federation
        // =================================================================
        "federation_catalog_search" => {
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            let input = match parse_args::<FederationCatalogSearchInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match app_federation::catalog_search(
                state.station.client(),
                &token,
                &input.federation_id,
                &input.prefix,
                input.station_id.as_deref(),
                input.page_size,
            ) {
                Ok(view) => to_json(AppResult::success(app_federation::encode_catalog_search(
                    &view,
                ))),
                Err(e) => to_json(e.into_app_result_proto("federation_catalog_search failed")),
            }
        }
        // =================================================================
        // Applet store (catalog/install — state-dependent)
        // =================================================================
        "applets_store_list_catalog" => {
            let input = match parse_args::<AppletStoreListCatalogInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_applet_context(state) {
                Some(ctx) => {
                    let data_dir = http_gateway_data_dir(state);
                    to_json(app_applet_store::list_catalog(
                        state.station.client(),
                        ctx,
                        input,
                        &data_dir,
                    ))
                }
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "applets_store_list_installed" => {
            let input = match parse_args::<AppletStoreListInstalledInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_applet_context(state) {
                Some(ctx) => {
                    let data_dir = http_gateway_data_dir(state);
                    to_json(app_applet_store::list_installed(
                        state.station.client(),
                        ctx,
                        input,
                        &data_dir,
                    ))
                }
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "applets_store_install" => {
            let input = match parse_args::<AppletStoreInstallInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_applet_context(state) {
                Some(ctx) => to_json(app_applet_store::install(
                    state.station.client(),
                    ctx,
                    input,
                )),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "applets_store_uninstall" => {
            let input = match parse_args::<AppletStoreUninstallInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_applet_context(state) {
                Some(ctx) => to_json(app_applet_store::uninstall(
                    state.station.client(),
                    ctx,
                    input,
                )),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "applets_store_get_version" => {
            let input = match parse_args::<AppletStoreGetVersionInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_applet_context(state) {
                Some(ctx) => {
                    let data_dir = http_gateway_data_dir(state);
                    to_json(app_applet_store::get_version(
                        state.station.client(),
                        ctx,
                        input,
                        &data_dir,
                    ))
                }
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "applets_store_materialize_bundle" => {
            let input = match parse_args::<AppletStoreMaterializeBundleInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_applet_context(state) {
                Some(ctx) => {
                    let data_dir = http_gateway_data_dir(state);
                    to_json(app_applet_store::materialize_bundle(
                        state.station.resources(),
                        ctx,
                        input,
                        &data_dir,
                    ))
                }
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }
        "applets_store_upload_audit" => {
            let input = match parse_args::<AppletStoreUploadAuditInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match http_gateway_applet_context(state) {
                Some(ctx) => to_json(app_applet_store::upload_audit(
                    state.station.client(),
                    ctx,
                    input.device_id,
                )),
                None => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::Unauthorized,
                    "authentication required",
                    None,
                )),
            }
        }

        // =================================================================
        // Extensibility install kernel (local plugin records)
        // =================================================================
        "extensibility_list_sources" => extensibility_command_result(
            crate::interface::tauri_commands::extensibility::extensibility_list_sources(),
        ),
        "extensibility_register_source" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::extensibility::RegisterSourceInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            extensibility_command_result(
                crate::interface::tauri_commands::extensibility::extensibility_register_source(input),
            )
        }
        "extensibility_remove_source" => {
            let source_id = string_arg(&args, "id", "id");
            extensibility_command_result(
                crate::interface::tauri_commands::extensibility::extensibility_remove_source(
                    source_id,
                ),
            )
        }
        "extensibility_list_installed" => extensibility_command_result(
            crate::interface::tauri_commands::extensibility::extensibility_list_installed(),
        ),
        "extensibility_get_installed" => {
            let plugin_id = string_arg(&args, "id", "id");
            extensibility_command_result(
                crate::interface::tauri_commands::extensibility::extensibility_get_installed(
                    plugin_id,
                ),
            )
        }
        "extensibility_install" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::extensibility::InstallPluginInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            extensibility_command_result(
                crate::interface::tauri_commands::extensibility::extensibility_install(input),
            )
        }
        "extensibility_install_from_source" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::extensibility::InstallFromSourceInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            extensibility_command_result(
                crate::interface::tauri_commands::extensibility::extensibility_install_from_source(
                    input,
                ),
            )
        }
        "extensibility_uninstall" => {
            let plugin_id = string_arg(&args, "id", "id");
            extensibility_command_result(
                crate::interface::tauri_commands::extensibility::extensibility_uninstall(plugin_id),
            )
        }
        "extensibility_set_state" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::extensibility::SetStateInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            extensibility_command_result(
                crate::interface::tauri_commands::extensibility::extensibility_set_state(input),
            )
        }
        "extensibility_kernel_info" => extensibility_command_result(
            crate::interface::tauri_commands::extensibility::extensibility_kernel_info(),
        ),
        "extensibility_resolve_applet" => {
            let plugin_id = string_arg(&args, "id", "id");
            let app = match runtime.app_handle("extensibility_resolve_applet") {
                Ok(app) => app,
                Err(error) => return error,
            };
            extensibility_command_result(
                crate::interface::tauri_commands::extensibility::extensibility_resolve_applet(
                    plugin_id,
                    app,
                ),
            )
        }

        // =================================================================
        // MCP
        // =================================================================
        "mcp_list_servers" => match gateway_mcp_identity(state) {
            Ok((actor_ptid, token)) => to_json(app_mcp::mcp_station_list_servers(
                state.station.client(),
                &actor_ptid,
                &token,
            )),
            Err(error) => error,
        },
        "mcp_get_server" => {
            let input = match parse_args::<McpNameInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match gateway_mcp_identity(state) {
                Ok((actor_ptid, token)) => to_json(app_mcp::mcp_station_get_server(
                    state.station.client(),
                    &actor_ptid,
                    &token,
                    input,
                )),
                Err(error) => error,
            }
        }
        "mcp_create_server" => {
            let input = match parse_args::<McpCreateInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let (actor_ptid, token) = match gateway_mcp_identity(state) {
                Ok(identity) => identity,
                Err(error) => return error,
            };
            to_json(app_mcp::mcp_station_create_server(
                state.station.client(),
                &actor_ptid,
                &token,
                input,
            ))
        }
        "mcp_update_server" => {
            let input = match parse_args::<McpUpdateInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let (actor_ptid, token) = match gateway_mcp_identity(state) {
                Ok(identity) => identity,
                Err(error) => return error,
            };
            to_json(app_mcp::mcp_station_update_server(
                state.station.client(),
                &actor_ptid,
                &token,
                input,
            ))
        }
        "mcp_delete_server" => {
            let input = match parse_args::<McpNameInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let (actor_ptid, token) = match gateway_mcp_identity(state) {
                Ok(identity) => identity,
                Err(error) => return error,
            };
            to_json(app_mcp::mcp_station_delete_server(
                state.station.client(),
                &actor_ptid,
                &token,
                input,
            ))
        }
        "mcp_toggle_server" => {
            let input = match parse_args::<McpToggleInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let (actor_ptid, token) = match gateway_mcp_identity(state) {
                Ok(identity) => identity,
                Err(error) => return error,
            };
            to_json(app_mcp::mcp_station_toggle_server(
                state.station.client(),
                &actor_ptid,
                &token,
                input,
            ))
        }
        "mcp_refresh_server" => {
            let input = match parse_args::<McpNameInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let (actor_ptid, token) = match gateway_mcp_identity(state) {
                Ok(identity) => identity,
                Err(error) => return error,
            };
            to_json(app_mcp::mcp_station_refresh_server(
                state.station.client(),
                &actor_ptid,
                &token,
                input,
            ))
        }
        "agent_capability_operation_get" => {
            let input = match parse_args::<app_capability_authority::EncodedRequestInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match gateway_mcp_identity(state) {
                Ok((_, token)) => to_json(app_capability_authority::get_operation(
                    state.station.client(),
                    input,
                    &token,
                )),
                Err(error) => error,
            }
        }
        "agent_capability_operation_cancel" => {
            let input = match parse_args::<app_capability_authority::EncodedRequestInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match gateway_mcp_identity(state) {
                Ok((_, token)) => to_json(app_capability_authority::cancel_operation(
                    state.station.client(),
                    input,
                    &token,
                )),
                Err(error) => error,
            }
        }
        "agent_capability_operation_reconcile" => {
            let input = match parse_args::<app_capability_authority::EncodedRequestInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match gateway_mcp_identity(state) {
                Ok((_, token)) => to_json(app_capability_authority::reconcile_operation(
                    state.station.client(),
                    input,
                    &token,
                )),
                Err(error) => error,
            }
        }
        "agent_capability_operation_takeover" => {
            let input = match parse_args::<app_capability_authority::EncodedRequestInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match gateway_mcp_identity(state) {
                Ok((_, token)) => to_json(app_capability_authority::take_over_operation(
                    state.station.client(),
                    input,
                    &token,
                )),
                Err(error) => error,
            }
        }
        "agent_capability_operation_cleanup_takeover" => {
            let input = match parse_args::<app_capability_authority::EncodedRequestInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match gateway_mcp_identity(state) {
                Ok((_, token)) => to_json(app_capability_authority::take_over_operation_cleanup(
                    state.station.client(),
                    input,
                    &token,
                )),
                Err(error) => error,
            }
        }
        // User scheduled jobs are Station-authoritative; the Desktop Tauri
        // commands proxy /agent/scheduled-job/* with an authenticated token.
        // The stateless web gateway intentionally exposes no fake surface.

        // =================================================================
        // Channels
        // =================================================================
        "channels_list_bindings" => {
            dispatch_channel_operation(args, state, app_channels::list_bindings)
        }
        "channels_create_binding" => {
            dispatch_channel_operation(args, state, app_channels::create_binding)
        }
        "channels_update_binding" => {
            dispatch_channel_operation(args, state, app_channels::update_binding)
        }
        "channels_delete_binding" => {
            dispatch_channel_operation(args, state, app_channels::delete_binding)
        }
        "channels_start_binding" => {
            dispatch_channel_operation(args, state, app_channels::start_binding)
        }
        "channels_stop_binding" => {
            dispatch_channel_operation(args, state, app_channels::stop_binding)
        }
        "channels_set_default_binding" => {
            dispatch_channel_operation(args, state, app_channels::set_default_binding)
        }
        "channels_validate_app" => {
            dispatch_channel_operation(args, state, app_channels::validate_app)
        }
        "channels_check_health" => {
            dispatch_channel_operation(args, state, app_channels::check_health)
        }
        "channels_start_requester_authorization" => {
            dispatch_channel_operation(args, state, app_channels::start_requester_authorization)
        }
        "channels_get_requester_authorization" => {
            dispatch_channel_operation(args, state, app_channels::get_requester_authorization)
        }
        "channels_refresh_requester_authorization" => {
            dispatch_channel_operation(args, state, app_channels::refresh_requester_authorization)
        }
        "channels_revoke_requester_authorization" => {
            dispatch_channel_operation(args, state, app_channels::revoke_requester_authorization)
        }
        "channels_cancel_requester_authorization" => {
            dispatch_channel_operation(args, state, app_channels::cancel_requester_authorization)
        }
        "channels_list_routes" => {
            dispatch_channel_operation(args, state, app_channels::list_routes)
        }
        "channels_upsert_route" => {
            dispatch_channel_operation(args, state, app_channels::upsert_route)
        }
        "channels_delete_route" => {
            dispatch_channel_operation(args, state, app_channels::delete_route)
        }
        "channels_list_member_access" => {
            dispatch_channel_operation(args, state, app_channels::list_member_access)
        }
        "channels_decide_member_access" => {
            dispatch_channel_operation(args, state, app_channels::decide_member_access)
        }
        "channels_list_chats" => dispatch_channel_operation(args, state, app_channels::list_chats),
        "channels_list_automations" => {
            dispatch_channel_operation(args, state, app_channels::list_automations)
        }
        "channels_upsert_automation" => {
            dispatch_channel_operation(args, state, app_channels::upsert_automation)
        }
        "channels_delete_automation" => {
            dispatch_channel_operation(args, state, app_channels::delete_automation)
        }
        "channels_run_automation" => {
            dispatch_channel_operation(args, state, app_channels::run_automation)
        }
        "channels_send_message" => {
            dispatch_channel_operation(args, state, app_channels::send_message)
        }
        "channels_list_events" => {
            dispatch_channel_operation(args, state, app_channels::list_events)
        }
        "channels_get_stats" => dispatch_channel_operation(args, state, app_channels::get_stats),
        "channels_retry_delivery" => {
            dispatch_channel_operation(args, state, app_channels::retry_delivery)
        }
        "channels_export_diagnostics" => {
            dispatch_channel_operation(args, state, app_channels::export_diagnostics)
        }
        "channels_start_provisioning" => {
            dispatch_channel_operation(args, state, app_channels::start_provisioning)
        }
        "channels_poll_provisioning" => {
            dispatch_channel_operation(args, state, app_channels::poll_provisioning)
        }
        "channels_confirm_provisioning" => {
            dispatch_channel_operation(args, state, app_channels::confirm_provisioning)
        }
        "channels_continue_provisioning" => {
            dispatch_channel_operation(args, state, app_channels::continue_provisioning)
        }
        "channels_cancel_provisioning" => {
            dispatch_channel_operation(args, state, app_channels::cancel_provisioning)
        }

        // =================================================================
        // OAuth2 (no state)
        // =================================================================
        "oauth2_list_providers" => to_json(app_oauth2::oauth2_list_providers()),
        "oauth2_get_provider" => {
            let input = match parse_args::<OAuthIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_oauth2::oauth2_get_provider(input))
        }
        "oauth2_get_credential_info" => {
            let input = match parse_args::<OAuthIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_oauth2::oauth2_get_credential_info(input))
        }
        "oauth2_set_credentials" => {
            let input = match parse_args::<OAuthSetCredentialsInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_oauth2::oauth2_set_credentials(input))
        }
        "oauth2_authorize" => {
            let input = match parse_args::<OAuthAuthorizeInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_oauth2::oauth2_authorize(input))
        }
        "oauth2_list_connections" => match gateway_mcp_identity(state) {
            Ok((actor_ptid, _)) => to_json(app_oauth2::oauth2_list_connections(&actor_ptid)),
            Err(error) => error,
        },
        "oauth2_sync_connector_manifests" => match gateway_mcp_identity(state) {
            Ok((actor_ptid, token)) => to_json(app_oauth2::sync_connector_manifests(
                state.station.client(),
                &actor_ptid,
                &token,
            )),
            Err(error) => error,
        },
        "oauth2_get_connection" => {
            let input = match parse_args::<OAuthIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match gateway_mcp_identity(state) {
                Ok((actor_ptid, _)) => {
                    to_json(app_oauth2::oauth2_get_connection(&actor_ptid, input))
                }
                Err(error) => error,
            }
        }
        "oauth2_disconnect" => {
            let input = match parse_args::<OAuthIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match gateway_mcp_identity(state) {
                Ok((actor_ptid, token)) => to_json(app_oauth2::oauth2_disconnect(
                    state.station.client(),
                    &actor_ptid,
                    &token,
                    input,
                )),
                Err(error) => error,
            }
        }
        "oauth2_refresh_token" => {
            let input = match parse_args::<OAuthIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match gateway_mcp_identity(state) {
                Ok((actor_ptid, _)) => {
                    to_json(app_oauth2::oauth2_refresh_token(&actor_ptid, input))
                }
                Err(error) => error,
            }
        }
        "oauth2_call_resource" => {
            let input = match parse_args::<OAuthResourceInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match gateway_mcp_identity(state) {
                Ok((actor_ptid, _)) => {
                    to_json(app_oauth2::oauth2_call_resource(&actor_ptid, input))
                }
                Err(error) => error,
            }
        }
        "oauth2_reload" => to_json(app_oauth2::oauth2_reload()),
        "oauth2_get_page" => {
            let input = match parse_args::<OAuthIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_oauth2::oauth2_get_page(input))
        }
        "oauth2_start_loopback" => {
            let input = match parse_args::<OAuthLoopbackStartInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let connector_authorization = match input.purpose.as_str() {
                "account_login" => None,
                "connector_link" => match gateway_mcp_identity(state) {
                    Ok((actor_ptid, token)) => {
                        Some(app_oauth2::OAuthConnectorAuthorization { actor_ptid, token })
                    }
                    Err(error) => return error,
                },
                _ => {
                    return to_json(AppResult::<StubPayload>::fail(
                        ErrorCode::InvalidArgument,
                        "purpose must be account_login or connector_link",
                        None,
                    ))
                }
            };
            to_json(app_oauth2::oauth2_start_loopback(
                &state.station,
                input,
                state.i18n.clone(),
                connector_authorization,
            ))
        }
        "oauth2_poll_loopback" => {
            let input = match parse_args::<OAuthLoopbackPollInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_oauth2::oauth2_poll_loopback(
                state.station.client(),
                input,
            ))
        }
        "oauth2_resume_loopback" => {
            let input = match parse_args::<OAuthLoopbackPollInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_oauth2::oauth2_resume_loopback(
                state.station.client(),
                input,
            ))
        }
        "oauth2_cancel_loopback" => {
            let input = match parse_args::<OAuthLoopbackPollInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_oauth2::oauth2_cancel_loopback(
                state.station.client(),
                input,
            ))
        }

        // =================================================================
        // Account (no state)
        // =================================================================
        "account_list" => to_json(app_account::account_list()),
        "account_get_active" => to_json(app_account::account_get_active()),
        "account_get_device_id" => {
            let actor_ptid = match actor_ptid_from_state(state) {
                Some(id) if !id.trim().is_empty() => id,
                Some(_) | None => {
                    return to_json(AppResult::<StubPayload>::fail(
                        ErrorCode::Unauthorized,
                        "authentication required",
                        None,
                    ));
                }
            };
            match device_install::get_or_create_device_id() {
                Ok(device_id) => {
                    state.station.client().set_device_id(device_id.clone());
                    to_json(AppResult::success(StubPayload {
                        command: "account_get_device_id".to_string(),
                        status: json!({ "device_id": device_id }).to_string(),
                    }))
                }
                Err(e) => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::InternalError,
                    format!("device_id: {e}"),
                    None,
                )),
            }
        }
        "account_switch" => {
            let acceptance_hold_ms = args
                .get("acceptance_hold_ms")
                .and_then(Value::as_u64)
                .unwrap_or_default()
                .min(1_000);
            #[cfg(feature = "acceptance-webdriver")]
            let acceptance_fail_identity_commit = args
                .get("acceptance_fail_identity_commit")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let input = match parse_args::<AccountIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let _attempt = IdentityTransitionAttempt::enter();
            let _transition = match state.identity_transition.lock() {
                Ok(guard) => guard,
                Err(_) => {
                    return to_json(AppResult::<AuthSessionPayload>::fail(
                        ErrorCode::InternalError,
                        "Failed to coordinate identity transition",
                        None,
                    ))
                }
            };
            if acceptance_hold_ms > 0 {
                std::thread::sleep(std::time::Duration::from_millis(acceptance_hold_ms));
            }
            let previous_identity_state = match crate::infrastructure::auth_identity::read_state() {
                Ok(identity_state) => identity_state,
                Err(error) => {
                    return to_json(AppResult::<AuthSessionPayload>::fail(
                        ErrorCode::InternalError,
                        error,
                        None,
                    ))
                }
            };
            let previous_session = gateway_session(state);
            let prevalidated = match app_auth::prepare_account_switch_session(&input.id) {
                Ok(prevalidated) => prevalidated,
                Err(error) => return to_json(error),
            };
            let prepared = match app_auth::acquire_account_switch_session(
                state.station.client(),
                prevalidated,
            ) {
                Ok(prepared) => prepared,
                Err(error) => return to_json(error),
            };
            if let Err(error) = app_auth::persist_prepared_account_switch_session(&prepared) {
                return to_json(error);
            }
            #[cfg(feature = "acceptance-webdriver")]
            if acceptance_fail_identity_commit {
                return to_json(AppResult::<AuthSessionPayload>::fail(
                    ErrorCode::InternalError,
                    "Failed to commit authenticated identity",
                    Some(json!({
                        "command": "account_switch",
                        "reason": "identity_commit_failed",
                    })),
                ));
            }
            let engine_existed = match state.messaging_engines.get(&prepared.account_id) {
                Ok(engine) => engine.is_some(),
                Err(error) => {
                    return to_json(AppResult::<AuthSessionPayload>::fail(
                        ErrorCode::InternalError,
                        error,
                        None,
                    ))
                }
            };
            if let Err(error) = app_auth::prepare_messaging_profile(
                state,
                &prepared.account_id,
                &prepared.actor_ptid,
                &prepared.token,
            ) {
                return to_json(AppResult::<AuthSessionPayload>::fail(
                    ErrorCode::InternalError,
                    format!("Failed to prepare messaging identity: {error}"),
                    None,
                ));
            }
            let switched = app_account::account_switch(input);
            if !switched.ok {
                let _ = crate::infrastructure::auth_identity::write_state(&previous_identity_state);
                if !engine_existed {
                    let _ = app_auth::deactivate_messaging_profile(state, &prepared.account_id);
                }
                return to_json(switched);
            }
            let binding = match state.sessions.try_bind_exclusive(
                crate::domain::identity::ActiveSession::new(
                    HTTP_GATEWAY_SESSION_LABEL,
                    prepared.account_id.clone(),
                    crate::domain::identity::ActorRef::new_person(prepared.actor_ptid.clone()),
                    prepared.token.clone(),
                ),
            ) {
                Ok(binding) => binding,
                Err(error) => {
                    let _ =
                        crate::infrastructure::auth_identity::write_state(&previous_identity_state);
                    if !engine_existed {
                        let _ = app_auth::deactivate_messaging_profile(state, &prepared.account_id);
                    }
                    return to_json(AppResult::<AuthSessionPayload>::fail(
                        ErrorCode::InternalError,
                        format!("Failed to bind authenticated identity: {error}"),
                        Some(json!({
                            "command": "account_switch",
                            "reason": "identity_commit_failed",
                        })),
                    ));
                }
            };
            if let Err(error) = app_auth::activate_messaging_profile_worker(
                state,
                &prepared.account_id,
                &prepared.token,
            ) {
                let _ = state.sessions.rollback_exclusive(binding);
                let _ = crate::infrastructure::auth_identity::write_state(&previous_identity_state);
                if !engine_existed {
                    let _ = app_auth::deactivate_messaging_profile(state, &prepared.account_id);
                }
                return to_json(AppResult::<AuthSessionPayload>::fail(
                    ErrorCode::InternalError,
                    format!("Failed to activate messaging identity: {error}"),
                    Some(json!({
                        "command": "account_switch",
                        "reason": "identity_commit_failed",
                    })),
                ));
            }
            if let Some(previous) = previous_session {
                if previous.account_id != prepared.account_id {
                    if let Err(error) =
                        app_auth::deactivate_messaging_profile(state, &previous.account_id)
                    {
                        let _ = state.sessions.rollback_exclusive(binding);
                        let _ = crate::infrastructure::auth_identity::write_state(
                            &previous_identity_state,
                        );
                        let _ = app_auth::deactivate_messaging_profile(state, &prepared.account_id);
                        return to_json(AppResult::<AuthSessionPayload>::fail(
                            ErrorCode::InternalError,
                            format!("Failed to detach previous messaging identity: {error}"),
                            Some(json!({
                                "command": "account_switch",
                                "reason": "identity_commit_failed",
                            })),
                        ));
                    }
                }
            }
            let _ = binding.into_kicked();
            to_json(AppResult::success(prepared.payload))
        }
        "account_upsert_oauth" => {
            let input = match parse_args::<AccountUpsertOAuthInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_account::account_upsert_oauth(input))
        }
        "account_set_pin" => {
            let input = match parse_args::<AccountSetPinInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = gateway_session(state).map(|session| session.jwt);
            let account_id = input.account_id.clone();
            let result = app_account::account_set_pin(input, token.as_deref());
            if result.ok {
                crate::infrastructure::session_vault::purge_raw_session_for_account(&account_id);
            }
            to_json(result)
        }
        "account_unlock" => {
            let input = match parse_args::<AccountUnlockInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let _attempt = IdentityTransitionAttempt::enter();
            let _transition = match state.identity_transition.lock() {
                Ok(guard) => guard,
                Err(_) => {
                    return to_json(AppResult::<AuthSessionPayload>::fail(
                        ErrorCode::InternalError,
                        "Failed to coordinate identity transition",
                        None,
                    ))
                }
            };
            let result = app_account::account_unlock(input.clone());
            if !result.ok {
                return serde_json::to_value(&result).unwrap_or(json!({"ok": false}));
            }
            let token = result
                .data
                .as_ref()
                .and_then(|d| serde_json::from_str::<serde_json::Value>(&d.status).ok())
                .and_then(|v| {
                    v.get("token")
                        .and_then(|t| t.as_str())
                        .map(|s| s.to_string())
                });
            if let Some(t) = token {
                let token =
                    match app_auth::takeover_station_session_token(state.station.client(), &t) {
                        Ok(token) => token,
                        Err(err) => {
                            if app_auth::station_verification_rejects_session(&err) {
                                let _ = crate::infrastructure::auth_identity::clear_account_session(
                                    &input.account_id,
                                );
                            }
                            return to_json(app_auth::session_takeover_failed::<
                                crate::contracts::AuthSessionPayload,
                            >(
                                err, Some(&input.account_id), None
                            ));
                        }
                    };
                let Some(actor_ptid) =
                    crate::infrastructure::session_vault::actor_ptid_for_account(&input.account_id)
                else {
                    return to_json(AppResult::<StubPayload>::fail(
                        ErrorCode::Unauthorized,
                        "account has no canonical actor PTID",
                        None,
                    ));
                };
                let previous_identity_state =
                    match crate::infrastructure::auth_identity::read_state() {
                        Ok(identity_state) => identity_state,
                        Err(error) => {
                            return to_json(AppResult::<AuthSessionPayload>::fail(
                                ErrorCode::InternalError,
                                error,
                                None,
                            ))
                        }
                    };
                let previous_session = gateway_session(state);
                let engine_existed = match state.messaging_engines.get(&input.account_id) {
                    Ok(engine) => engine.is_some(),
                    Err(error) => {
                        return to_json(AppResult::<AuthSessionPayload>::fail(
                            ErrorCode::InternalError,
                            error,
                            None,
                        ))
                    }
                };
                let session =
                    crate::domain::auth::session::from_station_response(actor_ptid, token.clone());
                if let Err(error) = app_auth::prepare_messaging_profile(
                    state,
                    &input.account_id,
                    &session.actor_ptid,
                    &session.token,
                ) {
                    return to_json(AppResult::<AuthSessionPayload>::fail(
                        ErrorCode::InternalError,
                        format!("Failed to prepare messaging identity: {error}"),
                        None,
                    ));
                }
                if let Err(error) =
                    crate::infrastructure::session_vault::save_encrypted_session_and_purge_raw(
                        &input.account_id,
                        &input.pin,
                        &token,
                    )
                {
                    if !engine_existed {
                        let _ = app_auth::deactivate_messaging_profile(state, &input.account_id);
                    }
                    return to_json(AppResult::<AuthSessionPayload>::fail(
                        ErrorCode::InternalError,
                        error,
                        None,
                    ));
                }
                let switched = app_account::account_switch(AccountIdInput {
                    id: input.account_id.clone(),
                });
                if !switched.ok {
                    let _ =
                        crate::infrastructure::auth_identity::write_state(&previous_identity_state);
                    if !engine_existed {
                        let _ = app_auth::deactivate_messaging_profile(state, &input.account_id);
                    }
                    return to_json(switched);
                }
                let binding = match state.sessions.try_bind_exclusive(
                    crate::domain::identity::ActiveSession::new(
                        HTTP_GATEWAY_SESSION_LABEL,
                        input.account_id.clone(),
                        crate::domain::identity::ActorRef::new_person(session.actor_ptid.clone()),
                        session.token.clone(),
                    ),
                ) {
                    Ok(binding) => binding,
                    Err(error) => {
                        let _ = crate::infrastructure::auth_identity::write_state(
                            &previous_identity_state,
                        );
                        if !engine_existed {
                            let _ =
                                app_auth::deactivate_messaging_profile(state, &input.account_id);
                        }
                        return to_json(AppResult::<AuthSessionPayload>::fail(
                            ErrorCode::InternalError,
                            format!("Failed to bind authenticated identity: {error}"),
                            None,
                        ));
                    }
                };
                if let Err(error) = app_auth::activate_messaging_profile_worker(
                    state,
                    &input.account_id,
                    &session.token,
                ) {
                    let _ = state.sessions.rollback_exclusive(binding);
                    let _ =
                        crate::infrastructure::auth_identity::write_state(&previous_identity_state);
                    if !engine_existed {
                        let _ = app_auth::deactivate_messaging_profile(state, &input.account_id);
                    }
                    return to_json(AppResult::<AuthSessionPayload>::fail(
                        ErrorCode::InternalError,
                        format!("Failed to activate messaging identity: {error}"),
                        None,
                    ));
                }
                if let Some(previous) = previous_session {
                    if previous.account_id != input.account_id {
                        let _ = app_auth::deactivate_messaging_profile(state, &previous.account_id);
                    }
                }
                let _ = binding.into_kicked();
                let profile = crate::infrastructure::auth_identity::find_profile_by_actor_ptid(
                    &session.actor_ptid,
                );
                let (p_name, p_email, p_avatar, p_local_avatar, p_method) = match &profile {
                    Some(p) => (
                        Some(p.name.clone()).filter(|v| !v.is_empty()),
                        Some(p.email.clone()).filter(|v| !v.is_empty()),
                        Some(p.avatar_url.clone()).filter(|v| !v.is_empty()),
                        p.avatar_local_path.clone().filter(|v| !v.is_empty()),
                        Some(p.provider.clone()),
                    ),
                    None => (None, None, None, None, None),
                };
                return to_json(AppResult::success(crate::contracts::AuthSessionPayload {
                    command: "account_unlock".to_string(),
                    status: "authenticated".to_string(),
                    actor_ptid: Some(session.actor_ptid),
                    session_activation_id: None,
                    session_token: Some(token),
                    name: p_name,
                    email: p_email,
                    avatar_url: p_avatar,
                    avatar_local_path: p_local_avatar,
                    login_method: p_method,
                }));
            }
            serde_json::to_value(&result).unwrap_or(json!({"ok": false}))
        }
        "account_relink_pin" => {
            let input = match parse_args::<AccountUnlockInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = gateway_session(state).map(|session| session.jwt);
            let account_id = input.account_id.clone();
            let result = app_account::account_relink_pin(input, token.as_deref());
            if result.ok {
                crate::infrastructure::session_vault::purge_raw_session_for_account(&account_id);
            }
            to_json(result)
        }
        "account_list_restorable" => to_json(app_account::account_list_restorable()),
        "account_clear_session" => {
            let input = match parse_args::<AccountIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match crate::infrastructure::auth_identity::clear_account_session(&input.id) {
                Ok(()) => to_json(AppResult::success(StubPayload {
                    command: "account_clear_session".to_string(),
                    status: "ok".to_string(),
                })),
                Err(e) => to_json(AppResult::<StubPayload>::fail(
                    ErrorCode::InternalError,
                    format!("clear_account_session: {e}"),
                    None,
                )),
            }
        }
        "account_remove_pin" => {
            let input = match parse_args::<AccountRemovePinInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            to_json(app_account::account_remove_pin(input))
        }

        // =================================================================
        // Memory (state-dependent Station API)
        // =================================================================
        "memory_list" => {
            let input = match parse_args::<MemoryListInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            to_json(app_memory::memory_list(
                state.station.client(),
                input,
                &token,
            ))
        }
        // Headless bridge: agent-scoped memory candidates + review gate.
        // Distinct from the generic memory_* arms; these carry agent_id and
        // the candidate status filter used by the O08 confirmation dock.
        "agent_memory_list" => {
            let input =
                match parse_args::<app_agent_growth::AgentMemoryListInput>(args) {
                    Ok(v) => v,
                    Err(e) => return e,
                };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_growth::agent_memory_list(
                state.station.client(),
                input,
                &token,
            ))
        }
        "agent_memory_review" => {
            let input =
                match parse_args::<app_agent_growth::AgentMemoryReviewInput>(args) {
                    Ok(v) => v,
                    Err(e) => return e,
                };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json(app_agent_growth::agent_memory_review(
                state.station.client(),
                input,
                &token,
            ))
        }
        "memory_get" => {
            let input = match parse_args::<MemoryIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            to_json(app_memory::memory_get(
                state.station.client(),
                input,
                &token,
            ))
        }
        "memory_delete" => {
            let input = match parse_args::<MemoryIdInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            to_json(app_memory::memory_delete(
                state.station.client(),
                input,
                &token,
            ))
        }
        "memory_search" => {
            let input = match parse_args::<MemorySearchInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            to_json(app_memory::memory_search(
                state.station.client(),
                input,
                &token,
            ))
        }
        "memory_persona" => {
            let input = match parse_args::<MemoryPersonaInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            to_json(app_memory::memory_persona(
                state.station.client(),
                input,
                &token,
            ))
        }
        "memory_stats" => {
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            to_json(app_memory::memory_stats(state.station.client(), &token))
        }
        "memory_events" => {
            let input = match parse_args::<MemoryEventsInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            to_json(app_memory::memory_events(
                state.station.client(),
                input,
                &token,
            ))
        }
        "memory_export" => {
            let input = match parse_args::<MemoryExportInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            to_json(app_memory::memory_export(
                state.station.client(),
                input,
                &token,
            ))
        }
        "memory_import" => {
            let input = match parse_args::<MemoryImportInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            to_json(app_memory::memory_import(
                state.station.client(),
                input,
                &token,
            ))
        }
        "memory_embedding_status" => {
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            to_json(app_memory::memory_embedding_status(
                state.station.client(),
                &token,
            ))
        }
        "memory_reembed" => {
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            to_json(app_memory::memory_reembed(state.station.client(), &token))
        }

        // =================================================================
        // Social Friend Requests (state-dependent, station proto API)
        // =================================================================
        "social_friend_request_send" => {
            let input = match parse_args::<SocialFriendRequestSendInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let (account_id, actor_ptid, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            if input.receiver_ptid.trim().is_empty()
                || input.receiver_home_station_peer_id.trim().is_empty()
                || input.federation_id.trim().is_empty()
            {
                return to_json(AppResult::<Vec<u8>>::fail(
                    ErrorCode::InvalidArgument,
                    "receiver_ptid, receiver_home_station_peer_id, and federation_id are required",
                    None,
                ));
            }
            let sender_home_station_peer_id = match state.station.client().active_station_peer_id()
            {
                Some(peer_id) => peer_id,
                None => {
                    return to_json(AppResult::<Vec<u8>>::fail(
                        ErrorCode::InternalError,
                        "active Station peer ID is unavailable",
                        None,
                    ));
                }
            };
            let command =
                match crate::interface::tauri_commands::social::sign_friend_request_command(
                    state.station.client(),
                    state,
                    &account_id,
                    &actor_ptid,
                    crate::interface::tauri_commands::social::FriendRequestCommandInput {
                        request_id: Ulid::new().to_string(),
                        action: model::social::FriendRequestAction::Send,
                        sender_ptid: actor_ptid.clone(),
                        receiver_ptid: input.receiver_ptid,
                        sender_home_station_peer_id,
                        receiver_home_station_peer_id: input.receiver_home_station_peer_id,
                        message: input.message.unwrap_or_default(),
                        federation_id: input.federation_id,
                    },
                ) {
                    Ok(command) => command,
                    Err(error) => {
                        return to_json(AppResult::<Vec<u8>>::fail(
                            ErrorCode::InternalError,
                            error,
                            None,
                        ));
                    }
                };
            let device_id =
                match crate::interface::tauri_commands::social::friend_request_command_device_id(
                    &command,
                ) {
                    Ok(device_id) => device_id.to_string(),
                    Err(error) => {
                        return to_json(AppResult::<Vec<u8>>::fail(
                            ErrorCode::InternalError,
                            error,
                            None,
                        ));
                    }
                };
            let req = model::social::SendSocialFriendRequestRequest {
                command: Some(command),
            };
            let resp = match state.station.client().request_proto_for_device::<
                model::social::SendSocialFriendRequestRequest,
                model::social::SendSocialFriendRequestResponse,
            >(
                Method::POST,
                "/api/v1/social/friend-request/send",
                &token,
                None,
                Some(&req),
                &device_id,
            ) {
                Ok(r) => r,
                Err(e) => return to_json(e.into_app_result::<Vec<u8>>("Station request failed")),
            };
            to_json(AppResult::success(resp.encode_to_vec()))
        }
        "social_friend_request_accept" => {
            let input = match parse_args::<SocialFriendRequestAcceptInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let (account_id, actor_ptid, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            if input.request_id.trim().is_empty()
                || input.sender_ptid.trim().is_empty()
                || input.sender_home_station_peer_id.trim().is_empty()
                || input.federation_id.trim().is_empty()
            {
                return to_json(AppResult::<Vec<u8>>::fail(
                    ErrorCode::InvalidArgument,
                    "friend request acceptance context is incomplete",
                    None,
                ));
            }
            let receiver_home_station_peer_id =
                match state.station.client().active_station_peer_id() {
                    Some(peer_id) => peer_id,
                    None => {
                        return to_json(AppResult::<Vec<u8>>::fail(
                            ErrorCode::InternalError,
                            "active Station peer ID is unavailable",
                            None,
                        ));
                    }
                };
            let command =
                match crate::interface::tauri_commands::social::sign_friend_request_command(
                    state.station.client(),
                    state,
                    &account_id,
                    &actor_ptid,
                    crate::interface::tauri_commands::social::FriendRequestCommandInput {
                        request_id: input.request_id,
                        action: model::social::FriendRequestAction::Accept,
                        sender_ptid: input.sender_ptid,
                        receiver_ptid: actor_ptid.clone(),
                        sender_home_station_peer_id: input.sender_home_station_peer_id,
                        receiver_home_station_peer_id,
                        // Decision commands sign an empty message; the
                        // signer enforces the Station decision contract.
                        message: String::new(),
                        federation_id: input.federation_id,
                    },
                ) {
                    Ok(command) => command,
                    Err(error) => {
                        return to_json(AppResult::<Vec<u8>>::fail(
                            ErrorCode::InternalError,
                            error,
                            None,
                        ));
                    }
                };
            let device_id =
                match crate::interface::tauri_commands::social::friend_request_command_device_id(
                    &command,
                ) {
                    Ok(device_id) => device_id.to_string(),
                    Err(error) => {
                        return to_json(AppResult::<Vec<u8>>::fail(
                            ErrorCode::InternalError,
                            error,
                            None,
                        ));
                    }
                };
            let req = model::social::AcceptSocialFriendRequestRequest {
                command: Some(command),
            };
            let resp = match state.station.client().request_proto_for_device::<
                model::social::AcceptSocialFriendRequestRequest,
                model::social::AcceptSocialFriendRequestResponse,
            >(
                Method::POST,
                "/api/v1/social/friend-request/accept",
                &token,
                None,
                Some(&req),
                &device_id,
            ) {
                Ok(r) => r,
                Err(e) => return to_json(e.into_app_result::<Vec<u8>>("Station request failed")),
            };
            to_json(AppResult::success(resp.encode_to_vec()))
        }
        "social_friend_request_reject" => {
            let input = match parse_args::<SocialFriendRequestRejectInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let (account_id, actor_ptid, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            if input.request_id.trim().is_empty()
                || input.sender_ptid.trim().is_empty()
                || input.sender_home_station_peer_id.trim().is_empty()
                || input.federation_id.trim().is_empty()
            {
                return to_json(AppResult::<Vec<u8>>::fail(
                    ErrorCode::InvalidArgument,
                    "friend request rejection context is incomplete",
                    None,
                ));
            }
            let receiver_home_station_peer_id =
                match state.station.client().active_station_peer_id() {
                    Some(peer_id) => peer_id,
                    None => {
                        return to_json(AppResult::<Vec<u8>>::fail(
                            ErrorCode::InternalError,
                            "active Station peer ID is unavailable",
                            None,
                        ));
                    }
                };
            let command =
                match crate::interface::tauri_commands::social::sign_friend_request_command(
                    state.station.client(),
                    state,
                    &account_id,
                    &actor_ptid,
                    crate::interface::tauri_commands::social::FriendRequestCommandInput {
                        request_id: input.request_id,
                        action: model::social::FriendRequestAction::Reject,
                        sender_ptid: input.sender_ptid,
                        receiver_ptid: actor_ptid.clone(),
                        sender_home_station_peer_id: input.sender_home_station_peer_id,
                        receiver_home_station_peer_id,
                        // Decision commands sign an empty message; the
                        // signer enforces the Station decision contract.
                        message: String::new(),
                        federation_id: input.federation_id,
                    },
                ) {
                    Ok(command) => command,
                    Err(error) => {
                        return to_json(AppResult::<Vec<u8>>::fail(
                            ErrorCode::InternalError,
                            error,
                            None,
                        ));
                    }
                };
            let device_id =
                match crate::interface::tauri_commands::social::friend_request_command_device_id(
                    &command,
                ) {
                    Ok(device_id) => device_id.to_string(),
                    Err(error) => {
                        return to_json(AppResult::<Vec<u8>>::fail(
                            ErrorCode::InternalError,
                            error,
                            None,
                        ));
                    }
                };
            let req = model::social::RejectSocialFriendRequestRequest {
                command: Some(command),
            };
            let resp = match state.station.client().request_proto_for_device::<
                model::social::RejectSocialFriendRequestRequest,
                model::social::RejectSocialFriendRequestResponse,
            >(
                Method::POST,
                "/api/v1/social/friend-request/reject",
                &token,
                None,
                Some(&req),
                &device_id,
            ) {
                Ok(r) => r,
                Err(e) => return to_json(e.into_app_result::<Vec<u8>>("Station request failed")),
            };
            to_json(AppResult::success(resp.encode_to_vec()))
        }
        "social_friend_request_list" => {
            let input = match parse_args::<SocialFriendRequestListInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            let mut query = Vec::new();
            if let Some(status) = input.status {
                query.push(("state", status.to_string()));
            }
            query.push(("limit", input.limit.unwrap_or(50).clamp(1, 200).to_string()));
            query.push(("offset", input.offset.unwrap_or(0).to_string()));
            let resp = match state
                .station
                .client()
                .request_proto::<(), model::social::ListSocialFriendRequestsResponse>(
                    Method::GET,
                    "/api/v1/social/friend-requests",
                    &token,
                    Some(&query),
                    None::<&()>,
                ) {
                Ok(r) => r,
                Err(e) => return to_json(e.into_app_result::<Vec<u8>>("Station request failed")),
            };
            to_json(AppResult::success(resp.encode_to_vec()))
        }
        // =================================================================
        // Notifications (state-dependent, station JSON API)
        // =================================================================
        "notification_list" => {
            let input = match parse_args::<NotificationListInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            let mut query: Vec<(&str, String)> = Vec::new();
            if let Some(cat) = input.category {
                query.push(("category", cat.to_string()));
            }
            if let Some(st) = input.status {
                query.push(("status", st.to_string()));
            }
            if let Some(ref c) = input.cursor {
                query.push(("cursor", c.clone()));
            }
            let limit = input.limit.unwrap_or(20);
            query.push(("limit", limit.to_string()));
            match station_request_json(
                state.station.client(),
                Method::GET,
                "/notification/list",
                &token,
                Some(&query),
                None,
            ) {
                Ok(data) => to_json(to_stub("notification_list", data)),
                Err(e) => e,
            }
        }
        "notification_unread_counts" => {
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            match station_request_json(
                state.station.client(),
                Method::GET,
                "/notification/unread-counts",
                &token,
                None,
                None,
            ) {
                Ok(data) => to_json(to_stub("notification_unread_counts", data)),
                Err(e) => e,
            }
        }
        "notification_mark_read" => {
            let input = match parse_args::<NotificationMarkReadInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            match station_request_json(
                state.station.client(),
                Method::POST,
                "/notification/mark-read",
                &token,
                None,
                Some(json!({"notification_ids": input.notification_ids})),
            ) {
                Ok(data) => to_json(to_stub("notification_mark_read", data)),
                Err(e) => e,
            }
        }
        "notification_mark_all_read" => {
            let input = match parse_args::<NotificationMarkAllReadInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            match station_request_json(
                state.station.client(),
                Method::POST,
                "/notification/mark-all-read",
                &token,
                None,
                Some(json!({"category": input.category.unwrap_or(0)})),
            ) {
                Ok(data) => to_json(to_stub("notification_mark_all_read", data)),
                Err(e) => e,
            }
        }
        "notification_delete" => {
            let input = match parse_args::<NotificationDeleteInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            match station_request_json(
                state.station.client(),
                Method::POST,
                "/notification/delete",
                &token,
                None,
                Some(json!({"notification_ids": input.notification_ids})),
            ) {
                Ok(data) => to_json(to_stub("notification_delete", data)),
                Err(e) => e,
            }
        }
        "notification_preferences" => {
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            match state
                .station
                .client()
                .request_proto::<(), model::notification::GetNotificationPreferencesResponse>(
                    Method::GET,
                    "/notification/preferences",
                    &token,
                    None,
                    None::<&()>,
                ) {
                Ok(response) => match response.snapshot {
                    Some(snapshot) if snapshot.notification_preferences_revision > 0 => {
                        to_json(to_stub(
                            "notification_preferences",
                            notification_preferences_snapshot_json(&snapshot),
                        ))
                    }
                    _ => to_json(AppResult::<StubPayload>::fail(
                        ErrorCode::InternalError,
                        "Station returned an invalid notification preference snapshot",
                        None,
                    )),
                },
                Err(error) => to_json(
                    error.into_app_result::<StubPayload>("Failed to load notification preferences"),
                ),
            }
        }
        "notification_preferences_update" => {
            let input = match parse_args::<NotificationPreferencesUpdateInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            let body = model::notification::UpdateNotificationPreferencesRequest {
                updates: input
                    .updates
                    .into_iter()
                    .map(|update| model::notification::NotificationPreferencePatch {
                        category: update.category,
                        enabled: update.enabled,
                        push_enabled: update.push_enabled,
                        sound_enabled: update.sound_enabled,
                    })
                    .collect(),
                observed_revision: input.observed_revision,
                idempotency_key: String::new(),
            };
            match state.station.client().request_proto::<
                model::notification::UpdateNotificationPreferencesRequest,
                model::notification::UpdateNotificationPreferencesResponse,
            >(
                Method::POST,
                "/notification/preferences",
                &token,
                None,
                Some(&body),
            ) {
                Ok(response) => {
                    let outcome =
                        model::notification::NotificationPreferencesUpdateOutcome::try_from(
                            response.outcome,
                        )
                        .unwrap_or(
                            model::notification::NotificationPreferencesUpdateOutcome::Unspecified,
                        );
                    match response.snapshot {
                        Some(snapshot)
                            if snapshot.notification_preferences_revision > 0
                                && !matches!(
                                    outcome,
                                    model::notification::NotificationPreferencesUpdateOutcome::Unspecified
                                ) =>
                        {
                            to_json(to_stub(
                                "notification_preferences_update",
                                json!({
                                    "outcome": outcome.as_str_name(),
                                    "snapshot": notification_preferences_snapshot_json(&snapshot),
                                }),
                            ))
                        }
                        _ => to_json(AppResult::<StubPayload>::fail(
                            ErrorCode::InternalError,
                            "Station returned an invalid notification preference outcome",
                            None,
                        )),
                    }
                }
                Err(error) => {
                    to_json(error.into_app_result::<StubPayload>(
                        "Failed to update notification preferences",
                    ))
                }
            }
        }
        "frontend_telemetry_upload" => {
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            frontend_telemetry_upload_with_token(state.station.client(), &token, args)
        }
        "frontend_telemetry_query" => {
            let token = match token_from_state(state) {
                Ok(token) => token,
                Err(error) => return error,
            };
            frontend_telemetry_query_with_token(state.station.client(), &token, args)
        }
        "frontend_telemetry_rollup_query" => {
            let token = match token_from_state(state) {
                Ok(token) => token,
                Err(error) => return error,
            };
            frontend_telemetry_rollup_query_with_token(state.station.client(), &token, args)
        }

        // =================================================================
        // Station registry (verified Station identity and route picker)
        // =================================================================
        "station_list" => {
            let reg = state.station.registry();
            let entries = reg.list();
            let active = reg.active_station_peer_id();
            let payload = station_list_payload(entries, active, state.station.binding().state());
            to_json(AppResult::success(StubPayload {
                command: "station_list".into(),
                status: serde_json::to_string(&payload).unwrap_or_default(),
            }))
        }
        "station_local_candidates" => to_json(
            crate::interface::tauri_commands::station::station_local_candidates_result(),
        ),
        "station_set_active" => {
            match parse_args::<crate::interface::tauri_commands::station::StationSelectionInput>(
                args,
            ) {
                Ok(input) => to_json(
                    crate::interface::tauri_commands::station::station_set_active_with_state(
                        input, state,
                    ),
                ),
                Err(error) => error,
            }
        }
        "station_binding_complete" => to_json(
            crate::interface::tauri_commands::station::station_binding_complete_authenticated(
                state,
                http_gateway_bearer_token(state).is_some(),
            ),
        ),
        "station_add" => {
            match parse_args::<crate::interface::tauri_commands::station::StationDiscoveryInput>(
                args,
            ) {
                Ok(input) => to_json(
                    crate::interface::tauri_commands::station::station_add_with_state(input, state),
                ),
                Err(error) => error,
            }
        }
        "station_remove" => {
            match parse_args::<crate::interface::tauri_commands::station::StationIdentityInput>(
                args,
            ) {
                Ok(input) => to_json(
                    crate::interface::tauri_commands::station::station_remove_with_state(
                        input, state,
                    ),
                ),
                Err(error) => error,
            }
        }
        "station_probe" => {
            match parse_args::<crate::interface::tauri_commands::station::StationDiscoveryInput>(
                args,
            ) {
                Ok(input) => to_json(
                    crate::interface::tauri_commands::station::station_probe_with_state(
                        input, state,
                    ),
                ),
                Err(error) => error,
            }
        }

        "keypackage_upload" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::key_exchange::KeyPackageUploadInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            let context = match gateway_key_exchange_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            to_json(
                crate::interface::tauri_commands::key_exchange::execute_keypackage_upload(
                    state.station.client(),
                    context,
                    input,
                ),
            )
        }
        "keypackage_fetch" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::key_exchange::KeyPackageFetchInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            let context = match gateway_key_exchange_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            to_json(
                crate::interface::tauri_commands::key_exchange::execute_keypackage_fetch(
                    state.station.client(),
                    context,
                    input,
                ),
            )
        }
        "keypackage_count" => {
            let context = match gateway_key_exchange_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            to_json(
                crate::interface::tauri_commands::key_exchange::execute_keypackage_count(
                    state.station.client(),
                    context,
                ),
            )
        }
        "device_list" => proxy_authenticated_station_json(
            state,
            reqwest::Method::GET,
            "/device/list",
            None,
            None,
            "device list",
        ),
        "device_revoke" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::conversation::DeviceRevokeInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            let context = match gateway_key_exchange_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            if input.device_id != context.device_id {
                return to_json(AppResult::<Value>::fail(
                    ErrorCode::Forbidden,
                    "revoked device does not match the active Messaging endpoint",
                    None,
                ));
            }
            let body = json!({
                "device_id": input.device_id,
                "observed_profile_version": input.observed_profile_version,
            });
            match state.station.client().request_json_auth_with_device_id(
                reqwest::Method::POST,
                "/device/revoke",
                &context.token,
                None,
                Some(&body),
                &context.device_id,
            ) {
                Ok(response) => to_json(AppResult::success(response)),
                Err(error) => to_json(AppResult::<Value>::fail(
                    ErrorCode::InternalError,
                    format!("device revoke: {error}"),
                    None,
                )),
            }
        }
        "dkx_send" => proxy_authenticated_station_json(
            state,
            reqwest::Method::POST,
            "/key-exchange/dkx/send",
            None,
            Some(json!({
                "recipient_ptid": args.get("recipient_ptid").and_then(|v| v.as_str()).unwrap_or(""),
                "recipient_station_peer_id": args.get("recipient_station_peer_id").and_then(|v| v.as_str()).unwrap_or(""),
                "session_id": args.get("session_id").and_then(|v| v.as_str()).unwrap_or(""),
                "kind": args.get("kind").and_then(|v| v.as_i64()).unwrap_or(0),
                "opaque_key_material": args.get("opaque_key_material").and_then(|v| v.as_str()).unwrap_or(""),
            })),
            "direct key exchange send",
        ),

        // =================================================================
        // Conversation (unified IM layer — station proxy)
        // =================================================================
        "conversation_list_events" => {
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            let conv_id = args
                .get("conversation_id")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let after_seq = args
                .get("after_seq")
                .and_then(|v| v.as_i64())
                .unwrap_or(0)
                .to_string();
            let limit = args
                .get("limit")
                .and_then(|v| v.as_i64())
                .unwrap_or(50)
                .to_string();
            let query = vec![
                ("conversation_id", conv_id.to_string()),
                ("after_seq", after_seq),
                ("limit", limit),
            ];
            match state.station.client().request_json_auth(
                reqwest::Method::GET,
                "/conversation/events",
                &token,
                Some(&query),
                None,
            ) {
                Ok(resp) => to_json(AppResult::success(resp)),
                Err(e) => to_json(AppResult::<Value>::fail(
                    ErrorCode::InternalError,
                    &format!("conversation events: {e}"),
                    None,
                )),
            }
        }
        "conversation_list_messages" | "conversation_sync_from_station" => {
            let conversation_id = args
                .get("conversation_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let after_seq = if cmd == "conversation_sync_from_station" {
                0
            } else {
                args.get("after_seq").and_then(|v| v.as_i64()).unwrap_or(0)
            };
            let default_limit = if cmd == "conversation_sync_from_station" {
                200
            } else {
                50
            };
            let limit = args
                .get("limit")
                .and_then(|v| v.as_i64())
                .unwrap_or(default_limit);
            proxy_authenticated_station_json(
                state,
                reqwest::Method::GET,
                "/conversation/messages",
                Some(vec![
                    ("conversation_id", conversation_id),
                    ("after_seq", after_seq.to_string()),
                    ("limit", limit.to_string()),
                ]),
                None,
                "conversation list messages",
            )
        }
        "conversation_list_thread_messages" => proxy_authenticated_station_json(
            state,
            reqwest::Method::GET,
            "/conversation/thread/messages",
            Some(vec![
                (
                    "conversation_id",
                    args.get("conversation_id")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string(),
                ),
                (
                    "root_id",
                    args.get("root_id")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string(),
                ),
                (
                    "after_seq",
                    args.get("after_seq")
                        .and_then(|v| v.as_i64())
                        .unwrap_or(0)
                        .to_string(),
                ),
                (
                    "limit",
                    args.get("limit")
                        .and_then(|v| v.as_i64())
                        .unwrap_or(50)
                        .to_string(),
                ),
            ]),
            None,
            "conversation list thread messages",
        ),
        "conversation_get_members" => {
            let token = match token_from_state(state) {
                Ok(t) => t,
                Err(e) => return e,
            };
            let conv_id = args
                .get("conversation_id")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let query = vec![("conversation_id", conv_id.to_string())];
            match state.station.client().request_json_auth(
                reqwest::Method::GET,
                "/conversation/members",
                &token,
                Some(&query),
                None,
            ) {
                Ok(resp) => to_json(AppResult::success(resp)),
                Err(e) => to_json(AppResult::<Value>::fail(
                    ErrorCode::InternalError,
                    &format!("conversation members: {e}"),
                    None,
                )),
            }
        }
        "messaging_send_message" => {
            let (account_id, actor_ptid, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let engine = match state.messaging_engines.get(&account_id) {
                Ok(Some(e)) => e,
                _ => {
                    return to_json(AppResult::<Value>::fail(
                        ErrorCode::InternalError,
                        "messaging engine not active",
                        None,
                    ))
                }
            };
            let conversation_id = args
                .get("conversation_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let conversation_kind_str = args
                .get("conversation_kind")
                .and_then(|v| v.as_str())
                .unwrap_or("direct");
            let conversation_kind = match conversation_kind_str {
                "group" => crate::model::chat::ConversationKind::Group,
                _ => crate::model::chat::ConversationKind::Direct,
            };
            let plaintext = args
                .get("plaintext")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let reply_to_message_id = args
                .get("reply_to_message_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let thread_root_message_id = args
                .get("thread_root_message_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if conversation_id.is_empty() || plaintext.is_empty() {
                return to_json(AppResult::<Value>::fail(
                    ErrorCode::InvalidArgument,
                    "conversation_id and plaintext required",
                    None,
                ));
            }
            match engine.submit_message(
                &token,
                &conversation_id,
                conversation_kind,
                &plaintext,
                &reply_to_message_id,
                &thread_root_message_id,
                &[],
                // Gateway callers do not participate in renderer intent
                // idempotency; mint one per invocation.
                &Ulid::new().to_string(),
                // HTTP gateway does not carry @mentions yet.
                &crate::messaging::private_content::MessageMentions::empty(),
            ) {
                Ok(outcome) => {
                    let _ = state.messaging_engines.wake_profile(&account_id);
                    to_json(AppResult::success(json!({
                        "command_id": outcome.command_id.unwrap_or_default(),
                        "message_id": outcome.message_id,
                        "attachment_ids": outcome.attachment_ids,
                        "state": outcome.state,
                    })))
                }
                Err(e) => to_json(AppResult::<Value>::fail(ErrorCode::InternalError, &e, None)),
            }
        }
        "messaging_retry_message" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::messaging::MessagingRetryMessageInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            let (account_id, _, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let engine = match state.messaging_engines.get(&account_id) {
                Ok(Some(engine)) => engine,
                _ => {
                    return to_json(AppResult::<Value>::fail(
                        ErrorCode::InternalError,
                        "messaging engine not active",
                        None,
                    ))
                }
            };
            match engine.retry_message(&token, &input.conversation_id, &input.message_id) {
                Ok(outcome) => {
                    let _ = state.messaging_engines.wake_profile(&account_id);
                    to_json(AppResult::success(json!({
                        "command_id": outcome.command_id.unwrap_or_default(),
                        "message_id": outcome.message_id,
                        "state": outcome.state,
                    })))
                }
                Err(error) => to_json(AppResult::<Value>::fail(
                    ErrorCode::InternalError,
                    error,
                    None,
                )),
            }
        }
        "messaging_list_messages" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::messaging::MessagingListMessagesInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            let (account_id, _, _) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let engine = match state.messaging_engines.get(&account_id) {
                Ok(Some(e)) => e,
                _ => {
                    return to_json(AppResult::<Value>::fail(
                        ErrorCode::InternalError,
                        "messaging engine not active",
                        None,
                    ))
                }
            };
            to_json(
                crate::interface::tauri_commands::messaging::messaging_list_messages_result(
                    &engine, &input,
                ),
            )
        }
        "messaging_list_service_messages" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::messaging::MessagingListServiceMessagesInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            let (account_id, _, _) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let engine = match state.messaging_engines.get(&account_id) {
                Ok(Some(e)) => e,
                _ => {
                    return to_json(AppResult::<Value>::fail(
                        ErrorCode::InternalError,
                        "messaging engine not active",
                        None,
                    ))
                }
            };
            to_json(
                crate::interface::tauri_commands::messaging::messaging_list_service_messages_result(
                    &engine, &input,
                ),
            )
        }
        "messaging_search_messages" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::messaging::MessagingSearchMessagesInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            let (account_id, _, _) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let engine = match state.messaging_engines.get(&account_id) {
                Ok(Some(engine)) => engine,
                _ => {
                    return to_json(AppResult::<Value>::fail(
                        ErrorCode::InternalError,
                        "messaging engine not active",
                        None,
                    ))
                }
            };
            to_json(
                crate::interface::tauri_commands::messaging::messaging_search_messages_result(
                    &engine, &input,
                ),
            )
        }
        "messaging_thread_counts" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::messaging::MessagingThreadCountsInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            let (account_id, _, _) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let engine = match state.messaging_engines.get(&account_id) {
                Ok(Some(engine)) => engine,
                _ => {
                    return to_json(AppResult::<Value>::fail(
                        ErrorCode::InternalError,
                        "messaging engine not active",
                        None,
                    ))
                }
            };
            to_json(
                crate::interface::tauri_commands::messaging::messaging_thread_counts_result(
                    &engine, &input,
                ),
            )
        }
        "messaging_get_member_settings" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::messaging::MemberSettingsInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            let (account_id, _, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let engine = match state.messaging_engines.get(&account_id) {
                Ok(Some(engine)) => engine,
                _ => {
                    return to_json(AppResult::<Value>::fail(
                        ErrorCode::InternalError,
                        "messaging engine not active",
                        None,
                    ))
                }
            };
            to_json(
                crate::interface::tauri_commands::messaging::messaging_get_member_settings_result(
                    state.station.client(),
                    &token,
                    &engine,
                    &input,
                ),
            )
        }
        "messaging_update_member_settings" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::messaging::MessagingUpdateMemberSettingsInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            let (account_id, _, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let engine = match state.messaging_engines.get(&account_id) {
                Ok(Some(engine)) => engine,
                _ => {
                    return to_json(AppResult::<Value>::fail(
                        ErrorCode::InternalError,
                        "messaging engine not active",
                        None,
                    ))
                }
            };
            to_json(
                crate::interface::tauri_commands::messaging::
                    messaging_update_member_settings_result(state.station.client(), &token, &engine, input),
            )
        }
        "messaging_drain" => {
            let (account_id, actor_ptid, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let engine = match state.messaging_engines.get(&account_id) {
                Ok(Some(e)) => e,
                _ => {
                    return to_json(AppResult::<Value>::fail(
                        ErrorCode::InternalError,
                        "messaging engine not active",
                        None,
                    ))
                }
            };
            let batch_limit = args
                .get("batch_limit")
                .and_then(|v| v.as_u64())
                .unwrap_or(100) as u32;
            match engine.drain_once(&token, batch_limit) {
                Ok(progress) => to_json(AppResult::success(json!({
                    "processed": progress.processed,
                    "cursor": progress.cursor,
                    "lane_head": progress.lane_head,
                }))),
                Err(e) => to_json(AppResult::<Value>::fail(ErrorCode::InternalError, &e, None)),
            }
        }
        "messaging_dispatch" => {
            let (account_id, actor_ptid, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let engine = match state.messaging_engines.get(&account_id) {
                Ok(Some(e)) => e,
                _ => {
                    return to_json(AppResult::<Value>::fail(
                        ErrorCode::InternalError,
                        "messaging engine not active",
                        None,
                    ))
                }
            };
            let now_unix_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as i64;
            let retry_policy = CommandRetryPolicy {
                initial_delay_ms: 1000,
                maximum_delay_ms: 30000,
            };
            match engine.dispatch_command_once(&token, now_unix_ms, retry_policy) {
                Ok(progress) => to_json(AppResult::success(json!({
                    "progress": format!("{:?}", progress),
                }))),
                Err(e) => to_json(AppResult::<Value>::fail(ErrorCode::InternalError, &e, None)),
            }
        }
        #[cfg(feature = "acceptance-webdriver")]
        "messaging_acceptance_interaction_snapshot" => {
            let (account_id, _, _) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let engine = match state.messaging_engines.get(&account_id) {
                Ok(Some(engine)) => engine,
                _ => {
                    return to_json(AppResult::<Value>::fail(
                        ErrorCode::InternalError,
                        "messaging engine not active",
                        None,
                    ))
                }
            };
            let conversation_id = args
                .get("conversation_id")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let message_id = args
                .get("message_id")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let command_id = args
                .get("command_id")
                .and_then(Value::as_str)
                .unwrap_or_default();
            match engine.acceptance_interaction_snapshot(conversation_id, message_id, command_id) {
                Ok(snapshot) => to_json(AppResult::success(snapshot)),
                Err(error) => to_json(AppResult::<Value>::fail(
                    ErrorCode::InternalError,
                    error,
                    None,
                )),
            }
        }
        "messaging_debug" => {
            let (account_id, actor_ptid, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let engine = match state.messaging_engines.get(&account_id) {
                Ok(Some(e)) => e,
                _ => {
                    return to_json(AppResult::<Value>::fail(
                        ErrorCode::InternalError,
                        "messaging engine not active",
                        None,
                    ))
                }
            };
            let conversation_id = args
                .get("conversation_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let mut results = serde_json::Map::new();
            results.insert("endpoint_ptid".into(), json!(engine.endpoint().ptid));
            results.insert(
                "endpoint_device_id".into(),
                json!(engine.endpoint().device_id),
            );
            results.insert("profile_id".into(), json!(engine.profile_id()));
            let enroll_result = engine.enroll_pending_device(&token, "Desktop".to_string());
            results.insert(
                "enroll_pending_device".into(),
                json!(format!("{:?}", enroll_result)),
            );
            let prekey_result = engine.publish_prekeys(&token);
            results.insert(
                "publish_prekeys".into(),
                json!(format!("{:?}", prekey_result)),
            );
            let mls_key_package_result = engine.publish_mls_key_packages(&token);
            results.insert(
                "publish_mls_key_packages".into(),
                json!(format!("{:?}", mls_key_package_result)),
            );
            if !conversation_id.is_empty() {
                let plan_result = engine.prepare_send_plan(&token, &conversation_id);
                results.insert(
                    "prepare_send_plan".into(),
                    json!(format!("{:?}", plan_result)),
                );
            }
            to_json(AppResult::success(json!(results)))
        }
        "messaging_create_direct" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::messaging::MessagingCreateDirectInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            let (account_id, _, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let engine = match state.messaging_engines.get(&account_id) {
                Ok(Some(e)) => e,
                _ => {
                    return to_json(AppResult::<Value>::fail(
                        ErrorCode::InternalError,
                        "messaging engine not active",
                        None,
                    ))
                }
            };
            if input.peer_ptid.trim().is_empty() {
                return to_json(AppResult::<Value>::fail(
                    ErrorCode::InvalidArgument,
                    "peer_ptid is required",
                    None,
                ));
            }
            let conversation_id = match engine
                .create_direct_conversation(&token, &input.peer_ptid)
            {
                Ok(id) => id,
                Err(e) => {
                    return to_json(AppResult::<Value>::fail(ErrorCode::InternalError, &e, None))
                }
            };
            if let Err(e) = engine.drain_once(&token, 100) {
                return to_json(AppResult::<Value>::fail(ErrorCode::InternalError, &e, None));
            }
            if let Err(e) = state.messaging_engines.wake_profile(&account_id) {
                return to_json(AppResult::<Value>::fail(ErrorCode::InternalError, &e, None));
            }
            to_json(AppResult::success(json!({
                "conversation_id": conversation_id,
                "state": "projected",
            })))
        }
        "messaging_create_group" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::messaging::MessagingCreateGroupInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            let (account_id, _, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let engine = match state.messaging_engines.get(&account_id) {
                Ok(Some(e)) => e,
                _ => {
                    return to_json(AppResult::<Value>::fail(
                        ErrorCode::InternalError,
                        "messaging engine not active",
                        None,
                    ))
                }
            };
            let result =
                crate::interface::tauri_commands::messaging::messaging_create_group_with_engine(
                    input, &token, &engine,
                );
            if result.ok {
                if let Err(error) = state.messaging_engines.wake_profile(&account_id) {
                    tracing::warn!(
                        account_id = %account_id,
                        error = %error,
                        "desktop messaging group lifecycle wake failed after durable preparation"
                    );
                }
            }
            to_json(result)
        }
        "messaging_membership_transition" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::messaging::MessagingMembershipTransitionInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            let (account_id, _, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let engine = match state.messaging_engines.get(&account_id) {
                Ok(Some(e)) => e,
                _ => {
                    return to_json(AppResult::<Value>::fail(
                        ErrorCode::InternalError,
                        "messaging engine not active",
                        None,
                    ))
                }
            };
            let result = crate::interface::tauri_commands::messaging::
                messaging_membership_transition_with_engine(input, &token, &engine);
            if result.ok {
                if let Err(error) = state.messaging_engines.wake_profile(&account_id) {
                    return to_json(AppResult::<Value>::fail(
                        ErrorCode::InternalError,
                        error,
                        None,
                    ));
                }
            }
            to_json(result)
        }
        "messaging_submit_leave_intent" => {
            let (account_id, _, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let engine = match state.messaging_engines.get(&account_id) {
                Ok(Some(engine)) => engine,
                _ => {
                    return to_json(AppResult::<Value>::fail(
                        ErrorCode::InternalError,
                        "messaging engine not active",
                        None,
                    ))
                }
            };
            let input = match parse_args::<
                crate::interface::tauri_commands::messaging::MessagingSubmitLeaveIntentInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            to_json(
                crate::interface::tauri_commands::messaging::messaging_submit_leave_intent_with_engine(
                    input,
                    &token,
                    &engine,
                ),
            )
        }
        "messaging_list_leave_intents" => {
            let (account_id, _, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let engine = match state.messaging_engines.get(&account_id) {
                Ok(Some(engine)) => engine,
                _ => {
                    return to_json(AppResult::<Value>::fail(
                        ErrorCode::InternalError,
                        "messaging engine not active",
                        None,
                    ))
                }
            };
            let input = match parse_args::<
                crate::interface::tauri_commands::messaging::MessagingListLeaveIntentsInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            to_json(
                crate::interface::tauri_commands::messaging::messaging_list_leave_intents_with_engine(
                    input,
                    &token,
                    &engine,
                ),
            )
        }
        "messaging_commit_authorized_leave" => {
            let (account_id, _, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let engine = match state.messaging_engines.get(&account_id) {
                Ok(Some(engine)) => engine,
                _ => {
                    return to_json(AppResult::<Value>::fail(
                        ErrorCode::InternalError,
                        "messaging engine not active",
                        None,
                    ))
                }
            };
            let input = match parse_args::<
                crate::interface::tauri_commands::messaging::MessagingCommitAuthorizedLeaveInput,
            >(args)
            {
                Ok(input) => input,
                Err(error) => return error,
            };
            let result =
                crate::interface::tauri_commands::messaging::messaging_commit_authorized_leave_with_engine(
                    input,
                    &token,
                    &engine,
                );
            if result.ok {
                if let Err(error) = state.messaging_engines.wake_profile(&account_id) {
                    return to_json(AppResult::<Value>::fail(
                        ErrorCode::InternalError,
                        error,
                        None,
                    ));
                }
            }
            to_json(result)
        }
        #[cfg(feature = "acceptance-webdriver")]
        "messaging_acceptance_current_endpoint" => {
            let (account_id, actor_ptid, _) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let expected_actor_ptid = args
                .get("expected_actor_ptid")
                .and_then(Value::as_str)
                .unwrap_or_default();
            if expected_actor_ptid != actor_ptid {
                return to_json(AppResult::<Value>::fail(
                    ErrorCode::Forbidden,
                    "acceptance.chat.actorMismatch",
                    Some(json!({ "reason": "actor_mismatch" })),
                ));
            }
            let engine = match state.messaging_engines.get(&account_id) {
                Ok(Some(engine)) => engine,
                _ => {
                    return to_json(AppResult::<Value>::fail(
                        ErrorCode::InternalError,
                        "acceptance.chat.messagingEngineInactive",
                        Some(json!({ "reason": "messaging_engine_inactive" })),
                    ))
                }
            };
            if engine.endpoint().ptid != actor_ptid {
                return to_json(AppResult::<Value>::fail(
                    ErrorCode::Forbidden,
                    "acceptance.chat.messagingEndpointActorMismatch",
                    Some(json!({ "reason": "messaging_endpoint_actor_mismatch" })),
                ));
            }
            to_json(AppResult::success(json!({
                "actor_ptid": actor_ptid,
                "device_id": engine.endpoint().device_id.as_str(),
            })))
        }
        "messaging_list_conversations" => {
            let (account_id, _, _) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let engine = match state.messaging_engines.get(&account_id) {
                Ok(Some(e)) => e,
                _ => {
                    return to_json(AppResult::<Value>::fail(
                        ErrorCode::InternalError,
                        "messaging engine not active",
                        None,
                    ))
                }
            };
            match engine.conversations() {
                Ok(conversations) => {
                    let items = conversations
                        .iter()
                        .map(|conversation| {
                            crate::interface::tauri_commands::messaging::
                                conversation_projection_json(&engine, conversation)
                        })
                        .collect::<Result<Vec<_>, _>>();
                    match items {
                        Ok(items) => to_json(AppResult::success(json!({ "conversations": items }))),
                        Err(error) => to_json(AppResult::<Value>::fail(
                            ErrorCode::InternalError,
                            error,
                            None,
                        )),
                    }
                }
                Err(e) => to_json(AppResult::<Value>::fail(ErrorCode::InternalError, &e, None)),
            }
        }
        "messaging_hydrate" => {
            let (account_id, _actor_ptid, token) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let engine = match state.messaging_engines.get(&account_id) {
                Ok(Some(e)) => e,
                _ => {
                    return to_json(AppResult::<Value>::fail(
                        ErrorCode::InternalError,
                        "messaging engine not active",
                        None,
                    ))
                }
            };
            match crate::messaging::hydrate_projections_from_station(&engine, &token) {
                Ok(count) => match engine.conversations() {
                    Ok(conversations) => to_json(AppResult::success(json!({
                        "hydrated": count,
                        "total_station_conversations": conversations.len(),
                    }))),
                    Err(error) => to_json(AppResult::<Value>::fail(
                        ErrorCode::InternalError,
                        error,
                        None,
                    )),
                },
                Err(e) => to_json(AppResult::<Value>::fail(ErrorCode::InternalError, &e, None)),
            }
        }
        // =================================================================
        // Headless acceptance bridge: device-held terminal sessions (TW-D5).
        // These return ordinary JSON; the PTY/process and bounded output ring
        // stay in this worker exactly as for the Tauri webview path.
        // =================================================================
        "terminal_session_create" => {
            let input = match parse_args::<GwTerminalCreateInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let app = match runtime.app_handle("terminal_session_create") {
                Ok(app) => app,
                Err(e) => return e,
            };
            match crate::application::terminal::create_session(
                app,
                crate::application::terminal::CreateTerminal {
                    command: input.command,
                    args: input.args,
                    cwd: input.cwd,
                    workspace_root: input.workspace_root,
                    allowed_roots: input.allowed_roots,
                    cols: input.cols,
                    rows: input.rows,
                },
            ) {
                Ok(meta) => to_json(AppResult::success(meta)),
                Err(error) => to_json(AppResult::<serde_json::Value>::fail(
                    ErrorCode::InvalidArgument,
                    error.message,
                    Some(json!({ "code": error.code })),
                )),
            }
        }
        "terminal_session_write" => {
            let input = match parse_args::<GwTerminalWriteInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let data = match B64.decode(&input.data_b64) {
                Ok(bytes) => bytes,
                Err(error) => {
                    return to_json(AppResult::<bool>::fail(
                        ErrorCode::InvalidArgument,
                        format!("invalid terminal data encoding: {error}"),
                        None,
                    ))
                }
            };
            match crate::application::terminal::write_input(&input.session_id, &data) {
                Ok(()) => to_json(AppResult::success(true)),
                Err(error) => to_json(AppResult::<bool>::fail(
                    ErrorCode::InternalError,
                    error.message,
                    Some(json!({ "code": error.code })),
                )),
            }
        }
        "terminal_session_resize" => {
            let input = match parse_args::<GwTerminalResizeInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match crate::application::terminal::resize(&input.session_id, input.cols, input.rows) {
                Ok(()) => to_json(AppResult::success(true)),
                Err(error) => to_json(AppResult::<bool>::fail(
                    ErrorCode::InternalError,
                    error.message,
                    Some(json!({ "code": error.code })),
                )),
            }
        }
        "terminal_session_kill" => {
            let input = match parse_args::<GwTerminalSessionInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match crate::application::terminal::kill_session(&input.session_id) {
                Ok(meta) => to_json(AppResult::success(meta)),
                Err(error) => to_json(AppResult::<serde_json::Value>::fail(
                    ErrorCode::InvalidArgument,
                    error.message,
                    Some(json!({ "code": error.code })),
                )),
            }
        }
        "terminal_session_remove" => {
            let input = match parse_args::<GwTerminalSessionInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match crate::application::terminal::remove_session(&input.session_id) {
                Ok(()) => to_json(AppResult::success(true)),
                Err(error) => to_json(AppResult::<bool>::fail(
                    ErrorCode::InvalidArgument,
                    error.message,
                    Some(json!({ "code": error.code })),
                )),
            }
        }
        "terminal_session_list" => {
            to_json(AppResult::success(crate::application::terminal::list_sessions()))
        }
        "terminal_session_read" => {
            let input = match parse_args::<GwTerminalReadInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match crate::application::terminal::read_session(&input.session_id, input.cursor) {
                Ok(read) => to_json(AppResult::success(read)),
                Err(error) => to_json(AppResult::<serde_json::Value>::fail(
                    ErrorCode::NotFound,
                    error.message,
                    Some(json!({ "code": error.code })),
                )),
            }
        }
        "terminal_default_workspace" => {
            let input = match parse_args::<GwTerminalWorkspaceInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let (_, actor_ptid, _) = match gateway_access_context(state) {
                Ok(context) => context,
                Err(error) => return error,
            };
            let app = match runtime.app_handle("terminal_default_workspace") {
                Ok(app) => app,
                Err(error) => return error,
            };
            let supervisor = app.state::<
                Arc<crate::application::desktop_executor_worker::CapabilityWorkerSupervisor>,
            >();
            let device_id = input.device_id.trim();
            // Same precedence as the Tauri surface: an activated project wins,
            // otherwise the actor's private sandbox is provisioned.
            let active_root = supervisor
                .active_workspace(&actor_ptid, device_id)
                .unwrap_or(None);
            match crate::application::desktop_executor_worker::workspace_grants::resolve_terminal_workspace(
                active_root,
                &actor_ptid,
                device_id,
            ) {
                Ok(resolved) => to_json(AppResult::success(json!({
                    "workspaceRoot": resolved.root.to_string_lossy(),
                    "kind": resolved.kind.as_str(),
                    "shell": crate::application::desktop_executor_worker::workspace_grants::default_shell(),
                }))),
                Err(error) => to_json(AppResult::<serde_json::Value>::fail(
                    ErrorCode::InternalError,
                    format!("provision terminal workspace: {error}"),
                    None,
                )),
            }
        }
        // =================================================================
        // Headless acceptance bridge: device-held browser sessions (TW-D6).
        // The worker drives the real managed Chrome through CDP exactly as
        // for the Tauri webview; the gateway adds no alternate control path.
        // Worker functions are async; gateway workers are plain std threads,
        // so driving them on the Tauri runtime here cannot nest a runtime.
        // =================================================================
        "browser_host_info" => {
            to_json(AppResult::success(crate::application::browser::host_info()))
        }
        "browser_session_create" => {
            let input = match parse_args::<GwBrowserSessionInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let app = match runtime.app_handle("browser_session_create") {
                Ok(app) => app,
                Err(e) => return e,
            };
            match tauri::async_runtime::block_on(
                crate::application::browser::create_session(app, input.session_id),
            ) {
                Ok(meta) => to_json(AppResult::success(meta)),
                Err(error) => browser_app_failure(&error),
            }
        }
        "browser_session_list" => {
            to_json(AppResult::success(crate::application::browser::list_sessions()))
        }
        "browser_navigate" => {
            let input = match parse_args::<GwBrowserNavigateInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let app = match runtime.app_handle("browser_navigate") {
                Ok(app) => app,
                Err(e) => return e,
            };
            match tauri::async_runtime::block_on(async {
                let _control = crate::application::browser::acquire_agent_control(
                    &input.session_id, input.expected_lease_version, true,
                ).await?;
                crate::application::browser::navigate(app, &input.session_id, input.tab_id, input.url).await
            }) {
                Ok(meta) => to_json(AppResult::success(meta)),
                Err(error) => browser_app_failure(&error),
            }
        }
        "browser_control" => {
            let input = match parse_args::<crate::interface::tauri_commands::browser::BrowserControlInput>(args) {
                Ok(value) => value, Err(error) => return error,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(token) => token, None => return to_json(unauthorized_error()),
            };
            let app = match runtime.app_handle("browser_control") {
                Ok(app) => app, Err(error) => return error,
            };
            to_json(tauri::async_runtime::block_on(
                crate::interface::tauri_commands::browser::browser_control_with_station(
                    app, input, state.station.client().clone(), token,
                ),
            ))
        }
        "browser_inspect" => {
            let input = match parse_args::<GwBrowserSessionInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match tauri::async_runtime::block_on(
                crate::application::browser::inspect(&input.session_id),
            ) {
                Ok(meta) => to_json(AppResult::success(meta)),
                Err(error) => browser_app_failure(&error),
            }
        }
        "browser_snapshot" => {
            let input = match parse_args::<GwBrowserTabRefInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match tauri::async_runtime::block_on(
                crate::application::browser::snapshot(&input.session_id, input.tab_id),
            ) {
                Ok(snapshot) => to_json(AppResult::success(snapshot)),
                Err(error) => browser_app_failure(&error),
            }
        }
        "browser_fill" => {
            let input = match parse_args::<GwBrowserFillInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let app = match runtime.app_handle("browser_fill") {
                Ok(app) => app,
                Err(e) => return e,
            };
            match tauri::async_runtime::block_on(async {
                let _control = crate::application::browser::acquire_agent_control(
                    &input.session_id, input.expected_lease_version, true,
                ).await?;
                crate::application::browser::fill(
                    app,
                    &input.session_id,
                    input.tab_id,
                    input.element_ref,
                    input.value,
                ).await
            }) {
                Ok(meta) => to_json(AppResult::success(meta)),
                Err(error) => browser_app_failure(&error),
            }
        }
        "browser_submit" => {
            let input = match parse_args::<GwBrowserElementInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let app = match runtime.app_handle("browser_submit") {
                Ok(app) => app,
                Err(e) => return e,
            };
            match tauri::async_runtime::block_on(async {
                let _control = crate::application::browser::acquire_agent_control(
                    &input.session_id, input.expected_lease_version, true,
                ).await?;
                crate::application::browser::submit(
                    app,
                    &input.session_id,
                    input.tab_id,
                    input.element_ref,
                ).await
            }) {
                Ok(meta) => to_json(AppResult::success(meta)),
                Err(error) => browser_app_failure(&error),
            }
        }
        "browser_screenshot" => {
            let input = match parse_args::<GwBrowserTabRefInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            match tauri::async_runtime::block_on(
                crate::application::browser::screenshot(&input.session_id, input.tab_id),
            ) {
                Ok(bytes) => to_json(AppResult::success(json!({
                    "mime": "image/png",
                    "data_b64": B64.encode(bytes),
                }))),
                Err(error) => browser_app_failure(&error),
            }
        }
        "browser_remove" => {
            let input = match parse_args::<GwBrowserSessionInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let app = match runtime.app_handle("browser_remove") {
                Ok(app) => app,
                Err(e) => return e,
            };
            match tauri::async_runtime::block_on(
                crate::application::browser::remove_session(app, &input.session_id),
            ) {
                Ok(()) => to_json(AppResult::success(true)),
                Err(error) => browser_app_failure(&error),
            }
        }
        // Station browser-session metadata proxies (proto, bearer auth).
        "agent_browser_session_create" => {
            let input = match parse_args::<GwBrowserStationCreateInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json_proto(app_browser_session::create(
                state.station.client(),
                &token,
                &model::agent::v1::CreateBrowserSessionRequest {
                    session_id: input.session_id,
                    conversation_id: input.conversation_id,
                    turn_id: input.turn_id,
                    device_id: input.device_id,
                    engine: input.engine,
                },
            ))
        }
        "agent_browser_session_update" => {
            let input = match parse_args::<GwBrowserStationUpdateInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            let tabs = input.tabs
                .into_iter()
                .map(|tab| model::agent::v1::BrowserTab {
                    tab_id: tab.tab_id,
                    generation: tab.generation,
                    url: tab.url,
                    title: tab.title,
                })
                .collect();
            to_json_proto(app_browser_session::update(
                state.station.client(),
                &token,
                &model::agent::v1::UpdateBrowserSessionRequest {
                    session_id: input.session_id,
                    status: input.status,
                    lease: input.lease,
                    tabs,
                    expected_lease_version: input.expected_lease_version,
                    ..Default::default()
                },
            ))
        }
        "agent_browser_session_list" => {
            let input = match parse_args::<GwBrowserStationListInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json_proto(app_browser_session::list(
                state.station.client(),
                &token,
                &model::agent::v1::ListBrowserSessionsRequest {
                    conversation_id: input.conversation_id,
                    ..Default::default()
                },
            ))
        }
        "agent_browser_session_remove" => {
            let input = match parse_args::<GwBrowserSessionInput>(args) {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            to_json_proto(app_browser_session::remove(
                state.station.client(),
                &token,
                &model::agent::v1::RemoveBrowserSessionRequest {
                    session_id: input.session_id,
                },
            ))
        }

        // =================================================================
        // Headless bridge: Station terminal metadata + sandbox PTY (TW-D5/S6).
        // Proto stays the contract; responses come back as { proto_b64 }.
        // =================================================================
        "agent_terminal_session_create" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::terminal::AgentTerminalCreateInput,
            >(args)
            {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            let request = model::agent::CreateTerminalSessionRequest {
                session_id: input.session_id,
                conversation_id: input.conversation_id,
                turn_id: input.turn_id,
                device_id: input.device_id,
                cwd: input.cwd,
                command: input.command,
                args: input.args,
                pid: input.pid,
                execution_target: input.execution_target,
                sandbox_ref: input.sandbox_ref,
            };
            to_json_proto(app_terminal_session_rpc::create(state.station.client(), &token, &request))
        }
        "agent_terminal_session_update" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::terminal::AgentTerminalUpdateInput,
            >(args)
            {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            let status = model::agent::TerminalSessionStatus::from_str_name(&input.status)
                .unwrap_or(model::agent::TerminalSessionStatus::Unspecified) as i32;
            let request = model::agent::UpdateTerminalSessionRequest {
                session_id: input.session_id,
                status,
                exit_code: input.exit_code,
                output_bytes: input.output_bytes,
            };
            to_json_proto(app_terminal_session_rpc::update(state.station.client(), &token, &request))
        }
        "agent_terminal_session_list" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::terminal::AgentTerminalListInput,
            >(args)
            {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            let request = model::agent::ListTerminalSessionsRequest {
                conversation_id: input.conversation_id,
                ..Default::default()
            };
            to_json_proto(app_terminal_session_rpc::list(state.station.client(), &token, &request))
        }
        "agent_terminal_session_reconcile" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::terminal::AgentTerminalReconcileInput,
            >(args)
            {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            let request = model::agent::ReconcileTerminalSessionsRequest {
                device_id: input.device_id,
                live_session_ids: input.live_session_ids,
                execution_target: input.execution_target,
                sandbox_ref: input.sandbox_ref,
            };
            to_json_proto(app_terminal_session_rpc::reconcile(state.station.client(), &token, &request))
        }
        "agent_terminal_session_remove" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::terminal::AgentTerminalSessionInput,
            >(args)
            {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            let request = model::agent::RemoveTerminalSessionRequest {
                session_id: input.session_id,
            };
            to_json_proto(app_terminal_session_rpc::remove(state.station.client(), &token, &request))
        }
        "agent_sandbox_resolve_active" => {
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            let request = model::agent::ResolveActiveSandboxesRequest {};
            to_json_proto(app_terminal_session_rpc::resolve_active_sandboxes(
                state.station.client(),
                &token,
                &request,
            ))
        }
        "agent_sandbox_pty_write" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::terminal::AgentSandboxPtyWriteInput,
            >(args)
            {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            let data = match B64.decode(&input.data_b64) {
                Ok(bytes) => bytes,
                Err(error) => {
                    return to_json(AppResult::<Vec<u8>>::fail(
                        ErrorCode::InvalidArgument,
                        format!("invalid terminal data encoding: {error}"),
                        None,
                    ))
                }
            };
            let request = model::agent::SandboxPtyWriteRequest {
                session_id: input.session_id,
                data,
            };
            to_json_proto(app_terminal_session_rpc::sandbox_pty_write(
                state.station.client(),
                &token,
                &request,
            ))
        }
        "agent_sandbox_pty_read" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::terminal::AgentSandboxPtyReadInput,
            >(args)
            {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            let request = model::agent::SandboxPtyReadRequest {
                session_id: input.session_id,
                cursor: input.cursor,
                max_bytes: input.max_bytes,
                ..Default::default()
            };
            to_json_proto(app_terminal_session_rpc::sandbox_pty_read(
                state.station.client(),
                &token,
                &request,
            ))
        }
        "agent_sandbox_pty_resize" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::terminal::AgentSandboxPtyResizeInput,
            >(args)
            {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            let request = model::agent::SandboxPtyResizeRequest {
                session_id: input.session_id,
                cols: input.cols,
                rows: input.rows,
            };
            to_json_proto(app_terminal_session_rpc::sandbox_pty_resize(
                state.station.client(),
                &token,
                &request,
            ))
        }
        "agent_sandbox_pty_signal" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::terminal::AgentSandboxPtySignalInput,
            >(args)
            {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            let request = model::agent::SandboxPtySignalRequest {
                session_id: input.session_id,
                signal: input.signal,
            };
            to_json_proto(app_terminal_session_rpc::sandbox_pty_signal(
                state.station.client(),
                &token,
                &request,
            ))
        }

        // =================================================================
        // Headless bridge: logical artifact versions (TW-D3 / O04). Proto in,
        // { proto_b64 } out; no parallel JSON DTO.
        // =================================================================
        "agent_task_artifact_claim_version" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::agent_logical_artifact::ClaimVersionInput,
            >(args)
            {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            let request = model::agent::ClaimArtifactVersionRequest {
                conversation_id: input.conversation_id,
                artifact_id: input.artifact_id,
                kind: model::agent::LogicalArtifactKind::from_str_name(&input.kind)
                    .unwrap_or(model::agent::LogicalArtifactKind::Unspecified) as i32,
                name: input.name,
                expected_base_version_id: input.expected_base_version_id,
                origin: model::agent::ArtifactVersionOrigin::from_str_name(&input.origin)
                    .unwrap_or(model::agent::ArtifactVersionOrigin::Unspecified) as i32,
                source_turn_id: input.source_turn_id,
                source_message_id: input.source_message_id,
                body: input.body,
                content_type: input.content_type,
                summary: input.summary,
                feedback_id: input.feedback_id,
                adopted_attachment_refs: input.adopted_attachment_refs,
                client_idempotency_key: input.client_idempotency_key,
                source_tool_call_id: input.source_tool_call_id,
                source_turn_artifact_id: input.source_turn_artifact_id,
            };
            to_json_proto(app_logical_artifact::claim_version(
                state.station.client(),
                &token,
                &request,
            ))
        }
        "agent_task_artifact_list" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::agent_logical_artifact::ConversationInput,
            >(args)
            {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            let request = model::agent::ListTaskArtifactsRequest {
                conversation_id: input.conversation_id,
            };
            to_json_proto(app_logical_artifact::list_task_artifacts(
                state.station.client(),
                &token,
                &request,
            ))
        }
        "agent_task_artifact_versions" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::agent_logical_artifact::ArtifactInput,
            >(args)
            {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            let request = model::agent::ListArtifactVersionsRequest {
                artifact_id: input.artifact_id,
            };
            to_json_proto(app_logical_artifact::list_versions(
                state.station.client(),
                &token,
                &request,
            ))
        }
        "agent_task_artifact_body_get" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::agent_logical_artifact::VersionInput,
            >(args)
            {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            let request = model::agent::GetArtifactVersionBodyRequest {
                version_id: input.version_id,
            };
            to_json_proto(app_logical_artifact::get_body(
                state.station.client(),
                &token,
                &request,
            ))
        }
        "agent_task_artifact_feedback_submit" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::agent_logical_artifact::FeedbackInput,
            >(args)
            {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            let request = model::agent::SubmitArtifactFeedbackRequest {
                artifact_id: input.artifact_id,
                base_version_id: input.base_version_id,
                kind: model::agent::ArtifactFeedbackKind::from_str_name(&input.kind)
                    .unwrap_or(model::agent::ArtifactFeedbackKind::Unspecified) as i32,
                anchor_text: input.anchor_text,
                instruction: input.instruction,
                client_idempotency_key: input.client_idempotency_key,
            };
            to_json_proto(app_logical_artifact::submit_feedback(
                state.station.client(),
                &token,
                &request,
            ))
        }
        "agent_task_artifact_feedback_list" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::agent_logical_artifact::ArtifactInput,
            >(args)
            {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            let request = model::agent::ListArtifactFeedbackRequest {
                artifact_id: input.artifact_id,
            };
            to_json_proto(app_logical_artifact::list_feedback(
                state.station.client(),
                &token,
                &request,
            ))
        }
        "agent_task_artifact_check_record" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::agent_logical_artifact::RecordCheckInput,
            >(args)
            {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            let request = model::agent::RecordArtifactCheckRequest {
                artifact_id: input.artifact_id,
                version_id: input.version_id,
                check_type: model::agent::ArtifactCheckType::from_str_name(&input.check_type)
                    .unwrap_or(model::agent::ArtifactCheckType::Unspecified) as i32,
                result: model::agent::ArtifactCheckResult::from_str_name(&input.result)
                    .unwrap_or(model::agent::ArtifactCheckResult::Unspecified) as i32,
                detail: input.detail,
                environment: input.environment,
                client_idempotency_key: input.client_idempotency_key,
                source_tool_call_id: input.source_tool_call_id,
                command_exit_code: input.command_exit_code,
                command_output_sha256: input.command_output_sha256,
                command: input.command,
            };
            to_json_proto(app_logical_artifact::record_check(
                state.station.client(),
                &token,
                &request,
            ))
        }
        "agent_task_artifact_check_list" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::agent_logical_artifact::ArtifactInput,
            >(args)
            {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            let request = model::agent::ListArtifactChecksRequest {
                artifact_id: input.artifact_id,
            };
            to_json_proto(app_logical_artifact::list_checks(
                state.station.client(),
                &token,
                &request,
            ))
        }
        "agent_task_artifact_accept" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::agent_logical_artifact::AcceptInput,
            >(args)
            {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            let request = model::agent::AcceptArtifactVersionRequest {
                artifact_id: input.artifact_id,
                version_id: input.version_id,
                client_idempotency_key: input.client_idempotency_key,
            };
            to_json_proto(app_logical_artifact::accept_version(
                state.station.client(),
                &token,
                &request,
            ))
        }
        "agent_task_artifact_acceptance_list" => {
            let input = match parse_args::<
                crate::interface::tauri_commands::agent_logical_artifact::ArtifactInput,
            >(args)
            {
                Ok(v) => v,
                Err(e) => return e,
            };
            let token = match http_gateway_bearer_token(state) {
                Some(t) => t,
                None => return to_json(unauthorized_error()),
            };
            let request = model::agent::ListArtifactAcceptancesRequest {
                artifact_id: input.artifact_id,
            };
            to_json_proto(app_logical_artifact::list_acceptances(
                state.station.client(),
                &token,
                &request,
            ))
        }

        // =================================================================
        // Unknown command
        // =================================================================
        _ => to_json(AppResult::<StubPayload>::fail(
            ErrorCode::NotFound,
            format!("unknown command: {cmd}"),
            Some(json!({"command": cmd})),
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::infrastructure::i18n::I18nService;
    use crate::infrastructure::storage::{StorageKind, StorageLayout};
    use std::collections::HashMap;
    use std::io::Cursor;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    struct ErrorAfterBody {
        body: Cursor<Vec<u8>>,
        failed: bool,
    }

    impl Read for ErrorAfterBody {
        fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
            let read = self.body.read(buffer)?;
            if read > 0 {
                return Ok(read);
            }
            if self.failed {
                panic!("stream body was read again after transport failure");
            }
            self.failed = true;
            Err(io::Error::new(
                io::ErrorKind::ConnectionReset,
                "upstream disconnected",
            ))
        }
    }

    #[test]
    fn agent_stream_requests_use_a_dedicated_worker_lane() {
        assert_eq!(
            gateway_worker_lane(&tiny_http::Method::Post, "/agent/turn/stream"),
            GatewayWorkerLane::AgentStream,
        );
        assert_eq!(
            gateway_worker_lane(&tiny_http::Method::Post, "/agent/turn/events"),
            GatewayWorkerLane::AgentStream,
        );
        assert_eq!(
            gateway_worker_lane(&tiny_http::Method::Options, "/agent/turn/stream"),
            GatewayWorkerLane::Command,
        );
        assert_eq!(
            gateway_worker_lane(&tiny_http::Method::Post, "/"),
            GatewayWorkerLane::Command,
        );
    }

    #[test]
    fn agent_stream_body_converts_upstream_failure_to_eof() {
        let upstream = ErrorAfterBody {
            body: Cursor::new(b"data: partial\n\n".to_vec()),
            failed: false,
        };
        let mut body = AgentStreamBody::new(upstream, "/sub-agent/agent/turn/stream", true);
        let mut received = Vec::new();

        body.read_to_end(&mut received)
            .expect("upstream failure should terminate the downstream body");

        assert_eq!(received, b": gateway-connected\n\ndata: partial\n\n");
        assert_eq!(
            body.read(&mut [0_u8; 1])
                .expect("terminated body should stay at EOF"),
            0
        );
    }

    #[test]
    fn agent_stream_error_body_preserves_upstream_json_without_preamble() {
        let upstream = Cursor::new(br#"{"error":"agent.errors.forbiddenActor"}"#.to_vec());
        let mut body = AgentStreamBody::new(upstream, "/sub-agent/agent/turn/stream", false);
        let mut received = Vec::new();

        body.read_to_end(&mut received)
            .expect("error response body should remain readable");

        assert_eq!(received, br#"{"error":"agent.errors.forbiddenActor"}"#);
    }

    #[test]
    fn agent_stream_error_headers_forward_only_typed_public_metadata() {
        let mut headers = reqwest::header::HeaderMap::new();
        headers.insert(
            "x-peers-error-code",
            reqwest::header::HeaderValue::from_static("OWNERSHIP_FORBIDDEN_ACTOR"),
        );
        headers.insert(
            "x-peers-error-locale-key",
            reqwest::header::HeaderValue::from_static("agent.errors.forbiddenActor"),
        );
        headers.insert(
            "x-peers-error-details",
            reqwest::header::HeaderValue::from_static(
                r#"{"resource_kind":"conversation","resource_id":"conversation-1"}"#,
            ),
        );
        headers.insert(
            "authorization",
            reqwest::header::HeaderValue::from_static("Bearer private"),
        );

        assert_eq!(
            forwarded_agent_stream_error_headers(&headers),
            vec![
                (
                    "X-Peers-Error-Code",
                    "OWNERSHIP_FORBIDDEN_ACTOR".to_string(),
                ),
                (
                    "X-Peers-Error-Locale-Key",
                    "agent.errors.forbiddenActor".to_string(),
                ),
                (
                    "X-Peers-Error-Details",
                    r#"{"resource_kind":"conversation","resource_id":"conversation-1"}"#
                        .to_string(),
                ),
            ]
        );
    }

    #[derive(Default)]
    struct FlushRecordingWriter {
        bytes: Vec<u8>,
        flush_count: usize,
    }

    impl Write for FlushRecordingWriter {
        fn write(&mut self, buffer: &[u8]) -> io::Result<usize> {
            self.bytes.extend_from_slice(buffer);
            Ok(buffer.len())
        }

        fn flush(&mut self) -> io::Result<()> {
            self.flush_count += 1;
            Ok(())
        }
    }

    #[test]
    fn agent_stream_body_flushes_every_http_chunk() {
        let upstream = ErrorAfterBody {
            body: Cursor::new(b"data: partial\n\n".to_vec()),
            failed: false,
        };
        let mut body = AgentStreamBody::new(upstream, "/sub-agent/agent/turn/stream", true);
        let mut writer = FlushRecordingWriter::default();

        copy_agent_stream_body(&mut body, &mut writer, true)
            .expect("chunked stream forwarding should complete");

        assert_eq!(
            writer.bytes,
            b"15\r\n: gateway-connected\n\n\r\nf\r\ndata: partial\n\n\r\n0\r\n\r\n"
        );
        assert_eq!(writer.flush_count, 3);
    }

    #[test]
    fn station_list_exposes_binding_state_to_gateway_clients() {
        let payload = station_list_payload(
            Vec::new(),
            Some("station-peer-invalid".to_string()),
            crate::application::station_binding::StationBindingState {
                phase: crate::application::station_binding::StationBindingPhase::Bound,
                station_peer_id: Some("station-peer-invalid".to_string()),
                active_route_id: Some("route-invalid".to_string()),
                target_station_peer_id: None,
                target_route_id: None,
                route_revision: 2,
                lifecycle_generation: 3,
                error: None,
            },
        );
        let binding = payload
            .get("binding")
            .and_then(Value::as_object)
            .expect("station_list must expose the binding state");
        assert!(
            binding.get("phase").and_then(Value::as_str).is_some(),
            "station_list binding must expose its phase: {binding:?}"
        );
    }

    fn temp_layout(name: &str) -> StorageLayout {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system time should be after epoch")
            .as_nanos();
        let root = std::env::temp_dir().join(format!("peers-http-gateway-{}-{}", name, stamp));
        let mut dirs = HashMap::new();
        for kind in [
            StorageKind::Config,
            StorageKind::Data,
            StorageKind::Cache,
            StorageKind::Logs,
            StorageKind::Runtime,
            StorageKind::Temp,
        ] {
            let path = root.join(kind.as_str());
            std::fs::create_dir_all(&path).expect("test storage dir should be created");
            dirs.insert(kind, path);
        }
        StorageLayout {
            app_name: format!("http-gateway-test-{}", name),
            root_source: "test".to_string(),
            root,
            dirs,
        }
    }

    fn test_state(name: &str) -> AppState {
        let layout = temp_layout(name);
        let config_dir = layout
            .dirs
            .get(&StorageKind::Config)
            .cloned()
            .unwrap_or_else(PathBuf::new);
        let state = AppState::new(
            layout,
            I18nService::new(&config_dir),
            crate::application::station_runtime::StationRuntime::start(&config_dir)
                .expect("test Station runtime"),
        );
        state
            .sessions
            .bind(crate::domain::identity::ActiveSession::new(
                HTTP_GATEWAY_SESSION_LABEL,
                "account-http-gateway-test",
                crate::domain::identity::ActorRef::new_person("ptid:test:actor-http-gateway-test"),
                "token-http-gateway-test",
            ));
        state
    }

    fn manifest() -> Value {
        json!({
            "id": "http-gateway-applet",
            "permissions": ["app.getContext", "lifecycle.destroy"],
            "services": [],
            "skills": []
        })
    }

    fn app_result_ok(value: &Value) -> bool {
        value.get("ok").and_then(Value::as_bool).unwrap_or(false)
    }

    fn status_json(value: &Value) -> Value {
        let status = value
            .get("data")
            .and_then(|data| data.get("status"))
            .and_then(Value::as_str)
            .expect("stub payload status should exist");
        serde_json::from_str(status).expect("stub payload status should be JSON")
    }

    fn register_product_host_gate_provider(_base_url: &str) {
        // Provider registration now requires Station. Tests for product-host-gate
        // must run against a real Station with providers configured.
    }

    #[test]
    fn acceptance_current_session_returns_debug_gateway_session() {
        let state = test_state("acceptance-session");
        let runtime = GatewayRuntime::headless();

        let result = dispatch("acceptance_current_session", json!({}), &state, &runtime);

        assert!(app_result_ok(&result), "current session failed: {}", result);
        let status = status_json(&result);
        assert_eq!(
            status.get("actor_ptid").and_then(Value::as_str),
            Some("ptid:test:actor-http-gateway-test")
        );
        assert_eq!(
            status.get("account_id").and_then(Value::as_str),
            Some("account-http-gateway-test")
        );
        assert_eq!(
            status
                .get("token_fingerprint")
                .and_then(Value::as_str)
                .map(str::len),
            Some(64)
        );
        assert_eq!(
            status
                .get("messaging_profile_matches")
                .and_then(Value::as_bool),
            Some(false)
        );
    }

    #[test]
    fn acceptance_current_session_requires_authentication() {
        let layout = temp_layout("acceptance-session-auth");
        let config_dir = layout
            .dirs
            .get(&StorageKind::Config)
            .cloned()
            .unwrap_or_else(PathBuf::new);
        let state = AppState::new(
            layout,
            I18nService::new(&config_dir),
            crate::application::station_runtime::StationRuntime::start(&config_dir)
                .expect("test Station runtime"),
        );
        let runtime = GatewayRuntime::headless();

        let result = dispatch("acceptance_current_session", json!({}), &state, &runtime);

        assert_eq!(result.get("ok").and_then(Value::as_bool), Some(false));
        assert_eq!(
            result
                .get("error")
                .and_then(|error| error.get("code"))
                .and_then(Value::as_str),
            Some("UNAUTHORIZED")
        );
    }

    #[test]
    fn oauth_loopback_lifecycle_commands_route_through_gateway() {
        let state = test_state("oauth-loopback-lifecycle");
        let runtime = GatewayRuntime::headless();

        for command in ["oauth2_resume_loopback", "oauth2_cancel_loopback"] {
            let result = dispatch(command, json!({ "session_id": "" }), &state, &runtime);
            assert_eq!(
                result
                    .get("error")
                    .and_then(|error| error.get("code"))
                    .and_then(Value::as_str),
                Some("INVALID_ARGUMENT"),
                "{command} did not reach its typed handler: {result}",
            );
        }
    }

    #[test]
    fn friend_request_acceptance_projection_preserves_canonical_identity() {
        let request = model::social::SocialFriendRequest {
            request_id: "request-1".to_string(),
            sender: Some(model::actor::ActorRef {
                ptid: "ptid:alice".to_string(),
                ..Default::default()
            }),
            receiver: Some(model::actor::ActorRef {
                ptid: "ptid:bob".to_string(),
                ..Default::default()
            }),
            state: model::social::FriendRequestState::Pending as i32,
            federation_id: "federation-1".to_string(),
            sender_home_station_peer_id: "station-four".to_string(),
            receiver_home_station_peer_id: "station-five".to_string(),
            ..Default::default()
        };
        let request_json = friend_request_projection(&request);
        assert_eq!(request_json["request_id"], "request-1");
        assert_eq!(request_json["sender_ptid"], "ptid:alice");
        assert_eq!(request_json["receiver_ptid"], "ptid:bob");
        assert_eq!(request_json["sender_home_station_peer_id"], "station-four");
        assert_eq!(
            request_json["receiver_home_station_peer_id"],
            "station-five"
        );

        let relationship = model::social::Relationship {
            target_actor_ptid: "ptid:bob".to_string(),
            following: true,
            followed_by: true,
            ..Default::default()
        };
        let relationship_json = relationship_projection(&relationship);
        assert_eq!(relationship_json["target_actor_ptid"], "ptid:bob");
        assert_eq!(relationship_json["following"], true);
        assert_eq!(relationship_json["followed_by"], true);
    }

    #[test]
    fn oss_list_my_files_routes_to_authenticated_application_boundary() {
        let layout = temp_layout("oss-list-auth");
        let config_dir = layout
            .dirs
            .get(&StorageKind::Config)
            .cloned()
            .unwrap_or_else(PathBuf::new);
        let state = AppState::new(
            layout,
            I18nService::new(&config_dir),
            crate::application::station_runtime::StationRuntime::start(&config_dir)
                .expect("test Station runtime"),
        );
        let runtime = GatewayRuntime::headless();

        let result = dispatch(
            "oss_list_my_files",
            json!({
                "include_deleted": true,
                "mime": "application/pdf",
                "page": 1,
                "page_size": 200
            }),
            &state,
            &runtime,
        );

        assert_eq!(result.get("ok").and_then(Value::as_bool), Some(false));
        assert_eq!(
            result
                .get("error")
                .and_then(|error| error.get("code"))
                .and_then(Value::as_str),
            Some("UNAUTHORIZED")
        );
    }

    #[test]
    fn applet_commands_route_through_http_gateway_dispatch() {
        let state = test_state("applet-route");
        let runtime = GatewayRuntime::headless();
        let create = dispatch(
            "applets_create_session",
            json!({
                "id": "http-gateway-applet",
                "sessionId": "http-gateway-session",
                "manifest": manifest()
            }),
            &state,
            &runtime,
        );
        assert!(app_result_ok(&create), "create session failed: {}", create);

        let invoke = dispatch(
            "applets_invoke",
            json!({
                "id": "http-gateway-applet",
                "sessionId": "http-gateway-session",
                "capability": "app",
                "action": "getContext",
                "params": {},
                "manifest": manifest()
            }),
            &state,
            &runtime,
        );
        assert!(app_result_ok(&invoke), "invoke failed: {}", invoke);
        let status = status_json(&invoke);
        assert_eq!(
            status.get("sessionId").and_then(Value::as_str),
            Some("http-gateway-session")
        );
        assert_eq!(
            status.get("bridgeProtocol").and_then(Value::as_str),
            Some("peers-touch.applet.bridge")
        );
    }

    #[test]
    fn applet_http_gateway_requires_authenticated_context() {
        let layout = temp_layout("applet-auth");
        let config_dir = layout
            .dirs
            .get(&StorageKind::Config)
            .cloned()
            .unwrap_or_else(PathBuf::new);
        let state = AppState::new(
            layout,
            I18nService::new(&config_dir),
            crate::application::station_runtime::StationRuntime::start(&config_dir)
                .expect("test Station runtime"),
        );
        let runtime = GatewayRuntime::headless();

        let result = dispatch(
            "applets_create_session",
            json!({
                "id": "http-gateway-applet",
                "sessionId": "http-gateway-session",
                "manifest": manifest()
            }),
            &state,
            &runtime,
        );

        assert_eq!(result.get("ok").and_then(Value::as_bool), Some(false));
        assert_eq!(
            result
                .get("error")
                .and_then(|error| error.get("code"))
                .and_then(Value::as_str),
            Some("UNAUTHORIZED")
        );
    }

    #[test]
    #[ignore]
    fn applet_http_gateway_server_for_product_host_gate() {
        let state = test_state("applet-product-host-server");
        if let Ok(base_url) = std::env::var("PEERS_APPLET_E2E_BASE_URL") {
            register_product_host_gate_provider(&base_url);
        }
        let hold_ms = std::env::var("PEERS_APPLET_HTTP_GATEWAY_HOLD_MS")
            .ok()
            .and_then(|value| value.parse::<u64>().ok())
            .unwrap_or(60_000);
        let _ = (state, hold_ms);
        panic!("manual HTTP gateway server test requires a live Tauri AppHandle");
    }
}
