//! Desktop-host managed proxy to a supervised D17 backend.
//!
//! Unlike the Station-side Go gateway proxy, this forwards calls from the
//! applet/bridge to a loopback backend process that the Host supervises. Every
//! request is gated by a segment-based allowlist (deny by default); inbound
//! authorization/cookie headers are stripped because backend trust is supplied
//! by the Host, not the caller.

use std::path::Path;
use std::time::Duration;

use reqwest::blocking::{Client, RequestBuilder};
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};

use super::super::install::error::InstallError;

#[derive(Debug)]
pub struct ProxyResponse {
    pub status: u16,
    pub body: Vec<u8>,
}

/// Allowlist-checked forwarder bound to one supervised backend origin.
pub struct BackendProxy {
    client: Client,
    base_url: String,
    allowed_paths: Vec<String>,
}

impl BackendProxy {
    pub fn new(
        base_url: impl Into<String>,
        allowed_paths: Vec<String>,
    ) -> Result<Self, InstallError> {
        let client = Client::builder()
            .timeout(Duration::from_secs(15))
            .build()
            .map_err(|error| InstallError::RuntimeFailed {
                detail: format!("proxy client: {error}"),
            })?;
        Ok(Self {
            client,
            base_url: base_url.into().trim_end_matches('/').to_string(),
            allowed_paths,
        })
    }

    /// Whether `path` matches any declared template. Templates use `/seg` and
    /// a trailing `*` wildcard that consumes one or more segments.
    pub fn is_allowed(&self, method: &str, path: &str) -> bool {
        let method = method.to_ascii_uppercase();
        if method.is_empty() {
            return false;
        }
        self.allowed_paths
            .iter()
            .any(|template| path_matches(template, path))
    }

    /// Forward a request. `headers` are the inbound headers; hop/auth headers
    /// are removed before forwarding.
    pub fn forward(
        &self,
        method: &str,
        path: &str,
        body: Option<Vec<u8>>,
        headers: HeaderMap,
    ) -> Result<ProxyResponse, InstallError> {
        if !self.is_allowed(method, path) {
            return Err(InstallError::InvalidRequest {
                detail: format!("proxy path {path:?} not in backend allowlist"),
            });
        }
        let normalized_path = if path.starts_with('/') {
            path.to_string()
        } else {
            format!("/{path}")
        };
        let url = format!("{}{}", self.base_url, normalized_path);
        let req = match method.to_ascii_uppercase().as_str() {
            "GET" => self.client.get(&url),
            "POST" => self.client.post(&url),
            "PUT" => self.client.put(&url),
            "PATCH" => self.client.patch(&url),
            "DELETE" => self.client.delete(&url),
            other => {
                return Err(InstallError::InvalidRequest {
                    detail: format!("unsupported proxy method {other}"),
                })
            }
        };

        let mut req = apply_headers(req, headers);
        if let Some(bytes) = body {
            req = req.body(bytes);
        }

        let response = req
            .send()
            .map_err(|error| InstallError::BackendUnreachable {
                detail: format!("proxy forward {method} {path}: {error}"),
            })?;
        let status = response.status().as_u16();
        let body = response
            .bytes()
            .map(|b| b.to_vec())
            .map_err(|error| InstallError::Io {
                detail: format!("read proxy response: {error}"),
            })?;
        Ok(ProxyResponse { status, body })
    }
}

fn apply_headers(mut req: RequestBuilder, headers: HeaderMap) -> RequestBuilder {
    for (name, value) in headers.iter() {
        if is_sensitive_header(name) {
            continue;
        }
        if let (Ok(name), Ok(value)) = (
            HeaderName::from_bytes(name.as_str().as_bytes()),
            HeaderValue::from_bytes(value.as_bytes()),
        ) {
            req = req.header(name, value);
        }
    }
    req
}

fn is_sensitive_header(name: &reqwest::header::HeaderName) -> bool {
    matches!(
        name.as_str(),
        "authorization" | "cookie" | "host" | "content-length" | "x-forwarded-for"
    )
}

/// Cardinality of the `*` segment wildcard in [`segments_match`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WildcardMode {
    /// `*` consumes one or more remaining candidate segments. This is the
    /// HTTP path-allowlist semantics (`/sync/*` matches `/sync/a/b`).
    Tail,
    /// `*` matches exactly one segment and the segment counts must be equal.
    /// This is the D22 dotted event-resource semantics (`event.moment.*`
    /// matches `moment.created`, never `moment.created.extra`).
    ExactSegment,
}

/// Segment-wise template match over already-split segments. This is the single
/// matching core shared by the HTTP proxy allowlist and the D22 event policy;
/// callers own separator splitting and normalization.
pub fn segments_match(template: &[&str], candidate: &[&str], mode: WildcardMode) -> bool {
    // Reject traversal segments explicitly rather than treating them as names.
    if template.contains(&"..") || candidate.contains(&"..") {
        return false;
    }
    if template.is_empty() {
        return candidate.is_empty();
    }
    match mode {
        WildcardMode::Tail => match_tail_segments(template, candidate),
        WildcardMode::ExactSegment => {
            if template.len() != candidate.len() {
                return false;
            }
            template
                .iter()
                .zip(candidate.iter())
                .all(|(pattern, actual)| *pattern == "*" || pattern == actual)
        }
    }
}

/// Preserves the historical `path_matches` loop: a `*` segment returns as soon
/// as at least one candidate segment remains, swallowing the remainder.
fn match_tail_segments(template: &[&str], candidate: &[&str]) -> bool {
    for (i, seg) in template.iter().enumerate() {
        if *seg == "*" {
            return candidate.len() > i;
        }
        if i >= candidate.len() || *seg != candidate[i] {
            return false;
        }
    }
    template.len() == candidate.len()
}

