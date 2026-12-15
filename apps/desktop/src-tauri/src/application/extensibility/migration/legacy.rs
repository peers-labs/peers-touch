//! C7 migration reconciliation for the legacy `application/plugins` vocabulary.
//!
//! The legacy Desktop plugin store (`pluginId`/`trustLevel`/`tools[].runtime`)
//! is still consumed by the executor capability projection, so it is NOT
//! deleted yet (UEA-C7 switch principle: clean-cut only after the new kernel
//! proves an equivalent projection). This module is the read-only
//! reconciliation layer: it maps legacy identity/tool/runtime vocabulary onto
//! `peers.plugin/v1` and records an explicit disposition per tool.
//!
//! The canonical schema is explicit that *retired custom HTTP plugins must not
//! be reintroduced* (`plugin.schema.json` type description). Legacy `http`
//! connector tools therefore are never auto-converted; they must be re-authored
//! as D17 independent backends (B2 process/sidecar/remote) behind the D15
//! gateway. Static tools are declarative content candidates (B0).

use serde::Serialize;
use serde_json::{json, Value};

use crate::application::extensibility::install::manifest::{
    is_valid_plugin_id, is_valid_semver, PLUGIN_SCHEMA_V1,
};

/// Disposition of one legacy tool when moving to the new vocabulary.
pub const DISPOSITION_DECLARATIVE_B0: &str = "declarative-b0";
pub const DISPOSITION_REAUTHOR_B2_GATEWAY: &str = "reauthor-b2-gateway";

/// Map a legacy free-form `trustLevel` string onto the canonical L0..L3 tier.
///
/// The legacy field is manifest-supplied and was never signature-backed, so a
/// self-asserted `"official"` pack must not be promoted to L0 (L0 requires the new
/// Peers signature chain). It is capped at L1 until track-B verification promotes
/// it. Missing trust inherits the historical store default of `community` (L2);
/// an unrecognised explicit value fails closed to L3.
pub fn legacy_trust_to_tier(trust_level: Option<&str>) -> u8 {
    match trust_level.map(str::trim).filter(|value| !value.is_empty()) {
        Some("official") => 1,
        Some("verified") | Some("trusted") => 1,
        Some("community") => 2,
        Some("untrusted") => 3,
        Some(_) => 3,
        None => 2,
    }
}

