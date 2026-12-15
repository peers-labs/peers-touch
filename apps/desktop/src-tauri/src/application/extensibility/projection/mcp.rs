//! C7 cutover loader for B2/MCP tools: MCP `tools/list` descriptors plus the
//! *verified* plugin policy are mapped into the legacy [`ProjectedTool`] shape.
//!
//! Risk/approval/trust are never taken from the MCP server's self-description;
//! they come from the signed manifest / catalog context supplied by the host.
//! The MCP descriptor only contributes name, description and input schema (the
//! data the executor needs to build a call). This module is pure and does not
//! spawn a server or switch `tools_list`; the live stdio discovery and consumer
//! cutover remain the runtime-gated step.

use std::collections::HashMap;

use serde_json::Value;

use super::registry::ProjectedTool;

/// One tool descriptor as returned by an MCP `tools/list` result.
#[derive(Debug, Clone, PartialEq)]
pub struct McpToolDescriptor {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
}

/// Verified per-tool policy overrides from the signed manifest.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct McpToolPolicy {
    pub risk_level: Option<String>,
    pub needs_approval: Option<bool>,
}

/// The host-verified identity and default policy for one installed MCP plugin.
#[derive(Debug, Clone)]
pub struct McpPluginContext {
    pub plugin_id: String,
    pub plugin_version: String,
    /// Legacy trust vocabulary, e.g. `official` / `verified` / `community`.
    pub trust_level: String,
    pub default_risk_level: String,
    pub default_needs_approval: bool,
    /// Optional per-tool risk/approval overrides keyed by MCP tool name.
    pub tool_policies: HashMap<String, McpToolPolicy>,
}

/// Errors parsing an MCP `tools/list` payload.
#[derive(Debug)]
pub enum McpFeedError {
    MissingTools,
    InvalidTool { index: usize, detail: String },
}

impl std::fmt::Display for McpFeedError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            McpFeedError::MissingTools => {
                write!(f, "mcp tools/list payload has no tools array")
            }
            McpFeedError::InvalidTool { index, detail } => {
                write!(f, "invalid MCP tool at index {index}: {detail}")
            }
        }
    }
}

impl std::error::Error for McpFeedError {}

/// Parse a `tools/list` payload. Accepts the full JSON-RPC response
/// (`{result:{tools:[...]}}`), the bare result object (`{tools:[...]}`) or a
/// bare tools array.
pub fn parse_tools_list(payload: &Value) -> Result<Vec<McpToolDescriptor>, McpFeedError> {
    let tools_value = if let Some(tools) = payload.get("result").and_then(|r| r.get("tools")) {
        tools
    } else if let Some(tools) = payload.get("tools") {
        tools
    } else if payload.is_array() {
        payload
    } else {
        return Err(McpFeedError::MissingTools);
    };

    let tools = tools_value.as_array().ok_or(McpFeedError::MissingTools)?;

    let mut out = Vec::with_capacity(tools.len());
    for (index, tool) in tools.iter().enumerate() {
        let object = tool.as_object().ok_or(McpFeedError::InvalidTool {
            index,
            detail: "tool must be an object".to_string(),
        })?;
        let name = object
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        if name.is_empty() {
            return Err(McpFeedError::InvalidTool {
                index,
                detail: "missing non-empty name".to_string(),
            });
        }
        let description = object
            .get("description")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        // MCP inputSchema is required by the spec; tolerate a missing one with
        // an empty object so a lenient server still projects a callable tool.
        let input_schema = object
            .get("inputSchema")
            .cloned()
            .unwrap_or_else(|| serde_json::json!({"type":"object"}));
        out.push(McpToolDescriptor {
            name,
            description,
            input_schema,
        });
    }
    Ok(out)
}

/// Project discovered MCP descriptors into legacy registry tools using the
/// verified plugin context. Order is preserved.
pub fn project_mcp_tools(
    context: &McpPluginContext,
    descriptors: &[McpToolDescriptor],
) -> Vec<ProjectedTool> {
    descriptors
        .iter()
        .map(|tool| {
            let override_policy = context.tool_policies.get(&tool.name);
            let risk_level = override_policy
                .and_then(|p| p.risk_level.clone())
                .unwrap_or_else(|| context.default_risk_level.clone());
            let needs_approval = override_policy
                .and_then(|p| p.needs_approval)
                .unwrap_or(context.default_needs_approval);
            ProjectedTool {
                plugin_id: context.plugin_id.clone(),
                plugin_version: context.plugin_version.clone(),
                trust_level: context.trust_level.clone(),
                risk_level,
                tool_name: tool.name.clone(),
                description: tool.description.clone(),
                schema: tool.input_schema.clone(),
                needs_approval,
            }
        })
        .collect()
}

