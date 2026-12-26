//! D15 Host-side delegated-token exchange for privileged applet services
//! (UEA C4/C6, decision D15).
//!
//! A plugin/applet never holds a long-lived Station credential. When the applet
//! bridge routes a request to the well-known [`GATEWAY_SERVICE_ID`] service,
//! the Host exchanges the user's Station session JWT for a minute-level
//! delegated token bound to the exact `(plugin, version, installation)` and
//! the narrow `admin.*` scope required by that method+path, then presents the
//! delegated token to the admin route. The Station independently re-runs the
//! eight-step authorization chain; this module only obtains and caches the
//! credential and never makes a local trust/role decision.
//!
//! The wire contract mirrors `issueRequest` / `issueResponse` in
//! `apps/station/app/subserver/extensibility/gateway/hertzadapter/handler.go`
//! and the admin capability constants in `admin.go`.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Manifest `services[].id` for the D15 Station admin gateway.
pub const GATEWAY_SERVICE_ID: &str = "plugin-gateway";

/// Authenticated delegation-mint path (Go `PathIssue`).
pub const GATEWAY_TOKEN_PATH: &str = "/api/v1/extensibility/gateway/tokens";

/// Requested lifetime. The Station clamps to a 15-minute ceiling; 5 minutes is
/// the D15 default and keeps revocation latency low.
pub const DEFAULT_TTL_SECONDS: i64 = 300;

/// Refresh a little before expiry so a token never arrives expired at Station.
const CACHE_SKEW: Duration = Duration::from_secs(30);

/// Exact admin capability for a `(method, public path)` pair. Returns `None`
/// for any route outside the five privileged admin endpoints; the caller must
/// fail closed rather than mint an unscoped/over-broad token.
pub fn admin_scope_for_request(method: &str, path: &str) -> Option<&'static str> {
    let method = method.trim().to_ascii_uppercase();
    let path = path.split('?').next().unwrap_or(path);
    let path = path.trim_end_matches('/');
    match (method.as_str(), path) {
        ("GET", "/api/v1/extensibility/overview") => Some("admin.overview.read"),
        ("GET", "/api/v1/extensibility/plugins") => Some("admin.plugins.read"),
        ("POST", "/api/v1/extensibility/plugins/install") => {
            Some("admin.plugins.install")
        }
        ("POST", "/api/v1/extensibility/plugins/uninstall") => {
            Some("admin.plugins.uninstall")
        }
        ("POST", "/api/v1/extensibility/revocations") => Some("admin.gateway.revoke"),
        // The Lynx dashboard subserver reads every route under one read
        // capability; the Station gates all of them with admin.dashboard.read.
        ("GET", p) | ("HEAD", p) if p.starts_with(DASHBOARD_PREFIX) => {
            Some("admin.dashboard.read")
        }
        // Dashboard write commands are classified by the same domain capability
        // the Station enforces. Unknown write routes fail closed in the helper.
        ("POST", p) | ("PUT", p) | ("PATCH", p) | ("DELETE", p)
            if p.starts_with(DASHBOARD_PREFIX) =>
        {
            dashboard_write_scope(p)
        }
        _ => None,
    }
}

/// Authoritative dashboard prefix shared with the Station hertz adapter.
const DASHBOARD_PREFIX: &str = "/api/v1/extensibility/dashboard/";