/// Segment-wise template matching. Kept free of I/O for unit testing.
pub fn path_matches(template: &str, path: &str) -> bool {
    let t: Vec<&str> = normalize(template);
    let p: Vec<&str> = normalize(path);
    segments_match(&t, &p, WildcardMode::Tail)
}

fn normalize(raw: &str) -> Vec<&str> {
    raw.trim_matches('/')
        .split('/')
        .filter(|part| !part.is_empty() && *part != ".")
        .collect()
}

/// Convenience: build an allowlist from a runtime manifest's service paths.
pub fn allowlist_from_paths(paths: &[String]) -> Vec<String> {
    paths.to_vec()
}

/// Resolve a backend entry path inside an installed runtime dir.
pub fn resolve_entry(workdir: &Path, entry: &str) -> std::path::PathBuf {
    workdir.join(entry)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn segment_matching_is_not_prefix_based() {
        assert!(path_matches("/sync/*", "/sync/words"));
        assert!(path_matches("/sync/*", "/sync/cards/w1/grade"));
        assert!(!path_matches("/sync/*", "/sync"));
        assert!(!path_matches("/sync/*", "/sync-evil"));
        assert!(path_matches("/sync/due", "/sync/due"));
        assert!(!path_matches("/sync/due", "/sync/other"));
        assert!(!path_matches("/sync/*", "/sync/../etc"));
    }

    #[test]
    fn proxy_denies_when_no_allowlist_match() {
        let proxy = BackendProxy::new("http://127.0.0.1:1", vec!["/sync/*".into()]).unwrap();
        assert!(!proxy.is_allowed("GET", "/admin"));
        assert!(proxy.is_allowed("post", "/sync/x"));
    }

    /// Full single-flow Journey: install real vocab composition -> spawn its
    /// Node backend from the materialised dir -> forward through the managed
    /// Rust proxy -> grade a card. Proves the three previously separate
    /// pieces compose end to end on one machine.
    ///
    /// Run:
    /// `PEERS_PLUGINS_HOME=/home/shuxian/some-projects/peers-plugins cargo test --bin peers-touch-desktop vocab_install_launch_proxy -- --ignored`
    #[test]
    #[ignore = "requires node and PEERS_PLUGINS_HOME with peers.vocab"]
    fn vocab_install_launch_proxy_end_to_end() {
        use crate::application::extensibility::install::composition::install_composition;
        use crate::application::extensibility::install::{SignaturePolicy, TrustAnchorSet};
        use crate::application::extensibility::install::manifest::PluginManifest;
        use crate::application::extensibility::install::records::PluginSourceStore;
        use crate::application::extensibility::runtime::supervisor::{launch, BackendLaunchSpec};
        use std::time::{SystemTime, UNIX_EPOCH};

        let home = std::env::var("PEERS_PLUGINS_HOME").unwrap_or_else(|_| {
            Path::new("../../../../peers-plugins")
                .join("applets/peers.vocab/plugin.json")
                .exists()
                .then(|| "../../../../peers-plugins".to_string())
                .expect("PEERS_PLUGINS_HOME or sibling peers-plugins")
        });
        let source = Path::new(&home).join("applets/peers.vocab");

        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let data_root =
            std::env::temp_dir().join(format!("pt-vocab-e2e-{}-{nanos}", std::process::id()));
        std::fs::create_dir_all(&data_root).unwrap();
        let _cleanup = TempCleanup(data_root.clone());

        let store = PluginSourceStore::new(&data_root);
        let bytes = std::fs::read(source.join("plugin.json")).unwrap();
        let manifest = PluginManifest::parse(&bytes).unwrap();
        let raw: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        let record =
            install_composition(
                &store,
                &source,
                &manifest,
                &raw,
                "e2e-rev",
                "official",
                &TrustAnchorSet::default(),
                SignaturePolicy::Optional,
            )
            .unwrap();
        let backend_rt = record
            .runtimes
            .iter()
            .find(|r| r.runtime_id == "backend")
            .unwrap();
        let workdir = store.base_dir().join(&backend_rt.dir);

        let managed = launch(BackendLaunchSpec::node_entry(
            "backend",
            &workdir,
            "server.mjs",
        ))
        .unwrap();
        let proxy = BackendProxy::new(
            &managed.base_url,
            vec![
                "/health".into(),
                "/sync/cards".into(),
                "/sync/cards/*/grade".into(),
                "/sync/due".into(),
            ],
        )
        .unwrap();

        let mut headers = HeaderMap::new();
        headers.insert("content-type", HeaderValue::from_static("application/json"));
        let created = proxy
            .forward(
                "POST",
                "/sync/cards",
                Some(br#"{"id":"e2e-1","word":"serendipity"}"#.to_vec()),
                headers.clone(),
            )
            .unwrap();
        assert_eq!(created.status, 201);

        let graded = proxy
            .forward(
                "POST",
                "/sync/cards/e2e-1/grade",
                Some(br#"{"grade":3}"#.to_vec()),
                headers,
            )
            .unwrap();
        assert_eq!(graded.status, 200);
        let body: serde_json::Value = serde_json::from_slice(&graded.body).unwrap();
        assert_eq!(body["repetitions"], 1);
        assert!(body["ease"].as_f64().unwrap() > 2.5);

        // The proxy still enforces the allowlist against the live backend.
        let denied = proxy.forward("GET", "/admin/secret", None, HeaderMap::new());
        assert!(denied.is_err());

        managed.stop();
    }

    struct TempCleanup(std::path::PathBuf);
    impl Drop for TempCleanup {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
}
