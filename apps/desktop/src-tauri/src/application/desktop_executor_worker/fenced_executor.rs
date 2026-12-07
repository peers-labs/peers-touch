use super::receipt_ledger::{ReceiptLedger, ReceiptRecord};
use super::recovery_signer::sign_terminal_recovery;
use super::resource_registry::{
    LocalArtifact, LocalResource, RegisterResource, ResourceRegistry, RESOURCE_KIND_CLAIM,
    RESOURCE_KIND_GRANT, RegistryOutputCapture,
};
use crate::application::tools::shell_process::ExecutionControl;
use crate::model::agent::{
    ClientCapabilityReceipt, ClientCapabilityReceiptStatus, ClientCapabilityRequest,
    ClientExecutionReplayPolicy, ClientResourceRef, ReceiptRecoveryScopePayload, TurnArtifact,
    TurnArtifactKind, TurnArtifactLocator, ToolArtifactRole, ToolArtifactSource,
};
use prost::Message;
use sha2::{Digest, Sha256};
#[cfg(test)]
use std::fs;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

const INVALID_RESOURCE_REFERENCE_ERROR: &str = "CLIENT_INVALID_RESOURCE_REFERENCE";
pub(crate) const STATION_TAKEOVER_REQUIRED: &str = "CLIENT_CAPABILITY_STATION_TAKEOVER_REQUIRED";
pub(crate) const ACCEPTANCE_BARRIER_PREPARED_BEFORE_EFFECT: &str =
    "executor-prepared-before-effect";
pub(crate) const ACCEPTANCE_BARRIER_EFFECT_BEFORE_APPLIED: &str = "executor-effect-before-applied";
pub(crate) const ACCEPTANCE_BARRIER_APPLIED_BEFORE_RESULT: &str = "executor-applied-before-result";
pub(crate) const ACCEPTANCE_WORKER_INTERRUPTED: &str = "CAPABILITY_ACCEPTANCE_WORKER_INTERRUPTED";
pub(crate) const ACCEPTANCE_BARRIER_CANCEL_RESULT_RACE: &str = "cancel-result-race";

#[derive(Debug, Clone)]
pub struct ExecutionLease {
    pub station_peer_id: String,
    pub actor_ptid: String,
    pub device_id: String,
    pub capability_session_id: String,
    pub executor_lease_id: String,
    pub lease_revision: u64,
    pub expires_at_ms: i64,
    pub revoked: bool,
}

