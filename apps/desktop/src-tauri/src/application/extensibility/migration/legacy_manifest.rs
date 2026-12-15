//! Canonical parser and safety validator for the legacy plugin manifest
//! vocabulary (`pluginId`/`trustLevel`/`tools[].runtime`).
//!
//! This is the single source for reading legacy plugin packages during the C7
//! cutover: the skills-market catalog validation and the kernel importer use
//! it. The legacy runtime module that originally owned these types has been
//! removed; static execution semantics live in [`super::legacy_executor`]. The
//! kernel executor itself consumes the preserved raw JSON, while marketplace
//! identity/readback uses the typed, validated view.
//!
//! Retired custom HTTP connectors are parsed for backward projection but the
//! kernel executor refuses to run them pending D17 re-authoring.

use std::collections::BTreeMap;
use std::net::IpAddr;

use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::application::security::is_secret_like_key;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PluginManifest {
    #[serde(rename = "pluginId")]
    pub plugin_id: String,
    pub name: String,
    pub description: String,
    pub version: String,
    #[serde(rename = "trustLevel")]
    pub trust_level: String,
    #[serde(rename = "riskLevel")]
    pub risk_level: String,
    pub source: String,
    pub tools: Vec<PluginToolManifest>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PluginToolManifest {
    pub name: String,
    pub description: String,
    pub schema: Value,
    pub runtime: PluginToolRuntime,
    #[serde(rename = "riskLevel")]
    pub risk_level: Option<String>,
    #[serde(rename = "needsApproval")]
    pub needs_approval: Option<bool>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "kind")]
#[serde(rename_all = "camelCase")]
pub enum PluginToolRuntime {
    #[serde(rename = "static")]
    Static { response: Value },
    #[serde(rename = "http")]
    Http {
        url: String,
        method: Option<String>,
        headers: Option<BTreeMap<String, String>>,
        timeout_ms: Option<u64>,
    },
}

/// Parse and validate one legacy manifest document. Accepts either the raw
/// manifest or the `{ "plugin": { … } }` envelope.
pub fn parse_plugin_manifest(content: &str, source: &str) -> Result<PluginManifest, String> {
    if content.len() > 1024 * 1024 {
        return Err("PLUGIN_MANIFEST_TOO_LARGE".into());
    }
    let value: Value =
        serde_json::from_str(content).map_err(|error| format!("invalid plugin JSON: {error}"))?;
    let manifest = value.get("plugin").cloned().unwrap_or(value);
    let plugin_id = required_manifest_string(&manifest, "pluginId")
        .or_else(|_| required_manifest_string(&manifest, "plugin_id"))?;
    let name = required_manifest_string(&manifest, "name")?;
    let tools = manifest
        .get("tools")
        .and_then(Value::as_array)
        .ok_or_else(|| "plugin manifest must include tools[]".to_string())?;
    if tools.is_empty() {
        return Err("plugin manifest must declare at least one tool".to_string());
    }
    let parsed_tools = tools
        .iter()
        .map(parse_plugin_tool)
        .collect::<Result<Vec<_>, _>>()?;
    let result = PluginManifest {
        plugin_id,
        name,
        description: optional_manifest_string(&manifest, "description"),
        version: optional_manifest_string(&manifest, "version")
            .if_empty_then("1.0.0".to_string()),
        trust_level: optional_manifest_string(&manifest, "trustLevel")
            .if_empty_then("community".to_string()),
        risk_level: optional_manifest_string(&manifest, "riskLevel")
            .if_empty_then("medium".to_string()),
        source: optional_manifest_string(&manifest, "source").if_empty_then(source.to_string()),
        tools: parsed_tools,
    };
    validate_manifest(&result)?;
    Ok(result)
}

pub fn validate_manifest(manifest: &PluginManifest) -> Result<(), String> {
    fn name_valid(name: &str) -> bool {
        !name.is_empty()
            && name.len() <= 128
            && name
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
    }
    if !name_valid(&manifest.plugin_id) || manifest.tools.is_empty() || manifest.tools.len() > 64
    {
        return Err("PLUGIN_MANIFEST_INVALID".into());
    }
    let mut seen = std::collections::HashSet::new();
    for tool in &manifest.tools {
        if !name_valid(&tool.name)
            || !seen.insert(&tool.name)
            || tool.description.len() > 16 * 1024
            || !tool.schema.is_object()
            || tool.schema.get("type").and_then(Value::as_str) != Some("object")
        {
            return Err("PLUGIN_TOOL_SCHEMA_INVALID".into());
        }
        if let PluginToolRuntime::Http {
            url, headers, method, ..
        } = &tool.runtime
        {
            validate_connector_url(url)?;
            validate_connector_headers(headers.as_ref())?;
            if !matches!(
                method.as_deref().unwrap_or("POST").to_ascii_uppercase().as_str(),
                "POST" | "GET"
            ) {
                return Err("PLUGIN_HTTP_METHOD_INVALID".into());
            }
        }
    }
    Ok(())
}

