use crate::application::browser::AgentBrowserBridge;
use crate::application::skills_market::managed_package;
use crate::application::{mcp, oauth2, tools};
use crate::model::agent::ClientCapabilityRequest;
use client_capability_core::fenced_executor::{CapabilityContract, CapabilityExecutor};
use client_capability_core::resource_registry::LocalResource;
use serde_json::Value;
#[cfg(feature = "acceptance-webdriver")]
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, AtomicU8, Ordering};
use std::sync::Arc;
#[cfg(feature = "acceptance-webdriver")]
use std::sync::{Mutex, OnceLock};

const EXTERNAL_IDEMPOTENCY_UNSUPPORTED: &str = "CLIENT_CAPABILITY_EXTERNAL_IDEMPOTENCY_UNSUPPORTED";
#[cfg(feature = "acceptance-webdriver")]
const EXTERNAL_IDEMPOTENCY_CONFLICT: &str = "CLIENT_CAPABILITY_EXTERNAL_IDEMPOTENCY_CONFLICT";

#[cfg(feature = "acceptance-webdriver")]
#[derive(Clone)]
struct AcceptanceExternalIdempotencyRecord {
    request_fingerprint: String,
    result: Value,
}

#[cfg(feature = "acceptance-webdriver")]
static ACCEPTANCE_EXTERNAL_IDEMPOTENCY_RESULTS: OnceLock<
    Mutex<HashMap<String, AcceptanceExternalIdempotencyRecord>>,
> = OnceLock::new();

pub struct LocalCapabilityExecutor {
    actor_ptid: String,
    contracts: HashMap<String, CapabilityContract>,
    browser: Option<Arc<AgentBrowserBridge>>,
    computer: Option<Arc<crate::application::computer_use::ComputerUseBridge>>,
    execution_attempts: AtomicU64,
    /// Machine-local per-session shell authorization shared with the
    /// supervisor so the user can raise/lower it without rebuilding the
    /// executor. Never derived from a Station/model envelope.
    shell_mode: Arc<AtomicU8>,
}

impl LocalCapabilityExecutor {
    pub fn new(
        actor_ptid: &str,
        contracts: impl IntoIterator<Item = CapabilityContract>,
        browser: Option<Arc<AgentBrowserBridge>>,
        shell_mode: Arc<AtomicU8>,
    ) -> Result<Self, String> {
        if !actor_ptid.starts_with("ptid:") {
            return Err("local capability executor requires an actor PTID".to_string());
        }
        let mut indexed = HashMap::new();
        for contract in contracts {
            if contract.capability_id.trim().is_empty()
                || contract.schema_version.trim().is_empty()
                || contract.max_argument_bytes == 0
            {
                return Err("local capability contract is incomplete".to_string());
            }
            if !matches!(
                contract.capability_id.as_str(),
                "filesystem.read"
                    | "filesystem.list"
                    | "filesystem.write"
                    | "filesystem.edit"
                    | "filesystem.glob"
                    | "filesystem.search"
                    | "filesystem.patch"
                    | "clipboard.read"
                    | "clipboard.write"
                    | "shell.execute"
                    | "shell.allowlist"
                    | "skill.resource.read"
                    | "browser.observe"
                    | "browser.interact"
                    | "browser.debug.observe"
                    | "browser.debug.interact"
                    | "computer.observe"
                    | "computer.interact"
            ) && !is_mcp_capability_id(&contract.capability_id)
                && !is_connector_capability_id(&contract.capability_id)
                && !is_plugin_capability_id(&contract.capability_id)
            {
                return Err(format!(
                    "unsupported local capability contract: {}",
                    contract.capability_id
                ));
            }
            if matches!(
                contract.capability_id.as_str(),
                "browser.observe"
                    | "browser.interact"
                    | "browser.debug.observe"
                    | "browser.debug.interact"
            ) {
                if browser.is_none() {
                    return Err(
                        "browser capability advertised without a managed browser bridge"
                            .to_string(),
                    );
                }
            }
            if contract.supports_external_idempotency
                && !has_external_idempotency_adapter(&contract.capability_id)
            {
                return Err(format!(
                    "{} has no external-idempotency adapter",
                    contract.capability_id
                ));
            }
            if indexed
                .insert(contract.capability_id.clone(), contract)
                .is_some()
            {
                return Err("duplicate local capability contract".to_string());
            }
        }
        Ok(Self {
            actor_ptid: actor_ptid.to_string(),
            contracts: indexed,
            browser,
            computer: None,
            execution_attempts: AtomicU64::new(0),
            shell_mode,
        })
    }

