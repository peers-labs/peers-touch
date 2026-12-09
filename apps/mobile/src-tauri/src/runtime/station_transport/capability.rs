//! Native-only adapter for the original signed Station capability endpoints.

use client_capability_core::command::{
    sign_command, validate_command_response, validate_lease, validate_receipt_response,
};
use client_capability_core::fenced_executor::ReceiptReporter;
use client_capability_core::proto::*;
use prost::Message;
use std::io::Read;
use std::time::Duration;

use crate::messaging::engine::SecureContentRuntimeIdentity;
use crate::runtime::oauth::session::AuthenticatedNativeSession;

const ROOT: &str = "/sub-agent/agent/capability";
const MAX_RESPONSE_BYTES: u64 = 1024 * 1024;

pub(crate) struct CapabilityTransport<'a> {
    session: &'a AuthenticatedNativeSession,
    identity: &'a SecureContentRuntimeIdentity,
}

impl<'a> CapabilityTransport<'a> {
    pub(crate) fn new(
        session: &'a AuthenticatedNativeSession,
        identity: &'a SecureContentRuntimeIdentity,
    ) -> Result<Self, String> {
        if session.station_peer_id() != identity.scope.station_peer_id
            || session.station_origin() != identity.scope.station_origin
            || session.actor_ptid() != identity.scope.actor_ptid
            || session.device_id() != identity.scope.device_id
            || session.access_token() != identity.access_token.as_str()
            || session.device_id() != identity.device_signing_key.device_id()
        {
            return Err("CLIENT_CAPABILITY_NATIVE_IDENTITY_MISMATCH".into());
        }
        Ok(Self { session, identity })
    }

    fn proof(
        &self, domain: ClientCapabilityCommandDomain, body: &impl Message,
    ) -> Result<ClientCapabilityCommandProof, String> {
        sign_command(self.session.actor_ptid(), self.session.device_id(),
            &self.identity.signing_key_id, domain, body,
            |bytes| self.identity.device_signing_key.sign(bytes).to_bytes().to_vec())
    }

