use bip39::{Language, Mnemonic};
use prost::Message;
use secure_content_core::recovery::{derive_recovery_master, RecoveryMaster};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

use super::{
    encode_recovery_revision, next_commit_epoch, CanonicalRecoveryKdf, MessagingRecoveryArchive,
};
use crate::proto::recovery::{
    RecoveryHead, StoreRecoveryRevisionRequest, StoreRecoveryRevisionResponse,
};

/// Unpublished material lives only in the encrypted messaging store, separate
/// from the live keyring. Retries send the persisted bytes verbatim.
pub struct PendingRevision {
    request_bytes: Vec<u8>,
    request: StoreRecoveryRevisionRequest,
    master: RecoveryMaster,
}

#[derive(Clone, Copy)]
pub struct RevisionScope<'a> {
    pub station_peer_id: &'a str,
    pub actor_ptid: &'a str,
    pub device_id: &'a str,
}

pub struct RestoredRecoveryMaster {
    pub revision_id: String,
    pub epoch: u64,
    pub master: RecoveryMaster,
    pub publication_bound: bool,
}

impl RestoredRecoveryMaster {
    pub fn publication_revision(&self) -> Option<&str> {
        self.publication_bound.then_some(self.revision_id.as_str())
    }
}

pub fn master_for_phrase(
    phrase: &str,
    actor_ptid: &str,
    recovery_epoch: u64,
) -> Result<RecoveryMaster, String> {
    let mnemonic = Mnemonic::parse_in(Language::English, phrase)
        .map_err(|_| "invalid recovery mnemonic".to_string())?;
    let entropy = Zeroizing::new(mnemonic.to_entropy());
    derive_recovery_master(entropy.as_slice(), actor_ptid, recovery_epoch)
}

impl PendingRevision {
    pub fn prepare(
        scope: RevisionScope<'_>,
        expected_head: RecoveryHead,
        phrase: &str,
        revision_id: &str,
        now_ms: i64,
        archive: &MessagingRecoveryArchive,
    ) -> Result<Self, String> {
        if scope.actor_ptid != archive.ptid {
            return Err("recovery archive account mismatch".into());
        }
        let epoch = next_commit_epoch(
            &expected_head.revision_id,
            expected_head.recovery_epoch,
            expected_head.writes_blocked,
        )
        .ok_or("recovery head cannot advance")?;
        let encoded = encode_recovery_revision(
            &CanonicalRecoveryKdf,
            phrase,
            revision_id,
            scope.device_id,
            now_ms,
            epoch,
            archive,
        )?;
        let request = StoreRecoveryRevisionRequest {
            revision_id: encoded.revision_id,
            format_version: encoded.format_version,
            encrypted_archive: encoded.bytes,
            encrypted_archive_sha256: encoded.sha256.to_vec(),
            expected_head: Some(expected_head),
            recovery_epoch: epoch,
        };
        let master = master_for_phrase(phrase, scope.actor_ptid, epoch)?;
        Ok(Self {
            request_bytes: request.encode_to_vec(),
            request,
            master,
        })
    }

    #[cfg(feature = "native-sqlite")]
    pub(crate) fn decode(bytes: Vec<u8>, master: RecoveryMaster) -> Result<Self, String> {
        let request = StoreRecoveryRevisionRequest::decode(bytes.as_slice())
            .map_err(|_| "pending recovery request is invalid")?;
        let expected = request
            .expected_head
            .as_ref()
            .ok_or("pending recovery head is missing")?;
        if request.revision_id.is_empty()
            // A reserved v5 request remains opaque and is replayed byte-for-byte.
            || !super::types::MESSAGING_RECOVERY_SUPPORTED_FORMAT_VERSIONS
                .contains(&request.format_version)
            || Some(request.recovery_epoch)
                != next_commit_epoch(
                    &expected.revision_id,
                    expected.recovery_epoch,
                    expected.writes_blocked,
                )
            || request.encrypted_archive.is_empty()
            || Sha256::digest(&request.encrypted_archive).as_slice()
                != request.encrypted_archive_sha256
        {
            return Err("pending recovery commitment mismatch".into());
        }
        Ok(Self {
            request_bytes: bytes,
            request,
            master,
        })
    }

    pub fn revision_id(&self) -> &str {
        &self.request.revision_id
    }

    pub fn epoch(&self) -> u64 {
        self.request.recovery_epoch
    }

    pub fn format_version(&self) -> u32 {
        self.request.format_version
    }

    pub fn archive_len(&self) -> usize {
        self.request.encrypted_archive.len()
    }

    pub fn bytes(&self) -> &[u8] {
        &self.request_bytes
    }

    pub fn master(&self) -> &RecoveryMaster {
        &self.master
    }

    pub fn verify_receipt(&self, receipt: &StoreRecoveryRevisionResponse) -> Result<(), String> {
        if receipt.revision_id != self.revision_id()
            || receipt.recovery_epoch != self.epoch()
            || receipt.encrypted_archive_sha256 != self.request.encrypted_archive_sha256
            || receipt
                .created_at
                .as_ref()
                .is_none_or(|time| time.seconds <= 0 || !(0..1_000_000_000).contains(&time.nanos))
        {
            return Err("recovery revision receipt mismatch".into());
        }
        Ok(())
    }

    pub fn is_current(&self, head: &RecoveryHead) -> bool {
        !head.writes_blocked
            && head.revision_id == self.revision_id()
            && head.recovery_epoch == self.epoch()
    }

    pub fn is_superseded(&self, head: &RecoveryHead) -> bool {
        !head.writes_blocked && !self.is_current(head) && head.recovery_epoch >= self.epoch()
    }
}
