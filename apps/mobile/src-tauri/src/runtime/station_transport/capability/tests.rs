//! Bounded HTTP observations of the original native adapter. These are source
//! checks, not Station authorization, device enrollment or product proof.
use super::*;
use crate::messaging::engine::MessagingAccountScope;
use crate::runtime::oauth::session::tests::capability_session;
use client_capability_core::recovery_signer::{
    receipt_digest, sign_terminal_recovery, RECEIPT_RECOVERY_DOMAIN,
};
use ed25519_dalek::{Signature, SigningKey, Verifier, VerifyingKey};
use messaging_core::identity::{DeviceSigningKey, IdentityKeyPair};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::thread::{self, JoinHandle};
use zeroize::Zeroizing;

struct ObservedRequest {
    path: String,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

fn exchange(
    status: u16, body: Vec<u8>, location: Option<String>,
) -> (String, JoinHandle<ObservedRequest>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let handle = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        stream.set_write_timeout(Some(Duration::from_secs(5))).unwrap();
        let mut reader = BufReader::new(&mut stream);
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        let path = line.split_whitespace().nth(1).unwrap().to_string();
        assert!(line.starts_with("POST "));
        let mut headers = HashMap::new();
        loop {
            line.clear();
            reader.read_line(&mut line).unwrap();
            if line == "\r\n" { break; }
            assert!(!line.is_empty(), "complete request headers required");
            let (name, value) = line.split_once(':').unwrap();
            headers.insert(name.to_ascii_lowercase(), value.trim().to_string());
        }
        let length: usize = headers.get("content-length").unwrap().parse().unwrap();
        assert!(length <= MAX_RESPONSE_BYTES as usize);
        let mut request_body = vec![0; length];
        reader.read_exact(&mut request_body).unwrap();
        drop(reader);
        write!(stream, "HTTP/1.1 {status} test\r\nContent-Type: application/protobuf\r\nContent-Length: {}\r\nConnection: close\r\n", body.len()).unwrap();
        if let Some(location) = location {
            write!(stream, "Location: {location}\r\n").unwrap();
        }
        stream.write_all(b"\r\n").unwrap();
        // The adapter may close early on an HTTP rejection or an exceeded bound.
        let _ = stream.write_all(&body);
        ObservedRequest { path, headers, body: request_body }
    });
    (origin, handle)
}

fn identity(session: &AuthenticatedNativeSession) -> SecureContentRuntimeIdentity {
    let account_key = IdentityKeyPair::generate();
    let device_signing_key = DeviceSigningKey::generate_cross_signed(
        &account_key, session.device_id(), |key| key.as_bytes().to_vec(),
    );
    SecureContentRuntimeIdentity {
        scope: MessagingAccountScope {
            station_peer_id: session.station_peer_id().into(),
            station_origin: session.station_origin().into(),
            actor_ptid: session.actor_ptid().into(),
            device_id: session.device_id().into(),
        },
        access_token: Zeroizing::new(session.access_token().into()),
        signing_key_id: "test-enrolled-device-key".into(),
        profile_version: 1,
        device_signing_key,
    }
}

fn lease() -> ClientCapabilityLease {
    ClientCapabilityLease {
        capability_session_id: "capability-session".into(),
        ptid: "ptid:alice".into(), device_id: "device-id".into(),
        platform: ClientPlatform::Mobile as i32,
        expires_at: Some(prost_types::Timestamp { seconds: i64::MAX / 2, nanos: 0 }),
        lease_id: "lease".into(), lease_revision: 3,
        capability_set_hash: "original-set".into(),
        device_signing_key_id: "test-enrolled-device-key".into(),
        ..Default::default()
    }
}

