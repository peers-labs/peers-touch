//! Cutover provider: imported legacy records -> [`ProjectedTool`].
//!
//! This is the read side paired with [`crate::application::extensibility::migration::import`].
//! It reconstructs the exact legacy tool registry projection from the v1
//! `records.json` plus the preserved `legacy-manifest.json` in each revision
//! directory. Field derivation mirrors `plugins::plugin_tool_registry_entries`
//! one-for-one, including:
//!
//! * wire identity (`name`/`serverName`/capability hash) uses the **raw**
//!   legacy `pluginId`, never the canonical record id;
//! * per-tool `riskLevel` wins over the manifest default;
//! * `needsApproval` defaults to `true`;
//! * `trustLevel` uses the preserved raw label so the emitted JSON is equal.
//!
//! Every tool (including retired HTTP connectors) is projected so the registry
//! surface stays equivalent; the executor is responsible for refusing HTTP
//! runtimes until D17 re-authoring.

use serde_json::Value;

use crate::application::extensibility::install::records::{InstalledRecord, PluginSourceStore};
use crate::application::extensibility::migration::import::load_preserved_manifest;

use super::registry::ProjectedTool;

/// Build projected tools for one imported record and its preserved manifest.
///
/// Returns an empty vec when the record has no preserved legacy manifest (native
/// v1 packages contribute tools through B0/MCP loaders instead).
pub fn tools_from_legacy_manifest(
    record: &InstalledRecord,
    manifest: &Value,
) -> Vec<ProjectedTool> {
    let Some(tools) = manifest.get("tools").and_then(Value::as_array) else {
        return Vec::new();
    };

    let mut projected = Vec::with_capacity(tools.len());
    for tool in tools {
        if let Some(projected_tool) = project_tool(record, manifest, tool) {
            projected.push(projected_tool);
        }
    }
    projected
}

/// Project one legacy tool descriptor. Returns `None` when it has no name.
pub fn project_tool(
    record: &InstalledRecord,
    manifest: &Value,
    tool: &Value,
) -> Option<ProjectedTool> {
    let tool_name = tool.get("name").and_then(Value::as_str)?;
    let raw_id = manifest
        .get("pluginId")
        .and_then(Value::as_str)
        .or_else(|| manifest.get("plugin_id").and_then(Value::as_str))
        .unwrap_or(record.id.as_str())
        .to_string();
    let version = manifest
        .get("version")
        .and_then(Value::as_str)
        .unwrap_or(record.version.as_str())
        .to_string();
    let manifest_risk = manifest
        .get("riskLevel")
        .and_then(Value::as_str)
        .unwrap_or("medium");
    let trust_level = manifest
        .get("trustLevel")
        .and_then(Value::as_str)
        .map(str::to_string)
        .unwrap_or_else(|| record.projection_trust_level().to_string());
    let risk_level = tool
        .get("riskLevel")
        .and_then(Value::as_str)
        .map(str::to_string)
        .unwrap_or_else(|| manifest_risk.to_string());
    let needs_approval = tool
        .get("needsApproval")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let schema = tool
        .get("schema")
        .cloned()
        .unwrap_or_else(|| serde_json::json!({ "type": "object", "properties": {} }));
    let description = tool
        .get("description")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();

    Some(ProjectedTool {
        plugin_id: raw_id,
        plugin_version: version,
        trust_level: trust_level,
        risk_level,
        tool_name: tool_name.to_string(),
        description,
        schema,
        needs_approval,
    })
}

/// Project every imported legacy record in the v1 store.
///
/// Record order is preserved (records.json order), and tools within a manifest
/// keep their array order, matching the legacy nested iteration order.
pub fn project_imported_store(store: &PluginSourceStore) -> Result<Vec<ProjectedTool>, String> {
    let records = store
        .list_installed()
        .map_err(|error| format!("failed to list installed records: {error}"))?;
    let mut tools = Vec::new();
    for record in &records {
        if let Some(manifest) = load_preserved_manifest(store, record)? {
            tools.extend(tools_from_legacy_manifest(record, &manifest));
        }
    }
    Ok(tools)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn record() -> InstalledRecord {
        serde_json::from_value(json!({
            "id": "demo.plugin",
            "name": "Demo",
            "version": "1.0.0",
            "revision": "abc",
            "dir": "installed/demo.plugin/abc",
            "integrity": "sha256:xyz",
            "installed_at": 1,
            "trust_tier": 2,
            "trust_label": "community"
        }))
        .unwrap()
    }

    #[test]
    fn derives_fields_with_legacy_precedence_and_raw_id() {
        let manifest = json!({
            "pluginId": "Demo.Plugin",
            "version": "2.0.0",
            "trustLevel": "community",
            "riskLevel": "medium",
            "tools": [
                {"name":"a","description":"A","schema":{"type":"object"}},
                {"name":"b","description":"B","schema":{},"riskLevel":"high","needsApproval":false}
            ]
        });
        let tools = tools_from_legacy_manifest(&record(), &manifest);
        assert_eq!(tools.len(), 2);
        assert_eq!(tools[0].plugin_id, "Demo.Plugin");
        assert_eq!(tools[0].plugin_version, "2.0.0");
        assert_eq!(tools[0].risk_level, "medium");
        assert!(tools[0].needs_approval);
        assert_eq!(tools[1].risk_level, "high");
        assert!(!tools[1].needs_approval);
    }

    #[test]
    fn falls_back_to_record_trust_label_when_manifest_lacks_it() {
        let manifest = json!({"pluginId":"demo.plugin","tools":[]});
        let tools = tools_from_legacy_manifest(&record(), &manifest);
        assert!(tools.is_empty());

        let manifest_with_tool =
            json!({"pluginId":"demo.plugin","tools":[{"name":"t","schema":{}}]});
        let tools = tools_from_legacy_manifest(&record(), &manifest_with_tool);
        assert_eq!(tools[0].trust_level, "community");
    }
}
