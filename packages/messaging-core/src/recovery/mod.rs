pub mod codec;
pub mod commit;
mod kdf;
pub mod reconcile;
#[cfg(feature = "native-sqlite")]
pub mod sqlite;
pub mod types;

pub use codec::{
    decode_recovery_revision, encode_recovery_revision, validate_archive, RecoveryKdf,
};
pub use kdf::{generate_recovery_phrase, validate_recovery_phrase, CanonicalRecoveryKdf, RecoveryKdfParameters};
pub use types::{
    DecodedRecoveryRevision, EncodedRecoveryRevision, MessagingRecoveryArchive,
    RecoveryAttachmentMetadata, RecoveryAuthorityHead, RecoveryConversationProjection,
    RecoveryMessageProjection, RecoveryMessageRedactionTombstone, RecoveryReconciliation,
    RecoveryRetentionFloor, RecoveryTrustRecord, MESSAGING_RECOVERY_FORMAT_VERSION,
};

pub fn next_commit_epoch(revision_id: &str, current_epoch: u64, writes_blocked: bool) -> Option<u64> {
    if writes_blocked || revision_id.is_empty() != (current_epoch == 0) {
        return None;
    }
    current_epoch
        .checked_add(1)
        .filter(|epoch| *epoch <= i64::MAX as u64)
}
