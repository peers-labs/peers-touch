//! Kernel execution path for legacy plugins imported into v1 records.
//!
//! This replaces the removed legacy plugin capability selection + runtime
//! execution for the migratable subset. It resolves the actor-scoped capability
//! triple from `records.json` + preserved `legacy-manifest.json` and executes
//! `static` runtimes. Retired `http` connectors are deliberately refused with a
//! stable code: they must be re-authored as D17 independent backends behind
//! the D15 gateway rather than silently revived.
//!
//! The capability *identity* (`capability_id`) uses only actor + raw pluginId +
//! tool name and therefore preserves the historical hash. The `version` digest
//! additionally binds the runtime descriptor; the kernel digests the preserved
//! runtime document canonically, so kernel registration and resolution are
//! self-consistent. In-flight capability versions from the old store are
//! ephemeral and are not carried across the cutover.

use client_capability_core::control::ExecutionControl;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::atomic::Ordering;

use crate::application::extensibility::install::records::PluginSourceStore;
use crate::application::extensibility::projection::legacy_import::project_tool;
use crate::application::extensibility::projection::registry::CapabilityRefs;
use crate::application::security::redact_json_value;

use super::import::load_preserved_manifest;

/// Stable error code for legacy HTTP connectors that must be re-authored.
pub const HTTP_RETIRED_CODE: &str = "PLUGIN_HTTP_RETIRED_REAUTHOR_D17";
const MANIFEST_MISMATCH: &str = "PLUGIN_MANIFEST_MISMATCH";

/// Resolve and execute one imported capability.
///
/// `version` is the kernel capability version (`schema_version` on the wire).
/// Returns the same result envelope shape as the legacy executor so the
/// dispatch layer can swap sources without changing clients.
pub fn execute_imported_capability(
    store: &PluginSourceStore,
    actor_ptid: &str,
    capability_id: &str,
    version: &str,
    tool_name: &str,
    call_id: &str,
    arguments: Value,
    max_result_bytes: usize,
    control: Option<&ExecutionControl>,
    record_side_effect_start: &mut dyn FnMut() -> Result<(), String>,
) -> Result<Value, String> {
    if !actor_ptid.starts_with("ptid:") {
        return Err("PLUGIN_ACTOR_REQUIRED".to_string());
    }
    if !arguments.is_object() {
        return Err("PLUGIN_ARGUMENTS_INVALID".to_string());
    }
    check_control(control)?;

    let selection = select_capability(store, actor_ptid, capability_id, version, tool_name)?
        .ok_or_else(|| MANIFEST_MISMATCH.to_string())?;

    let started = std::time::Instant::now();
    check_control(control)?;
    // Same barrier point as the legacy executor: after the immutable selection
    // and second control check, immediately before the runtime side effect.
    record_side_effect_start()?;
    let output = execute_runtime(&selection.runtime, &arguments, max_result_bytes)?;
    check_control(control)?;

    let result = json!({
        "ok": true,
        "toolName": tool_name,
        "callId": call_id,
        "arguments": redact_json_value(&arguments),
        "durationMs": started.elapsed().as_millis() as u64,
        "output": output,
        "audit": {
            "source": "plugin",
            "pluginId": selection.raw_plugin_id,
            "toolName": selection.tool_name,
            "actorPtid": actor_ptid,
            "capabilityVersion": version,
            "executionOwner": "desktop-rust",
            "executedAt": now_rfc3339()
        }
    });
    if serde_json::to_vec(&result)
        .map_err(|_| "PLUGIN_RESULT_ENCODING_FAILED".to_string())?
        .len()
        > max_result_bytes
    {
        return Err("PLUGIN_RESULT_TOO_LARGE".to_string());
    }
    Ok(result)
}

struct Selection {
    raw_plugin_id: String,
    tool_name: String,
    runtime: Value,
}

/// One imported tool's kernel capability triple plus the runtime descriptor.
pub struct ImportedCapability {
    pub refs: CapabilityRefs,
    pub raw_plugin_id: String,
    pub runtime: Value,
    /// Canonical definition bytes advertised as `plugin_definition_json`;
    /// these are exactly the bytes whose sha256 is [`CapabilityRefs::version`].
    pub definition_bytes: Vec<u8>,
}