    pub fn execution_attempt_count(&self) -> u64 {
        self.execution_attempts.load(Ordering::SeqCst)
    }

    pub(crate) fn with_computer_use(
        mut self,
        computer: Option<Arc<crate::application::computer_use::ComputerUseBridge>>,
    ) -> Self {
        self.computer = computer;
        self
    }

    pub(crate) fn computer_use(
        &self,
    ) -> Option<&Arc<crate::application::computer_use::ComputerUseBridge>> {
        self.computer.as_ref()
    }

    fn shell_mode(&self) -> tools::ShellMode {
        tools::ShellMode::from_u8(self.shell_mode.load(Ordering::SeqCst))
    }
}

impl CapabilityExecutor for LocalCapabilityExecutor {
    fn contract(&self, capability_id: &str) -> Option<CapabilityContract> {
        self.contracts.get(capability_id).cloned()
    }

    fn execution_error_is_indeterminate(
        &self,
        request: &ClientCapabilityRequest,
        error: &str,
    ) -> bool {
        matches!(
            request.capability_id.as_str(),
            "computer.observe" | "computer.interact"
        ) && error == crate::application::computer_use::SIDE_EFFECT_UNKNOWN
    }

    fn result_failure(
        &self,
        request: &ClientCapabilityRequest,
        result: &[u8],
    ) -> Option<crate::model::agent::ToolExecutionFailure> {
        tools::result_failure::builtin_result_failure(
            result,
            &request.tool_name,
            &request.tool_call_id,
        )
    }

    fn execute(
        &self,
        request: &ClientCapabilityRequest,
        resources: &[LocalResource],
        external_idempotency_key: Option<&str>,
        record_side_effect_start: &mut dyn FnMut() -> Result<(), String>,
    ) -> Result<Vec<u8>, String> {
        self.execute_with_control(
            request,
            resources,
            external_idempotency_key,
            record_side_effect_start,
            None,
        )
    }

