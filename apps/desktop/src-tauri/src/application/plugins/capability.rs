use super::*;
use crate::application::tools::shell_process::ExecutionControl;
use crate::model::agent::ClientCapabilityRequest;
use sha2::{Digest, Sha256};
use std::sync::atomic::{AtomicU64, Ordering};

static PROJECTION_EPOCH: AtomicU64 = AtomicU64::new(1);

pub fn projection_epoch() -> u64 {
    PROJECTION_EPOCH.load(Ordering::Acquire)
}

pub(super) fn advance_projection() {
    PROJECTION_EPOCH.fetch_add(1, Ordering::AcqRel);
}

#[derive(Clone)]
pub struct PluginCapability {
    pub capability_id: String,
    pub version: String,
    pub tool_name: String,
    pub definition: Vec<u8>,
    pub(super) plugin: PluginManifest,
    pub(super) tool: PluginToolManifest,
}

fn identity_hash(parts: &[&str]) -> String {
    let mut hash = Sha256::new();
    for part in parts {
        hash.update((part.len() as u64).to_be_bytes());
        hash.update(part.as_bytes());
    }
    hex::encode(hash.finalize())
}

fn projection(actor_ptid: &str, plugin: &PluginManifest, tool: &PluginToolManifest) -> Result<PluginCapability, String> {
    let runtime = serde_json::to_vec(&tool.runtime).map_err(|_| "PLUGIN_DEFINITION_INVALID")?;
    let definition = serde_json::to_vec(&json!({
        "plugin_id": plugin.plugin_id,
        "tool_name": tool.name,
        "description": tool.description,
        "package_version": plugin.version,
        "schema": tool.schema,
        "runtime_digest": hex::encode(Sha256::digest(&runtime)),
    })).map_err(|_| "PLUGIN_DEFINITION_INVALID")?;
    if definition.len() > 128 * 1024 { return Err("PLUGIN_DEFINITION_TOO_LARGE".into()); }
    let identity = identity_hash(&[actor_ptid, &plugin.plugin_id, &tool.name]);
    let version = hex::encode(Sha256::digest(&definition));
    Ok(PluginCapability {
        capability_id: format!("plugin.tool.{identity}"),
        tool_name: format!("plugin_tool_{}_{}", &identity[..24], &version[..24]),
        version, definition, plugin: plugin.clone(), tool: tool.clone(),
    })
}

pub fn capabilities(actor_ptid: &str) -> Result<Vec<PluginCapability>, String> {
    if !actor_ptid.starts_with("ptid:") { return Err("PLUGIN_ACTOR_REQUIRED".into()); }
    let guard = plugin_store().lock().map_err(|_| "PLUGIN_STORE_LOCK_FAILED")?;
    let mut result = Vec::new();
    for plugin in &guard.plugins {
        // Revalidate persisted packages too. Old malformed metadata cannot
        // become an executable capability after an application upgrade.
        validate_manifest(&plugin.manifest)?;
        for tool in &plugin.manifest.tools {
            result.push(projection(actor_ptid, &plugin.manifest, tool)?);
        }
    }
    Ok(result)
}

pub fn execute_capability(
    actor_ptid: &str,
    request: &ClientCapabilityRequest,
    arguments: Value,
    record_side_effect_start: &mut dyn FnMut() -> Result<(), String>,
    control: &ExecutionControl,
    max_result_bytes: usize,
) -> Result<Value, String> {
    check_execution(control)?;
    let selected = capabilities(actor_ptid)?.into_iter()
        .find(|item| item.capability_id == request.capability_id
            && item.version == request.schema_version && item.tool_name == request.tool_name)
        .ok_or("PLUGIN_MANIFEST_MISMATCH")?;
    if !arguments.is_object() { return Err("PLUGIN_ARGUMENTS_INVALID".into()); }
    let started = std::time::Instant::now();
    // The snapshot is immutable and no store lock spans the side effect.
    // A replacement after selection applies to the next dispatch; the old
    // dispatch retains its exact already-approved runtime.
    check_execution(control)?;
    record_side_effect_start()?;
    let output = super::runtime::execute(&selected.tool.runtime, &arguments, control, max_result_bytes)?;
    check_execution(control)?;
    let result = json!({
        "ok": true, "toolName": request.tool_name, "callId": request.tool_call_id,
        "arguments": redact_json_value(&arguments),
        "durationMs": started.elapsed().as_millis() as u64,
        "output": output,
        "audit": {
            "source": "plugin", "pluginId": selected.plugin.plugin_id,
            "toolName": selected.tool.name, "actorPtid": actor_ptid,
            "capabilityVersion": selected.version, "executionOwner": "desktop-rust",
            "executedAt": now_rfc3339()
        }
    });
    if serde_json::to_vec(&result).map_err(|_| "PLUGIN_RESULT_ENCODING_FAILED")?.len() > max_result_bytes {
        return Err("PLUGIN_RESULT_TOO_LARGE".into());
    }
    Ok(result)
}

pub(super) fn check_execution(control: &ExecutionControl) -> Result<(), String> {
    if control.cancelled.load(Ordering::Acquire) { return Err("PLUGIN_EXECUTION_CANCELLED".into()); }
    control.remaining_execution_budget().map(|_| ())
}
