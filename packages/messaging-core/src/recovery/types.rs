use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use zeroize::{Zeroize, ZeroizeOnDrop};

pub const MESSAGING_RECOVERY_FORMAT_VERSION: u32 = 6;

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
pub struct RecoveryMessageProjection {
    pub conversation_id: String,
    pub event_id: String,
    pub event_sequence: i64,
    pub authority_event_hash: Vec<u8>,
    pub message_id: String,
    pub sender_ptid: String,
    pub sender_device_id: String,
    pub plaintext: String,
    #[serde(deserialize_with = "present_option")]
    pub reply_to_message_id: Option<String>,
    #[serde(deserialize_with = "present_option")]
    pub thread_root_message_id: Option<String>,
    #[serde(deserialize_with = "present_option")]
    pub edited_text: Option<String>,
    #[serde(deserialize_with = "present_option")]
    pub edited_at_unix_ms: Option<i64>,
    pub retracted: bool,
    pub committed_at_unix_ms: i64,
}

impl std::fmt::Debug for RecoveryMessageProjection {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RecoveryMessageProjection")
            .field("message_id", &self.message_id)
            .field("event_sequence", &self.event_sequence)
            .finish_non_exhaustive()
    }
}

// All current fields are required, including explicit nulls.
fn present_option<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RecoveryConversationProjection {
    pub conversation_id: String,
    pub authority_station_id: String,
    pub federation_id: String,
    /// ConversationScopeKind discriminator (1 = Local, 2 = Federation).
    pub scope_kind: i32,
    pub kind: i32,
    pub name: String,
    pub description: String,
    pub avatar_object_id: String,
    pub owner_ptid: String,
    pub member_ptids: Vec<String>,
    pub member_roles: BTreeMap<String, i32>,
    pub membership_epoch: i64,
    pub mls_epoch: i64,
    pub active: bool,
    pub updated_at_unix_ms: i64,
}

impl Zeroize for RecoveryConversationProjection {
    fn zeroize(&mut self) {
        self.conversation_id.zeroize();
        self.authority_station_id.zeroize();
        self.federation_id.zeroize();
        self.scope_kind.zeroize();
        self.kind.zeroize();
        self.name.zeroize();
        self.description.zeroize();
        self.avatar_object_id.zeroize();
        self.owner_ptid.zeroize();
        self.member_ptids.zeroize();
        for (mut ptid, mut role) in std::mem::take(&mut self.member_roles) {
            ptid.zeroize();
            role.zeroize();
        }
        self.membership_epoch.zeroize();
        self.mls_epoch.zeroize();
        self.active.zeroize();
        self.updated_at_unix_ms.zeroize();
    }
}

impl Drop for RecoveryConversationProjection {
    fn drop(&mut self) {
        self.zeroize();
    }
}

impl ZeroizeOnDrop for RecoveryConversationProjection {}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
pub struct RecoveryRetentionFloor {
    pub station_peer_id: String,
    pub conversation_id: String,
    pub pruned_through_sequence: i64,
    pub authority_event_hash: Vec<u8>,
    pub policy_cutoff_unix_ms: Option<i64>,
    pub reason: String,
    pub updated_at_unix_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
pub struct RecoveryAuthorityHead {
    pub conversation_id: String,
    pub event_sequence: i64,
    pub event_hash: Vec<u8>,
    pub updated_at_unix_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
pub struct RecoveryMessageRedactionTombstone {
    pub conversation_id: String,
    pub message_id: String,
    pub kind: String,
    pub authority_sequence: i64,
    pub authority_event_hash: Vec<u8>,
    pub applied_at_unix_ms: i64,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
pub struct RecoveryAttachmentMetadata {
    pub message_id: String,
    pub attachment_id: String,
    pub metadata: Vec<u8>,
}

impl std::fmt::Debug for RecoveryAttachmentMetadata {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RecoveryAttachmentMetadata")
            .field("attachment_id", &self.attachment_id)
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
pub struct RecoveryTrustRecord {
    pub peer_ptid: String,
    pub fingerprint: String,
    pub verified_at_unix_ms: i64,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
pub struct MessagingRecoveryArchive {
    pub ptid: String,
    pub actor_identity_seed: [u8; 32],
    pub actor_profile_version: u64,
    pub conversations: Vec<RecoveryConversationProjection>,
    pub messages: Vec<RecoveryMessageProjection>,
    pub retention_floors: Vec<RecoveryRetentionFloor>,
    pub authority_heads: Vec<RecoveryAuthorityHead>,
    pub redaction_tombstones: Vec<RecoveryMessageRedactionTombstone>,
    pub attachments: Vec<RecoveryAttachmentMetadata>,
    pub trust: Vec<RecoveryTrustRecord>,
}

impl std::fmt::Debug for MessagingRecoveryArchive {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("MessagingRecoveryArchive")
            .field("ptid", &self.ptid)
            .field("actor_identity_seed", &"[REDACTED]")
            .field("conversations", &self.conversations.len())
            .field("messages", &self.messages.len())
            .field("attachments", &self.attachments.len())
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Zeroize, ZeroizeOnDrop)]
pub struct RecoveryReconciliation {
    pub redactions: Vec<RecoveryMessageRedactionTombstone>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EncodedRecoveryRevision {
    pub revision_id: String,
    pub format_version: u32,
    pub recovery_epoch: u64,
    pub bytes: Vec<u8>,
    pub sha256: [u8; 32],
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DecodedRecoveryRevision {
    pub recovery_epoch: u64,
    pub archive: MessagingRecoveryArchive,
}