    fn execute_with_control(
        &self,
        request: &ClientCapabilityRequest,
        resources: &[LocalResource],
        external_idempotency_key: Option<&str>,
        record_side_effect_start: &mut dyn FnMut() -> Result<(), String>,
        control: Option<Arc<client_capability_core::control::ExecutionControl>>,
    ) -> Result<Vec<u8>, String> {
        self.execution_attempts.fetch_add(1, Ordering::SeqCst);
        let arguments: Value = serde_json::from_slice(&request.bounded_arguments)
            .map_err(|_| "CLIENT_CAPABILITY_ARGUMENTS_INVALID".to_string())?;
        if requires_local_resource(&request.capability_id) && resources.is_empty() {
            return Err("CLIENT_CAPABILITY_RESOURCE_REQUIRED".to_string());
        }
        let workspace_root = resources.first().map(|resource| resource.locator.as_str());
        let allowed_roots = resources
            .iter()
            .map(|resource| resource.locator.clone())
            .collect::<Vec<_>>();
        let shell_mode = self.shell_mode();
        let execute_once = || {
            Ok(match request.capability_id.as_str() {
                "shell.allowlist" if request.tool_name.starts_with("local_process_") => {
                    record_side_effect_start()?;
                    crate::application::terminal::background::execute(
                        &self.actor_ptid,
                        request,
                        &arguments,
                        workspace_root.ok_or("CLIENT_CAPABILITY_RESOURCE_REQUIRED")?,
                        &resources[0].opaque_ref,
                        shell_mode,
                        control
                            .clone()
                            .ok_or("CLIENT_CAPABILITY_EXECUTION_CONTROL_REQUIRED")?,
                    )
                    .unwrap_or_else(|error| {
                        tools::result_failure::builtin_failure_result(
                            &request.tool_name,
                            &request.tool_call_id,
                            &error,
                        )
                    })
                }
                capability_id
                    if tools::builtin_local_tool_name(capability_id, &request.tool_name)
                        .is_some() =>
                {
                    record_side_effect_start()?;
                    tools::execute_builtin_local_tool_with_control(
                        &request.tool_name,
                        arguments,
                        workspace_root,
                        Some(&allowed_roots),
                        Some(&request.tool_call_id),
                        shell_mode,
                        control.clone(),
                    )
                    .unwrap_or_else(|error| {
                        tools::result_failure::builtin_failure_result(
                            &request.tool_name,
                            &request.tool_call_id,
                            &error,
                        )
                    })
                }
                "skill.resource.read" => {
                    record_side_effect_start()?;
                    execute_managed_skill_resource_read(arguments)?
                }
                "browser.observe"
                | "browser.interact"
                | "browser.debug.observe"
                | "browser.debug.interact" => {
                    record_side_effect_start()?;
                    let bridge = self.browser.as_ref().ok_or("BROWSER_BRIDGE_UNAVAILABLE")?;
                    bridge.execute(request, &arguments, control.clone())?
                }
                "computer.observe" | "computer.interact" => self
                    .computer
                    .as_ref()
                    .ok_or("COMPUTER_DRIVER_UNAVAILABLE")?
                    .execute(
                        request,
                        &arguments,
                        control
                            .clone()
                            .ok_or("CLIENT_CAPABILITY_EXECUTION_CONTROL_REQUIRED")?,
                        record_side_effect_start,
                    )?,
                capability_id if is_mcp_capability_id(capability_id) => {
                    record_side_effect_start()?;
                    execute_mcp_capability(
                        &self.actor_ptid,
                        capability_id,
                        arguments,
                        workspace_root,
                        &allowed_roots,
                        &request.tool_call_id,
                        &request.tool_name,
                        control.clone(),
                    )?
                }
                capability_id if is_connector_capability_id(capability_id) => {
                    record_side_effect_start()?;
                    oauth2::execute_oauth_connector_tool(
                        &self.actor_ptid,
                        capability_id,
                        &request.schema_version,
                        &arguments,
                        Some(&request.tool_call_id),
                        control.as_deref(),
                    )?
                }
                capability_id if is_plugin_capability_id(capability_id) => {
                    let contract = self
                        .contracts
                        .get(capability_id)
                        .ok_or("CLIENT_CAPABILITY_NOT_REGISTERED")?;
                    let control_ref = control
                        .as_deref()
                        .ok_or("CLIENT_CAPABILITY_EXECUTION_CONTROL_REQUIRED")?;
                    // The kernel executor invokes the side-effect barrier at the
                    // same point the legacy executor did.
                    let root = crate::application::extensibility::cutover::plugins_root()?;
                    let store =
                        crate::application::extensibility::install::records::PluginSourceStore::new(
                            &root,
                        );
                    crate::application::extensibility::cutover::ensure_legacy_imported(
                        &root, &store,
                    )?;
                    crate::application::extensibility::migration::legacy_executor::execute_imported_capability(
                        &store,
                        &self.actor_ptid,
                        &request.capability_id,
                        &request.schema_version,
                        &request.tool_name,
                        &request.tool_call_id,
                        arguments,
                        contract.max_result_bytes,
                        Some(control_ref),
                        record_side_effect_start,
                    )?
                }
                _ => return Err("CLIENT_CAPABILITY_NOT_REGISTERED".to_string()),
            })
        };
        let mut result = match external_idempotency_key {
            Some(key) => {
                execute_with_external_idempotency(&self.actor_ptid, request, key, execute_once)?
            }
            None => execute_once()?,
        };
        redact_local_locators(&mut result, resources);
        serde_json::to_vec(&result)
            .map_err(|_| "CLIENT_CAPABILITY_RESULT_ENCODING_FAILED".to_string())
    }
}

