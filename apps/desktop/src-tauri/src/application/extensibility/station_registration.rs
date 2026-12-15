//! Host → Station registration after a local kernel install (UEA-B3 / D15).
//!
//! After the Desktop install kernel materialises an [`InstalledRecord`], the
//! trusted shell may project that installation to the user's own Station via
//! the admin gateway endpoint `POST /api/v1/extensibility/plugins/install`.
//! The payload shape mirrors `installPolicyRequest` in
//! `apps/station/app/subserver/extensibility/gateway/hertzadapter/plugins_admin.go`
//! exactly; the gateway independently re-adjudicates the D15 bearer token and
//! persists the catalog policy. The kernel itself stays transport-agnostic and
//! never calls the network; this module is the explicit orchestration seam.
//!
//! D14 `agentRef` is carried by the short-lived D15 token / audit chain (the
//! admin identity), not by this body: the Go policy request has no agentRef
//! field and unknown JSON fields are ignored.

use std::collections::BTreeMap;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::install::records::{InstallState, InstalledRecord};

/// Station admin install-policy path (must match the Go route constant).
/// This is the delegated-token plugin/admin plane.
pub const INSTALL_PATH: &str = "/api/v1/extensibility/plugins/install";

/// First-party Host bootstrap path (Go `PathHostRegister`), authenticated by
/// the owner's Station session JWT behind RequireJWT. It creates the first
/// catalog policy and breaks the issue→install bootstrap circularity.
pub const HOST_INSTALL_PATH: &str = "/api/v1/extensibility/host/plugins/install";

/// Authenticated Station target for one registration.
#[derive(Debug, Clone)]
pub struct RegistrationTarget {
    /// Station base URL, e.g. `http://127.0.0.1:18080` (trailing slash optional).
    pub base_url: String,
    /// D15 admin/owner bearer token (short-TTL, audited).
    pub bearer_token: String,
    pub timeout: Duration,
}

impl RegistrationTarget {
    pub fn new(base_url: impl Into<String>, bearer_token: impl Into<String>) -> Self {
        Self {
            base_url: base_url.into(),
            bearer_token: bearer_token.into(),
            timeout: Duration::from_secs(10),
        }
    }

    fn url_for(&self, path: &str) -> String {
        let normalized = if path.starts_with('/') {
            path.to_string()
        } else {
            format!("/{path}")
        };
        format!("{}{}", self.base_url.trim_end_matches('/'), normalized)
    }
}

/// Caller-provided policy/projection options for the registration.
#[derive(Debug, Clone, Default)]
pub struct RegistrationOptions {
    /// Stable installation scope id. Defaults to `<id>@<revision>` so retries
    /// upsert the same policy instead of creating duplicate installs.
    pub installation_id: Option<String>,
    pub consent: bool,
    pub enabled: bool,
    pub capabilities: BTreeMap<String, bool>,
    pub capability_roles: BTreeMap<String, String>,
    pub rules: Vec<RegistrationRule>,
}

/// One gateway method/path allow-rule.
#[derive(Debug, Clone, Serialize)]
pub struct RegistrationRule {
    pub method: String,
    #[serde(rename = "pathTemplate")]
    pub path_template: String,
}

/// Successful gateway acknowledgement.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RegistrationAck {
    pub allowed: bool,
    #[serde(default)]
    pub code: Option<String>,
    #[serde(default)]
    pub reason: Option<String>,
    #[serde(default)]
    pub installed: Option<Value>,
}

/// Classification of a registration failure.
#[derive(Debug)]
pub enum RegistrationError {
    /// The gateway rejected the request (4xx/5xx or `allowed:false`).
    Rejected {
        status: u16,
        code: Option<String>,
        reason: String,
    },
    /// Transport/timeout/URL failure.
    Transport(String),
    /// The response body was not valid JSON.
    InvalidResponse(String),
}

impl std::fmt::Display for RegistrationError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Rejected {
                status,
                code,
                reason,
            } => write!(
                f,
                "station registration rejected (HTTP {status}{}): {reason}",
                code.as_deref().map(|c| format!(" {c}")).unwrap_or_default()
            ),
            Self::Transport(detail) => write!(f, "station registration transport error: {detail}"),
            Self::InvalidResponse(detail) => {
                write!(f, "station registration invalid response: {detail}")
            }
        }
    }
}

impl std::error::Error for RegistrationError {}

const VALID_ROLES: [&str; 4] = ["owner", "admin", "member", "anonymous"];
const VALID_METHODS: [&str; 7] = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