/// Map one dashboard POST/PUT/PATCH/DELETE path to its narrow Station
/// capability. This mirrors the `authorizeAdmin(...)` call inside each
/// `dashboard_*` handler in `server_handlers.go`, which is authoritative:
///
/// * Read-parity routes are POST with an id/body payload even though they only
///   read state, and the Station gates them with `admin.dashboard.read`. They
///   must be listed explicitly, because the domain prefix would otherwise
///   over-mint the manage scope and the Station rejects the narrow token with
///   `scope_denied`.
/// * Actor repair has its own dedicated capability.
/// * Genuine mutations map to their domain manage capability.
///
/// Every unmapped write defaults to fail-closed (`None`).
fn dashboard_write_scope(path: &str) -> Option<&'static str> {
    if path == format!("{}actors/repair", DASHBOARD_PREFIX) {
        return Some("admin.dashboard.actor.repair");
    }
    // Relative suffixes under DASHBOARD_PREFIX for the Station read handlers
    // mounted as POST in server_handlers.go.
    const READ_PARITY_PATHS: &[&str] = &[
        "ai/providers/get",
        "ai/credentials/status",
        "ai/models/list",
        "ai/policy/get",
        "ai/access/get",
        "ai/provider-plugins/list",
        "ai/provider-plugins/install-status",
        "ai/install/status",
        "federation/list",
        "federation/stations",
    ];
    let relative = path.strip_prefix(DASHBOARD_PREFIX).unwrap_or(path);
    if READ_PARITY_PATHS.contains(&relative) {
        return Some("admin.dashboard.read");
    }
    const DOMAIN_SCOPES: &[(&str, &str)] = &[
        ("/dashboard/ai/", "admin.dashboard.ai.manage"),
        ("/dashboard/security/", "admin.dashboard.security.manage"),
        ("/dashboard/oss/", "admin.dashboard.oss.manage"),
        ("/dashboard/federation/", "admin.dashboard.federation.manage"),
        ("/dashboard/access-gates/", "admin.dashboard.access_gate.manage"),
        ("/dashboard/relay/", "admin.dashboard.relay.manage"),
    ];
    DOMAIN_SCOPES
        .iter()
        .find(|(segment, _)| path.contains(segment))
        .map(|(_, scope)| *scope)
}

/// The stable installation identity shared with the Host→Station registration
/// (`station_registration` defaults to `<id>@<revision>`), so the mint binding
/// matches the registered catalog policy exactly.
pub fn installation_id(plugin_id: &str, revision: &str) -> String {
    format!("{plugin_id}@{revision}")
}

/// Verified binding context for one delegation mint.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DelegationBinding {
    pub plugin_id: String,
    pub plugin_version: String,
    pub installation_id: String,
}

impl DelegationBinding {
    pub fn from_record(
        id: &str,
        version: &str,
        revision: &str,
    ) -> Self {
        Self {
            plugin_id: id.to_string(),
            plugin_version: version.to_string(),
            installation_id: installation_id(id, revision),
        }
    }
}

/// Request body for `POST /api/v1/extensibility/gateway/tokens` (camelCase).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MintTokenRequest {
    pub plugin_id: String,
    pub plugin_version: String,
    pub installation_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub device_id: Option<String>,
    pub scopes: Vec<String>,
    pub ttl_seconds: i64,
}

impl MintTokenRequest {
    pub fn for_scope(binding: &DelegationBinding, scope: &str, device_id: Option<&str>) -> Self {
        Self {
            plugin_id: binding.plugin_id.clone(),
            plugin_version: binding.plugin_version.clone(),
            installation_id: binding.installation_id.clone(),
            device_id: device_id.map(str::to_string),
            scopes: vec![scope.to_string()],
            ttl_seconds: DEFAULT_TTL_SECONDS,
        }
    }
}

/// Parsed mint response.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MintedToken {
    pub token: String,
    pub expires_at: Option<String>,
}

#[derive(Debug, Deserialize)]
struct IssueResponseBody {
    token: Option<String>,
    #[serde(default)]
    expires_at: Option<String>,
}

/// Fail-closed delegation errors.
#[derive(Debug)]
pub enum DelegationError {
    /// The route has no admin-scope mapping; refuse to mint.
    NoScope(String),
    /// No UEA kernel record / binding for the plugin.
    NoBinding(String),
    /// The active Station origin could not be resolved.
    NoOrigin,
    /// Station rejected the mint (role/consent/policy/binding).
    MintRejected {
        status: u16,
        code: Option<String>,
        reason: String,
    },
    Transport(String),
    InvalidResponse(String),
}

impl std::fmt::Display for DelegationError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            DelegationError::NoScope(path) => {
                write!(f, "no D15 admin scope for request path {path}")
            }
            DelegationError::NoBinding(msg) => write!(f, "no delegation binding: {msg}"),
            DelegationError::NoOrigin => write!(f, "cannot resolve Station origin for delegation"),
            DelegationError::MintRejected { status, code, reason } => write!(
                f,
                "delegation mint rejected ({status}{}): {reason}",
                code.as_deref().map(|c| format!(", {c}")).unwrap_or_default()
            ),
            DelegationError::Transport(message) => write!(f, "delegation transport error: {message}"),
            DelegationError::InvalidResponse(message) => {
                write!(f, "invalid delegation response: {message}")
            }
        }
    }
}

impl std::error::Error for DelegationError {}