fn verify_command(
    observed: &ObservedRequest, suffix: &str, body: &impl Message,
    proof: &ClientCapabilityCommandProof, domain: ClientCapabilityCommandDomain,
    identity: &SecureContentRuntimeIdentity,
) {
    assert_eq!(observed.path, format!("{ROOT}/{suffix}"));
    assert_eq!(observed.headers.get("authorization").map(String::as_str), Some("Bearer access-old"));
    assert_eq!(observed.headers.get("x-device-id").map(String::as_str), Some("device-id"));
    assert_eq!(observed.headers.get("content-type").map(String::as_str), Some("application/protobuf"));
    assert_eq!(observed.headers.get("accept").map(String::as_str), Some("application/protobuf"));
    assert_eq!(proof.device_signing_key_id, identity.signing_key_id);
    assert_eq!(proof.nonce.len(), 32);
    assert!(proof.command_id.starts_with("capability_command_"));
    let mut payload = ClientCapabilityCommandSigningPayload {
        domain: domain as i32, actor_ptid: identity.scope.actor_ptid.clone(),
        device_id: identity.scope.device_id.clone(), command_id: proof.command_id.clone(),
        body_hash: Sha256::digest(body.encode_to_vec()).to_vec(),
        nonce: proof.nonce.clone(), issued_at: proof.issued_at.clone(),
    };
    assert!(payload.issued_at.is_some());
    let signature = Signature::from_slice(&proof.signature).unwrap();
    let key = identity.device_signing_key.verifying_key();
    key.verify(&payload.encode_to_vec(), &signature).unwrap();
    payload.body_hash[0] ^= 1;
    assert!(key.verify(&payload.encode_to_vec(), &signature).is_err());
}

#[test]
fn register_signs_exact_advertisement_and_keeps_native_headers() {
    let expected = lease();
    let (origin, peer) = exchange(200, RegisterClientCapabilityLeaseResponse {
        lease: Some(expected.clone()), error_code: 0,
    }.encode_to_vec(), None);
    let session = capability_session(&origin);
    let identity = identity(&session);
    let advertisement = ClientCapabilityAdvertisement {
        advertisement_id: "native-advertisement".into(),
        platform: ClientPlatform::Mobile as i32,
        connection_id: "original-native-worker".into(),
        device_id: session.device_id().into(),
        device_signing_key_id: identity.signing_key_id.clone(),
        capabilities: vec![], // No absent OS capability is advertised by this test.
    };
    assert_eq!(CapabilityTransport::new(&session, &identity).unwrap()
        .register(advertisement.clone()).unwrap(), expected);
    let observed = peer.join().unwrap();
    let mut request = RegisterClientCapabilityLeaseRequest::decode(observed.body.as_slice()).unwrap();
    assert_eq!(request.advertisement, Some(advertisement));
    let proof = request.command_proof.take().unwrap();
    verify_command(&observed, "lease/register", &request, &proof,
        ClientCapabilityCommandDomain::RegisterLease, &identity);
}

#[test]
fn renew_signs_original_revision_and_refuses_foreign_lease() {
    let original = lease();
    let mut renewed = original.clone();
    renewed.lease_revision += 1;
    for valid in [true, false] {
        let mut response = renewed.clone();
        if !valid { response.lease_id = "foreign".into(); }
        let (origin, peer) = exchange(200, RenewClientCapabilityLeaseResponse {
            lease: Some(response), error_code: 0,
        }.encode_to_vec(), None);
        let session = capability_session(&origin);
        let identity = identity(&session);
        let result = CapabilityTransport::new(&session, &identity).unwrap().renew(&original);
        if valid { assert_eq!(result.unwrap(), renewed); }
        else { assert_eq!(result.unwrap_err(), "CLIENT_CAPABILITY_RENEW_RESPONSE_MISMATCH"); }
        let observed = peer.join().unwrap();
        let mut request = RenewClientCapabilityLeaseRequest::decode(observed.body.as_slice()).unwrap();
        assert_eq!(request.expected_lease_revision, original.lease_revision);
        assert_eq!(request.capability_set_hash, original.capability_set_hash);
        let proof = request.command_proof.take().unwrap();
        verify_command(&observed, "lease/renew", &request, &proof,
            ClientCapabilityCommandDomain::RenewLease, &identity);
    }
}

