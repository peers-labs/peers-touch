use std::sync::atomic::Ordering;
use std::sync::{mpsc, Arc};
use std::time::Duration;

use client_capability_core::control::ExecutionControl;
use client_capability_core::fenced_executor::{receipt_recovery_lease, ExecutionLease, FencedExecutor};
use client_capability_core::proto::*;
use client_capability_core::receipt_reporter::LiveReceiptReporter;
use tauri::{Manager, Runtime};
use tauri_plugin_peers_platform_permissions::{NativeCapabilityState, PlatformPermissions};
use zeroize::Zeroizing;

use crate::runtime::reliability::capability_storage::MobileCapabilityStores;

use super::executor::{contracts, NativeExecutor};
use super::identity::NativeIdentity;
use super::{now_ms, CapabilityTransport, WorkerLifetime};

struct InFlight {
    request: ClientCapabilityRequest,
    control: Arc<ExecutionControl>,
    task: Option<std::thread::JoinHandle<()>>,
}

impl InFlight {
    fn join(&mut self) -> Result<(), String> {
        if let Some(task) = self.task.take() {
            task.join().map_err(|_| "CLIENT_CAPABILITY_WORKER_DRAIN_FAILED")?;
        }
        Ok(())
    }
}

impl Drop for InFlight {
    fn drop(&mut self) {
        self.control.cancelled.store(true, Ordering::Release);
        let _ = self.join();
    }
}

pub(super) fn run<R: Runtime>(
    identity: NativeIdentity<R>, stores: MobileCapabilityStores, lifetime: Arc<WorkerLifetime>,
) {
    let identity = Arc::new(identity);
    let run = || -> Result<(), String> {
        identity.with_admission(|| Ok(()))?;
        let transport = CapabilityTransport::new(&identity.session, &identity.signer)?;
        let advertisement = advertisement(&identity)?;
        identity.with_admission(|| Ok(()))?;
        let mut lease = transport.register(advertisement)?;
        lifetime.status.lock().map_err(|_| "CLIENT_CAPABILITY_LIFETIME_POISONED")?.registered = true;
        let result = consume(&identity, &stores, &lifetime, &mut lease);
        let reason = lifetime.reason.lock().map_err(|_| "CLIENT_CAPABILITY_LIFETIME_POISONED")?
            .unwrap_or(ClientCapabilityLeaseRevokeReason::WorkerShutdown);
        // A failed revoke cannot reopen local admission. Station's original
        // lease expiry and old terminal recovery remain the remote owners.
        let revoke = transport.revoke(&lease, reason);
        result.and(revoke)
    };
    let result = run();
    if let Ok(mut status) = lifetime.status.lock() {
        status.active = false; status.registered = false; status.last_error = result.err();
    }
}

