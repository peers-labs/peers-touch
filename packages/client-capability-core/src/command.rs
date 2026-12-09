//! Original Station capability command proof, shared by native hosts.
//! The host supplies its enrolled device signer; a proof grants no execution.

use crate::proto::{
    ClientCapabilityCommandDomain, ClientCapabilityCommandProof,
    ClientCapabilityCommandSigningPayload, ClientCapabilityLease,
    SubmitClientCapabilityReceiptResponse,
};
use prost::Message;
use rand::RngCore;
use sha2::{Digest, Sha256};

pub fn sign_command(
    actor_ptid: &str,
    device_id: &str,
    signing_key_id: &str,
    domain: ClientCapabilityCommandDomain,
    body: &impl Message,
    sign: impl FnOnce(&[u8]) -> Vec<u8>,
) -> Result<ClientCapabilityCommandProof, String> {
    if !actor_ptid.starts_with("ptid:")
        || device_id.trim().is_empty()
        || signing_key_id.trim().is_empty()
        || domain == ClientCapabilityCommandDomain::Unspecified
    {
        return Err("CLIENT_CAPABILITY_COMMAND_IDENTITY_INVALID".into());
    }
    let mut nonce = vec![0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut nonce);
    let duration = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| "CLIENT_CAPABILITY_COMMAND_CLOCK_INVALID")?;
    let issued_at = prost_types::Timestamp {
        seconds: duration.as_secs().min(i64::MAX as u64) as i64,
        nanos: duration.subsec_nanos() as i32,
    };
    let payload = ClientCapabilityCommandSigningPayload {
        domain: domain as i32,
        actor_ptid: actor_ptid.to_string(),
        device_id: device_id.to_string(),
        command_id: format!("capability_command_{}", ulid::Ulid::new()),
        body_hash: Sha256::digest(body.encode_to_vec()).to_vec(),
        nonce: nonce.clone(),
        issued_at: Some(issued_at.clone()),
    };
    let signature = sign(&payload.encode_to_vec());
    if signature.len() != 64 {
        return Err("CLIENT_CAPABILITY_COMMAND_SIGNATURE_INVALID".into());
    }
    Ok(ClientCapabilityCommandProof {
        command_id: payload.command_id,
        device_signing_key_id: signing_key_id.to_string(),
        nonce,
        issued_at: Some(issued_at),
        signature,
    })
}

pub fn validate_receipt_response(
    response: SubmitClientCapabilityReceiptResponse,
) -> Result<SubmitClientCapabilityReceiptResponse, String> {
    if response.command_error_code != 0 || response.error_code != 0 || !response.accepted {
        return Err(format!(
            "Station rejected client capability receipt: command_error={}, receipt_error={}",
            response.command_error_code, response.error_code
        ));
    }
    Ok(response)
}

pub fn validate_command_response(error_code: i32, operation: &str) -> Result<(), String> {
    if error_code != 0 {
        return Err(format!(
            "Station rejected {operation} with command error {error_code}"
        ));
    }
    Ok(())
}

pub fn validate_lease(
    lease: ClientCapabilityLease,
    actor_ptid: &str,
    device_id: &str,
) -> Result<ClientCapabilityLease, String> {
    if lease.ptid != actor_ptid
        || lease.device_id != device_id
        || lease.capability_session_id.trim().is_empty()
        || lease.lease_id.trim().is_empty()
        || lease.lease_revision == 0
        || lease.capability_set_hash.trim().is_empty()
        || lease.device_signing_key_id.trim().is_empty()
        || lease.expires_at.is_none()
    {
        return Err("CLIENT_CAPABILITY_LEASE_RESPONSE_MISMATCH".to_string());
    }
    Ok(lease)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey, Verifier};

    #[test]
    fn original_proof_binds_domain_body_actor_device_and_unique_command() {
        let key = SigningKey::from_bytes(&[7; 32]);
        let body = crate::proto::PullClientCapabilityRequestsRequest::default();
        let proof = sign_command("ptid:alice", "phone", "key",
            ClientCapabilityCommandDomain::PullRequests, &body,
            |bytes| key.sign(bytes).to_bytes().to_vec()).unwrap();
        let mut payload = ClientCapabilityCommandSigningPayload {
            domain: ClientCapabilityCommandDomain::PullRequests as i32,
            actor_ptid: "ptid:alice".into(),
            device_id: "phone".into(),
            command_id: proof.command_id.clone(),
            body_hash: Sha256::digest(body.encode_to_vec()).to_vec(),
            nonce: proof.nonce.clone(),
            issued_at: proof.issued_at.clone(),
        };
        let signature = ed25519_dalek::Signature::from_slice(&proof.signature).unwrap();
        key.verifying_key().verify(&payload.encode_to_vec(), &signature).unwrap();
        payload.device_id = "another-phone".into();
        assert!(key.verifying_key().verify(&payload.encode_to_vec(), &signature).is_err());
        payload.device_id = "phone".into();
        payload.domain = ClientCapabilityCommandDomain::RegisterLease as i32;
        assert!(key.verifying_key().verify(&payload.encode_to_vec(), &signature).is_err());
        payload.domain = ClientCapabilityCommandDomain::PullRequests as i32;
        payload.body_hash[0] ^= 1;
        assert!(key.verifying_key().verify(&payload.encode_to_vec(), &signature).is_err());
        let next = sign_command("ptid:alice", "phone", "key",
            ClientCapabilityCommandDomain::PullRequests, &body,
            |bytes| key.sign(bytes).to_bytes().to_vec()).unwrap();
        assert_ne!(proof.command_id, next.command_id);
        assert_ne!(proof.nonce, next.nonce);
    }
}
