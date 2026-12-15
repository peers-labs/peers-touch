use client_capability_core::control::ExecutionControl;
use client_capability_core::proto::{ToolArtifactRole, ToolArtifactSource};
use client_capability_core::resource_registry::{ResourceRegistry, RegistryOutputCapture};
use crate::application::tools::ShellMode;
use std::sync::Arc;
use client_capability_core::fenced_executor::*;
use client_capability_core::fenced_executor::test_support::*;
use client_capability_core::proto::{
    ClientCapabilityReceiptStatus, TerminalProcessControl, TerminalSessionStatus,
};
use client_capability_core::resource_registry::{RegisterResource, RESOURCE_KIND_CLAIM, RESOURCE_KIND_GRANT};
use super::local_executor::LocalCapabilityExecutor;
use std::fs;
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicU64, Ordering};
use sha2::{Digest, Sha256};

#[test]
fn desktop_computer_unknown_callback_retains_original_receipt_without_reexecution() {
    // Exercise the shared durable fence with Desktop's actual classification
    // port. The controlled callback supplies no native-input/runtime evidence.
    struct Callback<'a> {
        desktop: &'a LocalCapabilityExecutor,
        after_effect: bool,
        error: &'a str,
        calls: AtomicU64,
    }
    impl CapabilityExecutor for Callback<'_> {
        fn contract(&self, id: &str) -> Option<CapabilityContract> {
            self.desktop.contract(id)
        }

        fn execution_error_is_indeterminate(
            &self,
            request: &crate::model::agent::ClientCapabilityRequest,
            error: &str,
        ) -> bool {
            self.desktop.execution_error_is_indeterminate(request, error)
        }

        fn execute(
            &self,
            _: &crate::model::agent::ClientCapabilityRequest,
            _: &[client_capability_core::resource_registry::LocalResource],
            _: Option<&str>,
            effect: &mut dyn FnMut() -> Result<(), String>,
        ) -> Result<Vec<u8>, String> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            if self.after_effect {
                effect()?;
            }
            Err(self.error.to_string())
        }
    }

    let unknown = crate::application::computer_use::SIDE_EFFECT_UNKNOWN;
    for (capability, after_effect, error, status) in [
        ("computer.observe", true, unknown, ClientCapabilityReceiptStatus::ReconciledUnknown),
        ("computer.interact", true, unknown, ClientCapabilityReceiptStatus::ReconciledUnknown),
        ("computer.interact", false, unknown, ClientCapabilityReceiptStatus::Failed),
        ("computer.interact", true, "COMPUTER_DRIVER_UNAVAILABLE", ClientCapabilityReceiptStatus::Failed),
        ("clipboard.write", true, unknown, ClientCapabilityReceiptStatus::Failed),
        ("computer.observe", true, "CLIENT_CAPABILITY_SIDE_EFFECT_UNKNOWN: timeout", ClientCapabilityReceiptStatus::Failed),
    ] {
        let desktop = LocalCapabilityExecutor::new(
            ACTOR_PTID,
            [CapabilityContract {
                capability_id: capability.into(),
                schema_version: "1".into(),
                max_argument_bytes: 1024,
                max_result_bytes: 1024,
                supports_external_idempotency: false,
            }],
            None,
            Arc::new(AtomicU8::new(0)),
        ).unwrap();
        let callback = Callback {
            desktop: &desktop,
            after_effect,
            error,
            calls: AtomicU64::new(0),
        };
        let storage = TestStorage::new();
        let lease = lease();
        let signer = ed25519_dalek::SigningKey::from_bytes(&[3; 32]);
        let reporter = RecordingReporter::default();
        let request = envelope_for(capability, "native-callback", "original-native-call", vec![], b"{}");
        let original = {
            let (ledger, resources) = open_stores(&storage);
            let fenced = FencedExecutor::new(
                &lease, &ledger, &resources, "signing-key-1", &signer, &callback, &reporter,
            );
            let result = fenced.consume_at(request.clone(), TEST_NOW_MS).unwrap();
            assert_eq!(result.receipt.status, status as i32, "{capability}: {error}");
            assert_eq!(result.receipt.error_code, error);
            assert_eq!(result.side_effect_executed, after_effect);
            let stored = ledger.load(&request.tool_call_id, request.fencing_token)
                .unwrap().unwrap();
            assert_eq!(stored.side_effect_count, u64::from(after_effect));
            assert_eq!(stored.receipt, result.receipt);
            result.receipt
        };
        let (ledger, resources) = open_stores(&storage);
        let reopened = FencedExecutor::new(
            &lease, &ledger, &resources, "signing-key-1", &signer, &callback, &reporter,
        );
        let replay = reopened.consume_at(request.clone(), TEST_NOW_MS + 1).unwrap();
        assert!(replay.duplicate && !replay.side_effect_executed);
        assert_eq!(replay.receipt, original);
        assert_eq!(callback.calls.load(Ordering::SeqCst), 1);
        assert_eq!(ledger.load(&request.tool_call_id, request.fencing_token)
            .unwrap().unwrap().side_effect_count, u64::from(after_effect));
    }
}