fn consume<R: Runtime>(
    identity: &Arc<NativeIdentity<R>>, stores: &MobileCapabilityStores,
    lifetime: &Arc<WorkerLifetime>, lease: &mut ClientCapabilityLease,
) -> Result<(), String> {
    let transport = CapabilityTransport::new(&identity.session, &identity.signer)?;
    set_lease(lifetime, lease)?;
    let deferred = recover_original_receipts(identity, stores, lifetime)?;
    lifetime.status.lock().map_err(|_| "CLIENT_CAPABILITY_LIFETIME_POISONED")?.recovery_deferred = deferred;
    let mut cursor = 0;
    let mut executing: Option<InFlight> = None;
    let (done, results) = mpsc::channel();
    let mut last_error = None;
    loop {
        if lifetime.stopping.load(Ordering::Acquire) { break; }
        if identity.with_admission(|| Ok(())).is_err() {
            lifetime.stop(ClientCapabilityLeaseRevokeReason::WorkerShutdown)?;
            break;
        }
        let completed = match results.try_recv() {
            Ok(result) => Some(result),
            Err(_) if executing.as_ref().is_some_and(|work| work.task.as_ref().is_some_and(|task| task.is_finished())) => {
                Some(results.try_recv().map_err(|_| "CLIENT_CAPABILITY_EXECUTION_RESULT_MISSING")?)
            }
            Err(_) => None,
        };
        if let Some(result) = completed {
            if let Some(mut work) = executing.take() {
                work.join()?;
                *lifetime.control.lock().map_err(|_| "CLIENT_CAPABILITY_LIFETIME_POISONED")? = None;
                match result {
                    Ok(()) => { cursor = cursor.max(work.request.dispatch_sequence); }
                    Err(error) => { last_error = Some(error); }
                }
            }
        }
        if now_ms()? >= timestamp_ms(lease.expires_at.as_ref())?.saturating_sub(10_000) {
            match transport.renew(lease) {
                Ok(renewed) => { *lease = renewed; set_lease(lifetime, lease)?; }
                Err(error) => {
                    if now_ms()? >= timestamp_ms(lease.expires_at.as_ref())? {
                        last_error = Some(error); lifetime.stop(ClientCapabilityLeaseRevokeReason::WorkerShutdown)?; break;
                    }
                }
            }
        }
        let facts = executing.as_ref().map(|work| vec![execution_state(&work.request, &work.control)]).unwrap_or_default();
        match transport.pull(lease, cursor, facts) {
            Ok(response) => {
                if let Some(work) = &executing {
                    for stop in &response.execution_controls {
                        if stop.stop_requested && stop.execution.as_ref()
                            .is_some_and(|fact| same_execution(fact, &execution_state(&work.request, &work.control)))
                        {
                            work.control.cancelled.store(true, Ordering::Release);
                        }
                    }
                }
                if executing.is_none() && !lifetime.stopping.load(Ordering::Acquire) {
                    if let Some(request) = response.requests.into_iter().min_by_key(|request| request.dispatch_sequence) {
                        identity.with_admission(|| Ok(()))?;
                        let control = Arc::new(ExecutionControl::default());
                        *lifetime.control.lock().map_err(|_| "CLIENT_CAPABILITY_LIFETIME_POISONED")? = Some(control.clone());
                        let source = identity.clone();
                        let shared = lifetime.clone();
                        let ledger = stores.ledger.clone();
                        let resources = stores.resources.clone();
                        let current = execution_lease(&source, lease)?;
                        let envelope = request.clone();
                        let signal = done.clone();
                        let execution_control = control.clone();
                        let task = std::thread::spawn(move || {
                            let execute = || -> Result<(), String> {
                                let seed = Zeroizing::new(source.signer.device_signing_key.seed_bytes());
                                let key = ed25519_dalek::SigningKey::from_bytes(&seed);
                                let transport = CapabilityTransport::new(&source.session, &source.signer)?;
                                let reporter = LiveReceiptReporter {
                                    transport: &transport, envelope: &envelope,
                                    signing_key_id: &source.signer.signing_key_id, signing_key: &key,
                                    gate: &shared.gate, revision: &shared.revision, revoked: &shared.stopping,
                                };
                                let executor = NativeExecutor(&source, shared.clone());
                                let original = FencedExecutor::new(&current, &ledger, &resources,
                                    &source.signer.signing_key_id, &key, &executor, &reporter);
                                let recovery = original.terminal_receipt_recovery_lease(&envelope)?;
                                let authority = recovery.as_ref().unwrap_or(&current);
                                FencedExecutor::new(authority, &ledger, &resources,
                                    &source.signer.signing_key_id, &key, &executor, &reporter)
                                    .with_live_execution(execution_control, &shared.revision, &shared.stopping)
                                    .with_live_admission(&shared.gate, &shared.expiry)
                                    .consume(envelope.clone())?;
                                Ok(())
                            };
                            let _ = signal.send(execute());
                        });
                        executing = Some(InFlight { request, control, task: Some(task) });
                    } else if response.last_sequence > cursor {
                        cursor = response.last_sequence;
                    }
                }
            }
            Err(error) => { last_error = Some(error); }
        }
        std::thread::park_timeout(Duration::from_millis(250));
    }
    lifetime.stop(ClientCapabilityLeaseRevokeReason::WorkerShutdown)?;
    if let Some(mut work) = executing.take() {
        work.join()?;
    }
    if let Some(error) = last_error { return Err(error); }
    Ok(())
}