#[test]
fn pull_signs_execution_observation_and_rejects_foreign_target() {
    let execution = ClientCapabilityExecutionState {
        request_id: "original-request".into(), tool_call_id: "original-call".into(),
        fencing_token: 7, dispatch_sequence: 8, payload_hash: "exact-hash".into(),
        stdout_total_bytes: 9, stderr_total_bytes: 10, execution_joined: false,
    };
    for valid in [true, false] {
        let response = PullClientCapabilityRequestsResponse {
            requests: vec![ClientCapabilityRequest {
                request_id: "next-request".into(),
                target_device_id: if valid { "device-id" } else { "foreign-phone" }.into(),
                capability_session_id: lease().capability_session_id,
                ..Default::default()
            }],
            last_sequence: 21, ..Default::default()
        };
        let (origin, peer) = exchange(200, response.clone().encode_to_vec(), None);
        let session = capability_session(&origin);
        let identity = identity(&session);
        let result = CapabilityTransport::new(&session, &identity).unwrap()
            .pull(&lease(), 20, vec![execution.clone()]);
        if valid { assert_eq!(result.unwrap(), response); }
        else { assert_eq!(result.unwrap_err(), "CLIENT_CAPABILITY_PULL_TARGET_MISMATCH"); }
        let observed = peer.join().unwrap();
        let mut request = PullClientCapabilityRequestsRequest::decode(observed.body.as_slice()).unwrap();
        assert_eq!(request.after_sequence, 20);
        assert_eq!(request.limit, 8);
        assert_eq!(request.executions, vec![execution.clone()]);
        assert!(request.process_observations.is_empty());
        assert!(request.native_runtime_pipes.is_empty());
        let proof = request.command_proof.take().unwrap();
        verify_command(&observed, "requests/pull", &request, &proof,
            ClientCapabilityCommandDomain::PullRequests, &identity);
    }
}

#[test]
fn revoke_signs_original_scope_and_requires_new_terminal_revision() {
    for revision in [3, 4] {
        let response = RevokeClientCapabilityLeaseResponse {
            capability_session_id: lease().capability_session_id,
            lease_id: lease().lease_id, lease_revision: revision,
            revoked_at: Some(prost_types::Timestamp { seconds: 10, nanos: 0 }),
            ..Default::default()
        };
        let (origin, peer) = exchange(200, response.encode_to_vec(), None);
        let session = capability_session(&origin);
        let identity = identity(&session);
        let result = CapabilityTransport::new(&session, &identity).unwrap()
            .revoke(&lease(), ClientCapabilityLeaseRevokeReason::UserLogout);
        assert_eq!(result.is_ok(), revision > lease().lease_revision);
        let observed = peer.join().unwrap();
        let mut request = RevokeClientCapabilityLeaseRequest::decode(observed.body.as_slice()).unwrap();
        assert_eq!(request.expected_lease_revision, 3);
        assert_eq!(request.reason, ClientCapabilityLeaseRevokeReason::UserLogout as i32);
        let proof = request.command_proof.take().unwrap();
        verify_command(&observed, "lease/revoke", &request, &proof,
            ClientCapabilityCommandDomain::RevokeLease, &identity);
    }
}

fn receipt() -> ClientCapabilityReceipt {
    ClientCapabilityReceipt {
        request_id: "original-request".into(), tool_call_id: "original-call".into(),
        capability_session_id: lease().capability_session_id,
        target_device_id: lease().device_id, status: ClientCapabilityReceiptStatus::Applied as i32,
        bounded_result: br#"{"written":true}"#.to_vec(),
        payload_hash: "original-payload".into(), fencing_token: 7,
        ..Default::default()
    }
}

#[test]
fn active_receipt_is_signed_and_station_rejection_stays_failure() {
    for accepted in [true, false] {
        let (origin, peer) = exchange(200, SubmitClientCapabilityReceiptResponse {
            accepted, result_id: "original-result".into(), ..Default::default()
        }.encode_to_vec(), None);
        let session = capability_session(&origin);
        let identity = identity(&session);
        let receipt = receipt();
        let result = CapabilityTransport::new(&session, &identity).unwrap().submit(&receipt);
        assert_eq!(result.is_ok(), accepted);
        let observed = peer.join().unwrap();
        let mut request = SubmitClientCapabilityReceiptRequest::decode(observed.body.as_slice()).unwrap();
        assert_eq!(request.receipt, Some(receipt));
        let proof = request.command_proof.take().unwrap();
        verify_command(&observed, "receipt", &request, &proof,
            ClientCapabilityCommandDomain::SubmitActiveReceipt, &identity);
    }
}