#[test]
fn installed_plugin_executes_only_through_original_fence_and_reuses_receipt() {
    use crate::application::extensibility::cutover;
    use crate::application::extensibility::install::records::PluginSourceStore;
    use crate::application::extensibility::migration::legacy_executor::list_imported_capabilities;
    use crate::application::extensibility::test_support;
    test_support::with_temp_storage_root(|| {
        test_support::seed_legacy_store();
        let root = cutover::plugins_root().unwrap();
        let store = PluginSourceStore::new(&root);
        cutover::ensure_legacy_imported(&root, &store).unwrap();
        let capability = list_imported_capabilities(&store, ACTOR_PTID)
            .unwrap()
            .into_iter()
            .next()
            .unwrap();
        let capability_id = capability.refs.capability_id.clone();
        let version = capability.refs.version.clone();
        let tool_name = capability.refs.tool_name.clone();
        let local = LocalCapabilityExecutor::new(ACTOR_PTID, [CapabilityContract {
            capability_id: capability_id.clone(), schema_version: version.clone(),
            max_argument_bytes: 4096, max_result_bytes: 256 * 1024, supports_external_idempotency: false,
        }], None, Arc::new(AtomicU8::new(0))).unwrap();
        let storage = TestStorage::new();
        let (ledger, resources) = open_stores(&storage);
        let lease = lease();
        let signer = ed25519_dalek::SigningKey::from_bytes(&[9; 32]);
        let reporter = RecordingReporter::default();
        let fenced = FencedExecutor::new(&lease, &ledger, &resources, "signing-key-1", &signer, &local, &reporter);
        let call = envelope_for_version(&capability_id, &version, &tool_name,
            "plugin-original", vec![], br#"{"text":"actual input"}"#);
        let first = fenced.consume_at(call.clone(), TEST_NOW_MS).unwrap();
        assert_eq!(first.receipt.status, ClientCapabilityReceiptStatus::Applied as i32);
        let result: serde_json::Value = serde_json::from_slice(&first.receipt.bounded_result).unwrap();
        assert_eq!(result["output"]["summary"], "ok");
        assert_eq!(result["audit"]["actorPtid"], ACTOR_PTID);
        let replay = fenced.consume_at(call, TEST_NOW_MS + 1).unwrap();
        assert_eq!(replay.receipt.bounded_result, first.receipt.bounded_result);
        assert_eq!(local.execution_attempt_count(), 1);
        let changed = envelope_for_version(&capability_id, "changed", &tool_name,
            "plugin-wrong-schema", vec![], br#"{}"#);
        assert!(fenced.consume_at(changed, TEST_NOW_MS).is_err());
        assert_eq!(local.execution_attempt_count(), 1, "schema refusal must precede execution");
    });
}

#[test]
#[cfg(unix)]
fn process_start_cancellation_uses_original_applied_receipt_before_station_ack() {
    use crate::application::terminal::background;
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
            ACTOR_PTID, [CapabilityContract {
                capability_id: reference.capability_id.clone(), schema_version: "1".into(),
                max_argument_bytes: 1024, max_result_bytes: 16_384,
                supports_external_idempotency: false,
            }], None, Arc::new(AtomicU8::new(ShellMode::Standard as u8)),
        ).unwrap()
    };
    let args = serde_json::to_vec(&serde_json::json!({
        "path": "summary.md", "content": std::str::from_utf8(FILE_BYTES).unwrap(),
    })).unwrap();
    let call = envelope_for("filesystem.write", "local_file_write",
        "interrupted-write", vec![reference.clone()], &args);
    let lease = lease();
    let signing_key = ed25519_dalek::SigningKey::from_bytes(&[9; 32]);

    let (receipt_id, durable_artifacts) = {
        let (ledger, resources) = open_stores(&storage);
        resources.register(RegisterResource {
            opaque_ref: &reference.resource_ref, capability_session_id: &reference.capability_session_id,
            capability_id: &reference.capability_id, permission_grant_id: &reference.permission_grant_id,
            integrity_hash: &reference.integrity_hash, locator: workspace.to_str().unwrap(),
            expires_at_ms: TEST_NOW_MS + 30_000, resource_kind: RESOURCE_KIND_CLAIM,
        }).unwrap();
        let writer = new_executor();
        let reporter = RecordingReporter::default();
        let fenced = FencedExecutor::new(&lease, &ledger, &resources,
            "signing-key-1", &signing_key, &writer, &reporter);
        let error = fenced.consume_at_with_scenario_hook(call.clone(), TEST_NOW_MS,
            &mut |point, _| Ok(point == barrier)).unwrap_err();
        assert_eq!(error, ACCEPTANCE_WORKER_INTERRUPTED);
        assert_eq!(writer.execution_attempt_count(), 1);
        assert_eq!(fs::read(&path).unwrap(), FILE_BYTES);
        let emitted = reporter.receipts();
        assert_eq!(emitted.len(), 1, "no terminal receipt was sent");
        assert_eq!(emitted[0].status, ClientCapabilityReceiptStatus::Prepared as i32);
        let stored = ledger.load(&call.tool_call_id, call.fencing_token).unwrap().unwrap();
        assert_eq!(stored.side_effect_count, 1);
        assert_eq!(stored.receipt.status, stored_status as i32);
        (stored.receipt.side_effect_receipt_id, stored.receipt.artifacts)
    };
    // The reopened executor must preserve intervening user-owned bytes.
    fs::write(&path, OWNER_EDIT).unwrap();
    let (ledger, resources) = open_stores(&storage);
    let restarted = new_executor();
    let reporter = RecordingReporter::default();
    let closed_lease = ExecutionLease { revoked: true, ..lease };
    let fenced = FencedExecutor::new(&closed_lease, &ledger, &resources,
        "signing-key-1", &signing_key, &restarted, &reporter);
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
        assert_eq!(durable_artifacts[0].sha256, hex::encode(Sha256::digest(FILE_BYTES)));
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
    assert_eq!(ledger.load(&call.tool_call_id, call.fencing_token).unwrap().unwrap().side_effect_count, 1);
}