/// Project a plugin/applet manifest into the policy projection sent to the
/// Station during Host bootstrap registration.
///
/// The UEA kernel installs the materialised manifest but the Host register
/// command historically sent empty `capabilities`/`capabilityRoles`/`rules`,
/// so a manifest-declared admin app (e.g. `peers.dashboard`) was registered
/// with a bare grant and could not call the gateway. This derives the declared
/// capabilities, their minimum role (`admin.requiredRole`, validated against
/// the Go role enum), and the service method/path allow-rules.
///
/// Trust is deliberately NOT derived here: trust must remain the
/// verifier/kernel-supplied tier on [`InstalledRecord`] (fail-safe L3 when
/// unknown), never a self-asserted manifest value.
pub fn options_from_manifest(manifest: &Value) -> RegistrationOptions {
    let mut capabilities = BTreeMap::new();
    if let Some(caps) = manifest.get("capabilities").and_then(Value::as_array) {
        for cap in caps {
            if let Some(id) = cap.as_str().map(str::trim).filter(|s| !s.is_empty()) {
                capabilities.insert(id.to_string(), true);
            }
        }
    }

    let required_role = manifest
        .pointer("/admin/requiredRole")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|role| VALID_ROLES.contains(role))
        .unwrap_or("admin");
    let capability_roles = capabilities
        .keys()
        .map(|cap| (cap.clone(), required_role.to_string()))
        .collect();

    let mut rules = Vec::new();
    if let Some(services) = manifest.get("services").and_then(Value::as_array) {
        for service in services {
            let paths = service
                .get("allowedPaths")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str);
            let declared_methods = service
                .get("allowedMethods")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(|m| m.trim().to_ascii_uppercase())
                .filter(|m| VALID_METHODS.contains(&m.as_str()))
                .collect::<Vec<_>>();
            // A service that declares paths without methods is still a
            // request/response HTTP binding; allow the read/write verbs the
            // gateway admin plane uses rather than emitting an empty rule set.
            let methods = if declared_methods.is_empty() {
                vec!["GET".to_string(), "POST".to_string()]
            } else {
                declared_methods
            };
            for raw_path in paths {
                let path = raw_path.trim();
                if path.is_empty() || path.contains("..") {
                    continue;
                }
                for method in &methods {
                    rules.push(RegistrationRule {
                        method: method.clone(),
                        path_template: path.to_string(),
                    });
                }
            }
        }
    }

    RegistrationOptions {
        capabilities,
        capability_roles,
        rules,
        ..RegistrationOptions::default()
    }
}

/// Build the exact `installPolicyRequest` JSON for a local record.
pub fn build_install_payload(record: &InstalledRecord, options: &RegistrationOptions) -> Value {
    let installation_id = options
        .installation_id
        .clone()
        .unwrap_or_else(|| format!("{}@{}", record.id, record.revision));
    let mut payload = serde_json::Map::new();
    payload.insert("pluginId".into(), json!(record.id));
    payload.insert("pluginVersion".into(), json!(record.version));
    payload.insert("installationId".into(), json!(installation_id));
    // Omit trust when unknown so the Go `*int` stays nil -> fail-safe L3.
    if let Some(tier) = record.trust_tier {
        payload.insert("trust".into(), json!(tier));
    }
    payload.insert("capabilities".into(), json!(options.capabilities));
    payload.insert("capabilityRoles".into(), json!(options.capability_roles));
    payload.insert("rules".into(), json!(options.rules));
    payload.insert(
        "install".into(),
        json!({
            "exists": true,
            "enabled": options.enabled && record.state == InstallState::Enabled,
            "consent": options.consent,
            "installationId": installation_id,
        }),
    );
    Value::Object(payload)
}

/// POST the registration to the delegated admin gateway and interpret the ack.
/// The bearer is a short-TTL D15 admin token.
pub fn register_installation(
    target: &RegistrationTarget,
    payload: &Value,
) -> Result<RegistrationAck, RegistrationError> {
    post_policy(target, payload, INSTALL_PATH)
}

/// POST the registration to the first-party Host bootstrap route using the
/// owner's Station **session JWT** (not a delegated token). This is the path
/// that creates the first catalog policy on a clean Station.
pub fn register_host_installation(
    target: &RegistrationTarget,
    payload: &Value,
) -> Result<RegistrationAck, RegistrationError> {
    post_policy(target, payload, HOST_INSTALL_PATH)
}

fn post_policy(
    target: &RegistrationTarget,
    payload: &Value,
    path: &str,
) -> Result<RegistrationAck, RegistrationError> {
    let client = reqwest::blocking::Client::builder()
        .timeout(target.timeout)
        .build()
        .map_err(|e| RegistrationError::Transport(format!("client build: {e}")))?;
    let response = client
        .post(target.url_for(path))
        .bearer_auth(target.bearer_token.trim())
        .json(payload)
        .send()
        .map_err(|e| RegistrationError::Transport(e.to_string()))?;
    let status = response.status().as_u16();
    let body = response
        .text()
        .map_err(|e| RegistrationError::Transport(format!("read body: {e}")))?;
    let ack: RegistrationAck = serde_json::from_str(&body)
        .map_err(|e| RegistrationError::InvalidResponse(format!("{e}; body={body}")))?;
    if !(200..300).contains(&status) || !ack.allowed {
        return Err(RegistrationError::Rejected {
            status,
            code: ack.code.clone(),
            reason: ack
                .reason
                .clone()
                .unwrap_or_else(|| format!("gateway allowed=false (HTTP {status})")),
        });
    }
    Ok(ack)
}