pub(crate) fn receipt_recovery_lease(
    station_peer_id: &str,
    actor_ptid: &str,
    device_id: &str,
    envelope: &ClientCapabilityRequest,
) -> ExecutionLease {
    ExecutionLease {
        station_peer_id: station_peer_id.to_string(),
        actor_ptid: actor_ptid.to_string(),
        device_id: device_id.to_string(),
        capability_session_id: envelope.capability_session_id.clone(),
        executor_lease_id: envelope.executor_lease_id.clone(),
        lease_revision: envelope.capability_lease_revision,
        expires_at_ms: 0,
        revoked: true,
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CapabilityContract {
    pub capability_id: String,
    pub schema_version: String,
    pub max_argument_bytes: usize,
    pub max_result_bytes: usize,
    pub supports_external_idempotency: bool,
}

pub trait CapabilityExecutor {
    fn contract(&self, capability_id: &str) -> Option<CapabilityContract>;

    fn execute(
        &self,
        request: &ClientCapabilityRequest,
        resources: &[LocalResource],
        external_idempotency_key: Option<&str>,
        record_side_effect_start: &mut dyn FnMut() -> Result<(), String>,
    ) -> Result<Vec<u8>, String>;

    fn execute_with_control(
        &self,
        request: &ClientCapabilityRequest,
        resources: &[LocalResource],
        external_idempotency_key: Option<&str>,
        record_side_effect_start: &mut dyn FnMut() -> Result<(), String>,
        _control: Option<Arc<ExecutionControl>>,
    ) -> Result<Vec<u8>, String> {
        self.execute(
            request,
            resources,
            external_idempotency_key,
            record_side_effect_start,
        )
    }
}

pub trait ReceiptReporter {
    fn submit(&self, receipt: &ClientCapabilityReceipt) -> Result<(), String>;
}

#[derive(Debug, Clone, PartialEq)]
pub struct ConsumeOutcome {
    pub receipt: ClientCapabilityReceipt,
    pub duplicate: bool,
    pub side_effect_executed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct InvalidResourceReference {
    resource_kind: String,
    resource_ref_hash: String,
}

enum ResourceResolutionError {
    Invalid(InvalidResourceReference),
    Internal(String),
}

pub struct FencedExecutor<'a> {
    lease: &'a ExecutionLease,
    ledger: &'a ReceiptLedger,
    resources: &'a ResourceRegistry,
    signing_key_id: &'a str,
    signing_key: &'a ed25519_dalek::SigningKey,
    executor: &'a dyn CapabilityExecutor,
    reporter: &'a dyn ReceiptReporter,
    control: Option<Arc<ExecutionControl>>,
    live_revision: Option<&'a AtomicU64>,
    live_revoked: Option<&'a AtomicBool>,
    lease_gate: Option<&'a Mutex<()>>,
    live_expiry: Option<&'a AtomicI64>,
}

impl<'a> FencedExecutor<'a> {
    pub fn new(
        lease: &'a ExecutionLease,
        ledger: &'a ReceiptLedger,
        resources: &'a ResourceRegistry,
        signing_key_id: &'a str,
        signing_key: &'a ed25519_dalek::SigningKey,
        executor: &'a dyn CapabilityExecutor,
        reporter: &'a dyn ReceiptReporter,
    ) -> Self {
        Self {
            lease,
            ledger,
            resources,
            signing_key_id,
            signing_key,
            executor,
            reporter,
            control: None,
            live_revision: None,
            live_revoked: None,
            lease_gate: None,
            live_expiry: None,
        }
    }

    pub(crate) fn with_live_execution(
        mut self,
        control: Arc<ExecutionControl>,
        live_revision: &'a AtomicU64,
        live_revoked: &'a AtomicBool,
    ) -> Self {
        self.control = Some(control);
        self.live_revision = Some(live_revision);
        self.live_revoked = Some(live_revoked);
        self
    }

    pub(crate) fn with_live_admission(
        mut self,
        lease_gate: &'a Mutex<()>,
        live_expiry: &'a AtomicI64,
    ) -> Self {
        self.lease_gate = Some(lease_gate);
        self.live_expiry = Some(live_expiry);
        self
    }

    pub fn consume(&self, envelope: ClientCapabilityRequest) -> Result<ConsumeOutcome, String> {
        self.consume_with_scenario_hook(envelope, &mut |_, _| Ok(false))
    }

    /// A durable terminal result can be reported under its original recovery
    /// scope after renewal. This does not admit PREPARED or unknown work.
    pub(crate) fn terminal_receipt_recovery_lease(
        &self,
        envelope: &ClientCapabilityRequest,
    ) -> Result<Option<ExecutionLease>, String> {
        let Some(record) = self.ledger.load(&envelope.tool_call_id, envelope.fencing_token)? else {
            return Ok(None);
        };
        ensure_identical_envelope(&record, envelope, &self.lease.station_peer_id)?;
        if !matches!(
            ClientCapabilityReceiptStatus::try_from(record.receipt.status),
            Ok(ClientCapabilityReceiptStatus::Applied
                | ClientCapabilityReceiptStatus::Failed
                | ClientCapabilityReceiptStatus::ReconciledUnknown)
        ) {
            return Ok(None);
        }
        Ok(Some(receipt_recovery_lease(
            &self.lease.station_peer_id,
            &self.lease.actor_ptid,
            &self.lease.device_id,
            envelope,
        )))
    }

    pub fn consume_with_scenario_hook(
        &self,
        envelope: ClientCapabilityRequest,
        hook: &mut dyn FnMut(&str, &ClientCapabilityRequest) -> Result<bool, String>,
    ) -> Result<ConsumeOutcome, String> {
        self.consume_at_with_scenario_hook(envelope, now_unix_ms(), hook)
    }

    pub(crate) fn consume_at(
        &self,
        envelope: ClientCapabilityRequest,
        now_ms: i64,
    ) -> Result<ConsumeOutcome, String> {
        self.consume_at_with_scenario_hook(envelope, now_ms, &mut |_, _| Ok(false))
    }

    fn consume_at_with_scenario_hook(
        &self,
        envelope: ClientCapabilityRequest,
        now_ms: i64,
        hook: &mut dyn FnMut(&str, &ClientCapabilityRequest) -> Result<bool, String>,
    ) -> Result<ConsumeOutcome, String> {
        let contract = self.validate_envelope(&envelope, now_ms)?;
        let control = self.control.clone().unwrap_or_default();
        control.bind_execution_deadline(timestamp_ms(required_timestamp(
            envelope.execution_deadline.as_ref(), "execution_deadline",
        )?)?, now_ms)?;
        if let Some(input) = envelope.hook_input.as_ref() {
            if input.hook_run_id.is_empty() || input.payload_json.is_empty()
                || input.payload_json.len() > 1024 * 1024
                || serde_json::from_slice::<serde_json::Value>(&input.payload_json).is_err() {
                return Err("CLIENT_HOOK_INPUT_INVALID".into());
            }
            match input.action_kind.as_str() {
                "command" if envelope.tool_name == "local_shell_exec" => {
                    control.bind_command_input(&input.payload_json)?;
                }
                "http" if envelope.capability_id.starts_with("mcp.tool.") => {
                    control.bind_http_hook_input(input.clone())?;
                },
                _ => return Err("CLIENT_HOOK_INPUT_TRANSPORT_UNAVAILABLE".into()),
            }
        }

        if let Some(existing) = self
            .ledger
            .load(&envelope.tool_call_id, envelope.fencing_token)?
        {
            ensure_identical_envelope(&existing, &envelope, &self.lease.station_peer_id)?;
            return self.resume_existing(&envelope, existing, now_ms, hook, control);
        }

        if self.lease.revoked || self.lease.expires_at_ms <= now_ms {
            return Err("CLIENT_CAPABILITY_LEASE_INACTIVE".to_string());
        }
        if timestamp_ms(required_timestamp(
            envelope.execution_deadline.as_ref(),
            "execution_deadline",
        )?)? <= now_ms
        {
            return Err("CLIENT_CAPABILITY_EXECUTION_DEADLINE_EXPIRED".to_string());
        }

        let prepared = prepared_receipt(&envelope, now_ms);
        self.ledger
            .prepare(&self.lease.station_peer_id, &envelope, &prepared)?;
        self.reporter.submit(&prepared).map_err(|error| {
            format!("submit PREPARED receipt before local side effect: {error}")
        })?;
        interrupt_at(hook, ACCEPTANCE_BARRIER_PREPARED_BEFORE_EFFECT, &envelope)?;

        let resolved_resources = match self.resolve_resources(&envelope, now_ms) {
            Ok(resources) => resources,
            Err(ResourceResolutionError::Invalid(invalid)) => {
                let bounded_result = invalid.bounded_result()?;
                return self.commit_and_submit_terminal(
                    &envelope,
                    terminal_receipt(
                        &envelope,
                        prepared.side_effect_receipt_id,
                        ClientCapabilityReceiptStatus::Failed,
                        bounded_result,
                        INVALID_RESOURCE_REFERENCE_ERROR,
                        now_ms,
                    ),
                    false,
                    false,
                    now_ms,
                    hook,
                );
            }
            Err(ResourceResolutionError::Internal(error)) => return Err(error),
        };

        self.execute_after_prepared(
            &envelope,
            &resolved_resources,
            &contract,
            false,
            now_ms,
            hook,
            control,
        )
    }

    fn resume_existing(
        &self,
        envelope: &ClientCapabilityRequest,
        existing: ReceiptRecord,
        now_ms: i64,
        hook: &mut dyn FnMut(&str, &ClientCapabilityRequest) -> Result<bool, String>,
        control: Arc<ExecutionControl>,
    ) -> Result<ConsumeOutcome, String> {
        if existing.receipt.status != ClientCapabilityReceiptStatus::Prepared as i32 {
            let outbound = self.receipt_for_submission(envelope, existing.receipt, now_ms)?;
            interrupt_at(hook, ACCEPTANCE_BARRIER_APPLIED_BEFORE_RESULT, envelope)?;
            self.reporter.submit(&outbound)?;
            if outbound.error_code != INVALID_RESOURCE_REFERENCE_ERROR {
                self.cleanup_resources(envelope)?;
            }
            return Ok(ConsumeOutcome {
                receipt: outbound,
                duplicate: true,
                side_effect_executed: false,
            });
        }
        if existing.side_effect_count == 0 {
            interrupt_at(hook, ACCEPTANCE_BARRIER_PREPARED_BEFORE_EFFECT, envelope)?;
            let contract = self
                .executor
                .contract(&envelope.capability_id)
                .ok_or_else(|| "CLIENT_CAPABILITY_NOT_REGISTERED".to_string())?;
            let resources =
                self.resolve_resources(envelope, now_ms)
                    .map_err(|error| match error {
                        ResourceResolutionError::Invalid(_) => {
                            "CLIENT_CAPABILITY_RESOURCE_REFERENCE_INVALID".to_string()
                        }
                        ResourceResolutionError::Internal(error) => error,
                    })?;
            return self
                .execute_after_prepared(envelope, &resources, &contract, true, now_ms, hook, control);
        }

        match ClientExecutionReplayPolicy::try_from(envelope.replay_policy)
            .unwrap_or(ClientExecutionReplayPolicy::Unspecified)
        {
            ClientExecutionReplayPolicy::NoReplayAfterPrepared => {
                let recovered = self.resources.recover_tool_artifacts(&tool_source(envelope, ToolArtifactRole::Output))?;
                let mut receipt = terminal_receipt(
                    envelope,
                    existing.receipt.side_effect_receipt_id,
                    ClientCapabilityReceiptStatus::ReconciledUnknown,
                    Vec::new(),
                    "CLIENT_CAPABILITY_SIDE_EFFECT_UNKNOWN",
                    now_ms,
                );
                receipt.artifacts = recovered.iter().map(|local| turn_artifact(envelope, local, now_ms)).collect();
                self.commit_and_submit_terminal(
                envelope, receipt,
                true,
                false,
                now_ms,
                hook,
                )
            },
            ClientExecutionReplayPolicy::WithExternalIdempotency => {
                self.ensure_execution_authority(envelope, now_ms)?;
                Err(STATION_TAKEOVER_REQUIRED.to_string())
            }
            ClientExecutionReplayPolicy::Unspecified => {
                Err("CLIENT_CAPABILITY_REPLAY_POLICY_UNSPECIFIED".to_string())
            }
        }
    }

    fn ensure_execution_authority(
        &self,
        envelope: &ClientCapabilityRequest,
        now_ms: i64,
    ) -> Result<(), String> {
        if self.lease.revoked || self.lease.expires_at_ms <= now_ms {
            return Err("CLIENT_CAPABILITY_LEASE_INACTIVE".to_string());
        }
        if timestamp_ms(required_timestamp(
            envelope.execution_deadline.as_ref(),
            "execution_deadline",
        )?)? <= now_ms
        {
            return Err("CLIENT_CAPABILITY_EXECUTION_DEADLINE_EXPIRED".to_string());
        }
        Ok(())
    }

    fn execute_after_prepared(
        &self,
        envelope: &ClientCapabilityRequest,
        resources: &[LocalResource],
        contract: &CapabilityContract,
        duplicate: bool,
        prepared_at_ms: i64,
        hook: &mut dyn FnMut(&str, &ClientCapabilityRequest) -> Result<bool, String>,
        control: Arc<ExecutionControl>,
    ) -> Result<ConsumeOutcome, String> {
        let idempotency_key = match ClientExecutionReplayPolicy::try_from(envelope.replay_policy)
            .unwrap_or(ClientExecutionReplayPolicy::Unspecified)
        {
            ClientExecutionReplayPolicy::WithExternalIdempotency => {
                if !contract.supports_external_idempotency {
                    return Err("CLIENT_CAPABILITY_EXTERNAL_IDEMPOTENCY_UNSUPPORTED".to_string());
                }
                Some(envelope.external_idempotency_key.as_str())
            }
            ClientExecutionReplayPolicy::NoReplayAfterPrepared => None,
            ClientExecutionReplayPolicy::Unspecified => {
                return Err("CLIENT_CAPABILITY_REPLAY_POLICY_UNSPECIFIED".to_string())
            }
        };
        let side_effect_receipt_id = self
            .ledger
            .load(&envelope.tool_call_id, envelope.fencing_token)?
            .ok_or_else(|| "CLIENT_CAPABILITY_PREPARED_RECEIPT_MISSING".to_string())?
            .receipt
            .side_effect_receipt_id;
        control.retain_output(Arc::new(RegistryOutputCapture::new(
            self.resources.clone(), tool_source(envelope, ToolArtifactRole::Output),
        )))?;
        if envelope.tool_name == "local_process_start" {
            let ledger = self.ledger.clone();
            let original = envelope.clone();
            control.retain_applied_receipt_check(move || {
                ledger.load(&original.tool_call_id, original.fencing_token)
                    .ok().flatten().is_some_and(|record| {
                        record.envelope == original
                            && record.receipt.status == ClientCapabilityReceiptStatus::Applied as i32
                    })
            })?;
        }
        let mut record_side_effect_start = || {
            // The durable latch orders Stop/revoke and admission. Renewal only
            // extends this same targeted lease; it never rewrites the envelope.
            let _admission = self.lease_gate
                .map(|gate| gate.lock().map_err(|_| "capability lease gate poisoned"))
                .transpose()?;
            if control.cancelled.load(Ordering::Acquire) {
                return Err("CLIENT_CAPABILITY_EXECUTION_STOPPED".to_string());
            }
            if self.lease.revoked
                || self.live_revoked.is_some_and(|revoked| revoked.load(Ordering::Acquire))
                || self.live_expiry.map_or(self.lease.expires_at_ms,
                    |expiry| expiry.load(Ordering::Acquire)) <= now_unix_ms()
            {
                return Err("CLIENT_CAPABILITY_LEASE_INACTIVE".to_string());
            }
            control.remaining_execution_budget()?;
            self.ledger.record_side_effect_start(envelope)
        };
        let executed = self.executor.execute_with_control(
            envelope,
            resources,
            idempotency_key,
            &mut record_side_effect_start,
            Some(control.clone()),
        );
        let mut artifacts = Vec::new();
        let executed = executed.and_then(|mut result| {
            artifacts =
                self.materialize_turn_artifacts(envelope, &mut result, now_unix_ms())?;
            if result.len() > contract.max_result_bytes {
                let local = self.resources.store_tool_artifact(
                    &result, "tool-output.json", "application/json",
                    tool_source(envelope, ToolArtifactRole::Output),
                )?;
                let original: serde_json::Value = serde_json::from_slice(&result)
                    .map_err(|_| "CLIENT_CAPABILITY_RESULT_ENCODING_FAILED")?;
                let retained = turn_artifact(envelope, &local, now_unix_ms());
                result = serde_json::to_vec(&serde_json::json!({
                    "ok": original.get("ok").cloned().unwrap_or(serde_json::Value::Bool(true)),
                    "toolName": envelope.tool_name, "callId": envelope.tool_call_id,
                    "failure": original.get("failure"),
                    "output": { "summary": "Complete output retained as an immutable resource.",
                        "resource_ref": local.artifact_ref, "mime_type": local.mime_type,
                        "size": local.size, "sha256": local.sha256 },
                })).map_err(|_| "CLIENT_CAPABILITY_RESULT_ENCODING_FAILED")?;
                artifacts.push(retained);
            }
            Ok(result)
        });
        for local in self.resources.retained_tool_artifacts(&tool_source(envelope, ToolArtifactRole::Output))? {
            if !artifacts.iter().any(|artifact| artifact.artifact_id == local.artifact_ref) {
                artifacts.push(turn_artifact(envelope, &local, now_unix_ms()));
            }
        }
        let side_effect_executed = self
            .ledger
            .load(&envelope.tool_call_id, envelope.fencing_token)?
            .is_some_and(|record| record.side_effect_count > 0);
        if side_effect_executed {
            interrupt_at(hook, ACCEPTANCE_BARRIER_EFFECT_BEFORE_APPLIED, envelope)?;
        }
        let terminal_at_ms = now_unix_ms().max(prepared_at_ms);
        let mut receipt = match executed {
            Ok(result) if result.len() <= contract.max_result_bytes => {
                let failure = crate::application::tools::result_failure::builtin_result_failure(
                    &result,
                    &envelope.tool_name,
                    &envelope.tool_call_id,
                );
                terminal_receipt(
                    envelope,
                    side_effect_receipt_id,
                    if failure.is_some() {
                        ClientCapabilityReceiptStatus::Failed
                    } else {
                        ClientCapabilityReceiptStatus::Applied
                    },
                    result,
                    failure
                        .as_ref()
                        .map(|failure| failure.code.as_str())
                        .unwrap_or(""),
                    terminal_at_ms,
                )
            }
            Ok(_) => terminal_receipt(
                envelope,
                side_effect_receipt_id,
                ClientCapabilityReceiptStatus::Failed,
                Vec::new(),
                "CLIENT_CAPABILITY_RESULT_TOO_LARGE",
                terminal_at_ms,
            ),
            Err(error_code) => terminal_receipt(
                envelope,
                side_effect_receipt_id,
                if error_code == crate::application::computer_use::SIDE_EFFECT_UNKNOWN {
                    ClientCapabilityReceiptStatus::ReconciledUnknown
                } else {
                    ClientCapabilityReceiptStatus::Failed
                },
                Vec::new(),
                &error_code,
                terminal_at_ms,
            ),
        };
        receipt.artifacts = artifacts;
        self.commit_and_submit_terminal(
            envelope,
            receipt,
            duplicate,
            side_effect_executed,
            terminal_at_ms,
            hook,
        )
    }

    fn materialize_turn_artifacts(
        &self,
        envelope: &ClientCapabilityRequest,
        result: &mut Vec<u8>,
        now_ms: i64,
    ) -> Result<Vec<TurnArtifact>, String> {
        if envelope.capability_id == "browser.observe" && envelope.tool_name == "browser_screenshot"
        {
            return self.materialize_browser_screenshot(envelope, result, now_ms);
        }
        let mut payload: serde_json::Value = match serde_json::from_slice(result) {
            Ok(payload) => payload,
            Err(_) if !matches!(envelope.capability_id.as_str(), "filesystem.write" | "filesystem.edit" | "filesystem.patch") => {
                return Ok(Vec::new());
            }
            Err(_) => return Err("CLIENT_CAPABILITY_ARTIFACT_RESULT_INVALID".into()),
        };
        // Builtin local tools wrap their payload under `output`; MCP tools
        // return the artifact array at the top level. Accept both.
        let candidates = match artifact_candidates_mut(&mut payload) {
            Some(candidates) => candidates,
            None => {
                return Ok(Vec::new());
            }
        };
        let mut artifacts = Vec::with_capacity(candidates.len());
        for candidate in candidates {
            let object = candidate
                .as_object_mut()
                .ok_or_else(|| "CLIENT_CAPABILITY_ARTIFACT_RESULT_INVALID".to_string())?;
            let name = artifact_string(object, "name")?;
            let claimed_ref = artifact_string(object, "client_local_ref")?;
            let claimed_sha = artifact_string(object, "sha256")?;
            let claimed_size = object
                .get("size")
                .and_then(serde_json::Value::as_u64)
                .ok_or_else(|| "CLIENT_CAPABILITY_ARTIFACT_RESULT_INVALID".to_string())?;
            let local = self.resources.resolve_artifact(&claimed_ref)
                .map_err(|_| "CLIENT_CAPABILITY_ARTIFACT_REFERENCE_INVALID")?;
            let source = local.tool_source.as_ref().ok_or("CLIENT_TOOL_ARTIFACT_SOURCE_REQUIRED")?;
            if *source != tool_source(envelope, ToolArtifactRole::try_from(source.role)
                .map_err(|_| "CLIENT_TOOL_ARTIFACT_SOURCE_INVALID")?) {
                return Err("CLIENT_TOOL_ARTIFACT_SOURCE_MISMATCH".into());
            }
            self.resources.verify_tool_artifact(&local)?;
            if local.size != claimed_size || local.sha256 != claimed_sha || local.name != name {
                return Err("CLIENT_CAPABILITY_ARTIFACT_INTEGRITY_MISMATCH".to_string());
            }
            let artifact_id = local.artifact_ref.clone();
            let sha256 = local.sha256.clone();
            object.insert(
                "client_local_ref".to_string(),
                serde_json::Value::String(artifact_id.clone()),
            );
            // TW-D4 change facts: the device tool is the authoritative source
            // of before/after digests and the unified diff; Station validates
            // them again against the persisted artifact.
            let change_type = artifact_string(object, "change_type").unwrap_or_default();
            let before_sha256 = object
                .get("before_sha256")
                .and_then(serde_json::Value::as_str)
                .unwrap_or_default()
                .to_string();
            let before_size = object
                .get("before_size")
                .and_then(serde_json::Value::as_u64)
                .unwrap_or(0);
            let unified_diff = object
                .get("unified_diff")
                .and_then(serde_json::Value::as_str)
                .unwrap_or_default()
                .to_string();
            let diff_truncated = object
                .get("diff_truncated")
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(false);
            artifacts.push(TurnArtifact {
                artifact_id,
                turn_id: envelope.turn_id.clone(),
                agent_id: String::new(),
                tool_call_id: envelope.tool_call_id.clone(),
                kind: retained_artifact_kind(&local),
                name,
                size: claimed_size,
                sha256,
                change_type,
                before_sha256,
                before_size,
                unified_diff,
                diff_truncated,
                locator: Some(TurnArtifactLocator {
                    client_local_ref: local.artifact_ref,
                    client_device_id: self.lease.device_id.clone(),
                    station_object_ref: String::new(),
                }),
                created_at: Some(timestamp_from_ms(now_ms)),
                conversation_id: envelope.conversation_id.clone(),
                mime_type: local.mime_type,
                browser_source: None,
                tool_source: local.tool_source,
                native_source: None,
                resource_bundle: None,
            });
        }
        *result = serde_json::to_vec(&payload)
            .map_err(|_| "CLIENT_CAPABILITY_ARTIFACT_RESULT_ENCODING_FAILED".to_string())?;
        Ok(artifacts)
    }

    fn materialize_browser_screenshot(
        &self,
        envelope: &ClientCapabilityRequest,
        result: &mut Vec<u8>,
        now_ms: i64,
    ) -> Result<Vec<TurnArtifact>, String> {
        let mut payload: serde_json::Value = serde_json::from_slice(result)
            .map_err(|_| "CLIENT_BROWSER_ARTIFACT_RESULT_INVALID".to_string())?;
        let Some(candidates) = artifact_candidates_mut(&mut payload) else {
            return Ok(Vec::new());
        };
        if candidates.len() != 1 {
            return Err("CLIENT_BROWSER_ARTIFACT_RESULT_INVALID".to_string());
        }
        let object = candidates[0]
            .as_object()
            .ok_or_else(|| "CLIENT_BROWSER_ARTIFACT_RESULT_INVALID".to_string())?;
        let reference = artifact_string(object, "client_local_ref")?;
        let local = self.resources.resolve_artifact(&reference)?;
        let source = local
            .browser_source
            .as_ref()
            .ok_or_else(|| "CLIENT_BROWSER_ARTIFACT_SOURCE_INVALID".to_string())?;
        if source.conversation_id != envelope.conversation_id
            || source.turn_id != envelope.turn_id
            || source.attempt_id != envelope.attempt_id
            || source.tool_call_id != envelope.tool_call_id
            || source.device_id != envelope.target_device_id
            || source.device_id != self.lease.device_id
            || source.capability_session_id != envelope.capability_session_id
            || local.mime_type != "image/png"
            || artifact_string(object, "mime_type")? != local.mime_type
            || artifact_string(object, "name")? != local.name
            || artifact_string(object, "sha256")? != local.sha256
            || object.get("size").and_then(serde_json::Value::as_u64) != Some(local.size)
        {
            return Err("CLIENT_BROWSER_ARTIFACT_SOURCE_MISMATCH".to_string());
        }
        self.resources.read_browser_artifact(&local)?;
        Ok(vec![TurnArtifact {
            artifact_id: local.artifact_ref.clone(),
            conversation_id: envelope.conversation_id.clone(),
            turn_id: envelope.turn_id.clone(),
            tool_call_id: envelope.tool_call_id.clone(),
            kind: TurnArtifactKind::Image as i32,
            name: local.name,
            size: local.size,
            sha256: local.sha256,
            mime_type: local.mime_type,
            browser_source: local.browser_source,
            locator: Some(TurnArtifactLocator {
                client_local_ref: local.artifact_ref,
                client_device_id: self.lease.device_id.clone(),
                station_object_ref: String::new(),
            }),
            created_at: Some(timestamp_from_ms(now_ms)),
            ..Default::default()
        }])
    }

    fn commit_and_submit_terminal(
        &self,
        envelope: &ClientCapabilityRequest,
        mut receipt: ClientCapabilityReceipt,
        duplicate: bool,
        side_effect_executed: bool,
        now_ms: i64,
        hook: &mut dyn FnMut(&str, &ClientCapabilityRequest) -> Result<bool, String>,
    ) -> Result<ConsumeOutcome, String> {
        receipt.execution_started = self
            .ledger
            .load(&envelope.tool_call_id, envelope.fencing_token)?
            .is_some_and(|record| record.side_effect_count > 0);
        let stored = self.ledger.commit_terminal(envelope, &receipt)?.receipt;
        let outbound = self.receipt_for_submission(envelope, stored, now_ms)?;
        interrupt_at(hook, ACCEPTANCE_BARRIER_APPLIED_BEFORE_RESULT, envelope)?;
        interrupt_at(hook, ACCEPTANCE_BARRIER_CANCEL_RESULT_RACE, envelope)?;
        self.reporter.submit(&outbound)?;
        if outbound.error_code != INVALID_RESOURCE_REFERENCE_ERROR {
            self.cleanup_resources(envelope)?;
        }
        Ok(ConsumeOutcome {
            receipt: outbound,
            duplicate,
            side_effect_executed,
        })
    }

    fn receipt_for_submission(
        &self,
        envelope: &ClientCapabilityRequest,
        mut receipt: ClientCapabilityReceipt,
        now_ms: i64,
    ) -> Result<ClientCapabilityReceipt, String> {
        let execution_deadline = timestamp_ms(required_timestamp(
            envelope.execution_deadline.as_ref(),
            "execution_deadline",
        )?)?;
        let authority_retired = self.live_revision.is_some_and(|revision| {
            revision.load(Ordering::Acquire) != envelope.capability_lease_revision
        }) || self
            .live_revoked
            .is_some_and(|revoked| revoked.load(Ordering::Acquire));
        if authority_retired
            || self.lease.revoked
            || self.lease.expires_at_ms <= now_ms
            || execution_deadline <= now_ms
        {
            let reconciliation_deadline = timestamp_ms(required_timestamp(
                envelope.reconciliation_deadline.as_ref(),
                "reconciliation_deadline",
            )?)?;
            if reconciliation_deadline <= now_ms {
                return Err("CLIENT_CAPABILITY_RECONCILIATION_DEADLINE_EXPIRED".to_string());
            }
            sign_terminal_recovery(
                self.signing_key_id,
                self.signing_key,
                envelope,
                &mut receipt,
            )?;
        }
        Ok(receipt)
    }

    fn validate_envelope(
        &self,
        envelope: &ClientCapabilityRequest,
        now_ms: i64,
    ) -> Result<CapabilityContract, String> {
        for (name, value) in [
            ("request_id", envelope.request_id.as_str()),
            ("turn_id", envelope.turn_id.as_str()),
            ("tool_call_id", envelope.tool_call_id.as_str()),
            (
                "capability_session_id",
                envelope.capability_session_id.as_str(),
            ),
            ("capability_id", envelope.capability_id.as_str()),
            ("schema_version", envelope.schema_version.as_str()),
            ("approval_id", envelope.approval_id.as_str()),
            ("attempt_id", envelope.attempt_id.as_str()),
            ("target_device_id", envelope.target_device_id.as_str()),
            ("decision_id", envelope.decision_id.as_str()),
            ("execution_claim_id", envelope.execution_claim_id.as_str()),
            ("executor_lease_id", envelope.executor_lease_id.as_str()),
            ("payload_hash", envelope.payload_hash.as_str()),
            ("tool_batch_id", envelope.tool_batch_id.as_str()),
        ] {
            if value.trim().is_empty() {
                return Err(format!("CLIENT_CAPABILITY_{name}_REQUIRED").to_ascii_uppercase());
            }
        }
        if envelope.capability_session_id != self.lease.capability_session_id
            || envelope.target_device_id != self.lease.device_id
            || envelope.executor_lease_id != self.lease.executor_lease_id
            || envelope.capability_lease_revision != self.lease.lease_revision
        {
            return Err("CLIENT_CAPABILITY_AUTHORITY_MISMATCH".to_string());
        }
        if envelope.decision_revision == 0
            || envelope.capability_lease_revision == 0
            || envelope.fencing_token == 0
            || envelope.sequence == 0
            || envelope.dispatch_sequence == 0
            || envelope.sequence != envelope.dispatch_sequence
        {
            return Err("CLIENT_CAPABILITY_FENCE_OR_SEQUENCE_INVALID".to_string());
        }
        let execution_deadline = timestamp_ms(required_timestamp(
            envelope.execution_deadline.as_ref(),
            "execution_deadline",
        )?)?;
        let reconciliation_deadline = timestamp_ms(required_timestamp(
            envelope.reconciliation_deadline.as_ref(),
            "reconciliation_deadline",
        )?)?;
        if reconciliation_deadline <= execution_deadline || reconciliation_deadline <= now_ms {
            return Err("CLIENT_CAPABILITY_DEADLINE_INVALID".to_string());
        }

        let contract = self
            .executor
            .contract(&envelope.capability_id)
            .ok_or_else(|| "CLIENT_CAPABILITY_NOT_REGISTERED".to_string())?;
        if contract.capability_id != envelope.capability_id
            || contract.schema_version != envelope.schema_version
            || envelope.bounded_arguments.len()
                .saturating_add(envelope.hook_input.as_ref().map_or(0, Message::encoded_len))
                > contract.max_argument_bytes
        {
            return Err("CLIENT_CAPABILITY_SCHEMA_MISMATCH".to_string());
        }
        validate_replay_policy(envelope, &contract)?;
        validate_payload_hash(envelope)?;
        validate_recovery_scope(envelope, &self.lease.actor_ptid, now_ms)?;
        Ok(contract)
    }

    fn resolve_resources(
        &self,
        envelope: &ClientCapabilityRequest,
        now_ms: i64,
    ) -> Result<Vec<LocalResource>, ResourceResolutionError> {
        if envelope.resource_refs.is_empty()
            && required_resource_kind(&envelope.capability_id).is_some()
        {
            return Err(ResourceResolutionError::Invalid(
                invalid_resource_reference(envelope, None),
            ));
        }

        let mut resolved = Vec::with_capacity(envelope.resource_refs.len());
        for reference in &envelope.resource_refs {
            match self.resources.resolve(
                reference,
                &envelope.capability_session_id,
                &envelope.capability_id,
                now_ms,
            ) {
                Ok(resource) => resolved.push(resource),
                Err(error) if is_invalid_resource_resolution(&error) => {
                    return Err(ResourceResolutionError::Invalid(
                        invalid_resource_reference(envelope, Some(reference)),
                    ));
                }
                Err(error) => return Err(ResourceResolutionError::Internal(error)),
            }
        }
        Ok(resolved)
    }

    fn cleanup_resources(&self, envelope: &ClientCapabilityRequest) -> Result<(), String> {
        for reference in &envelope.resource_refs {
            self.resources.delete(
                &reference.resource_ref,
                &reference.capability_session_id,
                &reference.capability_id,
            )?;
        }
        Ok(())
    }
}

pub(crate) fn tool_source(envelope: &ClientCapabilityRequest, role: ToolArtifactRole) -> ToolArtifactSource {
    ToolArtifactSource {
        conversation_id: envelope.conversation_id.clone(),
        turn_id: envelope.turn_id.clone(), attempt_id: envelope.attempt_id.clone(),
        tool_call_id: envelope.tool_call_id.clone(), device_id: envelope.target_device_id.clone(),
        capability_session_id: envelope.capability_session_id.clone(),
        request_id: envelope.request_id.clone(), fencing_token: envelope.fencing_token,
        role: role as i32,
    }
}

fn turn_artifact(envelope: &ClientCapabilityRequest, local: &LocalArtifact, now_ms: i64) -> TurnArtifact {
    TurnArtifact {
        artifact_id: local.artifact_ref.clone(), conversation_id: envelope.conversation_id.clone(),
        turn_id: envelope.turn_id.clone(), tool_call_id: envelope.tool_call_id.clone(),
        kind: retained_artifact_kind(local), name: local.name.clone(), size: local.size,
        sha256: local.sha256.clone(), mime_type: local.mime_type.clone(),
        tool_source: local.tool_source.clone(),
        locator: Some(TurnArtifactLocator {
            client_local_ref: local.artifact_ref.clone(), client_device_id: envelope.target_device_id.clone(),
            station_object_ref: String::new(),
        }),
        created_at: Some(timestamp_from_ms(now_ms)), ..Default::default()
    }
}

fn retained_artifact_kind(local: &LocalArtifact) -> i32 {
    if super::resource_registry::media::image_format(&local.mime_type).is_some() {
        TurnArtifactKind::Image as i32
    } else {
        TurnArtifactKind::File as i32
    }
}

/// Extracts the mutable artifact candidate array from a local-tool result.
/// Builtin tools wrap their payload under `output`; MCP tools return the
/// array at the document root.
fn artifact_candidates_mut(payload: &mut serde_json::Value) -> Option<&mut Vec<serde_json::Value>> {
    if payload
        .get("artifacts")
        .and_then(serde_json::Value::as_array)
        .is_some()
    {
        return payload
            .get_mut("artifacts")
            .and_then(serde_json::Value::as_array_mut);
    }
    payload
        .pointer_mut("/output/artifacts")
        .and_then(serde_json::Value::as_array_mut)
}

fn artifact_string(
    object: &serde_json::Map<String, serde_json::Value>,
    field: &str,
) -> Result<String, String> {
    object
        .get(field)
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .ok_or_else(|| "CLIENT_CAPABILITY_ARTIFACT_RESULT_INVALID".to_string())
}

fn interrupt_at(
    hook: &mut dyn FnMut(&str, &ClientCapabilityRequest) -> Result<bool, String>,
    barrier: &str,
    envelope: &ClientCapabilityRequest,
) -> Result<(), String> {
    if hook(barrier, envelope)? {
        return Err(ACCEPTANCE_WORKER_INTERRUPTED.to_string());
    }
    Ok(())
}

impl InvalidResourceReference {
    fn bounded_result(&self) -> Result<Vec<u8>, String> {
        serde_json::to_vec(&serde_json::json!({
            "resource_kind": self.resource_kind,
            "resource_ref_hash": self.resource_ref_hash,
        }))
        .map_err(|error| format!("encode invalid resource reference details: {error}"))
    }
}

fn required_resource_kind(capability_id: &str) -> Option<&'static str> {
    match capability_id {
        "filesystem.read" | "filesystem.write" | "filesystem.edit" | "filesystem.patch" => Some("file"),
        "filesystem.list" | "filesystem.glob" | "filesystem.search" => Some("folder"),
        "shell.execute" | "shell.allowlist" => Some("workspace"),
        _ => None,
    }
}

fn invalid_resource_reference(
    envelope: &ClientCapabilityRequest,
    reference: Option<&ClientResourceRef>,
) -> InvalidResourceReference {
    let opaque_ref = reference
        .map(|reference| reference.resource_ref.as_str())
        .filter(|resource_ref| !resource_ref.is_empty())
        .map(str::to_owned)
        .or_else(|| resource_ref_from_arguments(&envelope.bounded_arguments))
        .unwrap_or_default();
    InvalidResourceReference {
        resource_kind: required_resource_kind(&envelope.capability_id)
            .unwrap_or("resource")
            .to_string(),
        resource_ref_hash: hex::encode(Sha256::digest(opaque_ref.as_bytes())),
    }
}

fn resource_ref_from_arguments(arguments: &[u8]) -> Option<String> {
    serde_json::from_slice::<serde_json::Value>(arguments)
        .ok()?
        .as_object()?
        .get("resource_ref")?
        .as_str()
        .map(str::to_owned)
}

fn is_invalid_resource_resolution(error: &str) -> bool {
    matches!(
        error,
        "CLIENT_RESOURCE_REF_NOT_FOUND"
            | "CLIENT_RESOURCE_REF_EXPIRY_REQUIRED"
            | "CLIENT_RESOURCE_REF_SCOPE_MISMATCH"
            | "CLIENT_RESOURCE_REF_TIMESTAMP_INVALID"
    )
}

fn validate_replay_policy(
    envelope: &ClientCapabilityRequest,
    contract: &CapabilityContract,
) -> Result<(), String> {
    match ClientExecutionReplayPolicy::try_from(envelope.replay_policy)
        .unwrap_or(ClientExecutionReplayPolicy::Unspecified)
    {
        ClientExecutionReplayPolicy::NoReplayAfterPrepared => {
            if !envelope.external_idempotency_key.is_empty() {
                return Err("CLIENT_CAPABILITY_IDEMPOTENCY_KEY_FORBIDDEN".to_string());
            }
        }
        ClientExecutionReplayPolicy::WithExternalIdempotency => {
            if envelope.external_idempotency_key.trim().is_empty()
                || !contract.supports_external_idempotency
            {
                return Err("CLIENT_CAPABILITY_EXTERNAL_IDEMPOTENCY_INVALID".to_string());
            }
        }
        ClientExecutionReplayPolicy::Unspecified => {
            return Err("CLIENT_CAPABILITY_REPLAY_POLICY_UNSPECIFIED".to_string());
        }
    }
    Ok(())
}

fn validate_payload_hash(envelope: &ClientCapabilityRequest) -> Result<(), String> {
    let mut canonical = envelope.clone();
    canonical.payload_hash.clear();
    canonical.recovery_credential = None;
    let expected = hex::encode(Sha256::digest(canonical.encode_to_vec()));
    if envelope.payload_hash != expected {
        return Err("CLIENT_CAPABILITY_PAYLOAD_HASH_MISMATCH".to_string());
    }
    Ok(())
}

fn validate_recovery_scope(
    envelope: &ClientCapabilityRequest,
    actor_ptid: &str,
    now_ms: i64,
) -> Result<(), String> {
    let credential = envelope
        .recovery_credential
        .as_ref()
        .ok_or_else(|| "CLIENT_CAPABILITY_RECOVERY_CREDENTIAL_REQUIRED".to_string())?;
    if credential.credential_id.trim().is_empty()
        || credential.device_signing_key_id.trim().is_empty()
        || credential.nonce.len() != 32
        || credential.scope_hash.len() != 64
    {
        return Err("CLIENT_CAPABILITY_RECOVERY_CREDENTIAL_INVALID".to_string());
    }
    let credential_expiry = timestamp_ms(required_timestamp(
        credential.expires_at.as_ref(),
        "recovery_credential.expires_at",
    )?)?;
    let reconciliation_deadline = timestamp_ms(required_timestamp(
        envelope.reconciliation_deadline.as_ref(),
        "reconciliation_deadline",
    )?)?;
    if credential_expiry != reconciliation_deadline || credential_expiry <= now_ms {
        return Err("CLIENT_CAPABILITY_RECOVERY_CREDENTIAL_EXPIRED".to_string());
    }
    let scope = ReceiptRecoveryScopePayload {
        actor_ptid: actor_ptid.to_string(),
        device_id: envelope.target_device_id.clone(),
        request_id: envelope.request_id.clone(),
        tool_call_id: envelope.tool_call_id.clone(),
        execution_claim_id: envelope.execution_claim_id.clone(),
        capability_lease_revision: envelope.capability_lease_revision,
        fencing_token: envelope.fencing_token,
        payload_hash: envelope.payload_hash.clone(),
        replay_policy: envelope.replay_policy,
        execution_deadline: envelope.execution_deadline.clone(),
        reconciliation_deadline: envelope.reconciliation_deadline.clone(),
        credential_id: credential.credential_id.clone(),
        device_signing_key_id: credential.device_signing_key_id.clone(),
        nonce: credential.nonce.clone(),
    };
    let expected = hex::encode(Sha256::digest(scope.encode_to_vec()));
    if credential.scope_hash != expected {
        return Err("CLIENT_CAPABILITY_RECOVERY_SCOPE_MISMATCH".to_string());
    }
    Ok(())
}

fn ensure_identical_envelope(
    existing: &ReceiptRecord,
    envelope: &ClientCapabilityRequest,
    station_peer_id: &str,
) -> Result<(), String> {
    if existing.station_peer_id != station_peer_id
        || existing.envelope.encode_to_vec() != envelope.encode_to_vec()
    {
        return Err("CLIENT_CAPABILITY_ENVELOPE_CONFLICT".to_string());
    }
    Ok(())
}

fn prepared_receipt(envelope: &ClientCapabilityRequest, now_ms: i64) -> ClientCapabilityReceipt {
    receipt_base(
        envelope,
        format!("receipt_{}", ulid::Ulid::new()),
        ClientCapabilityReceiptStatus::Prepared,
        now_ms,
    )
}

fn terminal_receipt(
    envelope: &ClientCapabilityRequest,
    side_effect_receipt_id: String,
    status: ClientCapabilityReceiptStatus,
    bounded_result: Vec<u8>,
    error_code: &str,
    now_ms: i64,
) -> ClientCapabilityReceipt {
    let mut receipt = receipt_base(envelope, side_effect_receipt_id, status, now_ms);
    receipt.bounded_result = bounded_result;
    receipt.error_code = error_code.to_string();
    receipt.result_id = format!("result_{}", ulid::Ulid::new());
    receipt
}

fn receipt_base(
    envelope: &ClientCapabilityRequest,
    side_effect_receipt_id: String,
    status: ClientCapabilityReceiptStatus,
    now_ms: i64,
) -> ClientCapabilityReceipt {
    ClientCapabilityReceipt {
        request_id: envelope.request_id.clone(),
        turn_id: envelope.turn_id.clone(),
        tool_call_id: envelope.tool_call_id.clone(),
        capability_session_id: envelope.capability_session_id.clone(),
        target_device_id: envelope.target_device_id.clone(),
        decision_id: envelope.decision_id.clone(),
        decision_revision: envelope.decision_revision,
        execution_claim_id: envelope.execution_claim_id.clone(),
        executor_lease_id: envelope.executor_lease_id.clone(),
        fencing_token: envelope.fencing_token,
        dispatch_sequence: envelope.dispatch_sequence,
        payload_hash: envelope.payload_hash.clone(),
        side_effect_receipt_id,
        status: status as i32,
        bounded_result: Vec::new(),
        error_code: String::new(),
        sequence: match status {
            ClientCapabilityReceiptStatus::Prepared => envelope.sequence,
            _ => envelope.sequence.saturating_add(1),
        },
        occurred_at: Some(timestamp_from_ms(now_ms)),
        result_id: String::new(),
        tool_batch_id: envelope.tool_batch_id.clone(),
        recovery_proof: None,
        artifacts: Vec::new(),
        execution_started: false,
    }
}

fn required_timestamp<'a>(
    value: Option<&'a prost_types::Timestamp>,
    name: &str,
) -> Result<&'a prost_types::Timestamp, String> {
    value.ok_or_else(|| format!("CLIENT_CAPABILITY_{}_REQUIRED", name.to_ascii_uppercase()))
}