fn has_external_idempotency_adapter(capability_id: &str) -> bool {
    cfg!(feature = "acceptance-webdriver") && capability_id == "clipboard.read"
}

fn execute_with_external_idempotency<F>(
    actor_ptid: &str,
    request: &ClientCapabilityRequest,
    external_idempotency_key: &str,
    execute_once: F,
) -> Result<Value, String>
where
    F: FnOnce() -> Result<Value, String>,
{
    #[cfg(not(feature = "acceptance-webdriver"))]
    {
        let _ = (actor_ptid, request, external_idempotency_key, execute_once);
        Err(EXTERNAL_IDEMPOTENCY_UNSUPPORTED.to_string())
    }
    #[cfg(feature = "acceptance-webdriver")]
    {
        if !has_external_idempotency_adapter(&request.capability_id)
            || external_idempotency_key.trim().is_empty()
        {
            return Err(EXTERNAL_IDEMPOTENCY_UNSUPPORTED.to_string());
        }
        let scope = acceptance_idempotency_hash(&[
            actor_ptid.as_bytes(),
            request.capability_id.as_bytes(),
            external_idempotency_key.as_bytes(),
        ]);
        let request_fingerprint = acceptance_idempotency_hash(&[
            request.capability_id.as_bytes(),
            request.schema_version.as_bytes(),
            &request.bounded_arguments,
        ]);
        let mut records = ACCEPTANCE_EXTERNAL_IDEMPOTENCY_RESULTS
            .get_or_init(|| Mutex::new(HashMap::new()))
            .lock()
            .map_err(|_| "acceptance external-idempotency adapter lock poisoned".to_string())?;
        if let Some(existing) = records.get(&scope) {
            if existing.request_fingerprint != request_fingerprint {
                return Err(EXTERNAL_IDEMPOTENCY_CONFLICT.to_string());
            }
            return Ok(existing.result.clone());
        }
        let result = execute_once()?;
        records.insert(
            scope,
            AcceptanceExternalIdempotencyRecord {
                request_fingerprint,
                result: result.clone(),
            },
        );
        Ok(result)
    }
}

#[cfg(feature = "acceptance-webdriver")]
fn acceptance_idempotency_hash(parts: &[&[u8]]) -> String {
    let mut hasher = Sha256::new();
    for part in parts {
        hasher.update((part.len() as u64).to_be_bytes());
        hasher.update(part);
    }
    hex::encode(hasher.finalize())
}

