//! Kernel projection: normalized plugin contributions -> the legacy tool
//! registry JSON shape used by `tools_list` and capability advertisements.
//!
//! This is the canonical adapter after the C7 cutover: it maps a normalized
//! `peers.plugin/v1` tool contribution (an imported legacy manifest tool, a B0
//! command, or a B2/MCP tool) into the registry entry shape and reproduces the
//! historical capability identity/version algorithm so actor-scoped
//! `capability_id` values remain stable across the migration.
//!
//! The mapping is pure; [`super::legacy_import`] builds [`ProjectedTool`]
//! values from installed records and preserved legacy manifests.

use serde_json::{json, Value};
use sha2::{Digest, Sha256};

/// Normalized tool contribution projected from an installed v1 package.
#[derive(Debug, Clone)]
pub struct ProjectedTool {
    pub plugin_id: String,
    pub plugin_version: String,
    pub trust_level: String,
    pub risk_level: String,
    pub tool_name: String,
    pub description: String,
    pub schema: Value,
    pub needs_approval: bool,
}

impl ProjectedTool {
    /// Build the legacy `tools_list` registry entry. The key set and defaults
    /// stay byte-shape compatible with the historical plugin registry mapper.
    pub fn registry_entry(&self) -> Value {
        json!({
            "name": format!("plugin.{}.{}", self.plugin_id, self.tool_name),
            "displayName": self.tool_name,
            "description": self.description,
            "source": "plugin",
            "serverName": self.plugin_id,
            "category": "plugin",
            "enabled": false,
            "needs_approval": self.needs_approval,
            "riskLevel": self.risk_level,
            "trustLevel": self.trust_level,
            "packageType": "plugin",
            "executionOwner": "desktop-rust",
            "executable": false,
            "reasonCode": "CAPABILITY_BINDING_AND_LIVE_LEASE_REQUIRED",
            "schema": self.schema,
        })
    }

    /// Stable per-actor capability identity using the historical hash input
    /// ordering (actor, raw plugin id, tool name).
    pub fn capability_identity(&self, actor_ptid: &str) -> String {
        let mut hasher = Sha256::new();
        for part in [actor_ptid, self.plugin_id.as_str(), self.tool_name.as_str()] {
            hasher.update((part.len() as u64).to_be_bytes());
            hasher.update(part.as_bytes());
        }
        hex::encode(hasher.finalize())
    }

    /// Canonical definition digest input. `runtime_digest` is the digest of the
    /// runtime descriptor the executor will use after cutover; for B0 content
    /// and B2 process tools it is supplied by the loader.
    pub fn definition(&self, runtime_digest_hex: &str) -> Value {
        json!({
            "plugin_id": self.plugin_id,
            "tool_name": self.tool_name,
            "description": self.description,
            "package_version": self.plugin_version,
            "schema": self.schema,
            "runtime_digest": runtime_digest_hex,
        })
    }

    /// Capability id / version / tool name triple using the legacy algorithm.
    pub fn capability_refs(&self, actor_ptid: &str, runtime_digest_hex: &str) -> CapabilityRefs {
        let identity = self.capability_identity(actor_ptid);
        let definition = self.definition(runtime_digest_hex);
        let definition_bytes = serde_json::to_vec(&definition).unwrap_or_default();
        let version = hex::encode(Sha256::digest(&definition_bytes));
        CapabilityRefs {
            capability_id: format!("plugin.tool.{identity}"),
            version: version.clone(),
            tool_name: format!("plugin_tool_{}_{}", &identity[..24], &version[..24]),
        }
    }
}

/// The identity triple consumed by the executor's capability lookup.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CapabilityRefs {
    pub capability_id: String,
    pub version: String,
    pub tool_name: String,
}

/// Project many tools, preserving the legacy ordering (package then tool).
pub fn project_registry_entries(tools: &[ProjectedTool]) -> Vec<Value> {
    tools.iter().map(ProjectedTool::registry_entry).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> ProjectedTool {
        ProjectedTool {
            plugin_id: "peers.github-readonly".into(),
            plugin_version: "0.1.0".into(),
            trust_level: "official".into(),
            risk_level: "low".into(),
            tool_name: "search_issues".into(),
            description: "Search issues".into(),
            schema: json!({"type":"object","properties":{}}),
            needs_approval: true,
        }
    }

    #[test]
    fn registry_entry_matches_legacy_key_shape_and_defaults() {
        let entry = sample().registry_entry();
        let expected_keys = [
            "name",
            "displayName",
            "description",
            "source",
            "serverName",
            "category",
            "enabled",
            "needs_approval",
            "riskLevel",
            "trustLevel",
            "packageType",
            "executionOwner",
            "executable",
            "reasonCode",
            "schema",
        ];
        let mut actual: Vec<&String> = entry.as_object().unwrap().keys().collect();
        actual.sort();
        let mut expected: Vec<&str> = expected_keys.to_vec();
        expected.sort();
        let actual_str: Vec<&str> = actual.iter().map(|k| k.as_str()).collect();
        assert_eq!(actual_str, expected);

        assert_eq!(entry["name"], "plugin.peers.github-readonly.search_issues");
        assert_eq!(entry["source"], "plugin");
        assert_eq!(entry["enabled"], false);
        assert_eq!(entry["executable"], false);
        assert_eq!(entry["needs_approval"], true);
        assert_eq!(
            entry["reasonCode"],
            "CAPABILITY_BINDING_AND_LIVE_LEASE_REQUIRED"
        );
        assert_eq!(entry["executionOwner"], "desktop-rust");
    }

    #[test]
    fn capability_identity_is_stable_actor_scoped_and_hex64() {
        let tool = sample();
        let a = tool.capability_identity("ptid:alice");
        let a2 = tool.capability_identity("ptid:alice");
        let b = tool.capability_identity("ptid:bob");
        assert_eq!(a, a2);
        assert_ne!(a, b);
        assert_eq!(a.len(), 64);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn capability_refs_follow_legacy_format() {
        let refs = sample().capability_refs("ptid:alice", "deadbeef");
        assert!(refs.capability_id.starts_with("plugin.tool."));
        assert_eq!(refs.capability_id.len(), "plugin.tool.".len() + 64);
        assert_eq!(refs.version.len(), 64);
        assert!(refs.tool_name.starts_with("plugin_tool_"));
        // tool_name embeds first 24 hex of identity and version.
        let identity = sample().capability_identity("ptid:alice");
        assert!(refs.tool_name.contains(&identity[..24]));
        assert!(refs.tool_name.contains(&refs.version[..24]));
    }

    #[test]
    fn projection_is_deterministic_and_order_preserved() {
        let tools = vec![sample(), sample()];
        let entries = project_registry_entries(&tools);
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0]["name"], entries[1]["name"]);
    }

}