fn timestamp_ms(value: &prost_types::Timestamp) -> Result<i64, String> {
    if value.seconds < 0 || !(0..1_000_000_000).contains(&value.nanos) {
        return Err("CLIENT_CAPABILITY_TIMESTAMP_INVALID".to_string());
    }
    value
        .seconds
        .checked_mul(1_000)
        .and_then(|seconds| seconds.checked_add(i64::from(value.nanos) / 1_000_000))
        .ok_or_else(|| "CLIENT_CAPABILITY_TIMESTAMP_INVALID".to_string())
}

fn timestamp_from_ms(value: i64) -> prost_types::Timestamp {
    prost_types::Timestamp {
        seconds: value.div_euclid(1_000),
        nanos: (value.rem_euclid(1_000) * 1_000_000) as i32,
    }
}

fn now_unix_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .min(i64::MAX as u128) as i64
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::application::desktop_executor_worker::local_executor::LocalCapabilityExecutor;
    use crate::application::tools::ShellMode;
    use crate::model::agent::ReceiptRecoveryCredential;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU8, AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};

    const TEST_NOW_MS: i64 = 1_900_000_000_000;
    const ACTOR_PTID: &str = "ptid:test-actor";
    const DEVICE_ID: &str = "device-1";
    const SESSION_ID: &str = "session-1";
    const CAPABILITY_ID: &str = "filesystem.read";

    #[derive(Default)]
    struct RecordingExecutor {
        execution_count: AtomicUsize,
        after_latch: Option<Box<dyn Fn() + Send + Sync>>,
    }

    impl CapabilityExecutor for RecordingExecutor {
        fn contract(&self, capability_id: &str) -> Option<CapabilityContract> {
            (capability_id == CAPABILITY_ID).then(|| CapabilityContract {
                capability_id: CAPABILITY_ID.to_string(),
                schema_version: "1".to_string(),
                max_argument_bytes: 1024,
                max_result_bytes: 1024,
                supports_external_idempotency: false,
            })
        }

        fn execute(
            &self,
            _request: &ClientCapabilityRequest,
            _resources: &[LocalResource],
            _external_idempotency_key: Option<&str>,
            record_side_effect_start: &mut dyn FnMut() -> Result<(), String>,
        ) -> Result<Vec<u8>, String> {
            record_side_effect_start()?;
            self.execution_count.fetch_add(1, Ordering::SeqCst);
            if let Some(after_latch) = &self.after_latch {
                after_latch();
            }
            Ok(Vec::new())
        }
    }

    #[derive(Default)]
    struct ExternallyIdempotentRecordingExecutor {
        execution_count: AtomicUsize,
    }

    impl CapabilityExecutor for ExternallyIdempotentRecordingExecutor {
        fn contract(&self, capability_id: &str) -> Option<CapabilityContract> {
            (capability_id == CAPABILITY_ID).then(|| CapabilityContract {
                capability_id: CAPABILITY_ID.to_string(),
                schema_version: "1".to_string(),
                max_argument_bytes: 1024,
                max_result_bytes: 1024,
                supports_external_idempotency: true,
            })
        }

        fn execute(
            &self,
            _request: &ClientCapabilityRequest,
            _resources: &[LocalResource],
            external_idempotency_key: Option<&str>,
            record_side_effect_start: &mut dyn FnMut() -> Result<(), String>,
        ) -> Result<Vec<u8>, String> {
            if external_idempotency_key != Some("external-key") {
                return Err("CLIENT_CAPABILITY_EXTERNAL_IDEMPOTENCY_INVALID".to_string());
            }
            record_side_effect_start()?;
            self.execution_count.fetch_add(1, Ordering::SeqCst);
            Ok(Vec::new())
        }
    }

    #[derive(Default)]
    struct RecordingReporter {
        receipts: Mutex<Vec<ClientCapabilityReceipt>>,
    }

    impl RecordingReporter {
        fn receipts(&self) -> Vec<ClientCapabilityReceipt> {
            self.receipts.lock().unwrap().clone()
        }
    }

    impl ReceiptReporter for RecordingReporter {
        fn submit(&self, receipt: &ClientCapabilityReceipt) -> Result<(), String> {
            self.receipts.lock().unwrap().push(receipt.clone());
            Ok(())
        }
    }

    struct FailingTerminalReporter {
        recorded: RecordingReporter,
        failures_remaining: AtomicUsize,
    }

    impl ReceiptReporter for FailingTerminalReporter {
        fn submit(&self, receipt: &ClientCapabilityReceipt) -> Result<(), String> {
            self.recorded.submit(receipt)?;
            if receipt.status != ClientCapabilityReceiptStatus::Prepared as i32
                && self.failures_remaining.fetch_update(
                    Ordering::SeqCst, Ordering::SeqCst, |remaining| remaining.checked_sub(1),
                ).is_ok()
            {
                return Err("agent.turnArtifactUploadFailed".to_string());
            }
            Ok(())
        }
    }

    struct TestStorage {
        root: PathBuf,
    }

    impl TestStorage {
        fn new() -> Self {
            Self {
                root: std::env::temp_dir()
                    .join(format!("peers-fenced-executor-{}", ulid::Ulid::new())),
            }
        }

        fn path(&self, name: &str) -> PathBuf {
            self.root.join(name)
        }
    }

    impl Drop for TestStorage {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.root);
        }
    }

    fn lease() -> ExecutionLease {
        ExecutionLease {
            station_peer_id: "station-a".to_string(),
            actor_ptid: ACTOR_PTID.to_string(),
            device_id: DEVICE_ID.to_string(),
            capability_session_id: SESSION_ID.to_string(),
            executor_lease_id: "lease-1".to_string(),
            lease_revision: 1,
            expires_at_ms: TEST_NOW_MS + 60_000,
            revoked: false,
        }
    }

    fn resource_reference(resource_ref: &str) -> ClientResourceRef {
        ClientResourceRef {
            resource_ref: resource_ref.to_string(),
            ptid: ACTOR_PTID.to_string(),
            device_id: DEVICE_ID.to_string(),
            capability_session_id: SESSION_ID.to_string(),
            capability_id: CAPABILITY_ID.to_string(),
            expires_at: Some(timestamp_from_ms(TEST_NOW_MS + 30_000)),
            permission_grant_id: "grant-1".to_string(),
            integrity_hash: "sha256:content".to_string(),
        }
    }

    fn envelope(
        tool_call_id: &str,
        resource_refs: Vec<ClientResourceRef>,
        bounded_arguments: &[u8],
    ) -> ClientCapabilityRequest {
        envelope_for(
            CAPABILITY_ID,
            "local_file_read",
            tool_call_id,
            resource_refs,
            bounded_arguments,
        )
    }

    fn envelope_for(
        capability_id: &str,
        tool_name: &str,
        tool_call_id: &str,
        resource_refs: Vec<ClientResourceRef>,
        bounded_arguments: &[u8],
    ) -> ClientCapabilityRequest {
        envelope_for_version(capability_id, "1", tool_name, tool_call_id, resource_refs, bounded_arguments)
    }

    fn envelope_for_version(
        capability_id: &str,
        schema_version: &str,
        tool_name: &str,
        tool_call_id: &str,
        resource_refs: Vec<ClientResourceRef>,
        bounded_arguments: &[u8],
    ) -> ClientCapabilityRequest {
        envelope_for_version_at(
            capability_id, schema_version, tool_name, tool_call_id, resource_refs,
            bounded_arguments, TEST_NOW_MS,
        )
    }

    fn envelope_for_at(
        capability_id: &str,
        tool_name: &str,
        tool_call_id: &str,
        resource_refs: Vec<ClientResourceRef>,
        bounded_arguments: &[u8],
        now_ms: i64,
    ) -> ClientCapabilityRequest {
        envelope_for_version_at(
            capability_id, "1", tool_name, tool_call_id, resource_refs, bounded_arguments, now_ms,
        )
    }

    fn envelope_for_version_at(
        capability_id: &str,
        schema_version: &str,
        tool_name: &str,
        tool_call_id: &str,
        resource_refs: Vec<ClientResourceRef>,
        bounded_arguments: &[u8],
        now_ms: i64,
    ) -> ClientCapabilityRequest {
        let execution_deadline = timestamp_from_ms(now_ms + 10_000);
        let reconciliation_deadline = timestamp_from_ms(now_ms + 20_000);
        let mut envelope = ClientCapabilityRequest {
            request_id: format!("request-{tool_call_id}"),
            turn_id: "turn-1".to_string(),
            tool_call_id: tool_call_id.to_string(),
            capability_session_id: SESSION_ID.to_string(),
            capability_id: capability_id.to_string(),
            schema_version: schema_version.to_string(),
            resource_refs,
            bounded_arguments: bounded_arguments.to_vec(),
            approval_id: "approval-1".to_string(),
            sequence: 1,
            attempt_id: "attempt-1".to_string(),
            target_device_id: DEVICE_ID.to_string(),
            decision_id: "decision-1".to_string(),
            decision_revision: 1,
            execution_claim_id: "claim-1".to_string(),
            executor_lease_id: "lease-1".to_string(),
            fencing_token: 1,
            dispatch_sequence: 1,
            payload_hash: String::new(),
            execution_deadline: Some(execution_deadline.clone()),
            tool_batch_id: "batch-1".to_string(),
            replay_policy: ClientExecutionReplayPolicy::NoReplayAfterPrepared as i32,
            external_idempotency_key: String::new(),
            recovery_credential: None,
            reconciliation_deadline: Some(reconciliation_deadline.clone()),
            capability_lease_revision: 1,
            conversation_id: "conv-test-1".to_string(),
            tool_name: tool_name.to_string(),
            browser_lease_version: 0,
            hook_input: None,
        };
        envelope.payload_hash = hex::encode(Sha256::digest(envelope.encode_to_vec()));

        let mut credential = ReceiptRecoveryCredential {
            credential_id: "credential-1".to_string(),
            device_signing_key_id: "signing-key-1".to_string(),
            nonce: vec![7; 32],
            scope_hash: String::new(),
            expires_at: Some(reconciliation_deadline.clone()),
        };
        let scope = ReceiptRecoveryScopePayload {
            actor_ptid: ACTOR_PTID.to_string(),
            device_id: DEVICE_ID.to_string(),
            request_id: envelope.request_id.clone(),
            tool_call_id: envelope.tool_call_id.clone(),
            execution_claim_id: envelope.execution_claim_id.clone(),
            capability_lease_revision: envelope.capability_lease_revision,
            fencing_token: envelope.fencing_token,
            payload_hash: envelope.payload_hash.clone(),
            replay_policy: envelope.replay_policy,
            execution_deadline: Some(execution_deadline),
            reconciliation_deadline: Some(reconciliation_deadline),
            credential_id: credential.credential_id.clone(),
            device_signing_key_id: credential.device_signing_key_id.clone(),
            nonce: credential.nonce.clone(),
        };
        credential.scope_hash = hex::encode(Sha256::digest(scope.encode_to_vec()));
        envelope.recovery_credential = Some(credential);
        envelope
    }

    fn open_stores(storage: &TestStorage) -> (ReceiptLedger, ResourceRegistry) {
        (
            ReceiptLedger::open_test(&storage.path("receipts.sqlite")).unwrap(),
            ResourceRegistry::open_test(&storage.path("resources.sqlite"), ACTOR_PTID, DEVICE_ID)
                .unwrap(),
        )
    }

    #[test]
    fn installed_plugin_executes_only_through_original_fence_and_reuses_receipt() {
        use crate::application::plugins;
        use super::super::local_executor::LocalCapabilityExecutor;
        use std::sync::atomic::AtomicU8;
        plugins::tests::with_temp_storage_root(|| {
            assert!(plugins::install_plugin_from_content(
                &plugins::tests::sample_plugin(), "test", Some("market".into()), Some("demo".into())
            ).ok);
            let item = plugins::capabilities(ACTOR_PTID).unwrap().remove(0);
            let local = LocalCapabilityExecutor::new(ACTOR_PTID, [CapabilityContract {
                capability_id: item.capability_id.clone(), schema_version: item.version.clone(),
                max_argument_bytes: 4096, max_result_bytes: 256 * 1024, supports_external_idempotency: false,
            }], None, Arc::new(AtomicU8::new(0))).unwrap();
            let storage = TestStorage::new();
            let (ledger, resources) = open_stores(&storage);
            let lease = lease();
            let signer = ed25519_dalek::SigningKey::from_bytes(&[9; 32]);
            let reporter = RecordingReporter::default();
            let fenced = FencedExecutor::new(&lease, &ledger, &resources, "signing-key-1", &signer, &local, &reporter);
            let call = envelope_for_version(&item.capability_id, &item.version, &item.tool_name,
                "plugin-original", vec![], br#"{"text":"actual input"}"#);
            let first = fenced.consume_at(call.clone(), TEST_NOW_MS).unwrap();
            assert_eq!(first.receipt.status, ClientCapabilityReceiptStatus::Applied as i32);
            let result: serde_json::Value = serde_json::from_slice(&first.receipt.bounded_result).unwrap();
            assert_eq!(result["output"]["summary"], "ok");
            assert_eq!(result["audit"]["actorPtid"], ACTOR_PTID);
            let replay = fenced.consume_at(call, TEST_NOW_MS + 1).unwrap();
            assert_eq!(replay.receipt.bounded_result, first.receipt.bounded_result);
            assert_eq!(local.execution_attempt_count(), 1);
            let changed = envelope_for_version(&item.capability_id, "changed", &item.tool_name,
                "plugin-wrong-schema", vec![], br#"{}"#);
            assert!(fenced.consume_at(changed, TEST_NOW_MS).is_err());
            assert_eq!(local.execution_attempt_count(), 1, "schema refusal must precede execution");
        });
    }

    fn executor<'a>(
        lease: &'a ExecutionLease,
        ledger: &'a ReceiptLedger,
        resources: &'a ResourceRegistry,
        signing_key: &'a ed25519_dalek::SigningKey,
        capability_executor: &'a dyn CapabilityExecutor,
        reporter: &'a RecordingReporter,
    ) -> FencedExecutor<'a> {
        FencedExecutor::new(
            lease,
            ledger,
            resources,
            "signing-key-1",
            signing_key,
            capability_executor,
            reporter,
        )
    }

    fn assert_invalid_details(
        receipt: &ClientCapabilityReceipt,
        expected_ref: &str,
    ) -> serde_json::Value {
        assert_eq!(receipt.status, ClientCapabilityReceiptStatus::Failed as i32);
        assert_eq!(receipt.error_code, INVALID_RESOURCE_REFERENCE_ERROR);
        let details: serde_json::Value = serde_json::from_slice(&receipt.bounded_result).unwrap();
        let object = details.as_object().unwrap();
        assert_eq!(object.len(), 2);
        assert_eq!(object["resource_kind"], "file");
        assert_eq!(
            object["resource_ref_hash"],
            hex::encode(Sha256::digest(expected_ref.as_bytes()))
        );
        details
    }

    #[test]
    fn hook_private_input_counts_against_original_request_bound_before_effect() {
        let storage = TestStorage::new();
        let (ledger, resources) = open_stores(&storage);
        let lease = lease();
        let signing_key = ed25519_dalek::SigningKey::from_bytes(&[3; 32]);
        let capability_executor = RecordingExecutor::default();
        let reporter = RecordingReporter::default();
        let fenced = executor(&lease, &ledger, &resources, &signing_key, &capability_executor, &reporter);
        let mut request = envelope("hook-input-bound", vec![], br#"{"path":"safe.txt"}"#);
        request.hook_input = Some(crate::model::agent::AgentHookToolInput {
            hook_run_id: "hook_run_original".into(), action_kind: "http".into(),
            payload_json: vec![b'x'; 1024],
        });
        assert_eq!(fenced.consume_at(request.clone(), TEST_NOW_MS).unwrap_err(), "CLIENT_CAPABILITY_SCHEMA_MISMATCH");
        assert_eq!(capability_executor.execution_count.load(Ordering::SeqCst), 0);
        assert!(reporter.receipts().is_empty());
        assert!(ledger.load(&request.tool_call_id, request.fencing_token).unwrap().is_none());
    }

    #[test]
    fn invalid_resource_is_prepared_then_failed_without_executor_call() {
        let storage = TestStorage::new();
        let (ledger, resources) = open_stores(&storage);
        let lease = lease();
        let signing_key = ed25519_dalek::SigningKey::from_bytes(&[3; 32]);
        let capability_executor = RecordingExecutor::default();
        let reporter = RecordingReporter::default();
        let fenced = executor(
            &lease,
            &ledger,
            &resources,
            &signing_key,
            &capability_executor,
            &reporter,
        );
        let request = envelope(
            "missing-resource",
            vec![resource_reference("opaque-missing")],
            br#"{"path":"safe.txt"}"#,
        );

        let outcome = fenced.consume_at(request.clone(), TEST_NOW_MS).unwrap();

        assert!(!outcome.duplicate);
        assert!(!outcome.side_effect_executed);
        assert_eq!(
            capability_executor.execution_count.load(Ordering::SeqCst),
            0
        );
        let details = assert_invalid_details(&outcome.receipt, "opaque-missing");
        assert!(!details.to_string().contains("opaque-missing"));
        let submitted = reporter.receipts();
        assert_eq!(submitted.len(), 2);
        assert_eq!(
            submitted[0].status,
            ClientCapabilityReceiptStatus::Prepared as i32
        );
        assert_eq!(submitted[1], outcome.receipt);
        let persisted = ledger
            .load(&request.tool_call_id, request.fencing_token)
            .unwrap()
            .unwrap();
        assert_eq!(persisted.receipt, outcome.receipt);
    }

    #[test]
    fn terminal_upload_failure_recovers_after_renewal_without_another_effect() {
        let storage = TestStorage::new();
        let (ledger, resources) = open_stores(&storage);
        let reference = resource_reference("upload-recovery");
        resources.register(RegisterResource {
            opaque_ref: &reference.resource_ref,
            capability_session_id: &reference.capability_session_id,
            capability_id: &reference.capability_id,
            permission_grant_id: &reference.permission_grant_id,
            integrity_hash: &reference.integrity_hash,
            locator: "/private/alice/workspace",
            expires_at_ms: TEST_NOW_MS + 30_000,
            resource_kind: RESOURCE_KIND_CLAIM,
        }).unwrap();
        let request = envelope("upload-recovery", vec![reference], br#"{"path":"safe.txt"}"#);
        let original_lease = lease();
        let signing_key = ed25519_dalek::SigningKey::from_bytes(&[3; 32]);
        let capability_executor = RecordingExecutor::default();
        let reporter = FailingTerminalReporter {
            recorded: RecordingReporter::default(),
            failures_remaining: AtomicUsize::new(2),
        };
        let original = FencedExecutor::new(
            &original_lease, &ledger, &resources, "signing-key-1",
            &signing_key, &capability_executor, &reporter,
        );
        assert_eq!(
            original.consume_at(request.clone(), TEST_NOW_MS).unwrap_err(),
            "agent.turnArtifactUploadFailed",
        );
        let stored = ledger.load(&request.tool_call_id, request.fencing_token).unwrap().unwrap();
        assert_eq!(stored.receipt.status, ClientCapabilityReceiptStatus::Applied as i32);
        assert_eq!(stored.side_effect_count, 1);

        let mut renewed = original_lease.clone();
        renewed.lease_revision = 2;
        let current = FencedExecutor::new(
            &renewed, &ledger, &resources, "signing-key-1",
            &signing_key, &capability_executor, &reporter,
        );
        assert_eq!(
            current.consume_at(request.clone(), TEST_NOW_MS + 1).unwrap_err(),
            "CLIENT_CAPABILITY_AUTHORITY_MISMATCH",
        );
        let recovery_lease = current.terminal_receipt_recovery_lease(&request).unwrap().unwrap();
        assert!(recovery_lease.revoked);
        assert_eq!(recovery_lease.expires_at_ms, 0);
        let recovery = FencedExecutor::new(
            &recovery_lease, &ledger, &resources, "signing-key-1",
            &signing_key, &capability_executor, &reporter,
        );
        assert_eq!(
            recovery.consume_at(request.clone(), TEST_NOW_MS + 2).unwrap_err(),
            "agent.turnArtifactUploadFailed",
        );
        let result = recovery.consume_at(request.clone(), TEST_NOW_MS + 3).unwrap();
        assert!(result.duplicate);
        assert!(!result.side_effect_executed);
        assert!(result.receipt.recovery_proof.is_some());
        assert_eq!(result.receipt.result_id, stored.receipt.result_id);
        assert_eq!(result.receipt.bounded_result, stored.receipt.bounded_result);
        assert_eq!(result.receipt.artifacts, stored.receipt.artifacts);
        assert_eq!(capability_executor.execution_count.load(Ordering::SeqCst), 1);
        assert_eq!(
            ledger.load(&request.tool_call_id, request.fencing_token).unwrap().unwrap(),
            stored,
        );
        let submitted = reporter.recorded.receipts();
        assert_eq!(submitted.len(), 4);
        assert_eq!(submitted[2], submitted[3]);
        assert_eq!(
            recovery.consume_at(request, TEST_NOW_MS + 20_001).unwrap_err(),
            "CLIENT_CAPABILITY_DEADLINE_INVALID",
        );
        assert_eq!(reporter.recorded.receipts().len(), 4);
    }

    #[test]
    fn live_terminal_recovery_refuses_missing_prepared_and_conflicting_records() {
        let storage = TestStorage::new();
        let (ledger, resources) = open_stores(&storage);
        let lease = lease();
        let signing_key = ed25519_dalek::SigningKey::from_bytes(&[3; 32]);
        let capability_executor = RecordingExecutor::default();
        let reporter = RecordingReporter::default();
        let fenced = executor(&lease, &ledger, &resources, &signing_key, &capability_executor, &reporter);
        let request = envelope("recovery-scope", vec![], br#"{}"#);
        assert!(fenced.terminal_receipt_recovery_lease(&request).unwrap().is_none());
        ledger.prepare(&lease.station_peer_id, &request, &prepared_receipt(&request, TEST_NOW_MS)).unwrap();
        assert!(fenced.terminal_receipt_recovery_lease(&request).unwrap().is_none());
        ledger.commit_terminal(&request, &terminal_receipt(
            &request, "receipt-recovery-scope".to_string(),
            ClientCapabilityReceiptStatus::Failed, vec![], "test-terminal", TEST_NOW_MS,
        )).unwrap();
        let mut changed_decision = request.clone();
        changed_decision.decision_revision += 1;
        let mut changed_hash = request.clone();
        changed_hash.payload_hash.push('0');
        let mut changed_credential = request.clone();
        changed_credential.recovery_credential.as_mut().unwrap().nonce[0] ^= 1;
        for conflicting in [changed_decision, changed_hash, changed_credential] {
            assert_eq!(
                fenced.terminal_receipt_recovery_lease(&conflicting).unwrap_err(),
                "CLIENT_CAPABILITY_ENVELOPE_CONFLICT",
            );
        }
        for (station, actor, device) in [
            ("station-b", ACTOR_PTID, DEVICE_ID),
            ("station-a", "ptid:other-actor", DEVICE_ID),
            ("station-a", ACTOR_PTID, "other-device"),
        ] {
            let mut foreign = lease.clone();
            foreign.station_peer_id = station.to_string();
            foreign.actor_ptid = actor.to_string();
            foreign.device_id = device.to_string();
            let foreign_executor = executor(
                &foreign, &ledger, &resources, &signing_key, &capability_executor, &reporter,
            );
            if station != lease.station_peer_id {
                assert_eq!(
                    foreign_executor.terminal_receipt_recovery_lease(&request).unwrap_err(),
                    "CLIENT_CAPABILITY_ENVELOPE_CONFLICT",
                );
            } else {
                let recovery_lease = foreign_executor.terminal_receipt_recovery_lease(&request).unwrap().unwrap();
                let recovery = executor(
                    &recovery_lease, &ledger, &resources, &signing_key, &capability_executor, &reporter,
                );
                assert!(recovery.consume_at(request.clone(), TEST_NOW_MS + 1).is_err());
            }
        }
        assert_eq!(reporter.receipts().len(), 0);
        assert_eq!(capability_executor.execution_count.load(Ordering::SeqCst), 0);
    }

    #[test]
    #[cfg(unix)]
    fn process_start_cancellation_uses_original_applied_receipt_before_station_ack() {
        use crate::application::terminal::background;
        use crate::model::agent::{TerminalProcessControl, TerminalSessionStatus};
        use base64::Engine;
        use std::time::Duration;

        for (boundary, expected) in [
            (ACCEPTANCE_BARRIER_EFFECT_BEFORE_APPLIED, TerminalSessionStatus::Killed),
            (ACCEPTANCE_BARRIER_APPLIED_BEFORE_RESULT, TerminalSessionStatus::Running),
        ] {
            let storage = TestStorage::new();
            let (ledger, resources) = open_stores(&storage);
            let workspace = storage.path("workspace");
            fs::create_dir_all(&workspace).unwrap();
            let mut reference = resource_reference("process-workspace");
            reference.capability_id = "shell.allowlist".into();
            resources.register(RegisterResource {
                opaque_ref: &reference.resource_ref,
                capability_session_id: &reference.capability_session_id,
                capability_id: &reference.capability_id,
                permission_grant_id: &reference.permission_grant_id,
                integrity_hash: &reference.integrity_hash,
                locator: workspace.to_str().unwrap(),
                expires_at_ms: TEST_NOW_MS + 30_000,
                resource_kind: RESOURCE_KIND_GRANT,
            }).unwrap();
            let request = envelope_for_version("shell.allowlist", "2",
                "local_process_start", boundary, vec![reference],
                br#"{"command":"sh","args":["-c","printf ready; sleep 30 & wait"],"timeout_ms":3000}"#);
            let local = LocalCapabilityExecutor::new(ACTOR_PTID, [CapabilityContract {
                capability_id: "shell.allowlist".into(), schema_version: "2".into(),
                max_argument_bytes: 32_768, max_result_bytes: 32_768,
                supports_external_idempotency: false,
            }], None, Arc::new(AtomicU8::new(ShellMode::FullAccess.as_u8()))).unwrap();
            let lease = lease();
            let signing_key = ed25519_dalek::SigningKey::from_bytes(&[3; 32]);
            let reporter = RecordingReporter::default();
            let revision = AtomicU64::new(1);
            let revoked = AtomicBool::new(false);
            let control = Arc::new(ExecutionControl::default());
            let fenced = FencedExecutor::new(
                &lease, &ledger, &resources, "signing-key-1", &signing_key, &local, &reporter)
                .with_live_execution(control.clone(), &revision, &revoked);
            let outcome = fenced.consume_at_with_scenario_hook(request.clone(), TEST_NOW_MS,
                &mut |barrier, _| {
                    if barrier == boundary {
                        assert_eq!(reporter.receipts().len(), 1, "only PREPARED reached Station");
                        control.cancelled.store(true, Ordering::Release);
                        std::thread::sleep(Duration::from_millis(120));
                        let observation = background::observations(ACTOR_PTID, SESSION_ID)
                            .into_iter().find(|item| item.identity.as_ref()
                                .is_some_and(|id| id.tool_call_id == request.tool_call_id)).unwrap();
                        assert_eq!(observation.status, expected as i32);
                        let identity = observation.identity.unwrap();
                        let mut read = request.clone();
                        read.tool_name = "local_process_read".into();
                        let read_control = Arc::new(ExecutionControl::default());
                        read_control.bind_execution_deadline(10_000, 0).unwrap();
                        let result = background::execute(ACTOR_PTID, &read,
                            &serde_json::json!({"session_id":identity.session_id}),
                            workspace.to_str().unwrap(), "process-workspace",
                            ShellMode::FullAccess, read_control).unwrap();
                        let bytes = base64::engine::general_purpose::STANDARD.decode(
                            result["output"]["chunk_b64"].as_str().unwrap()).unwrap();
                        assert_eq!(bytes, b"ready");
                        if expected == TerminalSessionStatus::Running {
                            background::apply_controls(ACTOR_PTID, &[TerminalProcessControl {
                                identity: Some(identity), stop_requested: true,
                                ..Default::default()
                            }]).unwrap();
                        }
                    }
                    Ok(false)
                }).unwrap();
            assert_eq!(outcome.receipt.status, ClientCapabilityReceiptStatus::Applied as i32);
            assert_eq!(ledger.load(&request.tool_call_id, request.fencing_token)
                .unwrap().unwrap().receipt, outcome.receipt);
            background::shutdown(ACTOR_PTID, SESSION_ID);
        }
    }

    #[test]
    fn renewed_live_lease_signs_original_terminal_recovery_without_rewriting_dispatch() {
        let storage = TestStorage::new();
        let (ledger, resources) = open_stores(&storage);
        let lease = lease();
        let signing_key = ed25519_dalek::SigningKey::from_bytes(&[3; 32]);
        let capability_executor = RecordingExecutor::default();
        let reporter = RecordingReporter::default();
        let revision = AtomicU64::new(1);
        let revoked = AtomicBool::new(false);
        let control = Arc::new(ExecutionControl::default());
        let fenced = executor(
            &lease,
            &ledger,
            &resources,
            &signing_key,
            &capability_executor,
            &reporter,
        )
        .with_live_execution(control, &revision, &revoked);
        let request = envelope("renewed-original", vec![], br#"{}"#);
        let original = request.clone();
        let outcome = fenced
            .consume_at_with_scenario_hook(request, TEST_NOW_MS, &mut |barrier, _| {
                if barrier == ACCEPTANCE_BARRIER_PREPARED_BEFORE_EFFECT {
                    revision.store(2, Ordering::Release);
                }
                Ok(false)
            })
            .unwrap();
        assert!(outcome.receipt.recovery_proof.is_some());
        assert!(!outcome.side_effect_executed);
        assert_eq!(
            ledger
                .load(&original.tool_call_id, original.fencing_token)
                .unwrap()
                .unwrap()
                .envelope,
            original
        );
        assert_eq!(outcome.receipt.fencing_token, original.fencing_token);
        assert_eq!(
            outcome.receipt.dispatch_sequence,
            original.dispatch_sequence
        );
    }

    #[test]
    fn stop_after_prepared_prevents_the_original_side_effect_latch() {
        let storage = TestStorage::new();
        let (ledger, resources) = open_stores(&storage);
        resources
            .register(RegisterResource {
                opaque_ref: "file-ref",
                capability_session_id: SESSION_ID,
                capability_id: CAPABILITY_ID,
                permission_grant_id: "grant-1",
                integrity_hash: "sha256:content",
                locator: storage.path("input").to_str().unwrap(),
                expires_at_ms: TEST_NOW_MS + 30_000,
                resource_kind: RESOURCE_KIND_CLAIM,
            })
            .unwrap();
        let lease = lease();
        let signing_key = ed25519_dalek::SigningKey::from_bytes(&[3; 32]);
        let capability_executor = RecordingExecutor::default();
        let reporter = RecordingReporter::default();
        let revision = AtomicU64::new(1);
        let revoked = AtomicBool::new(false);
        let control = Arc::new(ExecutionControl::default());
        let gate = Mutex::new(());
        let expiry = AtomicI64::new(lease.expires_at_ms);
        let fenced = executor(
            &lease,
            &ledger,
            &resources,
            &signing_key,
            &capability_executor,
            &reporter,
        )
        .with_live_execution(control.clone(), &revision, &revoked)
        .with_live_admission(&gate, &expiry);
        let request = envelope(
            "stopped-original",
            vec![resource_reference("file-ref")],
            br#"{}"#,
        );
        let outcome = fenced
            .consume_at_with_scenario_hook(request.clone(), TEST_NOW_MS, &mut |barrier, _| {
                if barrier == ACCEPTANCE_BARRIER_PREPARED_BEFORE_EFFECT {
                    let _stop = gate.lock().unwrap();
                    control.cancelled.store(true, Ordering::Release);
                }
                Ok(false)
            })
            .unwrap();
        assert_eq!(
            outcome.receipt.status,
            ClientCapabilityReceiptStatus::Failed as i32
        );
        assert_eq!(
            outcome.receipt.error_code,
            "CLIENT_CAPABILITY_EXECUTION_STOPPED"
        );
        assert!(!outcome.side_effect_executed);
        assert_eq!(
            capability_executor.execution_count.load(Ordering::Acquire),
            0
        );
        assert_eq!(
            ledger
                .load(&request.tool_call_id, request.fencing_token)
                .unwrap()
                .unwrap()
                .side_effect_count,
            0
        );
    }

    #[test]
    fn current_lease_expiry_and_renewal_are_checked_at_the_original_latch() {
        for renew in [false, true] {
            let storage = TestStorage::new();
            let (ledger, resources) = open_stores(&storage);
            resources.register(RegisterResource {
                opaque_ref: "file-ref", capability_session_id: SESSION_ID,
                capability_id: CAPABILITY_ID, permission_grant_id: "grant-1",
                integrity_hash: "sha256:content",
                locator: storage.path("input").to_str().unwrap(),
                expires_at_ms: TEST_NOW_MS + 30_000,
                resource_kind: RESOURCE_KIND_CLAIM,
            }).unwrap();
            let now = now_unix_ms();
            let mut lease = lease();
            lease.expires_at_ms = now + 100;
            let gate = Mutex::new(());
            let revision = AtomicU64::new(1);
            let revoked = AtomicBool::new(false);
            let expiry = AtomicI64::new(lease.expires_at_ms);
            let control = Arc::new(ExecutionControl::default());
            let signing_key = ed25519_dalek::SigningKey::from_bytes(&[3; 32]);
            let capability_executor = RecordingExecutor::default();
            let reporter = RecordingReporter::default();
            let request = envelope_for_at(CAPABILITY_ID, "local_file_read",
                "current-lease", vec![resource_reference("file-ref")], br#"{}"#, now);
            let fenced = executor(&lease, &ledger, &resources, &signing_key,
                &capability_executor, &reporter)
                .with_live_execution(control, &revision, &revoked)
                .with_live_admission(&gate, &expiry);
            let outcome = fenced.consume_at_with_scenario_hook(request.clone(), now, &mut |barrier, _| {
                if barrier == ACCEPTANCE_BARRIER_PREPARED_BEFORE_EFFECT {
                    if renew {
                        let _renewal = gate.lock().unwrap();
                        revision.store(2, Ordering::Release);
                        expiry.store(now + 5_000, Ordering::Release);
                    }
                    std::thread::sleep(std::time::Duration::from_millis(120));
                }
                Ok(false)
            }).unwrap();
            let count = usize::from(renew);
            assert_eq!(capability_executor.execution_count.load(Ordering::Acquire), count);
            let record = ledger.load(&request.tool_call_id, request.fencing_token)
                .unwrap().unwrap();
            assert_eq!(record.side_effect_count, count as u64);
            assert_eq!(record.envelope, request);
            assert_eq!(outcome.side_effect_executed, renew);
            if renew {
                assert!(outcome.receipt.recovery_proof.is_some());
            } else {
                assert_eq!(outcome.receipt.error_code, "CLIENT_CAPABILITY_LEASE_INACTIVE");
                assert_eq!(outcome.receipt.status, ClientCapabilityReceiptStatus::Failed as i32);
            }
        }
    }

    #[test]
    fn stop_after_latch_retains_the_admitted_effect_and_never_replays_it() {
        let storage = TestStorage::new();
        let (ledger, resources) = open_stores(&storage);
        resources.register(RegisterResource {
            opaque_ref: "file-ref", capability_session_id: SESSION_ID,
            capability_id: CAPABILITY_ID, permission_grant_id: "grant-1",
            integrity_hash: "sha256:content",
            locator: storage.path("input").to_str().unwrap(),
            expires_at_ms: TEST_NOW_MS + 30_000,
            resource_kind: RESOURCE_KIND_CLAIM,
        }).unwrap();
        let lease = lease();
        let signing_key = ed25519_dalek::SigningKey::from_bytes(&[3; 32]);
        let reporter = RecordingReporter::default();
        let revision = AtomicU64::new(1);
        let revoked = AtomicBool::new(false);
        let expiry = AtomicI64::new(lease.expires_at_ms);
        let gate = Arc::new(Mutex::new(()));
        let control = Arc::new(ExecutionControl::default());
        let (latched_tx, latched_rx) = std::sync::mpsc::sync_channel(1);
        let (stopped_tx, stopped_rx) = std::sync::mpsc::sync_channel(1);
        let stopped_rx = Mutex::new(stopped_rx);
        let capability_executor = RecordingExecutor {
            execution_count: AtomicUsize::new(0),
            after_latch: Some(Box::new(move || {
                latched_tx.send(()).unwrap();
                stopped_rx.lock().unwrap().recv_timeout(std::time::Duration::from_secs(2)).unwrap();
            })),
        };
        let stop_gate = gate.clone();
        let stop_control = control.clone();
        let stop = std::thread::spawn(move || {
            latched_rx.recv_timeout(std::time::Duration::from_secs(2)).unwrap();
            let _stop = stop_gate.lock().unwrap();
            stop_control.cancelled.store(true, Ordering::Release);
            stopped_tx.send(()).unwrap();
        });
        let request = envelope("latched-original", vec![resource_reference("file-ref")], br#"{}"#);
        let fenced = executor(&lease, &ledger, &resources, &signing_key,
            &capability_executor, &reporter)
            .with_live_execution(control, &revision, &revoked)
            .with_live_admission(&gate, &expiry);
        let outcome = fenced.consume_at_with_scenario_hook(request.clone(), TEST_NOW_MS,
            &mut |_, _| Ok(false)).unwrap();
        stop.join().unwrap();
        assert!(outcome.side_effect_executed);
        assert_eq!(capability_executor.execution_count.load(Ordering::Acquire), 1);
        assert_eq!(ledger.load(&request.tool_call_id, request.fencing_token)
            .unwrap().unwrap().side_effect_count, 1);
        let replay = executor(&lease, &ledger, &resources, &signing_key,
            &capability_executor, &reporter).consume_at_with_scenario_hook(
                request, TEST_NOW_MS, &mut |_, _| Ok(false)).unwrap();
        assert!(replay.duplicate);
        assert_eq!(replay.receipt, outcome.receipt);
        assert_eq!(capability_executor.execution_count.load(Ordering::Acquire), 1);
    }

    #[test]
    fn terminal_failure_retains_original_effect_witness_on_replay() {
        struct FailedExecutor {
            started: bool,
            effects: AtomicUsize,
        }
        impl CapabilityExecutor for FailedExecutor {
            fn contract(&self, capability_id: &str) -> Option<CapabilityContract> {
                RecordingExecutor::default().contract(capability_id)
            }

            fn execute(
                &self,
                _request: &ClientCapabilityRequest,
                _resources: &[LocalResource],
                _external_idempotency_key: Option<&str>,
                record_side_effect_start: &mut dyn FnMut() -> Result<(), String>,
            ) -> Result<Vec<u8>, String> {
                if self.started {
                    record_side_effect_start()?;
                    self.effects.fetch_add(1, Ordering::SeqCst);
                }
                Err("ORIGINAL_EXECUTION_FAILURE".into())
            }
        }
        for started in [false, true] {
            let storage = TestStorage::new();
            let (ledger, resources) = open_stores(&storage);
            let original_reference = resource_reference("failure-original-ref");
            resources.register(RegisterResource {
                opaque_ref: &original_reference.resource_ref,
                capability_session_id: &original_reference.capability_session_id,
                capability_id: &original_reference.capability_id,
                permission_grant_id: &original_reference.permission_grant_id,
                integrity_hash: &original_reference.integrity_hash,
                locator: "/private/alice/workspace",
                expires_at_ms: TEST_NOW_MS + 30_000,
                resource_kind: RESOURCE_KIND_CLAIM,
            }).unwrap();
            let lease = lease();
            let signing_key = ed25519_dalek::SigningKey::from_bytes(&[4; 32]);
            let capability_executor = FailedExecutor {
                started,
                effects: AtomicUsize::new(0),
            };
            let reporter = RecordingReporter::default();
            let fenced = executor(&lease, &ledger, &resources, &signing_key,
                &capability_executor, &reporter);
            let request = envelope("failed-original", vec![original_reference], br#"{}"#);
            let original = fenced.consume_at(request.clone(), TEST_NOW_MS).unwrap();
            assert_eq!(original.receipt.status, ClientCapabilityReceiptStatus::Failed as i32);
            assert_eq!(original.receipt.error_code, "ORIGINAL_EXECUTION_FAILURE");
            assert_eq!(original.receipt.execution_started, started);
            assert_eq!(original.side_effect_executed, started);
            let replay = fenced.consume_at(request, TEST_NOW_MS).unwrap();
            assert!(replay.duplicate && !replay.side_effect_executed);
            assert_eq!(replay.receipt, original.receipt);
            assert_eq!(capability_executor.effects.load(Ordering::SeqCst), usize::from(started));
            assert!(!reporter.receipts()[0].execution_started);
        }
    }

    #[test]
    fn argument_only_resource_ref_fails_safely_without_raw_path_output() {
        let storage = TestStorage::new();
        let (ledger, resources) = open_stores(&storage);
        let lease = lease();
        let signing_key = ed25519_dalek::SigningKey::from_bytes(&[4; 32]);
        let capability_executor = RecordingExecutor::default();
        let reporter = RecordingReporter::default();
        let fenced = executor(
            &lease,
            &ledger,
            &resources,
            &signing_key,
            &capability_executor,
            &reporter,
        );
        let request = envelope(
            "argument-resource",
            Vec::new(),
            br#"{"resource_ref":"argument-only-ref","path":"/private/alice/secret.txt"}"#,
        );

        let outcome = fenced.consume_at(request, TEST_NOW_MS).unwrap();

        assert!(!outcome.side_effect_executed);
        assert!(!outcome.receipt.execution_started);
        assert_eq!(
            capability_executor.execution_count.load(Ordering::SeqCst),
            0
        );
        assert_invalid_details(&outcome.receipt, "argument-only-ref");
        let encoded = String::from_utf8(outcome.receipt.bounded_result).unwrap();
        assert!(!encoded.contains("argument-only-ref"));
        assert!(!encoded.contains("/private/alice"));
    }

    #[test]
    fn expired_resource_ref_produces_the_same_typed_terminal_failure() {
        let storage = TestStorage::new();
        let (ledger, resources) = open_stores(&storage);
        let lease = lease();
        let signing_key = ed25519_dalek::SigningKey::from_bytes(&[5; 32]);
        let capability_executor = RecordingExecutor::default();
        let reporter = RecordingReporter::default();
        let fenced = executor(
            &lease,
            &ledger,
            &resources,
            &signing_key,
            &capability_executor,
            &reporter,
        );
        let mut expired = resource_reference("expired-ref");
        expired.expires_at = Some(timestamp_from_ms(TEST_NOW_MS - 1));
        let request = envelope("expired-resource", vec![expired], br#"{}"#);

        let outcome = fenced.consume_at(request, TEST_NOW_MS).unwrap();

        assert!(!outcome.side_effect_executed);
        assert!(!outcome.receipt.execution_started);
        assert_eq!(
            capability_executor.execution_count.load(Ordering::SeqCst),
            0
        );
        assert_invalid_details(&outcome.receipt, "expired-ref");
    }

    #[test]
    fn scope_mismatch_replays_terminal_receipt_without_deleting_valid_entry() {
        let storage = TestStorage::new();
        let (ledger, resources) = open_stores(&storage);
        let valid_reference = resource_reference("scope-bound-ref");
        resources
            .register(RegisterResource {
                opaque_ref: &valid_reference.resource_ref,
                capability_session_id: &valid_reference.capability_session_id,
                capability_id: &valid_reference.capability_id,
                permission_grant_id: &valid_reference.permission_grant_id,
                integrity_hash: &valid_reference.integrity_hash,
                locator: "/private/alice/workspace",
                expires_at_ms: TEST_NOW_MS + 30_000,
                resource_kind: RESOURCE_KIND_CLAIM,
            })
            .unwrap();
        let mut mismatched_reference = valid_reference.clone();
        mismatched_reference.permission_grant_id = "different-grant".to_string();
        let request = envelope(
            "scope-mismatch",
            vec![mismatched_reference],
            br#"{"path":"secret.txt"}"#,
        );
        let lease = lease();
        let signing_key = ed25519_dalek::SigningKey::from_bytes(&[6; 32]);
        let capability_executor = RecordingExecutor::default();
        let reporter = RecordingReporter::default();
        let fenced = executor(
            &lease,
            &ledger,
            &resources,
            &signing_key,
            &capability_executor,
            &reporter,
        );

        let first = fenced.consume_at(request.clone(), TEST_NOW_MS).unwrap();
        let replay = fenced.consume_at(request, TEST_NOW_MS + 1).unwrap();

        assert!(!first.duplicate);
        assert!(replay.duplicate);
        assert!(!first.side_effect_executed);
        assert!(!replay.side_effect_executed);
        assert_eq!(first.receipt, replay.receipt);
        assert_eq!(ledger.list().unwrap().len(), 1);
        assert_eq!(
            capability_executor.execution_count.load(Ordering::SeqCst),
            0
        );
        let submitted = reporter.receipts();
        assert_eq!(submitted.len(), 3);
        assert_eq!(submitted[1], submitted[2]);
        assert_eq!(
            resources
                .resolve(&valid_reference, SESSION_ID, CAPABILITY_ID, TEST_NOW_MS + 1,)
                .unwrap()
                .locator,
            "/private/alice/workspace"
        );
    }

    #[test]
    fn prepared_before_effect_interruption_restarts_without_duplicate_effect() {
        let storage = TestStorage::new();
        let (ledger, resources) = open_stores(&storage);
        let reference = resource_reference("prepared-restart");
        resources
            .register(RegisterResource {
                opaque_ref: &reference.resource_ref,
                capability_session_id: &reference.capability_session_id,
                capability_id: &reference.capability_id,
                permission_grant_id: &reference.permission_grant_id,
                integrity_hash: &reference.integrity_hash,
                locator: "/private/alice/workspace",
                expires_at_ms: TEST_NOW_MS + 30_000,
                resource_kind: RESOURCE_KIND_CLAIM,
            })
            .unwrap();
        let request = envelope(
            "prepared-restart",
            vec![reference],
            br#"{"path":"safe.txt"}"#,
        );
        let lease = lease();
        let signing_key = ed25519_dalek::SigningKey::from_bytes(&[7; 32]);
        let capability_executor = RecordingExecutor::default();
        let reporter = RecordingReporter::default();
        let fenced = executor(
            &lease,
            &ledger,
            &resources,
            &signing_key,
            &capability_executor,
            &reporter,
        );

        let first = fenced
            .consume_with_scenario_hook(request.clone(), &mut |barrier, _| {
                Ok(barrier == ACCEPTANCE_BARRIER_PREPARED_BEFORE_EFFECT)
            })
            .unwrap_err();
        assert_eq!(first, ACCEPTANCE_WORKER_INTERRUPTED);
        let prepared = ledger
            .load(&request.tool_call_id, request.fencing_token)
            .unwrap()
            .unwrap();
        assert_eq!(prepared.side_effect_count, 0);

        let recovered = fenced.consume_at(request, TEST_NOW_MS + 1).unwrap();
        assert!(recovered.duplicate);
        assert!(recovered.side_effect_executed);
        assert_eq!(
            capability_executor.execution_count.load(Ordering::SeqCst),
            1
        );
    }

    #[test]
    fn effect_before_applied_interruption_settles_unknown_without_replay() {
        let storage = TestStorage::new();
        let (ledger, resources) = open_stores(&storage);
        let reference = resource_reference("effect-interrupt");
        resources
            .register(RegisterResource {
                opaque_ref: &reference.resource_ref,
                capability_session_id: &reference.capability_session_id,
                capability_id: &reference.capability_id,
                permission_grant_id: &reference.permission_grant_id,
                integrity_hash: &reference.integrity_hash,
                locator: "/private/alice/workspace",
                expires_at_ms: TEST_NOW_MS + 30_000,
                resource_kind: RESOURCE_KIND_CLAIM,
            })
            .unwrap();
        let request = envelope(
            "effect-interrupt",
            vec![reference],
            br#"{"path":"safe.txt"}"#,
        );
        let lease = lease();
        let signing_key = ed25519_dalek::SigningKey::from_bytes(&[8; 32]);
        let capability_executor = RecordingExecutor::default();
        let reporter = RecordingReporter::default();
        let fenced = executor(
            &lease,
            &ledger,
            &resources,
            &signing_key,
            &capability_executor,
            &reporter,
        );

        let first = fenced
            .consume_with_scenario_hook(request.clone(), &mut |barrier, _| {
                Ok(barrier == ACCEPTANCE_BARRIER_EFFECT_BEFORE_APPLIED)
            })
            .unwrap_err();
        assert_eq!(first, ACCEPTANCE_WORKER_INTERRUPTED);
        let prepared = ledger
            .load(&request.tool_call_id, request.fencing_token)
            .unwrap()
            .unwrap();
        assert_eq!(prepared.side_effect_count, 1);

        let original = resources.store_tool_artifact(
            b"captured before interruption", "safe.txt", "text/plain",
            tool_source(&request, ToolArtifactRole::After),
        ).unwrap();
        let recovered = fenced.consume_at(request.clone(), TEST_NOW_MS + 1).unwrap();
        assert!(recovered.duplicate);
        assert!(!recovered.side_effect_executed);
        assert_eq!(
            recovered.receipt.status,
            ClientCapabilityReceiptStatus::ReconciledUnknown as i32
        );
        assert_eq!(recovered.receipt.artifacts.len(), 1);
        assert_eq!(recovered.receipt.artifacts[0].artifact_id, original.artifact_ref);
        assert_eq!(resources.read_tool_artifact(&original).unwrap(), b"captured before interruption");
        let replay = fenced.consume_at(request, TEST_NOW_MS + 2).unwrap();
        assert_eq!(replay.receipt.artifacts, recovered.receipt.artifacts);
        assert_eq!(
            capability_executor.execution_count.load(Ordering::SeqCst),
            1
        );
    }

    #[test]
    fn effect_before_applied_interruption_requires_station_takeover_for_external_idempotency() {
        let storage = TestStorage::new();
        let (ledger, resources) = open_stores(&storage);
        let reference = resource_reference("effect-idempotent-restart");
        resources
            .register(RegisterResource {
                opaque_ref: &reference.resource_ref,
                capability_session_id: &reference.capability_session_id,
                capability_id: &reference.capability_id,
                permission_grant_id: &reference.permission_grant_id,
                integrity_hash: &reference.integrity_hash,
                locator: "/private/alice/workspace",
                expires_at_ms: TEST_NOW_MS + 30_000,
                resource_kind: RESOURCE_KIND_CLAIM,
            })
            .unwrap();
        let mut request = envelope(
            "effect-idempotent-restart",
            vec![reference],
            br#"{"path":"safe.txt"}"#,
        );
        request.replay_policy = ClientExecutionReplayPolicy::WithExternalIdempotency as i32;
        request.external_idempotency_key = "external-key".to_string();
        request.payload_hash.clear();
        request.recovery_credential = None;
        request.payload_hash = hex::encode(Sha256::digest(request.encode_to_vec()));
        let reconciliation_deadline = request.reconciliation_deadline.clone().unwrap();
        let mut credential = ReceiptRecoveryCredential {
            credential_id: "credential-idempotent".to_string(),
            device_signing_key_id: "signing-key-1".to_string(),
            nonce: vec![7; 32],
            scope_hash: String::new(),
            expires_at: Some(reconciliation_deadline.clone()),
        };
        let scope = ReceiptRecoveryScopePayload {
            actor_ptid: ACTOR_PTID.to_string(),
            device_id: request.target_device_id.clone(),
            request_id: request.request_id.clone(),
            tool_call_id: request.tool_call_id.clone(),
            execution_claim_id: request.execution_claim_id.clone(),
            capability_lease_revision: request.capability_lease_revision,
            fencing_token: request.fencing_token,
            payload_hash: request.payload_hash.clone(),
            replay_policy: request.replay_policy,
            execution_deadline: request.execution_deadline.clone(),
            reconciliation_deadline: Some(reconciliation_deadline),
            credential_id: credential.credential_id.clone(),
            device_signing_key_id: credential.device_signing_key_id.clone(),
            nonce: credential.nonce.clone(),
        };
        credential.scope_hash = hex::encode(Sha256::digest(scope.encode_to_vec()));
        request.recovery_credential = Some(credential);

        let lease = lease();
        let signing_key = ed25519_dalek::SigningKey::from_bytes(&[8; 32]);
        let capability_executor = ExternallyIdempotentRecordingExecutor::default();
        let reporter = RecordingReporter::default();
        let fenced = FencedExecutor::new(
            &lease,
            &ledger,
            &resources,
            "signing-key-1",
            &signing_key,
            &capability_executor,
            &reporter,
        );

        let first = fenced
            .consume_with_scenario_hook(request.clone(), &mut |barrier, _| {
                Ok(barrier == ACCEPTANCE_BARRIER_EFFECT_BEFORE_APPLIED)
            })
            .unwrap_err();
        assert_eq!(first, ACCEPTANCE_WORKER_INTERRUPTED);

        let recovery_error = fenced
            .consume_at(request, TEST_NOW_MS + 1)
            .expect_err("the old envelope cannot authorize another execution");
        assert_eq!(recovery_error, STATION_TAKEOVER_REQUIRED);
        assert_eq!(
            capability_executor.execution_count.load(Ordering::SeqCst),
            1
        );
    }

    #[test]
    fn applied_before_result_interruption_replays_durable_terminal_receipt() {
        let storage = TestStorage::new();
        let (ledger, resources) = open_stores(&storage);
        let reference = resource_reference("applied-interrupt");
        resources
            .register(RegisterResource {
                opaque_ref: &reference.resource_ref,
                capability_session_id: &reference.capability_session_id,
                capability_id: &reference.capability_id,
                permission_grant_id: &reference.permission_grant_id,
                integrity_hash: &reference.integrity_hash,
                locator: "/private/alice/workspace",
                expires_at_ms: TEST_NOW_MS + 30_000,
                resource_kind: RESOURCE_KIND_CLAIM,
            })
            .unwrap();
        let request = envelope(
            "applied-interrupt",
            vec![reference],
            br#"{"path":"safe.txt"}"#,
        );
        let lease = lease();
        let signing_key = ed25519_dalek::SigningKey::from_bytes(&[9; 32]);
        let capability_executor = RecordingExecutor::default();
        let reporter = RecordingReporter::default();
        let fenced = executor(
            &lease,
            &ledger,
            &resources,
            &signing_key,
            &capability_executor,
            &reporter,
        );

        let first = fenced
            .consume_with_scenario_hook(request.clone(), &mut |barrier, _| {
                Ok(barrier == ACCEPTANCE_BARRIER_APPLIED_BEFORE_RESULT)
            })
            .unwrap_err();
        assert_eq!(first, ACCEPTANCE_WORKER_INTERRUPTED);
        let terminal = ledger
            .load(&request.tool_call_id, request.fencing_token)
            .unwrap()
            .unwrap();
        assert_eq!(
            terminal.receipt.status,
            ClientCapabilityReceiptStatus::Applied as i32
        );

        let recovered = fenced.consume_at(request, TEST_NOW_MS + 1).unwrap();
        assert!(recovered.duplicate);
        assert!(!recovered.side_effect_executed);
        assert_eq!(
            capability_executor.execution_count.load(Ordering::SeqCst),
            1
        );
        assert_eq!(reporter.receipts().len(), 2);
    }

    fn write_then_reopen_at_receipt_boundary(
        barrier: &str,
        stored_status: ClientCapabilityReceiptStatus,
        recovered_status: ClientCapabilityReceiptStatus,
    ) {
        const FILE_BYTES: &[u8] = b"# Completed workspace write\n";
        const OWNER_EDIT: &[u8] = b"# Workspace owner's subsequent edit\n";
        let storage = TestStorage::new();
        let workspace = storage.path("workspace");
        fs::create_dir_all(&workspace).unwrap();
        let path = workspace.join("summary.md");
        let mut reference = resource_reference("workspace-write-interrupt");
        reference.capability_id = "filesystem.write".into();
        let new_executor = || {
            LocalCapabilityExecutor::new(
                ACTOR_PTID,
                [CapabilityContract {
                    capability_id: reference.capability_id.clone(),
                    schema_version: "1".into(),
                    max_argument_bytes: 1024,
                    max_result_bytes: 16_384,
                    supports_external_idempotency: false,
                }],
                None,
                Arc::new(AtomicU8::new(ShellMode::Standard as u8)),
            )
            .unwrap()
        };
        let args = serde_json::to_vec(&serde_json::json!({
            "path": "summary.md",
            "content": std::str::from_utf8(FILE_BYTES).unwrap(),
        }))
        .unwrap();
        let call = envelope_for(
            "filesystem.write",
            "local_file_write",
            "interrupted-write",
            vec![reference.clone()],
            &args,
        );
        let lease = lease();
        let signing_key = ed25519_dalek::SigningKey::from_bytes(&[9; 32]);

        // Close both database connections and drop the original executor.
        let (receipt_id, durable_artifacts) = {
            let (ledger, resources) = open_stores(&storage);
            resources
                .register(RegisterResource {
                    opaque_ref: &reference.resource_ref,
                    capability_session_id: &reference.capability_session_id,
                    capability_id: &reference.capability_id,
                    permission_grant_id: &reference.permission_grant_id,
                    integrity_hash: &reference.integrity_hash,
                    locator: workspace.to_str().unwrap(),
                    expires_at_ms: TEST_NOW_MS + 30_000,
                    resource_kind: RESOURCE_KIND_CLAIM,
                })
                .unwrap();
            let writer = new_executor();
            let reporter = RecordingReporter::default();
            let fenced = FencedExecutor::new(
                &lease,
                &ledger,
                &resources,
                "signing-key-1",
                &signing_key,
                &writer,
                &reporter,
            );
            let error = fenced
                .consume_at_with_scenario_hook(call.clone(), TEST_NOW_MS, &mut |point, _| {
                    Ok(point == barrier)
                })
                .unwrap_err();
            assert_eq!(error, ACCEPTANCE_WORKER_INTERRUPTED);
            assert_eq!(writer.execution_attempt_count(), 1);
            assert_eq!(fs::read(&path).unwrap(), FILE_BYTES);
            let emitted = reporter.receipts();
            assert_eq!(emitted.len(), 1, "no terminal receipt was sent");
            assert_eq!(
                emitted[0].status,
                ClientCapabilityReceiptStatus::Prepared as i32
            );
            let stored = ledger
                .load(&call.tool_call_id, call.fencing_token)
                .unwrap()
                .unwrap();
            assert_eq!(stored.side_effect_count, 1);
            assert_eq!(stored.receipt.status, stored_status as i32);
            (
                stored.receipt.side_effect_receipt_id,
                stored.receipt.artifacts,
            )
        };

        // A repeated write must not overwrite intervening user-owned bytes,
        // even if the original tool call would write the same expected result.
        fs::write(&path, OWNER_EDIT).unwrap();
        let (ledger, resources) = open_stores(&storage);
        let restarted = new_executor();
        let reporter = RecordingReporter::default();
        let closed_lease = ExecutionLease {
            revoked: true,
            ..lease
        };
        let fenced = FencedExecutor::new(
            &closed_lease,
            &ledger,
            &resources,
            "signing-key-1",
            &signing_key,
            &restarted,
            &reporter,
        );
        let result = fenced.consume_at(call.clone(), TEST_NOW_MS + 1).unwrap();
        assert!(result.duplicate && !result.side_effect_executed);
        assert_eq!(restarted.execution_attempt_count(), 0);
        assert_eq!(fs::read(&path).unwrap(), OWNER_EDIT);
        assert_eq!(result.receipt.tool_call_id, call.tool_call_id);
        assert_eq!(result.receipt.side_effect_receipt_id, receipt_id);
        assert_eq!(result.receipt.status, recovered_status as i32);
        assert!(result.receipt.recovery_proof.is_some());
        assert_eq!(reporter.receipts(), vec![result.receipt.clone()]);
        if recovered_status == ClientCapabilityReceiptStatus::Applied {
            assert_eq!(durable_artifacts.len(), 1);
            assert_eq!(
                durable_artifacts[0].sha256,
                hex::encode(Sha256::digest(FILE_BYTES))
            );
            assert_eq!(result.receipt.artifacts, durable_artifacts);
        } else {
            assert!(durable_artifacts.is_empty(), "interruption preceded terminal receipt persistence");
            assert_eq!(result.receipt.artifacts.len(), 1);
            let recovered = &result.receipt.artifacts[0];
            assert_eq!(recovered.sha256, hex::encode(Sha256::digest(FILE_BYTES)));
            assert_eq!(recovered.tool_source.as_ref().unwrap().attempt_id, call.attempt_id);
            let original = resources.resolve_artifact(&recovered.artifact_id).unwrap();
            assert_eq!(resources.read_tool_artifact(&original).unwrap(), FILE_BYTES);
            assert!(result.receipt.bounded_result.is_empty());
        }
        assert_eq!(
            ledger
                .load(&call.tool_call_id, call.fencing_token)
                .unwrap()
                .unwrap()
                .side_effect_count,
            1,
        );
    }

    #[test]
    fn real_workspace_write_reopens_lost_ack_without_second_write() {
        write_then_reopen_at_receipt_boundary(
            ACCEPTANCE_BARRIER_APPLIED_BEFORE_RESULT,
            ClientCapabilityReceiptStatus::Applied,
            ClientCapabilityReceiptStatus::Applied,
        );
    }

    #[test]
    fn failed_write_retains_specific_reason_without_reexecuting_after_recovery() {
        let storage = TestStorage::new();
        let workspace = storage.path("workspace");
        fs::create_dir_all(&workspace).unwrap();
        fs::write(workspace.join("parent"), "a file blocks the directory").unwrap();
        let mut reference = resource_reference("failed-write");
        reference.capability_id = "filesystem.write".into();
        let arguments = serde_json::to_vec(&serde_json::json!({
            "path": "parent/result.md", "content": "# Result",
        }))
        .unwrap();
        let request = envelope_for(
            "filesystem.write",
            "local_file_write",
            "failed-write",
            vec![reference.clone()],
            &arguments,
        );
        let lease = lease();
        let signing_key = ed25519_dalek::SigningKey::from_bytes(&[9; 32]);
        let writer = LocalCapabilityExecutor::new(
            ACTOR_PTID,
            [CapabilityContract {
                capability_id: "filesystem.write".into(),
                schema_version: "1".into(),
                max_argument_bytes: 1024,
                max_result_bytes: 16_384,
                supports_external_idempotency: false,
            }],
            None,
            Arc::new(AtomicU8::new(0)),
        )
        .unwrap();
        let (ledger, resources) = open_stores(&storage);
        resources
            .register(RegisterResource {
                opaque_ref: &reference.resource_ref,
                capability_session_id: &reference.capability_session_id,
                capability_id: &reference.capability_id,
                permission_grant_id: &reference.permission_grant_id,
                integrity_hash: &reference.integrity_hash,
                locator: workspace.to_str().unwrap(),
                expires_at_ms: TEST_NOW_MS + 30_000,
                resource_kind: RESOURCE_KIND_CLAIM,
            })
            .unwrap();
        let reporter = RecordingReporter::default();
        let fenced = FencedExecutor::new(
            &lease,
            &ledger,
            &resources,
            "signing-key-1",
            &signing_key,
            &writer,
            &reporter,
        );
        let failed = fenced.consume_at(request.clone(), TEST_NOW_MS).unwrap();
        assert_eq!(
            failed.receipt.status,
            ClientCapabilityReceiptStatus::Failed as i32
        );
        assert_eq!(
            failed.receipt.error_code,
            "CLIENT_CAPABILITY_EXECUTION_FAILED"
        );
        let failure = crate::application::tools::result_failure::builtin_result_failure(
            &failed.receipt.bounded_result,
            "local_file_write",
            &request.tool_call_id,
        )
        .unwrap();
        assert!(failure.message.contains("parent"));
        assert!(failure.message.contains("is a file"));
        assert!(!failure.recovery_hint.is_empty());
        assert!(failed.receipt.artifacts.is_empty());
        fs::remove_file(workspace.join("parent")).unwrap();
        fs::create_dir(workspace.join("parent")).unwrap();
        drop(fenced);
        drop(ledger);
        drop(resources);
        let (ledger, resources) = open_stores(&storage);
        let reopened = FencedExecutor::new(
            &lease,
            &ledger,
            &resources,
            "signing-key-1",
            &signing_key,
            &writer,
            &reporter,
        );
        let replay = reopened.consume_at(request, TEST_NOW_MS + 1).unwrap();
        assert!(replay.duplicate && !replay.side_effect_executed);
        assert_eq!(replay.receipt.bounded_result, failed.receipt.bounded_result);
        assert_eq!(writer.execution_attempt_count(), 1);
        assert!(!workspace.join("parent/result.md").exists());
    }

    #[test]
    fn real_workspace_write_reopens_unknown_receipt_without_second_write() {
        write_then_reopen_at_receipt_boundary(
            ACCEPTANCE_BARRIER_EFFECT_BEFORE_APPLIED,
            ClientCapabilityReceiptStatus::Prepared,
            ClientCapabilityReceiptStatus::ReconciledUnknown,
        );
    }

    #[test]
    fn artifact_candidates_support_wrapped_builtin_output() {
        let mut wrapped: serde_json::Value =
            serde_json::from_str(r#"{"ok":true,"output":{"artifacts":[{"name":"a.md"}]}}"#)
                .unwrap();
        assert_eq!(
            artifact_candidates_mut(&mut wrapped)
                .unwrap()
                .first()
                .unwrap()
                .get("name")
                .and_then(serde_json::Value::as_str),
            Some("a.md")
        );

        let mut top_level: serde_json::Value =
            serde_json::from_str(r#"{"artifacts":[{"name":"b.md"}]}"#).unwrap();
        assert_eq!(
            artifact_candidates_mut(&mut top_level)
                .unwrap()
                .first()
                .unwrap()
                .get("name")
                .and_then(serde_json::Value::as_str),
            Some("b.md")
        );

        let mut missing: serde_json::Value =
            serde_json::from_str(r#"{"ok":true,"output":{}}"#).unwrap();
        assert!(artifact_candidates_mut(&mut missing).is_none());
    }

}