fn recover_original_receipts<R: Runtime>(
    identity: &NativeIdentity<R>, stores: &MobileCapabilityStores, lifetime: &Arc<WorkerLifetime>,
) -> Result<bool, String> {
    let mut deferred = false;
    let seed = Zeroizing::new(identity.signer.device_signing_key.seed_bytes());
    let key = ed25519_dalek::SigningKey::from_bytes(&seed);
    let reporter = CapabilityTransport::new(&identity.session, &identity.signer)?;
    let executor = NativeExecutor(identity, lifetime.clone());
    for record in stores.ledger.list()? {
        if lifetime.stopping.load(Ordering::Acquire) { return Ok(deferred); }
        if record.receipt.status == ClientCapabilityReceiptStatus::Prepared as i32
            && record.side_effect_count == 0 { continue; }
        if record.station_peer_id != identity.session.station_peer_id()
            || record.envelope.target_device_id != identity.session.device_id()
        {
            return Err("CLIENT_CAPABILITY_RECOVERY_SCOPE_MISMATCH".into());
        }
        let lease = receipt_recovery_lease(identity.session.station_peer_id(),
            identity.session.actor_ptid(), identity.session.device_id(), &record.envelope);
        match FencedExecutor::new(&lease, &stores.ledger, &stores.resources,
            &identity.signer.signing_key_id, &key, &executor, &reporter).consume(record.envelope)
        {
            Ok(_) => {}
            Err(error) if error == "CLIENT_CAPABILITY_RECONCILIATION_DEADLINE_EXPIRED" => {}
            Err(_) => {
                // Retain this original row for the next authorized recovery;
                // one unavailable old receipt cannot authorize or block a
                // different current dispatch.
                deferred = true;
            }
        }
    }
    Ok(deferred)
}

fn set_lease(lifetime: &WorkerLifetime, lease: &ClientCapabilityLease) -> Result<(), String> {
    let _gate = lifetime.gate.lock().map_err(|_| "CLIENT_CAPABILITY_LIFETIME_POISONED")?;
    lifetime.revision.store(lease.lease_revision, Ordering::Release);
    lifetime.expiry.store(timestamp_ms(lease.expires_at.as_ref())?, Ordering::Release);
    Ok(())
}

fn execution_lease<R: Runtime>(identity: &NativeIdentity<R>, lease: &ClientCapabilityLease) -> Result<ExecutionLease, String> {
    Ok(ExecutionLease {
        station_peer_id: identity.session.station_peer_id().into(),
        actor_ptid: identity.session.actor_ptid().into(), device_id: identity.session.device_id().into(),
        capability_session_id: lease.capability_session_id.clone(), executor_lease_id: lease.lease_id.clone(),
        lease_revision: lease.lease_revision, expires_at_ms: timestamp_ms(lease.expires_at.as_ref())?, revoked: false,
    })
}

fn advertisement<R: Runtime>(identity: &NativeIdentity<R>) -> Result<ClientCapabilityAdvertisement, String> {
    let plugin = identity.app.state::<PlatformPermissions<R>>();
    let mut capabilities = Vec::new();
    for contract in contracts() {
        let observed = match contract.capability_id.as_str() {
            "camera.capture" => Some(("camera", CapabilityPermissionKind::Camera)),
            "share.file" => Some(("share", CapabilityPermissionKind::Share)),
            _ => None,
        };
        let (permission_kind, permission) = if let Some((name, kind)) = observed {
            let observation = tauri::async_runtime::block_on(async {
                tokio::time::timeout(Duration::from_secs(2), plugin.observe_capability(name)).await
            }).map_err(|_| "CLIENT_CAPABILITY_NATIVE_DEADLINE")?
                .map_err(|_| "CLIENT_CAPABILITY_NATIVE_UNAVAILABLE")?;
            (kind, native_permission(observation.state))
        } else if contract.capability_id.starts_with("message.") {
            let ready = identity.with_admission(|| Ok(())).is_ok();
            (CapabilityPermissionKind::Unspecified, if ready {
                CapabilityPermissionState::Granted
            } else { CapabilityPermissionState::Unavailable })
        } else if contract.capability_id.starts_with("social.public.") {
            // Application operations have no OS permission kind. Possession
            // of the original Actor/Device signing identity is readiness only;
            // Station's exact binding and manual decision still grant the call.
            let ready = crate::social::public_feed::agent_public_feed_ready(
                &identity.app, &identity.session, identity.publication_versions(),
            ).is_ok();
            (CapabilityPermissionKind::Unspecified, if ready {
                CapabilityPermissionState::Granted
            } else { CapabilityPermissionState::Unavailable })
        } else {
            (CapabilityPermissionKind::Clipboard, CapabilityPermissionState::Granted)
        };
        capabilities.push(ClientCapability {
            capability_id: contract.capability_id, schema_version: contract.schema_version,
            permission: permission as i32, permission_kind: permission_kind as i32,
            constraints: Some(CapabilityConstraints {
                max_request_bytes: contract.max_argument_bytes as u64,
                max_result_bytes: contract.max_result_bytes as u64, allowed_resource_kinds: vec![],
            }), plugin_definition_json: vec![],
        });
    }
    Ok(ClientCapabilityAdvertisement {
        advertisement_id: format!("capability_advertisement_{}", ulid::Ulid::new()),
        platform: ClientPlatform::Mobile as i32,
        capabilities,
        connection_id: format!("mobile:{}:{}", std::process::id(), identity.session.device_id()),
        device_signing_key_id: identity.signer.signing_key_id.clone(),
        device_id: identity.session.device_id().into(),
    })
}