fn is_connector_capability_id(capability_id: &str) -> bool {
    let Some(hash) = capability_id.strip_prefix("connector.resource.") else {
        return false;
    };
    hash.len() == 64
        && hash
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn is_mcp_capability_id(capability_id: &str) -> bool {
    let Some(hash) = capability_id.strip_prefix("mcp.tool.") else {
        return false;
    };
    hash.len() == 64
        && hash
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn is_plugin_capability_id(capability_id: &str) -> bool {
    let Some(hash) = capability_id.strip_prefix("plugin.tool.") else {
        return false;
    };
    hash.len() == 64
        && hash
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn execute_mcp_capability(
    actor_ptid: &str,
    capability_id: &str,
    arguments: Value,
    workspace_root: Option<&str>,
    allowed_roots: &[String],
    tool_call_id: &str,
    tool_name: &str,
    control: Option<Arc<client_capability_core::control::ExecutionControl>>,
) -> Result<Value, String> {
    let execution = mcp::mcp_execute_capability(
        actor_ptid,
        capability_id,
        arguments,
        Some(tool_call_id.to_string()),
        workspace_root.map(str::to_string),
        Some(allowed_roots.to_vec()),
        control.ok_or("CLIENT_CAPABILITY_EXECUTION_CONTROL_REQUIRED")?,
    );
    if !execution.ok {
        return Err("CLIENT_CAPABILITY_EXECUTION_FAILED".to_string());
    }
    let payload = execution
        .data
        .ok_or_else(|| "CLIENT_CAPABILITY_EXECUTION_FAILED".to_string())?;
    let mut result: Value = serde_json::from_str(&payload.status)
        .map_err(|_| "CLIENT_CAPABILITY_RESULT_ENCODING_FAILED".to_string())?;
    result["toolName"] = Value::String(tool_name.to_string());
    result["callId"] = Value::String(tool_call_id.to_string());
    if result.get("ok").and_then(Value::as_bool) == Some(false) {
        let error = tools::ToolError::execution_failed(
            result
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("MCP tool execution failed"),
        );
        result["failure"] =
            tools::result_failure::builtin_failure_result(tool_name, tool_call_id, &error)
                ["failure"]
                .clone();
    }
    Ok(result)
}

fn execute_managed_skill_resource_read(arguments: Value) -> Result<Value, String> {
    let skill_id = arguments
        .get("skill_id")
        .and_then(Value::as_str)
        .ok_or_else(|| "SKILL_RESOURCE_SKILL_ID_REQUIRED".to_string())?;
    let version = arguments
        .get("version")
        .and_then(Value::as_i64)
        .filter(|value| *value > 0)
        .ok_or_else(|| "SKILL_RESOURCE_VERSION_REQUIRED".to_string())?;
    let path = arguments
        .get("path")
        .and_then(Value::as_str)
        .ok_or_else(|| "SKILL_RESOURCE_PATH_REQUIRED".to_string())?;
    let expected_hash = arguments
        .get("content_hash")
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty());
    let content = managed_package::read_managed_resource(skill_id, version, path, expected_hash)?;
    Ok(serde_json::json!({
        "path": path,
        "version": version,
        "size": content.len(),
        "content": String::from_utf8(content)
            .map_err(|_| "SKILL_RESOURCE_NOT_UTF8".to_string())?,
    }))
}

fn redact_local_locators(value: &mut Value, resources: &[LocalResource]) {
    match value {
        Value::String(text) => {
            *text = redact_text(text, resources);
        }
        Value::Array(items) => {
            for item in items {
                redact_local_locators(item, resources);
            }
        }
        Value::Object(fields) => {
            let existing = std::mem::take(fields);
            for (key, mut item) in existing {
                redact_local_locators(&mut item, resources);
                fields.insert(redact_text(&key, resources), item);
            }
        }
        _ => {}
    }
}

fn requires_local_resource(capability_id: &str) -> bool {
    matches!(
        capability_id,
        "filesystem.read"
            | "filesystem.list"
            | "filesystem.write"
            | "filesystem.edit"
            | "filesystem.glob"
            | "filesystem.search"
            | "filesystem.patch"
            | "shell.execute"
            | "shell.allowlist"
    )
}

fn redact_text(text: &str, resources: &[LocalResource]) -> String {
    resources
        .iter()
        .fold(text.to_string(), |redacted, resource| {
            if resource.locator.is_empty() {
                redacted
            } else {
                redacted.replace(&resource.locator, &resource.opaque_ref)
            }
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn resource() -> LocalResource {
        LocalResource {
            opaque_ref: "resource-1".to_string(),
            locator: "/private/device/alice/workspace".to_string(),
            permission_grant_id: "grant-1".to_string(),
            integrity_hash: "sha256:file".to_string(),
        }
    }

    #[test]
    fn resource_capabilities_fail_closed_without_an_opaque_resource() {
        assert!(requires_local_resource("filesystem.read"));
        assert!(requires_local_resource("filesystem.list"));
        assert!(requires_local_resource("shell.execute"));
        assert!(!requires_local_resource(&format!(
            "mcp.tool.{}",
            "a".repeat(64)
        )));
        assert!(!requires_local_resource("clipboard.read"));

        let executor = LocalCapabilityExecutor::new(
            "ptid:person:test",
            [CapabilityContract {
                capability_id: "filesystem.read".to_string(),
                schema_version: "1".to_string(),
                max_argument_bytes: 1024,
                max_result_bytes: 1024,
                supports_external_idempotency: false,
            }],
            None,
            Arc::new(AtomicU8::new(0)),
        )
        .unwrap();
        let request = ClientCapabilityRequest {
            capability_id: "filesystem.read".to_string(),
            bounded_arguments: br#"{"path":"note.txt"}"#.to_vec(),
            ..Default::default()
        };
        assert_eq!(executor.execution_attempt_count(), 0);
        let mut side_effect_starts = 0;
        assert_eq!(
            executor
                .execute(&request, &[], None, &mut || {
                    side_effect_starts += 1;
                    Ok(())
                })
                .unwrap_err(),
            "CLIENT_CAPABILITY_RESOURCE_REQUIRED"
        );
        assert_eq!(executor.execution_attempt_count(), 1);
        assert_eq!(side_effect_starts, 0);
    }

    #[test]
    fn locator_redaction_covers_nested_values_and_object_keys() {
        let mut value = json!({
            "/private/device/alice/workspace/key": {
                "message": "failed opening /private/device/alice/workspace/file.txt"
            }
        });
        redact_local_locators(&mut value, &[resource()]);
        let encoded = serde_json::to_string(&value).unwrap();
        assert!(!encoded.contains("/private/device/alice/workspace"));
        assert!(encoded.contains("resource-1/file.txt"));
        assert!(encoded.contains("resource-1/key"));
    }

    #[test]
    fn managed_skill_resource_contract_is_registered() {
        let executor = LocalCapabilityExecutor::new(
            "ptid:person:test",
            [CapabilityContract {
                capability_id: "skill.resource.read".to_string(),
                schema_version: "1".to_string(),
                max_argument_bytes: 4096,
                max_result_bytes: 65536,
                supports_external_idempotency: false,
            }],
            None,
            Arc::new(AtomicU8::new(0)),
        )
        .expect("managed Skill resource capability should register");
        assert!(executor.contract("skill.resource.read").is_some());
    }

    #[test]
    fn connector_contracts_require_station_derived_capability_ids() {
        let capability_id = format!("connector.resource.{}", "a".repeat(64));
        let executor = LocalCapabilityExecutor::new(
            "ptid:person:test",
            [CapabilityContract {
                capability_id: capability_id.clone(),
                schema_version: "manifest-version".to_string(),
                max_argument_bytes: 1024,
                max_result_bytes: 1024,
                supports_external_idempotency: false,
            }],
            None,
            Arc::new(AtomicU8::new(0)),
        )
        .expect("Station-derived Connector capability should register");
        assert!(executor.contract(&capability_id).is_some());

        let invalid = LocalCapabilityExecutor::new(
            "ptid:person:test",
            [CapabilityContract {
                capability_id: "connector.github".to_string(),
                schema_version: "1".to_string(),
                max_argument_bytes: 1024,
                max_result_bytes: 1024,
                supports_external_idempotency: false,
            }],
            None,
            Arc::new(AtomicU8::new(0)),
        );
        assert!(invalid.is_err());
    }

    #[cfg(feature = "acceptance-webdriver")]
    #[test]
    fn acceptance_external_idempotency_reuses_result_and_rejects_payload_conflict() {
        let request = ClientCapabilityRequest {
            capability_id: "clipboard.read".to_string(),
            schema_version: "1".to_string(),
            bounded_arguments: br#"{}"#.to_vec(),
            ..Default::default()
        };
        let key = format!("external-key-{}", std::process::id());
        let mut side_effect_count = 0;
        let first = execute_with_external_idempotency("ptid:person:test", &request, &key, || {
            side_effect_count += 1;
            Ok(json!({"text": "first"}))
        })
        .unwrap();
        let replay = execute_with_external_idempotency("ptid:person:test", &request, &key, || {
            side_effect_count += 1;
            Ok(json!({"text": "second"}))
        })
        .unwrap();
        assert_eq!(first, replay);
        assert_eq!(side_effect_count, 1);

        let conflicting = ClientCapabilityRequest {
            bounded_arguments: br#"{"different":true}"#.to_vec(),
            ..request
        };
        assert_eq!(
            execute_with_external_idempotency("ptid:person:test", &conflicting, &key, || {
                side_effect_count += 1;
                Ok(json!({"text": "conflict"}))
            },)
            .unwrap_err(),
            EXTERNAL_IDEMPOTENCY_CONFLICT
        );
        assert_eq!(side_effect_count, 1);
    }

    /// Exact-source Journey: a legacy plugin seeded into the redirected storage
    /// root is imported into the kernel, its capability triple is registered as
    /// a contract, and the call traverses `LocalCapabilityExecutor` end to end.
    #[test]
    fn imported_static_plugin_dispatches_through_kernel_executor() {
        use crate::application::extensibility::cutover;
        use crate::application::extensibility::install::records::PluginSourceStore;
        use crate::application::extensibility::migration::legacy_executor::list_imported_capabilities;
        use crate::application::extensibility::test_support;
        use client_capability_core::control::ExecutionControl;

        const ACTOR: &str = "ptid:person:kernel-journey";

        test_support::with_temp_storage_root(|| {
            test_support::seed_legacy_store();

            let root = cutover::plugins_root().expect("plugins root resolves");
            let store = PluginSourceStore::new(&root);
            cutover::ensure_legacy_imported(&root, &store).expect("legacy import");

            let capability = list_imported_capabilities(&store, ACTOR)
                .expect("kernel capabilities")
                .into_iter()
                .next()
                .expect("sample summarize capability");

            let contract = CapabilityContract {
                capability_id: capability.refs.capability_id.clone(),
                schema_version: capability.refs.version.clone(),
                max_argument_bytes: 64 * 1024,
                max_result_bytes: 256 * 1024,
                supports_external_idempotency: false,
            };
            let executor = LocalCapabilityExecutor::new(
                ACTOR,
                [contract],
                None,
                Arc::new(AtomicU8::new(0)),
            )
            .expect("executor");

            let request = ClientCapabilityRequest {
                capability_id: capability.refs.capability_id.clone(),
                schema_version: capability.refs.version.clone(),
                tool_name: capability.refs.tool_name.clone(),
                tool_call_id: "call-journey-1".to_string(),
                bounded_arguments: br#"{"text":"hello"}"#.to_vec(),
                ..Default::default()
            };

            let mut control = ExecutionControl::default();
            control.bind_execution_deadline(10_000, 0).unwrap();
            let mut side_effects = 0;
            let bytes = executor
                .execute_with_control(
                    &request,
                    &[],
                    None,
                    &mut || {
                        side_effects += 1;
                        Ok(())
                    },
                    Some(Arc::new(control)),
                )
                .expect("kernel dispatch succeeds");

            let envelope: serde_json::Value = serde_json::from_slice(&bytes).expect("json");
            assert_eq!(envelope["ok"], true);
            assert_eq!(envelope["output"]["summary"], "ok");
            assert_eq!(envelope["audit"]["pluginId"], "demo");
            assert_eq!(envelope["audit"]["executionOwner"], "desktop-rust");
            assert_eq!(side_effects, 1);
        });
    }
}