fn parse_plugin_tool(value: &Value) -> Result<PluginToolManifest, String> {
    let name = required_manifest_string(value, "name")?;
    let runtime = value
        .get("runtime")
        .cloned()
        .ok_or_else(|| format!("plugin tool {name} must include runtime"))?;
    let runtime = serde_json::from_value::<PluginToolRuntime>(runtime)
        .map_err(|error| format!("unsupported runtime for plugin tool {name}: {error}"))?;
    Ok(PluginToolManifest {
        name,
        description: optional_manifest_string(value, "description"),
        schema: value
            .get("schema")
            .cloned()
            .unwrap_or_else(|| json!({"type": "object", "properties": {}})),
        runtime,
        risk_level: value
            .get("riskLevel")
            .or_else(|| value.get("risk_level"))
            .and_then(Value::as_str)
            .map(str::to_string),
        needs_approval: value
            .get("needsApproval")
            .or_else(|| value.get("needs_approval"))
            .and_then(Value::as_bool),
    })
}

fn required_manifest_string(value: &Value, key: &str) -> Result<String, String> {
    let value = optional_manifest_string(value, key);
    if value.is_empty() {
        Err(format!("plugin manifest field {key} is required"))
    } else {
        Ok(value)
    }
}

fn optional_manifest_string(value: &Value, key: &str) -> String {
    value
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("")
        .to_string()
}

trait EmptyDefault {
    fn if_empty_then(self, fallback: String) -> String;
}

impl EmptyDefault for String {
    fn if_empty_then(self, fallback: String) -> String {
        if self.is_empty() {
            fallback
        } else {
            self
        }
    }
}

pub fn validate_connector_url(raw: &str) -> Result<Url, String> {
    let url = Url::parse(raw.trim()).map_err(|error| format!("invalid HTTP plugin runtime URL: {error}"))?;
    match url.scheme() {
        "https" => {}
        "http" if is_loopback_url(&url) => {}
        "http" => {
            return Err(
                "HTTP plugin runtime only allows http for loopback development endpoints"
                    .to_string(),
            )
        }
        _ => return Err("HTTP plugin runtime URL must use https".to_string()),
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("HTTP plugin runtime URL must not embed credentials".to_string());
    }
    if is_private_or_metadata_ip(&url) && !is_loopback_url(&url) {
        return Err(
            "HTTP plugin runtime must not target private network or metadata IPs".to_string(),
        );
    }
    Ok(url)
}

pub fn validate_connector_headers(headers: Option<&BTreeMap<String, String>>) -> Result<(), String> {
    let Some(headers) = headers else {
        return Ok(());
    };
    for (key, value) in headers {
        if key.contains('\n')
            || key.contains('\r')
            || value.contains('\n')
            || value.contains('\r')
        {
            return Err("HTTP plugin runtime headers must not contain newlines".to_string());
        }
        if is_secret_like_key(key) {
            return Err("HTTP plugin runtime headers must use credential references, not inline secret-like header names".to_string());
        }
    }
    Ok(())
}

pub fn connector_url_origin(url: &Url) -> String {
    match url.port() {
        Some(port) => format!("{}://{}:{port}", url.scheme(), url.host_str().unwrap_or("")),
        None => format!("{}://{}", url.scheme(), url.host_str().unwrap_or("")),
    }
}

pub fn is_loopback_url(url: &Url) -> bool {
    match url.host_str() {
        Some("localhost") => true,
        Some(host) => host
            .parse::<IpAddr>()
            .map(|ip| ip.is_loopback())
            .unwrap_or(false),
        None => false,
    }
}

pub fn is_private_or_metadata_ip(url: &Url) -> bool {
    let Some(host) = url.host_str() else {
        return false;
    };
    let Ok(ip) = host.parse::<IpAddr>() else {
        return false;
    };
    match ip {
        IpAddr::V4(ip) => {
            ip.is_private()
                || ip.is_link_local()
                || ip.is_broadcast()
                || ip.is_documentation()
                || ip.octets() == [169, 254, 169, 254]
        }
        IpAddr::V6(ip) => ip.is_loopback() || ip.is_unspecified(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_wrapper_and_rejects_toolless() {
        let content = r#"{ "plugin": { "pluginId": "demo", "name": "Demo", "version": "1.0.0",
            "tools": [{"name":"t","schema":{"type":"object"},"runtime":{"kind":"static","response":{}}}] } }"#;
        let manifest = parse_plugin_manifest(content, "catalog").unwrap();
        assert_eq!(manifest.plugin_id, "demo");
        assert_eq!(manifest.trust_level, "community");
        assert!(parse_plugin_manifest(r#"{"pluginId":"x","name":"x","tools":[]}"#, "s").is_err());
    }

    #[test]
    fn https_connector_accepts_public_host_and_rejects_credentials() {
        assert!(validate_connector_url("https://example.com/hook").is_ok());
        assert!(validate_connector_url("http://127.0.0.1:8080/hook").is_ok());
        assert!(validate_connector_url("http://10.0.0.1/hook").is_err());
        assert!(validate_connector_url("https://user:pass@example.com").is_err());
    }
}
