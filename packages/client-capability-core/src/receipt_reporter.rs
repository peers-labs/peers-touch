//! Original live terminal submission boundary, shared by native hosts.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;

use crate::fenced_executor::ReceiptReporter;
use crate::proto::{ClientCapabilityReceipt, ClientCapabilityReceiptStatus, ClientCapabilityRequest};
use crate::recovery_signer::sign_terminal_recovery;

pub struct LiveReceiptReporter<'a> {
    pub transport: &'a dyn ReceiptReporter,
    pub envelope: &'a ClientCapabilityRequest,
    pub signing_key_id: &'a str,
    pub signing_key: &'a ed25519_dalek::SigningKey,
    pub gate: &'a Mutex<()>,
    pub revision: &'a AtomicU64,
    pub revoked: &'a AtomicBool,
}

impl ReceiptReporter for LiveReceiptReporter<'_> {
    fn submit(&self, receipt: &ClientCapabilityReceipt) -> Result<(), String> {
        // The host may retain this same gate across initial preparation. Only
        // terminal submission needs the final retirement/signing boundary.
        if receipt.status == ClientCapabilityReceiptStatus::Prepared as i32 {
            return self.transport.submit(receipt);
        }
        let _submission = self.gate.lock().map_err(|_| "capability lease gate poisoned")?;
        let mut outbound = receipt.clone();
        if outbound.recovery_proof.is_none()
            && (self.revoked.load(Ordering::Acquire)
                || self.revision.load(Ordering::Acquire) != self.envelope.capability_lease_revision)
        {
            sign_terminal_recovery(self.signing_key_id, self.signing_key, self.envelope, &mut outbound)?;
        }
        self.transport.submit(&outbound)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::proto::{ReceiptRecoveryCredential, ReceiptRecoverySigningPayload};
    use crate::recovery_signer::{receipt_digest, RECEIPT_RECOVERY_DOMAIN};
    use ed25519_dalek::Verifier;
    use prost::Message;
    use std::sync::{mpsc, Arc};

    struct Captured(Mutex<Vec<ClientCapabilityReceipt>>);
    impl ReceiptReporter for Captured {
        fn submit(&self, receipt: &ClientCapabilityReceipt) -> Result<(), String> {
            self.0.lock().unwrap().push(receipt.clone());
            Ok(())
        }
    }

    #[test]
    fn retirement_between_terminal_signing_and_submission_uses_original_recovery_scope() {
        let envelope = ClientCapabilityRequest {
            capability_lease_revision: 7,
            recovery_credential: Some(ReceiptRecoveryCredential {
                credential_id: "original-credential".into(),
                nonce: vec![3; 32],
                device_signing_key_id: "original-key".into(),
                scope_hash: "04".repeat(32),
                ..Default::default()
            }),
            ..Default::default()
        };
        let original = ClientCapabilityReceipt {
            status: ClientCapabilityReceiptStatus::Applied as i32,
            bounded_result: b"unchanged result".to_vec(),
            ..Default::default()
        };
        let key = ed25519_dalek::SigningKey::from_bytes(&[8; 32]);
        let gate = Mutex::new(());
        let revision = AtomicU64::new(7);
        let revoked = AtomicBool::new(false);
        let transport = Captured(Mutex::new(vec![]));
        let held = gate.lock().unwrap();
        std::thread::scope(|scope| {
            let job = scope.spawn(|| LiveReceiptReporter {
                transport: &transport, envelope: &envelope, signing_key_id: "original-key",
                signing_key: &key, gate: &gate, revision: &revision, revoked: &revoked,
            }.submit(&original));
            revoked.store(true, Ordering::Release);
            revision.store(8, Ordering::Release);
            drop(held);
            job.join().unwrap().unwrap();
        });
        let captured = transport.0.lock().unwrap();
        let outbound = &captured[0];
        assert_eq!(receipt_digest(outbound), receipt_digest(&original));
        assert!(original.recovery_proof.is_none());
        let proof = outbound.recovery_proof.as_ref().unwrap();
        assert_eq!(proof.credential_id, "original-credential");
        let payload = ReceiptRecoverySigningPayload {
            domain: RECEIPT_RECOVERY_DOMAIN.into(), credential_id: proof.credential_id.clone(),
            nonce: proof.nonce.clone(), device_signing_key_id: proof.device_signing_key_id.clone(),
            scope_hash: "04".repeat(32), receipt_digest: receipt_digest(&original),
        };
        key.verifying_key().verify(&payload.encode_to_vec(),
            &ed25519_dalek::Signature::from_slice(&proof.signature).unwrap()).unwrap();
    }

    #[test]
    fn submission_holds_retirement_gate_until_transport_returns() {
        struct Blocking { entered: mpsc::Sender<()>, release: Mutex<mpsc::Receiver<()>> }
        impl ReceiptReporter for Blocking {
            fn submit(&self, _: &ClientCapabilityReceipt) -> Result<(), String> {
                self.entered.send(()).unwrap();
                self.release.lock().unwrap().recv().unwrap();
                Ok(())
            }
        }
        let (entered, observation) = mpsc::channel();
        let (release, pending) = mpsc::channel();
        let transport = Blocking { entered, release: Mutex::new(pending) };
        let gate = Arc::new(Mutex::new(()));
        let key = ed25519_dalek::SigningKey::from_bytes(&[8; 32]);
        let envelope = ClientCapabilityRequest::default();
        let revision = AtomicU64::new(0);
        let revoked = AtomicBool::new(false);
        std::thread::scope(|scope| {
            let job = scope.spawn(|| LiveReceiptReporter {
                transport: &transport, envelope: &envelope, signing_key_id: "key",
                signing_key: &key, gate: &gate, revision: &revision, revoked: &revoked,
            }.submit(&ClientCapabilityReceipt {
                status: ClientCapabilityReceiptStatus::Failed as i32, ..Default::default()
            }));
            observation.recv().unwrap();
            assert!(matches!(gate.try_lock(), Err(std::sync::TryLockError::WouldBlock)));
            release.send(()).unwrap();
            job.join().unwrap().unwrap();
        });
    }
}