/// Convenience: build payload from a record and register it via the delegated
/// admin gateway.
pub fn register_record(
    target: &RegistrationTarget,
    record: &InstalledRecord,
    options: &RegistrationOptions,
) -> Result<RegistrationAck, RegistrationError> {
    let payload = build_install_payload(record, options);
    register_installation(target, &payload)
}

/// Convenience: build payload from a record and bootstrap-register it via the
/// owner session-JWT Host route.
pub fn register_host_record(
    target: &RegistrationTarget,
    record: &InstalledRecord,
    options: &RegistrationOptions,
) -> Result<RegistrationAck, RegistrationError> {
    let payload = build_install_payload(record, options);
    register_host_installation(target, &payload)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;
    use std::thread;

    fn sample_record() -> InstalledRecord {
        serde_json::from_value(json!({
            "id": "acme.demo",
            "name": "Demo",
            "version": "1.2.3",
            "plugin_type": "skill",
            "source_id": "local",
            "revision": "abc123".repeat(4),
            "dir": "installed/acme.demo/deadbeef",
            "integrity": "sha256:xyz",
            "state": "installed",
            "installed_at": 1,
            "updated_at": 1,
            "trust_tier": 1
        }))
        .unwrap()
    }

    #[test]
    fn payload_matches_go_install_policy_contract() {
        let record = sample_record();
        let options = RegistrationOptions {
            consent: true,
            enabled: false,
            capabilities: BTreeMap::from([("messaging.send".to_string(), true)]),
            ..Default::default()
        };
        let payload = build_install_payload(&record, &options);
        assert_eq!(payload["pluginId"], "acme.demo");
        assert_eq!(payload["pluginVersion"], "1.2.3");
        assert_eq!(
            payload["installationId"],
            format!("acme.demo@{}", record.revision)
        );
        assert_eq!(payload["trust"], 1);
        assert_eq!(payload["capabilities"]["messaging.send"], true);
        assert_eq!(payload["install"]["exists"], true);
        assert_eq!(payload["install"]["consent"], true);
        assert_eq!(payload["install"]["enabled"], false);
        // Unknown trust (None) must be omitted so Go fails safe to L3.
        let mut untrusted = sample_record();
        untrusted.trust_tier = None;
        let payload = build_install_payload(&untrusted, &RegistrationOptions::default());
        assert!(payload.get("trust").is_none());
    }

    /// Real loopback HTTP Journey: the registrar POSTs the exact contract with
    /// the bearer token and parses the gateway ack.
    #[test]
    fn registers_over_real_loopback_http() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut request_line = String::new();
            reader.read_line(&mut request_line).unwrap();
            assert!(request_line.starts_with("POST /api/v1/extensibility/plugins/install HTTP/1.1"));
            let mut content_length = 0usize;
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                if line.trim().is_empty() {
                    break;
                }
                let lower = line.to_ascii_lowercase();
                if let Some(value) = lower.strip_prefix("content-length:") {
                    content_length = value.trim().parse().unwrap();
                }
                if lower.starts_with("authorization:") {
                    assert!(line.contains("Bearer d15-token"));
                }
            }
            let mut body = vec![0u8; content_length];
            reader.read_exact(&mut body).unwrap();
            let body: Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(body["pluginId"], "acme.demo");
            assert_eq!(body["trust"], 1);
            let payload = br#"{"allowed":true,"installed":{"pluginId":"acme.demo"}}"#;
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                payload.len()
            );
            stream.write_all(response.as_bytes()).unwrap();
            stream.write_all(payload).unwrap();
        });

        let target = RegistrationTarget::new(format!("http://127.0.0.1:{port}"), "d15-token");
        let record = sample_record();
        let ack = register_record(&target, &record, &RegistrationOptions::default()).unwrap();
        assert!(ack.allowed);
        assert_eq!(ack.installed.unwrap()["pluginId"], "acme.demo");
        server.join().unwrap();
    }

    /// Real loopback Journey for the owner session-JWT Host bootstrap route.
    #[test]
    fn registers_host_policy_over_real_loopback_with_session_jwt() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut request_line = String::new();
            reader.read_line(&mut request_line).unwrap();
            assert!(request_line.starts_with(
                "POST /api/v1/extensibility/host/plugins/install HTTP/1.1"
            ));
            let mut content_length = 0usize;
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                if line.trim().is_empty() {
                    break;
                }
                let lower = line.to_ascii_lowercase();
                if let Some(value) = lower.strip_prefix("content-length:") {
                    content_length = value.trim().parse().unwrap();
                }
                if lower.starts_with("authorization:") {
                    assert!(line.contains("Bearer owner-session-jwt"));
                }
            }
            let mut body = vec![0u8; content_length];
            reader.read_exact(&mut body).unwrap();
            let body: Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(body["pluginId"], "acme.demo");
            let payload = br#"{"allowed":true,"installed":{"pluginId":"acme.demo"}}"#;
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                payload.len()
            );
            stream.write_all(response.as_bytes()).unwrap();
            stream.write_all(payload).unwrap();
        });

        let target =
            RegistrationTarget::new(format!("http://127.0.0.1:{port}"), "owner-session-jwt");
        let record = sample_record();
        let ack = register_host_record(&target, &record, &RegistrationOptions::default()).unwrap();
        assert!(ack.allowed);
        server.join().unwrap();
    }

    #[test]
    fn maps_gateway_denial_to_rejected_error() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut content_length = 0usize;
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                if line.trim().is_empty() {
                    break;
                }
                let lower = line.to_ascii_lowercase();
                if let Some(value) = lower.strip_prefix("content-length:") {
                    content_length = value.trim().parse().unwrap();
                }
            }
            let mut body = vec![0u8; content_length];
            let _ = reader.read_exact(&mut body);
            let payload = br#"{"allowed":false,"code":"token_scope","reason":"narrow scope"}"#;
            let response = format!(
                "HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                payload.len()
            );
            stream.write_all(response.as_bytes()).unwrap();
            stream.write_all(payload).unwrap();
        });
        let target = RegistrationTarget::new(format!("http://127.0.0.1:{port}"), "bad");
        let error = register_record(&target, &sample_record(), &RegistrationOptions::default())
            .unwrap_err();
        match error {
            RegistrationError::Rejected {
                status,
                code,
                reason,
            } => {
                assert_eq!(status, 403);
                assert_eq!(code.as_deref(), Some("token_scope"));
                assert!(reason.contains("narrow scope"));
            }
            other => panic!("expected rejection, got {other:?}"),
        }
        server.join().unwrap();
    }

    #[test]
    fn derives_admin_grant_from_manifest() {
        let manifest = json!({
            "id": "peers.dashboard",
            "capabilities": [
                "admin.overview.read",
                "admin.plugins.read",
                "admin.plugins.install",
                "admin.plugins.uninstall",
                "admin.gateway.revoke"
            ],
            "admin": { "requiredRole": "admin", "requiredTrust": "L0-official" },
            "services": [{
                "allowedMethods": ["GET", "POST"],
                "allowedPaths": [
                    "/api/v1/extensibility/overview",
                    "/api/v1/extensibility/plugins"
                ]
            }]
        });
        let options = options_from_manifest(&manifest);
        assert_eq!(options.capabilities.len(), 5);
        assert!(options.capabilities["admin.gateway.revoke"]);
        // Every declared capability is pinned to the manifest's admin role.
        assert_eq!(options.capability_roles["admin.plugins.uninstall"], "admin");
        // 2 methods x 2 paths.
        assert_eq!(options.rules.len(), 4);
        assert!(options
            .rules
            .iter()
            .any(|r| r.method == "POST" && r.path_template == "/api/v1/extensibility/plugins"));
        assert!(options
            .rules
            .iter()
            .any(|r| r.method == "GET" && r.path_template == "/api/v1/extensibility/overview"));
    }

    #[test]
    fn derives_empty_projection_for_manifest_without_grant_fields() {
        let options = options_from_manifest(&json!({"id": "plain"}));
        assert!(options.capabilities.is_empty());
        assert!(options.capability_roles.is_empty());
        assert!(options.rules.is_empty());
    }

    #[test]
    fn rejects_unsafe_rules_and_unknown_roles() {
        let manifest = json!({
            "capabilities": ["x.y"],
            "admin": { "requiredRole": "superuser" },
            "services": [{ "allowedMethods": ["GET", "BOGUS"], "allowedPaths": ["/ok", "../escape"] }]
        });
        let options = options_from_manifest(&manifest);
        // Unknown role falls back to admin.
        assert_eq!(options.capability_roles["x.y"], "admin");
        // ".." path dropped; invalid method dropped; GET survives for /ok only.
        assert_eq!(options.rules.len(), 1);
        assert_eq!(options.rules[0].method, "GET");
        assert_eq!(options.rules[0].path_template, "/ok");
    }
}
