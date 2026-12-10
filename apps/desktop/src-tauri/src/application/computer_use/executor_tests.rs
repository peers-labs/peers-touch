//! Real Desktop executor, bridge, pinned SDK channel and original durable ledger.
//! Only the OS grant is modeled; the finite pipe fixture never delivers OS input.
use super::*;
use super::retirement_tests::WorkerFixture;
use crate::application::desktop_executor_worker::local_executor::LocalCapabilityExecutor;
use client_capability_core::fenced_executor::*;
use client_capability_core::fenced_executor::test_support::*;
use client_capability_core::proto::ClientCapabilityReceiptStatus;
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicU64};

fn contract(id: &str) -> CapabilityContract {
    CapabilityContract {
        capability_id: id.into(), schema_version: "2".into(),
        max_argument_bytes: 4096, max_result_bytes: 16_384,
        supports_external_idempotency: false,
    }
}

fn executor(bridge: Arc<ComputerUseBridge>) -> LocalCapabilityExecutor {
    LocalCapabilityExecutor::new(
        ACTOR_PTID, [contract("computer.observe"), contract("computer.interact")],
        None, Arc::new(AtomicU8::new(0)),
    ).unwrap().with_computer_use(Some(bridge))
}

fn bridge(permission: bool) -> Arc<ComputerUseBridge> {
    let bridge = ComputerUseBridge::new(ACTOR_PTID, DEVICE_ID, None).unwrap();
    *bridge.permission_probe.lock().unwrap() =
        Some(if permission { || true } else { || false });
    bridge
}

#[test]
fn original_computer_executor_preserves_unknown_receipt_across_reopen() {
    for (capability, tool) in [
        ("computer.observe", "computer_list_apps"),
        ("computer.interact", "computer_type_text"),
    ] {
        let fixture = WorkerFixture::from_source(include_str!("testdata/executor_worker.py"));
        let discovery = envelope_for_version(
            "computer.observe", "2", "computer_list_windows", "window-discovery", vec![], b"{}",
        );
        let native = fixture.session_for(&discovery);
        let bridge = bridge(true);
        bridge.sessions.lock().unwrap().insert(
            session::TaskScope::from_request(&discovery, DEVICE_ID).unwrap(), native.clone(),
        );
        let local = executor(bridge.clone());
        let arguments = if capability == "computer.interact" {
            let control = Arc::new(ExecutionControl::default());
            control.bind_execution_deadline(5_000, 0).unwrap();
            let result = local.execute_with_control(
                &discovery, &[], None, &mut || Ok(()), Some(control),
            ).unwrap();
            let result: Value = serde_json::from_slice(&result).unwrap();
            let reference = result["output"]["observation"]["windows"][0]["window_ref"]
                .as_str().unwrap();
            serde_json::json!({"window_ref":reference, "text":"original task input"})
        } else {
            serde_json::json!({})
        };
        let request = envelope_for_version(
            capability, "2", tool, "unknown-computer-call", vec![],
            &serde_json::to_vec(&arguments).unwrap(),
        );
        let storage = TestStorage::new();
        let (ledger, resources) = open_stores(&storage);
        let lease = lease();
        let signer = ed25519_dalek::SigningKey::from_bytes(&[9; 32]);
        let reporter = RecordingReporter::default();
        let revision = AtomicU64::new(1);
        let revoked = AtomicBool::new(false);
        let control = Arc::new(ExecutionControl::default());
        let fenced = FencedExecutor::new(
            &lease, &ledger, &resources, "signing-key-1", &signer, &local, &reporter,
        ).with_live_execution(control, &revision, &revoked);
        let original = fenced.consume_at(request.clone(), TEST_NOW_MS).unwrap();
        assert_eq!(original.receipt.status, ClientCapabilityReceiptStatus::ReconciledUnknown as i32);
        assert_eq!(original.receipt.error_code, SIDE_EFFECT_UNKNOWN);
        assert!(original.side_effect_executed);
        let stored = ledger.load(&request.tool_call_id, request.fencing_token).unwrap().unwrap();
        assert_eq!(stored.side_effect_count, 1);
        assert_eq!(stored.receipt, original.receipt);
        let calls = fixture.calls();
        assert_eq!(calls.iter().filter(|call| call["name"] == if tool == "computer_type_text" {
            "type_text"
        } else { "list_apps" }).count(), 1);
        if tool == "computer_type_text" {
            assert_eq!(calls.last().unwrap()["arguments"]["text"], "original task input");
        }
        assert!(native.retires_turn(&request.turn_id));
        fixture.assert_reaped();
        drop(fenced);
        drop(ledger);
        drop(resources);
        let attempts = local.execution_attempt_count();
        let (ledger, resources) = open_stores(&storage);
        let restarted = executor(bridge);
        let reporter = RecordingReporter::default();
        let retired = ExecutionLease { revoked: true, ..lease };
        let reopened = FencedExecutor::new(
            &retired, &ledger, &resources, "signing-key-1", &signer, &restarted, &reporter,
        );
        let replay = reopened.consume_at(request.clone(), TEST_NOW_MS + 1).unwrap();
        assert!(replay.duplicate && !replay.side_effect_executed);
        assert_eq!(replay.receipt.bounded_result, original.receipt.bounded_result);
        assert_eq!(replay.receipt.side_effect_receipt_id, original.receipt.side_effect_receipt_id);
        assert_eq!(replay.receipt.status, original.receipt.status);
        assert_eq!(replay.receipt.error_code, SIDE_EFFECT_UNKNOWN);
        assert_eq!(restarted.execution_attempt_count(), 0);
        assert_eq!(local.execution_attempt_count(), attempts);
        assert_eq!(fixture.calls(), calls, "redelivery must not reach the original pipe again");
        assert_eq!(ledger.load(&request.tool_call_id, request.fencing_token).unwrap().unwrap().side_effect_count, 1);
    }
}

#[test]
fn original_computer_executor_permission_refusal_precedes_effect_admission() {
    let fixture = WorkerFixture::from_source(include_str!("testdata/executor_worker.py"));
    let request = envelope_for_version(
        "computer.observe", "2", "computer_list_apps", "permission-refused", vec![], b"{}",
    );
    let native = fixture.session_for(&request);
    let bridge = bridge(false);
    bridge.sessions.lock().unwrap().insert(
        session::TaskScope::from_request(&request, DEVICE_ID).unwrap(), native,
    );
    let local = executor(bridge.clone());
    let storage = TestStorage::new();
    let (ledger, resources) = open_stores(&storage);
    let lease = lease();
    let signer = ed25519_dalek::SigningKey::from_bytes(&[9; 32]);
    let reporter = RecordingReporter::default();
    let fenced = FencedExecutor::new(
        &lease, &ledger, &resources, "signing-key-1", &signer, &local, &reporter,
    );
    let result = fenced.consume_at(request.clone(), TEST_NOW_MS).unwrap();
    assert_eq!(result.receipt.status, ClientCapabilityReceiptStatus::Failed as i32);
    assert_eq!(result.receipt.error_code, "COMPUTER_OS_PERMISSION_REQUIRED");
    assert!(!result.side_effect_executed);
    assert_eq!(ledger.load(&request.tool_call_id, request.fencing_token).unwrap().unwrap().side_effect_count, 0);
    assert!(fixture.calls().is_empty());
    bridge.shutdown();
    fixture.assert_reaped();
}