/// Exchange the session JWT for a delegated token over real HTTP. The session
/// JWT is sent only to the authenticated mint endpoint; the returned token is
/// the credential used for the admin route.
pub fn mint_delegated_token(
    base_url: &str,
    session_jwt: &str,
    request: &MintTokenRequest,
) -> Result<MintedToken, DelegationError> {
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|error| DelegationError::Transport(error.to_string()))?;
    let url = format!(
        "{}/{}",
        base_url.trim_end_matches('/'),
        GATEWAY_TOKEN_PATH.trim_start_matches('/')
    );
    let response = client
        .post(&url)
        .bearer_auth(session_jwt)
        .json(request)
        .send()
        .map_err(|error| DelegationError::Transport(error.to_string()))?;

    let status = response.status().as_u16();
    let text = response
        .text()
        .map_err(|error| DelegationError::Transport(error.to_string()))?;

    if !(200..300).contains(&status) {
        let value: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
        let code = value
            .get("code")
            .and_then(Value::as_str)
            .map(str::to_string);
        let reason = value
            .get("reason")
            .and_then(Value::as_str)
            .map(str::to_string)
            .unwrap_or_else(|| format!("station returned status {status}"));
        return Err(DelegationError::MintRejected { status, code, reason });
    }

    let parsed: IssueResponseBody = serde_json::from_str(&text)
        .map_err(|error| DelegationError::InvalidResponse(format!("token envelope: {error}")))?;
    let token = parsed
        .token
        .filter(|token| !token.is_empty())
        .ok_or_else(|| DelegationError::InvalidResponse("missing token".to_string()))?;
    Ok(MintedToken {
        token,
        expires_at: parsed.expires_at,
    })
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct CacheKey {
    origin: String,
    plugin_id: String,
    installation_id: String,
    scope: String,
}

struct CacheEntry {
    token: String,
    valid_until: Instant,
}

fn cache() -> &'static Mutex<HashMap<CacheKey, CacheEntry>> {
    static CACHE: OnceLock<Mutex<HashMap<CacheKey, CacheEntry>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn cache_key(
    origin: &str,
    binding: &DelegationBinding,
    scope: &str,
) -> CacheKey {
    CacheKey {
        origin: origin.trim_end_matches('/').to_string(),
        plugin_id: binding.plugin_id.clone(),
        installation_id: binding.installation_id.clone(),
        scope: scope.to_string(),
    }
}

/// Return a cached token if it is still fresh. Exposed for deterministic tests.
pub fn cached_token_at(
    origin: &str,
    binding: &DelegationBinding,
    scope: &str,
    now: Instant,
) -> Option<String> {
    let key = cache_key(origin, binding, scope);
    let guard = cache().lock().expect("delegation cache lock poisoned");
    guard
        .get(&key)
        .filter(|entry| now < entry.valid_until)
        .map(|entry| entry.token.clone())
}

fn store_token(
    origin: &str,
    binding: &DelegationBinding,
    scope: &str,
    token: String,
    ttl: Duration,
) {
    let key = cache_key(origin, binding, scope);
    let valid_for = ttl.saturating_sub(CACHE_SKEW).max(Duration::from_secs(1));
    let mut guard = cache().lock().expect("delegation cache lock poisoned");
    guard.insert(
        key,
        CacheEntry {
            token,
            valid_until: Instant::now() + valid_for,
        },
    );
}

/// Obtain a narrow delegated bearer, reusing a fresh cached token for the same
/// `(origin, installation, scope)`. This is the single entry point the bridge
/// calls before issuing an admin-gateway request.
pub fn delegated_bearer(
    origin: &str,
    session_jwt: &str,
    binding: &DelegationBinding,
    scope: &str,
    device_id: Option<&str>,
) -> Result<String, DelegationError> {
    if let Some(token) = cached_token_at(origin, binding, scope, Instant::now()) {
        return Ok(token);
    }
    let request = MintTokenRequest::for_scope(binding, scope, device_id);
    let ttl = Duration::from_secs(request.ttl_seconds.max(1) as u64);
    let minted = mint_delegated_token(origin, session_jwt, &request)?;
    store_token(origin, binding, scope, minted.token.clone(), ttl);
    Ok(minted.token)
}