/// Bridge the existing `application/mcp` discovery result — the proto capability
/// descriptor returned by `probe_stdio_server` after initialize + tools/list —
/// into the UEA projection. This is the exact adapter the C7 cutover consumer
/// will call once `tools_list` switches; it does not change the active runtime.
pub fn project_discovered_mcp_tools(
    context: &McpPluginContext,
    discovered: &[crate::model::agent::McpToolDescriptor],
) -> Vec<ProjectedTool> {
    let descriptors: Vec<McpToolDescriptor> = discovered
        .iter()
        .map(|tool| McpToolDescriptor {
            name: tool.tool_name.clone(),
            description: tool.description.clone(),
            input_schema: serde_json::from_str::<Value>(&tool.input_schema_json)
                .unwrap_or_else(|_| serde_json::json!({"type": "object", "properties": {}})),
        })
        .collect();
    project_mcp_tools(context, &descriptors)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn github_context() -> McpPluginContext {
        let mut policies = HashMap::new();
        policies.insert(
            "github.search_issues".to_string(),
            McpToolPolicy {
                risk_level: Some("low".to_string()),
                needs_approval: Some(false),
            },
        );
        McpPluginContext {
            plugin_id: "peers.github-readonly".to_string(),
            plugin_version: "0.1.0".to_string(),
            trust_level: "official".to_string(),
            default_risk_level: "medium".to_string(),
            default_needs_approval: true,
            tool_policies: policies,
        }
    }

    // Shape captured from the real R2 server (`server/server.mjs`) tools/list.
    fn real_tools_list() -> Value {
        json!({
          "jsonrpc": "2.0", "id": 2,
          "result": { "tools": [
            {
              "name": "github.search_issues",
              "description": "Search issues and pull requests in one repository (read-only).",
              "inputSchema": {
                "type": "object",
                "properties": {
                  "repo": {"type": "string", "description": "owner/repo"},
                  "kind": {"type": "string", "enum": ["issues", "pulls"], "default": "issues"}
                },
                "required": ["repo"],
                "additionalProperties": false
              }
            },
            {
              "name": "github.get_issue",
              "description": "Get one issue by number (read-only).",
              "inputSchema": {"type": "object", "properties": {"repo": {"type":"string"}, "number": {"type":"integer","minimum":1}}, "required": ["repo","number"]}
            },
            {
              "name": "github.get_pull",
              "description": "Get one pull request by number (read-only).",
              "inputSchema": {"type": "object", "properties": {"repo": {"type":"string"}, "number": {"type":"integer","minimum":1}}, "required": ["repo","number"]}
            }
          ]}
        })
    }

    #[test]
    fn parses_full_jsonrpc_tools_list() {
        let tools = parse_tools_list(&real_tools_list()).unwrap();
        assert_eq!(tools.len(), 3);
        assert_eq!(tools[0].name, "github.search_issues");
        assert_eq!(tools[0].input_schema["required"][0], "repo");
        assert_eq!(tools[2].name, "github.get_pull");
    }

    #[test]
    fn accepts_bare_result_and_array() {
        let response = real_tools_list();
        let result = response.get("result").unwrap();
        assert_eq!(parse_tools_list(result).unwrap().len(), 3);
        let array = result.get("tools").unwrap();
        assert_eq!(parse_tools_list(array).unwrap().len(), 3);
    }

    #[test]
    fn missing_tools_is_an_error() {
        assert!(matches!(
            parse_tools_list(&json!({"result": {}})),
            Err(McpFeedError::MissingTools)
        ));
    }

    #[test]
    fn empty_name_is_rejected() {
        let bad = json!({"tools":[{"description":"x","inputSchema":{"type":"object"}}]});
        assert!(matches!(
            parse_tools_list(&bad),
            Err(McpFeedError::InvalidTool { index: 0, .. })
        ));
    }

    #[test]
    fn projects_real_github_tools_with_verified_policy() {
        let descriptors = parse_tools_list(&real_tools_list()).unwrap();
        let projected = project_mcp_tools(&github_context(), &descriptors);
        assert_eq!(projected.len(), 3);

        let search = &projected[0];
        assert_eq!(search.tool_name, "github.search_issues");
        // Per-tool override wins over the plugin default.
        assert_eq!(search.risk_level, "low");
        assert!(!search.needs_approval);
        assert_eq!(search.trust_level, "official");
        assert_eq!(search.plugin_id, "peers.github-readonly");
        assert_eq!(search.schema["additionalProperties"], false);

        // Tools without an override inherit the safe plugin defaults.
        let issue = &projected[1];
        assert_eq!(issue.risk_level, "medium");
        assert!(issue.needs_approval);

        // The emitted legacy entry is byte-shape compatible and carries the
        // real MCP schema through.
        let entry = search.registry_entry();
        assert_eq!(
            entry["name"],
            "plugin.peers.github-readonly.github.search_issues"
        );
        assert_eq!(entry["trustLevel"], "official");
        assert_eq!(entry["riskLevel"], "low");
        assert_eq!(entry["schema"]["required"][0], "repo");
        assert_eq!(entry["enabled"], false);
        assert_eq!(
            entry["reasonCode"],
            "CAPABILITY_BINDING_AND_LIVE_LEASE_REQUIRED"
        );
    }

    #[test]
    fn bridges_existing_proto_discovery_descriptor() {
        use crate::model::agent::McpToolDescriptor as ProtoDescriptor;
        let discovered = vec![ProtoDescriptor {
            tool_name: "github.get_issue".to_string(),
            description: "Get one issue by number (read-only).".to_string(),
            input_schema_json: r#"{"type":"object","required":["repo","number"],"properties":{}}"#
                .to_string(),
            ..Default::default()
        }];
        let projected = project_discovered_mcp_tools(&github_context(), &discovered);
        assert_eq!(projected.len(), 1);
        let tool = &projected[0];
        assert_eq!(tool.tool_name, "github.get_issue");
        assert_eq!(tool.schema["required"][1], "number");
        // No per-tool override for get_issue -> safe plugin defaults.
        assert_eq!(tool.risk_level, "medium");
        assert!(tool.needs_approval);
        assert_eq!(
            tool.registry_entry()["name"],
            "plugin.peers.github-readonly.github.get_issue"
        );
    }

    #[test]
    #[ignore = "requires node and PEERS_PLUGINS_HOME pointing at the peers-plugins checkout"]
    fn real_github_readonly_stdio_tools_list_projects_through_loader() {
        use std::io::{BufRead, BufReader, Write};
        use std::process::{Command, Stdio};
        use std::time::{Duration, Instant};

        let Ok(raw_home) = std::env::var("PEERS_PLUGINS_HOME") else {
            eprintln!("skip: PEERS_PLUGINS_HOME unset");
            return;
        };
        // Canonicalize: $HOME is a symlink (/home -> /data00/home) on this
        // host. The R2 entry guard compares import.meta.url against argv[1]; a
        // non-canonical absolute argv makes main() not run and the server exits.
        let Ok(home) = std::fs::canonicalize(&raw_home) else {
            eprintln!("skip: cannot canonicalize PEERS_PLUGINS_HOME={raw_home}");
            return;
        };
        let server = home.join("mcp/peers.github-readonly/server/server.mjs");
        if !server.exists() {
            eprintln!("skip: {} missing", server.display());
            return;
        }

        let mut child = Command::new("node")
            .arg(&server)
            .current_dir(server.parent().unwrap_or_else(|| std::path::Path::new(".")))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn real peers.github-readonly MCP server");
        let mut stdin = child.stdin.take().expect("stdin");
        let stdout = child.stdout.take().expect("stdout");
        let mut reader = BufReader::new(stdout);

        let send = |stdin: &mut std::process::ChildStdin, message: Value| {
            let mut line = serde_json::to_vec(&message).unwrap();
            line.push(b'\n');
            stdin.write_all(&line).unwrap();
            stdin.flush().unwrap();
        };
        let read_id = |reader: &mut BufReader<std::process::ChildStdout>, wanted: i64| -> Value {
            let deadline = Instant::now() + Duration::from_secs(20);
            let mut line = String::new();
            loop {
                assert!(
                    Instant::now() < deadline,
                    "timed out waiting for id {wanted}"
                );
                line.clear();
                let n = reader.read_line(&mut line).unwrap_or(0);
                assert!(n > 0, "MCP server closed stdout waiting for id {wanted}");
                if let Ok(value) = serde_json::from_str::<Value>(line.trim()) {
                    if value.get("id").and_then(Value::as_i64) == Some(wanted) {
                        return value;
                    }
                }
            }
        };

        send(
            &mut stdin,
            json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{
                "protocolVersion":"2024-11-05","capabilities":{},
                "clientInfo":{"name":"uea-projection-journey","version":"0.1.0"}}}),
        );
        let init = read_id(&mut reader, 1);
        assert!(
            init.get("result").is_some(),
            "initialize must succeed: {init}"
        );

        send(
            &mut stdin,
            json!({"jsonrpc":"2.0","method":"notifications/initialized"}),
        );
        send(
            &mut stdin,
            json!({"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}),
        );
        let listed = read_id(&mut reader, 2);

        // The production loader consumes the LIVE server payload, not a copy.
        let descriptors = parse_tools_list(&listed).expect("parse live tools/list");
        assert_eq!(
            descriptors.len(),
            3,
            "real R2 must expose three read-only tools"
        );
        let names: Vec<&str> = descriptors.iter().map(|t| t.name.as_str()).collect();
        assert_eq!(
            names,
            vec![
                "github.search_issues",
                "github.get_issue",
                "github.get_pull"
            ]
        );
        assert!(descriptors[0].input_schema["properties"]["repo"].is_object());

        let projected = project_mcp_tools(&github_context(), &descriptors);
        assert_eq!(projected.len(), 3);
        assert_eq!(
            projected[0].registry_entry()["name"],
            "plugin.peers.github-readonly.github.search_issues"
        );

        let _ = child.kill();
        let _ = child.wait();
    }
}