#[test]
fn real_workspace_write_reopens_lost_ack_without_second_write() {
    write_then_reopen_at_receipt_boundary(ACCEPTANCE_BARRIER_APPLIED_BEFORE_RESULT,
        ClientCapabilityReceiptStatus::Applied, ClientCapabilityReceiptStatus::Applied);
}

#[test]
fn real_workspace_write_reopens_unknown_receipt_without_second_write() {
    write_then_reopen_at_receipt_boundary(ACCEPTANCE_BARRIER_EFFECT_BEFORE_APPLIED,
        ClientCapabilityReceiptStatus::Prepared, ClientCapabilityReceiptStatus::ReconciledUnknown);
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
    })).unwrap();
    let request = envelope_for("filesystem.write", "local_file_write",
        "failed-write", vec![reference.clone()], &arguments);
    let lease = lease();
    let signing_key = ed25519_dalek::SigningKey::from_bytes(&[9; 32]);
    let writer = LocalCapabilityExecutor::new(ACTOR_PTID, [CapabilityContract {
        capability_id: "filesystem.write".into(), schema_version: "1".into(),
        max_argument_bytes: 1024, max_result_bytes: 16_384, supports_external_idempotency: false,
    }], None, Arc::new(AtomicU8::new(0))).unwrap();
    let (ledger, resources) = open_stores(&storage);
    resources.register(RegisterResource {
        opaque_ref: &reference.resource_ref, capability_session_id: &reference.capability_session_id,
        capability_id: &reference.capability_id, permission_grant_id: &reference.permission_grant_id,
        integrity_hash: &reference.integrity_hash, locator: workspace.to_str().unwrap(),
        expires_at_ms: TEST_NOW_MS + 30_000, resource_kind: RESOURCE_KIND_CLAIM,
    }).unwrap();
    let reporter = RecordingReporter::default();
    let fenced = FencedExecutor::new(&lease, &ledger, &resources,
        "signing-key-1", &signing_key, &writer, &reporter);
    let failed = fenced.consume_at(request.clone(), TEST_NOW_MS).unwrap();
    assert_eq!(failed.receipt.status, ClientCapabilityReceiptStatus::Failed as i32);
    assert_eq!(failed.receipt.error_code, "CLIENT_CAPABILITY_EXECUTION_FAILED");
    let failure = crate::application::tools::result_failure::builtin_result_failure(
        &failed.receipt.bounded_result, "local_file_write", &request.tool_call_id,
    ).unwrap();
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
    let reopened = FencedExecutor::new(&lease, &ledger, &resources,
        "signing-key-1", &signing_key, &writer, &reporter);
    let replay = reopened.consume_at(request, TEST_NOW_MS + 1).unwrap();
    assert!(replay.duplicate && !replay.side_effect_executed);
    assert_eq!(replay.receipt.bounded_result, failed.receipt.bounded_result);
    assert_eq!(writer.execution_attempt_count(), 1);
    assert!(!workspace.join("parent/result.md").exists());
}