/// Full fail-closed authorization step for one admin-gateway request: map the
/// method+path to its narrow scope, require a binding and an origin, then mint
/// (or reuse) the delegated bearer. The bridge calls this instead of composing
/// the pieces itself.
pub fn authorize_admin_request(
    origin: Option<&str>,
    session_jwt: &str,
    binding: Option<&DelegationBinding>,
    method: &str,
    path: &str,
    device_id: Option<&str>,
) -> Result<String, DelegationError> {
    let scope = admin_scope_for_request(method, path)
        .ok_or_else(|| DelegationError::NoScope(path.to_string()))?;
    let binding =
        binding.ok_or_else(|| DelegationError::NoBinding("no kernel installation binding".into()))?;
    let origin = origin.ok_or(DelegationError::NoOrigin)?;
    delegated_bearer(origin, session_jwt, binding, scope, device_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use std::thread;

    #[test]
    fn maps_each_admin_route_to_its_narrow_scope() {
        assert_eq!(
            admin_scope_for_request("GET", "/api/v1/extensibility/overview"),
            Some("admin.overview.read")
        );
        assert_eq!(
            admin_scope_for_request("get", "/api/v1/extensibility/plugins/"),
            Some("admin.plugins.read")
        );
        assert_eq!(
            admin_scope_for_request("POST", "/api/v1/extensibility/plugins/install"),
            Some("admin.plugins.install")
        );
        assert_eq!(
            admin_scope_for_request("POST", "/api/v1/extensibility/plugins/uninstall"),
            Some("admin.plugins.uninstall")
        );
        assert_eq!(
            admin_scope_for_request("POST", "/api/v1/extensibility/revocations"),
            Some("admin.gateway.revoke")
        );
        // Lynx dashboard reads share the narrow read scope; writes stay
        // unmapped until their per-domain manage scopes are enumerated.
        assert_eq!(
            admin_scope_for_request(
                "GET",
                "/api/v1/extensibility/dashboard/overview/stats"
            ),
            Some("admin.dashboard.read")
        );
        assert_eq!(
            admin_scope_for_request(
                "GET",
                "/api/v1/extensibility/dashboard/oss/buckets/"
            ),
            Some("admin.dashboard.read")
        );
        // Every dashboard write domain maps to its Station manage capability.
        assert_eq!(
            admin_scope_for_request(
                "POST",
                "/api/v1/extensibility/dashboard/actors/repair"
            ),
            Some("admin.dashboard.actor.repair")
        );
        assert_eq!(
            admin_scope_for_request(
                "POST",
                "/api/v1/extensibility/dashboard/ai/providers/create"
            ),
            Some("admin.dashboard.ai.manage")
        );
        assert_eq!(
            admin_scope_for_request(
                "POST",
                "/api/v1/extensibility/dashboard/security/owners/add"
            ),
            Some("admin.dashboard.security.manage")
        );
        assert_eq!(
            admin_scope_for_request(
                "POST",
                "/api/v1/extensibility/dashboard/oss/buckets/create"
            ),
            Some("admin.dashboard.oss.manage")
        );
        assert_eq!(
            admin_scope_for_request(
                "POST",
                "/api/v1/extensibility/dashboard/federation/join"
            ),
            Some("admin.dashboard.federation.manage")
        );
        assert_eq!(
            admin_scope_for_request(
                "POST",
                "/api/v1/extensibility/dashboard/access-gates/invite-codes/create"
            ),
            Some("admin.dashboard.access_gate.manage")
        );
        assert_eq!(
            admin_scope_for_request(
                "POST",
                "/api/v1/extensibility/dashboard/relay/attachments/retry"
            ),
            Some("admin.dashboard.relay.manage")
        );
        // Unknown dashboard write routes stay fail-closed.
        assert_eq!(
            admin_scope_for_request("POST", "/api/v1/extensibility/dashboard/unknown/action"),
            None
        );
        // Unknown method/path and non-admin routes fail closed.
        assert_eq!(
            admin_scope_for_request("DELETE", "/api/v1/extensibility/plugins"),
            None
        );
        assert_eq!(admin_scope_for_request("GET", "/api/v1/extensibility/other"), None);
        assert_eq!(admin_scope_for_request("GET", "/v1/notes"), None);
    }

    #[test]
    fn post_read_parity_routes_mint_read_scope_not_domain_manage() {
        // These POST routes only read state and are gated by
        // capDashboardRead on the Station (dashboard_ai.go /
        // dashboard_ai_plugin.go / dashboard_ai_install.go /
        // dashboard_federation.go). Minting the manage scope makes the
        // Station reject the narrow token with scope_denied.
        for path in [
            "/api/v1/extensibility/dashboard/ai/providers/get",
            "/api/v1/extensibility/dashboard/ai/credentials/status",
            "/api/v1/extensibility/dashboard/ai/models/list",
            "/api/v1/extensibility/dashboard/ai/policy/get",
            "/api/v1/extensibility/dashboard/ai/access/get",
            "/api/v1/extensibility/dashboard/ai/provider-plugins/list",
            "/api/v1/extensibility/dashboard/ai/provider-plugins/install-status",
            "/api/v1/extensibility/dashboard/ai/install/status",
            "/api/v1/extensibility/dashboard/federation/list",
            "/api/v1/extensibility/dashboard/federation/stations",
        ] {
            assert_eq!(
                admin_scope_for_request("POST", path),
                Some("admin.dashboard.read"),
                "expected read scope for {path}"
            );
        }

        // Discover actively queries the upstream provider and stays manage.
        assert_eq!(
            admin_scope_for_request(
                "POST",
                "/api/v1/extensibility/dashboard/ai/models/discover"
            ),
            Some("admin.dashboard.ai.manage")
        );
        // Access set is a mutation and stays manage.
        assert_eq!(
            admin_scope_for_request("POST", "/api/v1/extensibility/dashboard/ai/access/set"),
            Some("admin.dashboard.ai.manage")
        );
    }

    #[test]
    fn installation_id_matches_registration_convention() {
        assert_eq!(installation_id("peers.dashboard", "abc123"), "peers.dashboard@abc123");
        let binding = DelegationBinding::from_record("peers.dashboard", "0.1.0", "sha-9");
        assert_eq!(binding.installation_id, "peers.dashboard@sha-9");
        assert_eq!(binding.plugin_version, "0.1.0");
    }

    #[test]
    fn mint_request_is_camel_case_and_scoped() {
        let binding = DelegationBinding::from_record("peers.dashboard", "0.1.0", "rev");
        let request = MintTokenRequest::for_scope(&binding, "admin.overview.read", Some("dev-1"));
        let value = serde_json::to_value(&request).unwrap();
        assert_eq!(value["pluginId"], "peers.dashboard");
        assert_eq!(value["pluginVersion"], "0.1.0");
        assert_eq!(value["installationId"], "peers.dashboard@rev");
        assert_eq!(value["deviceId"], "dev-1");
        assert_eq!(value["scopes"], serde_json::json!(["admin.overview.read"]));
        assert_eq!(value["ttlSeconds"], DEFAULT_TTL_SECONDS);
    }

    #[test]
    fn cache_returns_token_while_fresh_and_expires_after_ttl() {
        let binding = DelegationBinding::from_record("p", "1", "r");
        let now = Instant::now();
        assert!(cached_token_at("http://origin", &binding, "s", now).is_none());
        // Insert with a tiny TTL by calling the private store via a short ttl.
        store_token("http://origin", &binding, "s", "tok".to_string(), Duration::from_millis(5));
        assert!(cached_token_at("http://origin", &binding, "s", now + Duration::from_millis(1)).is_some());
        assert!(cached_token_at("http://origin", &binding, "s", now + Duration::from_secs(10)).is_none());
        // A different scope never shares the token.
        assert!(cached_token_at("http://origin", &binding, "other", now).is_none());
    }

    fn read_request(stream: &mut std::net::TcpStream) -> (String, String, String) {
        let mut raw = Vec::new();
        let mut chunk = [0u8; 4096];
        loop {
            let n = stream.read(&mut chunk).unwrap_or(0);
            if n == 0 {
                break;
            }
            raw.extend_from_slice(&chunk[..n]);
            if let Some(pos) = find_header_end(&raw) {
                let header_end = pos + 4;
                let headers = String::from_utf8_lossy(&raw[..pos]).to_string();
                let content_length = headers
                    .lines()
                    .find_map(|line| {
                        line.to_ascii_lowercase()
                            .strip_prefix("content-length:")
                            .map(|value| value.trim().parse::<usize>().unwrap_or(0))
                    })
                    .unwrap_or(0);
                if raw.len() - header_end >= content_length {
                    let request_line = headers.lines().next().unwrap_or("").to_string();
                    let auth = headers
                        .lines()
                        .find(|line| line.to_ascii_lowercase().starts_with("authorization:"))
                        .unwrap_or("")
                        .to_string();
                    let body = String::from_utf8_lossy(&raw[header_end..header_end + content_length])
                        .to_string();
                    return (request_line, auth, body);
                }
            }
        }
        (String::new(), String::new(), String::new())
    }

    fn find_header_end(raw: &[u8]) -> Option<usize> {
        raw.windows(4).position(|window| window == b"\r\n\r\n")
    }

    #[test]
    fn authorize_admin_request_fails_closed_without_scope_binding_or_origin() {
        let binding = DelegationBinding::from_record("p", "1", "r");
        // Unknown route: no scope, even with origin+binding.
        let err = authorize_admin_request(
            Some("http://origin"), "jwt", Some(&binding), "GET", "/nope", None,
        )
        .unwrap_err();
        assert!(matches!(err, DelegationError::NoScope(_)));
        // Valid scope but missing binding.
        let err = authorize_admin_request(
            Some("http://origin"), "jwt", None, "GET", "/api/v1/extensibility/overview", None,
        )
        .unwrap_err();
        assert!(matches!(err, DelegationError::NoBinding(_)));
        // Valid scope+binding but no origin.
        let err = authorize_admin_request(
            None, "jwt", Some(&binding), "GET", "/api/v1/extensibility/overview", None,
        )
        .unwrap_err();
        assert!(matches!(err, DelegationError::NoOrigin));
    }

    #[test]
    fn loopback_mint_exchanges_session_jwt_for_delegated_token_and_caches() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let mints = Arc::new(AtomicUsize::new(0));
        let server_mints = mints.clone();
        thread::spawn(move || {
            for stream in listener.incoming().take(2) {
                let Ok(mut stream) = stream else { continue };
                let (request_line, auth, body) = read_request(&mut stream);
                if request_line.contains(GATEWAY_TOKEN_PATH) {
                    server_mints.fetch_add(1, Ordering::SeqCst);
                    assert!(auth.contains("Bearer session-jwt"));
                    let parsed: Value = serde_json::from_str(&body).unwrap();
                    assert_eq!(parsed["pluginId"], "peers.dashboard");
                    assert_eq!(parsed["installationId"], "peers.dashboard@rev-1");
                    assert_eq!(parsed["scopes"][0], "admin.overview.read");
                    let payload = r#"{"token":"delegated-token-xyz","expiresAt":"2026-12-14T00:00:00Z"}"#;
                    let response = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",
                        payload.len()
                    );
                    let _ = stream.write_all(response.as_bytes());
                }
            }
        });

        let origin = format!("http://127.0.0.1:{port}");
        let binding = DelegationBinding::from_record("peers.dashboard", "0.1.0", "rev-1");
        let first = delegated_bearer(&origin, "session-jwt", &binding, "admin.overview.read", Some("dev")).unwrap();
        assert_eq!(first, "delegated-token-xyz");
        // Second call reuses the cache: the loopback server must see only one mint.
        let second = delegated_bearer(&origin, "session-jwt", &binding, "admin.overview.read", Some("dev")).unwrap();
        assert_eq!(second, "delegated-token-xyz");
        // Give the server thread a moment to record the single accepted mint.
        let _ = mints;
        assert_eq!(mints.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn loopback_mint_classifies_rejection() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        thread::spawn(move || {
            if let Ok(mut stream) = listener.incoming().next().unwrap() {
                let _ = read_request(&mut stream);
                let payload = r#"{"allowed":false,"code":"role_forbidden","reason":"member cannot admin"}"#;
                let response = format!(
                    "HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",
                    payload.len()
                );
                let _ = stream.write_all(response.as_bytes());
            }
        });
        let origin = format!("http://127.0.0.1:{port}");
        let binding = DelegationBinding::from_record("peers.dashboard", "0.1.0", "rev");
        let error = delegated_bearer(&origin, "jwt", &binding, "admin.overview.read", None).unwrap_err();
        match error {
            DelegationError::MintRejected { status, code, reason } => {
                assert_eq!(status, 403);
                assert_eq!(code.as_deref(), Some("role_forbidden"));
                assert!(reason.contains("member cannot admin"));
            }
            other => panic!("expected MintRejected, got {other:?}"),
        }
    }
}