/// List every imported tool's actor-scoped capability triple. This is the
/// registration-side counterpart of [`execute_imported_capability`] and lets
/// the contract registry advertise exactly the ids/versions the executor
/// resolves.
pub fn list_imported_capabilities(
    store: &PluginSourceStore,
    actor_ptid: &str,
) -> Result<Vec<ImportedCapability>, String> {
    let records = store
        .list_installed()
        .map_err(|error| format!("failed to list installed records: {error}"))?;
    let mut capabilities = Vec::new();
    for record in &records {
        let Some(manifest) = load_preserved_manifest(store, record)? else {
            continue;
        };
        let Some(tools) = manifest.get("tools").and_then(Value::as_array) else {
            continue;
        };
        for tool in tools {
            let Some(projected) = project_tool(record, &manifest, tool) else {
                continue;
            };
            let Some(runtime) = tool.get("runtime").cloned() else {
                continue;
            };
            let digest = runtime_digest(&runtime);
            let refs = projected.capability_refs(actor_ptid, &digest);
            let definition_bytes =
                serde_json::to_vec(&projected.definition(&digest)).unwrap_or_default();
            capabilities.push(ImportedCapability {
                refs,
                raw_plugin_id: projected.plugin_id,
                runtime,
                definition_bytes,
            });
        }
    }
    Ok(capabilities)
}

/// Find the capability matching the full triple. Returns `Ok(None)` when no
/// imported tool matches; surfaces store/read errors.
fn select_capability(
    store: &PluginSourceStore,
    actor_ptid: &str,
    capability_id: &str,
    version: &str,
    tool_name: &str,
) -> Result<Option<Selection>, String> {
    for capability in list_imported_capabilities(store, actor_ptid)? {
        let refs = &capability.refs;
        if refs.capability_id == capability_id
            && refs.version == version
            && refs.tool_name == tool_name
        {
            return Ok(Some(Selection {
                raw_plugin_id: capability.raw_plugin_id,
                tool_name: refs.tool_name.clone(),
                runtime: capability.runtime,
            }));
        }
    }
    Ok(None)
}

/// Execute a preserved legacy runtime descriptor.
///
/// Static responses are declarative and do not interpolate arguments, so the
/// arguments are validated by the caller but not consumed here.
fn execute_runtime(runtime: &Value, _arguments: &Value, max_bytes: usize) -> Result<Value, String> {
    let kind = runtime
        .get("kind")
        .and_then(Value::as_str)
        .unwrap_or("unknown");
    match kind {
        "static" => {
            let response = runtime.get("response").cloned().unwrap_or(Value::Null);
            if serde_json::to_vec(&response)
                .map_err(|_| "PLUGIN_RESULT_ENCODING_FAILED".to_string())?
                .len()
                > max_bytes
            {
                return Err("PLUGIN_RESULT_TOO_LARGE".to_string());
            }
            Ok(redact_json_value(&response))
        }
        "http" => Err(HTTP_RETIRED_CODE.to_string()),
        _ => Err("PLUGIN_RUNTIME_UNSUPPORTED".to_string()),
    }
}