#[test]
fn terminal_recovery_preserves_exact_signed_receipt_without_bearer_or_active_command() {
    let (origin, peer) = exchange(200, SubmitClientCapabilityRecoveryReceiptResponse {
        result: Some(SubmitClientCapabilityReceiptResponse {
            accepted: true, replayed: true, ..Default::default()
        }),
    }.encode_to_vec(), None);
    let session = capability_session(&origin);
    let identity = identity(&session);
    let envelope = ClientCapabilityRequest {
        recovery_credential: Some(ReceiptRecoveryCredential {
            credential_id: "original-credential".into(),
            nonce: vec![5; 32], scope_hash: "original-recovery-scope".into(),
            device_signing_key_id: identity.signing_key_id.clone(), expires_at: None,
        }),
        ..Default::default()
    };
    let mut receipt = receipt();
    let digest = receipt_digest(&receipt);
    let seed = Zeroizing::new(identity.device_signing_key.seed_bytes());
    sign_terminal_recovery(&identity.signing_key_id, &SigningKey::from_bytes(&seed),
        &envelope, &mut receipt).unwrap();
    CapabilityTransport::new(&session, &identity).unwrap().submit(&receipt).unwrap();
    let observed = peer.join().unwrap();
    assert_eq!(observed.path, format!("{ROOT}/receipt/recover"));
    assert!(!observed.headers.contains_key("authorization"));
    assert_eq!(observed.headers.get("x-device-id").map(String::as_str), Some("device-id"));
    let request = SubmitClientCapabilityRecoveryReceiptRequest::decode(observed.body.as_slice()).unwrap();
    assert_eq!(request.receipt.as_ref(), Some(&receipt));
    assert_eq!(receipt_digest(&receipt), digest);
    let proof = receipt.recovery_proof.as_ref().unwrap();
    let credential = envelope.recovery_credential.unwrap();
    let payload = ReceiptRecoverySigningPayload {
        domain: RECEIPT_RECOVERY_DOMAIN.into(), credential_id: credential.credential_id,
        nonce: credential.nonce, device_signing_key_id: credential.device_signing_key_id,
        scope_hash: credential.scope_hash, receipt_digest: digest,
    };
    let key: &VerifyingKey = identity.device_signing_key.verifying_key();
    key.verify(&payload.encode_to_vec(), &Signature::from_slice(&proof.signature).unwrap()).unwrap();
}

#[test]
fn redirects_are_rejected_without_forwarding_credentials() {
    let destination = TcpListener::bind("127.0.0.1:0").unwrap();
    destination.set_nonblocking(true).unwrap();
    let (origin, peer) = exchange(307, vec![],
        Some(format!("http://{}/foreign", destination.local_addr().unwrap())));
    let session = capability_session(&origin);
    let identity = identity(&session);
    assert_eq!(CapabilityTransport::new(&session, &identity).unwrap()
        .pull(&lease(), 0, vec![]).unwrap_err(), "CLIENT_CAPABILITY_HTTP_REJECTED:307");
    let observed = peer.join().unwrap();
    assert_eq!(observed.path, format!("{ROOT}/requests/pull"));
    assert_eq!(destination.accept().unwrap_err().kind(), std::io::ErrorKind::WouldBlock);
}

#[test]
fn malformed_oversized_and_command_error_responses_cannot_be_success() {
    for (body, expected) in [
        (vec![0xff], "CLIENT_CAPABILITY_RESPONSE_INVALID"),
        (vec![0; MAX_RESPONSE_BYTES as usize + 1], "CLIENT_CAPABILITY_RESPONSE_TOO_LARGE"),
        (PullClientCapabilityRequestsResponse { error_code: 4, ..Default::default() }.encode_to_vec(),
            "Station rejected capability requests pull with command error 4"),
    ] {
        let (origin, peer) = exchange(200, body, None);
        let session = capability_session(&origin);
        let identity = identity(&session);
        assert_eq!(CapabilityTransport::new(&session, &identity).unwrap()
            .pull(&lease(), 0, vec![]).unwrap_err(), expected);
        peer.join().unwrap();
    }
}

#[test]
fn identity_and_request_bounds_fail_before_network_submission() {
    let session = capability_session("http://127.0.0.1:1");
    let mut identity = identity(&session);
    identity.scope.device_id = "another-device".into();
    assert!(CapabilityTransport::new(&session, &identity).is_err());
    identity.scope.device_id = session.device_id().into();
    identity.access_token = Zeroizing::new("foreign-token".into());
    assert!(CapabilityTransport::new(&session, &identity).is_err());
    identity.access_token = Zeroizing::new(session.access_token().into());
    let transport = CapabilityTransport::new(&session, &identity).unwrap();
    let mut large = receipt();
    large.bounded_result = vec![0; MAX_RESPONSE_BYTES as usize + 1];
    assert_eq!(transport.submit(&large).unwrap_err(), "CLIENT_CAPABILITY_COMMAND_TOO_LARGE");
    large.target_device_id = "foreign".into();
    assert_eq!(transport.submit(&large).unwrap_err(), "CLIENT_CAPABILITY_RECEIPT_SCOPE_MISMATCH");
}