/// Normalise a legacy `riskLevel` to the canonical `low`/`medium`/`high` set.
/// Missing or unrecognised values fail safe to `medium`.
pub fn legacy_risk_level(risk_level: Option<&str>) -> &'static str {
    match risk_level.map(str::trim) {
        Some("low") => "low",
        Some("high") => "high",
        Some("medium") => "medium",
        _ => "medium",
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ToolReconciliation {
    pub name: String,
    /// Legacy runtime discriminator: `static`, `http`, or `unknown`.
    pub runtime_kind: String,
    pub disposition: &'static str,
}

#[derive(Debug, Clone, Serialize)]
pub struct LegacyReconciliation {
    /// Original `pluginId` as persisted.
    pub source_id: String,
    /// Canonical `peers.plugin/v1` id (deterministically normalised).
    pub canonical_id: String,
    /// Minimal schema-valid identity scaffold with the recommended type. This is
    /// a migration starting point, not a complete installable package.
    pub canonical_manifest: Value,
    /// Recommended v1 type for owner confirmation.
    pub recommended_type: &'static str,
    /// True when the pack contains retired HTTP connectors that require
    /// re-authoring before they can exist on the new chain.
    pub blocked_by_retired_http: bool,
    /// Canonical L0..L3 tier derived conservatively from the legacy trust string.
    pub trust_tier: u8,
    /// Original legacy `trustLevel` label preserved for byte-faithful projection.
    pub trust_label: Option<String>,
    /// Canonical risk vocabulary (`low`/`medium`/`high`) from the manifest.
    pub risk_level: String,
    /// Always false this phase: legacy packs need explicit re-authoring and the
    /// executor still runs the old projection.
    pub auto_migratable: bool,
    pub tools: Vec<ToolReconciliation>,
    pub issues: Vec<String>,
}

/// Reconcile one legacy manifest document (raw or `{ "plugin": {...} }`).
pub fn reconcile_legacy_manifest(content: &str) -> Result<LegacyReconciliation, String> {
    if content.len() > 1024 * 1024 {
        return Err("PLUGIN_MANIFEST_TOO_LARGE".to_string());
    }
    let value: Value = serde_json::from_str(content).map_err(|error| format!("invalid plugin JSON: {error}"))?;
    let manifest = value.get("plugin").cloned().unwrap_or(value);
    let object = manifest
        .as_object()
        .ok_or_else(|| "legacy plugin manifest must be an object".to_string())?;

    let source_id = string_field(object, "pluginId")
        .or_else(|| string_field(object, "plugin_id"))
        .ok_or_else(|| "missing pluginId".to_string())?;
    let name = string_field(object, "name").unwrap_or_else(|| source_id.clone());
    let raw_version = string_field(object, "version").unwrap_or_default();

    let mut issues = Vec::new();
    let canonical_id = canonicalize_id(&source_id, &mut issues);
    let version = if is_valid_semver(&raw_version) {
        raw_version
    } else {
        if !raw_version.is_empty() {
            issues.push(format!("version {raw_version:?} is not semver; defaulted to 1.0.0"));
        }
        "1.0.0".to_string()
    };

    let tools = object
        .get("tools")
        .and_then(Value::as_array)
        .ok_or_else(|| "legacy manifest must include tools[]".to_string())?;
    if tools.is_empty() {
        return Err("legacy manifest must declare at least one tool".to_string());
    }

    let mut reconciled_tools = Vec::with_capacity(tools.len());
    let mut has_http = false;
    for tool in tools {
        let tool_name = tool
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("unnamed-tool")
            .to_string();
        let runtime_kind = tool
            .get("runtime")
            .and_then(|runtime| runtime.get("kind"))
            .and_then(Value::as_str)
            .unwrap_or("unknown")
            .to_string();
        let disposition = match runtime_kind.as_str() {
            "http" => {
                has_http = true;
                DISPOSITION_REAUTHOR_B2_GATEWAY
            }
            "static" => DISPOSITION_DECLARATIVE_B0,
            _ => DISPOSITION_DECLARATIVE_B0,
        };
        if runtime_kind == "unknown" {
            issues.push(format!("tool {tool_name:?} has unknown runtime kind; review required"));
        }
        reconciled_tools.push(ToolReconciliation {
            name: tool_name,
            runtime_kind,
            disposition,
        });
    }

    // Retired HTTP connectors map to the MCP/tool family only after re-authoring;
    // static tool packs are closest to declarative skill/command content.
    let recommended_type = if has_http { "mcp" } else { "skill" };
    if has_http {
        issues.push(
            "contains retired custom HTTP connectors; re-author as D17 backend + D15 gateway before cutover"
                .to_string(),
        );
    } else {
        issues.push("static tools need an explicit B0 command/skill contribution during migration".to_string());
    }

    let description = string_field(object, "description").unwrap_or_default();
    let raw_trust = string_field(object, "trustLevel");
    let trust_tier = legacy_trust_to_tier(raw_trust.as_deref());
    if raw_trust.as_deref().is_none() {
        issues.push("missing trustLevel; assumed community (L2) for migration; verify before cutover".to_string());
    } else if trust_tier == 3
        && !matches!(raw_trust.as_deref(), Some("untrusted"))
    {
        issues.push(format!(
            "unrecognised trustLevel {:?}; mapped fail-closed to L3",
            raw_trust.as_deref().unwrap_or_default()
        ));
    } else if raw_trust.as_deref() == Some("official") {
        issues.push(
            "legacy self-asserted official trust capped at L1; promote to L0 only after signature verification".to_string(),
        );
    }
    let risk_level = legacy_risk_level(string_field(object, "riskLevel").as_deref()).to_string();
    let canonical_manifest = json!({
        "schema": PLUGIN_SCHEMA_V1,
        "id": canonical_id,
        "type": recommended_type,
        "name": name,
        "version": version,
        "description": description,
    });

    Ok(LegacyReconciliation {
        source_id,
        canonical_id,
        canonical_manifest,
        recommended_type,
        blocked_by_retired_http: has_http,
        trust_tier,
        trust_label: raw_trust,
        risk_level,
        auto_migratable: false,
        tools: reconciled_tools,
        issues,
    })
}

fn string_field(object: &serde_json::Map<String, Value>, key: &str) -> Option<String> {
    object.get(key).and_then(Value::as_str).map(str::to_string)
}

/// Normalise a legacy id to the canonical dotted lowercase grammar. Records an
/// issue whenever the identity changes so the cutover is reconciled explicitly.
fn canonicalize_id(source: &str, issues: &mut Vec<String>) -> String {
    let trimmed = source.trim();
    let mut segments: Vec<String> = Vec::new();
    for segment in trimmed.to_lowercase().split('.') {
        let cleaned: String = segment
            .chars()
            .map(|ch| {
                if ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '-' {
                    ch
                } else {
                    '-'
                }
            })
            .collect();
        let collapsed = cleaned
            .split('-')
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>()
            .join("-");
        let collapsed = collapsed.trim_matches('-').to_string();
        if !collapsed.is_empty() {
            segments.push(collapsed);
        }
    }
    let mut candidate = segments.join(".");
    // The canonical grammar needs at least two dotted segments; single-segment
    // legacy ids are reserved under the `legacy` namespace.
    if !candidate.contains('.') {
        candidate = format!("legacy.{candidate}");
    }

    if candidate != trimmed {
        issues.push(format!("identity normalised {trimmed:?} -> {candidate:?}"));
    }
    if !is_valid_plugin_id(&candidate) {
        issues.push(format!("canonical id {candidate:?} still violates the id grammar"));
    }
    candidate
}

#[cfg(test)]
mod tests {
    use super::*;

    const STATIC_SAMPLE: &str = r#"{
      "plugin": {
        "pluginId": "demo",
        "name": "Demo Plugin",
        "description": "A constrained plugin",
        "version": "1.0.0",
        "trustLevel": "community",
        "tools": [{
          "name": "summarize",
          "schema": {"type":"object"},
          "runtime": {"kind":"static","response":{"summary":"ok"}}
        }]
      }
    }"#;

    const HTTP_SAMPLE: &str = r#"{
      "pluginId": "http-demo",
      "name": "HTTP Demo",
      "version": "0.2",
      "tools": [{
        "name": "call_http",
        "runtime": {"kind":"http","url":"https://example.com/hook","method":"POST"}
      }]
    }"#;

    #[test]
    fn reconciles_static_pack_to_declarative_b0_with_identity_normalisation() {
        let report = reconcile_legacy_manifest(STATIC_SAMPLE).unwrap();
        assert_eq!(report.source_id, "demo");
        assert_eq!(report.canonical_id, "legacy.demo");
        assert_eq!(report.recommended_type, "skill");
        assert!(!report.blocked_by_retired_http);
        assert!(!report.auto_migratable);
        assert_eq!(report.tools[0].disposition, DISPOSITION_DECLARATIVE_B0);
        assert!(report.issues.iter().any(|i| i.contains("identity normalised")));
        assert_eq!(report.canonical_manifest["schema"], PLUGIN_SCHEMA_V1);
        assert!(is_valid_plugin_id(&report.canonical_id));
    }

    #[test]
    fn blocks_retired_http_connectors_for_reauthoring() {
        let report = reconcile_legacy_manifest(HTTP_SAMPLE).unwrap();
        assert_eq!(report.canonical_id, "legacy.http-demo");
        assert_eq!(report.recommended_type, "mcp");
        assert!(report.blocked_by_retired_http);
        assert_eq!(report.tools[0].disposition, DISPOSITION_REAUTHOR_B2_GATEWAY);
        assert!(report.issues.iter().any(|i| i.contains("retired custom HTTP")));
    }

    #[test]
    fn preserves_an_already_canonical_dotted_id() {
        let content = r#"{
          "pluginId": "peers.oldtool", "name": "Old", "version": "1.2.3",
          "tools": [{"name":"t","runtime":{"kind":"static","response":{}}}]
        }"#;
        let report = reconcile_legacy_manifest(content).unwrap();
        assert_eq!(report.canonical_id, "peers.oldtool");
        assert!(!report.issues.iter().any(|i| i.contains("identity normalised")));
    }

    #[test]
    fn rejects_malformed_or_toolless_manifests() {
        assert!(reconcile_legacy_manifest("not json").is_err());
        assert!(reconcile_legacy_manifest(r#"{"pluginId":"x","tools":[]}"#).is_err());
        assert!(reconcile_legacy_manifest(r#"{"name":"x","tools":[]}"#).is_err());
    }

    #[test]
    fn maps_legacy_trust_conservatively() {
        assert_eq!(legacy_trust_to_tier(Some("official")), 1);
        assert_eq!(legacy_trust_to_tier(Some("verified")), 1);
        assert_eq!(legacy_trust_to_tier(Some("trusted")), 1);
        assert_eq!(legacy_trust_to_tier(Some("community")), 2);
        assert_eq!(legacy_trust_to_tier(Some("untrusted")), 3);
        assert_eq!(legacy_trust_to_tier(Some("bogus")), 3);
        assert_eq!(legacy_trust_to_tier(None), 2);
        assert_eq!(legacy_trust_to_tier(Some("  ")), 2);
        assert_eq!(legacy_risk_level(Some("HIGH")), "medium");
        assert_eq!(legacy_risk_level(Some("high")), "high");
        assert_eq!(legacy_risk_level(None), "medium");
    }

    #[test]
    fn reconciliation_carries_trust_and_risk_with_issues() {
        let report = reconcile_legacy_manifest(STATIC_SAMPLE).unwrap();
        assert_eq!(report.trust_tier, 2);
        assert_eq!(report.trust_label.as_deref(), Some("community"));
        assert_eq!(report.risk_level, "medium");

        let official = r#"{
          "pluginId":"p.official","name":"O","version":"1.0.0",
          "trustLevel":"official","riskLevel":"low",
          "tools":[{"name":"t","runtime":{"kind":"static","response":{}}}]
        }"#;
        let report = reconcile_legacy_manifest(official).unwrap();
        assert_eq!(report.trust_tier, 1, "self-asserted official must not reach L0");
        assert_eq!(report.risk_level, "low");
        assert!(report.issues.iter().any(|i| i.contains("capped at L1")));
    }
}