fn check_control(control: Option<&ExecutionControl>) -> Result<(), String> {
    let Some(control) = control else {
        return Ok(());
    };
    if control.cancelled.load(Ordering::Acquire) {
        return Err("PLUGIN_EXECUTION_CANCELLED".to_string());
    }
    control
        .remaining_execution_budget()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

fn runtime_digest(runtime: &Value) -> String {
    let bytes = serde_json::to_vec(runtime).unwrap_or_default();
    hex::encode(Sha256::digest(bytes))
}

fn now_rfc3339() -> String {
    let unix = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let dt =
        time::OffsetDateTime::from_unix_timestamp(unix).unwrap_or(time::OffsetDateTime::UNIX_EPOCH);
    dt.format(&time::format_description::well_known::Rfc3339)
        .unwrap_or_else(|_| "1970-01-01T00:00:00Z".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::application::extensibility::migration::import::import_store_json;
    use std::fs;

    fn legacy_store_json() -> String {
        serde_json::json!({
            "plugins": [{
                "installedAt": "2026-12-13T10:00:00Z",
                "manifest": {
                    "pluginId": "demo",
                    "name": "Demo",
                    "version": "1.0.0",
                    "trustLevel": "community",
                    "riskLevel": "medium",
                    "tools": [
                        {"name":"summarize","description":"s","schema":{"type":"object"},
                         "runtime":{"kind":"static","response":{"summary":"static-ok"}}},
                        {"name":"hook","description":"h","schema":{},
                         "runtime":{"kind":"http","url":"https://example.invalid","method":"POST"}}
                    ]
                }
            }]
        })
        .to_string()
    }

    fn temp_store(tag: &str) -> PluginSourceStore {
        let dir = std::env::temp_dir().join(format!(
            "uea-exec-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        PluginSourceStore::new(dir)
    }

    #[test]
    fn static_capability_executes_through_kernel_and_http_is_refused() {
        let store = temp_store("static");
        import_store_json(&store, &legacy_store_json(), 1).unwrap();
        let actor = "ptid:person:kernel";

        // Build the triple exactly as the kernel resolver does.
        let records = store.list_installed().unwrap();
        let manifest = load_preserved_manifest(&store, &records[0])
            .unwrap()
            .unwrap();
        let static_tool = &manifest["tools"][0];
        let projected = project_tool(&records[0], &manifest, static_tool).unwrap();
        let refs = projected.capability_refs(actor, &runtime_digest(&static_tool["runtime"]));

        let envelope = execute_imported_capability(
            &store,
            actor,
            &refs.capability_id,
            &refs.version,
            &refs.tool_name,
            "call-1",
            serde_json::json!({"text": "hi"}),
            1_000_000,
            None,
            &mut || Ok(()),
        )
        .unwrap();
        assert_eq!(envelope["ok"], true);
        assert_eq!(envelope["output"]["summary"], "static-ok");
        assert_eq!(envelope["audit"]["pluginId"], "demo");
        assert_eq!(envelope["audit"]["capabilityVersion"], refs.version);

        // Wrong version is a manifest mismatch (no silent fallback).
        let mismatch = execute_imported_capability(
            &store,
            actor,
            &refs.capability_id,
            "deadbeef",
            &refs.tool_name,
            "c",
            serde_json::json!({}),
            1_000_000,
            None,
            &mut || Ok(()),
        );
        assert_eq!(mismatch.unwrap_err(), MANIFEST_MISMATCH);

        // HTTP tool resolves but execution is refused pending D17.
        let http_tool = &manifest["tools"][1];
        let http_projected = project_tool(&records[0], &manifest, http_tool).unwrap();
        let http_refs =
            http_projected.capability_refs(actor, &runtime_digest(&http_tool["runtime"]));
        let http_error = execute_imported_capability(
            &store,
            actor,
            &http_refs.capability_id,
            &http_refs.version,
            &http_refs.tool_name,
            "c",
            serde_json::json!({}),
            1_000_000,
            None,
            &mut || Ok(()),
        )
        .unwrap_err();
        assert_eq!(http_error, HTTP_RETIRED_CODE);

        let _ = fs::remove_dir_all(store.base_dir());
    }

    #[test]
    fn requires_ptid_actor_and_object_arguments() {
        let store = temp_store("guard");
        import_store_json(&store, &legacy_store_json(), 1).unwrap();
        let err = execute_imported_capability(
            &store,
            "alice",
            "id",
            "v",
            "t",
            "c",
            serde_json::json!({}),
            1024,
            None,
            &mut || Ok(()),
        )
        .unwrap_err();
        assert_eq!(err, "PLUGIN_ACTOR_REQUIRED");
        let err = execute_imported_capability(
            &store,
            "ptid:a",
            "id",
            "v",
            "t",
            "c",
            serde_json::json!([1]),
            1024,
            None,
            &mut || Ok(()),
        )
        .unwrap_err();
        assert_eq!(err, "PLUGIN_ARGUMENTS_INVALID");
        let _ = fs::remove_dir_all(store.base_dir());
    }
}