#[cfg(unix)]
#[test]
fn real_command_retains_every_byte_beyond_preview() {
    let root = std::env::temp_dir().join(format!("pt-shell-original-{}", ulid::Ulid::new()));
    let path = root.join("registry.sqlite");
    let registry = ResourceRegistry::open_test(&path, "ptid:test:one", "device").unwrap();
    let source = ToolArtifactSource {
        conversation_id: "topic".into(), turn_id: "turn".into(), attempt_id: "attempt".into(),
        tool_call_id: "call".into(), device_id: "device".into(),
        capability_session_id: "session".into(), request_id: "request".into(),
        fencing_token: 7, role: ToolArtifactRole::Output as i32,
    };
    let control = Arc::new(ExecutionControl::default());
    control.bind_execution_deadline(10_000, 0).unwrap();
    control.retain_output(Arc::new(RegistryOutputCapture::new(registry.clone(), source))).unwrap();
    let result = crate::application::tools::shell_process::spawn_shell(
        "sh", &["-c".into(), "yes x | head -c 1400001; printf failure >&2".into()],
        &root, ShellMode::FullAccess, 10_000, Some(control),
    ).unwrap();
    assert_eq!(result["stdout_total_bytes"], 1_400_001);
    assert_eq!(result["stdout"].as_str().unwrap().len(), 8*1024);
    assert_eq!(result["artifacts"].as_array().unwrap().len(), 2);
    for candidate in result["artifacts"].as_array().unwrap() {
        let artifact = registry.resolve_artifact(candidate["client_local_ref"].as_str().unwrap()).unwrap();
        let bytes = registry.read_tool_artifact(&artifact).unwrap();
        assert_eq!(bytes.len() as u64, candidate["size"].as_u64().unwrap());
        if artifact.name == "stdout.log" {
            assert_eq!(bytes.len(), 1_400_001);
            assert!(bytes.iter().enumerate().all(|(i,b)| *b == if i % 2 == 0 { b'x' } else { b'\n' }));
        } else { assert_eq!(bytes, b"failure"); }
    }
    std::fs::remove_dir_all(root).unwrap();
}