    fn post<T: Message, U: Message + Default>(
        &self, suffix: &str, request: &T, recovery: bool,
    ) -> Result<U, String> {
        let origin = crate::runtime::station_route::active_transport_origin(
            self.session.station_peer_id(), self.session.station_origin(),
        ).map_err(|error| error.to_string())?;
        let client = reqwest::blocking::Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(15))
            .redirect(reqwest::redirect::Policy::none())
            .build().map_err(|_| "CLIENT_CAPABILITY_TRANSPORT_UNAVAILABLE")?;
        let bytes = request.encode_to_vec();
        if bytes.len() > MAX_RESPONSE_BYTES as usize {
            return Err("CLIENT_CAPABILITY_COMMAND_TOO_LARGE".into());
        }
        let mut request = client.post(format!("{}{ROOT}/{suffix}", origin.trim_end_matches('/')))
            .header("X-Device-ID", self.session.device_id())
            .header("Content-Type", "application/protobuf")
            .header("Accept", "application/protobuf")
            .body(bytes);
        if !recovery {
            request = request.bearer_auth(self.session.access_token());
        }
        let response = request.send().map_err(|_| "CLIENT_CAPABILITY_TRANSPORT_UNAVAILABLE")?;
        if !response.status().is_success() {
            return Err(format!("CLIENT_CAPABILITY_HTTP_REJECTED:{}", response.status().as_u16()));
        }
        let mut bytes = Vec::new();
        response.take(MAX_RESPONSE_BYTES + 1).read_to_end(&mut bytes)
            .map_err(|_| "CLIENT_CAPABILITY_RESPONSE_UNAVAILABLE")?;
        if bytes.len() as u64 > MAX_RESPONSE_BYTES {
            return Err("CLIENT_CAPABILITY_RESPONSE_TOO_LARGE".into());
        }
        U::decode(bytes.as_slice()).map_err(|_| "CLIENT_CAPABILITY_RESPONSE_INVALID".into())
    }

    pub(crate) fn register(
        &self, advertisement: ClientCapabilityAdvertisement,
    ) -> Result<ClientCapabilityLease, String> {
        if advertisement.device_id != self.session.device_id()
            || advertisement.device_signing_key_id != self.identity.signing_key_id
        {
            return Err("CLIENT_CAPABILITY_ADVERTISEMENT_DEVICE_MISMATCH".into());
        }
        let mut request = RegisterClientCapabilityLeaseRequest {
            advertisement: Some(advertisement), command_proof: None,
        };
        request.command_proof = Some(self.proof(ClientCapabilityCommandDomain::RegisterLease, &request)?);
        let response: RegisterClientCapabilityLeaseResponse = self.post("lease/register", &request, false)?;
        validate_command_response(response.error_code, "capability lease registration")?;
        self.lease(response.lease)
    }

    pub(crate) fn renew(&self, lease: &ClientCapabilityLease) -> Result<ClientCapabilityLease, String> {
        let mut request = RenewClientCapabilityLeaseRequest {
            capability_session_id: lease.capability_session_id.clone(),
            lease_id: lease.lease_id.clone(),
            expected_lease_revision: lease.lease_revision,
            capability_set_hash: lease.capability_set_hash.clone(),
            device_signing_key_id: lease.device_signing_key_id.clone(),
            command_proof: None,
        };
        request.command_proof = Some(self.proof(ClientCapabilityCommandDomain::RenewLease, &request)?);
        let response: RenewClientCapabilityLeaseResponse = self.post("lease/renew", &request, false)?;
        validate_command_response(response.error_code, "capability lease renewal")?;
        let renewed = self.lease(response.lease)?;
        if renewed.capability_session_id != lease.capability_session_id
            || renewed.lease_id != lease.lease_id
            || renewed.lease_revision < lease.lease_revision
            || renewed.capability_set_hash != lease.capability_set_hash
        {
            return Err("CLIENT_CAPABILITY_RENEW_RESPONSE_MISMATCH".into());
        }
        Ok(renewed)
    }

    fn lease(&self, lease: Option<ClientCapabilityLease>) -> Result<ClientCapabilityLease, String> {
        let lease = validate_lease(lease.ok_or("CLIENT_CAPABILITY_LEASE_RESPONSE_MISSING")?,
            self.session.actor_ptid(), self.session.device_id())?;
        if lease.platform != ClientPlatform::Mobile as i32
            || lease.device_signing_key_id != self.identity.signing_key_id
        {
            return Err("CLIENT_CAPABILITY_LEASE_RESPONSE_MISMATCH".into());
        }
        Ok(lease)
    }

    pub(crate) fn revoke(
        &self, lease: &ClientCapabilityLease, reason: ClientCapabilityLeaseRevokeReason,
    ) -> Result<(), String> {
        let mut request = RevokeClientCapabilityLeaseRequest {
            capability_session_id: lease.capability_session_id.clone(),
            lease_id: lease.lease_id.clone(),
            expected_lease_revision: lease.lease_revision,
            reason: reason as i32, command_proof: None,
        };
        request.command_proof = Some(self.proof(ClientCapabilityCommandDomain::RevokeLease, &request)?);
        let response: RevokeClientCapabilityLeaseResponse = self.post("lease/revoke", &request, false)?;
        validate_command_response(response.error_code, "capability lease revoke")?;
        if response.capability_session_id != lease.capability_session_id
            || response.lease_id != lease.lease_id
            || response.lease_revision <= lease.lease_revision
            || response.revoked_at.is_none()
        {
            return Err("CLIENT_CAPABILITY_REVOKE_RESPONSE_MISMATCH".into());
        }
        Ok(())
    }

    pub(crate) fn pull(
        &self, lease: &ClientCapabilityLease, after_sequence: u64,
        executions: Vec<ClientCapabilityExecutionState>,
    ) -> Result<PullClientCapabilityRequestsResponse, String> {
        let mut request = PullClientCapabilityRequestsRequest {
            capability_session_id: lease.capability_session_id.clone(),
            device_id: self.session.device_id().to_string(),
            after_sequence, limit: 8, executions, command_proof: None,
            process_observations: vec![],
            // The Mobile worker does not host native Turn helper pipes.
            native_runtime_pipes: vec![],
        };
        request.command_proof = Some(self.proof(ClientCapabilityCommandDomain::PullRequests, &request)?);
        let response: PullClientCapabilityRequestsResponse = self.post("requests/pull", &request, false)?;
        validate_command_response(response.error_code, "capability requests pull")?;
        if response.requests.iter().any(|request| request.target_device_id != self.session.device_id()
            || request.capability_session_id != lease.capability_session_id)
        {
            return Err("CLIENT_CAPABILITY_PULL_TARGET_MISMATCH".into());
        }
        Ok(response)
    }
}

impl ReceiptReporter for CapabilityTransport<'_> {
    fn submit(&self, receipt: &ClientCapabilityReceipt) -> Result<(), String> {
        if receipt.target_device_id != self.session.device_id() {
            return Err("CLIENT_CAPABILITY_RECEIPT_SCOPE_MISMATCH".into());
        }
        if receipt.recovery_proof.is_some() {
            let request = SubmitClientCapabilityRecoveryReceiptRequest { receipt: Some(receipt.clone()) };
            let response: SubmitClientCapabilityRecoveryReceiptResponse =
                self.post("receipt/recover", &request, true)?;
            validate_receipt_response(response.result.ok_or("CLIENT_CAPABILITY_RECOVERY_RESULT_MISSING")?)?;
        } else {
            let mut request = SubmitClientCapabilityReceiptRequest {
                receipt: Some(receipt.clone()), command_proof: None,
            };
            request.command_proof = Some(self.proof(ClientCapabilityCommandDomain::SubmitActiveReceipt, &request)?);
            let response: SubmitClientCapabilityReceiptResponse = self.post("receipt", &request, false)?;
            validate_receipt_response(response)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;