fn native_permission(state: NativeCapabilityState) -> CapabilityPermissionState {
    match state {
        NativeCapabilityState::Available => CapabilityPermissionState::Granted,
        NativeCapabilityState::Denied | NativeCapabilityState::Restricted => CapabilityPermissionState::Denied,
        NativeCapabilityState::Unknown => CapabilityPermissionState::Prompt,
        NativeCapabilityState::Unavailable | NativeCapabilityState::Unsupported => CapabilityPermissionState::Unavailable,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_advertisement_does_not_grant_promptable_denied_or_unavailable_os_capabilities() {
        assert_eq!(native_permission(NativeCapabilityState::Unknown), CapabilityPermissionState::Prompt);
        assert_eq!(native_permission(NativeCapabilityState::Denied), CapabilityPermissionState::Denied);
        assert_eq!(native_permission(NativeCapabilityState::Restricted), CapabilityPermissionState::Denied);
        assert_eq!(native_permission(NativeCapabilityState::Unsupported), CapabilityPermissionState::Unavailable);
        assert_eq!(native_permission(NativeCapabilityState::Unavailable), CapabilityPermissionState::Unavailable);
        assert_eq!(native_permission(NativeCapabilityState::Available), CapabilityPermissionState::Granted);
    }
}

fn timestamp_ms(value: Option<&prost_types::Timestamp>) -> Result<i64, String> {
    let value = value.ok_or("CLIENT_CAPABILITY_LEASE_EXPIRY_MISSING")?;
    if value.seconds < 0 || !(0..1_000_000_000).contains(&value.nanos) {
        return Err("CLIENT_CAPABILITY_LEASE_EXPIRY_INVALID".into());
    }
    value.seconds.checked_mul(1000).and_then(|ms| ms.checked_add(i64::from(value.nanos / 1_000_000)))
        .ok_or_else(|| "CLIENT_CAPABILITY_LEASE_EXPIRY_INVALID".into())
}

fn execution_state(request: &ClientCapabilityRequest, control: &ExecutionControl) -> ClientCapabilityExecutionState {
    ClientCapabilityExecutionState {
        request_id: request.request_id.clone(), tool_call_id: request.tool_call_id.clone(),
        fencing_token: request.fencing_token, dispatch_sequence: request.dispatch_sequence,
        payload_hash: request.payload_hash.clone(),
        stdout_total_bytes: control.stdout_bytes.load(Ordering::Acquire),
        stderr_total_bytes: control.stderr_bytes.load(Ordering::Acquire),
        // These observations come from an in-flight Mobile execution.
        execution_joined: false,
    }
}

fn same_execution(left: &ClientCapabilityExecutionState, right: &ClientCapabilityExecutionState) -> bool {
    left.request_id == right.request_id && left.tool_call_id == right.tool_call_id
        && left.fencing_token == right.fencing_token && left.dispatch_sequence == right.dispatch_sequence
        && left.payload_hash == right.payload_hash
}
