use super::recovery::{
    MessagingRecoveryArchive, RecoveryAttachmentMetadata, RecoveryAuthorityHead,
    RecoveryConversationProjection, RecoveryMessageProjection, RecoveryMessageRedactionTombstone,
    RecoveryReconciliation, RecoveryRetentionFloor, RecoveryTrustRecord,
};
use crate::domain::crypto::double_ratchet::{DrSessionState, DrSkippedMessageKey};
use crate::domain::crypto::{CryptoEndpoint, DirectSession, DirectSessionKey};
use crate::domain::storage::database::DatabaseOpenSpec;
use crate::infrastructure::storage::key_provider::PlatformKeyProvider;
use crate::infrastructure::storage::{open_database, resolve_database_path};
use crate::model::chat::{
    chat_command, AttachmentPlaintextMetadata, AttachmentTransferState, ChatCommand,
    ConversationKind, EncryptedObjectDescriptor, EncryptedObjectUploadSpec, MemberRole,
};
pub use messaging_core::attachment::AttachmentTransferRecord;
use messaging_core::attachment::{
    validate_chat_attachment_transfer_record, validate_chat_encrypted_object_descriptor,
    AttachmentTransferRepository,
};
use messaging_core::contracts::{
    ActorReadReceiveCommit as CoreActorReadReceiveCommit,
    ConversationMutation as CoreConversationMutation,
    ConversationMutationReceiveCommit as CoreConversationMutationReceiveCommit,
    ConversationProjection as CoreConversationProjection,
    ConversationStateReceiveCommit as CoreConversationStateReceiveCommit,
    CryptoEndpoint as CoreCryptoEndpoint,
    DeliveryReceiptReceiveCommit as CoreDeliveryReceiptReceiveCommit,
    DirectEditCommit as CoreDirectEditCommit, DirectReceiveCommit as CoreDirectReceiveCommit,
    InteractionMutation as CoreInteractionMutation,
    InteractionReceiveCommit as CoreInteractionReceiveCommit,
    MemberAuthorityReceiveCommit as CoreMemberAuthorityReceiveCommit, MlsApplicationReceiveCommit,
    MlsConversationProjection, MlsRetirementReceiveCommit as CoreMlsRetirementReceiveCommit,
    MlsSenderTransitionReceiveCommit as CoreMlsSenderTransitionReceiveCommit,
    MlsTransitionReceiveCommit as CoreMlsTransitionReceiveCommit,
    PendingMlsKeyPackage as CorePendingMlsKeyPackage,
    PendingMlsTransitionState as CorePendingMlsTransitionState,
    PublicEventReceiveCommit as CorePublicEventReceiveCommit,
    ReceiveCommitResult as CoreReceiveCommitResult,
    RejectedItemReceiveCommit as CoreRejectedItemReceiveCommit,
    ServicePlaintextReceiveCommit as CoreServicePlaintextReceiveCommit,
    SkippedEndpointReceiveCommit as CoreSkippedEndpointReceiveCommit,
};
pub use messaging_core::contracts::{
    CommandResultDisposition, CommandResultReceiveCommit, CommandStatusProjection,
    ConversationMessageProjection,
};
use messaging_core::crypto::prekeys::{
    PendingPreKeyBundle, PreKeyInventoryRepository, PreKeyRepository,
};
use messaging_core::engine::{
    CommandReconciliation, CommandReconciliationDisposition, SubmittedCommand,
    COMMAND_RECONCILIATION_BATCH_LIMIT,
};
use messaging_core::identity::{
    DeviceEnrollmentRepository, FreshDeviceEnrollment, FreshDeviceIdentityState,
    MESSAGING_DEVICE_CERTIFICATE_FORMAT_VERSION,
};
use messaging_core::inbox::{mark_item_rejection, CommandResultRepository, ItemRejectionCode};
use messaging_core::outbox::{
    CommandOutboxEntry, DeliveryReceiptOutboxEntry, DeliveryReceiptRepository,
    MetadataInteractionCommit, MetadataInteractionRepository,
};
use messaging_core::proto::chat::{
    ChatRetentionPreset, ChatStorageOperationState, ChatStoragePolicy, ChatStorageScope,
};
use messaging_core::proto::{actor_device_ptid, actor_device_ref};
use messaging_core::storage_governance::cache::{
    failed_file_cleanup_item, parse_storage_operation_state, storage_error_code_name,
    storage_operation_state_name, CacheCleanupItem, CacheCleanupItemState,
    CacheCleanupJournalRepository, CacheCleanupOperation, CACHE_SCOPE_KIND,
};
use messaging_core::storage_governance::conversation_clear::{
    ConversationClearCommit, ConversationClearPlan, ConversationClearRepository,
    ConversationClearSnapshot, CONVERSATION_CLEAR_SCOPE_KIND,
};
use messaging_core::storage_governance::redaction::{
    prepare_message_redaction, MessageRedactionInput, MessageRedactionKind, MessageRedactionPlan,
    ACTOR_HIDE_SCOPE_KIND, RETRACT_SCOPE_KIND,
};
use messaging_core::storage_governance::retention::{
    RetentionBoundary, RetentionCandidate, RetentionCommit, RetentionFloor, RetentionPlan,
    RetentionRepository, RetentionResume, RETENTION_SCOPE_KIND,
};
use messaging_core::store::{ensure_messaging_schema, MessagingSchemaBackend};
use messaging_core::store::{
    DirectOutboundEditCommit, DirectOutboundRepository, DirectOutboundSendCommit,
    DirectOutboundSession, DirectSessionAdvance, MessagingRepository, MlsInboundRepository,
    MlsKeyPackageRepository, MlsOutboundEditCommit, MlsOutboundRepository, MlsOutboundSendCommit,
    MlsStartupRepository, MlsTransitionRepository, MlsTransitionSendCommit,
    PendingSenderProjection as CorePendingSenderProjection,
};
#[cfg(test)]
use messaging_native_filesystem::NativeMessagingFilesystem;
use messaging_native_filesystem::{
    cleanup_file_physical_identity, immutable_file_cleanup_item, path_ref,
};
use prost::Message;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use zeroize::Zeroizing;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SupersededInteractionIntent {
    pub intent_id: String,
    pub command_id: String,
    pub conversation_id: String,
    pub target_message_id: String,
    pub interaction_kind: String,
    pub edited_text: Option<String>,
    pub command_bytes: Vec<u8>,
    pub created_at_unix_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MessageProjection {
    pub conversation_id: String,
    pub event_id: String,
    pub event_sequence: i64,
    pub message_id: String,
    pub sender_ptid: String,
    pub sender_device_id: String,
    pub plaintext: String,
    pub attachments: Vec<AttachmentPlaintextMetadata>,
    pub committed_at_unix_ms: i64,
    /// The message_id of the parent message this is replying to, if any.
    pub reply_to_message_id: Option<String>,
    pub thread_root_message_id: Option<String>,
    /// Latest edited plaintext content (None if never edited).
    pub edited_text: Option<String>,
    /// Timestamp of last edit in unix milliseconds (None if never edited).
    pub edited_at_unix_ms: Option<i64>,
    /// Whether the message has been retracted/deleted.
    pub retracted: bool,
    /// @mention set decoded from the ciphertext envelope on receive and
    /// persisted into `mentions_json`; empty for ordinary/system messages.
    pub mentions: super::private_content::MessageMentions,
}

pub struct PendingSenderProjection<'a> {
    pub command_id: &'a str,
    pub conversation_id: &'a str,
    pub conversation_kind: i32,
    pub message_id: &'a str,
    pub sender_ptid: &'a str,
    pub sender_device_id: &'a str,
    pub plaintext: &'a str,
    pub reply_to_message_id: &'a str,
    pub thread_root_message_id: &'a str,
    pub attachments: &'a [AttachmentPlaintextMetadata],
    pub private_content: &'a [u8],
    pub delivery_plan_sha256: &'a [u8],
    pub created_at_unix_ms: i64,
    /// MP-D34 required recipients (originator actor excluded).
    pub required_device_count: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PendingMessageDraft {
    pub conversation_id: String,
    pub conversation_kind: i32,
    pub message_id: String,
    pub sender_ptid: String,
    pub sender_device_id: String,
    /// MP-D33 device-local send-intent identity. Empty only for legacy rows
    /// or internal system paths; every user send action carries a ULID and
    /// the durable `(sender_device_id, send_intent_id)` uniqueness constraint
    /// makes repeated admission return the same message instead of creating
    /// a duplicate.
    pub send_intent_id: String,
    pub plaintext: String,
    pub reply_to_message_id: String,
    pub thread_root_message_id: String,
    pub attachments: Vec<AttachmentPlaintextMetadata>,
    pub attempt_count: u32,
    pub created_at_unix_ms: i64,
    /// @mention set carried inside the ciphertext; empty for ordinary messages.
    pub mentions: super::private_content::MessageMentions,
}

/// Existing admission returned for a repeated send intent (MP-D33). The
/// renderer treats every variant as one already-admitted message; the state
/// string follows the `messaging_send_message` outcome vocabulary.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PendingMessageAdmission {
    pub conversation_id: String,
    pub conversation_kind: i32,
    pub message_id: String,
    pub command_id: Option<String>,
    pub attachment_ids: Vec<String>,
    pub state: &'static str,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PendingAttachmentUpload {
    pub transfer: AttachmentTransferRecord,
    pub filename: String,
    pub mime_type: String,
    pub plaintext_sha256: Vec<u8>,
    pub content_kind: i32,
    pub duration_ms: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AttachmentDownloadProjection {
    pub conversation_id: String,
    pub message_id: String,
    pub authority_station_id: String,
    pub metadata: AttachmentPlaintextMetadata,
    pub local_cache_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CompletedSenderAttachmentSource {
    pub attachment_id: String,
    pub message_id: String,
    pub source_local_ref: String,
    pub plaintext_sha256: Vec<u8>,
    pub local_cache_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ThreadCountProjection {
    pub root_message_id: String,
    pub reply_count: i64,
    pub latest_reply_id: String,
    pub latest_reply_at_unix_ms: i64,
    pub unread_count: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ConversationMemberProjection {
    pub ptid: String,
    pub role: i32,
    pub home_station_peer_id: String,
    pub muted: bool,
    pub muted_until_unix_ms: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConversationProjection {
    pub conversation_id: String,
    pub authority_station_id: String,
    pub federation_id: String,
    pub kind: i32,
    pub name: String,
    pub description: String,
    pub avatar_object_id: String,
    pub owner_ptid: String,
    pub members: Vec<ConversationMemberProjection>,
    pub membership_epoch: i64,
    pub mls_epoch: i64,
    pub active: bool,
    pub updated_at_unix_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConversationSummaryProjection {
    pub unread_count: i64,
    pub latest_message: Option<ConversationMessageProjection>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConversationMessagePage {
    pub messages: Vec<ConversationMessageProjection>,
    pub has_more: bool,
    pub next_before_sequence: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MessageRetryDisposition {
    ExactCommand { command_id: String },
    DraftReady,
    /// Command was already accepted by the authority and is still awaiting
    /// delivery receipts. It must never be re-prepared (that would mint a
    /// duplicate message); the retry only re-drives reconciliation/dispatch
    /// on the next worker wake.
    SubmittedRedrive { command_id: String },
}

pub struct DirectAuthorityCheckpoint<'a> {
    pub projection: &'a ConversationProjection,
    pub event_sequence: i64,
    pub event_hash: &'a [u8],
    pub observed_at_unix_ms: i64,
}

pub struct ConversationStateReceiveCommit<'a> {
    pub item_id: &'a str,
    pub event_id: &'a str,
    pub conversation_id: &'a str,
    pub event_sequence: i64,
    pub lane_sequence: i64,
    pub consumer_epoch: u64,
    pub payload_sha256: &'a [u8],
    pub event_hash: &'a [u8],
    pub previous_event_hash: &'a [u8],
    pub projection: &'a ConversationProjection,
    pub receipt_id: &'a str,
    pub receipt_bytes: &'a [u8],
    pub consumed_at_unix_ms: i64,
}

pub struct DirectSendCommit<'a> {
    pub command_bytes: &'a [u8],
    pub expected_authority_sequence: i64,
    pub expected_authority_hash: &'a [u8],
    pub advanced_sessions: &'a [DirectSession],
    pub session_inits: &'a [(String, Vec<u8>)],
    pub projection: PendingSenderProjection<'a>,
}

pub struct MlsSendCommit<'a> {
    pub command_bytes: &'a [u8],
    pub expected_authority_sequence: i64,
    pub expected_authority_hash: &'a [u8],
    pub session_state: &'a [u8],
    pub membership_epoch: i64,
    pub mls_epoch: i64,
    pub projection: PendingSenderProjection<'a>,
}

pub struct InteractionCommandCommit<'a> {
    pub logical_intent_id: &'a str,
    pub replaces_command_id: Option<&'a str>,
    pub command_id: &'a str,
    pub conversation_id: &'a str,
    pub target_message_id: &'a str,
    pub interaction_kind: &'a str,
    pub edited_text: Option<&'a str>,
    pub command_bytes: &'a [u8],
    pub delivery_plan_sha256: &'a [u8],
    pub created_at_unix_ms: i64,
}

pub struct ConversationCommandCommit<'a> {
    pub command: &'a ChatCommand,
    pub expected_authority_sequence: i64,
    pub expected_authority_hash: &'a [u8],
    pub created_at_unix_ms: i64,
}

pub enum ConversationMutation<'a> {
    Update {
        name: Option<&'a str>,
        description: Option<&'a str>,
        avatar_object_id: Option<&'a str>,
    },
    Dissolve,
}

pub struct ConversationMutationReceiveCommit<'a> {
    pub item_id: &'a str,
    pub event_id: &'a str,
    pub conversation_id: &'a str,
    pub command_id: &'a str,
    pub event_sequence: i64,
    pub lane_sequence: i64,
    pub consumer_epoch: u64,
    pub payload_sha256: &'a [u8],
    pub event_hash: &'a [u8],
    pub previous_event_hash: &'a [u8],
    pub membership_epoch: i64,
    pub mls_epoch: i64,
    pub mutation: ConversationMutation<'a>,
    pub receipt_id: &'a str,
    pub receipt_bytes: &'a [u8],
    pub consumed_at_unix_ms: i64,
}

pub struct MemberAuthorityReceiveCommit<'a> {
    pub state: ConversationStateReceiveCommit<'a>,
    pub command_id: &'a str,
    pub operator_ptid: &'a str,
    pub operator_device_id: &'a str,
    pub action: i32,
    pub target_ptid: &'a str,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PendingMembershipIntent {
    pub intent_id: String,
    pub conversation_id: String,
    pub action: i32,
    pub target_ptid: String,
    pub target_device_id: String,
    pub role: String,
    pub created_at_unix_ms: i64,
}

pub struct MlsSenderTransitionReceiveCommit<'a> {
    pub item_id: &'a str,
    pub event_id: &'a str,
    pub conversation_id: &'a str,
    pub command_id: &'a str,
    pub transition_id: &'a str,
    pub event_sequence: i64,
    pub lane_sequence: i64,
    pub consumer_epoch: u64,
    pub payload_sha256: &'a [u8],
    pub event_hash: &'a [u8],
    pub previous_event_hash: &'a [u8],
    pub session_state: &'a [u8],
    pub membership_epoch: i64,
    pub mls_epoch: i64,
    pub authority_projection: &'a ConversationProjection,
    pub receipt_id: &'a str,
    pub receipt_bytes: &'a [u8],
    pub consumed_at_unix_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PendingMlsTransitionState {
    pub transition_id: String,
    pub command_id: String,
    pub state: Vec<u8>,
}

pub struct PublicEventReceiveCommit<'a> {
    pub item_id: &'a str,
    pub event_id: &'a str,
    pub conversation_id: &'a str,
    pub command_id: &'a str,
    pub message_id: &'a str,
    pub event_sequence: i64,
    pub lane_sequence: i64,
    pub consumer_epoch: u64,
    pub payload_sha256: &'a [u8],
    pub event_hash: &'a [u8],
    pub previous_event_hash: &'a [u8],
    pub sender_ptid: &'a str,
    pub sender_device_id: &'a str,
    pub attachments: &'a [EncryptedObjectDescriptor],
    pub reply_to_message_id: Option<&'a str>,
    pub thread_root_message_id: Option<&'a str>,
    pub committed_at_unix_ms: i64,
    pub receipt_id: &'a str,
    pub receipt_bytes: &'a [u8],
    pub consumed_at_unix_ms: i64,
}

pub struct ServiceMessageCommit<'a> {
    pub source_namespace: &'a str,
    pub content_bytes: &'a [u8],
    pub source_context_bytes: &'a [u8],
}

/// Atomic receive commit for a non-E2EE Station service-plaintext publication.
/// No crypto session exists; the message is stored as an
/// ordinary direct-message projection plus an optional structured row.
pub struct ServicePlaintextReceiveCommit<'a> {
    pub item_id: &'a str,
    pub event_id: &'a str,
    pub conversation_id: &'a str,
    pub event_sequence: i64,
    pub lane_sequence: i64,
    pub consumer_epoch: u64,
    pub payload_sha256: &'a [u8],
    pub event_hash: &'a [u8],
    pub previous_event_hash: &'a [u8],
    pub message_id: &'a str,
    pub sender_ptid: &'a str,
    pub sender_device_id: &'a str,
    pub fallback_text: &'a str,
    pub service_message: ServiceMessageCommit<'a>,
    pub committed_at_unix_ms: i64,
    pub receipt_id: &'a str,
    pub receipt_bytes: &'a [u8],
    pub consumed_at_unix_ms: i64,
}

/// Read-side row of common typed service content.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServiceMessageRow {
    pub event_id: String,
    pub event_sequence: i64,
    pub message_id: String,
    pub sender_ptid: String,
    pub fallback_text: String,
    pub source_namespace: String,
    pub content_bytes: Vec<u8>,
    pub source_context_bytes: Vec<u8>,
    pub committed_at_unix_ms: i64,
}

/// Observe-only commit for an endpoint payload kind this build does not
/// understand: the authority chain and consumption marker advance, but no
/// message projection is created.
pub struct SkippedEndpointReceiveCommit<'a> {
    pub item_id: &'a str,
    pub event_id: &'a str,
    pub conversation_id: &'a str,
    pub event_sequence: i64,
    pub lane_sequence: i64,
    pub consumer_epoch: u64,
    pub payload_sha256: &'a [u8],
    pub event_hash: &'a [u8],
    pub previous_event_hash: &'a [u8],
    pub receipt_id: &'a str,
    pub receipt_bytes: &'a [u8],
    pub consumed_at_unix_ms: i64,
}

/// Dead-letter commit for an inbox item that failed deterministic content
/// validation: rejection record plus lane cursor advance without an
/// authority-chain advance or a projection.
pub struct RejectedItemReceiveCommit<'a> {
    pub item_id: &'a str,
    pub event_id: &'a str,
    pub conversation_id: &'a str,
    pub lane_sequence: i64,
    pub consumer_epoch: u64,
    pub payload_sha256: &'a [u8],
    pub reject_code: &'a str,
    pub reject_detail: &'a str,
    pub receipt_id: &'a str,
    pub receipt_bytes: &'a [u8],
    pub rejected_at_unix_ms: i64,
}

pub enum InteractionMutation<'a> {
    ObserveOnly,
    Edit {
        edited_text: &'a str,
        edited_at_unix_ms: i64,
    },
    Retract,
    HideForActor,
    Moderate {
        moderator_ptid: &'a str,
        reason_code: &'a str,
        moderated_at_unix_ms: i64,
    },
    Reaction {
        actor_ptid: &'a str,
        reaction: &'a str,
        removed: bool,
        created_at_unix_ms: i64,
    },
    Pin {
        actor_ptid: &'a str,
        removed: bool,
        pinned_at_unix_ms: i64,
    },
}

pub struct InteractionReceiveCommit<'a> {
    pub item_id: &'a str,
    pub event_id: &'a str,
    pub command_id: &'a str,
    pub conversation_id: &'a str,
    pub event_sequence: i64,
    pub lane_sequence: i64,
    pub consumer_epoch: u64,
    pub payload_sha256: &'a [u8],
    pub event_hash: &'a [u8],
    pub previous_event_hash: &'a [u8],
    pub message_id: &'a str,
    pub mutation: InteractionMutation<'a>,
    pub mls_session_state: Option<&'a [u8]>,
    pub membership_epoch: i64,
    pub mls_epoch: i64,
    pub receipt_id: &'a str,
    pub receipt_bytes: &'a [u8],
    pub consumed_at_unix_ms: i64,
}

pub struct DirectReceiveCommit<'a> {
    pub item_id: &'a str,
    pub event_id: &'a str,
    pub conversation_id: &'a str,
    pub lane_sequence: i64,
    pub consumer_epoch: u64,
    pub payload_sha256: &'a [u8],
    pub event_hash: &'a [u8],
    pub previous_event_hash: &'a [u8],
    pub session: &'a DirectSession,
    pub new_skipped: &'a [DrSkippedMessageKey],
    pub consumed_skipped: Option<([u8; 32], u32)>,
    pub consumed_one_time_prekey_id: Option<i32>,
    pub projection: &'a MessageProjection,
    pub reply_to_message_id: Option<&'a str>,
    pub thread_root_message_id: Option<&'a str>,
    pub receipt_id: &'a str,
    pub receipt_bytes: &'a [u8],
    pub consumed_at_unix_ms: i64,
}

pub struct DeliveryReceiptReceiveCommit<'a> {
    pub item_id: &'a str,
    pub message_id: &'a str,
    pub conversation_id: &'a str,
    /// MP-D34 consuming recipient endpoint from the inbound receipt.
    pub consumer_ptid: &'a str,
    pub consumer_device_id: &'a str,
    pub lane_sequence: i64,
    pub consumer_epoch: u64,
    pub payload_sha256: &'a [u8],
    pub delivery_state: &'a str,
    pub consumed_at_unix_ms: i64,
}

pub struct ActorReadReceiveCommit<'a> {
    pub item_id: &'a str,
    pub event_id: &'a str,
    pub conversation_id: &'a str,
    pub reader_ptid: &'a str,
    pub last_read_sequence: i64,
    pub lane_sequence: i64,
    pub consumer_epoch: u64,
    pub payload_sha256: &'a [u8],
    pub consumed_at_unix_ms: i64,
}

/// Atomic commit for a Direct-encrypted message edit.
/// Persists session advancement, skipped keys, consumption marker, and the
/// edit UPDATE in one transaction — same atomicity guarantee as
/// `DirectReceiveCommit` but without inserting a new message projection.
pub struct DirectEditCommit<'a> {
    pub item_id: &'a str,
    pub event_id: &'a str,
    pub conversation_id: &'a str,
    pub lane_sequence: i64,
    pub consumer_epoch: u64,
    pub payload_sha256: &'a [u8],
    pub event_hash: &'a [u8],
    pub previous_event_hash: &'a [u8],
    pub event_sequence: i64,
    pub session: &'a DirectSession,
    pub new_skipped: &'a [DrSkippedMessageKey],
    pub consumed_skipped: Option<([u8; 32], u32)>,
    pub consumed_one_time_prekey_id: Option<i32>,
    pub message_id: &'a str,
    pub edited_text: &'a str,
    pub edited_at_unix_ms: i64,
    pub receipt_id: &'a str,
    pub receipt_bytes: &'a [u8],
    pub consumed_at_unix_ms: i64,
}

pub struct MlsReceiveCommit<'a> {
    pub item_id: &'a str,
    pub event_id: &'a str,
    pub conversation_id: &'a str,
    pub lane_sequence: i64,
    pub consumer_epoch: u64,
    pub payload_sha256: &'a [u8],
    pub event_hash: &'a [u8],
    pub previous_event_hash: &'a [u8],
    pub session_state: &'a [u8],
    pub membership_epoch: i64,
    pub mls_epoch: i64,
    pub projection: &'a MessageProjection,
    pub reply_to_message_id: Option<&'a str>,
    pub thread_root_message_id: Option<&'a str>,
    pub receipt_id: &'a str,
    pub receipt_bytes: &'a [u8],
    pub consumed_at_unix_ms: i64,
}

pub struct MlsTransitionReceiveCommit<'a> {
    pub item_id: &'a str,
    pub event_id: &'a str,
    pub conversation_id: &'a str,
    pub event_sequence: i64,
    pub lane_sequence: i64,
    pub consumer_epoch: u64,
    pub payload_sha256: &'a [u8],
    pub event_hash: &'a [u8],
    pub previous_event_hash: &'a [u8],
    pub transition_id: &'a str,
    pub transition_kind: i32,
    pub session_state: &'a [u8],
    pub provider_pool_state: Option<&'a [u8]>,
    pub from_membership_epoch: i64,
    pub to_membership_epoch: i64,
    pub from_mls_epoch: i64,
    pub to_mls_epoch: i64,
    pub authority_projection: &'a ConversationProjection,
    pub allow_join_checkpoint: bool,
    pub receipt_id: &'a str,
    pub receipt_bytes: &'a [u8],
    pub consumed_at_unix_ms: i64,
}

pub struct MlsRetirementReceiveCommit<'a> {
    pub item_id: &'a str,
    pub event_id: &'a str,
    pub conversation_id: &'a str,
    pub event_sequence: i64,
    pub lane_sequence: i64,
    pub consumer_epoch: u64,
    pub payload_sha256: &'a [u8],
    pub event_hash: &'a [u8],
    pub previous_event_hash: &'a [u8],
    pub transition_id: &'a str,
    pub endpoint_ptid: &'a str,
    pub endpoint_device_id: &'a str,
    pub membership_epoch: i64,
    pub mls_epoch: i64,
    pub projection: &'a ConversationProjection,
    pub receipt_id: &'a str,
    pub receipt_bytes: &'a [u8],
    pub consumed_at_unix_ms: i64,
}

struct ReceiveCommitCore<'a> {
    item_id: &'a str,
    event_id: &'a str,
    conversation_id: &'a str,
    lane_sequence: i64,
    consumer_epoch: u64,
    payload_sha256: &'a [u8],
    event_hash: &'a [u8],
    previous_event_hash: &'a [u8],
    event_sequence: i64,
    allow_join_checkpoint: bool,
    projection: Option<&'a MessageProjection>,
    receipt_id: &'a str,
    receipt_bytes: &'a [u8],
    consumed_at_unix_ms: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReceiveCommitResult {
    Committed,
    AlreadyCommitted,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ReceiveFailPoint {
    None,
    AfterCrypto,
    AfterProjection,
    AfterAttachments,
    AfterSearch,
    BeforeCommit,
}

trait OrderedMessageProjection {
    fn event_sequence(&self) -> Option<i64>;
    fn timestamp_unix_ms(&self) -> i64;
    fn message_id(&self) -> &str;
}

impl OrderedMessageProjection for ConversationMessageProjection {
    fn event_sequence(&self) -> Option<i64> {
        self.event_sequence
    }

    fn timestamp_unix_ms(&self) -> i64 {
        self.timestamp_unix_ms
    }

    fn message_id(&self) -> &str {
        &self.message_id
    }
}

struct ThreadReplyProjection {
    message_id: String,
    event_sequence: Option<i64>,
    timestamp_unix_ms: i64,
}

impl OrderedMessageProjection for ThreadReplyProjection {
    fn event_sequence(&self) -> Option<i64> {
        self.event_sequence
    }

    fn timestamp_unix_ms(&self) -> i64 {
        self.timestamp_unix_ms
    }

    fn message_id(&self) -> &str {
        &self.message_id
    }
}

fn map_conversation_message_projection(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<ConversationMessageProjection> {
    Ok(ConversationMessageProjection {
        event_id: row.get(0)?,
        event_sequence: row.get(1)?,
        message_id: row.get(2)?,
        sender_ptid: row.get(3)?,
        sender_device_id: row.get(4)?,
        plaintext: row.get(5)?,
        attachments: Vec::new(),
        state: row.get(6)?,
        timestamp_unix_ms: row.get(7)?,
        reply_to_message_id: row.get(8)?,
        thread_root_message_id: row.get(9)?,
        edited_text: row.get(10)?,
        edited_at_unix_ms: row.get(11)?,
        retracted: row.get::<_, i64>(12).unwrap_or(0) != 0,
        moderated: false,
        moderation_reason_code: None,
        reactions: Vec::new(),
        pinned_by_ptid: None,
        pinned_at_unix_ms: None,
        read_by_ptids: Vec::new(),
        attempt_count: row.get::<_, Option<i64>>(13)?.unwrap_or(0),
        next_attempt_at_unix_ms: row.get(14)?,
        last_error_code: row.get::<_, Option<String>>(15)?.filter(|code| !code.is_empty()),
        required_device_count: row.get::<_, Option<i64>>(16)?.unwrap_or(0),
        delivered_device_count: row.get::<_, Option<i64>>(17)?.unwrap_or(0),
        mentions_json: row.get::<_, String>(18).unwrap_or_default(),
    })
}

fn merge_message_projection_rows<T: OrderedMessageProjection>(rows: Vec<(T, i64)>) -> Vec<T> {
    let (mut committed, mut pending): (Vec<_>, Vec<_>) = rows
        .into_iter()
        .partition(|(_, pending_rank)| *pending_rank == 0);

    committed.sort_by(|(left, _), (right, _)| {
        left.event_sequence()
            .cmp(&right.event_sequence())
            .then_with(|| left.message_id().cmp(right.message_id()))
    });
    pending.sort_by(|(left, _), (right, _)| {
        left.timestamp_unix_ms()
            .cmp(&right.timestamp_unix_ms())
            .then_with(|| left.message_id().cmp(right.message_id()))
    });

    let mut pending = pending
        .into_iter()
        .map(|(projection, _)| projection)
        .peekable();
    let mut merged = Vec::with_capacity(committed.len() + pending.len());
    for (projection, _) in committed {
        while pending
            .peek()
            .is_some_and(|draft| draft.timestamp_unix_ms() <= projection.timestamp_unix_ms())
        {
            merged.push(pending.next().expect("peeked pending projection"));
        }
        merged.push(projection);
    }
    merged.extend(pending);
    merged
}

fn conversation_message_projection_from_row(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<ConversationMessageProjection> {
    let retracted = row.get::<_, i64>(12)? != 0;
    let moderated = row.get::<_, i64>(14)? != 0;
    let unavailable = retracted || moderated;
    Ok(ConversationMessageProjection {
        event_id: row.get(0)?,
        event_sequence: row.get(1)?,
        message_id: row.get(2)?,
        sender_ptid: row.get(3)?,
        sender_device_id: row.get(4)?,
        plaintext: if unavailable {
            String::new()
        } else {
            row.get(5)?
        },
        attachments: Vec::new(),
        state: row.get(6)?,
        timestamp_unix_ms: row.get(7)?,
        reply_to_message_id: row.get(8)?,
        thread_root_message_id: row.get(9)?,
        edited_text: if unavailable { None } else { row.get(10)? },
        edited_at_unix_ms: if unavailable { None } else { row.get(11)? },
        retracted,
        moderated,
        moderation_reason_code: row.get(15)?,
        reactions: Vec::new(),
        pinned_by_ptid: None,
        pinned_at_unix_ms: None,
        read_by_ptids: Vec::new(),
        attempt_count: 0,
        next_attempt_at_unix_ms: None,
        last_error_code: None,
        required_device_count: 0,
        delivered_device_count: 0,
        mentions_json: row.get::<_, String>(16).unwrap_or_default(),
    })
}

pub struct MessagingStore {
    connection: Mutex<Connection>,
    database_path: Option<PathBuf>,
    search_changes: Arc<AtomicU64>,
    search_authority_changes: Arc<AtomicU64>,
    search_authority_cache: Mutex<Option<(String, Vec<String>)>>,
}

fn search_store_revision(connection: &Connection, changed: u64) -> Result<String, String> {
    let external: i64 = connection
        .query_row("PRAGMA data_version", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    Ok(format!("{changed}:{external}"))
}

fn search_dependency_table(table: &str) -> bool {
    matches!(
        table,
        "messaging_message_projections"
            | "messaging_conversations"
            | "messaging_conversation_members"
            | "messaging_service_messages"
            | "messaging_attachment_projections"
    )
}

/// One cross-conversation full-text hit. This is the device search D-zone
/// projection: it carries only what the overlay needs to render a row and
/// open an anchor. It never loads pins, reactions, or receipts — those stay
/// single-conversation concerns of `search_message_projections`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MessageSearchHit {
    pub conversation_id: String,
    pub message_id: String,
    pub authority_namespace: String,
    pub conversation_title: String,
    pub plaintext: String,
    pub sender_ptid: String,
    pub committed_at_unix_ms: i64,
}

struct RecoveryDirectPreKeyBundle {
    signed_prekey_id: i32,
    signed_prekey_private: Zeroizing<Vec<u8>>,
    state: String,
    created_at_unix_ms: i64,
    one_time_prekey_high_watermark: i64,
}

struct RecoveryOneTimePreKey {
    prekey_id: i32,
    private_key: Zeroizing<Vec<u8>>,
    state: String,
}

struct RecoveryMlsActorIdentity {
    ptid: String,
    device_id: String,
    identity_state: Zeroizing<Vec<u8>>,
}

struct RecoveryMlsJoinProviderPool {
    provider_pool_state: Zeroizing<Vec<u8>>,
    updated_at_unix_ms: i64,
}

struct RecoveryMlsKeyPackage {
    package_id: String,
    data: Zeroizing<Vec<u8>>,
    state: String,
    created_at_unix_ms: i64,
}

struct RecoveryMlsRetiredCheckpoint {
    conversation_id: String,
    transition_id: String,
    event_id: String,
    retirement_sequence: i64,
    retirement_hash: Vec<u8>,
    endpoint_ptid: String,
    endpoint_device_id: String,
    membership_epoch: i64,
    mls_epoch: i64,
    retired_at_unix_ms: i64,
}

struct PreparedMessageRedactionCleanup {
    candidates: Vec<PreparedMessageRedactionPath>,
    physical_bytes_before: u64,
    measurement_failed: bool,
    logical_reclaimable_bytes: u64,
}

struct PreparedMessageRedactionPath {
    target_ref: String,
    cleanup_item: Option<CacheCleanupItem>,
    physical_identity: Option<String>,
}

impl MessagingStore {
    /// Original truth watermark. Content/authority writes invalidate reads;
    /// inbox, key inventory and housekeeping do not. External commits remain
    /// conservative because SQLite data_version has no table attribution.
    pub(super) fn search_revision(&self) -> Result<String, String> {
        let connection = self.connection()?;
        search_store_revision(&connection, self.search_changes.load(Ordering::Relaxed))
    }

    pub(super) fn search_authorities(&self, actor: &str) -> Result<Vec<String>, String> {
        let connection = self.connection()?;
        let revision = format!(
            "{actor}:{}",
            search_store_revision(
                &connection,
                self.search_authority_changes.load(Ordering::Relaxed)
            )?
        );
        let mut cache = self
            .search_authority_cache
            .lock()
            .map_err(|e| e.to_string())?;
        if let Some((cached_revision, namespaces)) = cache.as_ref() {
            if cached_revision == &revision {
                return Ok(namespaces.clone());
            }
        }
        let mut statement = connection
            .prepare(
                "SELECT DISTINCT authority_station_id FROM messaging_conversations conversation
             WHERE authority_station_id <> '' AND conversation.active = 1
               AND EXISTS (SELECT 1 FROM messaging_conversation_members member
                 WHERE member.conversation_id = conversation.conversation_id
                   AND member.ptid = ?1 AND member.active = 1)
             ORDER BY authority_station_id",
            )
            .map_err(|e| e.to_string())?;
        let rows = statement
            .query_map(params![actor], |row| {
                row.get::<_, String>(0).map(|id| format!("station:{id}"))
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        *cache = Some((revision, rows.clone()));
        Ok(rows)
    }

    /// Serialize Search commit/publication with original-domain writes.
    pub(super) fn with_search_revision<T>(
        &self,
        expected: &str,
        publish: impl FnOnce() -> Result<T, search_core::SearchError>,
    ) -> Result<T, search_core::SearchError> {
        let connection = self
            .connection()
            .map_err(search_core::SearchError::SourceUnavailable)?;
        if search_store_revision(&connection, self.search_changes.load(Ordering::Relaxed))
            .map_err(search_core::SearchError::SourceUnavailable)?
            != expected
        {
            return Err(search_core::SearchError::SourceChanged);
        }
        publish()
    }

    /// One bounded batch read at the original truth. VALUES joins preserve the
    /// requested authority and container; absent and denied refs merge into
    /// unavailable at the contributor boundary. Never query per result row.
    pub(super) fn search_read_resources(
        &self,
        refs: &[search_core::ResourceRef],
        actor: &str,
        check: &dyn Fn() -> Result<(), String>,
    ) -> Result<Vec<search_core::ScoredDocument>, String> {
        use search_core::model::TrustZone;
        use search_core::ResultKind;
        if refs.is_empty() {
            return Ok(Vec::new());
        }
        if refs.len() > 100 {
            return Err("search batch exceeds limit".into());
        }
        let connection = self.connection()?;
        check()?;
        let placeholders = refs
            .iter()
            .map(|_| "(?, ?, ?, ?)")
            .collect::<Vec<_>>()
            .join(",");
        let sql = format!(
            "WITH requested(kind, id, container, authority) AS (VALUES {placeholders})
             SELECT requested.kind, requested.id, conversation.conversation_id,
                    conversation.authority_station_id, conversation.name,
                    CASE WHEN requested.kind = 'message'
                         THEN COALESCE(message.edited_text, message.plaintext)
                           || COALESCE((SELECT char(10) || group_concat(attachment.filename, char(10))
                               FROM messaging_attachment_projections attachment
                               WHERE attachment.message_id = message.message_id), '')
                         ELSE '' END,
                    COALESCE(message.sender_ptid, ''),
                    CASE WHEN requested.kind = 'message'
                         THEN message.committed_at_unix_ms ELSE conversation.updated_at_unix_ms END
             FROM requested
             JOIN messaging_conversations conversation
               ON conversation.conversation_id = requested.container
              AND 'station:' || conversation.authority_station_id = requested.authority
             LEFT JOIN messaging_message_projections message
               ON requested.kind = 'message'
              AND message.conversation_id = requested.container AND message.message_id = requested.id
             WHERE conversation.active = 1
               AND EXISTS (SELECT 1 FROM messaging_conversation_members member
                 WHERE member.conversation_id = conversation.conversation_id
                   AND member.ptid = ? AND member.active = 1)
               AND ((requested.kind = 'conversation' AND requested.id = requested.container)
                OR (requested.kind = 'message' AND message.retracted = 0
                    AND message.hidden_for_actor = 0 AND message.moderated = 0
                    AND NOT EXISTS (SELECT 1 FROM messaging_service_messages service
                        WHERE service.conversation_id = message.conversation_id
                          AND service.message_id = message.message_id)))");
        let mut values: Vec<&str> = refs
            .iter()
            .flat_map(|r| {
                [
                    r.kind.as_str(),
                    r.id.as_str(),
                    r.conversation_id.as_str(),
                    r.authority_namespace.as_str(),
                ]
            })
            .collect();
        values.push(actor);
        let mut statement = connection.prepare(&sql).map_err(|e| e.to_string())?;
        let rows = statement
            .query_map(rusqlite::params_from_iter(values), |row| {
                let kind: String = row.get(0)?;
                let id: String = row.get(1)?;
                let conversation_id: String = row.get(2)?;
                let authority: String = row.get(3)?;
                let title: String = row.get(4)?;
                let snippet: String = row.get(5)?;
                let author: String = row.get(6)?;
                let timestamp: i64 = row.get(7)?;
                Ok(search_core::ScoredDocument {
                    resource: search_core::ResourceRef {
                        kind: kind.clone(),
                        id: id.clone(),
                        conversation_id,
                        message_id: if kind == "message" {
                            id.clone()
                        } else {
                            String::new()
                        },
                        authority_namespace: format!("station:{authority}"),
                        anchor: (kind == "message").then_some(
                            search_core::model::wire::ResourceAnchor {
                                kind: "message".into(),
                                id,
                            },
                        ),
                        ..Default::default()
                    },
                    kind: if kind == "message" {
                        ResultKind::Message
                    } else {
                        ResultKind::Conversation
                    },
                    zone: TrustZone::DeviceE2ee,
                    title: title.clone(),
                    conversation_title: title,
                    snippet: snippet.chars().take(512).collect(),
                    author_ptid: author,
                    created_at_unix_ms: timestamp,
                    score: 0.0,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        check()?;
        Ok(rows)
    }

    pub fn open(profile_id: &str) -> Result<Self, String> {
        if profile_id.trim().is_empty() {
            return Err("messaging store requires a profile ID".to_string());
        }
        let spec = DatabaseOpenSpec::new_chat_main(profile_id.to_string());
        let database_path = resolve_database_path(
            &spec.app_name,
            &spec.domain,
            &spec.profile,
            &spec.user_scope,
        )
        .map_err(|error| format!("{error:?}"))?;
        let connection = open_database(&spec, PlatformKeyProvider::shared())
            .map_err(|error| format!("{error:?}"))?;
        Self::from_connection_with_path(connection, Some(database_path))
    }

    pub(super) fn from_connection(connection: Connection) -> Result<Self, String> {
        Self::from_connection_with_path(connection, None)
    }

    fn from_connection_with_path(
        connection: Connection,
        database_path: Option<PathBuf>,
    ) -> Result<Self, String> {
        migrate(&connection)?;
        let search_changes = Arc::new(AtomicU64::new(0));
        let changes = search_changes.clone();
        let search_authority_changes = Arc::new(AtomicU64::new(0));
        let authority_changes = search_authority_changes.clone();
        connection.update_hook(Some(move |_, _: &str, table: &str, _| {
            if search_dependency_table(table) {
                changes.fetch_add(1, Ordering::Relaxed);
            }
            if table == "messaging_conversations" || table == "messaging_conversation_members" {
                authority_changes.fetch_add(1, Ordering::Relaxed);
            }
        }));
        // SQLITE_IGNORE for DELETE preserves deletion but disables SQLite's
        // truncate optimization, which would otherwise bypass update_hook.
        connection.authorizer(Some(|ctx: rusqlite::hooks::AuthContext<'_>| {
            match ctx.action {
                rusqlite::hooks::AuthAction::Delete { table_name }
                    if search_dependency_table(table_name) =>
                {
                    rusqlite::hooks::Authorization::Ignore
                }
                _ => rusqlite::hooks::Authorization::Allow,
            }
        }));
        Ok(Self {
            connection: Mutex::new(connection),
            database_path,
            search_changes,
            search_authority_changes,
            search_authority_cache: Mutex::new(None),
        })
    }

    pub(super) fn storage_database_path(&self) -> Result<PathBuf, String> {
        self.database_path
            .clone()
            .ok_or_else(|| "messaging storage path is unavailable".to_string())
    }

    pub(super) fn storage_logical_usage(
        &self,
    ) -> Result<Vec<messaging_core::storage_governance::ConversationLogicalUsage>, String> {
        let connection = self.connection()?;
        let mut statement = connection
            .prepare(
                "SELECT
                    conversation.conversation_id,
                    conversation.name,
                    conversation.kind,
                    COALESCE((
                        SELECT SUM(
                            length(CAST(message.message_id AS BLOB))
                            + length(CAST(message.sender_ptid AS BLOB))
                            + length(CAST(message.sender_device_id AS BLOB))
                            + length(CAST(message.plaintext AS BLOB))
                            + length(CAST(COALESCE(message.edited_text, '') AS BLOB))
                            + length(CAST(COALESCE(message.reply_to_message_id, '') AS BLOB))
                            + length(CAST(COALESCE(message.thread_root_message_id, '') AS BLOB))
                        )
                        FROM messaging_message_projections AS message
                        WHERE message.conversation_id = conversation.conversation_id
                    ), 0),
                    COALESCE((
                        SELECT SUM(attachment.plaintext_size)
                        FROM messaging_attachment_projections AS attachment
                        JOIN messaging_message_projections AS message
                          ON message.message_id = attachment.message_id
                        WHERE message.conversation_id = conversation.conversation_id
                    ), 0),
                    MAX(
                        conversation.updated_at_unix_ms,
                        COALESCE((
                            SELECT MAX(message.committed_at_unix_ms)
                            FROM messaging_message_projections AS message
                            WHERE message.conversation_id = conversation.conversation_id
                        ), 0)
                    )
                 FROM messaging_conversations AS conversation
                 ORDER BY conversation.conversation_id",
            )
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map([], |row| {
                let message_bytes = row.get::<_, i64>(3)?;
                let media_bytes = row.get::<_, i64>(4)?;
                let message_bytes = u64::try_from(message_bytes.max(0)).unwrap_or(0);
                let media_bytes = u64::try_from(media_bytes.max(0)).unwrap_or(0);
                Ok(
                    messaging_core::storage_governance::ConversationLogicalUsage {
                        conversation_id: row.get(0)?,
                        conversation_name: row.get(1)?,
                        conversation_kind: row.get(2)?,
                        message_bytes,
                        media_bytes,
                        reclaimable_bytes: message_bytes.saturating_add(media_bytes),
                        last_activity_unix_ms: row.get(5)?,
                    },
                )
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        Ok(rows)
    }

    pub(super) fn storage_media_paths(&self) -> Result<Vec<PathBuf>, String> {
        let connection = self.connection()?;
        let mut statement = connection
            .prepare(
                "SELECT DISTINCT local_cache_path
                 FROM messaging_attachment_projections
                 WHERE local_cache_path IS NOT NULL AND local_cache_path <> ''
                 ORDER BY local_cache_path",
            )
            .map_err(|error| error.to_string())?;
        let paths = statement
            .query_map([], |row| row.get::<_, String>(0).map(PathBuf::from))
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        Ok(paths)
    }

    pub(super) fn storage_cache_protected_paths(&self) -> Result<Vec<PathBuf>, String> {
        let connection = self.connection()?;
        let mut statement = connection
            .prepare(
                "SELECT local_cache_path AS path
                 FROM messaging_attachment_projections
                 WHERE local_cache_path IS NOT NULL AND local_cache_path <> ''
                 UNION
                 SELECT source_local_ref AS path
                 FROM messaging_attachment_transfers
                 WHERE source_local_ref <> ''
                 UNION
                 SELECT partial_local_ref AS path
                 FROM messaging_attachment_transfers
                 WHERE partial_local_ref <> ''
                 ORDER BY path",
            )
            .map_err(|error| error.to_string())?;
        let paths = statement
            .query_map([], |row| row.get::<_, String>(0).map(PathBuf::from))
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        Ok(paths)
    }

    pub(super) fn pending_redaction_cleanup_operations(
        &self,
    ) -> Result<Vec<CacheCleanupOperation>, String> {
        let connection = self.connection()?;
        let mut statement = connection
            .prepare(
                "SELECT operation_id, scope_revision, state,
                        estimated_reclaimable_bytes, physical_bytes_before,
                        physical_bytes_after, last_error_code,
                        created_at_unix_ms, updated_at_unix_ms
                 FROM chat_cleanup_journal
                 WHERE scope_kind IN (?1, ?2)
                   AND (
                       state IN (
                           'deleting_files', 'compacting',
                           'compaction_pending', 'failed_retryable'
                       )
                       OR (state = 'failed_terminal' AND physical_bytes_after IS NULL)
                   )
                 ORDER BY created_at_unix_ms, operation_id",
            )
            .map_err(|error| error.to_string())?;
        let operations = statement
            .query_map(params![ACTOR_HIDE_SCOPE_KIND, RETRACT_SCOPE_KIND], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, i64>(3)?,
                    row.get::<_, i64>(4)?,
                    row.get::<_, Option<i64>>(5)?,
                    row.get::<_, Option<String>>(6)?,
                    row.get::<_, i64>(7)?,
                    row.get::<_, i64>(8)?,
                ))
            })
            .map_err(|error| error.to_string())?
            .map(|row| {
                row.map_err(|error| error.to_string())
                    .and_then(cache_cleanup_operation_from_sql)
            })
            .collect();
        operations
    }

    fn prepare_message_redaction_cleanup(
        &self,
        plan: &MessageRedactionPlan,
    ) -> Result<PreparedMessageRedactionCleanup, String> {
        let (candidate_paths, logical_reclaimable_bytes) = {
            let connection = self.connection()?;
            let candidate_paths = message_redaction_candidate_paths(&connection, plan)?;
            let logical_reclaimable_bytes = connection
                .query_row(
                    "SELECT length(CAST(plaintext AS BLOB))
                          + length(CAST(COALESCE(edited_text, '') AS BLOB))
                     FROM messaging_message_projections
                     WHERE conversation_id = ?1 AND message_id = ?2",
                    params![plan.conversation_id, plan.message_id],
                    |row| row.get::<_, i64>(0),
                )
                .optional()
                .map_err(|error| error.to_string())?
                .unwrap_or_default();
            (
                candidate_paths,
                u64::try_from(logical_reclaimable_bytes)
                    .map_err(|_| "messaging redaction logical bytes are invalid".to_string())?,
            )
        };
        let candidates = candidate_paths
            .into_iter()
            .map(|target_ref| {
                let path = PathBuf::from(&target_ref);
                let (cleanup_item, physical_identity) = match immutable_file_cleanup_item(&path) {
                    Ok(item) => match cleanup_file_physical_identity(&path) {
                        Ok(identity) => (item, identity),
                        Err(error) => (
                            Some(failed_file_cleanup_item(
                                &path_ref(&path),
                                storage_error_code_name(error.code()),
                            )),
                            None,
                        ),
                    },
                    Err(error) => (
                        Some(failed_file_cleanup_item(
                            &path_ref(&path),
                            storage_error_code_name(error.code()),
                        )),
                        None,
                    ),
                };
                Ok(PreparedMessageRedactionPath {
                    target_ref,
                    cleanup_item,
                    physical_identity,
                })
            })
            .collect::<Result<Vec<_>, String>>()?;
        let (physical_bytes_before, measurement_failed) =
            match self.storage_redaction_physical_bytes() {
                Ok(bytes) => (bytes, false),
                Err(_) => (0, true),
            };
        Ok(PreparedMessageRedactionCleanup {
            candidates,
            physical_bytes_before,
            measurement_failed,
            logical_reclaimable_bytes,
        })
    }

    pub(super) fn storage_checkpoint(&self) -> Result<(), String> {
        self.connection()?
            .execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
            .map_err(|error| error.to_string())
    }

    pub(super) fn storage_compact(&self) -> Result<(), String> {
        self.connection()?
            .execute_batch("PRAGMA wal_checkpoint(TRUNCATE); VACUUM;")
            .map_err(|error| error.to_string())
    }

    pub(super) fn storage_redaction_physical_bytes(&self) -> Result<u64, String> {
        let protected_paths = self.storage_cache_protected_paths()?;
        let journal_paths = {
            let connection = self.connection()?;
            let mut statement = connection
                .prepare(
                    "SELECT DISTINCT target_ref
                     FROM chat_cleanup_items
                     WHERE item_kind = 'file'
                       AND state <> 'deleted'
                       AND target_ref <> ''
                     ORDER BY target_ref",
                )
                .map_err(|error| error.to_string())?;
            let paths = statement
                .query_map([], |row| row.get::<_, String>(0).map(PathBuf::from))
                .map_err(|error| error.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|error| error.to_string())?;
            paths
        };
        storage_redaction_physical_bytes(
            self.database_path.as_deref(),
            protected_paths,
            journal_paths,
        )
    }

    fn connection(&self) -> Result<MutexGuard<'_, Connection>, String> {
        self.connection
            .lock()
            .map_err(|_| "messaging store lock poisoned".to_string())
    }

    pub(super) fn validate_integrity(&self) -> Result<(), String> {
        let result: String = self
            .connection()?
            .query_row("PRAGMA integrity_check", [], |row| row.get(0))
            .map_err(|error| error.to_string())?;
        if result != "ok" {
            return Err(format!(
                "messaging recovery staging integrity failed: {result}"
            ));
        }
        Ok(())
    }

    pub(super) fn prepare_for_atomic_replace(&self) -> Result<(), String> {
        self.connection()?
            .execute_batch("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE;")
            .map_err(|error| error.to_string())
    }

    pub fn persist_direct_send(&self, input: &DirectSendCommit<'_>) -> Result<(), String> {
        validate_pending_sender_projection(&input.projection)?;
        if input.command_bytes.is_empty() {
            return Err("messaging Direct send requires command bytes".to_string());
        }
        // Mirror `persist_direct_outbound_send`: a single-device self-direct
        // carries only the sender's public event and legitimately has no peer
        // sessions. Plans with recipient devices still reject empty sessions.
        if input.advanced_sessions.is_empty() && input.projection.required_device_count != 0 {
            return Err(
                "messaging Direct send requires session advances for planned recipients"
                    .to_string(),
            );
        }
        let mut session_ids = HashSet::with_capacity(input.advanced_sessions.len());
        for session in input.advanced_sessions {
            session.key.validate().map_err(|error| error.to_string())?;
            if !session.established
                || session.key.conversation_id != input.projection.conversation_id
                || session.key.local.ptid != input.projection.sender_ptid
                || session.key.local.device_id != input.projection.sender_device_id
                || !session_ids.insert(session.session_id.as_str())
            {
                return Err("messaging Direct send session binding mismatch".to_string());
            }
        }
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        validate_expected_authority_head(
            &transaction,
            input.projection.conversation_id,
            input.expected_authority_sequence,
            input.expected_authority_hash,
        )?;
        persist_prepared_command(&transaction, input.command_bytes, &input.projection)?;
        for session in input.advanced_sessions {
            upsert_direct_session(&transaction, session)?;
        }
        for (session_id, init_bytes) in input.session_inits {
            if !session_ids.contains(session_id.as_str()) || init_bytes.is_empty() {
                return Err("messaging Direct session init binding mismatch".to_string());
            }
            let changed = transaction
                .execute(
                    "INSERT INTO direct_session_bootstraps(session_id, init_bytes)
                     VALUES (?1, ?2)
                     ON CONFLICT(session_id) DO UPDATE SET init_bytes=excluded.init_bytes
                     WHERE direct_session_bootstraps.init_bytes = excluded.init_bytes",
                    params![session_id, init_bytes],
                )
                .map_err(|error| error.to_string())?;
            if changed != 1 {
                return Err("messaging Direct session init conflicts with stored bytes".to_string());
            }
        }
        transaction.commit().map_err(|error| error.to_string())
    }

    pub fn persist_mls_send(&self, input: &MlsSendCommit<'_>) -> Result<(), String> {
        validate_pending_sender_projection(&input.projection)?;
        if input.command_bytes.is_empty()
            || input.session_state.is_empty()
            || input.membership_epoch < 0
            || input.mls_epoch < 0
        {
            return Err("messaging MLS send state is incomplete".to_string());
        }
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        persist_prepared_command(&transaction, input.command_bytes, &input.projection)?;
        transaction
            .execute(
                "INSERT INTO messaging_mls_groups(
                    conversation_id, session_state, membership_epoch,
                    mls_epoch, updated_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(conversation_id) DO UPDATE SET
                    session_state=excluded.session_state,
                    membership_epoch=excluded.membership_epoch,
                    mls_epoch=excluded.mls_epoch,
                    updated_at_unix_ms=excluded.updated_at_unix_ms",
                params![
                    input.projection.conversation_id,
                    input.session_state,
                    input.membership_epoch,
                    input.mls_epoch,
                    input.projection.created_at_unix_ms
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction.commit().map_err(|error| error.to_string())
    }

    fn persist_mls_transition(&self, input: &MlsTransitionSendCommit<'_>) -> Result<(), String> {
        if input.command_id.trim().is_empty()
            || input.conversation_id.trim().is_empty()
            || input.transition_id.trim().is_empty()
            || input.delivery_plan_sha256.len() != 32
            || input.command_bytes.is_empty()
            || input.pending_transition_state.is_empty()
            || input.created_at_unix_ms <= 0
        {
            return Err("messaging MLS genesis state is incomplete".to_string());
        }
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        if let Some(intent_id) = input.logical_intent_id {
            let changed = transaction
                .execute(
                    "UPDATE messaging_membership_intents
                     SET state = 'prepared', command_id = ?2
                     WHERE intent_id = ?1 AND conversation_id = ?3
                       AND state IN ('pending_plan', 'superseded')",
                    params![intent_id, input.command_id, input.conversation_id],
                )
                .map_err(|error| error.to_string())?;
            if changed != 1 {
                return Err("messaging logical membership intent is not pending".to_string());
            }
        }
        transaction
            .execute(
                "INSERT INTO messaging_local_commands(
                    command_id, conversation_id, command_bytes, state, created_at_unix_ms
                 ) VALUES (?1, ?2, ?3, 'prepared', ?4)",
                params![
                    input.command_id,
                    input.conversation_id,
                    input.command_bytes,
                    input.created_at_unix_ms
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO messaging_command_outbox(
                    command_id, conversation_id, command_bytes, state,
                    attempt_count, next_attempt_at_unix_ms,
                    last_error_code, created_at_unix_ms
                 ) VALUES (?1, ?2, ?3, 'pending', 0, ?4, '', ?4)",
                params![
                    input.command_id,
                    input.conversation_id,
                    input.command_bytes,
                    input.created_at_unix_ms
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO messaging_command_attempts(
                    command_id, conversation_id, message_id,
                    delivery_plan_sha256, state, created_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4, 'prepared', ?5)",
                params![
                    input.command_id,
                    input.conversation_id,
                    input.transition_id,
                    input.delivery_plan_sha256,
                    input.created_at_unix_ms
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO messaging_mls_pending_transitions(
                    conversation_id, transition_id, command_id, transition_state
                 ) VALUES (?1, ?2, ?3, ?4)",
                params![
                    input.conversation_id,
                    input.transition_id,
                    input.command_id,
                    input.pending_transition_state
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction.commit().map_err(|error| error.to_string())
    }

    pub fn persist_interaction_command(
        &self,
        input: &InteractionCommandCommit<'_>,
    ) -> Result<(), String> {
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        persist_interaction_command(&transaction, input)?;
        transaction.commit().map_err(|error| error.to_string())
    }

    pub fn persist_conversation_command(
        &self,
        input: &ConversationCommandCommit<'_>,
    ) -> Result<(), String> {
        let intent_kind = match input.command.payload.as_ref() {
            Some(chat_command::Payload::UpdateConversation(update))
                if (update.name.is_some()
                    || update.description.is_some()
                    || update.avatar_object_id.is_some()) =>
            {
                "update"
            }
            Some(chat_command::Payload::DissolveConversation(_)) => "dissolve",
            _ => return Err("messaging Conversation command intent is unsupported".to_string()),
        };
        if input.command.command_id.trim().is_empty()
            || input.command.conversation_id.trim().is_empty()
            || input.command.sender.as_ref().is_none_or(|sender| {
                sender.ptid.trim().is_empty() || sender.device_id.trim().is_empty()
            })
            || input.command.authority_station_peer_id.trim().is_empty()
            || input.command.delivery_plan_sha256.len() != 32
            || input.created_at_unix_ms <= 0
        {
            return Err("messaging Conversation command is incomplete".to_string());
        }
        let command_bytes = input.command.encode_to_vec();
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        validate_expected_authority_head(
            &transaction,
            &input.command.conversation_id,
            input.expected_authority_sequence,
            input.expected_authority_hash,
        )?;
        persist_non_message_command(
            &transaction,
            &input.command.command_id,
            &input.command.conversation_id,
            &command_bytes,
            &input.command.delivery_plan_sha256,
            input.created_at_unix_ms,
        )?;
        transaction
            .execute(
                "INSERT INTO messaging_conversation_command_intents(
                    command_id, conversation_id, intent_kind, state, created_at_unix_ms
                 ) VALUES (?1, ?2, ?3, 'prepared', ?4)",
                params![
                    input.command.command_id,
                    input.command.conversation_id,
                    intent_kind,
                    input.created_at_unix_ms,
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction.commit().map_err(|error| error.to_string())
    }

    pub fn persist_member_authority_command(
        &self,
        command: &crate::model::chat::ConversationMemberAuthorityCommand,
    ) -> Result<(), String> {
        let action =
            crate::model::chat::ConversationMemberAuthorityAction::try_from(command.action)
                .map_err(|_| "messaging member-authority action is invalid".to_string())?;
        let created_at_unix_ms = timestamp_millis(command.client_timestamp.as_ref())?;
        if command.command_id.trim().is_empty()
            || command.conversation_id.trim().is_empty()
            || command.operator.as_ref().is_none_or(|operator| {
                operator.ptid.trim().is_empty() || operator.device_id.trim().is_empty()
            })
            || command.target_ptid.trim().is_empty()
            || action == crate::model::chat::ConversationMemberAuthorityAction::Unspecified
            || command.authority_station_peer_id.trim().is_empty()
            || command.authority_sequence <= 0
            || command.authority_hash.len() != 32
        {
            return Err("messaging member-authority command is incomplete".to_string());
        }
        let command_bytes = command.encode_to_vec();
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        validate_expected_authority_head(
            &transaction,
            &command.conversation_id,
            command.authority_sequence,
            &command.authority_hash,
        )?;
        persist_non_message_command(
            &transaction,
            &command.command_id,
            &command.conversation_id,
            &command_bytes,
            &command.authority_hash,
            created_at_unix_ms,
        )?;
        transaction
            .execute(
                "INSERT INTO messaging_member_authority_intents(
                    command_id, conversation_id, action, target_ptid,
                    state, created_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4, 'prepared', ?5)",
                params![
                    command.command_id,
                    command.conversation_id,
                    command.action,
                    command.target_ptid,
                    created_at_unix_ms,
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction.commit().map_err(|error| error.to_string())
    }

    pub fn persist_direct_interaction_command(
        &self,
        input: &InteractionCommandCommit<'_>,
        advanced_sessions: &[DirectSession],
        session_inits: &[(String, Vec<u8>)],
    ) -> Result<(), String> {
        if advanced_sessions.is_empty() {
            return Err("messaging Direct interaction requires sessions".to_string());
        }
        let mut session_ids = HashSet::with_capacity(advanced_sessions.len());
        for session in advanced_sessions {
            session.key.validate().map_err(|error| error.to_string())?;
            if !session.established
                || session.key.conversation_id != input.conversation_id
                || !session_ids.insert(session.session_id.as_str())
            {
                return Err("messaging Direct interaction session binding mismatch".to_string());
            }
        }
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        persist_interaction_command(&transaction, input)?;
        for session in advanced_sessions {
            upsert_direct_session(&transaction, session)?;
        }
        for (session_id, init_bytes) in session_inits {
            if !session_ids.contains(session_id.as_str()) || init_bytes.is_empty() {
                return Err("messaging Direct interaction session init mismatch".to_string());
            }
            let changed = transaction
                .execute(
                    "INSERT INTO direct_session_bootstraps(session_id, init_bytes)
                     VALUES (?1, ?2)
                     ON CONFLICT(session_id) DO UPDATE SET init_bytes=excluded.init_bytes
                     WHERE direct_session_bootstraps.init_bytes = excluded.init_bytes",
                    params![session_id, init_bytes],
                )
                .map_err(|error| error.to_string())?;
            if changed != 1 {
                return Err(
                    "messaging Direct interaction session init conflicts with stored bytes"
                        .to_string(),
                );
            }
        }
        transaction.commit().map_err(|error| error.to_string())
    }

    pub fn persist_mls_interaction_command(
        &self,
        input: &InteractionCommandCommit<'_>,
        session_state: &[u8],
        membership_epoch: i64,
        mls_epoch: i64,
        expected_authority_sequence: i64,
        expected_authority_hash: &[u8],
    ) -> Result<(), String> {
        if session_state.is_empty() || membership_epoch < 0 || mls_epoch < 0 {
            return Err("messaging MLS interaction state is incomplete".to_string());
        }
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        validate_expected_authority_head(
            &transaction,
            input.conversation_id,
            expected_authority_sequence,
            expected_authority_hash,
        )?;
        persist_interaction_command(&transaction, input)?;
        transaction
            .execute(
                "INSERT INTO messaging_mls_groups(
                    conversation_id, session_state, membership_epoch,
                    mls_epoch, updated_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(conversation_id) DO UPDATE SET
                    session_state=excluded.session_state,
                    membership_epoch=excluded.membership_epoch,
                    mls_epoch=excluded.mls_epoch,
                    updated_at_unix_ms=excluded.updated_at_unix_ms",
                params![
                    input.conversation_id,
                    session_state,
                    membership_epoch,
                    mls_epoch,
                    input.created_at_unix_ms
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction.commit().map_err(|error| error.to_string())
    }

    pub fn create_membership_intent(&self, intent: &PendingMembershipIntent) -> Result<(), String> {
        if intent.intent_id.trim().is_empty()
            || intent.conversation_id.trim().is_empty()
            || intent.action <= 0
            || intent.target_ptid.trim().is_empty()
            || intent.created_at_unix_ms <= 0
        {
            return Err("messaging logical membership intent is incomplete".to_string());
        }
        self.connection()?
            .execute(
                "INSERT INTO messaging_membership_intents(
                    intent_id, conversation_id, action, target_ptid,
                    target_device_id, role, state, command_id, created_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'pending_plan', '', ?7)",
                params![
                    intent.intent_id,
                    intent.conversation_id,
                    intent.action,
                    intent.target_ptid,
                    intent.target_device_id,
                    intent.role,
                    intent.created_at_unix_ms
                ],
            )
            .map(|_| ())
            .map_err(|error| error.to_string())
    }

    pub fn pending_membership_intents(&self) -> Result<Vec<PendingMembershipIntent>, String> {
        let connection = self.connection()?;
        let mut statement = connection
            .prepare(
                "SELECT intent_id, conversation_id, action, target_ptid,
                        target_device_id, role, created_at_unix_ms
                 FROM messaging_membership_intents
                 WHERE state IN ('pending_plan', 'superseded')
                 ORDER BY created_at_unix_ms, intent_id",
            )
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map([], |row| {
                Ok(PendingMembershipIntent {
                    intent_id: row.get(0)?,
                    conversation_id: row.get(1)?,
                    action: row.get(2)?,
                    target_ptid: row.get(3)?,
                    target_device_id: row.get(4)?,
                    role: row.get(5)?,
                    created_at_unix_ms: row.get(6)?,
                })
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        Ok(rows)
    }

    pub fn pending_mls_transition(
        &self,
        conversation_id: &str,
    ) -> Result<Option<PendingMlsTransitionState>, String> {
        self.connection()?
            .query_row(
                "SELECT transition_id, command_id, transition_state
                 FROM messaging_mls_pending_transitions
                 WHERE conversation_id = ?1",
                params![conversation_id],
                |row| {
                    Ok(PendingMlsTransitionState {
                        transition_id: row.get(0)?,
                        command_id: row.get(1)?,
                        state: row.get(2)?,
                    })
                },
            )
            .optional()
            .map_err(|error| error.to_string())
    }

    pub fn next_command(&self, now_unix_ms: i64) -> Result<Option<CommandOutboxEntry>, String> {
        self.connection()?
            .query_row(
                "SELECT command_id, command_bytes, attempt_count
                 FROM messaging_command_outbox
                 WHERE state IN ('pending', 'retry_wait')
                   AND next_attempt_at_unix_ms <= ?1
                 ORDER BY created_at_unix_ms ASC, command_id ASC
                 LIMIT 1",
                params![now_unix_ms],
                |row| {
                    Ok(CommandOutboxEntry {
                        command_id: row.get(0)?,
                        command_bytes: row.get(1)?,
                        attempt_count: row.get(2)?,
                    })
                },
            )
            .optional()
            .map_err(|error| error.to_string())
    }

    pub fn submitted_commands(&self) -> Result<Vec<SubmittedCommand>, String> {
        let connection = self.connection()?;
        let mut statement = connection
            .prepare(
                "SELECT o.command_id, o.conversation_id, o.command_bytes
                 FROM messaging_command_outbox o
                 JOIN messaging_local_commands l ON l.command_id = o.command_id
                 WHERE o.state = 'submitted'
                   AND l.state = 'submitted'
                   AND l.conversation_id = o.conversation_id
                   AND l.command_bytes = o.command_bytes
                 ORDER BY o.created_at_unix_ms ASC, o.command_id ASC
                 LIMIT 64",
            )
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map([], |row| {
                let command_bytes = row.get::<_, Vec<u8>>(2)?;
                Ok(SubmittedCommand {
                    command_id: row.get(0)?,
                    conversation_id: row.get(1)?,
                    command_sha256: Sha256::digest(&command_bytes).to_vec(),
                    command_bytes,
                })
            })
            .map_err(|error| error.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())
    }

    pub fn next_superseded_interaction_intent(
        &self,
    ) -> Result<Option<SupersededInteractionIntent>, String> {
        self.connection()?
            .query_row(
                "SELECT intent.intent_id, intent.command_id, intent.conversation_id,
                        intent.target_message_id, intent.interaction_kind,
                        intent.edited_text, command.command_bytes,
                        intent.created_at_unix_ms
                 FROM messaging_interaction_intents intent
                 JOIN messaging_local_commands command
                   ON command.command_id = intent.command_id
                 WHERE intent.state = 'superseded'
                   AND command.state = 'superseded'
                 ORDER BY intent.created_at_unix_ms ASC, intent.command_id ASC
                 LIMIT 1",
                [],
                |row| {
                    Ok(SupersededInteractionIntent {
                        intent_id: row.get(0)?,
                        command_id: row.get(1)?,
                        conversation_id: row.get(2)?,
                        target_message_id: row.get(3)?,
                        interaction_kind: row.get(4)?,
                        edited_text: row.get(5)?,
                        command_bytes: row.get(6)?,
                        created_at_unix_ms: row.get(7)?,
                    })
                },
            )
            .optional()
            .map_err(|error| error.to_string())
    }

    pub fn apply_command_reconciliations(
        &self,
        reconciliations: &[CommandReconciliation],
        retry_at_unix_ms: i64,
    ) -> Result<(), String> {
        if reconciliations.len() > COMMAND_RECONCILIATION_BATCH_LIMIT
            || (!reconciliations.is_empty() && retry_at_unix_ms <= 0)
        {
            return Err("messaging command reconciliation batch is invalid".to_string());
        }
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let mut identities = HashSet::with_capacity(reconciliations.len());
        for reconciliation in reconciliations {
            if reconciliation.command_id.trim().is_empty()
                || reconciliation.conversation_id.trim().is_empty()
                || reconciliation.command_bytes.is_empty()
                || reconciliation.command_sha256.len() != 32
                || Sha256::digest(&reconciliation.command_bytes).as_slice()
                    != reconciliation.command_sha256
                || !identities.insert((
                    reconciliation.conversation_id.as_str(),
                    reconciliation.command_id.as_str(),
                ))
                || matches!(
                    &reconciliation.disposition,
                    CommandReconciliationDisposition::Failed(code)
                        | CommandReconciliationDisposition::Superseded(code)
                        if code.trim().is_empty()
                )
            {
                return Err("messaging command reconciliation binding is invalid".to_string());
            }
            let state = load_command_transition_state(
                &transaction,
                &reconciliation.command_id,
                &reconciliation.command_bytes,
            )?;
            if state.conversation_id != reconciliation.conversation_id
                || state.local_state != "submitted"
                || state.outbox_state != "submitted"
            {
                return Err("messaging command reconciliation state mismatch".to_string());
            }
        }

        for reconciliation in reconciliations {
            match &reconciliation.disposition {
                CommandReconciliationDisposition::HomePending => {}
                CommandReconciliationDisposition::Accepted => {
                    apply_accepted_command_result(&transaction, &reconciliation.command_id)?;
                }
                CommandReconciliationDisposition::Failed(error_code) => {
                    apply_terminal_command_result(
                        &transaction,
                        &reconciliation.command_id,
                        error_code,
                        false,
                        false,
                    )?;
                }
                CommandReconciliationDisposition::Superseded(error_code) => {
                    apply_terminal_command_result(
                        &transaction,
                        &reconciliation.command_id,
                        error_code,
                        true,
                        false,
                    )?;
                }
                CommandReconciliationDisposition::NotFound => {
                    apply_not_found_command_result(
                        &transaction,
                        &reconciliation.command_id,
                        retry_at_unix_ms,
                    )?;
                }
            }
        }
        transaction.commit().map_err(|error| error.to_string())
    }

    pub fn command_status(
        &self,
        command_id: &str,
    ) -> Result<Option<CommandStatusProjection>, String> {
        if command_id.trim().is_empty() {
            return Err("messaging command status requires command ID".to_string());
        }
        self.connection()?
            .query_row(
                "SELECT command_id, conversation_id, state, last_error_code
                 FROM messaging_command_outbox
                 WHERE command_id = ?1",
                params![command_id],
                |row| {
                    Ok(CommandStatusProjection {
                        command_id: row.get(0)?,
                        conversation_id: row.get(1)?,
                        state: row.get(2)?,
                        last_error_code: row.get(3)?,
                    })
                },
            )
            .optional()
            .map_err(|error| error.to_string())
    }

    pub fn mls_transition_command_conversation(
        &self,
        command_id: &str,
    ) -> Result<Option<String>, String> {
        if command_id.trim().is_empty() {
            return Err("messaging MLS transition lookup requires command ID".to_string());
        }
        let command = self
            .connection()?
            .query_row(
                "SELECT command_bytes
                 FROM messaging_local_commands
                 WHERE command_id = ?1",
                params![command_id],
                |row| row.get::<_, Vec<u8>>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        let Some(command) = command else {
            return Ok(None);
        };
        let command = ChatCommand::decode(command.as_slice())
            .map_err(|error| format!("decode messaging command for MLS cleanup: {error}"))?;
        if matches!(
            command.payload,
            Some(chat_command::Payload::MembershipTransition(_))
        ) {
            return Ok(Some(command.conversation_id));
        }
        Ok(None)
    }

    pub fn next_delivery_receipt(&self) -> Result<Option<DeliveryReceiptOutboxEntry>, String> {
        self.connection()?
            .query_row(
                "SELECT receipt_id, receipt_bytes
                 FROM messaging_receipt_outbox
                 WHERE state = 'pending'
                   AND receipt_id LIKE 'device-consumed:%'
                 ORDER BY created_at_unix_ms ASC, receipt_id ASC
                 LIMIT 1",
                [],
                |row| {
                    Ok(DeliveryReceiptOutboxEntry {
                        receipt_id: row.get(0)?,
                        receipt_bytes: row.get(1)?,
                    })
                },
            )
            .optional()
            .map_err(|error| error.to_string())
    }

    pub fn mark_delivery_receipt_submitted(
        &self,
        receipt_id: &str,
        receipt_bytes: &[u8],
    ) -> Result<(), String> {
        let changed = self
            .connection()?
            .execute(
                "UPDATE messaging_receipt_outbox
                 SET state = 'submitted'
                 WHERE receipt_id = ?1
                   AND receipt_bytes = ?2
                   AND state = 'pending'",
                params![receipt_id, receipt_bytes],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("messaging delivery receipt transition mismatch".to_string());
        }
        Ok(())
    }

    /// Terminal transition for a receipt the Station rejected with a
    /// permanent verdict (malformed/unknown/conflict). The row is retained
    /// for audit but leaves the pending queue so it can never block the
    /// FIFO outbox head again.
    pub fn mark_delivery_receipt_rejected(
        &self,
        receipt_id: &str,
        receipt_bytes: &[u8],
        error_code: &str,
    ) -> Result<(), String> {
        let now_unix_ms = i64::try_from(
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|duration| duration.as_millis())
                .unwrap_or(0),
        )
        .unwrap_or(0);
        let changed = self
            .connection()?
            .execute(
                "UPDATE messaging_receipt_outbox
                 SET state = 'rejected',
                     last_error_code = ?3,
                     updated_at_unix_ms = ?4
                 WHERE receipt_id = ?1
                   AND receipt_bytes = ?2
                   AND state = 'pending'",
                params![receipt_id, receipt_bytes, error_code, now_unix_ms],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("messaging delivery receipt transition mismatch".to_string());
        }
        Ok(())
    }

    pub fn mark_command_submitted(
        &self,
        command_id: &str,
        command_bytes: &[u8],
        expected_attempt_count: u32,
    ) -> Result<(), String> {
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let state = load_command_transition_state(&transaction, command_id, command_bytes)?;
        if state.local_state == "committed" && state.outbox_state == "committed" {
            return Ok(());
        }
        if state.attempt_count != expected_attempt_count
            || !matches!(state.local_state.as_str(), "prepared" | "submitted")
            || !matches!(
                state.outbox_state.as_str(),
                "pending" | "retry_wait" | "submitted"
            )
        {
            return Err("messaging command submission transition mismatch".to_string());
        }
        let local_changed = transaction
            .execute(
                "UPDATE messaging_local_commands
                 SET state = 'submitted'
                 WHERE command_id = ?1 AND state IN ('prepared', 'submitted')",
                params![command_id],
            )
            .map_err(|error| error.to_string())?;
        let outbox_changed = transaction
            .execute(
                "UPDATE messaging_command_outbox
                 SET state = 'submitted', last_error_code = ''
                 WHERE command_id = ?1
                   AND attempt_count = ?2
                   AND state IN ('pending', 'retry_wait', 'submitted')",
                params![command_id, i64::from(expected_attempt_count)],
            )
            .map_err(|error| error.to_string())?;
        let attempt_changed = transaction
            .execute(
                "UPDATE messaging_command_attempts SET state = 'submitted'
                 WHERE command_id = ?1
                   AND state IN ('prepared', 'retry_wait', 'submitted')",
                params![command_id],
            )
            .map_err(|error| error.to_string())?;
        let pending_changed = transaction
            .execute(
                "UPDATE messaging_pending_messages AS p SET state = 'submitted'
                 WHERE EXISTS (
                    SELECT 1 FROM messaging_command_attempts a
                    WHERE a.command_id = ?1
                      AND a.conversation_id = p.conversation_id
                      AND a.message_id = p.message_id
                 )",
                params![command_id],
            )
            .map_err(|error| error.to_string())?;
        let interaction_changed = transaction
            .execute(
                "UPDATE messaging_interaction_intents SET state = 'submitted'
                 WHERE command_id = ?1 AND state IN ('prepared', 'retry_wait', 'submitted')",
                params![command_id],
            )
            .map_err(|error| error.to_string())?;
        let non_message_changed =
            transition_non_message_intents(&transaction, command_id, "submitted")?;
        if local_changed != 1
            || outbox_changed != 1
            || attempt_changed != 1
            || !pending_owner_transition_is_valid(
                &transaction,
                command_id,
                pending_changed,
                interaction_changed,
                non_message_changed,
            )?
        {
            return Err("messaging command submission was not fenced".to_string());
        }
        transaction.commit().map_err(|error| error.to_string())
    }

    pub fn mark_command_retry(
        &self,
        command_id: &str,
        command_bytes: &[u8],
        expected_attempt_count: u32,
        next_attempt_at_unix_ms: i64,
        error_code: &str,
    ) -> Result<(), String> {
        if next_attempt_at_unix_ms <= 0 || error_code.trim().is_empty() {
            return Err("messaging command retry metadata is incomplete".to_string());
        }
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let state = load_command_transition_state(&transaction, command_id, command_bytes)?;
        if state.attempt_count != expected_attempt_count
            || !matches!(state.local_state.as_str(), "prepared" | "submitted")
            || !matches!(state.outbox_state.as_str(), "pending" | "retry_wait")
        {
            return Err("messaging command retry transition mismatch".to_string());
        }
        let changed = transaction
            .execute(
                "UPDATE messaging_command_outbox
                 SET state = 'retry_wait',
                     attempt_count = attempt_count + 1,
                     next_attempt_at_unix_ms = ?2,
                     last_error_code = ?3
                 WHERE command_id = ?1
                   AND attempt_count = ?4
                   AND state IN ('pending', 'retry_wait')",
                params![
                    command_id,
                    next_attempt_at_unix_ms,
                    error_code,
                    i64::from(expected_attempt_count)
                ],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("messaging command retry was not fenced".to_string());
        }
        let attempt_changed = transaction
            .execute(
                "UPDATE messaging_command_attempts SET state = 'retry_wait'
                 WHERE command_id = ?1 AND state IN ('prepared', 'retry_wait')",
                params![command_id],
            )
            .map_err(|error| error.to_string())?;
        let pending_changed = transaction
            .execute(
                "UPDATE messaging_pending_messages AS p SET state = 'retry_wait'
                 WHERE EXISTS (
                    SELECT 1 FROM messaging_command_attempts a
                    WHERE a.command_id = ?1
                      AND a.conversation_id = p.conversation_id
                      AND a.message_id = p.message_id
                 )",
                params![command_id],
            )
            .map_err(|error| error.to_string())?;
        let interaction_changed = transaction
            .execute(
                "UPDATE messaging_interaction_intents SET state = 'retry_wait'
                 WHERE command_id = ?1 AND state IN ('prepared', 'retry_wait')",
                params![command_id],
            )
            .map_err(|error| error.to_string())?;
        let non_message_changed =
            transition_non_message_intents(&transaction, command_id, "retry_wait")?;
        if attempt_changed != 1
            || !pending_owner_transition_is_valid(
                &transaction,
                command_id,
                pending_changed,
                interaction_changed,
                non_message_changed,
            )?
        {
            return Err("messaging command retry projection was not fenced".to_string());
        }
        transaction.commit().map_err(|error| error.to_string())
    }

    pub fn mark_command_failed(
        &self,
        command_id: &str,
        command_bytes: &[u8],
        expected_attempt_count: u32,
        error_code: &str,
    ) -> Result<(), String> {
        if error_code.trim().is_empty() {
            return Err("messaging command failure code is required".to_string());
        }
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let state = load_command_transition_state(&transaction, command_id, command_bytes)?;
        if state.attempt_count != expected_attempt_count
            || !matches!(state.local_state.as_str(), "prepared" | "submitted")
            || !matches!(state.outbox_state.as_str(), "pending" | "retry_wait")
        {
            return Err("messaging command failure transition mismatch".to_string());
        }
        let local_changed = transaction
            .execute(
                "UPDATE messaging_local_commands SET state = 'failed'
                 WHERE command_id = ?1 AND state IN ('prepared', 'submitted')",
                params![command_id],
            )
            .map_err(|error| error.to_string())?;
        let outbox_changed = transaction
            .execute(
                "UPDATE messaging_command_outbox
                 SET state = 'failed', last_error_code = ?2
                 WHERE command_id = ?1
                   AND attempt_count = ?3
                   AND state IN ('pending', 'retry_wait')",
                params![command_id, error_code, i64::from(expected_attempt_count)],
            )
            .map_err(|error| error.to_string())?;
        let attempt_changed = transaction
            .execute(
                "UPDATE messaging_command_attempts SET state = 'failed'
                 WHERE command_id = ?1 AND state IN ('prepared', 'retry_wait')",
                params![command_id],
            )
            .map_err(|error| error.to_string())?;
        let pending_changed = transaction
            .execute(
                "UPDATE messaging_pending_messages AS p SET state = 'failed'
                 WHERE EXISTS (
                    SELECT 1 FROM messaging_command_attempts a
                    WHERE a.command_id = ?1
                      AND a.conversation_id = p.conversation_id
                      AND a.message_id = p.message_id
                 )",
                params![command_id],
            )
            .map_err(|error| error.to_string())?;
        let interaction_changed = transaction
            .execute(
                "UPDATE messaging_interaction_intents SET state = 'failed'
                 WHERE command_id = ?1 AND state IN ('prepared', 'retry_wait')",
                params![command_id],
            )
            .map_err(|error| error.to_string())?;
        let membership_intent_changed = transaction
            .execute(
                "UPDATE messaging_membership_intents
                 SET state = 'failed'
                 WHERE command_id = ?1 AND state = 'prepared'",
                params![command_id],
            )
            .map_err(|error| error.to_string())?;
        let pending_transition_deleted = transaction
            .execute(
                "DELETE FROM messaging_mls_pending_transitions
                 WHERE command_id = ?1",
                params![command_id],
            )
            .map_err(|error| error.to_string())?;
        let non_message_changed =
            transition_non_message_intents(&transaction, command_id, "failed")?;
        if local_changed != 1
            || outbox_changed != 1
            || attempt_changed != 1
            || !(pending_owner_transition_is_valid(
                &transaction,
                command_id,
                pending_changed,
                interaction_changed,
                non_message_changed,
            )? || (pending_transition_deleted == 1 && membership_intent_changed <= 1))
        {
            return Err("messaging command failure was not fenced".to_string());
        }
        transaction.commit().map_err(|error| error.to_string())
    }

    pub fn mark_command_superseded(
        &self,
        command_id: &str,
        command_bytes: &[u8],
        expected_attempt_count: u32,
    ) -> Result<(), String> {
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let state = load_command_transition_state(&transaction, command_id, command_bytes)?;
        if state.attempt_count != expected_attempt_count
            || !matches!(state.local_state.as_str(), "prepared" | "submitted")
            || !matches!(state.outbox_state.as_str(), "pending" | "retry_wait")
        {
            return Err("messaging command supersede transition mismatch".to_string());
        }
        let local_changed = transaction
            .execute(
                "UPDATE messaging_local_commands SET state = 'superseded'
                 WHERE command_id = ?1 AND state IN ('prepared', 'submitted')",
                params![command_id],
            )
            .map_err(|error| error.to_string())?;
        let outbox_changed = transaction
            .execute(
                "UPDATE messaging_command_outbox
                 SET state = 'superseded', last_error_code = 'stale_delivery_plan'
                 WHERE command_id = ?1
                   AND attempt_count = ?2
                   AND state IN ('pending', 'retry_wait')",
                params![command_id, i64::from(expected_attempt_count)],
            )
            .map_err(|error| error.to_string())?;
        let attempt_changed = transaction
            .execute(
                "UPDATE messaging_command_attempts SET state = 'superseded'
                 WHERE command_id = ?1 AND state IN ('prepared', 'retry_wait')",
                params![command_id],
            )
            .map_err(|error| error.to_string())?;
        let pending_changed = transaction
            .execute(
                "UPDATE messaging_pending_messages AS p
                 SET state = 'draft', last_error_code = 'stale_delivery_plan'
                 WHERE EXISTS (
                    SELECT 1 FROM messaging_command_attempts a
                    WHERE a.command_id = ?1
                      AND a.conversation_id = p.conversation_id
                      AND a.message_id = p.message_id
                 )",
                params![command_id],
            )
            .map_err(|error| error.to_string())?;
        let membership_intent_changed = transaction
            .execute(
                "UPDATE messaging_membership_intents
                 SET state = 'superseded', command_id = ''
                 WHERE command_id = ?1 AND state = 'prepared'",
                params![command_id],
            )
            .map_err(|error| error.to_string())?;
        let interaction_changed = transaction
            .execute(
                "UPDATE messaging_interaction_intents SET state = 'superseded'
                 WHERE command_id = ?1 AND state IN ('prepared', 'retry_wait')",
                params![command_id],
            )
            .map_err(|error| error.to_string())?;
        let pending_transition_deleted = transaction
            .execute(
                "DELETE FROM messaging_mls_pending_transitions
                 WHERE command_id = ?1",
                params![command_id],
            )
            .map_err(|error| error.to_string())?;
        let non_message_changed =
            transition_non_message_intents(&transaction, command_id, "superseded")?;
        if local_changed != 1
            || outbox_changed != 1
            || attempt_changed != 1
            || !(pending_owner_transition_is_valid(
                &transaction,
                command_id,
                pending_changed,
                interaction_changed,
                non_message_changed,
            )? || (pending_transition_deleted == 1 && membership_intent_changed <= 1))
        {
            return Err("messaging command supersede was not fenced".to_string());
        }
        transaction.commit().map_err(|error| error.to_string())
    }

    pub fn persist_claimed_item(
        &self,
        item_id: &str,
        event_id: &str,
        conversation_id: &str,
        lane_sequence: i64,
        consumer_epoch: u64,
        payload_sha256: &[u8],
        payload: &[u8],
        claimed_at_unix_ms: i64,
    ) -> Result<(), String> {
        if item_id.trim().is_empty()
            || event_id.trim().is_empty()
            || conversation_id.trim().is_empty()
            || lane_sequence <= 0
            || consumer_epoch == 0
            || payload_sha256.len() != 32
            || payload.is_empty()
        {
            return Err("messaging claimed item is incomplete".to_string());
        }
        let changed = self
            .connection()?
            .execute(
                "INSERT INTO messaging_inbox_items(
                    item_id, event_id, conversation_id, lane_sequence,
                    consumer_epoch, payload_sha256, payload, state, claimed_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'claimed', ?8)
                 ON CONFLICT(item_id) DO UPDATE SET
                    consumer_epoch=excluded.consumer_epoch,
                    state=CASE
                        WHEN messaging_inbox_items.state = 'consumed' THEN 'consumed'
                        ELSE 'claimed'
                    END,
                    claimed_at_unix_ms=excluded.claimed_at_unix_ms
                 WHERE messaging_inbox_items.event_id = excluded.event_id
                   AND messaging_inbox_items.conversation_id = excluded.conversation_id
                   AND messaging_inbox_items.lane_sequence = excluded.lane_sequence
                   AND messaging_inbox_items.payload_sha256 = excluded.payload_sha256",
                params![
                    item_id,
                    event_id,
                    conversation_id,
                    lane_sequence,
                    i64::try_from(consumer_epoch).map_err(|_| "consumer epoch exceeds i64")?,
                    payload_sha256,
                    payload,
                    claimed_at_unix_ms
                ],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("messaging inbox replay payload hash mismatch".to_string());
        }
        Ok(())
    }

    pub fn consumption_marker_matches(
        &self,
        item_id: &str,
        payload_sha256: &[u8],
    ) -> Result<bool, String> {
        if item_id.trim().is_empty() || payload_sha256.len() != 32 {
            return Err("messaging consumption lookup is incomplete".to_string());
        }
        let existing = self
            .connection()?
            .query_row(
                "SELECT payload_sha256 FROM messaging_consumption_markers WHERE item_id = ?1",
                params![item_id],
                |row| row.get::<_, Vec<u8>>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        match existing {
            Some(existing) if existing == payload_sha256 => Ok(true),
            Some(_) => Err("messaging consumption marker payload hash mismatch".to_string()),
            None => Ok(false),
        }
    }

    pub fn command_bytes(
        &self,
        conversation_id: &str,
        command_id: &str,
    ) -> Result<Vec<u8>, String> {
        if conversation_id.trim().is_empty() || command_id.trim().is_empty() {
            return Err("messaging command lookup identity is incomplete".to_string());
        }
        self.connection()?
            .query_row(
                "SELECT command_bytes
                 FROM messaging_local_commands
                 WHERE conversation_id = ?1 AND command_id = ?2",
                params![conversation_id, command_id],
                |row| row.get::<_, Vec<u8>>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "messaging command result has no local command".to_string())
    }

    pub fn save_direct_session(&self, session: &DirectSession) -> Result<(), String> {
        let connection = self.connection()?;
        upsert_direct_session(&connection, session)
    }

    pub fn load_direct_session(&self, session_id: &str) -> Result<Option<DirectSession>, String> {
        let connection = self.connection()?;
        load_direct_session(&connection, session_id)
    }

    pub fn load_direct_session_bootstrap(
        &self,
        session_id: &str,
    ) -> Result<Option<Vec<u8>>, String> {
        self.connection()?
            .query_row(
                "SELECT init_bytes FROM direct_session_bootstraps WHERE session_id = ?1",
                params![session_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|error| error.to_string())
    }

    pub fn load_direct_sessions_for_peers(
        &self,
        conversation_id: &str,
        peers: &[CryptoEndpoint],
    ) -> Result<Vec<DirectSession>, String> {
        if conversation_id.trim().is_empty() || peers.is_empty() {
            return Err("messaging Direct peer resolution is incomplete".to_string());
        }
        let connection = self.connection()?;
        let mut sessions = Vec::with_capacity(peers.len());
        let mut seen = HashSet::with_capacity(peers.len());
        for peer in peers {
            peer.validate().map_err(|error| error.to_string())?;
            if !seen.insert((peer.ptid.as_str(), peer.device_id.as_str())) {
                return Err("messaging Direct peer resolution contains duplicates".to_string());
            }
            let session_id = connection
                .query_row(
                    "SELECT session_id FROM direct_sessions
                     WHERE conversation_id = ?1
                       AND peer_ptid = ?2
                       AND peer_device_id = ?3
                       AND established = 1
                     ORDER BY generation DESC
                     LIMIT 1",
                    params![conversation_id, peer.ptid, peer.device_id],
                    |row| row.get::<_, String>(0),
                )
                .optional()
                .map_err(|error| error.to_string())?
                .ok_or_else(|| {
                    format!(
                        "messaging Direct session unavailable for endpoint ({}, {})",
                        peer.ptid, peer.device_id
                    )
                })?;
            sessions.push(
                load_direct_session(&connection, &session_id)?
                    .ok_or_else(|| "messaging Direct session disappeared".to_string())?,
            );
        }
        Ok(sessions)
    }

    pub fn has_established_direct_session(
        &self,
        conversation_id: &str,
        peer: &CryptoEndpoint,
    ) -> Result<bool, String> {
        if conversation_id.trim().is_empty() {
            return Err("messaging Direct conversation ID is required".to_string());
        }
        peer.validate().map_err(|error| error.to_string())?;
        self.connection()?
            .query_row(
                "SELECT EXISTS(
                    SELECT 1 FROM direct_sessions
                    WHERE conversation_id = ?1
                      AND peer_ptid = ?2
                      AND peer_device_id = ?3
                      AND established = 1
                 )",
                params![conversation_id, peer.ptid, peer.device_id],
                |row| row.get::<_, bool>(0),
            )
            .map_err(|error| error.to_string())
    }

    pub fn next_direct_session_generation(
        &self,
        conversation_id: &str,
        peer: &CryptoEndpoint,
    ) -> Result<u64, String> {
        if conversation_id.trim().is_empty() {
            return Err("messaging Direct conversation ID is required".to_string());
        }
        peer.validate().map_err(|error| error.to_string())?;
        let generation = self
            .connection()?
            .query_row(
                "SELECT COALESCE(MAX(generation), 0) + 1 FROM direct_sessions
             WHERE conversation_id = ?1
               AND peer_ptid = ?2
               AND peer_device_id = ?3",
                params![conversation_id, peer.ptid, peer.device_id],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|error| error.to_string())?;
        u64::try_from(generation)
            .map_err(|_| "messaging Direct session generation is invalid".to_string())
    }

    pub fn load_direct_skipped_keys(
        &self,
        session_id: &str,
    ) -> Result<Vec<DrSkippedMessageKey>, String> {
        if session_id.trim().is_empty() {
            return Err("messaging direct session ID is required".to_string());
        }
        let connection = self.connection()?;
        let mut statement = connection
            .prepare(
                "SELECT peer_ratchet_public_key, counter, message_key
                 FROM direct_skipped_message_keys
                 WHERE session_id = ?1
                 ORDER BY counter ASC, peer_ratchet_public_key ASC",
            )
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map(params![session_id], |row| {
                Ok((
                    row.get::<_, Vec<u8>>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, Vec<u8>>(2)?,
                ))
            })
            .map_err(|error| error.to_string())?;
        rows.map(|row| {
            let (peer_public, counter, message_key) = row.map_err(|error| error.to_string())?;
            Ok(DrSkippedMessageKey {
                session_id: session_id.to_string(),
                peer_pub: fixed_key("peer ratchet public key", peer_public)?,
                counter: u32::try_from(counter).map_err(|_| "invalid skipped key counter")?,
                message_key: fixed_key("skipped message key", message_key)?,
            })
        })
        .collect()
    }

    pub fn lane_checkpoint(&self) -> Result<(i64, u64), String> {
        let checkpoint = self
            .connection()?
            .query_row(
                "SELECT lane_sequence, consumer_epoch FROM messaging_lane_cursor WHERE id = 1",
                [],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        checkpoint
            .map(|(sequence, epoch)| {
                Ok((
                    sequence,
                    u64::try_from(epoch).map_err(|_| "invalid persisted consumer epoch")?,
                ))
            })
            .unwrap_or(Ok((0, 0)))
    }

    pub fn authority_head(&self, conversation_id: &str) -> Result<(i64, Vec<u8>), String> {
        if conversation_id.trim().is_empty() {
            return Err("messaging authority conversation ID is required".to_string());
        }
        self.connection()?
            .query_row(
                "SELECT event_sequence, event_hash
                 FROM messaging_authority_heads
                 WHERE conversation_id = ?1",
                params![conversation_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(|error| error.to_string())
            .map(|value| value.unwrap_or((0, Vec::new())))
    }

    pub fn bootstrap_direct_authority_head(
        &self,
        checkpoint: &DirectAuthorityCheckpoint<'_>,
    ) -> Result<bool, String> {
        let projection = checkpoint.projection;
        validate_conversation_projection(projection, &projection.conversation_id)?;
        if projection.kind != ConversationKind::Direct as i32
            || projection.membership_epoch != 1
            || projection.mls_epoch != 0
            || checkpoint.event_sequence <= 0
            || checkpoint.event_hash.len() != 32
            || checkpoint.observed_at_unix_ms <= 0
        {
            return Err("messaging Direct authority checkpoint is invalid".to_string());
        }

        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let existing_head = transaction
            .query_row(
                "SELECT event_sequence, event_hash
                 FROM messaging_authority_heads
                 WHERE conversation_id = ?1",
                params![projection.conversation_id],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, Vec<u8>>(1)?)),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        if existing_head.as_ref().is_some_and(|(sequence, hash)| {
            *sequence != checkpoint.event_sequence || hash != checkpoint.event_hash
        }) {
            return Err(
                "messaging Direct authority checkpoint conflicts with local head".to_string(),
            );
        }

        let persisted_projection = transaction
            .query_row(
                "SELECT authority_station_id, federation_id, kind, name,
                        description, avatar_object_id, owner_ptid,
                        membership_epoch, mls_epoch, active
                 FROM messaging_conversations
                 WHERE conversation_id = ?1",
                params![projection.conversation_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, i32>(2)?,
                        row.get::<_, String>(3)?,
                        row.get::<_, String>(4)?,
                        row.get::<_, String>(5)?,
                        row.get::<_, String>(6)?,
                        row.get::<_, i64>(7)?,
                        row.get::<_, i64>(8)?,
                        row.get::<_, bool>(9)?,
                    ))
                },
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| {
                "messaging Direct authority checkpoint requires a local projection".to_string()
            })?;
        if persisted_projection
            != (
                projection.authority_station_id.clone(),
                projection.federation_id.clone(),
                projection.kind,
                projection.name.clone(),
                projection.description.clone(),
                projection.avatar_object_id.clone(),
                projection.owner_ptid.clone(),
                projection.membership_epoch,
                projection.mls_epoch,
                projection.active,
            )
        {
            return Err("messaging Direct authority checkpoint projection mismatch".to_string());
        }

        let persisted_members = {
            let mut statement = transaction
                .prepare(
                    "SELECT ptid, role, home_station_peer_id, muted,
                            muted_until_unix_ms
                     FROM messaging_conversation_members
                     WHERE conversation_id = ?1 AND active = 1
                     ORDER BY ptid ASC",
                )
                .map_err(|error| error.to_string())?;
            let rows = statement
                .query_map(params![projection.conversation_id], |row| {
                    Ok(ConversationMemberProjection {
                        ptid: row.get(0)?,
                        role: row.get(1)?,
                        home_station_peer_id: row.get(2)?,
                        muted: row.get(3)?,
                        muted_until_unix_ms: row.get(4)?,
                    })
                })
                .map_err(|error| error.to_string())?
                .collect::<Result<Vec<_>, _>>();
            rows.map_err(|error| error.to_string())?
        };
        if persisted_members != projection.members {
            return Err(
                "messaging Direct authority checkpoint member projection mismatch".to_string(),
            );
        }
        if existing_head.is_some() {
            return Ok(false);
        }

        let committed_state_count = transaction
            .query_row(
                "SELECT
                    (SELECT COUNT(*) FROM messaging_message_projections
                     WHERE conversation_id = ?1)
                  + (SELECT COUNT(*) FROM messaging_consumption_markers
                     WHERE conversation_id = ?1)
                  + (SELECT COUNT(*) FROM messaging_local_commands
                     WHERE conversation_id = ?1)
                  + (SELECT COUNT(*) FROM direct_sessions
                     WHERE conversation_id = ?1)",
                params![projection.conversation_id],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|error| error.to_string())?;
        if committed_state_count != 0 {
            return Err(
                "messaging Direct authority checkpoint requires empty committed state".to_string(),
            );
        }

        let inserted = transaction
            .execute(
                "INSERT INTO messaging_authority_heads(
                    conversation_id, event_sequence, event_hash, updated_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4)",
                params![
                    projection.conversation_id,
                    checkpoint.event_sequence,
                    checkpoint.event_hash,
                    checkpoint.observed_at_unix_ms,
                ],
            )
            .map_err(|error| error.to_string())?;
        if inserted != 1 {
            return Err("messaging Direct authority checkpoint was not persisted".to_string());
        }
        transaction.commit().map_err(|error| error.to_string())?;
        Ok(true)
    }

    pub fn message_projection(
        &self,
        conversation_id: &str,
        message_id: &str,
    ) -> Result<Option<(MessageProjection, String)>, String> {
        if conversation_id.trim().is_empty() || message_id.trim().is_empty() {
            return Err("messaging projection identity is required".to_string());
        }
        let connection = self.connection()?;
        let projection = connection
            .query_row(
                "SELECT event_id, event_sequence, sender_ptid, sender_device_id,
                        plaintext, delivery_state, committed_at_unix_ms,
                        reply_to_message_id, thread_root_message_id,
                        edited_text, edited_at_unix_ms, retracted,
                        COALESCE(mentions_json, '')
                 FROM messaging_message_projections
                 WHERE conversation_id = ?1 AND message_id = ?2",
                params![conversation_id, message_id],
                |row| {
                    let delivery_state = row.get::<_, String>(5)?;
                    let mentions_json: String = row.get::<_, String>(12).unwrap_or_default();
                    Ok((
                        MessageProjection {
                            conversation_id: conversation_id.to_string(),
                            event_id: row.get(0)?,
                            event_sequence: row.get(1)?,
                            message_id: message_id.to_string(),
                            sender_ptid: row.get(2)?,
                            sender_device_id: row.get(3)?,
                            plaintext: row.get(4)?,
                            attachments: Vec::new(),
                            committed_at_unix_ms: row.get(6)?,
                            reply_to_message_id: row.get(7)?,
                            thread_root_message_id: row.get(8)?,
                            edited_text: row.get(9)?,
                            edited_at_unix_ms: row.get(10)?,
                            retracted: row.get::<_, i64>(11).unwrap_or(0) != 0,
                            mentions: super::private_content::decode_mentions_json(&mentions_json),
                        },
                        delivery_state,
                    ))
                },
            )
            .optional()
            .map_err(|error| error.to_string())?;
        let Some((mut projection, delivery_state)) = projection else {
            return Ok(None);
        };
        let mut statement = connection
            .prepare(
                "SELECT attachment_id, filename, mime_type, plaintext_size,
                        plaintext_sha256, object_key, base_nonce, content_kind,
                        duration_ms, descriptor_bytes
                 FROM messaging_attachment_projections
                 WHERE message_id = ?1
                 ORDER BY attachment_id",
            )
            .map_err(|error| error.to_string())?;
        projection.attachments = statement
            .query_map(params![message_id], |row| {
                let descriptor_bytes = row.get::<_, Vec<u8>>(9)?;
                let object = crate::model::chat::EncryptedObjectDescriptor::decode(
                    descriptor_bytes.as_slice(),
                )
                .map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(
                        descriptor_bytes.len(),
                        rusqlite::types::Type::Blob,
                        Box::new(error),
                    )
                })?;
                Ok(AttachmentPlaintextMetadata {
                    attachment_id: row.get(0)?,
                    filename: row.get(1)?,
                    mime_type: row.get(2)?,
                    plaintext_size: row.get::<_, i64>(3)?.try_into().map_err(|error| {
                        rusqlite::Error::FromSqlConversionFailure(
                            8,
                            rusqlite::types::Type::Integer,
                            Box::new(error),
                        )
                    })?,
                    plaintext_sha256: row.get(4)?,
                    object_key: row.get(5)?,
                    base_nonce: row.get(6)?,
                    object: Some(object),
                    content_kind: row.get(7)?,
                    duration_ms: row.get::<_, i64>(8)?.try_into().map_err(|error| {
                        rusqlite::Error::FromSqlConversionFailure(
                            8,
                            rusqlite::types::Type::Integer,
                            Box::new(error),
                        )
                    })?,
                    voice_note: None,
                })
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        Ok(Some((projection, delivery_state)))
    }

    #[cfg(test)]
    pub(crate) fn insert_test_message_projection(
        &self,
        conversation_id: &str,
        message_id: &str,
        delivery_state: &str,
    ) -> Result<(), String> {
        self.connection()?
            .execute(
                "INSERT INTO messaging_message_projections(
                    conversation_id, event_id, event_sequence, message_id,
                    sender_ptid, sender_device_id, plaintext,
                    delivery_state, committed_at_unix_ms
                 ) VALUES (?1, ?2, 1, ?3, 'ptid:alice', 'alice-device', 'hello', ?4, 100)",
                params![
                    conversation_id,
                    format!("event:{message_id}"),
                    message_id,
                    delivery_state
                ],
            )
            .map_err(|error| error.to_string())?;
        Ok(())
    }

    pub fn commit_delivery_receipt(
        &self,
        input: &DeliveryReceiptReceiveCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
        let target_rank = match input.delivery_state {
            "delivered" => 1,
            "read" => 2,
            _ => return Err("messaging delivery state is invalid".to_string()),
        };
        if input.item_id.trim().is_empty()
            || input.message_id.trim().is_empty()
            || input.conversation_id.trim().is_empty()
            || input.consumer_ptid.trim().is_empty()
            || input.consumer_device_id.trim().is_empty()
            || input.lane_sequence <= 0
            || input.consumer_epoch == 0
            || input.payload_sha256.len() != 32
            || input.consumed_at_unix_ms <= 0
        {
            return Err("messaging delivery receipt commit is incomplete".to_string());
        }

        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let existing_hash = transaction
            .query_row(
                "SELECT payload_sha256 FROM messaging_consumption_markers WHERE item_id = ?1",
                params![input.item_id],
                |row| row.get::<_, Vec<u8>>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        if let Some(existing_hash) = existing_hash {
            if existing_hash == input.payload_sha256 {
                return Ok(ReceiveCommitResult::AlreadyCommitted);
            }
            return Err("messaging consumption marker payload hash mismatch".to_string());
        }

        let claimed = transaction
            .query_row(
                "SELECT event_id, conversation_id, lane_sequence, consumer_epoch, payload_sha256
                 FROM messaging_inbox_items WHERE item_id = ?1 AND state = 'claimed'",
                params![input.item_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, i64>(2)?,
                        row.get::<_, i64>(3)?,
                        row.get::<_, Vec<u8>>(4)?,
                    ))
                },
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "messaging claimed inbox item is unavailable".to_string())?;
        if claimed.0 != input.message_id
            || claimed.1 != input.conversation_id
            || claimed.2 != input.lane_sequence
            || claimed.3
                != i64::try_from(input.consumer_epoch).map_err(|_| "consumer epoch exceeds i64")?
            || claimed.4 != input.payload_sha256
        {
            return Err("messaging claimed inbox item binding mismatch".to_string());
        }

        let cursor = transaction
            .query_row(
                "SELECT lane_sequence, consumer_epoch FROM messaging_lane_cursor WHERE id = 1",
                [],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        let expected_sequence = cursor.map(|value| value.0 + 1).unwrap_or(1);
        if input.lane_sequence != expected_sequence
            || cursor
                .map(|value| i64::try_from(input.consumer_epoch).unwrap_or(i64::MAX) < value.1)
                .unwrap_or(false)
        {
            return Err("messaging receive is not the next fenced lane item".to_string());
        }

        let changed = transaction
            .execute(
                "UPDATE messaging_message_projections
                 SET delivery_state = ?1
                 WHERE conversation_id = ?2
                   AND message_id = ?3
                   AND CASE delivery_state
                         WHEN 'read' THEN 2
                         WHEN 'delivered' THEN 1
                         ELSE 0
                       END < ?4",
                params![
                    input.delivery_state,
                    input.conversation_id,
                    input.message_id,
                    target_rank
                ],
            )
            .map_err(|error| error.to_string())?;
        if changed == 0 {
            let exists = transaction
                .query_row(
                    "SELECT 1
                     FROM messaging_message_projections
                     WHERE conversation_id = ?1 AND message_id = ?2",
                    params![input.conversation_id, input.message_id],
                    |_| Ok(()),
                )
                .optional()
                .map_err(|error| error.to_string())?
                .is_some();
            if !exists {
                return Err("messaging delivery receipt references an unknown message".to_string());
            }
        }

        transaction
            .execute(
                "INSERT INTO messaging_consumption_markers(
                    item_id, event_id, conversation_id, payload_sha256, consumed_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    input.item_id,
                    input.message_id,
                    input.conversation_id,
                    input.payload_sha256,
                    input.consumed_at_unix_ms
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO messaging_lane_cursor(id, lane_sequence, consumer_epoch, updated_at_unix_ms)
                 VALUES (1, ?1, ?2, ?3)
                 ON CONFLICT(id) DO UPDATE SET
                    lane_sequence=excluded.lane_sequence,
                    consumer_epoch=excluded.consumer_epoch,
                    updated_at_unix_ms=excluded.updated_at_unix_ms",
                params![
                    input.lane_sequence,
                    i64::try_from(input.consumer_epoch).map_err(|_| "consumer epoch exceeds i64")?,
                    input.consumed_at_unix_ms
                ],
            )
            .map_err(|error| error.to_string())?;
        let consumed = transaction
            .execute(
                "UPDATE messaging_inbox_items SET state = 'consumed'
                 WHERE item_id = ?1 AND state = 'claimed'",
                params![input.item_id],
            )
            .map_err(|error| error.to_string())?;
        if consumed != 1 {
            return Err("messaging delivery receipt inbox transition mismatch".to_string());
        }
        // MP-D34: project the per-device delivered fact for the originator
        // x/N verdict. The consumer endpoint comes from the validated
        // inbound MessageReceipt and is never the local endpoint (rejected at
        // decode time); a duplicate receipt is an idempotent no-op.
        transaction
            .execute(
                "INSERT OR IGNORE INTO messaging_message_delivery_devices(
                    conversation_id, message_id, consumer_ptid,
                    consumer_device_id, delivered_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    input.conversation_id,
                    input.message_id,
                    input.consumer_ptid,
                    input.consumer_device_id,
                    input.consumed_at_unix_ms
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction.commit().map_err(|error| error.to_string())?;
        Ok(ReceiveCommitResult::Committed)
    }

    pub fn commit_command_result(
        &self,
        input: &CommandResultReceiveCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
        if input.item_id.trim().is_empty()
            || input.event_id.trim().is_empty()
            || input.conversation_id.trim().is_empty()
            || input.command_id.trim().is_empty()
            || input.lane_sequence <= 0
            || input.consumer_epoch == 0
            || input.payload_sha256.len() != 32
            || input.consumed_at_unix_ms <= 0
            || match &input.disposition {
                CommandResultDisposition::Accepted => false,
                CommandResultDisposition::Failed(error_code)
                | CommandResultDisposition::Superseded(error_code) => error_code.trim().is_empty(),
            }
        {
            return Err("messaging command result commit is incomplete".to_string());
        }

        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let existing_hash = transaction
            .query_row(
                "SELECT payload_sha256 FROM messaging_consumption_markers WHERE item_id = ?1",
                params![input.item_id],
                |row| row.get::<_, Vec<u8>>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        if let Some(existing_hash) = existing_hash {
            if existing_hash == input.payload_sha256 {
                return Ok(ReceiveCommitResult::AlreadyCommitted);
            }
            return Err("messaging consumption marker payload hash mismatch".to_string());
        }

        let claimed = transaction
            .query_row(
                "SELECT event_id, conversation_id, lane_sequence, consumer_epoch, payload_sha256
                 FROM messaging_inbox_items WHERE item_id = ?1 AND state = 'claimed'",
                params![input.item_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, i64>(2)?,
                        row.get::<_, i64>(3)?,
                        row.get::<_, Vec<u8>>(4)?,
                    ))
                },
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "messaging claimed inbox item is unavailable".to_string())?;
        if claimed.0 != input.event_id
            || claimed.1 != input.conversation_id
            || claimed.2 != input.lane_sequence
            || claimed.3
                != i64::try_from(input.consumer_epoch).map_err(|_| "consumer epoch exceeds i64")?
            || claimed.4 != input.payload_sha256
        {
            return Err("messaging claimed inbox item binding mismatch".to_string());
        }

        let cursor = transaction
            .query_row(
                "SELECT lane_sequence, consumer_epoch FROM messaging_lane_cursor WHERE id = 1",
                [],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        let expected_sequence = cursor.map(|value| value.0 + 1).unwrap_or(1);
        if input.lane_sequence != expected_sequence
            || cursor
                .map(|value| i64::try_from(input.consumer_epoch).unwrap_or(i64::MAX) < value.1)
                .unwrap_or(false)
        {
            return Err("messaging receive is not the next fenced lane item".to_string());
        }

        let command_state = transaction
            .query_row(
                "SELECT state FROM messaging_local_commands
                 WHERE command_id = ?1 AND conversation_id = ?2",
                params![input.command_id, input.conversation_id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "messaging command result has no local command".to_string())?;
        match &input.disposition {
            CommandResultDisposition::Accepted => {
                apply_accepted_command_result(&transaction, input.command_id)?;
            }
            CommandResultDisposition::Failed(error_code) => {
                apply_terminal_command_result(
                    &transaction,
                    input.command_id,
                    error_code,
                    false,
                    command_state == "failed",
                )?;
            }
            CommandResultDisposition::Superseded(error_code) => {
                apply_terminal_command_result(
                    &transaction,
                    input.command_id,
                    error_code,
                    true,
                    command_state == "superseded",
                )?;
            }
        }

        transaction
            .execute(
                "INSERT INTO messaging_consumption_markers(
                    item_id, event_id, conversation_id, payload_sha256, consumed_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    input.item_id,
                    input.event_id,
                    input.conversation_id,
                    input.payload_sha256,
                    input.consumed_at_unix_ms
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO messaging_lane_cursor(
                    id, lane_sequence, consumer_epoch, updated_at_unix_ms
                 ) VALUES (1, ?1, ?2, ?3)
                 ON CONFLICT(id) DO UPDATE SET
                    lane_sequence=excluded.lane_sequence,
                    consumer_epoch=excluded.consumer_epoch,
                    updated_at_unix_ms=excluded.updated_at_unix_ms",
                params![
                    input.lane_sequence,
                    i64::try_from(input.consumer_epoch)
                        .map_err(|_| "consumer epoch exceeds i64")?,
                    input.consumed_at_unix_ms
                ],
            )
            .map_err(|error| error.to_string())?;
        let consumed = transaction
            .execute(
                "UPDATE messaging_inbox_items SET state = 'consumed'
                 WHERE item_id = ?1 AND state = 'claimed'",
                params![input.item_id],
            )
            .map_err(|error| error.to_string())?;
        if consumed != 1 {
            return Err("messaging command result inbox transition mismatch".to_string());
        }
        transaction.commit().map_err(|error| error.to_string())?;
        Ok(ReceiveCommitResult::Committed)
    }

    pub fn commit_actor_read_cursor(
        &self,
        input: &ActorReadReceiveCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
        if input.item_id.trim().is_empty()
            || input.event_id.trim().is_empty()
            || input.conversation_id.trim().is_empty()
            || input.reader_ptid.trim().is_empty()
            || input.last_read_sequence <= 0
            || input.lane_sequence <= 0
            || input.consumer_epoch == 0
            || input.payload_sha256.len() != 32
            || input.consumed_at_unix_ms <= 0
        {
            return Err("messaging actor read commit is incomplete".to_string());
        }
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let existing_hash = transaction
            .query_row(
                "SELECT payload_sha256 FROM messaging_consumption_markers WHERE item_id = ?1",
                params![input.item_id],
                |row| row.get::<_, Vec<u8>>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        if let Some(existing_hash) = existing_hash {
            if existing_hash == input.payload_sha256 {
                return Ok(ReceiveCommitResult::AlreadyCommitted);
            }
            return Err("messaging consumption marker payload hash mismatch".to_string());
        }
        let claimed = transaction
            .query_row(
                "SELECT event_id, conversation_id, lane_sequence, consumer_epoch, payload_sha256
                 FROM messaging_inbox_items WHERE item_id = ?1 AND state = 'claimed'",
                params![input.item_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, i64>(2)?,
                        row.get::<_, i64>(3)?,
                        row.get::<_, Vec<u8>>(4)?,
                    ))
                },
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "messaging claimed inbox item is unavailable".to_string())?;
        if claimed.0 != input.event_id
            || claimed.1 != input.conversation_id
            || claimed.2 != input.lane_sequence
            || claimed.3
                != i64::try_from(input.consumer_epoch).map_err(|_| "consumer epoch exceeds i64")?
            || claimed.4 != input.payload_sha256
        {
            return Err("messaging claimed inbox item binding mismatch".to_string());
        }
        let cursor = transaction
            .query_row(
                "SELECT lane_sequence, consumer_epoch FROM messaging_lane_cursor WHERE id = 1",
                [],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        let expected_sequence = cursor.map(|value| value.0 + 1).unwrap_or(1);
        if input.lane_sequence != expected_sequence
            || cursor
                .map(|value| i64::try_from(input.consumer_epoch).unwrap_or(i64::MAX) < value.1)
                .unwrap_or(false)
        {
            return Err("messaging receive is not the next fenced lane item".to_string());
        }
        transaction
            .execute(
                "INSERT INTO read_cursors(
                    conversation_id, actor_ptid, last_read_sequence, updated_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(conversation_id, actor_ptid) DO UPDATE SET
                    last_read_sequence = MAX(
                        read_cursors.last_read_sequence,
                        excluded.last_read_sequence
                    ),
                    updated_at_unix_ms = CASE
                        WHEN excluded.last_read_sequence > read_cursors.last_read_sequence
                        THEN excluded.updated_at_unix_ms
                        ELSE read_cursors.updated_at_unix_ms
                    END",
                params![
                    input.conversation_id,
                    input.reader_ptid,
                    input.last_read_sequence,
                    input.consumed_at_unix_ms
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "UPDATE messaging_message_projections
                 SET delivery_state = 'read'
                 WHERE conversation_id = ?1
                   AND event_sequence <= ?2
                   AND sender_ptid <> ?3
                   AND delivery_state <> 'failed'",
                params![
                    input.conversation_id,
                    input.last_read_sequence,
                    input.reader_ptid
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO messaging_consumption_markers(
                    item_id, event_id, conversation_id, payload_sha256, consumed_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    input.item_id,
                    input.event_id,
                    input.conversation_id,
                    input.payload_sha256,
                    input.consumed_at_unix_ms
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO messaging_lane_cursor(
                    id, lane_sequence, consumer_epoch, updated_at_unix_ms
                 ) VALUES (1, ?1, ?2, ?3)
                 ON CONFLICT(id) DO UPDATE SET
                    lane_sequence=excluded.lane_sequence,
                    consumer_epoch=excluded.consumer_epoch,
                    updated_at_unix_ms=excluded.updated_at_unix_ms",
                params![
                    input.lane_sequence,
                    i64::try_from(input.consumer_epoch)
                        .map_err(|_| "consumer epoch exceeds i64")?,
                    input.consumed_at_unix_ms
                ],
            )
            .map_err(|error| error.to_string())?;
        let consumed = transaction
            .execute(
                "UPDATE messaging_inbox_items SET state = 'consumed'
                 WHERE item_id = ?1 AND state = 'claimed'",
                params![input.item_id],
            )
            .map_err(|error| error.to_string())?;
        if consumed != 1 {
            return Err("messaging actor read inbox transition mismatch".to_string());
        }
        transaction.commit().map_err(|error| error.to_string())?;
        Ok(ReceiveCommitResult::Committed)
    }

    pub fn conversation_message_projections(
        &self,
        conversation_id: &str,
    ) -> Result<Vec<ConversationMessageProjection>, String> {
        if conversation_id.trim().is_empty() {
            return Err("messaging projection conversation ID is required".to_string());
        }
        let connection = self.connection()?;
        let mut statement = connection
            .prepare(
                "WITH conversation_messages AS (
                    SELECT event_id, event_sequence, message_id,
                           sender_ptid, sender_device_id, plaintext,
                           delivery_state, committed_at_unix_ms,
                           reply_to_message_id, thread_root_message_id,
                           edited_text, edited_at_unix_ms, retracted,
                           hidden_for_actor, moderated, moderation_reason_code,
                           COALESCE(mentions_json, '') AS mentions_json,
                           0 AS pending_rank
                    FROM messaging_message_projections
                    WHERE conversation_id = ?1 AND hidden_for_actor = 0
                    UNION ALL
                    SELECT NULL, NULL, pending.message_id,
                           pending.sender_ptid, pending.sender_device_id,
                           pending.plaintext, pending.state, pending.created_at_unix_ms,
                           NULLIF(pending.reply_to_message_id, ''),
                           NULLIF(pending.thread_root_message_id, ''),
                           NULL, NULL, 0, 0, 0, NULL,
                           COALESCE(pending.mentions_json, '') AS mentions_json,
                           1
                    FROM messaging_pending_messages pending
                    WHERE pending.conversation_id = ?1
                      AND NOT EXISTS (
                          SELECT 1 FROM messaging_message_projections committed
                          WHERE committed.conversation_id = pending.conversation_id
                            AND committed.message_id = pending.message_id
                      )
                 )
                 SELECT event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext,
                        delivery_state, committed_at_unix_ms,
                        reply_to_message_id, thread_root_message_id,
                        edited_text, edited_at_unix_ms, retracted,
                        hidden_for_actor, moderated, moderation_reason_code,
                        mentions_json,
                        pending_rank
                 FROM conversation_messages
                 ORDER BY pending_rank ASC, event_sequence ASC, message_id ASC",
            )
            .map_err(|error| error.to_string())?;
        let projection_rows = statement
            .query_map(params![conversation_id], |row| {
                Ok((
                    conversation_message_projection_from_row(row)?,
                    row.get::<_, i64>(17)?,
                ))
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        let mut rows = merge_message_projection_rows(projection_rows);
        let pins = load_pins_for_conversation(&connection, conversation_id)?;
        for row in &mut rows {
            row.attachments = load_visible_message_attachments(&connection, &row.message_id)?;
            row.reactions = load_reactions_for_message(&connection, &row.message_id)?;
            row.read_by_ptids = load_readers_for_message(
                &connection,
                conversation_id,
                row.event_sequence,
                &row.sender_ptid,
            )?;
            if let Some((_, actor_ptid, pinned_at_unix_ms)) = pins
                .iter()
                .find(|(message_id, _, _)| message_id == &row.message_id)
            {
                row.pinned_by_ptid = Some(actor_ptid.clone());
                row.pinned_at_unix_ms = Some(*pinned_at_unix_ms);
            }
        }
        Ok(rows)
    }

    /// Original-owner read for a historical anchor, including thread ownership.
    pub(super) fn message_anchor(
        &self,
        conversation_id: &str,
        message_id: &str,
        actor: &str,
    ) -> Result<Option<ConversationMessageProjection>, String> {
        let connection = self.connection()?;
        let mut message = connection
            .query_row(
                "SELECT message.event_id, message.event_sequence, message.message_id,
                    message.sender_ptid, message.sender_device_id, message.plaintext,
                    message.delivery_state, message.committed_at_unix_ms,
                    message.reply_to_message_id, message.thread_root_message_id,
                    message.edited_text, message.edited_at_unix_ms, message.retracted,
                    message.hidden_for_actor, message.moderated, message.moderation_reason_code,
                    COALESCE(message.mentions_json, '')
             FROM messaging_message_projections message
             JOIN messaging_conversations conversation
               ON conversation.conversation_id = message.conversation_id
             WHERE message.conversation_id = ?1 AND message.message_id = ?2
               AND conversation.active = 1
               AND message.hidden_for_actor = 0 AND message.moderated = 0 AND message.retracted = 0
               AND EXISTS (SELECT 1 FROM messaging_conversation_members member
                 WHERE member.conversation_id = conversation.conversation_id
                   AND member.ptid = ?3 AND member.active = 1)",
                params![conversation_id, message_id, actor],
                conversation_message_projection_from_row,
            )
            .optional()
            .map_err(|e| e.to_string())?;
        if let Some(message) = message.as_mut() {
            message.attachments = load_visible_message_attachments(&connection, message_id)?;
            message.reactions = load_reactions_for_message(&connection, message_id)?;
            message.read_by_ptids = load_readers_for_message(
                &connection,
                conversation_id,
                message.event_sequence,
                &message.sender_ptid,
            )?;
            if let Some((_, actor_ptid, pinned_at_unix_ms)) =
                load_pins_for_conversation(&connection, conversation_id)?
                    .into_iter()
                    .find(|(id, _, _)| id == message_id)
            {
                message.pinned_by_ptid = Some(actor_ptid);
                message.pinned_at_unix_ms = Some(pinned_at_unix_ms);
            }
            if let Some((required, delivered)) =
                load_message_delivery_facts(&connection, conversation_id, &[message_id])?
                    .get(message_id)
            {
                message.required_device_count = *required;
                message.delivered_device_count = *delivered;
            }
        }
        Ok(message)
    }

    pub fn conversation_message_page(
        &self,
        conversation_id: &str,
        before_sequence: Option<i64>,
        limit: usize,
    ) -> Result<ConversationMessagePage, String> {
        if conversation_id.trim().is_empty()
            || before_sequence.is_some_and(|sequence| sequence <= 0)
            || !(1..=200).contains(&limit)
        {
            return Err("messaging message page request is invalid".to_string());
        }
        let connection = self.connection()?;
        let floor_sequence: i64 = connection
            .query_row(
                "SELECT COALESCE(MAX(pruned_through_sequence), 0)
                 FROM chat_retention_floor WHERE conversation_id = ?1",
                params![conversation_id],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        if before_sequence.is_some_and(|sequence| sequence <= floor_sequence + 1) {
            return Ok(ConversationMessagePage {
                messages: Vec::new(),
                has_more: false,
                next_before_sequence: None,
            });
        }
        let upper_sequence = before_sequence.unwrap_or(i64::MAX);
        let query_limit = i64::try_from(limit + 1)
            .map_err(|_| "messaging message page limit exceeds i64".to_string())?;
        let mut statement = connection
            .prepare(
                "SELECT event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext,
                        delivery_state, committed_at_unix_ms,
                        reply_to_message_id, thread_root_message_id,
                        edited_text, edited_at_unix_ms, retracted,
                        0, NULL, NULL, 0, 0,
                        COALESCE(mentions_json, '')
                 FROM messaging_message_projections
                 WHERE conversation_id = ?1
                   AND event_sequence < ?2
                   AND event_sequence > ?3
                   AND hidden_for_actor = 0
                   AND COALESCE(thread_root_message_id, '') = ''
                 ORDER BY event_sequence DESC, message_id DESC
                 LIMIT ?4",
            )
            .map_err(|error| error.to_string())?;
        let mut committed = statement
            .query_map(
                params![conversation_id, upper_sequence, floor_sequence, query_limit],
                map_conversation_message_projection,
            )
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        let has_more = committed.len() > limit;
        if has_more {
            committed.truncate(limit);
        }
        committed.reverse();
        let next_before_sequence = has_more
            .then(|| committed.first().and_then(|message| message.event_sequence))
            .flatten();

        let mut messages = committed;
        if before_sequence.is_none() {
            let mut pending_statement = connection
                .prepare(
                    "SELECT NULL, NULL, pending.message_id,
                            pending.sender_ptid, pending.sender_device_id,
                            pending.plaintext, pending.state, pending.created_at_unix_ms,
                            NULLIF(pending.reply_to_message_id, ''),
                            NULLIF(pending.thread_root_message_id, ''),
                            NULL, NULL, 0,
                            COALESCE((
                                SELECT outbox.attempt_count
                                FROM messaging_command_attempts attempt
                                JOIN messaging_command_outbox outbox
                                  ON outbox.command_id = attempt.command_id
                                WHERE attempt.conversation_id = pending.conversation_id
                                  AND attempt.message_id = pending.message_id
                                  AND attempt.state <> 'superseded'
                                ORDER BY attempt.created_at_unix_ms DESC,
                                         attempt.command_id DESC
                                LIMIT 1
                            ), pending.attempt_count),
                            COALESCE((
                                SELECT NULLIF(outbox.next_attempt_at_unix_ms, 0)
                                FROM messaging_command_attempts attempt
                                JOIN messaging_command_outbox outbox
                                  ON outbox.command_id = attempt.command_id
                                WHERE attempt.conversation_id = pending.conversation_id
                                  AND attempt.message_id = pending.message_id
                                  AND attempt.state <> 'superseded'
                                ORDER BY attempt.created_at_unix_ms DESC,
                                         attempt.command_id DESC
                                LIMIT 1
                            ), NULLIF(pending.next_attempt_at_unix_ms, 0)),
                            COALESCE((
                                SELECT NULLIF(outbox.last_error_code, '')
                                FROM messaging_command_attempts attempt
                                JOIN messaging_command_outbox outbox
                                  ON outbox.command_id = attempt.command_id
                                WHERE attempt.conversation_id = pending.conversation_id
                                  AND attempt.message_id = pending.message_id
                                  AND attempt.state <> 'superseded'
                                ORDER BY attempt.created_at_unix_ms DESC,
                                         attempt.command_id DESC
                                LIMIT 1
                            ), NULLIF(pending.last_error_code, '')),
                            0, 0,
                            COALESCE(pending.mentions_json, '')
                     FROM messaging_pending_messages pending
                     WHERE pending.conversation_id = ?1
                       AND pending.thread_root_message_id = ''
                       AND NOT EXISTS (
                           SELECT 1 FROM messaging_message_projections committed
                           WHERE committed.conversation_id = pending.conversation_id
                             AND committed.message_id = pending.message_id
                       )
                     ORDER BY pending.created_at_unix_ms ASC, pending.message_id ASC",
                )
                .map_err(|error| error.to_string())?;
            let pending = pending_statement
                .query_map(
                    params![conversation_id],
                    map_conversation_message_projection,
                )
                .map_err(|error| error.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|error| error.to_string())?;
            messages.extend(pending);
        }

        let pins = load_pins_for_conversation(&connection, conversation_id)?;
        for message in &mut messages {
            message.attachments =
                load_visible_message_attachments(&connection, &message.message_id)?;
            message.reactions = load_reactions_for_message(&connection, &message.message_id)?;
            message.read_by_ptids = load_readers_for_message(
                &connection,
                conversation_id,
                message.event_sequence,
                &message.sender_ptid,
            )?;
            if let Some((_, actor_ptid, pinned_at_unix_ms)) = pins
                .iter()
                .find(|(message_id, _, _)| message_id == &message.message_id)
            {
                message.pinned_by_ptid = Some(actor_ptid.clone());
                message.pinned_at_unix_ms = Some(*pinned_at_unix_ms);
            }
        }
        let delivery = load_message_delivery_facts(
            &connection,
            conversation_id,
            &messages
                .iter()
                .map(|message| message.message_id.as_str())
                .collect::<Vec<_>>(),
        )?;
        for message in &mut messages {
            if let Some((required_device_count, delivered_device_count)) =
                delivery.get(&message.message_id)
            {
                message.required_device_count = *required_device_count;
                message.delivered_device_count = *delivered_device_count;
            }
        }
        Ok(ConversationMessagePage {
            messages,
            has_more,
            next_before_sequence,
        })
    }

    pub fn conversation_summary_projection(
        &self,
        conversation_id: &str,
        actor_ptid: &str,
    ) -> Result<ConversationSummaryProjection, String> {
        if conversation_id.trim().is_empty() || actor_ptid.trim().is_empty() {
            return Err("messaging conversation summary identity is incomplete".to_string());
        }
        let unread_count = self
            .connection()?
            .query_row(
                "SELECT COUNT(*)
                 FROM messaging_message_projections message
                 WHERE message.conversation_id = ?1
                   AND message.sender_ptid <> ?2
                   AND message.hidden_for_actor = 0
                   AND message.event_sequence > COALESCE((
                       SELECT cursor.last_read_sequence
                       FROM read_cursors cursor
                       WHERE cursor.conversation_id = message.conversation_id
                         AND cursor.actor_ptid = ?2
                   ), 0)",
                params![conversation_id, actor_ptid],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|error| error.to_string())?;
        let page = self.conversation_message_page(conversation_id, None, 1)?;
        Ok(ConversationSummaryProjection {
            unread_count,
            latest_message: page.messages.into_iter().max_by(|left, right| {
                left.timestamp_unix_ms
                    .cmp(&right.timestamp_unix_ms)
                    .then_with(|| left.message_id.cmp(&right.message_id))
            }),
        })
    }

    pub fn thread_message_projections(
        &self,
        conversation_id: &str,
        thread_root_message_id: &str,
    ) -> Result<Vec<ConversationMessageProjection>, String> {
        if conversation_id.trim().is_empty() || thread_root_message_id.trim().is_empty() {
            return Err("messaging thread projection identity is required".to_string());
        }
        let connection = self.connection()?;
        let mut statement = connection
            .prepare(
                "WITH thread_messages AS (
                    SELECT event_id, event_sequence, message_id,
                           sender_ptid, sender_device_id, plaintext,
                           delivery_state, committed_at_unix_ms,
                           reply_to_message_id, thread_root_message_id,
                           edited_text, edited_at_unix_ms, retracted,
                           hidden_for_actor, moderated, moderation_reason_code,
                           COALESCE(mentions_json, '') AS mentions_json,
                           CASE WHEN message_id = ?2 THEN 0 ELSE 1 END AS root_rank,
                           0 AS pending_rank
                    FROM messaging_message_projections
                    WHERE conversation_id = ?1
                      AND hidden_for_actor = 0
                      AND (message_id = ?2 OR thread_root_message_id = ?2)
                    UNION ALL
                    SELECT NULL, NULL, pending.message_id,
                           pending.sender_ptid, pending.sender_device_id,
                           pending.plaintext, pending.state, pending.created_at_unix_ms,
                           NULLIF(pending.reply_to_message_id, ''),
                           NULLIF(pending.thread_root_message_id, ''),
                           NULL, NULL, 0, 0, 0, NULL,
                           COALESCE(pending.mentions_json, '') AS mentions_json,
                           CASE WHEN pending.message_id = ?2 THEN 0 ELSE 1 END,
                           1
                    FROM messaging_pending_messages pending
                    WHERE pending.conversation_id = ?1
                      AND (
                        pending.message_id = ?2
                        OR pending.thread_root_message_id = ?2
                      )
                      AND NOT EXISTS (
                          SELECT 1 FROM messaging_message_projections committed
                          WHERE committed.conversation_id = pending.conversation_id
                            AND committed.message_id = pending.message_id
                      )
                 )
                 SELECT event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext,
                        delivery_state, committed_at_unix_ms,
                        reply_to_message_id, thread_root_message_id,
                        edited_text, edited_at_unix_ms, retracted,
                        hidden_for_actor, moderated, moderation_reason_code,
                        mentions_json,
                        root_rank, pending_rank
                 FROM thread_messages
                 ORDER BY root_rank ASC,
                          pending_rank ASC,
                          event_sequence ASC,
                          message_id ASC",
            )
            .map_err(|error| error.to_string())?;
        let projection_rows = statement
            .query_map(params![conversation_id, thread_root_message_id], |row| {
                Ok((
                    conversation_message_projection_from_row(row)?,
                    row.get::<_, i64>(17)?,
                    row.get::<_, i64>(18)?,
                ))
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        let (root_rows, reply_rows): (Vec<_>, Vec<_>) = projection_rows
            .into_iter()
            .partition(|(_, root_rank, _)| *root_rank == 0);
        let mut rows = merge_message_projection_rows(
            root_rows
                .into_iter()
                .map(|(projection, _, pending_rank)| (projection, pending_rank))
                .collect(),
        );
        rows.extend(merge_message_projection_rows(
            reply_rows
                .into_iter()
                .map(|(projection, _, pending_rank)| (projection, pending_rank))
                .collect(),
        ));
        let pins = load_pins_for_conversation(&connection, conversation_id)?;
        for row in &mut rows {
            row.attachments = load_visible_message_attachments(&connection, &row.message_id)?;
            row.reactions = load_reactions_for_message(&connection, &row.message_id)?;
            row.read_by_ptids = load_readers_for_message(
                &connection,
                conversation_id,
                row.event_sequence,
                &row.sender_ptid,
            )?;
            if let Some((_, actor_ptid, pinned_at_unix_ms)) = pins
                .iter()
                .find(|(message_id, _, _)| message_id == &row.message_id)
            {
                row.pinned_by_ptid = Some(actor_ptid.clone());
                row.pinned_at_unix_ms = Some(*pinned_at_unix_ms);
            }
        }
        let delivery = load_message_delivery_facts(
            &connection,
            conversation_id,
            &rows
                .iter()
                .map(|row| row.message_id.as_str())
                .collect::<Vec<_>>(),
        )?;
        for row in &mut rows {
            if let Some((required_device_count, delivered_device_count)) =
                delivery.get(&row.message_id)
            {
                row.required_device_count = *required_device_count;
                row.delivered_device_count = *delivered_device_count;
            }
        }
        Ok(rows)
    }

    pub fn thread_count_projections(
        &self,
        conversation_id: &str,
        root_message_ids: &[String],
        actor_ptid: &str,
    ) -> Result<Vec<ThreadCountProjection>, String> {
        if conversation_id.trim().is_empty() || actor_ptid.trim().is_empty() {
            return Err("messaging thread count scope is required".to_string());
        }
        let connection = self.connection()?;
        let read_cursor = connection
            .query_row(
                "SELECT last_read_sequence FROM read_cursors
                 WHERE conversation_id = ?1 AND actor_ptid = ?2",
                params![conversation_id, actor_ptid],
                |row| row.get::<_, i64>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .unwrap_or(0);
        let mut statement = connection
            .prepare(
                "WITH thread_replies AS (
                    SELECT message_id, sender_ptid, event_sequence,
                           committed_at_unix_ms, 0 AS pending_rank
                    FROM messaging_message_projections
                    WHERE conversation_id = ?1
                      AND thread_root_message_id = ?2
                      AND hidden_for_actor = 0
                    UNION ALL
                    SELECT pending.message_id, pending.sender_ptid, NULL,
                           pending.created_at_unix_ms, 1
                    FROM messaging_pending_messages pending
                    WHERE pending.conversation_id = ?1
                      AND pending.thread_root_message_id = ?2
                      AND NOT EXISTS (
                          SELECT 1 FROM messaging_message_projections committed
                          WHERE committed.conversation_id = pending.conversation_id
                            AND committed.message_id = pending.message_id
                      )
                 )
                 SELECT message_id, sender_ptid, event_sequence,
                        committed_at_unix_ms, pending_rank
                 FROM thread_replies
                 ORDER BY pending_rank ASC,
                          event_sequence ASC,
                          message_id ASC",
            )
            .map_err(|error| error.to_string())?;
        let mut seen = HashSet::new();
        let mut counts = Vec::with_capacity(root_message_ids.len());
        for root_message_id in root_message_ids {
            let root_message_id = root_message_id.trim();
            if root_message_id.is_empty() || !seen.insert(root_message_id.to_string()) {
                continue;
            }
            let replies = statement
                .query_map(params![conversation_id, root_message_id], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, Option<i64>>(2)?,
                        row.get::<_, i64>(3)?,
                        row.get::<_, i64>(4)?,
                    ))
                })
                .map_err(|error| error.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|error| error.to_string())?;
            let unread_count = replies
                .iter()
                .filter(|(_, sender_ptid, event_sequence, _, _)| {
                    sender_ptid != actor_ptid
                        && event_sequence
                            .map(|sequence| sequence > read_cursor)
                            .unwrap_or(false)
                })
                .count() as i64;
            let reply_count = replies.len() as i64;
            let reply_rows = replies
                .into_iter()
                .map(|(message_id, _, event_sequence, timestamp, pending_rank)| {
                    (
                        ThreadReplyProjection {
                            message_id,
                            event_sequence,
                            timestamp_unix_ms: timestamp,
                        },
                        pending_rank,
                    )
                })
                .collect();
            let latest_reply = merge_message_projection_rows(reply_rows).pop();
            let (latest_reply_id, latest_reply_at_unix_ms) = latest_reply
                .map(|reply| (reply.message_id, reply.timestamp_unix_ms))
                .unwrap_or_default();
            counts.push(ThreadCountProjection {
                root_message_id: root_message_id.to_string(),
                reply_count,
                latest_reply_id,
                latest_reply_at_unix_ms,
                unread_count,
            });
        }
        Ok(counts)
    }

    pub fn search_message_projections(
        &self,
        conversation_id: &str,
        query: &str,
        before: Option<(i64, &str)>,
        limit: usize,
    ) -> Result<Vec<ConversationMessageProjection>, String> {
        if conversation_id.trim().is_empty()
            || query.trim().is_empty()
            || limit == 0
            || limit > 100
            || before.is_some_and(|(timestamp, message_id)| {
                timestamp <= 0 || message_id.trim().is_empty()
            })
        {
            return Err("messaging search input is invalid".to_string());
        }
        let search_query = fts_phrase_query(query)?;
        let (before_timestamp, before_message_id) = before.unwrap_or((i64::MAX, "\u{10ffff}"));
        let connection = self.connection()?;
        let mut statement = connection
            .prepare(
                "SELECT message.event_id, message.event_sequence, message.message_id,
                        message.sender_ptid, message.sender_device_id, message.plaintext,
                        message.delivery_state, message.committed_at_unix_ms,
                        message.reply_to_message_id, message.thread_root_message_id,
                        message.edited_text, message.edited_at_unix_ms, message.retracted,
                        message.hidden_for_actor, message.moderated,
                        message.moderation_reason_code,
                        COALESCE(message.mentions_json, '')
                 FROM messaging_message_search_fts
                 JOIN messaging_message_projections message
                   ON message.conversation_id = messaging_message_search_fts.conversation_id
                  AND message.message_id = messaging_message_search_fts.message_id
                 WHERE messaging_message_search_fts MATCH ?1
                   AND messaging_message_search_fts.conversation_id = ?2
                   AND message.retracted = 0
                   AND message.hidden_for_actor = 0
                   AND message.moderated = 0
                   AND (
                     message.committed_at_unix_ms < ?3
                     OR (
                       message.committed_at_unix_ms = ?3
                       AND message.message_id < ?4
                     )
                   )
                 ORDER BY message.committed_at_unix_ms DESC, message.message_id DESC
                 LIMIT ?5",
            )
            .map_err(|error| error.to_string())?;
        let mut rows = statement
            .query_map(
                params![
                    search_query,
                    conversation_id,
                    before_timestamp,
                    before_message_id,
                    i64::try_from(limit).map_err(|_| "messaging search limit exceeds i64")?
                ],
                conversation_message_projection_from_row,
            )
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        let pins = load_pins_for_conversation(&connection, conversation_id)?;
        for row in &mut rows {
            row.attachments = load_attachment_metadata(&connection, &row.message_id)?;
            row.reactions = load_reactions_for_message(&connection, &row.message_id)?;
            row.read_by_ptids = load_readers_for_message(
                &connection,
                conversation_id,
                row.event_sequence,
                &row.sender_ptid,
            )?;
            if let Some((_, actor_ptid, pinned_at_unix_ms)) = pins
                .iter()
                .find(|(message_id, _, _)| message_id == &row.message_id)
            {
                row.pinned_by_ptid = Some(actor_ptid.clone());
                row.pinned_at_unix_ms = Some(*pinned_at_unix_ms);
            }
        }
        Ok(rows)
    }

    /// Full-text search across conversations. When `conversation_id` is
    /// `None` every visible conversation is searched; when `Some`, it is
    /// equivalent to the in-conversation modal path. Hidden/retracted/
    /// moderated messages are excluded by the same predicates as the
    /// single-conversation query.
    pub fn search_message_hits(
        &self,
        conversation_id: Option<&str>,
        query: &str,
        limit: usize,
    ) -> Result<Vec<MessageSearchHit>, String> {
        self.search_message_hits_page(conversation_id, query, None, limit)
    }

    pub fn search_message_hits_page(
        &self,
        conversation_id: Option<&str>,
        query: &str,
        before: Option<(i64, &str, &str)>,
        limit: usize,
    ) -> Result<Vec<MessageSearchHit>, String> {
        self.search_message_hits_page_checked(
            conversation_id,
            query,
            false,
            before,
            limit,
            None,
            &|| Ok(()),
        )
    }

    pub fn search_message_hits_page_checked(
        &self,
        conversation_id: Option<&str>,
        query: &str,
        attachment_names_only: bool,
        before: Option<(i64, &str, &str)>,
        limit: usize,
        actor: Option<&str>,
        check: &dyn Fn() -> Result<(), String>,
    ) -> Result<Vec<MessageSearchHit>, String> {
        if query.trim().is_empty() || limit == 0 || limit > 101 {
            return Err("messaging search input is invalid".to_string());
        }
        if let Some(scope) = conversation_id {
            if scope.trim().is_empty() {
                return Err("messaging search input is invalid".to_string());
            }
        }
        let mut search_query = fts_phrase_query(query)?;
        if attachment_names_only {
            search_query = format!("attachment_filenames : ({search_query})");
        }
        let connection = self.connection()?;
        check()?;
        let sql = "SELECT message.conversation_id, message.message_id,
                          COALESCE(message.edited_text, message.plaintext)
                            || COALESCE((SELECT char(10) || group_concat(attachment.filename, char(10))
                                FROM messaging_attachment_projections attachment
                                WHERE attachment.message_id = message.message_id), ''),
                          message.sender_ptid,
                          message.committed_at_unix_ms, conversation.authority_station_id,
                          conversation.name
                   FROM messaging_message_search_fts
                   JOIN messaging_message_projections message
                     ON message.conversation_id = messaging_message_search_fts.conversation_id
                    AND message.message_id = messaging_message_search_fts.message_id
                   JOIN messaging_conversations conversation
                     ON conversation.conversation_id = message.conversation_id
                   WHERE messaging_message_search_fts MATCH ?1
                     AND message.retracted = 0
                     AND message.hidden_for_actor = 0
                     AND message.moderated = 0
                     AND (?7 = '' OR (conversation.active = 1
                       AND EXISTS (SELECT 1 FROM messaging_conversation_members member
                         WHERE member.conversation_id = conversation.conversation_id
                           AND member.ptid = ?7 AND member.active = 1)))
                     AND NOT EXISTS (
                         SELECT 1 FROM messaging_service_messages service
                         WHERE service.conversation_id = message.conversation_id
                           AND service.message_id = message.message_id
                     )
                     AND (?2 = '' OR messaging_message_search_fts.conversation_id = ?2)
                     AND (message.committed_at_unix_ms, message.message_id,
                          message.conversation_id) < (?3, ?4, ?5)
                   ORDER BY message.committed_at_unix_ms DESC, message.message_id DESC,
                            message.conversation_id DESC
                   LIMIT ?6";
        let scope = conversation_id.unwrap_or("");
        let (timestamp, message_id, conversation) =
            before.unwrap_or((i64::MAX, "\u{10ffff}", "\u{10ffff}"));
        let mut statement = connection.prepare(sql).map_err(|error| error.to_string())?;
        check()?;
        let rows = statement
            .query_map(
                params![
                    search_query,
                    scope,
                    timestamp,
                    message_id,
                    conversation,
                    i64::try_from(limit).map_err(|_| "messaging search limit exceeds i64")?,
                    actor.unwrap_or("")
                ],
                |row| {
                    Ok(MessageSearchHit {
                        conversation_id: row.get(0)?,
                        message_id: row.get(1)?,
                        plaintext: row.get(2)?,
                        sender_ptid: row.get(3)?,
                        committed_at_unix_ms: row.get(4)?,
                        authority_namespace: format!("station:{}", row.get::<_, String>(5)?),
                        conversation_title: row.get(6)?,
                    })
                },
            )
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        Ok(rows)
    }

    /// Name-only suggestions: no member or message hydration, stop as soon
    /// as enough matching names have been found.
    pub fn suggest_conversation_names(
        &self,
        conversation: Option<&str>,
        query: &str,
        limit: usize,
        actor: &str,
        check: &dyn Fn() -> Result<(), String>,
    ) -> Result<Vec<(String, String, i64, String)>, String> {
        let connection = self.connection()?;
        check()?;
        let needle = query.trim().to_lowercase();
        let mut statement = connection
            .prepare(
                "SELECT conversation_id, name, updated_at_unix_ms, authority_station_id
             FROM messaging_conversations conversation
             WHERE conversation.active = 1
               AND (?2 = '' OR conversation.conversation_id = ?2)
               AND EXISTS (SELECT 1 FROM messaging_conversation_members member
                 WHERE member.conversation_id = conversation.conversation_id
                   AND member.ptid = ?1 AND member.active = 1)
             ORDER BY conversation.updated_at_unix_ms DESC, conversation.conversation_id",
            )
            .map_err(|error| error.to_string())?;
        let mut rows = statement
            .query(params![actor, conversation.unwrap_or("")])
            .map_err(|error| error.to_string())?;
        let mut names = Vec::new();
        while let Some(row) = rows.next().map_err(|error| error.to_string())? {
            check()?;
            let name: String = row.get(1).map_err(|error| error.to_string())?;
            if needle.is_empty() || name.to_lowercase().contains(&needle) {
                names.push((
                    row.get(0).map_err(|error| error.to_string())?,
                    name,
                    row.get(2).map_err(|error| error.to_string())?,
                    format!(
                        "station:{}",
                        row.get::<_, String>(3).map_err(|e| e.to_string())?
                    ),
                ));
                if names.len() >= limit {
                    break;
                }
            }
        }
        Ok(names)
    }

    pub fn conversation_projections(&self) -> Result<Vec<ConversationProjection>, String> {
        let connection = self.connection()?;
        let mut statement = connection
            .prepare(
                "SELECT conversation_id, authority_station_id, federation_id,
                        kind, name, description, avatar_object_id, owner_ptid,
                        membership_epoch, mls_epoch, active, updated_at_unix_ms
                 FROM messaging_conversations
                 ORDER BY conversation_id",
            )
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, i32>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, String>(5)?,
                    row.get::<_, String>(6)?,
                    row.get::<_, String>(7)?,
                    row.get::<_, i64>(8)?,
                    row.get::<_, i64>(9)?,
                    row.get::<_, bool>(10)?,
                    row.get::<_, i64>(11)?,
                ))
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        rows.into_iter()
            .map(
                |(
                    conversation_id,
                    authority_station_id,
                    federation_id,
                    kind,
                    name,
                    description,
                    avatar_object_id,
                    owner_ptid,
                    membership_epoch,
                    mls_epoch,
                    active,
                    updated_at_unix_ms,
                )| {
                    let mut members_statement = connection
                        .prepare(
                            "SELECT ptid, role, home_station_peer_id, muted,
                                    muted_until_unix_ms
                             FROM messaging_conversation_members
                             WHERE conversation_id = ?1 AND active = 1
                             ORDER BY ptid",
                        )
                        .map_err(|error| error.to_string())?;
                    let members = members_statement
                        .query_map(params![conversation_id], |row| {
                            Ok(ConversationMemberProjection {
                                ptid: row.get::<_, String>(0)?,
                                role: row.get::<_, i32>(1)?,
                                home_station_peer_id: row.get(2)?,
                                muted: row.get(3)?,
                                muted_until_unix_ms: row.get(4)?,
                            })
                        })
                        .map_err(|error| error.to_string())?
                        .collect::<Result<Vec<_>, _>>()
                        .map_err(|error| error.to_string())?;
                    Ok(ConversationProjection {
                        conversation_id,
                        authority_station_id,
                        federation_id,
                        kind,
                        name,
                        description,
                        avatar_object_id,
                        owner_ptid,
                        members,
                        membership_epoch,
                        mls_epoch,
                        active,
                        updated_at_unix_ms,
                    })
                },
            )
            .collect()
    }

    pub fn conversation_authority_station_id(
        &self,
        conversation_id: &str,
    ) -> Result<String, String> {
        if conversation_id.trim().is_empty() {
            return Err("messaging conversation authority lookup requires ID".to_string());
        }
        let authority_station_id = self
            .connection()?
            .query_row(
                "SELECT authority_station_id
                 FROM messaging_conversations
                 WHERE conversation_id = ?1 AND active = 1",
                params![conversation_id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "messaging conversation projection is unavailable".to_string())?;
        if authority_station_id.trim().is_empty() {
            return Err("messaging conversation authority Station is unavailable".to_string());
        }
        Ok(authority_station_id)
    }

    pub fn bootstrap_conversation_projection(
        &self,
        projection: &super::ConversationProjection,
    ) -> Result<bool, String> {
        validate_conversation_projection(projection, &projection.conversation_id)?;
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let conversation_changed = transaction
            .execute(
                "INSERT INTO messaging_conversations(
                    conversation_id, authority_station_id, federation_id,
                    kind, name, description, avatar_object_id, owner_ptid,
                    membership_epoch, mls_epoch, active, updated_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 1, ?11)
                 ON CONFLICT(conversation_id) DO UPDATE SET
                    federation_id=excluded.federation_id
                 WHERE messaging_conversations.federation_id = ''",
                params![
                    projection.conversation_id,
                    projection.authority_station_id,
                    projection.federation_id,
                    projection.kind,
                    projection.name,
                    projection.description,
                    projection.avatar_object_id,
                    projection.owner_ptid,
                    projection.membership_epoch,
                    projection.mls_epoch,
                    projection.updated_at_unix_ms,
                ],
            )
            .map_err(|error| error.to_string())?;
        let active_member_count = transaction
            .query_row(
                "SELECT COUNT(*)
                 FROM messaging_conversation_members
                 WHERE conversation_id = ?1 AND active = 1",
                params![projection.conversation_id],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|error| error.to_string())?;
        let members_backfilled = active_member_count == 0;
        if members_backfilled {
            for member in &projection.members {
                transaction
                    .execute(
                        "INSERT INTO messaging_conversation_members(
                            conversation_id, ptid, role, home_station_peer_id,
                            muted, muted_until_unix_ms, active
                         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1)
                         ON CONFLICT(conversation_id, ptid) DO UPDATE SET
                            role=excluded.role,
                            home_station_peer_id=excluded.home_station_peer_id,
                            muted=excluded.muted,
                            muted_until_unix_ms=excluded.muted_until_unix_ms,
                            active=1",
                        params![
                            projection.conversation_id,
                            member.ptid,
                            member.role,
                            member.home_station_peer_id,
                            member.muted,
                            member.muted_until_unix_ms,
                        ],
                    )
                    .map_err(|error| error.to_string())?;
            }
        }
        transaction.commit().map_err(|error| error.to_string())?;
        Ok(conversation_changed == 1 || members_backfilled)
    }

    #[cfg(test)]
    pub fn install_test_conversation_projection(
        &self,
        conversation_id: &str,
        membership_epoch: i64,
        mls_epoch: i64,
    ) -> Result<(), String> {
        self.connection()?
            .execute(
                "INSERT INTO messaging_conversations(
                    conversation_id, authority_station_id, federation_id,
                    kind, name, owner_ptid,
                    membership_epoch, mls_epoch, active, updated_at_unix_ms
                 ) VALUES (
                    ?1, 'station-local', 'federation-test',
                    2, 'test group', 'ptid:alice', ?2, ?3, 1, 1
                 )",
                params![conversation_id, membership_epoch, mls_epoch],
            )
            .map_err(|error| error.to_string())?;
        Ok(())
    }

    #[cfg(test)]
    pub fn install_test_authority_head(
        &self,
        conversation_id: &str,
        event_sequence: i64,
        event_hash: &[u8],
    ) -> Result<(), String> {
        self.connection()?
            .execute(
                "INSERT INTO messaging_authority_heads(
                    conversation_id, event_sequence, event_hash, updated_at_unix_ms
                 ) VALUES (?1, ?2, ?3, 1)",
                params![conversation_id, event_sequence, event_hash],
            )
            .map_err(|error| error.to_string())?;
        Ok(())
    }

    /// Generic read-only query for receive-path tests that assert on internal
    /// projection tables without a public read API yet.
    #[cfg(test)]
    pub fn test_query_row<T, F>(&self, sql: &str, map_row: F) -> Result<T, String>
    where
        F: FnOnce(&rusqlite::Row<'_>) -> rusqlite::Result<T>,
    {
        self.connection()?
            .query_row(sql, [], map_row)
            .map_err(|error| error.to_string())
    }

    pub fn create_message_draft(&self, draft: &PendingMessageDraft) -> Result<(), String> {
        let private_content =
            super::private_content::encode_message_private_content_with_mentions(
                &draft.plaintext,
                &draft.attachments,
                &draft.mentions,
            )?;
        if draft.conversation_id.trim().is_empty()
            || draft.conversation_kind <= 0
            || draft.message_id.trim().is_empty()
            || draft.sender_ptid.trim().is_empty()
            || draft.sender_device_id.trim().is_empty()
            || draft.created_at_unix_ms <= 0
        {
            return Err("messaging draft intent is incomplete".to_string());
        }
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let changed = transaction
            .execute(
                "INSERT INTO messaging_pending_messages(
                    conversation_id, conversation_kind, message_id,
                    sender_ptid, sender_device_id, send_intent_id, plaintext,
                    reply_to_message_id, thread_root_message_id, state,
                    attempt_count, next_attempt_at_unix_ms, last_error_code,
                    created_at_unix_ms, mentions_json
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'draft', 0, ?10, '', ?10, ?11)
                 ON CONFLICT(conversation_id, message_id) DO NOTHING",
                params![
                    draft.conversation_id,
                    draft.conversation_kind,
                    draft.message_id,
                    draft.sender_ptid,
                    draft.sender_device_id,
                    draft.send_intent_id,
                    draft.plaintext,
                    draft.reply_to_message_id,
                    draft.thread_root_message_id,
                    draft.created_at_unix_ms,
                    super::private_content::encode_mentions_json(&draft.mentions),
                ],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("messaging draft identity already exists".to_string());
        }
        transaction
            .execute(
                "INSERT OR IGNORE INTO messaging_send_intents(
                    sender_device_id, send_intent_id, conversation_id,
                    conversation_kind, message_id, created_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    draft.sender_device_id,
                    draft.send_intent_id,
                    draft.conversation_id,
                    draft.conversation_kind,
                    draft.message_id,
                    draft.created_at_unix_ms
                ],
            )
            .map_err(|error| error.to_string())?;
        persist_sender_content(
            &transaction,
            &draft.conversation_id,
            &draft.message_id,
            &draft.plaintext,
            &draft.attachments,
            &private_content,
        )?;
        transaction.commit().map_err(|error| error.to_string())
    }

    pub fn create_message_draft_with_uploads(
        &self,
        draft: &PendingMessageDraft,
        uploads: &[PendingAttachmentUpload],
    ) -> Result<(), String> {
        if uploads.is_empty()
            || !draft.attachments.is_empty()
            || draft.conversation_id.trim().is_empty()
            || draft.conversation_kind <= 0
            || draft.message_id.trim().is_empty()
            || draft.sender_ptid.trim().is_empty()
            || draft.sender_device_id.trim().is_empty()
            || draft.created_at_unix_ms <= 0
        {
            return Err("messaging attachment draft intent is incomplete".to_string());
        }
        let mut previous_attachment_id: Option<&str> = None;
        for upload in uploads {
            validate_attachment_transfer(&upload.transfer)?;
            if upload.transfer.conversation_id != draft.conversation_id
                || upload.transfer.message_id != draft.message_id
                || upload.transfer.direction != 1
                || upload.transfer.state != AttachmentTransferState::Queued as i32
                || upload.filename.trim().is_empty()
                || upload.filename.len() > 1024
                || upload.mime_type.trim().is_empty()
                || upload.mime_type.len() > 255
                || upload.plaintext_sha256.len() != 32
                || previous_attachment_id
                    .is_some_and(|previous| previous >= upload.transfer.attachment_id.as_str())
            {
                return Err("messaging staged attachment is invalid".to_string());
            }
            previous_attachment_id = Some(upload.transfer.attachment_id.as_str());
        }

        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let changed = transaction
            .execute(
                "INSERT INTO messaging_pending_messages(
                    conversation_id, conversation_kind, message_id,
                    sender_ptid, sender_device_id, send_intent_id, plaintext,
                    reply_to_message_id, thread_root_message_id, state,
                    attempt_count, next_attempt_at_unix_ms, last_error_code,
                    created_at_unix_ms, mentions_json
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'draft', 0, ?10, '', ?10, ?11)
                 ON CONFLICT(conversation_id, message_id) DO NOTHING",
                params![
                    draft.conversation_id,
                    draft.conversation_kind,
                    draft.message_id,
                    draft.sender_ptid,
                    draft.sender_device_id,
                    draft.send_intent_id,
                    draft.plaintext,
                    draft.reply_to_message_id,
                    draft.thread_root_message_id,
                    draft.created_at_unix_ms,
                    super::private_content::encode_mentions_json(&draft.mentions),
                ],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("messaging draft identity already exists".to_string());
        }
        transaction
            .execute(
                "INSERT OR IGNORE INTO messaging_send_intents(
                    sender_device_id, send_intent_id, conversation_id,
                    conversation_kind, message_id, created_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    draft.sender_device_id,
                    draft.send_intent_id,
                    draft.conversation_id,
                    draft.conversation_kind,
                    draft.message_id,
                    draft.created_at_unix_ms
                ],
            )
            .map_err(|error| error.to_string())?;
        for upload in uploads {
            let transfer = &upload.transfer;
            let generation =
                i64::try_from(transfer.generation).map_err(|_| "attachment generation overflow")?;
            let plaintext_size = i64::try_from(transfer.plaintext_size)
                .map_err(|_| "attachment plaintext size overflow")?;
            transaction
                .execute(
                    "INSERT INTO messaging_attachment_drafts(
                        attachment_id, conversation_id, message_id, filename,
                        mime_type, plaintext_sha256, content_kind, duration_ms,
                        descriptor_bytes, created_at_unix_ms
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, NULL, ?9)",
                    params![
                        transfer.attachment_id,
                        transfer.conversation_id,
                        transfer.message_id,
                        upload.filename,
                        upload.mime_type,
                        upload.plaintext_sha256,
                        upload.content_kind,
                        upload.duration_ms,
                        draft.created_at_unix_ms,
                    ],
                )
                .map_err(|error| error.to_string())?;
            transaction
                .execute(
                    "INSERT INTO messaging_attachment_transfers(
                        attachment_id, conversation_id, message_id, authority_station_id,
                        direction, state, upload_id, generation, descriptor_sha256,
                        completed_chunk_bitmap, source_local_ref, partial_local_ref,
                        object_key, base_nonce, plaintext_size, chunk_size, attempt_count,
                        next_attempt_at_unix_ms, last_error_code, updated_at_unix_ms
                     ) VALUES (
                        ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10,
                        ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20
                     )",
                    params![
                        transfer.attachment_id,
                        transfer.conversation_id,
                        transfer.message_id,
                        transfer.authority_station_id,
                        transfer.direction,
                        transfer.state,
                        transfer.upload_id,
                        generation,
                        transfer.descriptor_sha256,
                        transfer.completed_chunk_bitmap,
                        transfer.source_local_ref,
                        transfer.partial_local_ref,
                        transfer.object_key,
                        transfer.base_nonce,
                        plaintext_size,
                        transfer.chunk_size,
                        transfer.attempt_count,
                        transfer.next_attempt_at_unix_ms,
                        transfer.last_error_code,
                        transfer.updated_at_unix_ms,
                    ],
                )
                .map_err(|error| error.to_string())?;
        }
        transaction.commit().map_err(|error| error.to_string())
    }

    pub fn validate_sender_attachments_ready(
        &self,
        conversation_id: &str,
        message_id: &str,
        attachments: &[AttachmentPlaintextMetadata],
    ) -> Result<(), String> {
        for attachment in attachments {
            super::private_content::validate_attachment_plaintext_metadata(attachment)?;
            let object = attachment
                .object
                .as_ref()
                .ok_or_else(|| "messaging attachment descriptor is missing".to_string())?;
            let upload_spec = EncryptedObjectUploadSpec {
                ciphertext_size: object.ciphertext_size,
                ciphertext_sha256: object.ciphertext_sha256.clone(),
                media_type: object.media_type.clone(),
                chunk_size: object.chunk_size,
                chunk_count: object.chunk_count,
                encryption_suite: object.encryption_suite,
                tag_size: object.tag_size,
                nonce_strategy: object.nonce_strategy,
                chunk_ciphertext_sha256: object.chunk_ciphertext_sha256.clone(),
            };
            let transfer = self
                .attachment_transfer(&attachment.attachment_id)?
                .ok_or_else(|| {
                    "messaging attachment is not durably complete for send".to_string()
                })?;
            let descriptor_commitment = super::attachment_transfer::upload_commitment_fields(
                conversation_id,
                message_id,
                &attachment.attachment_id,
                &transfer.authority_station_id,
                &upload_spec,
            );
            let bitmap_complete = transfer.completed_chunk_bitmap.len()
                == object.chunk_count.div_ceil(8) as usize
                && (0..object.chunk_count).all(|chunk_index| {
                    transfer.completed_chunk_bitmap[chunk_index as usize / 8]
                        & (1 << (chunk_index % 8))
                        != 0
                });
            if transfer.conversation_id != conversation_id
                || transfer.message_id != message_id
                || transfer.direction != 1
                || transfer.state != AttachmentTransferState::Complete as i32
                || transfer.descriptor_sha256 != descriptor_commitment
                || transfer.object_key != attachment.object_key
                || transfer.base_nonce != attachment.base_nonce
                || transfer.plaintext_size != attachment.plaintext_size
                || transfer.chunk_size != object.chunk_size
                || !bitmap_complete
            {
                return Err("messaging attachment is not durably complete for send".to_string());
            }
        }
        Ok(())
    }

    pub fn create_attachment_transfer(
        &self,
        transfer: &AttachmentTransferRecord,
    ) -> Result<bool, String> {
        validate_attachment_transfer(transfer)?;
        let generation =
            i64::try_from(transfer.generation).map_err(|_| "attachment generation overflow")?;
        let plaintext_size = i64::try_from(transfer.plaintext_size)
            .map_err(|_| "attachment plaintext size overflow")?;
        let changed = self
            .connection()?
            .execute(
                "INSERT INTO messaging_attachment_transfers(
                    attachment_id, conversation_id, message_id, authority_station_id,
                    direction, state, upload_id, generation, descriptor_sha256,
                    completed_chunk_bitmap, source_local_ref, partial_local_ref,
                    object_key, base_nonce, plaintext_size, chunk_size, attempt_count,
                    next_attempt_at_unix_ms, last_error_code, updated_at_unix_ms
                 ) VALUES (
                    ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10,
                    ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20
                 )
                 ON CONFLICT(attachment_id) DO NOTHING",
                params![
                    transfer.attachment_id,
                    transfer.conversation_id,
                    transfer.message_id,
                    transfer.authority_station_id,
                    transfer.direction,
                    transfer.state,
                    transfer.upload_id,
                    generation,
                    transfer.descriptor_sha256,
                    transfer.completed_chunk_bitmap,
                    transfer.source_local_ref,
                    transfer.partial_local_ref,
                    transfer.object_key,
                    transfer.base_nonce,
                    plaintext_size,
                    transfer.chunk_size,
                    transfer.attempt_count,
                    transfer.next_attempt_at_unix_ms,
                    transfer.last_error_code,
                    transfer.updated_at_unix_ms,
                ],
            )
            .map_err(|error| error.to_string())?;
        if changed == 1 {
            return Ok(true);
        }
        let existing = self
            .attachment_transfer(&transfer.attachment_id)?
            .ok_or_else(|| "messaging attachment transfer conflict is unavailable".to_string())?;
        if existing != *transfer {
            return Err("messaging attachment transfer identity conflict".to_string());
        }
        Ok(false)
    }

    pub fn replace_completed_upload_with_download(
        &self,
        download: &AttachmentTransferRecord,
    ) -> Result<(), String> {
        validate_attachment_transfer(download)?;
        if download.direction != 2
            || download.state != AttachmentTransferState::Queued as i32
            || download.generation != 0
            || !download.upload_id.is_empty()
            || download.descriptor_sha256 != vec![0; 32]
            || download
                .completed_chunk_bitmap
                .iter()
                .any(|byte| *byte != 0)
            || !download.source_local_ref.is_empty()
        {
            return Err("messaging attachment download replacement is invalid".to_string());
        }
        let plaintext_size = i64::try_from(download.plaintext_size)
            .map_err(|_| "attachment plaintext size overflow")?;
        let changed = self
            .connection()?
            .execute(
                "UPDATE messaging_attachment_transfers
                 SET direction = 2,
                     state = ?2,
                     upload_id = '',
                     generation = 0,
                     descriptor_sha256 = zeroblob(32),
                     completed_chunk_bitmap = ?3,
                     source_local_ref = '',
                     partial_local_ref = ?4,
                     attempt_count = 0,
                     next_attempt_at_unix_ms = ?5,
                     last_error_code = 0,
                     updated_at_unix_ms = ?5
                 WHERE attachment_id = ?1
                   AND conversation_id = ?6
                   AND message_id = ?7
                   AND authority_station_id = ?8
                   AND direction = 1
                   AND state = ?9
                   AND object_key = ?10
                   AND base_nonce = ?11
                   AND plaintext_size = ?12
                   AND chunk_size = ?13",
                params![
                    download.attachment_id,
                    AttachmentTransferState::Queued as i32,
                    download.completed_chunk_bitmap,
                    download.partial_local_ref,
                    download.updated_at_unix_ms,
                    download.conversation_id,
                    download.message_id,
                    download.authority_station_id,
                    AttachmentTransferState::Complete as i32,
                    download.object_key,
                    download.base_nonce,
                    plaintext_size,
                    download.chunk_size,
                ],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("messaging completed upload could not become a download".to_string());
        }
        Ok(())
    }

    pub fn attachment_transfer(
        &self,
        attachment_id: &str,
    ) -> Result<Option<AttachmentTransferRecord>, String> {
        if attachment_id.trim().is_empty() {
            return Err("messaging attachment ID is required".to_string());
        }
        self.connection()?
            .query_row(
                "SELECT attachment_id, conversation_id, message_id, authority_station_id,
                        direction, state, upload_id, generation, descriptor_sha256,
                        completed_chunk_bitmap, source_local_ref, partial_local_ref,
                        object_key, base_nonce, plaintext_size, chunk_size, attempt_count,
                        next_attempt_at_unix_ms, last_error_code, updated_at_unix_ms
                 FROM messaging_attachment_transfers
                 WHERE attachment_id = ?1",
                params![attachment_id],
                attachment_transfer_from_row,
            )
            .optional()
            .map_err(|error| error.to_string())
    }

    pub fn attachment_download_projection(
        &self,
        attachment_id: &str,
    ) -> Result<Option<AttachmentDownloadProjection>, String> {
        if attachment_id.trim().is_empty() {
            return Err("messaging attachment ID is required".to_string());
        }
        let projection = self
            .connection()?
            .query_row(
                "SELECT message.conversation_id, attachment.message_id,
                        conversation.authority_station_id,
                        attachment.filename, attachment.mime_type,
                        attachment.plaintext_size, attachment.plaintext_sha256,
                        attachment.object_key, attachment.base_nonce,
                        attachment.content_kind, attachment.duration_ms,
                        attachment.descriptor_bytes,
                        attachment.local_cache_path
                 FROM messaging_attachment_projections attachment
                 JOIN messaging_message_projections message
                   ON message.message_id = attachment.message_id
                 JOIN messaging_conversations conversation
                   ON conversation.conversation_id = message.conversation_id
                 WHERE attachment.attachment_id = ?1",
                params![attachment_id],
                |row| {
                    let descriptor_bytes = row.get::<_, Vec<u8>>(11)?;
                    let object = EncryptedObjectDescriptor::decode(descriptor_bytes.as_slice())
                        .map_err(|error| {
                            rusqlite::Error::FromSqlConversionFailure(
                                descriptor_bytes.len(),
                                rusqlite::types::Type::Blob,
                                Box::new(error),
                            )
                        })?;
                    Ok(AttachmentDownloadProjection {
                        conversation_id: row.get(0)?,
                        message_id: row.get(1)?,
                        authority_station_id: row.get(2)?,
                        metadata: AttachmentPlaintextMetadata {
                            attachment_id: attachment_id.to_string(),
                            filename: row.get(3)?,
                            mime_type: row.get(4)?,
                            plaintext_size: row.get::<_, i64>(5)?.try_into().map_err(|error| {
                                rusqlite::Error::FromSqlConversionFailure(
                                    8,
                                    rusqlite::types::Type::Integer,
                                    Box::new(error),
                                )
                            })?,
                            plaintext_sha256: row.get(6)?,
                            object_key: row.get(7)?,
                            base_nonce: row.get(8)?,
                            object: Some(object),
                            content_kind: row.get(9)?,
                            duration_ms: row.get::<_, i64>(10)?.try_into().map_err(|error| {
                                rusqlite::Error::FromSqlConversionFailure(
                                    10,
                                    rusqlite::types::Type::Integer,
                                    Box::new(error),
                                )
                            })?,
                            voice_note: None,
                        },
                        local_cache_path: row.get(12)?,
                    })
                },
            )
            .optional()
            .map_err(|error| error.to_string())?;
        if let Some(projection) = projection.as_ref() {
            super::private_content::validate_attachment_plaintext_metadata(&projection.metadata)?;
            if projection.conversation_id.trim().is_empty()
                || projection.message_id.trim().is_empty()
                || projection.authority_station_id.trim().is_empty()
            {
                return Err("messaging attachment download projection is incomplete".to_string());
            }
        }
        Ok(projection)
    }

    pub fn completed_sender_attachment_source(
        &self,
        attachment_id: &str,
    ) -> Result<Option<CompletedSenderAttachmentSource>, String> {
        if attachment_id.trim().is_empty() {
            return Err("messaging attachment ID is required".to_string());
        }
        let source = self
            .connection()?
            .query_row(
                "SELECT transfer.attachment_id, transfer.message_id,
                        transfer.source_local_ref, attachment.plaintext_sha256,
                        attachment.local_cache_path
                 FROM messaging_attachment_transfers transfer
                 JOIN messaging_attachment_projections attachment
                   ON attachment.attachment_id = transfer.attachment_id
                  AND attachment.message_id = transfer.message_id
                 WHERE transfer.attachment_id = ?1
                   AND transfer.direction = 1
                   AND transfer.state = ?2
                   AND transfer.source_local_ref <> ''",
                params![attachment_id, AttachmentTransferState::Complete as i32],
                |row| {
                    Ok(CompletedSenderAttachmentSource {
                        attachment_id: row.get(0)?,
                        message_id: row.get(1)?,
                        source_local_ref: row.get(2)?,
                        plaintext_sha256: row.get(3)?,
                        local_cache_path: row.get(4)?,
                    })
                },
            )
            .optional()
            .map_err(|error| error.to_string())?;
        if source.as_ref().is_some_and(|value| {
            value.attachment_id.trim().is_empty()
                || value.message_id.trim().is_empty()
                || value.source_local_ref.trim().is_empty()
                || value.plaintext_sha256.len() != 32
        }) {
            return Err("messaging completed sender attachment source is incomplete".to_string());
        }
        Ok(source)
    }

    pub fn owns_attachment_source(&self, source_local_ref: &str) -> Result<bool, String> {
        if source_local_ref.trim().is_empty() {
            return Err("messaging attachment source is required".to_string());
        }
        self.connection()?
            .query_row(
                "SELECT EXISTS(
                    SELECT 1 FROM messaging_attachment_transfers
                    WHERE direction = 1 AND source_local_ref = ?1
                 )",
                params![source_local_ref],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())
    }

    pub fn attachment_upload_media_type(&self, attachment_id: &str) -> Result<String, String> {
        if attachment_id.trim().is_empty() {
            return Err("messaging attachment ID is required".to_string());
        }
        let media_type = self
            .connection()?
            .query_row(
                "SELECT mime_type FROM messaging_attachment_drafts
                 WHERE attachment_id = ?1",
                params![attachment_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        if let Some(media_type) = media_type {
            return Ok(media_type);
        }
        Ok("application/octet-stream".to_string())
    }

    pub fn next_due_attachment_upload(&self, now_unix_ms: i64) -> Result<Option<String>, String> {
        if now_unix_ms <= 0 {
            return Err("messaging attachment retry time is invalid".to_string());
        }
        self.connection()?
            .query_row(
                "SELECT attachment_id
                 FROM messaging_attachment_transfers
                 WHERE direction = 1
                   AND state IN (?1, ?2, ?3)
                   AND next_attempt_at_unix_ms <= ?4
                 ORDER BY next_attempt_at_unix_ms ASC, updated_at_unix_ms ASC, attachment_id ASC
                 LIMIT 1",
                params![
                    AttachmentTransferState::Queued as i32,
                    AttachmentTransferState::Transferring as i32,
                    AttachmentTransferState::RetryWait as i32,
                    now_unix_ms,
                ],
                |row| row.get(0),
            )
            .optional()
            .map_err(|error| error.to_string())
    }

    pub fn next_due_attachment_download(&self, now_unix_ms: i64) -> Result<Option<String>, String> {
        if now_unix_ms <= 0 {
            return Err("messaging attachment retry time is invalid".to_string());
        }
        self.connection()?
            .query_row(
                "SELECT attachment_id
                 FROM messaging_attachment_transfers
                 WHERE direction = 2
                   AND state IN (?1, ?2, ?3, ?5)
                   AND next_attempt_at_unix_ms <= ?4
                 ORDER BY next_attempt_at_unix_ms ASC, updated_at_unix_ms ASC, attachment_id ASC
                 LIMIT 1",
                params![
                    AttachmentTransferState::Queued as i32,
                    AttachmentTransferState::Transferring as i32,
                    AttachmentTransferState::RetryWait as i32,
                    now_unix_ms,
                    AttachmentTransferState::Verifying as i32,
                ],
                |row| row.get(0),
            )
            .optional()
            .map_err(|error| error.to_string())
    }

    pub fn completed_attachment_sources(
        &self,
    ) -> Result<Vec<CompletedSenderAttachmentSource>, String> {
        let connection = self.connection()?;
        let mut statement = connection
            .prepare(
                "SELECT transfer.attachment_id, transfer.message_id,
                        transfer.source_local_ref, attachment.plaintext_sha256,
                        attachment.local_cache_path
                 FROM messaging_attachment_transfers transfer
                 JOIN messaging_attachment_projections attachment
                   ON attachment.attachment_id = transfer.attachment_id
                  AND attachment.message_id = transfer.message_id
                 JOIN messaging_message_projections message
                   ON message.message_id = transfer.message_id
                  AND message.conversation_id = transfer.conversation_id
                 WHERE transfer.direction = 1
                   AND transfer.state = ?1
                   AND transfer.source_local_ref <> ''
                   AND NOT EXISTS (
                       SELECT 1 FROM messaging_pending_messages pending
                       WHERE pending.conversation_id = transfer.conversation_id
                         AND pending.message_id = transfer.message_id
                   )
                 ORDER BY transfer.attachment_id",
            )
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map(params![AttachmentTransferState::Complete as i32], |row| {
                Ok(CompletedSenderAttachmentSource {
                    attachment_id: row.get(0)?,
                    message_id: row.get(1)?,
                    source_local_ref: row.get(2)?,
                    plaintext_sha256: row.get(3)?,
                    local_cache_path: row.get(4)?,
                })
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        if rows.iter().any(|source| {
            source.attachment_id.trim().is_empty()
                || source.message_id.trim().is_empty()
                || source.source_local_ref.trim().is_empty()
                || source.plaintext_sha256.len() != 32
        }) {
            return Err("messaging completed sender attachment source is incomplete".to_string());
        }
        Ok(rows)
    }

    pub fn promote_completed_upload_cache(
        &self,
        source: &CompletedSenderAttachmentSource,
        cache_path: &str,
    ) -> Result<(), String> {
        if source.attachment_id.trim().is_empty()
            || source.message_id.trim().is_empty()
            || source.source_local_ref.trim().is_empty()
            || source.plaintext_sha256.len() != 32
            || cache_path.trim().is_empty()
        {
            return Err("messaging sender cache promotion is incomplete".to_string());
        }
        let changed = self
            .connection()?
            .execute(
                "UPDATE messaging_attachment_projections
                 SET availability_state = 'local', local_cache_path = ?2
                 WHERE attachment_id = ?1
                   AND message_id = ?3
                   AND plaintext_sha256 = ?4
                   AND (local_cache_path IS NULL OR local_cache_path = ?2)
                   AND EXISTS (
                       SELECT 1 FROM messaging_attachment_transfers transfer
                       WHERE transfer.attachment_id = ?1
                         AND transfer.message_id = ?3
                         AND transfer.direction = 1
                         AND transfer.state = ?5
                         AND transfer.source_local_ref = ?6
                   )",
                params![
                    source.attachment_id,
                    cache_path,
                    source.message_id,
                    source.plaintext_sha256,
                    AttachmentTransferState::Complete as i32,
                    source.source_local_ref,
                ],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("messaging sender cache promotion was not fenced".to_string());
        }
        Ok(())
    }

    pub fn clear_completed_attachment_source(
        &self,
        source: &CompletedSenderAttachmentSource,
        cache_path: &str,
    ) -> Result<(), String> {
        if source.attachment_id.trim().is_empty()
            || source.message_id.trim().is_empty()
            || source.source_local_ref.trim().is_empty()
            || source.plaintext_sha256.len() != 32
            || cache_path.trim().is_empty()
        {
            return Err("messaging attachment source cleanup is incomplete".to_string());
        }
        let changed = self
            .connection()?
            .execute(
                "UPDATE messaging_attachment_transfers
                 SET source_local_ref = ''
                 WHERE attachment_id = ?1
                   AND direction = 1
                   AND state = ?2
                   AND source_local_ref = ?3
                   AND NOT EXISTS (
                       SELECT 1 FROM messaging_pending_messages pending
                       WHERE pending.conversation_id = messaging_attachment_transfers.conversation_id
                         AND pending.message_id = messaging_attachment_transfers.message_id
                   )
                   AND EXISTS (
                       SELECT 1 FROM messaging_attachment_projections attachment
                       WHERE attachment.attachment_id = ?1
                         AND attachment.message_id = ?4
                         AND attachment.plaintext_sha256 = ?5
                         AND attachment.availability_state = 'local'
                         AND attachment.local_cache_path = ?6
                   )",
                params![
                    source.attachment_id,
                    AttachmentTransferState::Complete as i32,
                    source.source_local_ref,
                    source.message_id,
                    source.plaintext_sha256,
                    cache_path,
                ],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("messaging attachment source cleanup was not fenced".to_string());
        }
        Ok(())
    }

    pub fn reconcile_completed_attachment_uploads(&self) -> Result<usize, String> {
        self.connection()?
            .execute(
                "UPDATE messaging_attachment_transfers AS transfer
                 SET state = ?1,
                     next_attempt_at_unix_ms = 0,
                     last_error_code = 0
                 WHERE transfer.direction = 1
                   AND transfer.state != ?1
                   AND EXISTS (
                     SELECT 1
                     FROM messaging_attachment_drafts AS draft
                     WHERE draft.attachment_id = transfer.attachment_id
                       AND draft.message_id = transfer.message_id
                       AND draft.descriptor_bytes IS NOT NULL
                   )",
                params![AttachmentTransferState::Complete as i32],
            )
            .map_err(|error| error.to_string())
    }

    pub fn complete_attachment_upload(
        &self,
        transfer: &AttachmentTransferRecord,
        descriptor: &EncryptedObjectDescriptor,
        updated_at_unix_ms: i64,
    ) -> Result<(), String> {
        validate_chat_encrypted_object_descriptor(descriptor)?;
        validate_attachment_transfer(transfer)?;
        if updated_at_unix_ms <= 0 {
            return Err("messaging attachment completion time is invalid".to_string());
        }
        let upload_spec = EncryptedObjectUploadSpec {
            ciphertext_size: descriptor.ciphertext_size,
            ciphertext_sha256: descriptor.ciphertext_sha256.clone(),
            media_type: descriptor.media_type.clone(),
            chunk_size: descriptor.chunk_size,
            chunk_count: descriptor.chunk_count,
            encryption_suite: descriptor.encryption_suite,
            tag_size: descriptor.tag_size,
            nonce_strategy: descriptor.nonce_strategy,
            chunk_ciphertext_sha256: descriptor.chunk_ciphertext_sha256.clone(),
        };
        let expected_commitment = super::attachment_transfer::upload_commitment_fields(
            &transfer.conversation_id,
            &transfer.message_id,
            &transfer.attachment_id,
            &transfer.authority_station_id,
            &upload_spec,
        );
        if transfer.descriptor_sha256 != expected_commitment {
            return Err("messaging attachment completion descriptor mismatch".to_string());
        }
        let generation =
            i64::try_from(transfer.generation).map_err(|_| "attachment generation overflow")?;
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let draft_exists = transaction
            .query_row(
                "SELECT 1 FROM messaging_attachment_drafts
                 WHERE attachment_id = ?1
                   AND conversation_id = ?2
                   AND message_id = ?3",
                params![
                    transfer.attachment_id,
                    transfer.conversation_id,
                    transfer.message_id
                ],
                |row| row.get::<_, i64>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        let transfer_changed = transaction
            .execute(
                "UPDATE messaging_attachment_transfers
                 SET state = ?2,
                     upload_id = ?3,
                     generation = ?4,
                     completed_chunk_bitmap = ?5,
                     attempt_count = ?6,
                     next_attempt_at_unix_ms = 0,
                     last_error_code = 0,
                     updated_at_unix_ms = ?7
                 WHERE attachment_id = ?1
                   AND descriptor_sha256 = ?8
                   AND state IN (?9, ?10)",
                params![
                    transfer.attachment_id,
                    AttachmentTransferState::Complete as i32,
                    transfer.upload_id,
                    generation,
                    transfer.completed_chunk_bitmap,
                    transfer.attempt_count,
                    updated_at_unix_ms,
                    expected_commitment.as_slice(),
                    AttachmentTransferState::Transferring as i32,
                    AttachmentTransferState::Verifying as i32,
                ],
            )
            .map_err(|error| error.to_string())?;
        let descriptor_bytes = descriptor.encode_to_vec();
        let draft_changed = transaction
            .execute(
                "UPDATE messaging_attachment_drafts
                 SET descriptor_bytes = ?2
                 WHERE attachment_id = ?1
                   AND (descriptor_bytes IS NULL OR descriptor_bytes = ?2)",
                params![transfer.attachment_id, descriptor_bytes],
            )
            .map_err(|error| error.to_string())?;
        let draft_fenced = match draft_exists {
            Some(_) => draft_changed == 1,
            None => draft_changed == 0,
        };
        if transfer_changed != 1 || !draft_fenced {
            return Err("messaging attachment completion was not fenced".to_string());
        }
        transaction.commit().map_err(|error| error.to_string())
    }

    pub fn complete_attachment_download(
        &self,
        transfer: &AttachmentTransferRecord,
        descriptor: &EncryptedObjectDescriptor,
        cache_path: &str,
        updated_at_unix_ms: i64,
    ) -> Result<(), String> {
        validate_chat_encrypted_object_descriptor(descriptor)?;
        validate_attachment_transfer(transfer)?;
        if transfer.direction != 2
            || cache_path.trim().is_empty()
            || updated_at_unix_ms <= 0
            || transfer.completed_chunk_bitmap.len() != descriptor.chunk_count.div_ceil(8) as usize
            || !(0..descriptor.chunk_count).all(|chunk_index| {
                transfer.completed_chunk_bitmap[chunk_index as usize / 8] & (1 << (chunk_index % 8))
                    != 0
            })
        {
            return Err("messaging attachment download completion is incomplete".to_string());
        }
        let descriptor_bytes = descriptor.encode_to_vec();
        let descriptor_sha256: [u8; 32] = Sha256::digest(&descriptor_bytes).into();
        if transfer.descriptor_sha256 != descriptor_sha256 {
            return Err("messaging attachment download descriptor mismatch".to_string());
        }
        let generation =
            i64::try_from(transfer.generation).map_err(|_| "attachment generation overflow")?;
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let projection_exists = transaction
            .query_row(
                "SELECT 1 FROM messaging_attachment_projections
                 WHERE attachment_id = ?1
                   AND message_id = ?2
                   AND descriptor_bytes = ?3",
                params![
                    transfer.attachment_id,
                    transfer.message_id,
                    descriptor_bytes
                ],
                |_| Ok(()),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .is_some();
        let transfer_changed = transaction
            .execute(
                "UPDATE messaging_attachment_transfers
                 SET state = ?2,
                     completed_chunk_bitmap = ?3,
                     attempt_count = ?4,
                     next_attempt_at_unix_ms = 0,
                     last_error_code = 0,
                     updated_at_unix_ms = ?5
                 WHERE attachment_id = ?1
                   AND direction = 2
                   AND generation = ?6
                   AND descriptor_sha256 = ?7
                   AND state IN (?8, ?9, ?10, ?11)",
                params![
                    transfer.attachment_id,
                    AttachmentTransferState::Complete as i32,
                    transfer.completed_chunk_bitmap,
                    transfer.attempt_count,
                    updated_at_unix_ms,
                    generation,
                    descriptor_sha256.as_slice(),
                    AttachmentTransferState::Queued as i32,
                    AttachmentTransferState::Transferring as i32,
                    AttachmentTransferState::Verifying as i32,
                    AttachmentTransferState::Complete as i32,
                ],
            )
            .map_err(|error| error.to_string())?;
        let projection_changed = transaction
            .execute(
                "UPDATE messaging_attachment_projections
                 SET availability_state = 'local', local_cache_path = ?2
                 WHERE attachment_id = ?1
                   AND message_id = ?3
                   AND descriptor_bytes = ?4",
                params![
                    transfer.attachment_id,
                    cache_path,
                    transfer.message_id,
                    descriptor_bytes
                ],
            )
            .map_err(|error| error.to_string())?;
        if transfer_changed != 1 || projection_changed != usize::from(projection_exists) {
            return Err("messaging attachment download completion was not fenced".to_string());
        }
        transaction.commit().map_err(|error| error.to_string())
    }

    pub fn update_attachment_transfer_progress(
        &self,
        attachment_id: &str,
        state: i32,
        upload_id: &str,
        generation: u64,
        completed_chunk_bitmap: &[u8],
        attempt_count: u32,
        next_attempt_at_unix_ms: i64,
        last_error_code: i32,
        updated_at_unix_ms: i64,
    ) -> Result<(), String> {
        if attachment_id.trim().is_empty()
            || state <= 0
            || completed_chunk_bitmap.is_empty()
            || updated_at_unix_ms <= 0
        {
            return Err("messaging attachment progress is incomplete".to_string());
        }
        let generation = i64::try_from(generation).map_err(|_| "attachment generation overflow")?;
        let changed = self
            .connection()?
            .execute(
                "UPDATE messaging_attachment_transfers
                 SET state = ?2,
                     upload_id = ?3,
                     generation = ?4,
                     completed_chunk_bitmap = ?5,
                     attempt_count = ?6,
                     next_attempt_at_unix_ms = ?7,
                     last_error_code = ?8,
                     updated_at_unix_ms = ?9
                 WHERE attachment_id = ?1",
                params![
                    attachment_id,
                    state,
                    upload_id,
                    generation,
                    completed_chunk_bitmap,
                    attempt_count,
                    next_attempt_at_unix_ms,
                    last_error_code,
                    updated_at_unix_ms,
                ],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("messaging attachment progress target is unavailable".to_string());
        }
        Ok(())
    }

    pub fn terminalize_attachment_transfer(
        &self,
        attachment_id: &str,
        attempt_count: u32,
        last_error_code: i32,
        updated_at_unix_ms: i64,
    ) -> Result<(), String> {
        if attachment_id.trim().is_empty()
            || attempt_count == 0
            || last_error_code <= 0
            || updated_at_unix_ms <= 0
        {
            return Err("messaging attachment terminal state is incomplete".to_string());
        }
        let changed = self
            .connection()?
            .execute(
                "UPDATE messaging_attachment_transfers
                 SET state = ?2,
                     attempt_count = ?3,
                     next_attempt_at_unix_ms = 0,
                     last_error_code = ?4,
                     updated_at_unix_ms = ?5
                 WHERE attachment_id = ?1",
                params![
                    attachment_id,
                    AttachmentTransferState::Terminal as i32,
                    attempt_count,
                    last_error_code,
                    updated_at_unix_ms,
                ],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("messaging attachment progress target is unavailable".to_string());
        }
        Ok(())
    }

    pub fn update_attachment_transfer_prepared(
        &self,
        attachment_id: &str,
        descriptor_sha256: &[u8],
        partial_local_ref: &str,
        updated_at_unix_ms: i64,
    ) -> Result<(), String> {
        if attachment_id.trim().is_empty()
            || descriptor_sha256.len() != 32
            || partial_local_ref.trim().is_empty()
            || updated_at_unix_ms <= 0
        {
            return Err("messaging attachment preparation is incomplete".to_string());
        }
        let changed = self
            .connection()?
            .execute(
                "UPDATE messaging_attachment_transfers
                 SET descriptor_sha256 = ?2,
                     partial_local_ref = ?3,
                     updated_at_unix_ms = ?4
                 WHERE attachment_id = ?1
                   AND (descriptor_sha256 = zeroblob(32) OR descriptor_sha256 = ?2)",
                params![
                    attachment_id,
                    descriptor_sha256,
                    partial_local_ref,
                    updated_at_unix_ms,
                ],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("messaging attachment descriptor commitment changed".to_string());
        }
        Ok(())
    }

    pub fn next_due_message_draft(
        &self,
        now_unix_ms: i64,
    ) -> Result<Option<PendingMessageDraft>, String> {
        if now_unix_ms <= 0 {
            return Err("messaging draft retry time is invalid".to_string());
        }
        let connection = self.connection()?;
        let draft = connection
            .query_row(
                "SELECT conversation_id, conversation_kind, message_id,
                        sender_ptid, sender_device_id, send_intent_id, plaintext,
                        reply_to_message_id, thread_root_message_id,
                        attempt_count, created_at_unix_ms,
                        COALESCE(mentions_json, '') AS mentions_json
                 FROM messaging_pending_messages pending
                 WHERE state = 'draft'
                   AND next_attempt_at_unix_ms <= ?1
                   AND NOT EXISTS (
                     SELECT 1 FROM messaging_attachment_drafts attachment
                     WHERE attachment.message_id = pending.message_id
                       AND attachment.descriptor_bytes IS NULL
                   )
                 ORDER BY next_attempt_at_unix_ms ASC, created_at_unix_ms ASC, message_id ASC
                 LIMIT 1",
                params![now_unix_ms],
                |row| {
                    Ok(PendingMessageDraft {
                        conversation_id: row.get(0)?,
                        conversation_kind: row.get(1)?,
                        message_id: row.get(2)?,
                        sender_ptid: row.get(3)?,
                        sender_device_id: row.get(4)?,
                        send_intent_id: row.get(5)?,
                        plaintext: row.get(6)?,
                        reply_to_message_id: row.get(7)?,
                        thread_root_message_id: row.get(8)?,
                        attachments: Vec::new(),
                        attempt_count: row.get(9)?,
                        created_at_unix_ms: row.get(10)?,
                        mentions: super::private_content::decode_mentions_json(
                            &row.get::<_, String>(11)?,
                        ),
                    })
                },
            )
            .optional()
            .map_err(|error| error.to_string())?;
        let Some(mut draft) = draft else {
            return Ok(None);
        };
        draft.attachments = load_pending_message_attachments(&connection, &draft.message_id)?;
        super::private_content::encode_message_private_content_with_mentions(
            &draft.plaintext,
            &draft.attachments,
            &draft.mentions,
        )?;
        Ok(Some(draft))
    }

    /// MP-D33 idempotent admission lookup. Returns the already-admitted
    /// message for a repeated `(sender_device_id, send_intent_id)` action,
    /// with its current durable state and the latest command attempt. The
    /// unique partial index makes a racing second admission impossible; this
    /// read is the normal duplicate path under the engine send lock.
    pub fn find_pending_message_admission(
        &self,
        sender_device_id: &str,
        send_intent_id: &str,
    ) -> Result<Option<PendingMessageAdmission>, String> {
        if sender_device_id.trim().is_empty() || send_intent_id.trim().is_empty() {
            return Err("messaging send intent is incomplete".to_string());
        }
        let connection = self.connection()?;
        // Live draft path: current pending row drives state/attachments.
        let live_row = connection
            .query_row(
                "SELECT conversation_id, conversation_kind, message_id, state
                 FROM messaging_pending_messages
                 WHERE sender_device_id = ?1 AND send_intent_id = ?2
                 LIMIT 1",
                params![sender_device_id, send_intent_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, i32>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, String>(3)?,
                    ))
                },
            )
            .optional()
            .map_err(|error| error.to_string())?;
        // Committed path: the pending row is deleted on commit, but the
        // durable admission ledger keeps the intent -> message binding.
        let row = live_row.or_else(|| {
            connection
                .query_row(
                    "SELECT conversation_id, conversation_kind, message_id, 'committed'
                     FROM messaging_send_intents
                     WHERE sender_device_id = ?1 AND send_intent_id = ?2
                     LIMIT 1",
                    params![sender_device_id, send_intent_id],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, i32>(1)?,
                            row.get::<_, String>(2)?,
                            String::from("committed"),
                        ))
                    },
                )
                .optional()
                .ok()
                .flatten()
        });
        let Some(row) = row else {
            return Ok(None);
        };
        let (conversation_id, conversation_kind, message_id, stored_state) = row;
        let command_id = connection
            .query_row(
                "SELECT command_id FROM messaging_command_attempts
                 WHERE message_id = ?1
                 ORDER BY created_at_unix_ms DESC, command_id DESC
                 LIMIT 1",
                params![message_id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        let mut attachment_ids = connection
            .prepare(
                "SELECT attachment_id FROM messaging_attachment_drafts
                 WHERE message_id = ?1
                 ORDER BY attachment_id ASC",
            )
            .map_err(|error| error.to_string())?
            .query_map(params![message_id], |row| row.get::<_, String>(0))
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        if attachment_ids.is_empty() {
            attachment_ids = connection
                .prepare(
                    "SELECT attachment_id FROM messaging_attachment_transfers
                     WHERE message_id = ?1 AND direction = 1
                     ORDER BY attachment_id ASC",
                )
                .map_err(|error| error.to_string())?
                .query_map(params![message_id], |row| row.get::<_, String>(0))
                .map_err(|error| error.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|error| error.to_string())?;
        }
        let state = match stored_state.as_str() {
            "submitted" | "retry_wait" | "committed" if command_id.is_some() => "pending",
            "failed" => "failed",
            _ => "draft",
        };
        Ok(Some(PendingMessageAdmission {
            conversation_id,
            conversation_kind,
            message_id,
            command_id,
            attachment_ids,
            state,
        }))
    }

    pub fn message_draft(&self, message_id: &str) -> Result<Option<PendingMessageDraft>, String> {
        if message_id.trim().is_empty() {
            return Err("messaging draft message ID is required".to_string());
        }
        let connection = self.connection()?;
        let draft = connection
            .query_row(
                "SELECT conversation_id, conversation_kind, message_id,
                        sender_ptid, sender_device_id, send_intent_id, plaintext,
                        reply_to_message_id, thread_root_message_id,
                        attempt_count, created_at_unix_ms,
                        COALESCE(mentions_json, '') AS mentions_json
                 FROM messaging_pending_messages pending
                 WHERE message_id = ?1
                   AND state = 'draft'
                   AND NOT EXISTS (
                     SELECT 1 FROM messaging_attachment_drafts attachment
                     WHERE attachment.message_id = pending.message_id
                       AND attachment.descriptor_bytes IS NULL
                   )",
                params![message_id],
                |row| {
                    Ok(PendingMessageDraft {
                        conversation_id: row.get(0)?,
                        conversation_kind: row.get(1)?,
                        message_id: row.get(2)?,
                        sender_ptid: row.get(3)?,
                        sender_device_id: row.get(4)?,
                        send_intent_id: row.get(5)?,
                        plaintext: row.get(6)?,
                        reply_to_message_id: row.get(7)?,
                        thread_root_message_id: row.get(8)?,
                        attachments: Vec::new(),
                        attempt_count: row.get(9)?,
                        created_at_unix_ms: row.get(10)?,
                        mentions: super::private_content::decode_mentions_json(
                            &row.get::<_, String>(11)?,
                        ),
                    })
                },
            )
            .optional()
            .map_err(|error| error.to_string())?;
        let Some(mut draft) = draft else {
            return Ok(None);
        };
        draft.attachments = load_pending_message_attachments(&connection, &draft.message_id)?;
        super::private_content::encode_message_private_content_with_mentions(
            &draft.plaintext,
            &draft.attachments,
            &draft.mentions,
        )?;
        Ok(Some(draft))
    }

    pub fn prepare_message_retry(
        &self,
        conversation_id: &str,
        message_id: &str,
        now_unix_ms: i64,
    ) -> Result<MessageRetryDisposition, String> {
        if conversation_id.trim().is_empty() || message_id.trim().is_empty() || now_unix_ms <= 0 {
            return Err("messaging retry identity is incomplete".to_string());
        }
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let pending_state = transaction
            .query_row(
                "SELECT state
                 FROM messaging_pending_messages
                 WHERE conversation_id = ?1 AND message_id = ?2",
                params![conversation_id, message_id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        // Authority commit removes the draft, but an accepted message can
        // still lack delivery receipts (MP-D34). Its retained command ledger,
        // rather than the deleted pending row, owns manual redrive.
        if pending_state.is_none() {
            let command_id = transaction
                .query_row(
                    "SELECT attempt.command_id
                     FROM messaging_command_attempts attempt
                     JOIN messaging_command_outbox outbox
                       ON outbox.command_id = attempt.command_id
                     JOIN messaging_local_commands local
                       ON local.command_id = attempt.command_id
                     JOIN messaging_message_projections message
                       ON message.conversation_id = attempt.conversation_id
                      AND message.message_id = attempt.message_id
                     WHERE attempt.conversation_id = ?1
                       AND attempt.message_id = ?2
                       AND attempt.state = 'committed'
                       AND outbox.state = 'committed'
                       AND local.state = 'committed'
                       AND message.retracted = 0
                     ORDER BY attempt.created_at_unix_ms DESC, attempt.command_id DESC
                     LIMIT 1",
                    params![conversation_id, message_id],
                    |row| row.get::<_, String>(0),
                )
                .optional()
                .map_err(|error| error.to_string())?
                .ok_or_else(|| "messaging retry target is unavailable".to_string())?;
            transaction.commit().map_err(|error| error.to_string())?;
            return Ok(MessageRetryDisposition::SubmittedRedrive { command_id });
        }
        let pending_state = pending_state.unwrap();
        if pending_state == "draft" {
            return Ok(MessageRetryDisposition::DraftReady);
        }

        let command = transaction
            .query_row(
                "SELECT attempt.command_id, outbox.state
                 FROM messaging_command_attempts attempt
                 JOIN messaging_command_outbox outbox
                   ON outbox.command_id = attempt.command_id
                 WHERE attempt.conversation_id = ?1
                   AND attempt.message_id = ?2
                 ORDER BY attempt.created_at_unix_ms DESC, attempt.command_id DESC
                 LIMIT 1",
                params![conversation_id, message_id],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "messaging retry command is unavailable".to_string())?;

        match command.1.as_str() {
            "pending" | "retry_wait" => {
                let changed = transaction
                    .execute(
                        "UPDATE messaging_command_outbox
                         SET next_attempt_at_unix_ms = ?2,
                             last_error_code = ''
                         WHERE command_id = ?1
                           AND state IN ('pending', 'retry_wait')",
                        params![command.0, now_unix_ms],
                    )
                    .map_err(|error| error.to_string())?;
                if changed != 1 {
                    return Err("messaging exact retry was not fenced".to_string());
                }
                transaction.commit().map_err(|error| error.to_string())?;
                Ok(MessageRetryDisposition::ExactCommand {
                    command_id: command.0,
                })
            }
            "failed" | "superseded" => {
                let changed = transaction
                    .execute(
                        "UPDATE messaging_pending_messages
                         SET state = 'draft',
                             attempt_count = 0,
                             next_attempt_at_unix_ms = ?3,
                             last_error_code = ''
                         WHERE conversation_id = ?1
                           AND message_id = ?2
                           AND state IN ('failed', 'draft')",
                        params![conversation_id, message_id, now_unix_ms],
                    )
                    .map_err(|error| error.to_string())?;
                if changed != 1 {
                    return Err("messaging logical retry was not fenced".to_string());
                }
                transaction.commit().map_err(|error| error.to_string())?;
                Ok(MessageRetryDisposition::DraftReady)
            }
            "submitted" => {
                transaction.commit().map_err(|error| error.to_string())?;
                Ok(MessageRetryDisposition::SubmittedRedrive {
                    command_id: command.0,
                })
            }
            "committed" => Err("messaging committed message cannot be retried".to_string()),
            state => Err(format!("messaging retry state is unsupported: {state}")),
        }
    }

    pub fn schedule_message_draft_retry(
        &self,
        conversation_id: &str,
        message_id: &str,
        next_attempt_at_unix_ms: i64,
        error_code: &str,
    ) -> Result<(), String> {
        if conversation_id.trim().is_empty()
            || message_id.trim().is_empty()
            || next_attempt_at_unix_ms <= 0
            || error_code.trim().is_empty()
        {
            return Err("messaging draft retry is incomplete".to_string());
        }
        let changed = self
            .connection()?
            .execute(
                "UPDATE messaging_pending_messages
                 SET attempt_count = attempt_count + 1,
                     next_attempt_at_unix_ms = ?3,
                     last_error_code = ?4
                 WHERE conversation_id = ?1 AND message_id = ?2 AND state = 'draft'",
                params![
                    conversation_id,
                    message_id,
                    next_attempt_at_unix_ms,
                    error_code
                ],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("messaging draft retry was not applied".to_string());
        }
        Ok(())
    }

    pub fn pending_sender_projection(
        &self,
        command_id: &str,
    ) -> Result<Option<(String, String)>, String> {
        if command_id.trim().is_empty() {
            return Err("messaging pending projection command ID is required".to_string());
        }
        self.connection()?
            .query_row(
                "SELECT p.plaintext, p.state
                 FROM messaging_command_attempts a
                 JOIN messaging_pending_messages p
                   ON p.conversation_id = a.conversation_id
                  AND p.message_id = a.message_id
                 WHERE a.command_id = ?1",
                params![command_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(|error| error.to_string())
    }

    pub fn build_recovery_archive(
        &self,
        ptid: &str,
        actor_identity_seed: &[u8; 32],
        actor_profile_version: u64,
    ) -> Result<MessagingRecoveryArchive, String> {
        if ptid.trim().is_empty() || actor_profile_version == 0 {
            return Err("messaging recovery export requires PTID and profile version".to_string());
        }
        let connection = self.connection()?;
        let mut conversation_statement = connection
            .prepare(
                "SELECT conversation_id, authority_station_id, federation_id,
                        kind, name, description, avatar_object_id, owner_ptid,
                        membership_epoch, mls_epoch, active, updated_at_unix_ms
                 FROM messaging_conversations
                 WHERE authority_station_id <> ''
                   AND EXISTS (
                       SELECT 1 FROM messaging_authority_heads head
                       WHERE head.conversation_id =
                             messaging_conversations.conversation_id
                   )
                 ORDER BY conversation_id",
            )
            .map_err(|error| error.to_string())?;
        let conversation_rows = conversation_statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, i32>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, String>(5)?,
                    row.get::<_, String>(6)?,
                    row.get::<_, String>(7)?,
                    row.get::<_, i64>(8)?,
                    row.get::<_, i64>(9)?,
                    row.get::<_, bool>(10)?,
                    row.get::<_, i64>(11)?,
                ))
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        let mut conversations = Vec::with_capacity(conversation_rows.len());
        for row in conversation_rows {
            let mut member_statement = connection
                .prepare(
                    "SELECT ptid, role FROM messaging_conversation_members
                     WHERE conversation_id = ?1 AND active = 1
                     ORDER BY ptid",
                )
                .map_err(|error| error.to_string())?;
            let members = member_statement
                .query_map(params![row.0], |member| {
                    Ok((member.get::<_, String>(0)?, member.get::<_, i32>(1)?))
                })
                .map_err(|error| error.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|error| error.to_string())?;
            let member_ptids = members
                .iter()
                .map(|(ptid, _)| ptid.clone())
                .collect::<Vec<_>>();
            let member_roles = members.into_iter().collect::<BTreeMap<_, _>>();
            let scope_kind = if row.3 == ConversationKind::Direct as i32
                && row.2.trim().is_empty()
            {
                messaging_core::proto::chat::ConversationScopeKind::Local as i32
            } else {
                messaging_core::proto::chat::ConversationScopeKind::Federation as i32
            };
            conversations.push(RecoveryConversationProjection {
                conversation_id: row.0,
                authority_station_id: row.1,
                federation_id: row.2,
                scope_kind,
                kind: row.3,
                name: row.4,
                description: row.5,
                avatar_object_id: row.6,
                owner_ptid: row.7,
                member_ptids,
                member_roles,
                membership_epoch: row.8,
                mls_epoch: row.9,
                active: row.10,
                updated_at_unix_ms: row.11,
            });
        }
        let mut head_statement = connection
            .prepare(
                "SELECT head.conversation_id, head.event_sequence,
                        head.event_hash, head.updated_at_unix_ms
                 FROM messaging_authority_heads head
                 JOIN messaging_conversations conversation
                   ON conversation.conversation_id = head.conversation_id
                  AND conversation.authority_station_id <> ''
                 ORDER BY head.conversation_id",
            )
            .map_err(|error| error.to_string())?;
        let authority_heads = head_statement
            .query_map([], |row| {
                Ok(RecoveryAuthorityHead {
                    conversation_id: row.get(0)?,
                    event_sequence: row.get(1)?,
                    event_hash: row.get(2)?,
                    updated_at_unix_ms: row.get(3)?,
                })
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        let mut message_statement = connection
            .prepare(
                "SELECT message.conversation_id, message.event_id,
                        message.event_sequence, authority.event_hash,
                        message.message_id, message.sender_ptid,
                        message.sender_device_id, message.plaintext,
                        message.committed_at_unix_ms, message.retracted
                 FROM messaging_message_projections message
                 JOIN messaging_authority_events authority
                   ON authority.conversation_id = message.conversation_id
                  AND authority.event_id = message.event_id
                  AND authority.event_sequence = message.event_sequence
                 WHERE message.conversation_id IN (
                     SELECT conversation_id FROM messaging_conversations
                     WHERE authority_station_id <> ''
                 )
                   AND message.event_sequence > COALESCE((
                       SELECT MAX(floor.pruned_through_sequence)
                       FROM chat_retention_floor floor
                       WHERE floor.conversation_id = message.conversation_id
                   ), 0)
                   AND message.hidden_for_actor = 0
                 ORDER BY message.conversation_id, message.event_sequence, message.event_id",
            )
            .map_err(|error| error.to_string())?;
        let messages = message_statement
            .query_map([], |row| {
                Ok(RecoveryMessageProjection {
                    conversation_id: row.get(0)?,
                    event_id: row.get(1)?,
                    event_sequence: row.get(2)?,
                    authority_event_hash: row.get(3)?,
                    message_id: row.get(4)?,
                    sender_ptid: row.get(5)?,
                    sender_device_id: row.get(6)?,
                    plaintext: row.get(7)?,
                    committed_at_unix_ms: row.get(8)?,
                    retracted: row.get(9)?,
                })
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        let mut floor_statement = connection
            .prepare(
                "SELECT floor.station_peer_id, floor.conversation_id,
                        floor.pruned_through_sequence, floor.authority_event_hash,
                        floor.policy_cutoff_unix_ms, floor.reason,
                        floor.updated_at_unix_ms
                 FROM chat_retention_floor floor
                 JOIN messaging_device_identity identity
                   ON identity.id = 1
                  AND identity.ptid = floor.actor_ptid
                  AND identity.device_id = floor.device_id
                 JOIN (
                     SELECT scoped.station_peer_id, scoped.conversation_id,
                            MAX(scoped.pruned_through_sequence) AS max_sequence
                     FROM chat_retention_floor scoped
                     JOIN messaging_device_identity identity
                       ON identity.id = 1
                      AND identity.ptid = scoped.actor_ptid
                      AND identity.device_id = scoped.device_id
                     GROUP BY scoped.station_peer_id, scoped.conversation_id
                 ) latest
                   ON latest.station_peer_id = floor.station_peer_id
                  AND latest.conversation_id = floor.conversation_id
                  AND latest.max_sequence = floor.pruned_through_sequence
                 ORDER BY floor.station_peer_id, floor.conversation_id",
            )
            .map_err(|error| error.to_string())?;
        let retention_floors = floor_statement
            .query_map([], |row| {
                Ok(RecoveryRetentionFloor {
                    station_peer_id: row.get(0)?,
                    conversation_id: row.get(1)?,
                    pruned_through_sequence: row.get(2)?,
                    authority_event_hash: row.get(3)?,
                    policy_cutoff_unix_ms: row.get(4)?,
                    reason: row.get(5)?,
                    updated_at_unix_ms: row.get(6)?,
                })
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        let mut redaction_statement = connection
            .prepare(
                "SELECT conversation_id, message_id, kind, authority_sequence,
                        authority_event_hash, applied_at_unix_ms
                 FROM message_redaction_tombstones
                 WHERE conversation_id IN (
                     SELECT conversation_id FROM messaging_conversations
                     WHERE authority_station_id <> ''
                 )
                 ORDER BY conversation_id, authority_sequence, message_id, kind",
            )
            .map_err(|error| error.to_string())?;
        let redaction_tombstones = redaction_statement
            .query_map([], |row| {
                Ok(RecoveryMessageRedactionTombstone {
                    conversation_id: row.get(0)?,
                    message_id: row.get(1)?,
                    kind: row.get(2)?,
                    authority_sequence: row.get(3)?,
                    authority_event_hash: row.get(4)?,
                    applied_at_unix_ms: row.get(5)?,
                })
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        let mut attachment_statement = connection
            .prepare(
                "SELECT message_id, attachment_id, filename, mime_type,
                        plaintext_size, plaintext_sha256, object_key, base_nonce,
                        content_kind, duration_ms, descriptor_bytes
                 FROM messaging_attachment_projections
                 WHERE message_id IN (
                     SELECT message_id FROM messaging_message_projections
                     WHERE conversation_id IN (
                         SELECT conversation_id FROM messaging_conversations
                         WHERE authority_station_id <> ''
                     )
                 )
                 ORDER BY message_id, attachment_id",
            )
            .map_err(|error| error.to_string())?;
        let attachments = attachment_statement
            .query_map([], |row| {
                let descriptor_bytes = row.get::<_, Vec<u8>>(10)?;
                let object = crate::model::chat::EncryptedObjectDescriptor::decode(
                    descriptor_bytes.as_slice(),
                )
                .map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(
                        descriptor_bytes.len(),
                        rusqlite::types::Type::Blob,
                        Box::new(error),
                    )
                })?;
                let attachment_id = row.get::<_, String>(1)?;
                let metadata = AttachmentPlaintextMetadata {
                    attachment_id: attachment_id.clone(),
                    filename: row.get(2)?,
                    mime_type: row.get(3)?,
                    plaintext_size: row.get::<_, i64>(4)?.try_into().map_err(|error| {
                        rusqlite::Error::FromSqlConversionFailure(
                            8,
                            rusqlite::types::Type::Integer,
                            Box::new(error),
                        )
                    })?,
                    plaintext_sha256: row.get(5)?,
                    object_key: row.get(6)?,
                    base_nonce: row.get(7)?,
                    object: Some(object),
                    content_kind: row.get(8)?,
                    duration_ms: row.get::<_, i64>(9)?.try_into().map_err(|error| {
                        rusqlite::Error::FromSqlConversionFailure(
                            9,
                            rusqlite::types::Type::Integer,
                            Box::new(error),
                        )
                    })?,
                    voice_note: None,
                };
                Ok(RecoveryAttachmentMetadata {
                    message_id: row.get(0)?,
                    attachment_id,
                    metadata: metadata.encode_to_vec(),
                })
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        let mut trust_statement = connection
            .prepare(
                "SELECT peer_ptid, fingerprint, verified_at_unix_ms
                 FROM messaging_trust ORDER BY peer_ptid",
            )
            .map_err(|error| error.to_string())?;
        let trust = trust_statement
            .query_map([], |row| {
                Ok(RecoveryTrustRecord {
                    peer_ptid: row.get(0)?,
                    fingerprint: row.get(1)?,
                    verified_at_unix_ms: row.get(2)?,
                })
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        Ok(MessagingRecoveryArchive {
            ptid: ptid.to_string(),
            actor_identity_seed: *actor_identity_seed,
            actor_profile_version,
            conversations,
            messages,
            retention_floors,
            authority_heads,
            redaction_tombstones,
            attachments,
            trust,
        })
    }

    // This method must only target a temporary recovery database. The caller
    // validates it and atomically replaces the profile database afterward.
    pub fn populate_recovery_staging(
        &self,
        archive: &MessagingRecoveryArchive,
    ) -> Result<(), String> {
        super::recovery::validate_archive(archive)?;
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        transaction
            .execute_batch(
                "DELETE FROM messaging_receipt_outbox;
                 DELETE FROM messaging_membership_intents;
                 DELETE FROM messaging_consumption_markers;
                 DELETE FROM messaging_inbox_items;
                 DELETE FROM messaging_lane_cursor;
                 DELETE FROM messaging_authority_heads;
                 DELETE FROM messaging_authority_events;
                 DELETE FROM chat_cleanup_items;
                 DELETE FROM chat_cleanup_journal;
                 DELETE FROM chat_storage_policy;
                 DELETE FROM chat_retention_floor;
                 DELETE FROM message_redaction_tombstones;
                 DELETE FROM messaging_command_outbox;
                 DELETE FROM messaging_interaction_intents;
                 DELETE FROM messaging_command_attempts;
                 DELETE FROM messaging_pending_messages;
                 DELETE FROM messaging_send_intents;
                 DELETE FROM messaging_local_commands;
                 DELETE FROM messaging_one_time_prekeys;
                 DELETE FROM messaging_prekey_bundle;
                 DELETE FROM messaging_recovery_state;
                 DELETE FROM messaging_device_identity;
                 DELETE FROM direct_skipped_message_keys;
                 DELETE FROM direct_session_bootstraps;
                 DELETE FROM direct_sessions;
                 DELETE FROM messaging_mls_applied_transitions;
                 DELETE FROM messaging_mls_pending_transitions;
                 DELETE FROM messaging_mls_key_packages;
                 DELETE FROM messaging_mls_join_provider_pool;
                 DELETE FROM messaging_mls_retired_checkpoints;
                 DELETE FROM messaging_mls_groups;
                 DELETE FROM messaging_mls_actor_identity;
                 DELETE FROM messaging_attachment_transfers;
                 DELETE FROM messaging_attachment_drafts;
                 DELETE FROM messaging_attachment_projections;
                 DELETE FROM messaging_message_search_fts;
                 DELETE FROM messaging_trust;
                 DELETE FROM messaging_conversation_members;
                 DELETE FROM messaging_conversations;
                 DELETE FROM messaging_message_delivery_devices;
                 DELETE FROM messaging_message_projections;",
            )
            .map_err(|error| error.to_string())?;
        for conversation in &archive.conversations {
            transaction
                .execute(
                    "INSERT INTO messaging_conversations(
                        conversation_id, authority_station_id, federation_id,
                        kind, name, description, avatar_object_id, owner_ptid,
                        membership_epoch, mls_epoch, active, updated_at_unix_ms,
                        recovery_ready
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 1)",
                    params![
                        conversation.conversation_id,
                        conversation.authority_station_id,
                        conversation.federation_id,
                        conversation.kind,
                        conversation.name,
                        conversation.description,
                        conversation.avatar_object_id,
                        conversation.owner_ptid,
                        conversation.membership_epoch,
                        conversation.mls_epoch,
                        conversation.active,
                        conversation.updated_at_unix_ms,
                    ],
                )
                .map_err(|error| error.to_string())?;
            for member_ptid in &conversation.member_ptids {
                let role = conversation
                    .member_roles
                    .get(member_ptid)
                    .copied()
                    .ok_or_else(|| {
                        "messaging recovery member role is missing from v4 archive".to_string()
                    })?;
                transaction
                    .execute(
                        "INSERT INTO messaging_conversation_members(
                            conversation_id, ptid, role, active
                         ) VALUES (?1, ?2, ?3, 1)",
                        params![conversation.conversation_id, member_ptid, role],
                    )
                    .map_err(|error| error.to_string())?;
            }
        }
        for message in &archive.messages {
            transaction
                .execute(
                    "INSERT INTO messaging_message_projections(
                        conversation_id, event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext,
                        delivery_state, committed_at_unix_ms,
                        reply_to_message_id, edited_text, edited_at_unix_ms, retracted
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'restored', ?8,
                               NULL, NULL, NULL, ?9)",
                    params![
                        message.conversation_id,
                        message.event_id,
                        message.event_sequence,
                        message.message_id,
                        message.sender_ptid,
                        message.sender_device_id,
                        message.plaintext,
                        message.committed_at_unix_ms,
                        message.retracted,
                    ],
                )
                .map_err(|error| error.to_string())?;
            transaction
                .execute(
                    "INSERT INTO messaging_authority_events(
                        conversation_id, event_id, event_sequence,
                        event_hash, committed_at_unix_ms
                     ) VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![
                        message.conversation_id,
                        message.event_id,
                        message.event_sequence,
                        message.authority_event_hash,
                        message.committed_at_unix_ms,
                    ],
                )
                .map_err(|error| error.to_string())?;
        }
        for tombstone in &archive.redaction_tombstones {
            transaction
                .execute(
                    "INSERT INTO message_redaction_tombstones(
                        conversation_id, message_id, kind, authority_sequence,
                        authority_event_hash, applied_at_unix_ms
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![
                        tombstone.conversation_id,
                        tombstone.message_id,
                        tombstone.kind,
                        tombstone.authority_sequence,
                        tombstone.authority_event_hash,
                        tombstone.applied_at_unix_ms,
                    ],
                )
                .map_err(|error| error.to_string())?;
        }
        for floor in &archive.retention_floors {
            transaction
                .execute(
                    "INSERT INTO chat_retention_floor(
                        station_peer_id, actor_ptid, device_id, conversation_id,
                        pruned_through_sequence, authority_event_hash,
                        policy_cutoff_unix_ms, reason, updated_at_unix_ms
                     ) VALUES(?1, ?2, '', ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![
                        floor.station_peer_id,
                        archive.ptid,
                        floor.conversation_id,
                        floor.pruned_through_sequence,
                        floor.authority_event_hash,
                        floor.policy_cutoff_unix_ms,
                        floor.reason,
                        floor.updated_at_unix_ms,
                    ],
                )
                .map_err(|error| error.to_string())?;
        }
        for head in &archive.authority_heads {
            transaction
                .execute(
                    "INSERT INTO messaging_authority_heads(
                        conversation_id, event_sequence, event_hash, updated_at_unix_ms
                     ) VALUES (?1, ?2, ?3, ?4)",
                    params![
                        head.conversation_id,
                        head.event_sequence,
                        head.event_hash,
                        head.updated_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
        }
        for attachment in &archive.attachments {
            let metadata = AttachmentPlaintextMetadata::decode(attachment.metadata.as_slice())
                .map_err(|_| "messaging recovery attachment metadata is invalid".to_string())?;
            super::private_content::validate_attachment_plaintext_metadata(&metadata)?;
            let object = metadata
                .object
                .as_ref()
                .ok_or_else(|| "messaging recovery attachment descriptor is missing".to_string())?;
            transaction
                .execute(
                    "INSERT INTO messaging_attachment_projections(
                        message_id, attachment_id, object_id, storage_ref,
                        filename, mime_type, content_kind, duration_ms,
                        plaintext_size, plaintext_sha256, object_key, base_nonce, descriptor_bytes,
                        availability_state, local_cache_path
                     ) VALUES (
                        ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13,
                        'remote', NULL
                     )",
                    params![
                        attachment.message_id,
                        attachment.attachment_id,
                        object.object_id,
                        object.storage_ref,
                        metadata.filename,
                        metadata.mime_type,
                        metadata.content_kind,
                        metadata.duration_ms,
                        i64::try_from(metadata.plaintext_size)
                            .map_err(|_| "attachment plaintext size exceeds i64")?,
                        metadata.plaintext_sha256,
                        metadata.object_key,
                        metadata.base_nonce,
                        object.encode_to_vec(),
                    ],
                )
                .map_err(|error| error.to_string())?;
        }
        for message in &archive.messages {
            let attachment_filenames = transaction
                .query_row(
                    "SELECT COALESCE(group_concat(filename, char(10)), '')
                     FROM messaging_attachment_projections
                     WHERE message_id = ?1
                     ORDER BY attachment_id",
                    params![message.message_id],
                    |row| row.get::<_, String>(0),
                )
                .map_err(|error| error.to_string())?;
            transaction
                .execute(
                    "INSERT INTO messaging_message_search_fts(
                        conversation_id, message_id, plaintext, attachment_filenames
                     ) VALUES (?1, ?2, ?3, ?4)",
                    params![
                        message.conversation_id,
                        message.message_id,
                        fts_index_text(&message.plaintext),
                        fts_index_text(&attachment_filenames)
                    ],
                )
                .map_err(|error| error.to_string())?;
        }
        for trust in &archive.trust {
            transaction
                .execute(
                    "INSERT INTO messaging_trust(
                        peer_ptid, fingerprint, verified_at_unix_ms
                     ) VALUES (?1, ?2, ?3)",
                    params![
                        trust.peer_ptid,
                        trust.fingerprint,
                        trust.verified_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
        }
        transaction.commit().map_err(|error| error.to_string())
    }

    pub(super) fn install_in_place_recovery_continuity_from(
        &self,
        source: &Self,
        expected_device_identity: &FreshDeviceIdentityState,
    ) -> Result<(), String> {
        if std::ptr::eq(self, source) {
            return Err("messaging recovery continuity source must be distinct".to_string());
        }
        let source_enrollment = source
            .device_enrollment()?
            .ok_or_else(|| "messaging recovery continuity device is unavailable".to_string())?;
        let (source_signing_seed, source_signing_key_id) =
            source.device_signing_seed()?.ok_or_else(|| {
                "messaging recovery continuity signing key is unavailable".to_string()
            })?;
        if source_enrollment != expected_device_identity.enrollment
            || source_signing_seed.as_slice()
                != expected_device_identity.device_signing_seed.as_slice()
            || source_signing_key_id
                != expected_device_identity
                    .enrollment
                    .certificate
                    .signing_key_id
        {
            return Err("messaging recovery continuity device binding mismatch".to_string());
        }
        let staged_enrollment = self
            .device_enrollment()?
            .ok_or_else(|| "messaging recovery staging device is unavailable".to_string())?;
        let (staged_signing_seed, staged_signing_key_id) = self
            .device_signing_seed()?
            .ok_or_else(|| "messaging recovery staging signing key is unavailable".to_string())?;
        if staged_enrollment != expected_device_identity.enrollment
            || staged_signing_seed.as_slice()
                != expected_device_identity.device_signing_seed.as_slice()
            || staged_signing_key_id
                != expected_device_identity
                    .enrollment
                    .certificate
                    .signing_key_id
        {
            return Err("messaging recovery staging device binding mismatch".to_string());
        }
        let expected_device = expected_device_identity
            .enrollment
            .certificate
            .device
            .as_ref()
            .ok_or_else(|| "messaging recovery continuity endpoint is missing".to_string())?;
        let expected_ptid = actor_device_ptid(expected_device)?;

        let (
            enrollment_status,
            lane_cursor,
            consumption_markers,
            authority_heads,
            direct_prekey_bundle,
            direct_one_time_prekeys,
            mls_actor_identity,
            mls_join_provider_pool,
            mls_key_packages,
            mls_retired_checkpoints,
        ) = {
            let connection = source.connection()?;
            let enrollment_status = connection
                .query_row(
                    "SELECT status FROM messaging_recovery_state WHERE id = 1",
                    [],
                    |row| row.get::<_, String>(0),
                )
                .optional()
                .map_err(|error| error.to_string())?
                .ok_or_else(|| {
                    "messaging recovery continuity enrollment state is unavailable".to_string()
                })?;
            let lane_cursor = connection
                .query_row(
                    "SELECT lane_sequence, consumer_epoch, updated_at_unix_ms
                     FROM messaging_lane_cursor WHERE id = 1",
                    [],
                    |row| {
                        Ok((
                            row.get::<_, i64>(0)?,
                            row.get::<_, i64>(1)?,
                            row.get::<_, i64>(2)?,
                        ))
                    },
                )
                .optional()
                .map_err(|error| error.to_string())?;
            let consumption_markers = {
                let mut statement = connection
                    .prepare(
                        "SELECT item_id, event_id, conversation_id,
                                payload_sha256, consumed_at_unix_ms
                         FROM messaging_consumption_markers
                         ORDER BY consumed_at_unix_ms, item_id",
                    )
                    .map_err(|error| error.to_string())?;
                let rows = statement
                    .query_map([], |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, String>(2)?,
                            row.get::<_, Vec<u8>>(3)?,
                            row.get::<_, i64>(4)?,
                        ))
                    })
                    .map_err(|error| error.to_string())?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(|error| error.to_string())?;
                rows
            };
            let authority_heads = {
                let mut statement = connection
                    .prepare(
                        "SELECT conversation_id, event_sequence, event_hash, updated_at_unix_ms
                         FROM messaging_authority_heads
                         ORDER BY conversation_id",
                    )
                    .map_err(|error| error.to_string())?;
                let rows = statement
                    .query_map([], |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, i64>(1)?,
                            row.get::<_, Vec<u8>>(2)?,
                            row.get::<_, i64>(3)?,
                        ))
                    })
                    .map_err(|error| error.to_string())?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(|error| error.to_string())?;
                rows
            };
            let direct_prekey_bundle = connection
                .query_row(
                    "SELECT signed_prekey_id, signed_prekey_private, state,
                            created_at_unix_ms, one_time_prekey_high_watermark
                     FROM messaging_prekey_bundle WHERE id = 1",
                    [],
                    |row| {
                        Ok(RecoveryDirectPreKeyBundle {
                            signed_prekey_id: row.get(0)?,
                            signed_prekey_private: Zeroizing::new(row.get(1)?),
                            state: row.get(2)?,
                            created_at_unix_ms: row.get(3)?,
                            one_time_prekey_high_watermark: row.get(4)?,
                        })
                    },
                )
                .optional()
                .map_err(|error| error.to_string())?;
            let direct_one_time_prekeys = {
                let mut statement = connection
                    .prepare(
                        "SELECT prekey_id, private_key, state
                         FROM messaging_one_time_prekeys
                         ORDER BY prekey_id",
                    )
                    .map_err(|error| error.to_string())?;
                let rows = statement
                    .query_map([], |row| {
                        Ok(RecoveryOneTimePreKey {
                            prekey_id: row.get(0)?,
                            private_key: Zeroizing::new(row.get(1)?),
                            state: row.get(2)?,
                        })
                    })
                    .map_err(|error| error.to_string())?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(|error| error.to_string())?;
                rows
            };
            let mls_actor_identity = connection
                .query_row(
                    "SELECT ptid, device_id, identity_state
                     FROM messaging_mls_actor_identity WHERE id = 1",
                    [],
                    |row| {
                        Ok(RecoveryMlsActorIdentity {
                            ptid: row.get(0)?,
                            device_id: row.get(1)?,
                            identity_state: Zeroizing::new(row.get(2)?),
                        })
                    },
                )
                .optional()
                .map_err(|error| error.to_string())?;
            let mls_join_provider_pool = connection
                .query_row(
                    "SELECT provider_pool_state, updated_at_unix_ms
                     FROM messaging_mls_join_provider_pool WHERE id = 1",
                    [],
                    |row| {
                        Ok(RecoveryMlsJoinProviderPool {
                            provider_pool_state: Zeroizing::new(row.get(0)?),
                            updated_at_unix_ms: row.get(1)?,
                        })
                    },
                )
                .optional()
                .map_err(|error| error.to_string())?;
            let mls_key_packages = {
                let mut statement = connection
                    .prepare(
                        "SELECT package_id, data, state, created_at_unix_ms
                         FROM messaging_mls_key_packages
                         ORDER BY package_id",
                    )
                    .map_err(|error| error.to_string())?;
                let rows = statement
                    .query_map([], |row| {
                        Ok(RecoveryMlsKeyPackage {
                            package_id: row.get(0)?,
                            data: Zeroizing::new(row.get(1)?),
                            state: row.get(2)?,
                            created_at_unix_ms: row.get(3)?,
                        })
                    })
                    .map_err(|error| error.to_string())?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(|error| error.to_string())?;
                rows
            };
            let mls_retired_checkpoints = {
                let mut statement = connection
                    .prepare(
                        "SELECT conversation_id, transition_id, event_id,
                                retirement_sequence, retirement_hash,
                                endpoint_ptid, endpoint_device_id,
                                membership_epoch, mls_epoch, retired_at_unix_ms
                         FROM messaging_mls_retired_checkpoints
                         ORDER BY conversation_id",
                    )
                    .map_err(|error| error.to_string())?;
                let rows = statement
                    .query_map([], |row| {
                        Ok(RecoveryMlsRetiredCheckpoint {
                            conversation_id: row.get(0)?,
                            transition_id: row.get(1)?,
                            event_id: row.get(2)?,
                            retirement_sequence: row.get(3)?,
                            retirement_hash: row.get(4)?,
                            endpoint_ptid: row.get(5)?,
                            endpoint_device_id: row.get(6)?,
                            membership_epoch: row.get(7)?,
                            mls_epoch: row.get(8)?,
                            retired_at_unix_ms: row.get(9)?,
                        })
                    })
                    .map_err(|error| error.to_string())?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(|error| error.to_string())?;
                rows
            };
            (
                enrollment_status,
                lane_cursor,
                consumption_markers,
                authority_heads,
                direct_prekey_bundle,
                direct_one_time_prekeys,
                mls_actor_identity,
                mls_join_provider_pool,
                mls_key_packages,
                mls_retired_checkpoints,
            )
        };

        if !matches!(
            enrollment_status.as_str(),
            "awaiting_device_enrollment" | "active"
        ) {
            return Err("messaging recovery continuity enrollment state is invalid".to_string());
        }
        if lane_cursor.is_some_and(|(sequence, epoch, updated_at)| {
            sequence < 0 || epoch <= 0 || updated_at <= 0
        }) {
            return Err("messaging recovery continuity lane cursor is invalid".to_string());
        }
        if consumption_markers.iter().any(
            |(item_id, event_id, conversation_id, payload_sha256, consumed_at)| {
                item_id.trim().is_empty()
                    || event_id.trim().is_empty()
                    || conversation_id.trim().is_empty()
                    || payload_sha256.len() != 32
                    || *consumed_at <= 0
            },
        ) {
            return Err("messaging recovery continuity marker is invalid".to_string());
        }
        if authority_heads
            .iter()
            .any(|(conversation_id, sequence, hash, updated_at)| {
                conversation_id.trim().is_empty()
                    || *sequence <= 0
                    || hash.len() != 32
                    || *updated_at <= 0
            })
        {
            return Err("messaging recovery continuity authority head is invalid".to_string());
        }
        match direct_prekey_bundle.as_ref() {
            Some(bundle) => {
                if bundle.signed_prekey_id <= 0
                    || bundle.signed_prekey_private.len() != 32
                    || !matches!(bundle.state.as_str(), "awaiting_publication" | "published")
                    || bundle.created_at_unix_ms <= 0
                    || bundle.one_time_prekey_high_watermark <= 0
                    || i64::try_from(direct_one_time_prekeys.len()).ok()
                        != Some(bundle.one_time_prekey_high_watermark)
                    || direct_one_time_prekeys
                        .iter()
                        .enumerate()
                        .any(|(index, prekey)| {
                            usize::try_from(prekey.prekey_id).ok() != Some(index + 1)
                                || prekey.private_key.len() != 32
                                || !matches!(
                                    prekey.state.as_str(),
                                    "awaiting_publication"
                                        | "available"
                                        | "consumed"
                                        | "awaiting_replenishment"
                                )
                        })
                {
                    return Err(
                        "messaging recovery continuity Direct prekeys are invalid".to_string()
                    );
                }
            }
            None if !direct_one_time_prekeys.is_empty() => {
                return Err(
                    "messaging recovery continuity Direct prekey bundle is missing".to_string(),
                )
            }
            None => {}
        }
        if enrollment_status != "active"
            && (direct_prekey_bundle.is_some() || !mls_key_packages.is_empty())
        {
            return Err(
                "messaging recovery continuity key material requires active enrollment".to_string(),
            );
        }
        if mls_actor_identity.as_ref().is_some_and(|identity| {
            identity.ptid != expected_ptid
                || identity.device_id != expected_device.device_id
                || identity.identity_state.is_empty()
        }) {
            return Err("messaging recovery continuity MLS identity is invalid".to_string());
        }
        if mls_join_provider_pool
            .as_ref()
            .is_some_and(|pool| pool.provider_pool_state.is_empty() || pool.updated_at_unix_ms <= 0)
            || mls_key_packages.iter().any(|package| {
                package.package_id.trim().is_empty()
                    || package.data.is_empty()
                    || !matches!(package.state.as_str(), "awaiting_publication" | "published")
                    || package.created_at_unix_ms <= 0
            })
            || (!mls_key_packages.is_empty()
                && (mls_actor_identity.is_none() || mls_join_provider_pool.is_none()))
        {
            return Err("messaging recovery continuity MLS bootstrap is invalid".to_string());
        }
        if mls_retired_checkpoints.iter().any(|checkpoint| {
            checkpoint.conversation_id.trim().is_empty()
                || checkpoint.transition_id.trim().is_empty()
                || checkpoint.event_id.trim().is_empty()
                || checkpoint.retirement_sequence <= 0
                || checkpoint.retirement_hash.len() != 32
                || checkpoint.endpoint_ptid != expected_ptid
                || checkpoint.endpoint_device_id != expected_device.device_id
                || checkpoint.membership_epoch < 0
                || checkpoint.mls_epoch < 0
                || checkpoint.retired_at_unix_ms <= 0
        }) {
            return Err(
                "messaging recovery continuity MLS retirement checkpoint is invalid".to_string(),
            );
        }

        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let updated = transaction
            .execute(
                "UPDATE messaging_recovery_state SET status = ?1 WHERE id = 1",
                params![enrollment_status],
            )
            .map_err(|error| error.to_string())?;
        if updated != 1 {
            return Err(
                "messaging recovery continuity enrollment state was not installed".to_string(),
            );
        }
        if let Some((lane_sequence, consumer_epoch, updated_at_unix_ms)) = lane_cursor {
            transaction
                .execute(
                    "INSERT INTO messaging_lane_cursor(
                        id, lane_sequence, consumer_epoch, updated_at_unix_ms
                     ) VALUES(1, ?1, ?2, ?3)",
                    params![lane_sequence, consumer_epoch, updated_at_unix_ms],
                )
                .map_err(|error| error.to_string())?;
        }
        for (item_id, event_id, conversation_id, payload_sha256, consumed_at_unix_ms) in
            consumption_markers
        {
            transaction
                .execute(
                    "INSERT INTO messaging_consumption_markers(
                        item_id, event_id, conversation_id,
                        payload_sha256, consumed_at_unix_ms
                     ) VALUES(?1, ?2, ?3, ?4, ?5)",
                    params![
                        item_id,
                        event_id,
                        conversation_id,
                        payload_sha256,
                        consumed_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
        }
        for (conversation_id, event_sequence, event_hash, updated_at_unix_ms) in authority_heads {
            let existing = transaction
                .query_row(
                    "SELECT event_sequence, event_hash
                     FROM messaging_authority_heads
                     WHERE conversation_id = ?1",
                    params![conversation_id],
                    |row| Ok((row.get::<_, i64>(0)?, row.get::<_, Vec<u8>>(1)?)),
                )
                .optional()
                .map_err(|error| error.to_string())?;
            if existing.as_ref().is_some_and(|(sequence, hash)| {
                event_sequence < *sequence || (event_sequence == *sequence && event_hash != *hash)
            }) {
                return Err(
                    "messaging recovery continuity authority head conflicts with archive"
                        .to_string(),
                );
            }
            transaction
                .execute(
                    "INSERT INTO messaging_authority_heads(
                        conversation_id, event_sequence, event_hash, updated_at_unix_ms
                     ) VALUES(?1, ?2, ?3, ?4)
                     ON CONFLICT(conversation_id) DO UPDATE SET
                        event_sequence=excluded.event_sequence,
                        event_hash=excluded.event_hash,
                        updated_at_unix_ms=excluded.updated_at_unix_ms",
                    params![
                        conversation_id,
                        event_sequence,
                        event_hash,
                        updated_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
        }
        if let Some(bundle) = direct_prekey_bundle {
            transaction
                .execute(
                    "INSERT INTO messaging_prekey_bundle(
                        id, signed_prekey_id, signed_prekey_private, state,
                        created_at_unix_ms, one_time_prekey_high_watermark
                     ) VALUES(1, ?1, ?2, ?3, ?4, ?5)",
                    params![
                        bundle.signed_prekey_id,
                        bundle.signed_prekey_private.as_slice(),
                        bundle.state,
                        bundle.created_at_unix_ms,
                        bundle.one_time_prekey_high_watermark
                    ],
                )
                .map_err(|error| error.to_string())?;
        }
        for prekey in direct_one_time_prekeys {
            transaction
                .execute(
                    "INSERT INTO messaging_one_time_prekeys(
                        prekey_id, private_key, state
                     ) VALUES(?1, ?2, ?3)",
                    params![
                        prekey.prekey_id,
                        prekey.private_key.as_slice(),
                        prekey.state
                    ],
                )
                .map_err(|error| error.to_string())?;
        }
        if let Some(identity) = mls_actor_identity {
            transaction
                .execute(
                    "INSERT INTO messaging_mls_actor_identity(
                        id, ptid, device_id, identity_state
                     ) VALUES(1, ?1, ?2, ?3)",
                    params![
                        identity.ptid,
                        identity.device_id,
                        identity.identity_state.as_slice()
                    ],
                )
                .map_err(|error| error.to_string())?;
        }
        if let Some(pool) = mls_join_provider_pool {
            transaction
                .execute(
                    "INSERT INTO messaging_mls_join_provider_pool(
                        id, provider_pool_state, updated_at_unix_ms
                     ) VALUES(1, ?1, ?2)",
                    params![pool.provider_pool_state.as_slice(), pool.updated_at_unix_ms],
                )
                .map_err(|error| error.to_string())?;
        }
        for package in mls_key_packages {
            transaction
                .execute(
                    "INSERT INTO messaging_mls_key_packages(
                        package_id, data, state, created_at_unix_ms
                     ) VALUES(?1, ?2, ?3, ?4)",
                    params![
                        package.package_id,
                        package.data.as_slice(),
                        package.state,
                        package.created_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
        }
        for checkpoint in mls_retired_checkpoints {
            transaction
                .execute(
                    "INSERT INTO messaging_mls_retired_checkpoints(
                        conversation_id, transition_id, event_id,
                        retirement_sequence, retirement_hash,
                        endpoint_ptid, endpoint_device_id,
                        membership_epoch, mls_epoch, retired_at_unix_ms
                     ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                    params![
                        checkpoint.conversation_id,
                        checkpoint.transition_id,
                        checkpoint.event_id,
                        checkpoint.retirement_sequence,
                        checkpoint.retirement_hash,
                        checkpoint.endpoint_ptid,
                        checkpoint.endpoint_device_id,
                        checkpoint.membership_epoch,
                        checkpoint.mls_epoch,
                        checkpoint.retired_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
        }
        transaction.commit().map_err(|error| error.to_string())
    }

    pub(super) fn apply_recovery_reconciliation(
        &self,
        reconciliation: &RecoveryReconciliation,
    ) -> Result<(), String> {
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        for redaction in &reconciliation.redactions {
            let archive_head: Option<i64> = transaction
                .query_row(
                    "SELECT event_sequence FROM messaging_authority_heads
                     WHERE conversation_id = ?1",
                    params![redaction.conversation_id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|error| error.to_string())?;
            if archive_head.is_none_or(|head| redaction.authority_sequence <= head) {
                return Err(
                    "messaging recovery reconciliation redaction is outside replay range"
                        .to_string(),
                );
            }
            let (retracted, hidden_for_actor) = match redaction.kind.as_str() {
                "retracted" => (1, 0),
                "hidden_for_actor" => (0, 1),
                _ => {
                    return Err(
                        "messaging recovery reconciliation redaction kind is invalid".to_string(),
                    )
                }
            };
            transaction
                .execute(
                    "UPDATE messaging_message_projections
                     SET plaintext = '', edited_text = NULL, edited_at_unix_ms = NULL,
                         retracted = MAX(retracted, ?3),
                         hidden_for_actor = MAX(hidden_for_actor, ?4)
                     WHERE conversation_id = ?1 AND message_id = ?2",
                    params![
                        redaction.conversation_id,
                        redaction.message_id,
                        retracted,
                        hidden_for_actor,
                    ],
                )
                .map_err(|error| error.to_string())?;
            transaction
                .execute(
                    "INSERT INTO message_redaction_tombstones(
                        conversation_id, message_id, kind, authority_sequence,
                        authority_event_hash, applied_at_unix_ms
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                     ON CONFLICT(conversation_id, message_id, kind) DO UPDATE SET
                        authority_sequence=excluded.authority_sequence,
                        authority_event_hash=excluded.authority_event_hash,
                        applied_at_unix_ms=excluded.applied_at_unix_ms
                     WHERE excluded.authority_sequence >
                           message_redaction_tombstones.authority_sequence",
                    params![
                        redaction.conversation_id,
                        redaction.message_id,
                        redaction.kind,
                        redaction.authority_sequence,
                        redaction.authority_event_hash,
                        redaction.applied_at_unix_ms,
                    ],
                )
                .map_err(|error| error.to_string())?;
            for (sql, parameters) in [
                (
                    "DELETE FROM messaging_message_search_fts
                     WHERE conversation_id = ?1 AND message_id = ?2",
                    params![redaction.conversation_id, redaction.message_id],
                ),
                (
                    "DELETE FROM messaging_attachment_projections WHERE message_id = ?2",
                    params![redaction.conversation_id, redaction.message_id],
                ),
                (
                    "DELETE FROM messaging_attachment_drafts WHERE message_id = ?2",
                    params![redaction.conversation_id, redaction.message_id],
                ),
                (
                    "DELETE FROM messaging_attachment_transfers
                     WHERE conversation_id = ?1 AND message_id = ?2",
                    params![redaction.conversation_id, redaction.message_id],
                ),
            ] {
                transaction
                    .execute(sql, parameters)
                    .map_err(|error| error.to_string())?;
            }
        }
        transaction.commit().map_err(|error| error.to_string())
    }

    pub(super) fn install_fresh_device_identity(
        &self,
        state: &FreshDeviceIdentityState,
    ) -> Result<(), String> {
        let enrollment = &state.enrollment;
        let certificate = &enrollment.certificate;
        let device = certificate
            .device
            .as_ref()
            .ok_or_else(|| "fresh messaging device identity has no endpoint".to_string())?;
        let ptid = actor_device_ptid(device)?;
        if device.device_id.trim().is_empty()
            || certificate.signing_key_id.trim().is_empty()
            || certificate.actor_identity_public_key.len() != 32
            || certificate.actor_identity_key_fingerprint.len() != 32
            || certificate.device_signing_public_key.len() != 32
            || certificate.observed_profile_version == 0
        {
            return Err("fresh messaging device identity is incomplete".to_string());
        }
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO messaging_device_identity(
                    id, ptid, device_id, device_signing_seed,
                    actor_identity_public_key, actor_identity_key_fingerprint,
                    device_signing_public_key, actor_cross_signature,
                    signing_key_id, profile_version
                 ) VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    ptid,
                    device.device_id,
                    state.device_signing_seed.as_slice(),
                    certificate.actor_identity_public_key,
                    certificate.actor_identity_key_fingerprint,
                    certificate.device_signing_public_key,
                    enrollment.actor_cross_signature.as_slice(),
                    certificate.signing_key_id,
                    i64::try_from(certificate.observed_profile_version)
                        .map_err(|_| "fresh messaging profile version is invalid")?
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "UPDATE chat_retention_floor
                 SET actor_ptid = ?1, device_id = ?2
                 WHERE actor_ptid = ?1 AND device_id = ''",
                params![ptid, device.device_id],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO messaging_recovery_state(id, status)
                 VALUES (1, 'awaiting_device_enrollment')",
                [],
            )
            .map_err(|error| error.to_string())?;
        transaction.commit().map_err(|error| error.to_string())
    }

    pub(super) fn refresh_device_identity(
        &self,
        state: &FreshDeviceIdentityState,
        station_identity_continuity_verified: bool,
    ) -> Result<(), String> {
        let enrollment = &state.enrollment;
        let certificate = &enrollment.certificate;
        let device = certificate
            .device
            .as_ref()
            .ok_or_else(|| "refreshed messaging device identity has no endpoint".to_string())?;
        let ptid = actor_device_ptid(device)?;
        let next_version = i64::try_from(certificate.observed_profile_version)
            .map_err(|_| "refreshed messaging profile version is invalid")?;
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let current = transaction
            .query_row(
                "SELECT ptid, device_id, actor_identity_public_key,
                        actor_identity_key_fingerprint, profile_version
                 FROM messaging_device_identity WHERE id = 1",
                [],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, Vec<u8>>(2)?,
                        row.get::<_, Vec<u8>>(3)?,
                        row.get::<_, i64>(4)?,
                    ))
                },
            )
            .map_err(|error| error.to_string())?;
        if current.0 != ptid || current.1 != device.device_id || next_version < current.4 {
            return Err("refreshed messaging device identity continuity mismatch".to_string());
        }
        let actor_identity_matches = current.2 == certificate.actor_identity_public_key
            && current.3 == certificate.actor_identity_key_fingerprint;
        if !actor_identity_matches && !station_identity_continuity_verified {
            return Err("refreshed messaging device identity continuity mismatch".to_string());
        }
        if actor_identity_matches && next_version == current.4 {
            return Ok(());
        }
        let changed = transaction
            .execute(
                "UPDATE messaging_device_identity
                 SET actor_identity_public_key = ?1,
                     actor_identity_key_fingerprint = ?2,
                     device_signing_seed = ?3,
                     device_signing_public_key = ?4,
                     actor_cross_signature = ?5,
                     signing_key_id = ?6,
                     profile_version = ?7
                 WHERE id = 1 AND profile_version = ?8",
                params![
                    certificate.actor_identity_public_key,
                    certificate.actor_identity_key_fingerprint,
                    state.device_signing_seed.as_slice(),
                    certificate.device_signing_public_key,
                    enrollment.actor_cross_signature.as_slice(),
                    certificate.signing_key_id,
                    next_version,
                    current.4,
                ],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("refreshed messaging profile version changed concurrently".to_string());
        }
        transaction
            .execute(
                "UPDATE messaging_recovery_state
                 SET status = 'awaiting_device_enrollment'
                 WHERE id = 1",
                [],
            )
            .map_err(|error| error.to_string())?;
        transaction.commit().map_err(|error| error.to_string())
    }

    pub fn commit_direct_receive(
        &self,
        input: &DirectReceiveCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
        self.commit_direct_receive_inner(input, ReceiveFailPoint::None)
    }

    fn commit_direct_receive_inner(
        &self,
        input: &DirectReceiveCommit<'_>,
        fail_point: ReceiveFailPoint,
    ) -> Result<ReceiveCommitResult, String> {
        validate_direct_receive(input)?;
        let core = direct_receive_core(input);
        self.commit_receive_core(&core, fail_point, |transaction| {
            if let Some(prekey_id) = input.consumed_one_time_prekey_id {
                let changed = transaction
                    .execute(
                        "UPDATE messaging_one_time_prekeys SET state = 'consumed'
                         WHERE prekey_id = ?1
                           AND state IN ('available', 'awaiting_replenishment')",
                        params![prekey_id],
                    )
                    .map_err(|error| error.to_string())?;
                if changed != 1 {
                    return Err("messaging one-time prekey was not consumed".to_string());
                }
            }
            upsert_direct_session(transaction, input.session)?;
            for skipped in input.new_skipped {
                transaction
                    .execute(
                        "INSERT OR IGNORE INTO direct_skipped_message_keys(
                            session_id, peer_ratchet_public_key, counter, message_key
                         ) VALUES (?1, ?2, ?3, ?4)",
                        params![
                            skipped.session_id,
                            skipped.peer_pub.as_slice(),
                            i64::from(skipped.counter),
                            skipped.message_key.as_slice()
                        ],
                    )
                    .map_err(|error| error.to_string())?;
            }
            if let Some((peer_public, counter)) = input.consumed_skipped {
                transaction
                    .execute(
                        "DELETE FROM direct_skipped_message_keys
                         WHERE session_id = ?1
                           AND peer_ratchet_public_key = ?2
                           AND counter = ?3",
                        params![
                            input.session.session_id,
                            peer_public.as_slice(),
                            i64::from(counter)
                        ],
                    )
                    .map_err(|error| error.to_string())?;
            }
            Ok(())
        })
    }

    /// Atomic commit for a Direct-encrypted message edit.
    /// Persists ratchet state advancement, skipped keys, consumption marker,
    /// and the edit UPDATE in a single transaction.
    pub fn commit_direct_edit(
        &self,
        input: &DirectEditCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
        if input.message_id.trim().is_empty() || input.edited_at_unix_ms <= 0 {
            return Err(
                "messaging direct edit requires message_id and valid timestamp".to_string(),
            );
        }
        let core = ReceiveCommitCore {
            item_id: input.item_id,
            event_id: input.event_id,
            conversation_id: input.conversation_id,
            lane_sequence: input.lane_sequence,
            consumer_epoch: input.consumer_epoch,
            payload_sha256: input.payload_sha256,
            event_hash: input.event_hash,
            previous_event_hash: input.previous_event_hash,
            event_sequence: input.event_sequence,
            allow_join_checkpoint: false,
            projection: None,
            receipt_id: input.receipt_id,
            receipt_bytes: input.receipt_bytes,
            consumed_at_unix_ms: input.consumed_at_unix_ms,
        };
        self.commit_receive_core(&core, ReceiveFailPoint::None, |transaction| {
            if let Some(prekey_id) = input.consumed_one_time_prekey_id {
                let changed = transaction
                    .execute(
                        "UPDATE messaging_one_time_prekeys SET state = 'consumed'
                         WHERE prekey_id = ?1
                           AND state IN ('available', 'awaiting_replenishment')",
                        params![prekey_id],
                    )
                    .map_err(|error| error.to_string())?;
                if changed != 1 {
                    return Err("messaging one-time prekey was not consumed".to_string());
                }
            }
            upsert_direct_session(transaction, input.session)?;
            for skipped in input.new_skipped {
                transaction
                    .execute(
                        "INSERT OR IGNORE INTO direct_skipped_message_keys(
                            session_id, peer_ratchet_public_key, counter, message_key
                         ) VALUES (?1, ?2, ?3, ?4)",
                        params![
                            skipped.session_id,
                            skipped.peer_pub.as_slice(),
                            i64::from(skipped.counter),
                            skipped.message_key.as_slice()
                        ],
                    )
                    .map_err(|error| error.to_string())?;
            }
            if let Some((peer_public, counter)) = input.consumed_skipped {
                transaction
                    .execute(
                        "DELETE FROM direct_skipped_message_keys
                         WHERE session_id = ?1
                           AND peer_ratchet_public_key = ?2
                           AND counter = ?3",
                        params![
                            input.session.session_id,
                            peer_public.as_slice(),
                            i64::from(counter)
                        ],
                    )
                    .map_err(|error| error.to_string())?;
            }
            // Apply the edit to the existing message projection within the same transaction.
            let changed = transaction
                .execute(
                    "UPDATE messaging_message_projections
                     SET edited_text = ?1, edited_at_unix_ms = ?2
                     WHERE message_id = ?3 AND conversation_id = ?4",
                    params![
                        input.edited_text,
                        input.edited_at_unix_ms,
                        input.message_id,
                        input.conversation_id
                    ],
                )
                .map_err(|error| error.to_string())?;
            if changed == 0 {
                return Err("messaging direct edit target message not found".to_string());
            }
            refresh_message_search_index(transaction, input.conversation_id, input.message_id)?;
            Ok(())
        })
    }

    pub fn commit_public_event(
        &self,
        input: &PublicEventReceiveCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
        validate_public_event_receive(input)?;
        let core = public_event_receive_core(input);
        self.commit_receive_core(&core, ReceiveFailPoint::None, |transaction| {
            let pending = transaction
                .query_row(
                    "SELECT p.conversation_id, p.message_id, p.sender_ptid,
                            p.sender_device_id, p.plaintext,
                            COALESCE(p.mentions_json, '')
                     FROM messaging_command_attempts a
                     JOIN messaging_pending_messages p
                       ON p.conversation_id = a.conversation_id
                      AND p.message_id = a.message_id
                     WHERE a.command_id = ?1",
                    params![input.command_id],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, String>(2)?,
                            row.get::<_, String>(3)?,
                            row.get::<_, String>(4)?,
                            row.get::<_, String>(5)?,
                        ))
                    },
                )
                .optional()
                .map_err(|error| error.to_string())?
                .ok_or_else(|| "messaging pending sender projection is unavailable".to_string())?;
            if pending.0 != input.conversation_id
                || pending.1 != input.message_id
                || pending.2 != input.sender_ptid
                || pending.3 != input.sender_device_id
            {
                return Err("messaging public-event pending projection mismatch".to_string());
            }
            let attachment_metadata = load_attachment_metadata(transaction, input.message_id)?;
            let private_descriptors = attachment_metadata
                .iter()
                .map(|attachment| attachment.object.clone())
                .collect::<Option<Vec<_>>>()
                .ok_or_else(|| "messaging sender attachment descriptor is missing".to_string())?;
            if private_descriptors != input.attachments {
                return Err("messaging public-event attachment descriptor mismatch".to_string());
            }
            let private_content = super::private_content::encode_message_private_content(
                &pending.4,
                &attachment_metadata,
            )?;
            persist_sender_content(
                transaction,
                input.conversation_id,
                input.message_id,
                &pending.4,
                &attachment_metadata,
                &private_content,
            )?;
            transaction
                .execute(
                    "INSERT INTO messaging_message_projections(
                        conversation_id, event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext,
                        delivery_state, committed_at_unix_ms,
                        reply_to_message_id, thread_root_message_id,
                        edited_text, edited_at_unix_ms, retracted, mentions_json
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'accepted', ?8,
                               ?9, ?10, NULL, NULL, 0, ?11)",
                    params![
                        input.conversation_id,
                        input.event_id,
                        input.event_sequence,
                        input.message_id,
                        input.sender_ptid,
                        input.sender_device_id,
                        pending.4,
                        input.committed_at_unix_ms,
                        input.reply_to_message_id,
                        input.thread_root_message_id,
                        pending.5,
                    ],
                )
                .map_err(|error| error.to_string())?;
            let deleted = transaction
                .execute(
                    "DELETE FROM messaging_pending_messages
                     WHERE conversation_id = ?1 AND message_id = ?2",
                    params![input.conversation_id, input.message_id],
                )
                .map_err(|error| error.to_string())?;
            let attempt_updated = transaction
                .execute(
                    "UPDATE messaging_command_attempts SET state = 'committed'
                     WHERE command_id = ?1",
                    params![input.command_id],
                )
                .map_err(|error| error.to_string())?;
            let command_updated = transaction
                .execute(
                    "UPDATE messaging_local_commands
                     SET state = 'committed'
                     WHERE command_id = ?1
                       AND state IN (
                           'prepared', 'submitted', 'failed', 'superseded', 'committed'
                       )",
                    params![input.command_id],
                )
                .map_err(|error| error.to_string())?;
            let outbox_updated = transaction
                .execute(
                    "UPDATE messaging_command_outbox
                     SET state = 'committed', last_error_code = ''
                     WHERE command_id = ?1
                       AND state IN (
                           'pending', 'retry_wait', 'submitted',
                           'failed', 'superseded', 'committed'
                       )",
                    params![input.command_id],
                )
                .map_err(|error| error.to_string())?;
            if deleted != 1 || attempt_updated != 1 || command_updated != 1 || outbox_updated != 1 {
                return Err("messaging public-event command transition mismatch".to_string());
            }
            Ok(())
        })
    }

    /// Atomic receive for a non-E2EE Station service-plaintext message.
    pub fn commit_service_plaintext_receive(
        &self,
        input: &ServicePlaintextReceiveCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
        validate_service_plaintext_receive(input)?;
        let projection = MessageProjection {
            conversation_id: input.conversation_id.to_string(),
            event_id: input.event_id.to_string(),
            event_sequence: input.event_sequence,
            message_id: input.message_id.to_string(),
            sender_ptid: input.sender_ptid.to_string(),
            sender_device_id: input.sender_device_id.to_string(),
            plaintext: input.fallback_text.to_string(),
            attachments: Vec::new(),
            committed_at_unix_ms: input.committed_at_unix_ms,
            reply_to_message_id: None,
            thread_root_message_id: None,
            edited_text: None,
            edited_at_unix_ms: None,
            retracted: false,
            mentions: Default::default(),
        };
        let core = ReceiveCommitCore {
            item_id: input.item_id,
            event_id: input.event_id,
            conversation_id: input.conversation_id,
            lane_sequence: input.lane_sequence,
            consumer_epoch: input.consumer_epoch,
            payload_sha256: input.payload_sha256,
            event_hash: input.event_hash,
            previous_event_hash: input.previous_event_hash,
            event_sequence: input.event_sequence,
            allow_join_checkpoint: false,
            projection: Some(&projection),
            receipt_id: input.receipt_id,
            receipt_bytes: input.receipt_bytes,
            consumed_at_unix_ms: input.consumed_at_unix_ms,
        };
        self.commit_receive_core(&core, ReceiveFailPoint::None, |transaction| {
            transaction
                .execute(
                    "INSERT INTO messaging_service_messages(
                        conversation_id, event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, fallback_text,
                        source_namespace, content_bytes, source_context_bytes,
                        committed_at_unix_ms
                     ) VALUES (
                        ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11
                     )",
                    params![
                        input.conversation_id,
                        input.event_id,
                        input.event_sequence,
                        input.message_id,
                        input.sender_ptid,
                        input.sender_device_id,
                        input.fallback_text,
                        input.service_message.source_namespace,
                        input.service_message.content_bytes,
                        input.service_message.source_context_bytes,
                        input.committed_at_unix_ms,
                    ],
                )
                .map_err(|error| error.to_string())?;
            Ok(())
        })
    }

    /// Common service-content rows ordered on the authority sequence.
    pub fn service_messages_for_conversation(
        &self,
        conversation_id: &str,
    ) -> Result<Vec<ServiceMessageRow>, String> {
        if conversation_id.trim().is_empty() {
            return Err("messaging service conversation ID is required".to_string());
        }
        let connection = self.connection()?;
        let mut statement = connection
            .prepare(
                "SELECT event_id, event_sequence, message_id, sender_ptid,
                        fallback_text, source_namespace, content_bytes,
                        source_context_bytes, committed_at_unix_ms
                 FROM messaging_service_messages
                 WHERE conversation_id = ?1
                 ORDER BY event_sequence ASC, message_id ASC",
            )
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map(params![conversation_id], |row| {
                Ok(ServiceMessageRow {
                    event_id: row.get(0)?,
                    event_sequence: row.get(1)?,
                    message_id: row.get(2)?,
                    sender_ptid: row.get(3)?,
                    fallback_text: row.get(4)?,
                    source_namespace: row.get(5)?,
                    content_bytes: row.get(6)?,
                    source_context_bytes: row.get(7)?,
                    committed_at_unix_ms: row.get(8)?,
                })
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        Ok(rows)
    }

    /// Observe-only commit for an endpoint payload kind this build does not
    /// understand: the item is durably consumed and the authority hash chain
    /// advances, but no message projection is created.
    pub fn commit_skipped_endpoint_payload(
        &self,
        input: &SkippedEndpointReceiveCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
        let core = ReceiveCommitCore {
            item_id: input.item_id,
            event_id: input.event_id,
            conversation_id: input.conversation_id,
            lane_sequence: input.lane_sequence,
            consumer_epoch: input.consumer_epoch,
            payload_sha256: input.payload_sha256,
            event_hash: input.event_hash,
            previous_event_hash: input.previous_event_hash,
            event_sequence: input.event_sequence,
            allow_join_checkpoint: false,
            projection: None,
            receipt_id: input.receipt_id,
            receipt_bytes: input.receipt_bytes,
            consumed_at_unix_ms: input.consumed_at_unix_ms,
        };
        self.commit_receive_core(&core, ReceiveFailPoint::None, |_| Ok(()))
    }

    /// Dead-letter a claimed inbox item whose content failed deterministic
    /// validation. Records the rejection, writes the consumption marker and
    /// advances the lane cursor without touching the authority hash chain or
    /// creating a projection, so the drain can ack past a poison item.
    pub fn commit_rejected_endpoint_payload(
        &self,
        input: &RejectedItemReceiveCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
        if input.item_id.trim().is_empty()
            || input.event_id.trim().is_empty()
            || input.conversation_id.trim().is_empty()
            || input.lane_sequence <= 0
            || input.consumer_epoch == 0
            || input.payload_sha256.len() != 32
            || input.reject_code.trim().is_empty()
            || input.receipt_id.trim().is_empty()
            || input.receipt_bytes.is_empty()
            || input.rejected_at_unix_ms <= 0
        {
            return Err("messaging rejected-item receive input is incomplete".to_string());
        }
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;

        let existing_hash = transaction
            .query_row(
                "SELECT payload_sha256 FROM messaging_consumption_markers WHERE item_id = ?1",
                params![input.item_id],
                |row| row.get::<_, Vec<u8>>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        if let Some(existing_hash) = existing_hash {
            if existing_hash == input.payload_sha256 {
                return Ok(ReceiveCommitResult::AlreadyCommitted);
            }
            return Err("messaging consumption marker payload hash mismatch".to_string());
        }

        let claimed = transaction
            .query_row(
                "SELECT event_id, conversation_id, lane_sequence, consumer_epoch, payload_sha256
                 FROM messaging_inbox_items WHERE item_id = ?1 AND state = 'claimed'",
                params![input.item_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, i64>(2)?,
                        row.get::<_, i64>(3)?,
                        row.get::<_, Vec<u8>>(4)?,
                    ))
                },
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "messaging claimed inbox item is unavailable".to_string())?;
        if claimed.0 != input.event_id
            || claimed.1 != input.conversation_id
            || claimed.2 != input.lane_sequence
            || claimed.3
                != i64::try_from(input.consumer_epoch)
                    .map_err(|_| "consumer epoch exceeds i64".to_string())?
            || claimed.4 != input.payload_sha256
        {
            return Err("messaging claimed inbox item binding mismatch".to_string());
        }

        let cursor = transaction
            .query_row(
                "SELECT lane_sequence, consumer_epoch FROM messaging_lane_cursor WHERE id = 1",
                [],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        let epoch = i64::try_from(input.consumer_epoch)
            .map_err(|_| "consumer epoch exceeds i64".to_string())?;
        if input.lane_sequence != cursor.map(|value| value.0 + 1).unwrap_or(1)
            || cursor.map(|value| epoch < value.1).unwrap_or(false)
        {
            return Err("messaging receive is not the next fenced lane item".to_string());
        }

        transaction
            .execute(
                "INSERT INTO messaging_rejected_items(
                    item_id, event_id, conversation_id, lane_sequence,
                    consumer_epoch, payload_sha256, reject_code, reject_detail,
                    receipt_id, receipt_bytes, rejected_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                params![
                    input.item_id,
                    input.event_id,
                    input.conversation_id,
                    input.lane_sequence,
                    epoch,
                    input.payload_sha256,
                    input.reject_code,
                    input.reject_detail,
                    input.receipt_id,
                    input.receipt_bytes,
                    input.rejected_at_unix_ms,
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO messaging_consumption_markers(
                    item_id, event_id, conversation_id, payload_sha256, consumed_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    input.item_id,
                    input.event_id,
                    input.conversation_id,
                    input.payload_sha256,
                    input.rejected_at_unix_ms,
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO messaging_lane_cursor(id, lane_sequence, consumer_epoch, updated_at_unix_ms)
                 VALUES (1, ?1, ?2, ?3)
                 ON CONFLICT(id) DO UPDATE SET
                    lane_sequence=excluded.lane_sequence,
                    consumer_epoch=excluded.consumer_epoch,
                    updated_at_unix_ms=excluded.updated_at_unix_ms",
                params![input.lane_sequence, epoch, input.rejected_at_unix_ms],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "UPDATE messaging_inbox_items SET state = 'rejected' WHERE item_id = ?1",
                params![input.item_id],
            )
            .map_err(|error| error.to_string())?;
        transaction.commit().map_err(|error| error.to_string())?;
        Ok(ReceiveCommitResult::Committed)
    }

    pub fn commit_interaction_event(
        &self,
        input: &InteractionReceiveCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
        if input.message_id.trim().is_empty() {
            return Err("messaging interaction target message is required".to_string());
        }
        let redaction = match input.mutation {
            InteractionMutation::Retract => Some(MessageRedactionKind::Retracted),
            InteractionMutation::HideForActor => Some(MessageRedactionKind::HiddenForActor),
            _ => None,
        }
        .map(|kind| {
            prepare_message_redaction(MessageRedactionInput {
                event_id: input.event_id,
                conversation_id: input.conversation_id,
                message_id: input.message_id,
                kind,
                authority_sequence: input.event_sequence,
                authority_event_hash: input.event_hash,
                applied_at_unix_ms: input.consumed_at_unix_ms,
            })
            .map_err(|error| error.to_string())
        })
        .transpose()?;
        let redaction_cleanup = redaction
            .as_ref()
            .map(|plan| self.prepare_message_redaction_cleanup(plan))
            .transpose()?;
        let core = ReceiveCommitCore {
            item_id: input.item_id,
            event_id: input.event_id,
            conversation_id: input.conversation_id,
            lane_sequence: input.lane_sequence,
            consumer_epoch: input.consumer_epoch,
            payload_sha256: input.payload_sha256,
            event_hash: input.event_hash,
            previous_event_hash: input.previous_event_hash,
            event_sequence: input.event_sequence,
            allow_join_checkpoint: false,
            projection: None,
            receipt_id: input.receipt_id,
            receipt_bytes: input.receipt_bytes,
            consumed_at_unix_ms: input.consumed_at_unix_ms,
        };
        self.commit_receive_core(&core, ReceiveFailPoint::None, |transaction| {
            if let Some(session_state) = input.mls_session_state {
                if session_state.is_empty() || input.membership_epoch < 0 || input.mls_epoch < 0 {
                    return Err("messaging interaction MLS state is incomplete".to_string());
                }
                transaction
                    .execute(
                        "INSERT INTO messaging_mls_groups(
                            conversation_id, session_state, membership_epoch,
                            mls_epoch, updated_at_unix_ms
                         ) VALUES (?1, ?2, ?3, ?4, ?5)
                         ON CONFLICT(conversation_id) DO UPDATE SET
                            session_state=excluded.session_state,
                            membership_epoch=excluded.membership_epoch,
                            mls_epoch=excluded.mls_epoch,
                            updated_at_unix_ms=excluded.updated_at_unix_ms",
                        params![
                            input.conversation_id,
                            session_state,
                            input.membership_epoch,
                            input.mls_epoch,
                            input.consumed_at_unix_ms
                        ],
                    )
                    .map_err(|error| error.to_string())?;
            }
            let message_exists = transaction
                .query_row(
                    "SELECT EXISTS(
                        SELECT 1 FROM messaging_message_projections
                        WHERE conversation_id = ?1 AND message_id = ?2
                    )",
                    params![input.conversation_id, input.message_id],
                    |row| row.get::<_, bool>(0),
                )
                .map_err(|error| error.to_string())?;
            if !message_exists
                && redaction.is_none()
                && !matches!(&input.mutation, InteractionMutation::ObserveOnly)
            {
                return Err("messaging interaction target message not found".to_string());
            }
            match &input.mutation {
                InteractionMutation::ObserveOnly => {}
                InteractionMutation::Edit {
                    edited_text,
                    edited_at_unix_ms,
                } => {
                    if *edited_at_unix_ms <= 0 {
                        return Err("messaging edit timestamp is invalid".to_string());
                    }
                    let durable_edited_text = if edited_text.is_empty() {
                        transaction
                            .query_row(
                                "SELECT edited_text FROM messaging_interaction_intents
                                 WHERE command_id = ?1 AND interaction_kind = 'edit'",
                                params![input.command_id],
                                |row| row.get::<_, Option<String>>(0),
                            )
                            .optional()
                            .map_err(|error| error.to_string())?
                            .flatten()
                    } else {
                        Some((*edited_text).to_string())
                    };
                    let edited_text = durable_edited_text.ok_or_else(|| {
                        "messaging sender edit content is unavailable".to_string()
                    })?;
                    transaction
                        .execute(
                            "UPDATE messaging_message_projections
                             SET edited_text = ?1, edited_at_unix_ms = ?2
                             WHERE conversation_id = ?3 AND message_id = ?4",
                            params![
                                edited_text,
                                edited_at_unix_ms,
                                input.conversation_id,
                                input.message_id
                            ],
                        )
                        .map_err(|error| error.to_string())?;
                    refresh_message_search_index(
                        transaction,
                        input.conversation_id,
                        input.message_id,
                    )?;
                }
                InteractionMutation::Retract | InteractionMutation::HideForActor => {
                    apply_message_redaction(
                        transaction,
                        redaction
                            .as_ref()
                            .ok_or_else(|| "messaging redaction plan is missing".to_string())?,
                        redaction_cleanup.as_ref().ok_or_else(|| {
                            "messaging redaction cleanup plan is missing".to_string()
                        })?,
                    )?;
                }
                InteractionMutation::Moderate {
                    moderator_ptid,
                    reason_code,
                    moderated_at_unix_ms,
                } => {
                    if moderator_ptid.trim().is_empty()
                        || reason_code.trim().is_empty()
                        || *moderated_at_unix_ms <= 0
                    {
                        return Err("messaging moderation event is incomplete".to_string());
                    }
                    let changed = transaction
                        .execute(
                            "UPDATE messaging_message_projections
                             SET moderated = 1, moderation_reason_code = ?1
                             WHERE conversation_id = ?2 AND message_id = ?3",
                            params![reason_code, input.conversation_id, input.message_id],
                        )
                        .map_err(|error| error.to_string())?;
                    if changed != 1 {
                        return Err("messaging moderation target message not found".to_string());
                    }
                    transaction
                        .execute(
                            "DELETE FROM messaging_message_search_fts
                             WHERE conversation_id = ?1 AND message_id = ?2",
                            params![input.conversation_id, input.message_id],
                        )
                        .map_err(|error| error.to_string())?;
                }
                InteractionMutation::Reaction {
                    actor_ptid,
                    reaction,
                    removed,
                    created_at_unix_ms,
                } => {
                    if actor_ptid.trim().is_empty()
                        || reaction.trim().is_empty()
                        || *created_at_unix_ms <= 0
                    {
                        return Err("messaging reaction is incomplete".to_string());
                    }
                    if *removed {
                        transaction.execute(
                            "DELETE FROM message_reactions
                             WHERE message_id = ?1 AND actor_ptid = ?2 AND reaction = ?3",
                            params![input.message_id, actor_ptid, reaction],
                        )
                    } else {
                        transaction.execute(
                            "INSERT OR IGNORE INTO message_reactions(
                                message_id, actor_ptid, reaction, created_at_unix_ms
                             ) VALUES (?1, ?2, ?3, ?4)",
                            params![input.message_id, actor_ptid, reaction, created_at_unix_ms],
                        )
                    }
                    .map_err(|error| error.to_string())?;
                }
                InteractionMutation::Pin {
                    actor_ptid,
                    removed,
                    pinned_at_unix_ms,
                } => {
                    if actor_ptid.trim().is_empty() || *pinned_at_unix_ms <= 0 {
                        return Err("messaging pin is incomplete".to_string());
                    }
                    if *removed {
                        transaction.execute(
                            "DELETE FROM message_pins
                             WHERE conversation_id = ?1 AND message_id = ?2",
                            params![input.conversation_id, input.message_id],
                        )
                    } else {
                        transaction.execute(
                            "INSERT OR REPLACE INTO message_pins(
                                conversation_id, message_id, actor_ptid, pinned_at_unix_ms
                             ) VALUES (?1, ?2, ?3, ?4)",
                            params![
                                input.conversation_id,
                                input.message_id,
                                actor_ptid,
                                pinned_at_unix_ms
                            ],
                        )
                    }
                    .map_err(|error| error.to_string())?;
                }
            }
            let local_command_exists = transaction
                .query_row(
                    "SELECT EXISTS(
                        SELECT 1 FROM messaging_interaction_intents
                        WHERE command_id = ?1
                    )",
                    params![input.command_id],
                    |row| row.get::<_, bool>(0),
                )
                .map_err(|error| error.to_string())?;
            if local_command_exists {
                for table in [
                    "messaging_local_commands",
                    "messaging_command_outbox",
                    "messaging_command_attempts",
                    "messaging_interaction_intents",
                ] {
                    let changed = transaction
                        .execute(
                            &format!(
                                "UPDATE {table} SET state = 'committed' WHERE command_id = ?1"
                            ),
                            params![input.command_id],
                        )
                        .map_err(|error| error.to_string())?;
                    if changed != 1 {
                        return Err("messaging interaction command transition mismatch".to_string());
                    }
                }
            }
            Ok(())
        })
    }

    pub fn commit_conversation_state(
        &self,
        input: &ConversationStateReceiveCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
        self.commit_conversation_state_inner(input, None)
    }

    pub fn commit_member_authority_state(
        &self,
        input: &MemberAuthorityReceiveCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
        self.commit_conversation_state_inner(&input.state, Some(input))
    }

    fn commit_conversation_state_inner(
        &self,
        input: &ConversationStateReceiveCommit<'_>,
        member_authority: Option<&MemberAuthorityReceiveCommit<'_>>,
    ) -> Result<ReceiveCommitResult, String> {
        validate_conversation_state_receive(input)?;
        let core = conversation_state_receive_core(input);
        self.commit_receive_core(&core, ReceiveFailPoint::None, |transaction| {
            if let Some(member) = member_authority {
                if validate_member_authority_projection_commit(transaction, member)? {
                    apply_accepted_command_result(transaction, member.command_id)?;
                }
            }
            transaction
                .execute(
                    "INSERT INTO messaging_conversations(
                        conversation_id, authority_station_id, federation_id,
                        kind, name, description, avatar_object_id, owner_ptid,
                        membership_epoch, mls_epoch, active, updated_at_unix_ms
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
                     ON CONFLICT(conversation_id) DO UPDATE SET
                        authority_station_id=excluded.authority_station_id,
                        federation_id=excluded.federation_id,
                        kind=excluded.kind,
                        name=excluded.name,
                        description=excluded.description,
                        avatar_object_id=excluded.avatar_object_id,
                        owner_ptid=excluded.owner_ptid,
                        membership_epoch=excluded.membership_epoch,
                        mls_epoch=excluded.mls_epoch,
                        active=excluded.active,
                        updated_at_unix_ms=excluded.updated_at_unix_ms",
                    params![
                        input.projection.conversation_id,
                        input.projection.authority_station_id,
                        input.projection.federation_id,
                        input.projection.kind,
                        input.projection.name,
                        input.projection.description,
                        input.projection.avatar_object_id,
                        input.projection.owner_ptid,
                        input.projection.membership_epoch,
                        input.projection.mls_epoch,
                        input.projection.active,
                        input.projection.updated_at_unix_ms,
                    ],
                )
                .map_err(|error| error.to_string())?;
            transaction
                .execute(
                    "UPDATE messaging_conversation_members SET active = 0
                     WHERE conversation_id = ?1",
                    params![input.conversation_id],
                )
                .map_err(|error| error.to_string())?;
            for member in &input.projection.members {
                transaction
                    .execute(
                        "INSERT INTO messaging_conversation_members(
                            conversation_id, ptid, role, home_station_peer_id,
                            muted, muted_until_unix_ms, active
                         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1)
                         ON CONFLICT(conversation_id, ptid) DO UPDATE SET
                            role=excluded.role,
                            home_station_peer_id=excluded.home_station_peer_id,
                            muted=excluded.muted,
                            muted_until_unix_ms=excluded.muted_until_unix_ms,
                            active=1",
                        params![
                            input.conversation_id,
                            member.ptid,
                            member.role,
                            member.home_station_peer_id,
                            member.muted,
                            member.muted_until_unix_ms,
                        ],
                    )
                    .map_err(|error| error.to_string())?;
            }
            Ok(())
        })
    }

    pub fn commit_conversation_mutation_event(
        &self,
        input: &ConversationMutationReceiveCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
        if input.command_id.trim().is_empty() || input.membership_epoch <= 0 || input.mls_epoch < 0
        {
            return Err("messaging Conversation mutation event is incomplete".to_string());
        }
        let core = ReceiveCommitCore {
            item_id: input.item_id,
            event_id: input.event_id,
            conversation_id: input.conversation_id,
            lane_sequence: input.lane_sequence,
            consumer_epoch: input.consumer_epoch,
            payload_sha256: input.payload_sha256,
            event_hash: input.event_hash,
            previous_event_hash: input.previous_event_hash,
            event_sequence: input.event_sequence,
            allow_join_checkpoint: false,
            projection: None,
            receipt_id: input.receipt_id,
            receipt_bytes: input.receipt_bytes,
            consumed_at_unix_ms: input.consumed_at_unix_ms,
        };
        self.commit_receive_core(&core, ReceiveFailPoint::None, |transaction| {
            let local_intent = transaction
                .query_row(
                    "SELECT intent.intent_kind, command.command_bytes
                 FROM messaging_conversation_command_intents intent
                 JOIN messaging_local_commands command ON command.command_id = intent.command_id
                 WHERE intent.command_id = ?1",
                    params![input.command_id],
                    |row| Ok((row.get::<_, String>(0)?, row.get::<_, Vec<u8>>(1)?)),
                )
                .optional()
                .map_err(|error| error.to_string())?;
            if let Some((kind, bytes)) = local_intent.as_ref() {
                validate_conversation_mutation_readback(input, kind, bytes)?;
                apply_accepted_command_result(transaction, input.command_id)?;
            }
            let changed = match &input.mutation {
                ConversationMutation::Update {
                    name,
                    description,
                    avatar_object_id,
                } => {
                    if name.is_none() && description.is_none() && avatar_object_id.is_none() {
                        return Err("messaging Conversation update is empty".to_string());
                    }
                    transaction.execute(
                        "UPDATE messaging_conversations
                         SET name = COALESCE(?2, name),
                             description = COALESCE(?3, description),
                             avatar_object_id = COALESCE(?4, avatar_object_id),
                             membership_epoch = ?5, mls_epoch = ?6, updated_at_unix_ms = ?7
                         WHERE conversation_id = ?1 AND active = 1",
                        params![
                            input.conversation_id,
                            name,
                            description,
                            avatar_object_id,
                            input.membership_epoch,
                            input.mls_epoch,
                            input.consumed_at_unix_ms
                        ],
                    )
                }
                ConversationMutation::Dissolve => transaction.execute(
                    "UPDATE messaging_conversations SET active = 0,
                        membership_epoch = ?2, mls_epoch = ?3, updated_at_unix_ms = ?4
                     WHERE conversation_id = ?1 AND active = 1",
                    params![
                        input.conversation_id,
                        input.membership_epoch,
                        input.mls_epoch,
                        input.consumed_at_unix_ms
                    ],
                ),
            }
            .map_err(|error| error.to_string())?;
            if changed != 1 {
                return Err("messaging Conversation mutation projection is unavailable".to_string());
            }
            Ok(())
        })
    }

    pub fn commit_mls_sender_transition(
        &self,
        input: &MlsSenderTransitionReceiveCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
        validate_mls_sender_transition_receive(input)?;
        let core = mls_sender_transition_receive_core(input);
        self.commit_receive_core(&core, ReceiveFailPoint::None, |transaction| {
            let pending = transaction
                .query_row(
                    "SELECT transition_id, command_id
                     FROM messaging_mls_pending_transitions
                     WHERE conversation_id = ?1",
                    params![input.conversation_id],
                    |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
                )
                .optional()
                .map_err(|error| error.to_string())?
                .ok_or_else(|| "messaging MLS pending transition is unavailable".to_string())?;
            if pending.0 != input.transition_id || pending.1 != input.command_id {
                return Err("messaging MLS pending transition binding mismatch".to_string());
            }
            transaction
                .execute(
                    "INSERT INTO messaging_mls_groups(
                        conversation_id, session_state,
                        membership_epoch, mls_epoch, updated_at_unix_ms
                     ) VALUES (?1, ?2, ?3, ?4, ?5)
                     ON CONFLICT(conversation_id) DO UPDATE SET
                        session_state=excluded.session_state,
                        membership_epoch=excluded.membership_epoch,
                        mls_epoch=excluded.mls_epoch,
                        updated_at_unix_ms=excluded.updated_at_unix_ms",
                    params![
                        input.conversation_id,
                        input.session_state,
                        input.membership_epoch,
                        input.mls_epoch,
                        input.consumed_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
            let projection = input.authority_projection;
            transaction
                .execute(
                    "INSERT INTO messaging_conversations(
                        conversation_id, authority_station_id, federation_id,
                        kind, name, owner_ptid,
                        membership_epoch, mls_epoch, active, updated_at_unix_ms
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1, ?9)
                     ON CONFLICT(conversation_id) DO UPDATE SET
                        authority_station_id=excluded.authority_station_id,
                        federation_id=excluded.federation_id,
                        kind=excluded.kind,
                        name=excluded.name,
                        owner_ptid=excluded.owner_ptid,
                        membership_epoch=excluded.membership_epoch,
                        mls_epoch=excluded.mls_epoch,
                        active=1,
                        updated_at_unix_ms=excluded.updated_at_unix_ms",
                    params![
                        projection.conversation_id,
                        projection.authority_station_id,
                        projection.federation_id,
                        projection.kind,
                        projection.name,
                        projection.owner_ptid,
                        projection.membership_epoch,
                        projection.mls_epoch,
                        input.consumed_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
            transaction
                .execute(
                    "DELETE FROM messaging_conversation_members
                     WHERE conversation_id = ?1",
                    params![input.conversation_id],
                )
                .map_err(|error| error.to_string())?;
            for member in &projection.members {
                transaction
                    .execute(
                        "INSERT INTO messaging_conversation_members(
                            conversation_id, ptid, role, active
                         ) VALUES (?1, ?2, ?3, 1)",
                        params![input.conversation_id, member.ptid, member.role],
                    )
                    .map_err(|error| error.to_string())?;
            }
            for table in [
                "messaging_local_commands",
                "messaging_command_outbox",
                "messaging_command_attempts",
            ] {
                let changed = transaction
                    .execute(
                        &format!("UPDATE {table} SET state = 'committed' WHERE command_id = ?1"),
                        params![input.command_id],
                    )
                    .map_err(|error| error.to_string())?;
                if changed != 1 {
                    return Err("messaging MLS sender command transition mismatch".to_string());
                }
            }
            transaction
                .execute(
                    "DELETE FROM messaging_mls_pending_transitions
                     WHERE conversation_id = ?1 AND transition_id = ?2 AND command_id = ?3",
                    params![input.conversation_id, input.transition_id, input.command_id],
                )
                .map_err(|error| error.to_string())
                .and_then(|deleted| {
                    if deleted == 1 {
                        Ok(())
                    } else {
                        Err("messaging MLS pending transition was not consumed".to_string())
                    }
                })?;
            transaction
                .execute(
                    "UPDATE messaging_membership_intents SET state = 'committed'
                     WHERE command_id = ?1 AND state = 'prepared'",
                    params![input.command_id],
                )
                .map_err(|error| error.to_string())?;
            Ok(())
        })
    }

    pub fn commit_mls_receive(
        &self,
        input: &MlsReceiveCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
        self.commit_mls_receive_inner(input, ReceiveFailPoint::None)
    }

    fn commit_mls_receive_inner(
        &self,
        input: &MlsReceiveCommit<'_>,
        fail_point: ReceiveFailPoint,
    ) -> Result<ReceiveCommitResult, String> {
        validate_mls_receive(input)?;
        let core = mls_receive_core(input);
        self.commit_receive_core(&core, fail_point, |transaction| {
            transaction
                .execute(
                    "INSERT INTO messaging_mls_groups(
                        conversation_id, session_state, membership_epoch,
                        mls_epoch, updated_at_unix_ms
                     ) VALUES (?1, ?2, ?3, ?4, ?5)
                     ON CONFLICT(conversation_id) DO UPDATE SET
                        session_state=excluded.session_state,
                        membership_epoch=excluded.membership_epoch,
                        mls_epoch=excluded.mls_epoch,
                        updated_at_unix_ms=excluded.updated_at_unix_ms",
                    params![
                        input.conversation_id,
                        input.session_state,
                        input.membership_epoch,
                        input.mls_epoch,
                        input.consumed_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
            Ok(())
        })
    }

    pub fn commit_mls_transition(
        &self,
        input: &MlsTransitionReceiveCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
        validate_mls_transition_receive(input)?;
        let core = mls_transition_receive_core(input);
        self.commit_receive_core(&core, ReceiveFailPoint::None, |transaction| {
            transaction
                .execute(
                    "INSERT INTO messaging_mls_groups(
                        conversation_id, session_state, membership_epoch,
                        mls_epoch, updated_at_unix_ms
                     ) VALUES (?1, ?2, ?3, ?4, ?5)
                     ON CONFLICT(conversation_id) DO UPDATE SET
                        session_state=excluded.session_state,
                        membership_epoch=excluded.membership_epoch,
                        mls_epoch=excluded.mls_epoch,
                        updated_at_unix_ms=excluded.updated_at_unix_ms",
                    params![
                        input.conversation_id,
                        input.session_state,
                        input.to_membership_epoch,
                        input.to_mls_epoch,
                        input.consumed_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
            if let Some(provider_pool_state) = input.provider_pool_state {
                transaction
                    .execute(
                        "INSERT INTO messaging_mls_join_provider_pool(
                            id, provider_pool_state, updated_at_unix_ms
                         ) VALUES (1, ?1, ?2)
                         ON CONFLICT(id) DO UPDATE SET
                            provider_pool_state=excluded.provider_pool_state,
                            updated_at_unix_ms=excluded.updated_at_unix_ms",
                        params![provider_pool_state, input.consumed_at_unix_ms],
                    )
                    .map_err(|error| error.to_string())?;
            }
            let projection = input.authority_projection;
            if input.allow_join_checkpoint {
                transaction
                    .execute(
                        "INSERT INTO messaging_conversations(
                            conversation_id, authority_station_id, federation_id,
                            kind, name, owner_ptid,
                            membership_epoch, mls_epoch, active, updated_at_unix_ms,
                            recovery_ready
                         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1, ?9, 0)
                         ON CONFLICT(conversation_id) DO UPDATE SET
                            authority_station_id=excluded.authority_station_id,
                            federation_id=excluded.federation_id,
                            kind=excluded.kind,
                            name=excluded.name,
                            owner_ptid=excluded.owner_ptid,
                            membership_epoch=excluded.membership_epoch,
                            mls_epoch=excluded.mls_epoch,
                            active=1,
                            updated_at_unix_ms=excluded.updated_at_unix_ms,
                            recovery_ready=0",
                        params![
                            projection.conversation_id,
                            projection.authority_station_id,
                            projection.federation_id,
                            projection.kind,
                            projection.name,
                            projection.owner_ptid,
                            projection.membership_epoch,
                            projection.mls_epoch,
                            input.consumed_at_unix_ms
                        ],
                    )
                    .map_err(|error| error.to_string())?;
                transaction
                    .execute(
                        "DELETE FROM messaging_mls_retired_checkpoints
                         WHERE conversation_id = ?1",
                        params![projection.conversation_id],
                    )
                    .map_err(|error| error.to_string())?;
            } else {
                transaction
                    .execute(
                        "INSERT INTO messaging_conversations(
                            conversation_id, authority_station_id, federation_id,
                            kind, name, owner_ptid,
                            membership_epoch, mls_epoch, active, updated_at_unix_ms
                         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1, ?9)
                         ON CONFLICT(conversation_id) DO UPDATE SET
                            authority_station_id=excluded.authority_station_id,
                            federation_id=excluded.federation_id,
                            kind=excluded.kind,
                            name=excluded.name,
                            owner_ptid=excluded.owner_ptid,
                            membership_epoch=excluded.membership_epoch,
                            mls_epoch=excluded.mls_epoch,
                            active=1,
                            updated_at_unix_ms=excluded.updated_at_unix_ms",
                        params![
                            projection.conversation_id,
                            projection.authority_station_id,
                            projection.federation_id,
                            projection.kind,
                            projection.name,
                            projection.owner_ptid,
                            projection.membership_epoch,
                            projection.mls_epoch,
                            input.consumed_at_unix_ms
                        ],
                    )
                    .map_err(|error| error.to_string())?;
            }
            transaction
                .execute(
                    "DELETE FROM messaging_conversation_members
                     WHERE conversation_id = ?1",
                    params![projection.conversation_id],
                )
                .map_err(|error| error.to_string())?;
            for member in &projection.members {
                transaction
                    .execute(
                        "INSERT INTO messaging_conversation_members(
                            conversation_id, ptid, role, active
                         ) VALUES (?1, ?2, ?3, 1)",
                        params![projection.conversation_id, member.ptid, member.role],
                    )
                    .map_err(|error| error.to_string())?;
            }
            transaction
                .execute(
                    "INSERT INTO messaging_mls_applied_transitions(
                        conversation_id, transition_id, event_id, event_sequence,
                        transition_kind, from_membership_epoch, to_membership_epoch,
                        from_mls_epoch, to_mls_epoch, applied_at_unix_ms
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                    params![
                        input.conversation_id,
                        input.transition_id,
                        input.event_id,
                        input.event_sequence,
                        input.transition_kind,
                        input.from_membership_epoch,
                        input.to_membership_epoch,
                        input.from_mls_epoch,
                        input.to_mls_epoch,
                        input.consumed_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
            Ok(())
        })
    }

    pub fn commit_mls_retirement(
        &self,
        input: &MlsRetirementReceiveCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
        let core = mls_retirement_receive_core(input);
        validate_receive_core(&core)?;
        if input.transition_id.trim().is_empty()
            || input.endpoint_ptid.trim().is_empty()
            || input.endpoint_device_id.trim().is_empty()
            || input.event_sequence <= 0
            || input.membership_epoch <= 0
            || input.mls_epoch <= 0
            || input.projection.conversation_id != input.conversation_id
            || input.projection.authority_station_id.trim().is_empty()
            || input.projection.federation_id.trim().is_empty()
            || input.projection.membership_epoch != input.membership_epoch
            || input.projection.mls_epoch != input.mls_epoch
            || input.projection.members.is_empty()
        {
            return Err("messaging MLS retirement binding is invalid".to_string());
        }
        self.commit_receive_core(&core, ReceiveFailPoint::None, |transaction| {
            transaction
                .execute(
                    "DELETE FROM messaging_mls_groups WHERE conversation_id = ?1",
                    params![input.conversation_id],
                )
                .map_err(|error| error.to_string())?;
            transaction
                .execute(
                    "DELETE FROM messaging_mls_pending_transitions
                     WHERE conversation_id = ?1",
                    params![input.conversation_id],
                )
                .map_err(|error| error.to_string())?;
            transaction
                .execute(
                    "INSERT INTO messaging_mls_retired_checkpoints(
                        conversation_id, transition_id, event_id,
                        retirement_sequence, retirement_hash,
                        endpoint_ptid, endpoint_device_id,
                        membership_epoch, mls_epoch, retired_at_unix_ms
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                     ON CONFLICT(conversation_id) DO UPDATE SET
                        transition_id=excluded.transition_id,
                        event_id=excluded.event_id,
                        retirement_sequence=excluded.retirement_sequence,
                        retirement_hash=excluded.retirement_hash,
                        endpoint_ptid=excluded.endpoint_ptid,
                        endpoint_device_id=excluded.endpoint_device_id,
                        membership_epoch=excluded.membership_epoch,
                        mls_epoch=excluded.mls_epoch,
                        retired_at_unix_ms=excluded.retired_at_unix_ms",
                    params![
                        input.conversation_id,
                        input.transition_id,
                        input.event_id,
                        input.event_sequence,
                        input.event_hash,
                        input.endpoint_ptid,
                        input.endpoint_device_id,
                        input.membership_epoch,
                        input.mls_epoch,
                        input.consumed_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
            transaction
                .execute(
                    "INSERT INTO messaging_conversations(
                        conversation_id, authority_station_id, federation_id,
                        kind, name, owner_ptid,
                        membership_epoch, mls_epoch, active, updated_at_unix_ms
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                     ON CONFLICT(conversation_id) DO UPDATE SET
                        authority_station_id=excluded.authority_station_id,
                        federation_id=excluded.federation_id,
                        kind=excluded.kind,
                        name=excluded.name,
                        owner_ptid=excluded.owner_ptid,
                        membership_epoch=excluded.membership_epoch,
                        mls_epoch=excluded.mls_epoch,
                        active=excluded.active,
                        updated_at_unix_ms=excluded.updated_at_unix_ms",
                    params![
                        input.projection.conversation_id,
                        input.projection.authority_station_id,
                        input.projection.federation_id,
                        input.projection.kind,
                        input.projection.name,
                        input.projection.owner_ptid,
                        input.projection.membership_epoch,
                        input.projection.mls_epoch,
                        input.projection.active,
                        input.consumed_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
            transaction
                .execute(
                    "DELETE FROM messaging_conversation_members
                     WHERE conversation_id = ?1",
                    params![input.conversation_id],
                )
                .map_err(|error| error.to_string())?;
            for member in &input.projection.members {
                transaction
                    .execute(
                        "INSERT INTO messaging_conversation_members(
                            conversation_id, ptid, role, active
                         ) VALUES (?1, ?2, ?3, 1)",
                        params![input.conversation_id, member.ptid, member.role],
                    )
                    .map_err(|error| error.to_string())?;
            }
            Ok(())
        })
    }

    pub fn load_mls_session_state(&self, conversation_id: &str) -> Result<Option<Vec<u8>>, String> {
        self.connection()?
            .query_row(
                "SELECT session_state FROM messaging_mls_groups WHERE conversation_id = ?1",
                params![conversation_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|error| error.to_string())
    }

    pub fn has_mls_retired_checkpoint(&self, conversation_id: &str) -> Result<bool, String> {
        self.connection()?
            .query_row(
                "SELECT EXISTS(
                    SELECT 1 FROM messaging_mls_retired_checkpoints
                    WHERE conversation_id = ?1
                 )",
                params![conversation_id],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())
    }

    pub fn list_mls_session_states(&self) -> Result<Vec<(String, Vec<u8>)>, String> {
        let connection = self.connection()?;
        let mut statement = connection
            .prepare(
                "SELECT conversation_id, session_state
                 FROM messaging_mls_groups
                 ORDER BY conversation_id",
            )
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        Ok(rows)
    }

    pub fn list_pending_mls_transition_states(&self) -> Result<Vec<(String, Vec<u8>)>, String> {
        let connection = self.connection()?;
        let mut statement = connection
            .prepare(
                "SELECT conversation_id, transition_state
                 FROM messaging_mls_pending_transitions
                 ORDER BY conversation_id",
            )
            .map_err(|error| error.to_string())?;
        let transitions = statement
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        Ok(transitions)
    }

    pub fn load_mls_actor_identity(&self) -> Result<Option<(String, String, Vec<u8>)>, String> {
        self.connection()?
            .query_row(
                "SELECT ptid, device_id, identity_state
                 FROM messaging_mls_actor_identity WHERE id = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()
            .map_err(|error| error.to_string())
    }

    pub fn device_enrollment(&self) -> Result<Option<FreshDeviceEnrollment>, String> {
        let row = self
            .connection()?
            .query_row(
                "SELECT d.ptid, d.device_id, d.actor_identity_public_key,
                        d.actor_identity_key_fingerprint, d.device_signing_public_key,
                        d.actor_cross_signature, d.signing_key_id, d.profile_version
                 FROM messaging_device_identity d
                 WHERE d.id = 1",
                [],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, Vec<u8>>(2)?,
                        row.get::<_, Vec<u8>>(3)?,
                        row.get::<_, Vec<u8>>(4)?,
                        row.get::<_, Vec<u8>>(5)?,
                        row.get::<_, String>(6)?,
                        row.get::<_, i64>(7)?,
                    ))
                },
            )
            .optional()
            .map_err(|error| error.to_string())?;
        let Some(row) = row else {
            return Ok(None);
        };
        Ok(Some(FreshDeviceEnrollment {
            certificate: messaging_core::proto::actor::ActorDeviceCertificate {
                format_version: MESSAGING_DEVICE_CERTIFICATE_FORMAT_VERSION,
                device: Some(actor_device_ref(row.0, row.1)),
                actor_identity_public_key: row.2,
                actor_identity_key_fingerprint: row.3,
                device_signing_public_key: row.4,
                signing_key_id: row.6,
                observed_profile_version: u64::try_from(row.7)
                    .map_err(|_| "invalid pending enrollment profile version")?,
            },
            actor_cross_signature: row
                .5
                .try_into()
                .map_err(|_| "actor cross signature must be 64 bytes")?,
        }))
    }

    pub fn pending_device_enrollment(&self) -> Result<Option<FreshDeviceEnrollment>, String> {
        let status = self
            .connection()?
            .query_row(
                "SELECT status FROM messaging_recovery_state WHERE id = 1",
                [],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        if status.as_deref() != Some("awaiting_device_enrollment") {
            return Ok(None);
        }
        self.device_enrollment()
    }

    pub fn complete_device_enrollment(&self, device_id: &str) -> Result<(), String> {
        if device_id.trim().is_empty() {
            return Err("messaging enrollment device ID is required".to_string());
        }
        let result = self.connection()?.execute(
            "UPDATE messaging_recovery_state
             SET status = 'active'
             WHERE id = 1
               AND status = 'awaiting_device_enrollment'
               AND EXISTS (
                   SELECT 1 FROM messaging_device_identity
                   WHERE id = 1 AND device_id = ?1
               )",
            params![device_id],
        );
        match result {
            Ok(1) => Ok(()),
            Ok(_) => Err("messaging enrollment state transition was not applied".to_string()),
            Err(error) => Err(error.to_string()),
        }
    }

    pub fn reset_device_enrollment(&self) -> Result<bool, String> {
        let result = self.connection()?.execute(
            "UPDATE messaging_recovery_state
             SET status = 'awaiting_device_enrollment'
             WHERE id = 1 AND status = 'active'",
            [],
        );
        match result {
            Ok(rows) => Ok(rows > 0),
            Err(error) => Err(error.to_string()),
        }
    }

    pub fn device_signing_seed(&self) -> Result<Option<(Zeroizing<[u8; 32]>, String)>, String> {
        self.connection()?
            .query_row(
                "SELECT device_signing_seed, signing_key_id
                 FROM messaging_device_identity WHERE id = 1",
                [],
                |row| {
                    let seed = Zeroizing::new(row.get::<_, Vec<u8>>(0)?);
                    let key_id = row.get::<_, String>(1)?;
                    Ok((seed, key_id))
                },
            )
            .optional()
            .map_err(|error| error.to_string())?
            .map(|(seed, key_id)| {
                if seed.len() != 32 {
                    return Err("device signing seed is not 32 bytes".to_string());
                }
                let mut seed_bytes = Zeroizing::new([0_u8; 32]);
                seed_bytes.copy_from_slice(&seed);
                Ok((seed_bytes, key_id))
            })
            .transpose()
    }

    pub fn has_prekey_bundle(&self) -> Result<bool, String> {
        self.connection()?
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM messaging_prekey_bundle WHERE id = 1)",
                [],
                |row| row.get::<_, bool>(0),
            )
            .map_err(|error| error.to_string())
    }

    pub fn install_fresh_prekey_bundle(
        &self,
        signed_prekey_id: i32,
        signed_prekey_private: &[u8; 32],
        one_time_prekeys: &[(i32, [u8; 32])],
        created_at_unix_ms: i64,
    ) -> Result<(), String> {
        if signed_prekey_id <= 0 || one_time_prekeys.is_empty() || created_at_unix_ms <= 0 {
            return Err("messaging fresh prekey bundle is incomplete".to_string());
        }
        let mut seen = HashSet::with_capacity(one_time_prekeys.len());
        if one_time_prekeys
            .iter()
            .any(|(id, _)| *id <= 0 || !seen.insert(*id))
        {
            return Err("messaging one-time prekey IDs are invalid".to_string());
        }
        let one_time_prekey_high_watermark = one_time_prekeys
            .iter()
            .map(|(id, _)| *id)
            .max()
            .ok_or_else(|| "messaging fresh prekey bundle is incomplete".to_string())?;
        if one_time_prekeys.iter().map(|(id, _)| *id).min() != Some(1)
            || usize::try_from(one_time_prekey_high_watermark).ok() != Some(one_time_prekeys.len())
        {
            return Err("messaging one-time prekey history is not contiguous".to_string());
        }
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let active = transaction
            .query_row(
                "SELECT status = 'active' FROM messaging_recovery_state WHERE id = 1",
                [],
                |row| row.get::<_, bool>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .unwrap_or(false);
        if !active {
            return Err("messaging prekeys require active device enrollment".to_string());
        }
        transaction
            .execute(
                "INSERT INTO messaging_prekey_bundle(
                    id, signed_prekey_id, signed_prekey_private,
                    state, created_at_unix_ms, one_time_prekey_high_watermark
                 ) VALUES (1, ?1, ?2, 'awaiting_publication', ?3, ?4)",
                params![
                    signed_prekey_id,
                    signed_prekey_private.as_slice(),
                    created_at_unix_ms,
                    one_time_prekey_high_watermark,
                ],
            )
            .map_err(|error| error.to_string())?;
        for (id, private_key) in one_time_prekeys {
            transaction
                .execute(
                    "INSERT INTO messaging_one_time_prekeys(
                        prekey_id, private_key, state
                     ) VALUES (?1, ?2, 'awaiting_publication')",
                    params![id, private_key.as_slice()],
                )
                .map_err(|error| error.to_string())?;
        }
        transaction.commit().map_err(|error| error.to_string())
    }

    pub fn pending_prekey_bundle(&self) -> Result<Option<PendingPreKeyBundle>, String> {
        let connection = self.connection()?;
        let signed = connection
            .query_row(
                "SELECT signed_prekey_id, signed_prekey_private
                 FROM messaging_prekey_bundle
                 WHERE id = 1 AND state = 'awaiting_publication'",
                [],
                |row| Ok((row.get::<_, i32>(0)?, row.get::<_, Vec<u8>>(1)?)),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        let Some((signed_prekey_id, private_key)) = signed else {
            return Ok(None);
        };
        let mut statement = connection
            .prepare(
                "SELECT prekey_id, private_key
                 FROM messaging_one_time_prekeys
                 WHERE state = 'awaiting_publication'
                 ORDER BY prekey_id",
            )
            .map_err(|error| error.to_string())?;
        let one_time_prekeys = statement
            .query_map([], |row| {
                Ok((row.get::<_, i32>(0)?, row.get::<_, Vec<u8>>(1)?))
            })
            .map_err(|error| error.to_string())?
            .map(|row| {
                let (id, key) = row.map_err(|error| error.to_string())?;
                Ok((id, fixed_key("one-time prekey", key)?))
            })
            .collect::<Result<Vec<_>, String>>()?;
        if one_time_prekeys.is_empty() {
            return Err("messaging pending prekey bundle has no OPKs".to_string());
        }
        Ok(Some(PendingPreKeyBundle {
            signed_prekey_id,
            signed_prekey_private: fixed_key("signed prekey", private_key)?,
            one_time_prekeys,
        }))
    }

    pub fn complete_prekey_publication(&self, signed_prekey_id: i32) -> Result<(), String> {
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let bundle_changed = transaction
            .execute(
                "UPDATE messaging_prekey_bundle SET state = 'published'
                 WHERE id = 1
                   AND signed_prekey_id = ?1
                   AND state = 'awaiting_publication'",
                params![signed_prekey_id],
            )
            .map_err(|error| error.to_string())?;
        let opks_changed = transaction
            .execute(
                "UPDATE messaging_one_time_prekeys SET state = 'available'
                 WHERE state = 'awaiting_publication'",
                [],
            )
            .map_err(|error| error.to_string())?;
        if bundle_changed != 1 || opks_changed == 0 {
            return Err("messaging prekey publication transition was not applied".to_string());
        }
        transaction.commit().map_err(|error| error.to_string())
    }

    pub fn next_one_time_prekey_id(&self) -> Result<i32, String> {
        let connection = self.connection()?;
        let high_watermark = connection
            .query_row(
                "SELECT one_time_prekey_high_watermark
                 FROM messaging_prekey_bundle
                 WHERE id = 1 AND state = 'published'",
                [],
                |row| row.get::<_, i64>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "messaging published prekey bundle is unavailable".to_string())?;
        let (row_count, current_min, current_max) = connection
            .query_row(
                "SELECT COUNT(*),
                        COALESCE(MIN(prekey_id), 0),
                        COALESCE(MAX(prekey_id), 0)
                 FROM messaging_one_time_prekeys",
                [],
                |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, i64>(1)?,
                        row.get::<_, i64>(2)?,
                    ))
                },
            )
            .map_err(|error| error.to_string())?;
        if high_watermark <= 0
            || row_count != high_watermark
            || current_min != 1
            || current_max != high_watermark
        {
            return Err("messaging one-time prekey history is incomplete".to_string());
        }
        i32::try_from(high_watermark)
            .ok()
            .and_then(|value| value.checked_add(1))
            .filter(|value| *value > 0)
            .ok_or_else(|| "messaging one-time prekey ID space is exhausted".to_string())
    }

    pub fn install_prekey_replenishment(
        &self,
        one_time_prekeys: &[(i32, [u8; 32])],
    ) -> Result<(), String> {
        if one_time_prekeys.is_empty() {
            return Err("messaging prekey replenishment is empty".to_string());
        }
        let mut seen = HashSet::with_capacity(one_time_prekeys.len());
        if one_time_prekeys
            .iter()
            .any(|(id, _)| *id <= 0 || !seen.insert(*id))
        {
            return Err("messaging replenishment prekey IDs are invalid".to_string());
        }

        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let active = transaction
            .query_row(
                "SELECT status = 'active' FROM messaging_recovery_state WHERE id = 1",
                [],
                |row| row.get::<_, bool>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .unwrap_or(false);
        if !active {
            return Err("messaging prekeys require active device enrollment".to_string());
        }
        let published_bundle = transaction
            .query_row(
                "SELECT EXISTS(
                    SELECT 1 FROM messaging_prekey_bundle
                    WHERE id = 1 AND state = 'published'
                 )",
                [],
                |row| row.get::<_, bool>(0),
            )
            .map_err(|error| error.to_string())?;
        if !published_bundle {
            return Err("messaging published prekey bundle is unavailable".to_string());
        }
        let pending = transaction
            .query_row(
                "SELECT EXISTS(
                    SELECT 1 FROM messaging_one_time_prekeys
                    WHERE state = 'awaiting_replenishment'
                 )",
                [],
                |row| row.get::<_, bool>(0),
            )
            .map_err(|error| error.to_string())?;
        if pending {
            return Err("messaging prekey replenishment is already pending".to_string());
        }
        let high_watermark = transaction
            .query_row(
                "SELECT one_time_prekey_high_watermark
                 FROM messaging_prekey_bundle
                 WHERE id = 1 AND state = 'published'",
                [],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|error| error.to_string())?;
        let first_id = one_time_prekeys
            .iter()
            .map(|(id, _)| i64::from(*id))
            .min()
            .ok_or_else(|| "messaging prekey replenishment is empty".to_string())?;
        let last_id = one_time_prekeys
            .iter()
            .map(|(id, _)| i64::from(*id))
            .max()
            .ok_or_else(|| "messaging prekey replenishment is empty".to_string())?;
        if first_id != high_watermark + 1
            || last_id - high_watermark
                != i64::try_from(one_time_prekeys.len())
                    .map_err(|_| "messaging prekey replenishment is too large".to_string())?
        {
            return Err("messaging prekey replenishment IDs are not contiguous".to_string());
        }
        for (id, private_key) in one_time_prekeys {
            transaction
                .execute(
                    "INSERT INTO messaging_one_time_prekeys(
                        prekey_id, private_key, state
                     ) VALUES (?1, ?2, 'awaiting_replenishment')",
                    params![id, private_key.as_slice()],
                )
                .map_err(|error| error.to_string())?;
        }
        let changed = transaction
            .execute(
                "UPDATE messaging_prekey_bundle
                 SET one_time_prekey_high_watermark = ?1
                 WHERE id = 1
                   AND state = 'published'
                   AND one_time_prekey_high_watermark = ?2",
                params![last_id, high_watermark],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("messaging prekey high-water mark did not advance".to_string());
        }
        transaction.commit().map_err(|error| error.to_string())
    }

    pub fn pending_prekey_replenishment(&self) -> Result<Option<PendingPreKeyBundle>, String> {
        let connection = self.connection()?;
        let mut statement = connection
            .prepare(
                "SELECT prekey_id, private_key
                 FROM messaging_one_time_prekeys
                 WHERE state = 'awaiting_replenishment'
                 ORDER BY prekey_id",
            )
            .map_err(|error| error.to_string())?;
        let one_time_prekeys = statement
            .query_map([], |row| {
                Ok((row.get::<_, i32>(0)?, row.get::<_, Vec<u8>>(1)?))
            })
            .map_err(|error| error.to_string())?
            .map(|row| {
                let (id, key) = row.map_err(|error| error.to_string())?;
                Ok((id, fixed_key("one-time prekey", key)?))
            })
            .collect::<Result<Vec<_>, String>>()?;
        if one_time_prekeys.is_empty() {
            return Ok(None);
        }
        let (signed_prekey_id, signed_prekey_private) = connection
            .query_row(
                "SELECT signed_prekey_id, signed_prekey_private
                 FROM messaging_prekey_bundle
                 WHERE id = 1 AND state = 'published'",
                [],
                |row| Ok((row.get::<_, i32>(0)?, row.get::<_, Vec<u8>>(1)?)),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "messaging published prekey bundle is unavailable".to_string())?;
        Ok(Some(PendingPreKeyBundle {
            signed_prekey_id,
            signed_prekey_private: fixed_key("signed prekey", signed_prekey_private)?,
            one_time_prekeys,
        }))
    }

    pub fn complete_prekey_replenishment(&self, one_time_prekey_ids: &[i32]) -> Result<(), String> {
        if one_time_prekey_ids.is_empty() {
            return Err("messaging prekey replenishment completion is empty".to_string());
        }
        let mut seen = HashSet::with_capacity(one_time_prekey_ids.len());
        if one_time_prekey_ids
            .iter()
            .any(|id| *id <= 0 || !seen.insert(*id))
        {
            return Err("messaging replenishment completion IDs are invalid".to_string());
        }

        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        for id in one_time_prekey_ids {
            let state = transaction
                .query_row(
                    "SELECT state FROM messaging_one_time_prekeys WHERE prekey_id = ?1",
                    params![id],
                    |row| row.get::<_, String>(0),
                )
                .optional()
                .map_err(|error| error.to_string())?
                .ok_or_else(|| {
                    "messaging prekey replenishment transition was not applied".to_string()
                })?;
            match state.as_str() {
                "awaiting_replenishment" => {
                    transaction
                        .execute(
                            "UPDATE messaging_one_time_prekeys SET state = 'available'
                             WHERE prekey_id = ?1 AND state = 'awaiting_replenishment'",
                            params![id],
                        )
                        .map_err(|error| error.to_string())?;
                }
                "consumed" => {}
                _ => {
                    return Err(
                        "messaging prekey replenishment transition was not applied".to_string()
                    );
                }
            }
        }
        transaction.commit().map_err(|error| error.to_string())
    }

    pub fn load_signed_prekey(&self, signed_prekey_id: i32) -> Result<[u8; 32], String> {
        let bytes = self
            .connection()?
            .query_row(
                "SELECT signed_prekey_private FROM messaging_prekey_bundle
                 WHERE id = 1
                   AND signed_prekey_id = ?1
                   AND state = 'published'",
                params![signed_prekey_id],
                |row| row.get::<_, Vec<u8>>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "messaging signed prekey is unavailable".to_string())?;
        fixed_key("signed prekey", bytes)
    }

    pub fn consume_one_time_prekey(&self, prekey_id: i32) -> Result<[u8; 32], String> {
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let bytes = transaction
            .query_row(
                "SELECT private_key FROM messaging_one_time_prekeys
                 WHERE prekey_id = ?1
                   AND state IN ('available', 'awaiting_replenishment')",
                params![prekey_id],
                |row| row.get::<_, Vec<u8>>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "messaging one-time prekey is unavailable".to_string())?;
        let changed = transaction
            .execute(
                "UPDATE messaging_one_time_prekeys SET state = 'consumed'
                 WHERE prekey_id = ?1
                   AND state IN ('available', 'awaiting_replenishment')",
                params![prekey_id],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("messaging one-time prekey was not consumed".to_string());
        }
        transaction.commit().map_err(|error| error.to_string())?;
        fixed_key("one-time prekey", bytes)
    }

    pub fn load_one_time_prekey(&self, prekey_id: i32) -> Result<[u8; 32], String> {
        let bytes = self
            .connection()?
            .query_row(
                "SELECT private_key FROM messaging_one_time_prekeys
                 WHERE prekey_id = ?1
                   AND state IN ('available', 'awaiting_replenishment')",
                params![prekey_id],
                |row| row.get::<_, Vec<u8>>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "messaging one-time prekey is unavailable".to_string())?;
        fixed_key("one-time prekey", bytes)
    }

    pub fn save_mls_actor_identity(
        &self,
        ptid: &str,
        device_id: &str,
        identity_state: &[u8],
    ) -> Result<(), String> {
        if ptid.trim().is_empty() || device_id.trim().is_empty() || identity_state.is_empty() {
            return Err("messaging MLS actor-device identity is incomplete".to_string());
        }
        self.connection()?
            .execute(
                "INSERT INTO messaging_mls_actor_identity(
                    id, ptid, device_id, identity_state
                 ) VALUES (1, ?1, ?2, ?3)
                 ON CONFLICT(id) DO UPDATE SET
                    ptid=excluded.ptid,
                    device_id=excluded.device_id,
                    identity_state=excluded.identity_state",
                params![ptid, device_id, identity_state],
            )
            .map_err(|error| error.to_string())?;
        Ok(())
    }

    pub fn load_mls_join_provider_pool(&self) -> Result<Option<Vec<u8>>, String> {
        self.connection()?
            .query_row(
                "SELECT provider_pool_state
                 FROM messaging_mls_join_provider_pool WHERE id = 1",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(|error| error.to_string())
    }

    pub fn save_mls_join_provider_pool(
        &self,
        provider_pool_state: &[u8],
        updated_at_unix_ms: i64,
    ) -> Result<(), String> {
        if provider_pool_state.is_empty() {
            return Err("messaging MLS provider pool is empty".to_string());
        }
        self.connection()?
            .execute(
                "INSERT INTO messaging_mls_join_provider_pool(
                    id, provider_pool_state, updated_at_unix_ms
                 ) VALUES (1, ?1, ?2)
                 ON CONFLICT(id) DO UPDATE SET
                    provider_pool_state=excluded.provider_pool_state,
                    updated_at_unix_ms=excluded.updated_at_unix_ms",
                params![provider_pool_state, updated_at_unix_ms],
            )
            .map_err(|error| error.to_string())?;
        Ok(())
    }

    fn has_mls_key_packages(&self) -> Result<bool, String> {
        self.connection()?
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM messaging_mls_key_packages)",
                [],
                |row| row.get::<_, bool>(0),
            )
            .map_err(|error| error.to_string())
    }

    fn install_fresh_mls_key_packages(
        &self,
        packages: &[Vec<u8>],
        provider_pool_state: &[u8],
        created_at_unix_ms: i64,
    ) -> Result<(), String> {
        if packages.is_empty()
            || packages.iter().any(Vec::is_empty)
            || provider_pool_state.is_empty()
            || created_at_unix_ms <= 0
        {
            return Err("messaging MLS KeyPackage batch is incomplete".to_string());
        }
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let active = transaction
            .query_row(
                "SELECT status = 'active' FROM messaging_recovery_state WHERE id = 1",
                [],
                |row| row.get::<_, bool>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .unwrap_or(false);
        if !active {
            return Err("messaging MLS KeyPackages require active device enrollment".to_string());
        }
        transaction
            .execute(
                "INSERT INTO messaging_mls_join_provider_pool(
                    id, provider_pool_state, updated_at_unix_ms
                 ) VALUES (1, ?1, ?2)
                 ON CONFLICT(id) DO UPDATE SET
                    provider_pool_state=excluded.provider_pool_state,
                    updated_at_unix_ms=excluded.updated_at_unix_ms",
                params![provider_pool_state, created_at_unix_ms],
            )
            .map_err(|error| error.to_string())?;
        let mut seen = HashSet::with_capacity(packages.len());
        for package in packages {
            let package_id = hex::encode(Sha256::digest(package));
            if !seen.insert(package_id.clone()) {
                return Err("messaging MLS KeyPackage batch contains duplicates".to_string());
            }
            transaction
                .execute(
                    "INSERT INTO messaging_mls_key_packages(
                        package_id, data, state, created_at_unix_ms
                     ) VALUES (?1, ?2, 'awaiting_publication', ?3)",
                    params![package_id, package, created_at_unix_ms],
                )
                .map_err(|error| error.to_string())?;
        }
        transaction.commit().map_err(|error| error.to_string())
    }

    fn pending_mls_key_packages(&self) -> Result<Vec<CorePendingMlsKeyPackage>, String> {
        let connection = self.connection()?;
        let mut statement = connection
            .prepare(
                "SELECT package_id, data FROM messaging_mls_key_packages
                 WHERE state = 'awaiting_publication'
                 ORDER BY package_id",
            )
            .map_err(|error| error.to_string())?;
        let packages = statement
            .query_map([], |row| {
                Ok(CorePendingMlsKeyPackage {
                    package_id: row.get(0)?,
                    data: row.get(1)?,
                })
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        Ok(packages)
    }

    fn complete_mls_key_package_publication(&self, package_id: &str) -> Result<(), String> {
        if package_id.trim().is_empty() {
            return Err("messaging MLS KeyPackage ID is required".to_string());
        }
        let changed = self
            .connection()?
            .execute(
                "UPDATE messaging_mls_key_packages SET state = 'published'
             WHERE package_id = ?1 AND state = 'awaiting_publication'",
                params![package_id],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("messaging MLS KeyPackage publication was not applied".to_string());
        }
        Ok(())
    }

    pub fn save_mls_session_state(
        &self,
        conversation_id: &str,
        session_state: &[u8],
        membership_epoch: i64,
        mls_epoch: i64,
        updated_at_unix_ms: i64,
    ) -> Result<(), String> {
        if conversation_id.trim().is_empty()
            || session_state.is_empty()
            || membership_epoch < 0
            || mls_epoch < 0
        {
            return Err("messaging MLS session state is incomplete".to_string());
        }
        self.connection()?
            .execute(
                "INSERT INTO messaging_mls_groups(
                    conversation_id, session_state, membership_epoch,
                    mls_epoch, updated_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(conversation_id) DO UPDATE SET
                    session_state=excluded.session_state,
                    membership_epoch=excluded.membership_epoch,
                    mls_epoch=excluded.mls_epoch,
                    updated_at_unix_ms=excluded.updated_at_unix_ms",
                params![
                    conversation_id,
                    session_state,
                    membership_epoch,
                    mls_epoch,
                    updated_at_unix_ms
                ],
            )
            .map_err(|error| error.to_string())?;
        Ok(())
    }

    fn commit_receive_core<F>(
        &self,
        input: &ReceiveCommitCore<'_>,
        fail_point: ReceiveFailPoint,
        apply_crypto: F,
    ) -> Result<ReceiveCommitResult, String>
    where
        F: FnOnce(&Transaction<'_>) -> Result<(), String>,
    {
        validate_receive_core(input)?;
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;

        let existing_hash = transaction
            .query_row(
                "SELECT payload_sha256 FROM messaging_consumption_markers WHERE item_id = ?1",
                params![input.item_id],
                |row| row.get::<_, Vec<u8>>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        if let Some(existing_hash) = existing_hash {
            if existing_hash == input.payload_sha256 {
                return Ok(ReceiveCommitResult::AlreadyCommitted);
            }
            return Err("messaging consumption marker payload hash mismatch".to_string());
        }

        let claimed = transaction
            .query_row(
                "SELECT event_id, conversation_id, lane_sequence, consumer_epoch, payload_sha256
                 FROM messaging_inbox_items WHERE item_id = ?1 AND state = 'claimed'",
                params![input.item_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, i64>(2)?,
                        row.get::<_, i64>(3)?,
                        row.get::<_, Vec<u8>>(4)?,
                    ))
                },
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "messaging claimed inbox item is unavailable".to_string())?;
        if claimed.0 != input.event_id
            || claimed.1 != input.conversation_id
            || claimed.2 != input.lane_sequence
            || claimed.3
                != i64::try_from(input.consumer_epoch).map_err(|_| "consumer epoch exceeds i64")?
            || claimed.4 != input.payload_sha256
        {
            return Err("messaging claimed inbox item binding mismatch".to_string());
        }

        let cursor = transaction
            .query_row(
                "SELECT lane_sequence, consumer_epoch FROM messaging_lane_cursor WHERE id = 1",
                [],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        let expected_sequence = cursor.map(|value| value.0 + 1).unwrap_or(1);
        if input.lane_sequence != expected_sequence
            || cursor
                .map(|value| i64::try_from(input.consumer_epoch).unwrap_or(i64::MAX) < value.1)
                .unwrap_or(false)
        {
            return Err("messaging receive is not the next fenced lane item".to_string());
        }

        let authority_head = transaction
            .query_row(
                "SELECT event_sequence, event_hash
                 FROM messaging_authority_heads WHERE conversation_id = ?1",
                params![input.conversation_id],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, Vec<u8>>(1)?)),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        if let Some((sequence, hash)) = &authority_head {
            if input.event_sequence <= *sequence {
                if input.event_sequence == *sequence && input.event_hash != hash {
                    return Err("messaging authority event replay hash mismatch".to_string());
                }
                commit_subsumed_receive(&transaction, input)?;
                if fail_point == ReceiveFailPoint::BeforeCommit {
                    return Err("injected receive failure before commit".to_string());
                }
                transaction.commit().map_err(|error| error.to_string())?;
                return Ok(ReceiveCommitResult::Committed);
            }
        }
        match authority_head {
            Some((sequence, hash))
                if input.event_sequence == sequence + 1 && input.previous_event_hash == hash => {}
            Some((sequence, hash))
                if input.allow_join_checkpoint
                    && input.event_sequence > sequence
                    && input.previous_event_hash.len() == 32 =>
            {
                let retired: i64 = transaction
                    .query_row(
                        "SELECT COUNT(*) FROM messaging_mls_retired_checkpoints
                         WHERE conversation_id = ?1
                           AND retirement_sequence = ?2
                           AND retirement_hash = ?3",
                        params![input.conversation_id, sequence, hash],
                        |row| row.get(0),
                    )
                    .map_err(|error| error.to_string())?;
                if retired != 1 {
                    return Err(
                        "messaging MLS rejoin checkpoint has no matching retirement".to_string()
                    );
                }
            }
            None if input.event_sequence == 1 && input.previous_event_hash.is_empty() => {}
            None if input.allow_join_checkpoint
                && input.event_sequence > 1
                && input.previous_event_hash.len() == 32 =>
            {
                let live_state: i64 = transaction
                    .query_row(
                        "SELECT
                            (SELECT COUNT(*) FROM messaging_mls_groups WHERE conversation_id = ?1)
                          + (SELECT COUNT(*) FROM messaging_consumption_markers WHERE conversation_id = ?1)",
                        params![input.conversation_id],
                        |row| row.get(0),
                    )
                    .map_err(|error| error.to_string())?;
                let projection_state: Option<bool> = transaction
                    .query_row(
                        "SELECT recovery_ready FROM messaging_conversations
                         WHERE conversation_id = ?1",
                        params![input.conversation_id],
                        |row| row.get(0),
                    )
                    .optional()
                    .map_err(|error| error.to_string())?;
                if live_state != 0 || projection_state == Some(false) {
                    return Err(
                        "messaging MLS join checkpoint requires empty or recovery-ready local state"
                            .to_string(),
                    );
                }
            }
            _ => return Err("messaging authority event chain is not contiguous".to_string()),
        }

        apply_crypto(&transaction)?;
        if fail_point == ReceiveFailPoint::AfterCrypto {
            return Err("injected receive failure after crypto".to_string());
        }

        if let Some(projection) = input.projection {
            let changed = transaction
                .execute(
                    "INSERT INTO messaging_message_projections(
                        conversation_id, event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext,
                        delivery_state, committed_at_unix_ms,
                        reply_to_message_id, thread_root_message_id,
                        edited_text, edited_at_unix_ms, retracted, mentions_json
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'consumed', ?8,
                               ?9, ?10, NULL, NULL, 0, ?11)
                     ON CONFLICT(conversation_id, event_id) DO NOTHING",
                    params![
                        projection.conversation_id,
                        projection.event_id,
                        projection.event_sequence,
                        projection.message_id,
                        projection.sender_ptid,
                        projection.sender_device_id,
                        projection.plaintext,
                        projection.committed_at_unix_ms,
                        projection.reply_to_message_id,
                        projection.thread_root_message_id,
                        super::private_content::encode_mentions_json(&projection.mentions),
                    ],
                )
                .map_err(|error| error.to_string())?;
            if changed != 1 {
                return Err(
                    "messaging projection identity already exists without marker".to_string(),
                );
            }
            if fail_point == ReceiveFailPoint::AfterProjection {
                return Err("injected receive failure after projection".to_string());
            }
            for attachment in &projection.attachments {
                super::private_content::validate_attachment_plaintext_metadata(attachment)?;
                let object = attachment
                    .object
                    .as_ref()
                    .ok_or_else(|| "messaging attachment descriptor is missing".to_string())?;
                transaction
                    .execute(
                        "INSERT INTO messaging_attachment_projections(
                            message_id, attachment_id, object_id, storage_ref,
                            filename, mime_type, content_kind, duration_ms,
                            plaintext_size, plaintext_sha256, object_key, base_nonce, descriptor_bytes,
                            availability_state, local_cache_path
                         ) VALUES (
                            ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13,
                            'remote', NULL
                         )",
                        params![
                            projection.message_id,
                            attachment.attachment_id,
                            object.object_id,
                            object.storage_ref,
                            attachment.filename,
                            attachment.mime_type,
                            attachment.content_kind,
                            attachment.duration_ms,
                            i64::try_from(attachment.plaintext_size)
                                .map_err(|_| "attachment plaintext size exceeds i64")?,
                            attachment.plaintext_sha256,
                            attachment.object_key,
                            attachment.base_nonce,
                            object.encode_to_vec(),
                        ],
                    )
                    .map_err(|error| error.to_string())?;
            }
        }
        if fail_point == ReceiveFailPoint::AfterAttachments {
            return Err("injected receive failure after attachments".to_string());
        }

        if let Some(projection) = input.projection {
            let attachment_filenames = projection
                .attachments
                .iter()
                .map(|attachment| attachment.filename.as_str())
                .collect::<Vec<_>>()
                .join("\n");
            transaction
                .execute(
                    "INSERT INTO messaging_message_search_fts(
                        conversation_id, message_id, plaintext, attachment_filenames
                     ) VALUES (?1, ?2, ?3, ?4)",
                    params![
                        projection.conversation_id,
                        projection.message_id,
                        fts_index_text(&projection.plaintext),
                        fts_index_text(&attachment_filenames),
                    ],
                )
                .map_err(|error| error.to_string())?;
        }
        if fail_point == ReceiveFailPoint::AfterSearch {
            return Err("injected receive failure after search index".to_string());
        }

        let recorded = transaction
            .execute(
                "INSERT INTO messaging_authority_events(
                    conversation_id, event_id, event_sequence,
                    event_hash, committed_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    input.conversation_id,
                    input.event_id,
                    input.event_sequence,
                    input.event_hash,
                    input.consumed_at_unix_ms
                ],
            )
            .map_err(|error| error.to_string())?;
        if recorded != 1 {
            return Err("messaging authority event hash was not persisted".to_string());
        }
        transaction
            .execute(
                "INSERT INTO messaging_authority_heads(
                    conversation_id, event_sequence, event_hash, updated_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(conversation_id) DO UPDATE SET
                    event_sequence=excluded.event_sequence,
                    event_hash=excluded.event_hash,
                    updated_at_unix_ms=excluded.updated_at_unix_ms",
                params![
                    input.conversation_id,
                    input.event_sequence,
                    input.event_hash,
                    input.consumed_at_unix_ms
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO messaging_consumption_markers(
                    item_id, event_id, conversation_id, payload_sha256, consumed_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    input.item_id,
                    input.event_id,
                    input.conversation_id,
                    input.payload_sha256,
                    input.consumed_at_unix_ms
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO messaging_lane_cursor(id, lane_sequence, consumer_epoch, updated_at_unix_ms)
                 VALUES (1, ?1, ?2, ?3)
                 ON CONFLICT(id) DO UPDATE SET
                    lane_sequence=excluded.lane_sequence,
                    consumer_epoch=excluded.consumer_epoch,
                    updated_at_unix_ms=excluded.updated_at_unix_ms",
                params![
                    input.lane_sequence,
                    i64::try_from(input.consumer_epoch).map_err(|_| "consumer epoch exceeds i64")?,
                    input.consumed_at_unix_ms
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "UPDATE messaging_inbox_items SET state = 'consumed' WHERE item_id = ?1",
                params![input.item_id],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO messaging_receipt_outbox(
                    receipt_id, event_id, receipt_bytes, state, created_at_unix_ms
                 ) VALUES (?1, ?2, ?3, 'pending', ?4)",
                params![
                    input.receipt_id,
                    input.event_id,
                    input.receipt_bytes,
                    input.consumed_at_unix_ms
                ],
            )
            .map_err(|error| error.to_string())?;
        if fail_point == ReceiveFailPoint::BeforeCommit {
            return Err("injected receive failure before commit".to_string());
        }
        transaction.commit().map_err(|error| error.to_string())?;
        Ok(ReceiveCommitResult::Committed)
    }

    /// Update the read cursor for a participant in a conversation.
    /// Uses MAX to ensure the cursor only advances forward.
    pub fn update_read_cursor(
        &self,
        conversation_id: &str,
        actor_ptid: &str,
        sequence: i64,
        now: i64,
    ) -> Result<(), String> {
        let connection = self.connection()?;
        connection
            .execute(
                "INSERT INTO read_cursors(conversation_id, actor_ptid, last_read_sequence, updated_at_unix_ms)
                 VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(conversation_id, actor_ptid) DO UPDATE SET
                    last_read_sequence = MAX(read_cursors.last_read_sequence, excluded.last_read_sequence),
                    updated_at_unix_ms = excluded.updated_at_unix_ms",
                params![conversation_id, actor_ptid, sequence, now],
            )
            .map_err(|error| format!("messaging store update_read_cursor: {error}"))?;
        Ok(())
    }

    pub fn read_cursor(
        &self,
        conversation_id: &str,
        actor_ptid: &str,
    ) -> Result<Option<i64>, String> {
        self.connection()?
            .query_row(
                "SELECT last_read_sequence FROM read_cursors
                 WHERE conversation_id = ?1 AND actor_ptid = ?2",
                params![conversation_id, actor_ptid],
                |row| row.get(0),
            )
            .optional()
            .map_err(|error| format!("messaging store read_cursor: {error}"))
    }

    /// Returns all reactions for a message as (actor_ptid, reaction, created_at_unix_ms).
    pub fn reactions_for_message(
        &self,
        message_id: &str,
    ) -> Result<Vec<(String, String, i64)>, String> {
        if message_id.trim().is_empty() {
            return Err("messaging reactions query requires message_id".to_string());
        }
        let connection = self.connection()?;
        load_reactions_for_message(&connection, message_id)
    }

    /// Returns all pins for a conversation as (message_id, actor_ptid, pinned_at_unix_ms).
    pub fn pins_for_conversation(
        &self,
        conversation_id: &str,
    ) -> Result<Vec<(String, String, i64)>, String> {
        if conversation_id.trim().is_empty() {
            return Err("messaging pins query requires conversation_id".to_string());
        }
        let connection = self.connection()?;
        load_pins_for_conversation(&connection, conversation_id)
    }

    #[cfg(any(test, feature = "acceptance-webdriver"))]
    pub fn acceptance_seed_conversation_clear_fixture(
        &self,
        station_peer_id: &str,
        plaintext_bytes: usize,
        now_unix_ms: i64,
    ) -> Result<(String, String), String> {
        if station_peer_id.trim().is_empty()
            || !(64 * 1024..=8 * 1024 * 1024).contains(&plaintext_bytes)
            || now_unix_ms <= 0
        {
            return Err("desktop conversation clear acceptance fixture is invalid".to_string());
        }
        let suffix = ulid::Ulid::new().to_string();
        let conversation_id = format!("acceptance-conversation-clear-{suffix}");
        let message_id = format!("acceptance-conversation-clear-message-{suffix}");
        let event_id = format!("event-{message_id}");
        let event_hash = Sha256::digest(event_id.as_bytes()).to_vec();
        let mut connection = self.connection()?;
        let actor_ptid: String = connection
            .query_row(
                "SELECT ptid FROM messaging_device_identity WHERE id = 1",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO messaging_conversations(
                    conversation_id, authority_station_id, federation_id,
                    kind, name, description, owner_ptid, membership_epoch,
                    mls_epoch, active, updated_at_unix_ms
                 ) VALUES(?1, ?2, 'acceptance-federation', 1,
                          'Conversation clear fixture', '', ?3, 1, 0, 1, ?4)",
                params![conversation_id, station_peer_id, actor_ptid, now_unix_ms,],
            )
            .map_err(|error| error.to_string())?;
        let plaintext = "c".repeat(plaintext_bytes);
        transaction
            .execute(
                "INSERT INTO messaging_authority_events(
                    conversation_id, event_id, event_sequence, event_hash,
                    committed_at_unix_ms
                 ) VALUES(?1, ?2, 1, ?3, ?4)",
                params![conversation_id, event_id, event_hash, now_unix_ms],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO messaging_authority_heads(
                    conversation_id, event_sequence, event_hash, updated_at_unix_ms
                 ) VALUES(?1, 1, ?2, ?3)",
                params![conversation_id, event_hash, now_unix_ms],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO messaging_message_projections(
                    conversation_id, event_id, event_sequence, message_id,
                    sender_ptid, sender_device_id, plaintext, delivery_state,
                    committed_at_unix_ms
                 ) VALUES(?1, ?2, 1, ?3, ?4, 'acceptance-peer-device',
                          ?5, 'consumed', ?6)",
                params![
                    conversation_id,
                    event_id,
                    message_id,
                    actor_ptid,
                    plaintext,
                    now_unix_ms,
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO messaging_consumption_markers(
                    item_id, event_id, conversation_id, payload_sha256,
                    consumed_at_unix_ms
                 ) VALUES(?1, ?2, ?3, ?4, ?5)",
                params![
                    format!("item-{message_id}"),
                    event_id,
                    conversation_id,
                    Sha256::digest(message_id.as_bytes()).to_vec(),
                    now_unix_ms,
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO messaging_message_search_fts(
                    conversation_id, message_id, plaintext, attachment_filenames
                 ) VALUES(?1, ?2, ?3, '')",
                params![conversation_id, message_id, fts_index_text(&plaintext)],
            )
            .map_err(|error| error.to_string())?;
        transaction.commit().map_err(|error| error.to_string())?;
        Ok((conversation_id, message_id))
    }

    #[cfg(any(test, feature = "acceptance-webdriver"))]
    pub fn acceptance_stage_restorable_command_fixture(
        &self,
        conversation_id: &str,
        message_id: &str,
        command_id: &str,
    ) -> Result<serde_json::Value, String> {
        if conversation_id.trim().is_empty()
            || message_id.trim().is_empty()
            || command_id.trim().is_empty()
        {
            return Err("restorable-command fixture identity is incomplete".to_string());
        }
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let before_cursor = transaction
            .query_row(
                "SELECT lane_sequence, consumer_epoch
                 FROM messaging_lane_cursor WHERE id = 1",
                [],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .unwrap_or_default();
        let state = transaction
            .query_row(
                "SELECT local.command_bytes, local.conversation_id, local.state,
                        outbox.command_bytes, outbox.conversation_id, outbox.state,
                        attempt.message_id, attempt.state, pending.state
                 FROM messaging_local_commands local
                 JOIN messaging_command_outbox outbox USING(command_id)
                 JOIN messaging_command_attempts attempt USING(command_id)
                 JOIN messaging_pending_messages pending
                   ON pending.conversation_id = attempt.conversation_id
                  AND pending.message_id = attempt.message_id
                 WHERE local.command_id = ?1
                   AND local.conversation_id = ?2
                   AND attempt.message_id = ?3",
                params![command_id, conversation_id, message_id],
                |row| {
                    Ok((
                        row.get::<_, Vec<u8>>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, Vec<u8>>(3)?,
                        row.get::<_, String>(4)?,
                        row.get::<_, String>(5)?,
                        row.get::<_, String>(6)?,
                        row.get::<_, String>(7)?,
                        row.get::<_, String>(8)?,
                    ))
                },
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "restorable-command fixture target is unavailable".to_string())?;
        if state.0 != state.3 || state.1 != conversation_id || state.4 != conversation_id {
            return Err("restorable-command fixture bytes or conversation mismatch".to_string());
        }
        if state.2 != "prepared"
            || state.5 != "pending"
            || state.7 != "prepared"
            || state.8 != "pending"
        {
            return Err("restorable-command fixture target is not freshly prepared".to_string());
        }
        let projection_count = transaction
            .query_row(
                "SELECT COUNT(*) FROM messaging_message_projections
                 WHERE conversation_id = ?1 AND message_id = ?2",
                params![conversation_id, message_id],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|error| error.to_string())?;
        let active_replacement_count = transaction
            .query_row(
                "SELECT COUNT(*) FROM messaging_command_attempts
                 WHERE conversation_id = ?1 AND message_id = ?2
                   AND command_id <> ?3
                   AND state NOT IN ('failed', 'superseded')",
                params![conversation_id, message_id, command_id],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|error| error.to_string())?;
        if projection_count != 0 || active_replacement_count != 0 {
            return Err(
                "restorable-command fixture refuses projected or active replacement state"
                    .to_string(),
            );
        }
        let local_changed = transaction
            .execute(
                "UPDATE messaging_local_commands SET state = 'superseded'
                 WHERE command_id = ?1 AND command_bytes = ?2
                   AND state = 'prepared'",
                params![command_id, &state.0],
            )
            .map_err(|error| error.to_string())?;
        let outbox_changed = transaction
            .execute(
                "UPDATE messaging_command_outbox
                 SET state = 'superseded', next_attempt_at_unix_ms = 0,
                     last_error_code = 'stale_delivery_plan'
                 WHERE command_id = ?1 AND command_bytes = ?2
                   AND state = 'pending'",
                params![command_id, &state.0],
            )
            .map_err(|error| error.to_string())?;
        let attempt_changed = transaction
            .execute(
                "UPDATE messaging_command_attempts SET state = 'superseded'
                 WHERE command_id = ?1 AND message_id = ?2
                   AND state = 'prepared'",
                params![command_id, message_id],
            )
            .map_err(|error| error.to_string())?;
        let pending_changed = transaction
            .execute(
                "UPDATE messaging_pending_messages
                 SET state = 'failed', next_attempt_at_unix_ms = 0,
                     last_error_code = 'stale_delivery_plan'
                 WHERE conversation_id = ?1 AND message_id = ?2
                   AND state = 'pending'",
                params![conversation_id, message_id],
            )
            .map_err(|error| error.to_string())?;
        let after_cursor = transaction
            .query_row(
                "SELECT lane_sequence, consumer_epoch
                 FROM messaging_lane_cursor WHERE id = 1",
                [],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .unwrap_or_default();
        if local_changed != 1
            || outbox_changed != 1
            || attempt_changed != 1
            || pending_changed != 1
            || before_cursor != after_cursor
        {
            return Err("restorable-command fixture transition was not fenced".to_string());
        }
        transaction.commit().map_err(|error| error.to_string())?;
        drop(connection);
        self.acceptance_interaction_snapshot(conversation_id, message_id, command_id)
    }

    #[cfg(any(test, feature = "acceptance-webdriver"))]
    pub fn acceptance_prepare_submitted_command_fixture(
        &self,
        conversation_id: &str,
        message_id: &str,
        command_id: &str,
    ) -> Result<serde_json::Value, String> {
        if conversation_id.trim().is_empty()
            || message_id.trim().is_empty()
            || command_id.trim().is_empty()
        {
            return Err("submitted-command fixture identity is incomplete".to_string());
        }
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let before_cursor = transaction
            .query_row(
                "SELECT lane_sequence, consumer_epoch
                 FROM messaging_lane_cursor WHERE id = 1",
                [],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .unwrap_or_default();
        let state = transaction
            .query_row(
                "SELECT local.command_bytes, local.conversation_id, local.state,
                        outbox.command_bytes, outbox.conversation_id, outbox.state,
                        outbox.last_error_code, attempt.message_id, attempt.state,
                        pending.state
                 FROM messaging_local_commands local
                 JOIN messaging_command_outbox outbox USING(command_id)
                 JOIN messaging_command_attempts attempt USING(command_id)
                 JOIN messaging_pending_messages pending
                   ON pending.conversation_id = attempt.conversation_id
                  AND pending.message_id = attempt.message_id
                 WHERE local.command_id = ?1
                   AND local.conversation_id = ?2
                   AND attempt.message_id = ?3",
                params![command_id, conversation_id, message_id],
                |row| {
                    Ok((
                        row.get::<_, Vec<u8>>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, Vec<u8>>(3)?,
                        row.get::<_, String>(4)?,
                        row.get::<_, String>(5)?,
                        row.get::<_, String>(6)?,
                        row.get::<_, String>(7)?,
                        row.get::<_, String>(8)?,
                        row.get::<_, String>(9)?,
                    ))
                },
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "submitted-command fixture target is unavailable".to_string())?;
        if state.0 != state.3 || state.1 != conversation_id || state.4 != conversation_id {
            return Err("submitted-command fixture bytes or conversation mismatch".to_string());
        }
        let already_submitted =
            state.2 == "submitted" && state.5 == "submitted" && state.8 == "submitted";
        let freshly_prepared = state.2 == "prepared"
            && state.5 == "pending"
            && state.8 == "prepared"
            && state.9 == "pending";
        let restorable_terminal = state.2 == "superseded"
            && state.5 == "superseded"
            && state.6 == "stale_delivery_plan"
            && state.8 == "superseded"
            && matches!(state.9.as_str(), "draft" | "failed");
        if !already_submitted && !restorable_terminal && !freshly_prepared {
            return Err("submitted-command fixture target is not safely restorable".to_string());
        }
        let projection_count = transaction
            .query_row(
                "SELECT COUNT(*) FROM messaging_message_projections
                 WHERE conversation_id = ?1 AND message_id = ?2",
                params![conversation_id, message_id],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|error| error.to_string())?;
        let active_replacement_count = transaction
            .query_row(
                "SELECT COUNT(*) FROM messaging_command_attempts
                 WHERE conversation_id = ?1 AND message_id = ?2
                   AND command_id <> ?3
                   AND state NOT IN ('failed', 'superseded')",
                params![conversation_id, message_id, command_id],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|error| error.to_string())?;
        if projection_count != 0 || active_replacement_count != 0 {
            return Err(
                "submitted-command fixture refuses projected or active replacement state"
                    .to_string(),
            );
        }
        let local_changed = transaction
            .execute(
                "UPDATE messaging_local_commands SET state = 'submitted'
                 WHERE command_id = ?1 AND command_bytes = ?2
                   AND state IN ('submitted', 'superseded', 'prepared')",
                params![command_id, &state.0],
            )
            .map_err(|error| error.to_string())?;
        let outbox_changed = transaction
            .execute(
                "UPDATE messaging_command_outbox
                 SET state = 'submitted', next_attempt_at_unix_ms = 0,
                     last_error_code = ''
                 WHERE command_id = ?1 AND command_bytes = ?2
                   AND state IN ('submitted', 'superseded', 'pending')",
                params![command_id, &state.0],
            )
            .map_err(|error| error.to_string())?;
        let attempt_changed = transaction
            .execute(
                "UPDATE messaging_command_attempts SET state = 'submitted'
                 WHERE command_id = ?1 AND message_id = ?2
                   AND state IN ('submitted', 'superseded', 'prepared')",
                params![command_id, message_id],
            )
            .map_err(|error| error.to_string())?;
        let pending_changed = transaction
            .execute(
                "UPDATE messaging_pending_messages
                 SET state = 'submitted', next_attempt_at_unix_ms = 0,
                     last_error_code = ''
                 WHERE conversation_id = ?1 AND message_id = ?2
                   AND state IN ('submitted', 'draft', 'failed', 'pending')",
                params![conversation_id, message_id],
            )
            .map_err(|error| error.to_string())?;
        let after_cursor = transaction
            .query_row(
                "SELECT lane_sequence, consumer_epoch
                 FROM messaging_lane_cursor WHERE id = 1",
                [],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .unwrap_or_default();
        if local_changed != 1
            || outbox_changed != 1
            || attempt_changed != 1
            || pending_changed != 1
            || before_cursor != after_cursor
        {
            return Err("submitted-command fixture transition was not fenced".to_string());
        }
        transaction.commit().map_err(|error| error.to_string())?;
        drop(connection);
        self.acceptance_interaction_snapshot(conversation_id, message_id, command_id)
    }

    #[cfg(any(test, feature = "acceptance-webdriver"))]
    pub fn acceptance_interaction_snapshot(
        &self,
        conversation_id: &str,
        message_id: &str,
        command_id: &str,
    ) -> Result<serde_json::Value, String> {
        if conversation_id.trim().is_empty() || message_id.trim().is_empty() {
            return Err("acceptance interaction snapshot requires conversation and message".into());
        }
        let connection = self.connection()?;
        let projection = connection
            .query_row(
                "SELECT event_id, event_sequence, delivery_state,
                        reply_to_message_id, thread_root_message_id,
                        edited_text, edited_at_unix_ms, retracted,
                        plaintext = '', hidden_for_actor
                 FROM messaging_message_projections
                 WHERE conversation_id = ?1 AND message_id = ?2",
                params![conversation_id, message_id],
                |row| {
                    Ok(serde_json::json!({
                        "eventId": row.get::<_, String>(0)?,
                        "eventSequence": row.get::<_, i64>(1)?,
                        "deliveryState": row.get::<_, String>(2)?,
                        "replyToMessageId": row.get::<_, Option<String>>(3)?.unwrap_or_default(),
                        "threadRootMessageId": row.get::<_, Option<String>>(4)?.unwrap_or_default(),
                        "editedTextSha256": row
                            .get::<_, Option<String>>(5)?
                            .map(|value| hex::encode(Sha256::digest(value.as_bytes())))
                            .unwrap_or_default(),
                        "editedAtUnixMs": row.get::<_, Option<i64>>(6)?.unwrap_or_default(),
                        "retracted": row.get::<_, i64>(7)? != 0,
                        "plaintextEmpty": row.get::<_, i64>(8)? != 0,
                        "hiddenForActor": row.get::<_, i64>(9)? != 0,
                    }))
                },
            )
            .optional()
            .map_err(|error| error.to_string())?;
        let intent = if command_id.trim().is_empty() {
            None
        } else {
            connection
                .query_row(
                    "SELECT intent.interaction_kind, intent.state, command.command_bytes
                     FROM messaging_interaction_intents intent
                     JOIN messaging_local_commands command USING(command_id)
                     WHERE intent.command_id = ?1",
                    params![command_id],
                    |row| {
                        Ok(serde_json::json!({
                            "commandId": command_id,
                            "kind": row.get::<_, String>(0)?,
                            "state": row.get::<_, String>(1)?,
                            "commandSha256": hex::encode(Sha256::digest(
                                row.get::<_, Vec<u8>>(2)?.as_slice()
                            )),
                        }))
                    },
                )
                .optional()
                .map_err(|error| error.to_string())?
        };
        let outbox = if command_id.trim().is_empty() {
            None
        } else {
            connection
                .query_row(
                    "SELECT state, attempt_count, next_attempt_at_unix_ms,
                            last_error_code, command_bytes
                     FROM messaging_command_outbox
                     WHERE command_id = ?1",
                    params![command_id],
                    |row| {
                        Ok(serde_json::json!({
                            "state": row.get::<_, String>(0)?,
                            "attemptCount": row.get::<_, i64>(1)?,
                            "nextAttemptAtUnixMs": row.get::<_, i64>(2)?,
                            "lastErrorCode": row.get::<_, String>(3)?,
                            "commandSha256": hex::encode(Sha256::digest(
                                row.get::<_, Vec<u8>>(4)?.as_slice()
                            )),
                        }))
                    },
                )
                .optional()
                .map_err(|error| error.to_string())?
        };
        let authority_head = connection
            .query_row(
                "SELECT event_sequence, event_hash
                 FROM messaging_authority_heads
                 WHERE conversation_id = ?1",
                params![conversation_id],
                |row| {
                    Ok(serde_json::json!({
                        "eventSequence": row.get::<_, i64>(0)?,
                        "eventHash": hex::encode(row.get::<_, Vec<u8>>(1)?),
                    }))
                },
            )
            .optional()
            .map_err(|error| error.to_string())?;
        let direct_sessions = {
            let mut statement = connection
                .prepare(
                    "SELECT session_id, generation, self_public_key,
                            peer_ratchet_public_key, root_key,
                            send_chain_key, receive_chain_key,
                            send_counter, receive_counter, previous_counter,
                            updated_at_unix_ms
                     FROM direct_sessions
                     WHERE conversation_id = ?1
                     ORDER BY generation DESC, session_id",
                )
                .map_err(|error| error.to_string())?;
            let sessions = statement
                .query_map(params![conversation_id], |row| {
                    let digest = |value: Option<Vec<u8>>| {
                        value
                            .map(|bytes| hex::encode(Sha256::digest(bytes)))
                            .unwrap_or_default()
                    };
                    Ok(serde_json::json!({
                        "sessionId": row.get::<_, String>(0)?,
                        "generation": row.get::<_, i64>(1)?,
                        "selfPublicKey": hex::encode(row.get::<_, Vec<u8>>(2)?),
                        "peerPublicKey": row
                            .get::<_, Option<Vec<u8>>>(3)?
                            .map(hex::encode)
                            .unwrap_or_default(),
                        "rootKeySha256": digest(Some(row.get::<_, Vec<u8>>(4)?)),
                        "sendChainSha256": digest(row.get::<_, Option<Vec<u8>>>(5)?),
                        "receiveChainSha256": digest(row.get::<_, Option<Vec<u8>>>(6)?),
                        "sendCounter": row.get::<_, i64>(7)?,
                        "receiveCounter": row.get::<_, i64>(8)?,
                        "previousCounter": row.get::<_, i64>(9)?,
                        "updatedAtUnixMs": row.get::<_, i64>(10)?,
                    }))
                })
                .map_err(|error| error.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|error| error.to_string())?;
            sessions
        };
        let command_ledger = {
            let mut statement = connection
                .prepare(
                    "SELECT attempt.command_id, attempt.message_id, attempt.state,
                            local.state, outbox.state, outbox.attempt_count,
                            outbox.last_error_code, pending.state,
                            pending.attempt_count, pending.last_error_code,
                            pending.next_attempt_at_unix_ms
                     FROM messaging_command_attempts attempt
                     JOIN messaging_local_commands local USING(command_id)
                     JOIN messaging_command_outbox outbox USING(command_id)
                     LEFT JOIN messaging_pending_messages pending
                       ON pending.conversation_id = attempt.conversation_id
                      AND pending.message_id = attempt.message_id
                     WHERE attempt.conversation_id = ?1
                     ORDER BY attempt.created_at_unix_ms, attempt.command_id",
                )
                .map_err(|error| error.to_string())?;
            let commands = statement
                .query_map(params![conversation_id], |row| {
                    Ok(serde_json::json!({
                        "commandId": row.get::<_, String>(0)?,
                        "messageId": row.get::<_, String>(1)?,
                        "attemptState": row.get::<_, String>(2)?,
                        "localState": row.get::<_, String>(3)?,
                        "outboxState": row.get::<_, String>(4)?,
                        "outboxAttemptCount": row.get::<_, i64>(5)?,
                        "outboxErrorCode": row.get::<_, String>(6)?,
                        "draftState": row.get::<_, Option<String>>(7)?.unwrap_or_default(),
                        "draftAttemptCount": row.get::<_, Option<i64>>(8)?.unwrap_or_default(),
                        "draftErrorCode": row.get::<_, Option<String>>(9)?.unwrap_or_default(),
                        "draftNextAttemptAtUnixMs": row
                            .get::<_, Option<i64>>(10)?
                            .unwrap_or_default(),
                    }))
                })
                .map_err(|error| error.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|error| error.to_string())?;
            commands
        };
        let reactions = load_reactions_for_message(&connection, message_id)?
            .into_iter()
            .map(|(actor_ptid, reaction, created_at_unix_ms)| {
                serde_json::json!({
                    "actorPtid": actor_ptid,
                    "reaction": reaction,
                    "createdAtUnixMs": created_at_unix_ms,
                })
            })
            .collect::<Vec<_>>();
        let pins = load_pins_for_conversation(&connection, conversation_id)?
            .into_iter()
            .filter(|(candidate, _, _)| candidate == message_id)
            .map(|(_, actor_ptid, pinned_at_unix_ms)| {
                serde_json::json!({
                    "actorPtid": actor_ptid,
                    "pinnedAtUnixMs": pinned_at_unix_ms,
                })
            })
            .collect::<Vec<_>>();
        let read_cursors = {
            let mut statement = connection
                .prepare(
                    "SELECT actor_ptid, last_read_sequence
                     FROM read_cursors
                     WHERE conversation_id = ?1
                     ORDER BY actor_ptid",
                )
                .map_err(|error| error.to_string())?;
            let cursors = statement
                .query_map(params![conversation_id], |row| {
                    Ok(serde_json::json!({
                        "actorPtid": row.get::<_, String>(0)?,
                        "lastReadSequence": row.get::<_, i64>(1)?,
                    }))
                })
                .map_err(|error| error.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|error| error.to_string())?;
            cursors
        };
        let redaction_tombstones = {
            let mut statement = connection
                .prepare(
                    "SELECT kind, authority_sequence,
                            lower(hex(authority_event_hash)), applied_at_unix_ms
                     FROM message_redaction_tombstones
                     WHERE conversation_id = ?1 AND message_id = ?2
                     ORDER BY kind",
                )
                .map_err(|error| error.to_string())?;
            let rows = statement
                .query_map(params![conversation_id, message_id], |row| {
                    Ok(serde_json::json!({
                        "kind": row.get::<_, String>(0)?,
                        "authoritySequence": row.get::<_, i64>(1)?,
                        "authorityEventHash": row.get::<_, String>(2)?,
                        "appliedAtUnixMs": row.get::<_, i64>(3)?,
                    }))
                })
                .map_err(|error| error.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|error| error.to_string())?;
            rows
        };
        let search_entry_count = connection
            .query_row(
                "SELECT COUNT(*) FROM messaging_message_search_fts
                 WHERE conversation_id = ?1 AND message_id = ?2",
                params![conversation_id, message_id],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|error| error.to_string())?;
        let attachment_projection_count = connection
            .query_row(
                "SELECT COUNT(*) FROM messaging_attachment_projections
                 WHERE message_id = ?1",
                params![message_id],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|error| error.to_string())?;
        let attachment_transfer_count = connection
            .query_row(
                "SELECT COUNT(*) FROM messaging_attachment_transfers
                 WHERE conversation_id = ?1 AND message_id = ?2",
                params![conversation_id, message_id],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|error| error.to_string())?;
        let redaction_cleanup = {
            let mut statement = connection
                .prepare(
                    "SELECT operation_id, scope_kind, state,
                            estimated_reclaimable_bytes, physical_bytes_before,
                            physical_bytes_after, last_error_code
                     FROM chat_cleanup_journal
                     WHERE conversation_id = ?1
                       AND scope_kind IN ('actor_hide', 'retract')
                     ORDER BY created_at_unix_ms, operation_id",
                )
                .map_err(|error| error.to_string())?;
            let rows = statement
                .query_map(params![conversation_id], |row| {
                    Ok(serde_json::json!({
                        "operationId": row.get::<_, String>(0)?,
                        "scopeKind": row.get::<_, String>(1)?,
                        "state": row.get::<_, String>(2)?,
                        "estimatedReclaimableBytes": row.get::<_, i64>(3)?,
                        "physicalBytesBefore": row.get::<_, i64>(4)?,
                        "physicalBytesAfter": row.get::<_, Option<i64>>(5)?,
                        "lastErrorCode": row.get::<_, Option<String>>(6)?,
                    }))
                })
                .map_err(|error| error.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|error| error.to_string())?;
            rows
        };
        let consumption_count = connection
            .query_row(
                "SELECT COUNT(*) FROM messaging_consumption_markers
                 WHERE conversation_id = ?1",
                params![conversation_id],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|error| error.to_string())?;
        let (lane_sequence, consumer_epoch) = connection
            .query_row(
                "SELECT lane_sequence, consumer_epoch
                 FROM messaging_lane_cursor WHERE id = 1",
                [],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .unwrap_or_default();
        Ok(serde_json::json!({
            "conversationId": conversation_id,
            "messageId": message_id,
            "projection": projection,
            "intent": intent,
            "outbox": outbox,
            "authorityHead": authority_head,
            "directSessions": direct_sessions,
            "commandLedger": command_ledger,
            "reactions": reactions,
            "pins": pins,
            "readCursors": read_cursors,
            "redactionTombstones": redaction_tombstones,
            "searchEntryCount": search_entry_count,
            "attachmentProjectionCount": attachment_projection_count,
            "attachmentTransferCount": attachment_transfer_count,
            "redactionCleanup": redaction_cleanup,
            "consumptionCount": consumption_count,
            "laneSequence": lane_sequence,
            "consumerEpoch": consumer_epoch,
        }))
    }

    #[cfg(test)]
    pub(super) fn in_memory() -> Result<Self, String> {
        Self::from_connection(Connection::open_in_memory().map_err(|error| error.to_string())?)
    }
}

impl MessagingRepository for MessagingStore {
    fn persist_claimed_item(
        &self,
        item_id: &str,
        event_id: &str,
        conversation_id: &str,
        lane_sequence: i64,
        consumer_epoch: u64,
        payload_sha256: &[u8],
        opaque_payload: &[u8],
        now_unix_ms: i64,
    ) -> Result<(), String> {
        MessagingStore::persist_claimed_item(
            self,
            item_id,
            event_id,
            conversation_id,
            lane_sequence,
            consumer_epoch,
            payload_sha256,
            opaque_payload,
            now_unix_ms,
        )
    }

    fn consumption_marker_matches(
        &self,
        item_id: &str,
        payload_sha256: &[u8],
    ) -> Result<bool, String> {
        MessagingStore::consumption_marker_matches(self, item_id, payload_sha256)
    }

    fn lane_checkpoint(&self) -> Result<(i64, u64), String> {
        MessagingStore::lane_checkpoint(self)
    }

    fn commit_conversation_state(
        &self,
        commit: &CoreConversationStateReceiveCommit<'_>,
    ) -> Result<CoreReceiveCommitResult, String> {
        let projection = desktop_core_conversation_projection(commit.projection);
        map_receive_result(MessagingStore::commit_conversation_state(
            self,
            &ConversationStateReceiveCommit {
                item_id: commit.item_id,
                event_id: commit.event_id,
                conversation_id: commit.conversation_id,
                event_sequence: commit.event_sequence,
                lane_sequence: commit.lane_sequence,
                consumer_epoch: commit.consumer_epoch,
                payload_sha256: commit.payload_sha256,
                event_hash: commit.event_hash,
                previous_event_hash: commit.previous_event_hash,
                projection: &projection,
                receipt_id: commit.receipt_id,
                receipt_bytes: commit.receipt_bytes,
                consumed_at_unix_ms: commit.consumed_at_unix_ms,
            },
        )?)
    }

    fn commit_member_authority_state(
        &self,
        commit: &CoreMemberAuthorityReceiveCommit<'_>,
    ) -> Result<CoreReceiveCommitResult, String> {
        let projection = desktop_core_conversation_projection(commit.state.projection);
        map_receive_result(MessagingStore::commit_member_authority_state(
            self,
            &MemberAuthorityReceiveCommit {
                state: ConversationStateReceiveCommit {
                    item_id: commit.state.item_id,
                    event_id: commit.state.event_id,
                    conversation_id: commit.state.conversation_id,
                    event_sequence: commit.state.event_sequence,
                    lane_sequence: commit.state.lane_sequence,
                    consumer_epoch: commit.state.consumer_epoch,
                    payload_sha256: commit.state.payload_sha256,
                    event_hash: commit.state.event_hash,
                    previous_event_hash: commit.state.previous_event_hash,
                    projection: &projection,
                    receipt_id: commit.state.receipt_id,
                    receipt_bytes: commit.state.receipt_bytes,
                    consumed_at_unix_ms: commit.state.consumed_at_unix_ms,
                },
                command_id: commit.command_id,
                operator_ptid: commit.operator_ptid,
                operator_device_id: commit.operator_device_id,
                action: commit.action,
                target_ptid: commit.target_ptid,
            },
        )?)
    }

    fn commit_conversation_mutation_event(
        &self,
        commit: &CoreConversationMutationReceiveCommit<'_>,
    ) -> Result<CoreReceiveCommitResult, String> {
        let mutation = match &commit.mutation {
            CoreConversationMutation::Update {
                name,
                description,
                avatar_object_id,
            } => ConversationMutation::Update {
                name: *name,
                description: *description,
                avatar_object_id: *avatar_object_id,
            },
            CoreConversationMutation::Dissolve => ConversationMutation::Dissolve,
        };
        map_receive_result(MessagingStore::commit_conversation_mutation_event(
            self,
            &ConversationMutationReceiveCommit {
                item_id: commit.item_id,
                event_id: commit.event_id,
                conversation_id: commit.conversation_id,
                command_id: commit.command_id,
                event_sequence: commit.event_sequence,
                lane_sequence: commit.lane_sequence,
                consumer_epoch: commit.consumer_epoch,
                payload_sha256: commit.payload_sha256,
                event_hash: commit.event_hash,
                previous_event_hash: commit.previous_event_hash,
                membership_epoch: commit.membership_epoch,
                mls_epoch: commit.mls_epoch,
                mutation,
                receipt_id: commit.receipt_id,
                receipt_bytes: commit.receipt_bytes,
                consumed_at_unix_ms: commit.consumed_at_unix_ms,
            },
        )?)
    }

    fn conversation_projections(&self) -> Result<Vec<CoreConversationProjection>, String> {
        MessagingStore::conversation_projections(self).map(|projections| {
            projections
                .into_iter()
                .map(core_conversation_projection)
                .collect()
        })
    }

    fn commit_public_event(
        &self,
        commit: &CorePublicEventReceiveCommit<'_>,
    ) -> Result<CoreReceiveCommitResult, String> {
        map_receive_result(MessagingStore::commit_public_event(
            self,
            &PublicEventReceiveCommit {
                item_id: commit.item_id,
                event_id: commit.event_id,
                conversation_id: commit.conversation_id,
                command_id: commit.command_id,
                message_id: commit.message_id,
                event_sequence: commit.event_sequence,
                lane_sequence: commit.lane_sequence,
                consumer_epoch: commit.consumer_epoch,
                payload_sha256: commit.payload_sha256,
                event_hash: commit.event_hash,
                previous_event_hash: commit.previous_event_hash,
                sender_ptid: commit.sender_ptid,
                sender_device_id: commit.sender_device_id,
                attachments: commit.attachments,
                reply_to_message_id: commit.reply_to_message_id,
                thread_root_message_id: commit.thread_root_message_id,
                committed_at_unix_ms: commit.committed_at_unix_ms,
                receipt_id: commit.receipt_id,
                receipt_bytes: commit.receipt_bytes,
                consumed_at_unix_ms: commit.consumed_at_unix_ms,
            },
        )?)
    }

    fn commit_interaction_event(
        &self,
        commit: &CoreInteractionReceiveCommit<'_>,
    ) -> Result<CoreReceiveCommitResult, String> {
        let mutation = match &commit.mutation {
            CoreInteractionMutation::ObserveOnly => InteractionMutation::ObserveOnly,
            CoreInteractionMutation::Edit {
                edited_text,
                edited_at_unix_ms,
            } => InteractionMutation::Edit {
                edited_text,
                edited_at_unix_ms: *edited_at_unix_ms,
            },
            CoreInteractionMutation::Retract => InteractionMutation::Retract,
            CoreInteractionMutation::HideForActor => InteractionMutation::HideForActor,
            CoreInteractionMutation::Moderate {
                moderator_ptid,
                reason_code,
                moderated_at_unix_ms,
            } => InteractionMutation::Moderate {
                moderator_ptid,
                reason_code,
                moderated_at_unix_ms: *moderated_at_unix_ms,
            },
            CoreInteractionMutation::Reaction {
                actor_ptid,
                reaction,
                removed,
                created_at_unix_ms,
            } => InteractionMutation::Reaction {
                actor_ptid,
                reaction,
                removed: *removed,
                created_at_unix_ms: *created_at_unix_ms,
            },
            CoreInteractionMutation::Pin {
                actor_ptid,
                removed,
                pinned_at_unix_ms,
            } => InteractionMutation::Pin {
                actor_ptid,
                removed: *removed,
                pinned_at_unix_ms: *pinned_at_unix_ms,
            },
        };
        map_receive_result(MessagingStore::commit_interaction_event(
            self,
            &InteractionReceiveCommit {
                item_id: commit.item_id,
                event_id: commit.event_id,
                command_id: commit.command_id,
                conversation_id: commit.conversation_id,
                event_sequence: commit.event_sequence,
                lane_sequence: commit.lane_sequence,
                consumer_epoch: commit.consumer_epoch,
                payload_sha256: commit.payload_sha256,
                event_hash: commit.event_hash,
                previous_event_hash: commit.previous_event_hash,
                message_id: commit.message_id,
                mutation,
                mls_session_state: commit.mls_session_state,
                membership_epoch: commit.membership_epoch,
                mls_epoch: commit.mls_epoch,
                receipt_id: commit.receipt_id,
                receipt_bytes: commit.receipt_bytes,
                consumed_at_unix_ms: commit.consumed_at_unix_ms,
            },
        )?)
    }

    fn commit_delivery_receipt(
        &self,
        commit: &CoreDeliveryReceiptReceiveCommit<'_>,
    ) -> Result<(), String> {
        MessagingStore::commit_delivery_receipt(
            self,
            &DeliveryReceiptReceiveCommit {
                item_id: commit.item_id,
                message_id: commit.message_id,
                conversation_id: commit.conversation_id,
                consumer_ptid: commit.consumer_ptid,
                consumer_device_id: commit.consumer_device_id,
                lane_sequence: commit.lane_sequence,
                consumer_epoch: commit.consumer_epoch,
                payload_sha256: commit.payload_sha256,
                delivery_state: commit.delivery_state,
                consumed_at_unix_ms: commit.consumed_at_unix_ms,
            },
        )
        .map(|_| ())
    }

    fn commit_actor_read_cursor(
        &self,
        commit: &CoreActorReadReceiveCommit<'_>,
    ) -> Result<(), String> {
        MessagingStore::commit_actor_read_cursor(
            self,
            &ActorReadReceiveCommit {
                item_id: commit.item_id,
                event_id: commit.event_id,
                conversation_id: commit.conversation_id,
                reader_ptid: commit.reader_ptid,
                last_read_sequence: commit.last_read_sequence,
                lane_sequence: commit.lane_sequence,
                consumer_epoch: commit.consumer_epoch,
                payload_sha256: commit.payload_sha256,
                consumed_at_unix_ms: commit.consumed_at_unix_ms,
            },
        )
        .map(|_| ())
    }

    fn next_command(&self, now_unix_ms: i64) -> Result<Option<CommandOutboxEntry>, String> {
        MessagingStore::next_command(self, now_unix_ms)
    }

    fn mark_command_submitted(
        &self,
        command_id: &str,
        command_bytes: &[u8],
        attempt_count: u32,
    ) -> Result<(), String> {
        MessagingStore::mark_command_submitted(self, command_id, command_bytes, attempt_count)
    }

    fn mark_command_retry(
        &self,
        command_id: &str,
        command_bytes: &[u8],
        attempt_count: u32,
        next_attempt_at_unix_ms: i64,
        error_code: &str,
    ) -> Result<(), String> {
        MessagingStore::mark_command_retry(
            self,
            command_id,
            command_bytes,
            attempt_count,
            next_attempt_at_unix_ms,
            error_code,
        )
    }

    fn mark_command_failed(
        &self,
        command_id: &str,
        command_bytes: &[u8],
        attempt_count: u32,
        error_code: &str,
    ) -> Result<(), String> {
        MessagingStore::mark_command_failed(
            self,
            command_id,
            command_bytes,
            attempt_count,
            error_code,
        )
    }

    fn mark_command_superseded(
        &self,
        command_id: &str,
        command_bytes: &[u8],
        attempt_count: u32,
    ) -> Result<(), String> {
        MessagingStore::mark_command_superseded(self, command_id, command_bytes, attempt_count)
    }

    fn submitted_commands(&self) -> Result<Vec<SubmittedCommand>, String> {
        MessagingStore::submitted_commands(self)
    }

    fn apply_command_reconciliations(
        &self,
        reconciliations: &[CommandReconciliation],
        retry_at_unix_ms: i64,
    ) -> Result<(), String> {
        MessagingStore::apply_command_reconciliations(self, reconciliations, retry_at_unix_ms)
    }

    fn authority_head(&self, conversation_id: &str) -> Result<(i64, Vec<u8>), String> {
        MessagingStore::authority_head(self, conversation_id)
    }

    fn load_direct_session(&self, session_id: &str) -> Result<Option<DirectSession>, String> {
        MessagingStore::load_direct_session(self, session_id)
    }

    fn load_direct_skipped_keys(
        &self,
        session_id: &str,
    ) -> Result<Vec<DrSkippedMessageKey>, String> {
        MessagingStore::load_direct_skipped_keys(self, session_id)
    }

    fn commit_direct_receive(
        &self,
        commit: &CoreDirectReceiveCommit<'_>,
    ) -> Result<CoreReceiveCommitResult, String> {
        let projection = MessageProjection {
            conversation_id: commit.projection.conversation_id.clone(),
            event_id: commit.projection.event_id.clone(),
            event_sequence: commit.projection.event_sequence,
            message_id: commit.projection.message_id.clone(),
            sender_ptid: commit.projection.sender_ptid.clone(),
            sender_device_id: commit.projection.sender_device_id.clone(),
            plaintext: commit.projection.plaintext.clone(),
            attachments: commit.projection.attachments.clone(),
            committed_at_unix_ms: commit.projection.committed_at_unix_ms,
            reply_to_message_id: commit.projection.reply_to_message_id.clone(),
            thread_root_message_id: commit.projection.thread_root_message_id.clone(),
            edited_text: None,
            edited_at_unix_ms: None,
            retracted: false,
            mentions: commit.projection.mentions.clone(),
        };
        map_receive_result(MessagingStore::commit_direct_receive(
            self,
            &DirectReceiveCommit {
                item_id: commit.item_id,
                event_id: commit.event_id,
                conversation_id: commit.conversation_id,
                lane_sequence: commit.lane_sequence,
                consumer_epoch: commit.consumer_epoch,
                payload_sha256: commit.payload_sha256,
                event_hash: commit.event_hash,
                previous_event_hash: commit.previous_event_hash,
                session: commit.session,
                new_skipped: commit.new_skipped,
                consumed_skipped: commit.consumed_skipped,
                consumed_one_time_prekey_id: commit.consumed_one_time_prekey_id,
                projection: &projection,
                reply_to_message_id: projection.reply_to_message_id.as_deref(),
                thread_root_message_id: projection.thread_root_message_id.as_deref(),
                receipt_id: commit.receipt_id,
                receipt_bytes: commit.receipt_bytes,
                consumed_at_unix_ms: commit.consumed_at_unix_ms,
            },
        )?)
    }

    fn commit_direct_edit(
        &self,
        commit: &CoreDirectEditCommit<'_>,
    ) -> Result<CoreReceiveCommitResult, String> {
        map_receive_result(MessagingStore::commit_direct_edit(
            self,
            &DirectEditCommit {
                item_id: commit.item_id,
                event_id: commit.event_id,
                conversation_id: commit.conversation_id,
                lane_sequence: commit.lane_sequence,
                consumer_epoch: commit.consumer_epoch,
                payload_sha256: commit.payload_sha256,
                event_hash: commit.event_hash,
                previous_event_hash: commit.previous_event_hash,
                event_sequence: commit.event_sequence,
                session: commit.session,
                new_skipped: commit.new_skipped,
                consumed_skipped: commit.consumed_skipped,
                consumed_one_time_prekey_id: commit.consumed_one_time_prekey_id,
                message_id: commit.message_id,
                edited_text: commit.edited_text,
                edited_at_unix_ms: commit.edited_at_unix_ms,
                receipt_id: commit.receipt_id,
                receipt_bytes: commit.receipt_bytes,
                consumed_at_unix_ms: commit.consumed_at_unix_ms,
            },
        )?)
    }

    fn commit_service_plaintext_receive(
        &self,
        commit: &CoreServicePlaintextReceiveCommit<'_>,
    ) -> Result<CoreReceiveCommitResult, String> {
        let content_bytes = commit.projection.content.encode_to_vec();
        let source_context_bytes = commit
            .projection
            .source_context
            .as_ref()
            .map(Message::encode_to_vec)
            .unwrap_or_default();
        map_receive_result(MessagingStore::commit_service_plaintext_receive(
            self,
            &ServicePlaintextReceiveCommit {
                item_id: commit.item_id,
                event_id: commit.event_id,
                conversation_id: commit.conversation_id,
                event_sequence: commit.event_sequence,
                lane_sequence: commit.lane_sequence,
                consumer_epoch: commit.consumer_epoch,
                payload_sha256: commit.payload_sha256,
                event_hash: commit.event_hash,
                previous_event_hash: commit.previous_event_hash,
                message_id: &commit.projection.message_id,
                sender_ptid: &commit.projection.sender_ptid,
                sender_device_id: &commit.projection.sender_device_id,
                fallback_text: &commit.projection.fallback_text,
                service_message: ServiceMessageCommit {
                    source_namespace: &commit.projection.source_namespace,
                    content_bytes: &content_bytes,
                    source_context_bytes: &source_context_bytes,
                },
                committed_at_unix_ms: commit.projection.committed_at_unix_ms,
                receipt_id: commit.receipt_id,
                receipt_bytes: commit.receipt_bytes,
                consumed_at_unix_ms: commit.consumed_at_unix_ms,
            },
        )?)
    }

    fn commit_skipped_endpoint_payload(
        &self,
        commit: &CoreSkippedEndpointReceiveCommit<'_>,
    ) -> Result<CoreReceiveCommitResult, String> {
        map_receive_result(MessagingStore::commit_skipped_endpoint_payload(
            self,
            &SkippedEndpointReceiveCommit {
                item_id: commit.item_id,
                event_id: commit.event_id,
                conversation_id: commit.conversation_id,
                event_sequence: commit.event_sequence,
                lane_sequence: commit.lane_sequence,
                consumer_epoch: commit.consumer_epoch,
                payload_sha256: commit.payload_sha256,
                event_hash: commit.event_hash,
                previous_event_hash: commit.previous_event_hash,
                receipt_id: commit.receipt_id,
                receipt_bytes: commit.receipt_bytes,
                consumed_at_unix_ms: commit.consumed_at_unix_ms,
            },
        )?)
    }

    fn commit_rejected_endpoint_payload(
        &self,
        commit: &CoreRejectedItemReceiveCommit<'_>,
    ) -> Result<CoreReceiveCommitResult, String> {
        map_receive_result(MessagingStore::commit_rejected_endpoint_payload(
            self,
            &RejectedItemReceiveCommit {
                item_id: commit.item_id,
                event_id: commit.event_id,
                conversation_id: commit.conversation_id,
                lane_sequence: commit.lane_sequence,
                consumer_epoch: commit.consumer_epoch,
                payload_sha256: commit.payload_sha256,
                reject_code: commit.reject_code,
                reject_detail: commit.reject_detail,
                receipt_id: commit.receipt_id,
                receipt_bytes: commit.receipt_bytes,
                rejected_at_unix_ms: commit.rejected_at_unix_ms,
            },
        )?)
    }

    fn load_signed_prekey(&self, id: i32) -> Result<[u8; 32], String> {
        MessagingStore::load_signed_prekey(self, id)
    }

    fn load_one_time_prekey(&self, id: i32) -> Result<[u8; 32], String> {
        MessagingStore::load_one_time_prekey(self, id)
    }

    fn validate_integrity(&self) -> Result<(), String> {
        MessagingStore::validate_integrity(self)
    }

    fn prepare_for_atomic_replace(&self) -> Result<(), String> {
        MessagingStore::prepare_for_atomic_replace(self)
    }
}

impl CommandResultRepository for MessagingStore {
    fn persist_claimed_item(
        &self,
        item_id: &str,
        event_id: &str,
        conversation_id: &str,
        lane_sequence: i64,
        consumer_epoch: u64,
        payload_sha256: &[u8],
        opaque_payload: &[u8],
        now_unix_ms: i64,
    ) -> Result<(), String> {
        MessagingStore::persist_claimed_item(
            self,
            item_id,
            event_id,
            conversation_id,
            lane_sequence,
            consumer_epoch,
            payload_sha256,
            opaque_payload,
            now_unix_ms,
        )
    }

    fn consumption_marker_matches(
        &self,
        item_id: &str,
        payload_sha256: &[u8],
    ) -> Result<bool, String> {
        MessagingStore::consumption_marker_matches(self, item_id, payload_sha256)
    }

    fn command_bytes(&self, conversation_id: &str, command_id: &str) -> Result<Vec<u8>, String> {
        MessagingStore::command_bytes(self, conversation_id, command_id)
    }

    fn commit_command_result(
        &self,
        commit: &CommandResultReceiveCommit<'_>,
    ) -> Result<CoreReceiveCommitResult, String> {
        MessagingStore::commit_command_result(self, commit).map(|result| match result {
            ReceiveCommitResult::Committed => CoreReceiveCommitResult::Committed,
            ReceiveCommitResult::AlreadyCommitted => CoreReceiveCommitResult::AlreadyCommitted,
        })
    }
}

impl DeviceEnrollmentRepository for MessagingStore {
    fn device_enrollment(&self) -> Result<Option<FreshDeviceEnrollment>, String> {
        MessagingStore::device_enrollment(self)
    }

    fn install_fresh_device_identity(
        &self,
        state: &FreshDeviceIdentityState,
    ) -> Result<(), String> {
        MessagingStore::install_fresh_device_identity(self, state)
    }

    fn pending_device_enrollment(&self) -> Result<Option<FreshDeviceEnrollment>, String> {
        MessagingStore::pending_device_enrollment(self)
    }

    fn complete_device_enrollment(&self, device_id: &str) -> Result<(), String> {
        MessagingStore::complete_device_enrollment(self, device_id)
    }

    fn reset_device_enrollment(&self) -> Result<bool, String> {
        MessagingStore::reset_device_enrollment(self)
    }
}

impl PreKeyRepository for MessagingStore {
    fn has_prekey_bundle(&self) -> Result<bool, String> {
        MessagingStore::has_prekey_bundle(self)
    }

    fn install_fresh_prekey_bundle(
        &self,
        signed_prekey_id: i32,
        signed_prekey_private: &[u8; 32],
        one_time_prekeys: &[(i32, [u8; 32])],
        created_at_unix_ms: i64,
    ) -> Result<(), String> {
        MessagingStore::install_fresh_prekey_bundle(
            self,
            signed_prekey_id,
            signed_prekey_private,
            one_time_prekeys,
            created_at_unix_ms,
        )
    }

    fn pending_prekey_bundle(&self) -> Result<Option<PendingPreKeyBundle>, String> {
        MessagingStore::pending_prekey_bundle(self)
    }

    fn complete_prekey_publication(&self, signed_prekey_id: i32) -> Result<(), String> {
        MessagingStore::complete_prekey_publication(self, signed_prekey_id)
    }
}

impl PreKeyInventoryRepository for MessagingStore {
    fn next_one_time_prekey_id(&self) -> Result<i32, String> {
        MessagingStore::next_one_time_prekey_id(self)
    }

    fn install_prekey_replenishment(
        &self,
        one_time_prekeys: &[(i32, [u8; 32])],
    ) -> Result<(), String> {
        MessagingStore::install_prekey_replenishment(self, one_time_prekeys)
    }

    fn pending_prekey_replenishment(&self) -> Result<Option<PendingPreKeyBundle>, String> {
        MessagingStore::pending_prekey_replenishment(self)
    }

    fn complete_prekey_replenishment(&self, one_time_prekey_ids: &[i32]) -> Result<(), String> {
        MessagingStore::complete_prekey_replenishment(self, one_time_prekey_ids)
    }
}

impl DeliveryReceiptRepository for MessagingStore {
    fn next_delivery_receipt(&self) -> Result<Option<DeliveryReceiptOutboxEntry>, String> {
        MessagingStore::next_delivery_receipt(self)
    }

    fn mark_delivery_receipt_submitted(
        &self,
        receipt_id: &str,
        receipt_bytes: &[u8],
    ) -> Result<(), String> {
        MessagingStore::mark_delivery_receipt_submitted(self, receipt_id, receipt_bytes)
    }

    fn mark_delivery_receipt_rejected(
        &self,
        receipt_id: &str,
        receipt_bytes: &[u8],
        error_code: &str,
    ) -> Result<(), String> {
        MessagingStore::mark_delivery_receipt_rejected(self, receipt_id, receipt_bytes, error_code)
    }
}

impl MetadataInteractionRepository for MessagingStore {
    fn authority_head(&self, conversation_id: &str) -> Result<(i64, Vec<u8>), String> {
        MessagingStore::authority_head(self, conversation_id)
    }

    fn message_sender(
        &self,
        conversation_id: &str,
        message_id: &str,
    ) -> Result<Option<String>, String> {
        Ok(
            MessagingStore::message_projection(self, conversation_id, message_id)?
                .map(|(projection, _)| projection.sender_ptid),
        )
    }

    fn persist_metadata_interaction(
        &self,
        commit: &MetadataInteractionCommit<'_>,
    ) -> Result<(), String> {
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        validate_expected_authority_head(
            &transaction,
            commit.conversation_id,
            commit.expected_authority_sequence,
            commit.expected_authority_hash,
        )?;
        persist_interaction_command(
            &transaction,
            &InteractionCommandCommit {
                logical_intent_id: commit.logical_intent_id,
                replaces_command_id: commit.replaces_command_id,
                command_id: commit.command_id,
                conversation_id: commit.conversation_id,
                target_message_id: commit.target_message_id,
                interaction_kind: commit.interaction_kind,
                edited_text: None,
                command_bytes: commit.command_bytes,
                delivery_plan_sha256: commit.delivery_plan_sha256,
                created_at_unix_ms: commit.created_at_unix_ms,
            },
        )?;
        transaction.commit().map_err(|error| error.to_string())
    }
}

impl DirectOutboundRepository for MessagingStore {
    fn validate_sender_attachments_ready(
        &self,
        conversation_id: &str,
        message_id: &str,
        attachments: &[AttachmentPlaintextMetadata],
    ) -> Result<(), String> {
        MessagingStore::validate_sender_attachments_ready(
            self,
            conversation_id,
            message_id,
            attachments,
        )
    }

    fn authority_head(&self, conversation_id: &str) -> Result<(i64, Vec<u8>), String> {
        MessagingStore::authority_head(self, conversation_id)
    }

    fn load_direct_outbound_session(
        &self,
        conversation_id: &str,
        peer: &CoreCryptoEndpoint,
    ) -> Result<Option<DirectOutboundSession>, String> {
        peer.validate()?;
        let connection = self.connection()?;
        let session_id = connection
            .query_row(
                "SELECT session_id FROM direct_sessions
                 WHERE conversation_id = ?1
                   AND peer_ptid = ?2
                   AND peer_device_id = ?3
                   AND established = 1
                 ORDER BY generation DESC
                 LIMIT 1",
                params![conversation_id, peer.ptid, peer.device_id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        let Some(session_id) = session_id else {
            return Ok(None);
        };
        let session = load_direct_session(&connection, &session_id)?
            .ok_or_else(|| "messaging Direct session disappeared".to_string())?;
        let session_init = connection
            .query_row(
                "SELECT init_bytes FROM direct_session_bootstraps WHERE session_id = ?1",
                params![session_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        Ok(Some(DirectOutboundSession {
            session,
            session_init,
        }))
    }

    fn next_direct_session_generation(
        &self,
        conversation_id: &str,
        peer: &CoreCryptoEndpoint,
    ) -> Result<u64, String> {
        MessagingStore::next_direct_session_generation(self, conversation_id, peer)
    }

    fn persist_direct_outbound_send(
        &self,
        commit: &DirectOutboundSendCommit<'_>,
    ) -> Result<(), String> {
        let projection = desktop_pending_projection(&commit.projection);
        validate_pending_sender_projection(&projection)?;
        if commit.command_bytes.is_empty() {
            return Err("messaging Direct send requires command bytes".to_string());
        }
        // A single-device self-direct (Saved Messages) has no peer endpoint:
        // its only delivery is the sender's own public event derived
        // server-side, so a zero-session fan-out is the valid shape. Any plan
        // with recipient devices still requires a session advance per peer.
        // See docs/architecture/domains/chat/lifecycle/self-direct.md §4.4.
        if commit.session_advances.is_empty() && projection.required_device_count != 0 {
            return Err(
                "messaging Direct send requires session advances for planned recipients"
                    .to_string(),
            );
        }
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        validate_expected_authority_head(
            &transaction,
            commit.projection.conversation_id,
            commit.expected_authority_sequence,
            commit.expected_authority_hash,
        )?;
        persist_prepared_command(&transaction, commit.command_bytes, &projection)?;
        persist_direct_session_advances(
            &transaction,
            commit.session_advances,
            commit.projection.conversation_id,
            commit.projection.sender_ptid,
            commit.projection.sender_device_id,
        )?;
        transaction.commit().map_err(|error| error.to_string())
    }

    fn persist_direct_outbound_edit(
        &self,
        commit: &DirectOutboundEditCommit<'_>,
    ) -> Result<(), String> {
        if commit.session_advances.is_empty() {
            return Err("messaging Direct edit requires sessions".to_string());
        }
        let interaction = InteractionCommandCommit {
            logical_intent_id: commit.logical_intent_id,
            replaces_command_id: commit.replaces_command_id,
            command_id: commit.command_id,
            conversation_id: commit.conversation_id,
            target_message_id: commit.target_message_id,
            interaction_kind: "edit",
            edited_text: Some(commit.edited_text),
            command_bytes: commit.command_bytes,
            delivery_plan_sha256: commit.delivery_plan_sha256,
            created_at_unix_ms: commit.created_at_unix_ms,
        };
        let first = commit
            .session_advances
            .first()
            .ok_or_else(|| "messaging Direct edit requires sessions".to_string())?;
        let local = &first.advanced.key.local;
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        validate_expected_authority_head(
            &transaction,
            commit.conversation_id,
            commit.expected_authority_sequence,
            commit.expected_authority_hash,
        )?;
        persist_interaction_command(&transaction, &interaction)?;
        persist_direct_session_advances(
            &transaction,
            commit.session_advances,
            commit.conversation_id,
            &local.ptid,
            &local.device_id,
        )?;
        transaction.commit().map_err(|error| error.to_string())
    }
}

impl MlsKeyPackageRepository for MessagingStore {
    fn has_mls_key_packages(&self) -> Result<bool, String> {
        MessagingStore::has_mls_key_packages(self)
    }

    fn install_fresh_mls_key_packages(
        &self,
        packages: &[Vec<u8>],
        provider_pool_state: &[u8],
        created_at_unix_ms: i64,
    ) -> Result<(), String> {
        MessagingStore::install_fresh_mls_key_packages(
            self,
            packages,
            provider_pool_state,
            created_at_unix_ms,
        )
    }

    fn pending_mls_key_packages(&self) -> Result<Vec<CorePendingMlsKeyPackage>, String> {
        MessagingStore::pending_mls_key_packages(self)
    }

    fn complete_mls_key_package_publication(&self, package_id: &str) -> Result<(), String> {
        MessagingStore::complete_mls_key_package_publication(self, package_id)
    }
}

impl MlsTransitionRepository for MessagingStore {
    fn authority_head(&self, conversation_id: &str) -> Result<(i64, Vec<u8>), String> {
        MessagingStore::authority_head(self, conversation_id)
    }

    fn persist_mls_transition(&self, commit: &MlsTransitionSendCommit<'_>) -> Result<(), String> {
        MessagingStore::persist_mls_transition(self, commit)
    }
}

impl MlsStartupRepository for MessagingStore {
    fn list_mls_session_states(&self) -> Result<Vec<(String, Vec<u8>)>, String> {
        MessagingStore::list_mls_session_states(self)
    }

    fn load_mls_join_provider_pool(&self) -> Result<Option<Vec<u8>>, String> {
        MessagingStore::load_mls_join_provider_pool(self)
    }

    fn list_pending_mls_transitions(&self) -> Result<Vec<(String, Vec<u8>)>, String> {
        MessagingStore::list_pending_mls_transition_states(self)
    }
}

impl MlsOutboundRepository for MessagingStore {
    fn validate_sender_attachments_ready(
        &self,
        conversation_id: &str,
        message_id: &str,
        attachments: &[AttachmentPlaintextMetadata],
    ) -> Result<(), String> {
        MessagingStore::validate_sender_attachments_ready(
            self,
            conversation_id,
            message_id,
            attachments,
        )
    }

    fn authority_head(&self, conversation_id: &str) -> Result<(i64, Vec<u8>), String> {
        MessagingStore::authority_head(self, conversation_id)
    }

    fn persist_mls_outbound_send(&self, commit: &MlsOutboundSendCommit<'_>) -> Result<(), String> {
        MessagingStore::persist_mls_send(
            self,
            &MlsSendCommit {
                command_bytes: commit.command_bytes,
                expected_authority_sequence: commit.expected_authority_sequence,
                expected_authority_hash: commit.expected_authority_hash,
                session_state: commit.session_state,
                membership_epoch: commit.membership_epoch,
                mls_epoch: commit.mls_epoch,
                projection: PendingSenderProjection {
                    command_id: commit.projection.command_id,
                    conversation_id: commit.projection.conversation_id,
                    conversation_kind: commit.projection.conversation_kind,
                    message_id: commit.projection.message_id,
                    sender_ptid: commit.projection.sender_ptid,
                    sender_device_id: commit.projection.sender_device_id,
                    plaintext: commit.projection.plaintext,
                    reply_to_message_id: commit.projection.reply_to_message_id,
                    thread_root_message_id: commit.projection.thread_root_message_id,
                    attachments: commit.projection.attachments,
                    private_content: commit.projection.private_content,
                    delivery_plan_sha256: commit.projection.delivery_plan_sha256,
                    created_at_unix_ms: commit.projection.created_at_unix_ms,
                    required_device_count: commit.projection.required_device_count,
                },
            },
        )
    }

    fn persist_mls_outbound_edit(&self, commit: &MlsOutboundEditCommit<'_>) -> Result<(), String> {
        MessagingStore::persist_mls_interaction_command(
            self,
            &InteractionCommandCommit {
                logical_intent_id: commit.logical_intent_id,
                replaces_command_id: commit.replaces_command_id,
                command_id: commit.command_id,
                conversation_id: commit.conversation_id,
                target_message_id: commit.target_message_id,
                interaction_kind: "edit",
                edited_text: Some(commit.edited_text),
                command_bytes: commit.command_bytes,
                delivery_plan_sha256: commit.delivery_plan_sha256,
                created_at_unix_ms: commit.created_at_unix_ms,
            },
            commit.session_state,
            commit.membership_epoch,
            commit.mls_epoch,
            commit.expected_authority_sequence,
            commit.expected_authority_hash,
        )
    }
}

impl MlsInboundRepository for MessagingStore {
    fn persist_claimed_item(
        &self,
        item_id: &str,
        event_id: &str,
        conversation_id: &str,
        lane_sequence: i64,
        consumer_epoch: u64,
        payload_sha256: &[u8],
        opaque_payload: &[u8],
        now_unix_ms: i64,
    ) -> Result<(), String> {
        MessagingStore::persist_claimed_item(
            self,
            item_id,
            event_id,
            conversation_id,
            lane_sequence,
            consumer_epoch,
            payload_sha256,
            opaque_payload,
            now_unix_ms,
        )
    }

    fn consumption_marker_matches(
        &self,
        item_id: &str,
        payload_sha256: &[u8],
    ) -> Result<bool, String> {
        MessagingStore::consumption_marker_matches(self, item_id, payload_sha256)
    }

    fn authority_head(&self, conversation_id: &str) -> Result<(i64, Vec<u8>), String> {
        MessagingStore::authority_head(self, conversation_id)
    }

    fn load_mls_session_state(&self, conversation_id: &str) -> Result<Option<Vec<u8>>, String> {
        MessagingStore::load_mls_session_state(self, conversation_id)
    }

    fn load_mls_join_provider_pool(&self) -> Result<Option<Vec<u8>>, String> {
        MessagingStore::load_mls_join_provider_pool(self)
    }

    fn has_mls_retired_checkpoint(&self, conversation_id: &str) -> Result<bool, String> {
        MessagingStore::has_mls_retired_checkpoint(self, conversation_id)
    }

    fn pending_mls_transition(
        &self,
        conversation_id: &str,
    ) -> Result<Option<CorePendingMlsTransitionState>, String> {
        Ok(
            MessagingStore::pending_mls_transition(self, conversation_id)?.map(|pending| {
                CorePendingMlsTransitionState {
                    transition_id: pending.transition_id,
                    command_id: pending.command_id,
                    state: pending.state,
                }
            }),
        )
    }

    fn commit_interaction_event(
        &self,
        commit: &CoreInteractionReceiveCommit<'_>,
    ) -> Result<CoreReceiveCommitResult, String> {
        let mutation = match &commit.mutation {
            CoreInteractionMutation::ObserveOnly => InteractionMutation::ObserveOnly,
            CoreInteractionMutation::Edit {
                edited_text,
                edited_at_unix_ms,
            } => InteractionMutation::Edit {
                edited_text,
                edited_at_unix_ms: *edited_at_unix_ms,
            },
            CoreInteractionMutation::Retract => InteractionMutation::Retract,
            CoreInteractionMutation::HideForActor => InteractionMutation::HideForActor,
            CoreInteractionMutation::Moderate {
                moderator_ptid,
                reason_code,
                moderated_at_unix_ms,
            } => InteractionMutation::Moderate {
                moderator_ptid,
                reason_code,
                moderated_at_unix_ms: *moderated_at_unix_ms,
            },
            CoreInteractionMutation::Reaction {
                actor_ptid,
                reaction,
                removed,
                created_at_unix_ms,
            } => InteractionMutation::Reaction {
                actor_ptid,
                reaction,
                removed: *removed,
                created_at_unix_ms: *created_at_unix_ms,
            },
            CoreInteractionMutation::Pin {
                actor_ptid,
                removed,
                pinned_at_unix_ms,
            } => InteractionMutation::Pin {
                actor_ptid,
                removed: *removed,
                pinned_at_unix_ms: *pinned_at_unix_ms,
            },
        };
        map_receive_result(MessagingStore::commit_interaction_event(
            self,
            &InteractionReceiveCommit {
                item_id: commit.item_id,
                event_id: commit.event_id,
                command_id: commit.command_id,
                conversation_id: commit.conversation_id,
                event_sequence: commit.event_sequence,
                lane_sequence: commit.lane_sequence,
                consumer_epoch: commit.consumer_epoch,
                payload_sha256: commit.payload_sha256,
                event_hash: commit.event_hash,
                previous_event_hash: commit.previous_event_hash,
                message_id: commit.message_id,
                mutation,
                mls_session_state: commit.mls_session_state,
                membership_epoch: commit.membership_epoch,
                mls_epoch: commit.mls_epoch,
                receipt_id: commit.receipt_id,
                receipt_bytes: commit.receipt_bytes,
                consumed_at_unix_ms: commit.consumed_at_unix_ms,
            },
        )?)
    }

    fn commit_mls_application(
        &self,
        commit: &MlsApplicationReceiveCommit<'_>,
    ) -> Result<CoreReceiveCommitResult, String> {
        let projection = MessageProjection {
            conversation_id: commit.projection.conversation_id.clone(),
            event_id: commit.projection.event_id.clone(),
            event_sequence: commit.projection.event_sequence,
            message_id: commit.projection.message_id.clone(),
            sender_ptid: commit.projection.sender_ptid.clone(),
            sender_device_id: commit.projection.sender_device_id.clone(),
            plaintext: commit.projection.plaintext.clone(),
            attachments: commit.projection.attachments.clone(),
            committed_at_unix_ms: commit.projection.committed_at_unix_ms,
            reply_to_message_id: commit.projection.reply_to_message_id.clone(),
            thread_root_message_id: commit.projection.thread_root_message_id.clone(),
            edited_text: None,
            edited_at_unix_ms: None,
            retracted: false,
            mentions: commit.projection.mentions.clone(),
        };
        map_receive_result(MessagingStore::commit_mls_receive(
            self,
            &MlsReceiveCommit {
                item_id: commit.item_id,
                event_id: commit.event_id,
                conversation_id: commit.conversation_id,
                lane_sequence: commit.lane_sequence,
                consumer_epoch: commit.consumer_epoch,
                payload_sha256: commit.payload_sha256,
                event_hash: commit.event_hash,
                previous_event_hash: commit.previous_event_hash,
                session_state: commit.session_state,
                membership_epoch: commit.membership_epoch,
                mls_epoch: commit.mls_epoch,
                projection: &projection,
                reply_to_message_id: projection.reply_to_message_id.as_deref(),
                thread_root_message_id: projection.thread_root_message_id.as_deref(),
                receipt_id: commit.receipt_id,
                receipt_bytes: commit.receipt_bytes,
                consumed_at_unix_ms: commit.consumed_at_unix_ms,
            },
        )?)
    }

    fn commit_mls_transition_receive(
        &self,
        commit: &CoreMlsTransitionReceiveCommit<'_>,
    ) -> Result<CoreReceiveCommitResult, String> {
        let projection = desktop_conversation_projection(commit.authority_projection);
        map_receive_result(MessagingStore::commit_mls_transition(
            self,
            &MlsTransitionReceiveCommit {
                item_id: commit.item_id,
                event_id: commit.event_id,
                conversation_id: commit.conversation_id,
                event_sequence: commit.event_sequence,
                lane_sequence: commit.lane_sequence,
                consumer_epoch: commit.consumer_epoch,
                payload_sha256: commit.payload_sha256,
                event_hash: commit.event_hash,
                previous_event_hash: commit.previous_event_hash,
                transition_id: commit.transition_id,
                transition_kind: commit.transition_kind,
                session_state: commit.session_state,
                provider_pool_state: commit.provider_pool_state,
                from_membership_epoch: commit.from_membership_epoch,
                to_membership_epoch: commit.to_membership_epoch,
                from_mls_epoch: commit.from_mls_epoch,
                to_mls_epoch: commit.to_mls_epoch,
                authority_projection: &projection,
                allow_join_checkpoint: commit.allow_join_checkpoint,
                receipt_id: commit.receipt_id,
                receipt_bytes: commit.receipt_bytes,
                consumed_at_unix_ms: commit.consumed_at_unix_ms,
            },
        )?)
    }

    fn commit_mls_sender_transition(
        &self,
        commit: &CoreMlsSenderTransitionReceiveCommit<'_>,
    ) -> Result<CoreReceiveCommitResult, String> {
        let projection = desktop_conversation_projection(commit.authority_projection);
        map_receive_result(MessagingStore::commit_mls_sender_transition(
            self,
            &MlsSenderTransitionReceiveCommit {
                item_id: commit.item_id,
                event_id: commit.event_id,
                conversation_id: commit.conversation_id,
                command_id: commit.command_id,
                transition_id: commit.transition_id,
                event_sequence: commit.event_sequence,
                lane_sequence: commit.lane_sequence,
                consumer_epoch: commit.consumer_epoch,
                payload_sha256: commit.payload_sha256,
                event_hash: commit.event_hash,
                previous_event_hash: commit.previous_event_hash,
                session_state: commit.session_state,
                membership_epoch: commit.membership_epoch,
                mls_epoch: commit.mls_epoch,
                authority_projection: &projection,
                receipt_id: commit.receipt_id,
                receipt_bytes: commit.receipt_bytes,
                consumed_at_unix_ms: commit.consumed_at_unix_ms,
            },
        )?)
    }

    fn commit_mls_retirement(
        &self,
        commit: &CoreMlsRetirementReceiveCommit<'_>,
    ) -> Result<CoreReceiveCommitResult, String> {
        let projection = desktop_conversation_projection(commit.projection);
        map_receive_result(MessagingStore::commit_mls_retirement(
            self,
            &MlsRetirementReceiveCommit {
                item_id: commit.item_id,
                event_id: commit.event_id,
                conversation_id: commit.conversation_id,
                event_sequence: commit.event_sequence,
                lane_sequence: commit.lane_sequence,
                consumer_epoch: commit.consumer_epoch,
                payload_sha256: commit.payload_sha256,
                event_hash: commit.event_hash,
                previous_event_hash: commit.previous_event_hash,
                transition_id: commit.transition_id,
                endpoint_ptid: commit.endpoint_ptid,
                endpoint_device_id: commit.endpoint_device_id,
                membership_epoch: commit.membership_epoch,
                mls_epoch: commit.mls_epoch,
                projection: &projection,
                receipt_id: commit.receipt_id,
                receipt_bytes: commit.receipt_bytes,
                consumed_at_unix_ms: commit.consumed_at_unix_ms,
            },
        )?)
    }
}

pub(super) fn desktop_conversation_projection(
    projection: &MlsConversationProjection,
) -> ConversationProjection {
    ConversationProjection {
        conversation_id: projection.conversation_id.clone(),
        authority_station_id: projection.authority_station_id.clone(),
        federation_id: projection.federation_id.clone(),
        kind: projection.kind,
        name: projection.name.clone(),
        description: projection.description.clone(),
        avatar_object_id: projection.avatar_object_id.clone(),
        owner_ptid: projection.owner_ptid.clone(),
        members: projection
            .members
            .iter()
            .map(|member| ConversationMemberProjection {
                ptid: member.ptid.clone(),
                role: member.role,
                home_station_peer_id: member.home_station_peer_id.clone(),
                muted: member.muted,
                muted_until_unix_ms: member.muted_until_unix_ms,
            })
            .collect(),
        membership_epoch: projection.membership_epoch,
        mls_epoch: projection.mls_epoch,
        active: projection.active,
        updated_at_unix_ms: projection.updated_at_unix_ms,
    }
}

fn desktop_core_conversation_projection(
    projection: &CoreConversationProjection,
) -> ConversationProjection {
    ConversationProjection {
        conversation_id: projection.conversation_id.clone(),
        authority_station_id: projection.authority_station_id.clone(),
        federation_id: projection.federation_id.clone(),
        kind: projection.kind,
        name: projection.name.clone(),
        description: projection.description.clone(),
        avatar_object_id: projection.avatar_object_id.clone(),
        owner_ptid: projection.owner_ptid.clone(),
        members: projection
            .members
            .iter()
            .map(|member| ConversationMemberProjection {
                ptid: member.ptid.clone(),
                role: member.role,
                home_station_peer_id: member.home_station_peer_id.clone(),
                muted: member.muted,
                muted_until_unix_ms: member.muted_until_unix_ms,
            })
            .collect(),
        membership_epoch: projection.membership_epoch,
        mls_epoch: projection.mls_epoch,
        active: projection.active,
        updated_at_unix_ms: projection.updated_at_unix_ms,
    }
}

fn core_conversation_projection(projection: ConversationProjection) -> CoreConversationProjection {
    CoreConversationProjection {
        conversation_id: projection.conversation_id,
        authority_station_id: projection.authority_station_id,
        federation_id: projection.federation_id,
        kind: projection.kind,
        name: projection.name,
        description: projection.description,
        avatar_object_id: projection.avatar_object_id,
        owner_ptid: projection.owner_ptid,
        members: projection
            .members
            .into_iter()
            .map(
                |member| messaging_core::contracts::ConversationAuthorityMemberProjection {
                    ptid: member.ptid,
                    role: member.role,
                    home_station_peer_id: member.home_station_peer_id,
                    muted: member.muted,
                    muted_until_unix_ms: member.muted_until_unix_ms,
                },
            )
            .collect(),
        membership_epoch: projection.membership_epoch,
        mls_epoch: projection.mls_epoch,
        active: projection.active,
        updated_at_unix_ms: projection.updated_at_unix_ms,
    }
}

fn map_receive_result(result: ReceiveCommitResult) -> Result<CoreReceiveCommitResult, String> {
    Ok(match result {
        ReceiveCommitResult::Committed => CoreReceiveCommitResult::Committed,
        ReceiveCommitResult::AlreadyCommitted => CoreReceiveCommitResult::AlreadyCommitted,
    })
}

fn load_reactions_for_message(
    connection: &Connection,
    message_id: &str,
) -> Result<Vec<(String, String, i64)>, String> {
    let mut statement = connection
        .prepare(
            "SELECT actor_ptid, reaction, created_at_unix_ms
             FROM message_reactions
             WHERE message_id = ?1
             ORDER BY created_at_unix_ms ASC",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map(params![message_id], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?))
        })
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    Ok(rows)
}

fn load_readers_for_message(
    connection: &Connection,
    conversation_id: &str,
    event_sequence: Option<i64>,
    sender_ptid: &str,
) -> Result<Vec<String>, String> {
    let Some(event_sequence) = event_sequence else {
        return Ok(Vec::new());
    };
    let mut statement = connection
        .prepare(
            "SELECT actor_ptid
             FROM read_cursors
             WHERE conversation_id = ?1
               AND last_read_sequence >= ?2
               AND actor_ptid <> ?3
             ORDER BY actor_ptid",
        )
        .map_err(|error| error.to_string())?;
    let readers = statement
        .query_map(
            params![conversation_id, event_sequence, sender_ptid],
            |row| row.get(0),
        )
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    Ok(readers)
}

/// MP-D34 sender verdict facts for a message page: the immutable required
/// recipient count from the committed delivery plan and the count of durable
/// per-device delivered receipts. Both are local projection facts only;
/// absent rows mean "no fact" (zero), never "not deliverable".
fn load_message_delivery_facts(
    connection: &Connection,
    conversation_id: &str,
    message_ids: &[&str],
) -> Result<HashMap<String, (i64, i64)>, String> {
    let mut facts: HashMap<String, (i64, i64)> = HashMap::new();
    if message_ids.is_empty() {
        return Ok(facts);
    }
    let placeholders = (0..message_ids.len())
        .map(|index| format!("?{}", index + 2))
        .collect::<Vec<_>>()
        .join(",");
    let params = std::iter::once(conversation_id)
        .chain(message_ids.iter().copied())
        .collect::<Vec<_>>();
    let required_sql = format!(
        "SELECT message_id, MAX(required_device_count)
         FROM messaging_command_attempts
         WHERE conversation_id = ?1
           AND state = 'committed'
           AND message_id IN ({placeholders})
         GROUP BY message_id"
    );
    let mut required_statement = connection
        .prepare(&required_sql)
        .map_err(|error| error.to_string())?;
    let required_rows = required_statement
        .query_map(rusqlite::params_from_iter(params.iter()), |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
        })
        .map_err(|error| error.to_string())?;
    for row in required_rows {
        let (message_id, required_device_count) = row.map_err(|error| error.to_string())?;
        facts.entry(message_id).or_insert((0, 0)).0 = required_device_count;
    }
    let delivered_sql = format!(
        "SELECT message_id, COUNT(*)
         FROM messaging_message_delivery_devices
         WHERE conversation_id = ?1
           AND message_id IN ({placeholders})
         GROUP BY message_id"
    );
    let mut delivered_statement = connection
        .prepare(&delivered_sql)
        .map_err(|error| error.to_string())?;
    let delivered_rows = delivered_statement
        .query_map(rusqlite::params_from_iter(params.iter()), |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
        })
        .map_err(|error| error.to_string())?;
    for row in delivered_rows {
        let (message_id, delivered_device_count) = row.map_err(|error| error.to_string())?;
        facts.entry(message_id).or_insert((0, 0)).1 = delivered_device_count;
    }
    Ok(facts)
}

fn load_pins_for_conversation(
    connection: &Connection,
    conversation_id: &str,
) -> Result<Vec<(String, String, i64)>, String> {
    let mut statement = connection
        .prepare(
            "SELECT message_id, actor_ptid, pinned_at_unix_ms
             FROM message_pins
             WHERE conversation_id = ?1
             ORDER BY pinned_at_unix_ms ASC",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map(params![conversation_id], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?))
        })
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    Ok(rows)
}

fn commit_subsumed_receive(
    transaction: &Transaction<'_>,
    input: &ReceiveCommitCore<'_>,
) -> Result<(), String> {
    transaction
        .execute(
            "INSERT INTO messaging_consumption_markers(
                item_id, event_id, conversation_id, payload_sha256, consumed_at_unix_ms
             ) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                input.item_id,
                input.event_id,
                input.conversation_id,
                input.payload_sha256,
                input.consumed_at_unix_ms
            ],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "INSERT INTO messaging_lane_cursor(id, lane_sequence, consumer_epoch, updated_at_unix_ms)
             VALUES (1, ?1, ?2, ?3)
             ON CONFLICT(id) DO UPDATE SET
                lane_sequence=excluded.lane_sequence,
                consumer_epoch=excluded.consumer_epoch,
                updated_at_unix_ms=excluded.updated_at_unix_ms",
            params![
                input.lane_sequence,
                i64::try_from(input.consumer_epoch).map_err(|_| "consumer epoch exceeds i64")?,
                input.consumed_at_unix_ms
            ],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "UPDATE messaging_inbox_items SET state = 'consumed' WHERE item_id = ?1",
            params![input.item_id],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "INSERT INTO messaging_receipt_outbox(
                receipt_id, event_id, receipt_bytes, state, created_at_unix_ms
             ) VALUES (?1, ?2, ?3, 'pending', ?4)",
            params![
                input.receipt_id,
                input.event_id,
                input.receipt_bytes,
                input.consumed_at_unix_ms
            ],
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn direct_receive_core<'a>(input: &'a DirectReceiveCommit<'a>) -> ReceiveCommitCore<'a> {
    ReceiveCommitCore {
        item_id: input.item_id,
        event_id: input.event_id,
        conversation_id: input.conversation_id,
        lane_sequence: input.lane_sequence,
        consumer_epoch: input.consumer_epoch,
        payload_sha256: input.payload_sha256,
        event_hash: input.event_hash,
        previous_event_hash: input.previous_event_hash,
        event_sequence: input.projection.event_sequence,
        allow_join_checkpoint: false,
        projection: Some(input.projection),
        receipt_id: input.receipt_id,
        receipt_bytes: input.receipt_bytes,
        consumed_at_unix_ms: input.consumed_at_unix_ms,
    }
}

fn public_event_receive_core<'a>(input: &'a PublicEventReceiveCommit<'a>) -> ReceiveCommitCore<'a> {
    ReceiveCommitCore {
        item_id: input.item_id,
        event_id: input.event_id,
        conversation_id: input.conversation_id,
        lane_sequence: input.lane_sequence,
        consumer_epoch: input.consumer_epoch,
        payload_sha256: input.payload_sha256,
        event_hash: input.event_hash,
        previous_event_hash: input.previous_event_hash,
        event_sequence: input.event_sequence,
        allow_join_checkpoint: false,
        projection: None,
        receipt_id: input.receipt_id,
        receipt_bytes: input.receipt_bytes,
        consumed_at_unix_ms: input.consumed_at_unix_ms,
    }
}

fn conversation_state_receive_core<'a>(
    input: &'a ConversationStateReceiveCommit<'a>,
) -> ReceiveCommitCore<'a> {
    ReceiveCommitCore {
        item_id: input.item_id,
        event_id: input.event_id,
        conversation_id: input.conversation_id,
        lane_sequence: input.lane_sequence,
        consumer_epoch: input.consumer_epoch,
        payload_sha256: input.payload_sha256,
        event_hash: input.event_hash,
        previous_event_hash: input.previous_event_hash,
        event_sequence: input.event_sequence,
        allow_join_checkpoint: false,
        projection: None,
        receipt_id: input.receipt_id,
        receipt_bytes: input.receipt_bytes,
        consumed_at_unix_ms: input.consumed_at_unix_ms,
    }
}

fn mls_sender_transition_receive_core<'a>(
    input: &'a MlsSenderTransitionReceiveCommit<'a>,
) -> ReceiveCommitCore<'a> {
    ReceiveCommitCore {
        item_id: input.item_id,
        event_id: input.event_id,
        conversation_id: input.conversation_id,
        lane_sequence: input.lane_sequence,
        consumer_epoch: input.consumer_epoch,
        payload_sha256: input.payload_sha256,
        event_hash: input.event_hash,
        previous_event_hash: input.previous_event_hash,
        event_sequence: input.event_sequence,
        allow_join_checkpoint: false,
        projection: None,
        receipt_id: input.receipt_id,
        receipt_bytes: input.receipt_bytes,
        consumed_at_unix_ms: input.consumed_at_unix_ms,
    }
}

fn mls_receive_core<'a>(input: &'a MlsReceiveCommit<'a>) -> ReceiveCommitCore<'a> {
    ReceiveCommitCore {
        item_id: input.item_id,
        event_id: input.event_id,
        conversation_id: input.conversation_id,
        lane_sequence: input.lane_sequence,
        consumer_epoch: input.consumer_epoch,
        payload_sha256: input.payload_sha256,
        event_hash: input.event_hash,
        previous_event_hash: input.previous_event_hash,
        event_sequence: input.projection.event_sequence,
        allow_join_checkpoint: false,
        projection: Some(input.projection),
        receipt_id: input.receipt_id,
        receipt_bytes: input.receipt_bytes,
        consumed_at_unix_ms: input.consumed_at_unix_ms,
    }
}

fn mls_transition_receive_core<'a>(
    input: &'a MlsTransitionReceiveCommit<'a>,
) -> ReceiveCommitCore<'a> {
    ReceiveCommitCore {
        item_id: input.item_id,
        event_id: input.event_id,
        conversation_id: input.conversation_id,
        lane_sequence: input.lane_sequence,
        consumer_epoch: input.consumer_epoch,
        payload_sha256: input.payload_sha256,
        event_hash: input.event_hash,
        previous_event_hash: input.previous_event_hash,
        event_sequence: input.event_sequence,
        allow_join_checkpoint: input.allow_join_checkpoint,
        projection: None,
        receipt_id: input.receipt_id,
        receipt_bytes: input.receipt_bytes,
        consumed_at_unix_ms: input.consumed_at_unix_ms,
    }
}

fn mls_retirement_receive_core<'a>(
    input: &'a MlsRetirementReceiveCommit<'a>,
) -> ReceiveCommitCore<'a> {
    ReceiveCommitCore {
        item_id: input.item_id,
        event_id: input.event_id,
        conversation_id: input.conversation_id,
        lane_sequence: input.lane_sequence,
        consumer_epoch: input.consumer_epoch,
        payload_sha256: input.payload_sha256,
        event_hash: input.event_hash,
        previous_event_hash: input.previous_event_hash,
        event_sequence: input.event_sequence,
        allow_join_checkpoint: false,
        projection: None,
        receipt_id: input.receipt_id,
        receipt_bytes: input.receipt_bytes,
        consumed_at_unix_ms: input.consumed_at_unix_ms,
    }
}

fn validate_direct_receive(input: &DirectReceiveCommit<'_>) -> Result<(), String> {
    validate_receive_core(&direct_receive_core(input))?;
    input
        .session
        .key
        .validate()
        .map_err(|error| error.to_string())?;
    if input.session.key.conversation_id != input.conversation_id {
        return Err("messaging direct session conversation mismatch".to_string());
    }
    Ok(())
}

fn validate_public_event_receive(input: &PublicEventReceiveCommit<'_>) -> Result<(), String> {
    validate_receive_core(&public_event_receive_core(input))?;
    if input.command_id.trim().is_empty()
        || input.message_id.trim().is_empty()
        || input.sender_ptid.trim().is_empty()
        || input.sender_device_id.trim().is_empty()
        || input.committed_at_unix_ms <= 0
    {
        return Err("messaging public-event receive input is incomplete".to_string());
    }
    Ok(())
}

fn validate_service_plaintext_receive(
    input: &ServicePlaintextReceiveCommit<'_>,
) -> Result<(), String> {
    let projection = MessageProjection {
        conversation_id: input.conversation_id.to_string(),
        event_id: input.event_id.to_string(),
        event_sequence: input.event_sequence,
        message_id: input.message_id.to_string(),
        sender_ptid: input.sender_ptid.to_string(),
        sender_device_id: input.sender_device_id.to_string(),
        plaintext: input.fallback_text.to_string(),
        attachments: Vec::new(),
        committed_at_unix_ms: input.committed_at_unix_ms,
        reply_to_message_id: None,
        thread_root_message_id: None,
        edited_text: None,
        edited_at_unix_ms: None,
        retracted: false,
        mentions: Default::default(),
    };
    validate_receive_core(&ReceiveCommitCore {
        item_id: input.item_id,
        event_id: input.event_id,
        conversation_id: input.conversation_id,
        lane_sequence: input.lane_sequence,
        consumer_epoch: input.consumer_epoch,
        payload_sha256: input.payload_sha256,
        event_hash: input.event_hash,
        previous_event_hash: input.previous_event_hash,
        event_sequence: input.event_sequence,
        allow_join_checkpoint: false,
        projection: Some(&projection),
        receipt_id: input.receipt_id,
        receipt_bytes: input.receipt_bytes,
        consumed_at_unix_ms: input.consumed_at_unix_ms,
    })?;
    if input.message_id.trim().is_empty()
        || input.sender_ptid.trim().is_empty()
        || input.sender_device_id.trim().is_empty()
        || input.fallback_text.trim().is_empty()
        || input.committed_at_unix_ms <= 0
    {
        return Err("messaging service-plaintext receive input is incomplete".to_string());
    }
    if input.service_message.source_namespace.trim().is_empty()
        || input.service_message.content_bytes.is_empty()
    {
        return Err("messaging service content is incomplete".to_string());
    }
    Ok(())
}

fn validate_conversation_state_receive(
    input: &ConversationStateReceiveCommit<'_>,
) -> Result<(), String> {
    validate_receive_core(&conversation_state_receive_core(input))?;
    validate_conversation_projection(input.projection, input.conversation_id)
}

fn validate_conversation_projection(
    projection: &ConversationProjection,
    conversation_id: &str,
) -> Result<(), String> {
    // Projection invariants are deterministic on the claimed bytes: a
    // violation can never be repaired by a retry, so failures carry the
    // permanent-rejection marker. The inbox consumer quarantines and acks
    // such items instead of blocking the whole device lane on them.
    let reject = |message: &'static str| {
        mark_item_rejection(ItemRejectionCode::PayloadInvalid, message)
    };
    let kind = ConversationKind::try_from(projection.kind)
        .map_err(|_| reject("messaging conversation-state kind is invalid"))?;
    if projection.conversation_id != conversation_id
        || projection.authority_station_id.trim().is_empty()
        || (kind == ConversationKind::Group
            && projection.federation_id.trim().is_empty())
        || kind == ConversationKind::Unspecified
        || projection.owner_ptid.trim().is_empty()
        || projection.members.is_empty()
        || projection.membership_epoch < 0
        || projection.mls_epoch < 0
        || projection.updated_at_unix_ms <= 0
        || !projection.active
    {
        return Err(reject(
            "messaging conversation-state receive input is incomplete",
        ));
    }
    let mut previous = None;
    for member in &projection.members {
        if member.ptid.trim().is_empty()
            || !matches!(
                MemberRole::try_from(member.role),
                Ok(MemberRole::Member | MemberRole::Admin | MemberRole::Owner)
            )
            || previous
                .as_ref()
                .is_some_and(|value: &&String| value.as_str() >= member.ptid.as_str())
        {
            return Err(reject("messaging conversation members are not strictly sorted"));
        }
        previous = Some(&member.ptid);
    }
    match kind {
        ConversationKind::Direct => {
            // Station allows a one-member self-direct (Saved Messages) whose
            // sole participant is the owner; peer Directs still require
            // exactly two members. Both shapes keep the owner at index 0,
            // all-Member roles, and the strict ordering checked above, so the
            // only relaxed condition here is the permitted member count.
            let is_self_direct = projection.members.len() == 1;
            let valid_member_count = projection.members.len() == 2 || is_self_direct;
            if !valid_member_count
                || projection.members[0].ptid != projection.owner_ptid
                || projection
                    .members
                    .iter()
                    .any(|member| member.role != MemberRole::Member as i32)
            {
                return Err(reject(
                    "messaging Direct conversation membership projection is invalid",
                ));
            }
        }
        ConversationKind::Group => {
            if projection
                .members
                .iter()
                .filter(|member| member.role == MemberRole::Owner as i32)
                .count()
                != 1
                || !projection.members.iter().any(|member| {
                    member.ptid == projection.owner_ptid && member.role == MemberRole::Owner as i32
                })
            {
                return Err(reject("messaging Group owner role is not projected"));
            }
        }
        ConversationKind::Unspecified => unreachable!(),
    }
    Ok(())
}

fn validate_mls_receive(input: &MlsReceiveCommit<'_>) -> Result<(), String> {
    validate_receive_core(&mls_receive_core(input))?;
    if input.session_state.is_empty() || input.membership_epoch < 0 || input.mls_epoch < 0 {
        return Err("messaging MLS receive state is incomplete".to_string());
    }
    Ok(())
}

fn validate_mls_sender_transition_receive(
    input: &MlsSenderTransitionReceiveCommit<'_>,
) -> Result<(), String> {
    validate_receive_core(&mls_sender_transition_receive_core(input))?;
    if input.command_id.trim().is_empty()
        || input.transition_id.trim().is_empty()
        || input.session_state.is_empty()
        || input.membership_epoch <= 0
        || input.mls_epoch <= 0
    {
        return Err("messaging MLS sender transition input is incomplete".to_string());
    }
    validate_conversation_projection(input.authority_projection, input.conversation_id)?;
    if input.authority_projection.kind != ConversationKind::Group as i32
        || input.authority_projection.membership_epoch != input.membership_epoch
        || input.authority_projection.mls_epoch != input.mls_epoch
    {
        return Err("messaging MLS sender authority projection mismatch".to_string());
    }
    Ok(())
}

fn validate_mls_transition_receive(input: &MlsTransitionReceiveCommit<'_>) -> Result<(), String> {
    validate_receive_core(&mls_transition_receive_core(input))?;
    if input.transition_id.trim().is_empty()
        || input.transition_kind == 0
        || input.session_state.is_empty()
        || input.from_membership_epoch < 0
        || input.to_membership_epoch <= input.from_membership_epoch
        || input.from_mls_epoch < 0
        || input.to_mls_epoch <= input.from_mls_epoch
    {
        return Err("messaging MLS transition state is incomplete".to_string());
    }
    validate_conversation_projection(input.authority_projection, input.conversation_id)?;
    if input.authority_projection.kind != ConversationKind::Group as i32
        || input.authority_projection.membership_epoch != input.to_membership_epoch
        || input.authority_projection.mls_epoch != input.to_mls_epoch
    {
        return Err("messaging MLS authority projection mismatch".to_string());
    }
    Ok(())
}

fn validate_receive_core(input: &ReceiveCommitCore<'_>) -> Result<(), String> {
    let projection_invalid = input.projection.is_some_and(|projection| {
        projection.conversation_id != input.conversation_id
            || projection.event_id != input.event_id
            || projection.event_sequence != input.event_sequence
            || projection.message_id.trim().is_empty()
    });
    if input.item_id.trim().is_empty()
        || input.event_id.trim().is_empty()
        || input.conversation_id.trim().is_empty()
        || input.lane_sequence <= 0
        || input.consumer_epoch == 0
        || input.payload_sha256.len() != 32
        || input.event_hash.len() != 32
        || (!input.previous_event_hash.is_empty() && input.previous_event_hash.len() != 32)
        || input.event_sequence <= 0
        || projection_invalid
        || input.receipt_id.trim().is_empty()
        || input.receipt_bytes.is_empty()
    {
        return Err("messaging receive input is incomplete".to_string());
    }
    Ok(())
}

fn validate_pending_sender_projection(
    projection: &PendingSenderProjection<'_>,
) -> Result<(), String> {
    if projection.command_id.trim().is_empty()
        || projection.conversation_id.trim().is_empty()
        || projection.message_id.trim().is_empty()
        || projection.sender_ptid.trim().is_empty()
        || projection.sender_device_id.trim().is_empty()
        || projection.delivery_plan_sha256.len() != 32
        || projection.created_at_unix_ms <= 0
    {
        return Err("messaging pending sender projection is incomplete".to_string());
    }
    Ok(())
}

struct CommandTransitionState {
    conversation_id: String,
    local_state: String,
    outbox_state: String,
    attempt_count: u32,
}

fn load_command_transition_state(
    transaction: &Transaction<'_>,
    command_id: &str,
    command_bytes: &[u8],
) -> Result<CommandTransitionState, String> {
    if command_id.trim().is_empty() || command_bytes.is_empty() {
        return Err("messaging command transition identity is incomplete".to_string());
    }
    let row = transaction
        .query_row(
            "SELECT l.command_bytes, l.conversation_id, l.state,
                    o.command_bytes, o.conversation_id, o.state, o.attempt_count
             FROM messaging_local_commands l
             JOIN messaging_command_outbox o ON o.command_id = l.command_id
             WHERE l.command_id = ?1",
            params![command_id],
            |row| {
                Ok((
                    row.get::<_, Vec<u8>>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, Vec<u8>>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, String>(5)?,
                    row.get::<_, i64>(6)?,
                ))
            },
        )
        .optional()
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "messaging command transition state is unavailable".to_string())?;
    if row.0 != command_bytes || row.3 != command_bytes || row.1 != row.4 {
        return Err("messaging command transition bytes mismatch".to_string());
    }
    Ok(CommandTransitionState {
        conversation_id: row.1,
        local_state: row.2,
        outbox_state: row.5,
        attempt_count: u32::try_from(row.6)
            .map_err(|_| "messaging command attempt count is invalid".to_string())?,
    })
}

fn validate_conversation_mutation_readback(
    input: &ConversationMutationReceiveCommit<'_>,
    intent_kind: &str,
    command_bytes: &[u8],
) -> Result<(), String> {
    let command = ChatCommand::decode(command_bytes)
        .map_err(|_| "messaging Conversation command bytes are invalid".to_string())?;
    if command.encode_to_vec() != command_bytes
        || command.command_id != input.command_id
        || command.conversation_id != input.conversation_id
    {
        return Err("messaging Conversation command readback binding mismatch".to_string());
    }
    let matches = match (&input.mutation, command.payload.as_ref()) {
        (
            ConversationMutation::Update {
                name,
                description,
                avatar_object_id,
            },
            Some(chat_command::Payload::UpdateConversation(update)),
        ) => {
            intent_kind == "update"
                && update.name.as_deref() == *name
                && update.description.as_deref() == *description
                && update.avatar_object_id.as_deref() == *avatar_object_id
                && update.visibility.is_none()
        }
        (ConversationMutation::Dissolve, Some(chat_command::Payload::DissolveConversation(_))) => {
            intent_kind == "dissolve"
        }
        _ => false,
    };
    if !matches {
        return Err("messaging Conversation command readback mismatch".to_string());
    }
    Ok(())
}

fn validate_member_authority_projection_commit(
    transaction: &Transaction<'_>,
    input: &MemberAuthorityReceiveCommit<'_>,
) -> Result<bool, String> {
    let row = transaction
        .query_row(
            "SELECT command.command_bytes, intent.action, intent.target_ptid
         FROM messaging_local_commands command
         JOIN messaging_member_authority_intents intent ON intent.command_id = command.command_id
         WHERE command.command_id = ?1 AND command.conversation_id = ?2
           AND intent.conversation_id = ?2",
            params![input.command_id, input.state.conversation_id],
            |row| {
                Ok((
                    row.get::<_, Vec<u8>>(0)?,
                    row.get::<_, i32>(1)?,
                    row.get::<_, String>(2)?,
                ))
            },
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let Some((bytes, action, target)) = row else {
        return Ok(false);
    };
    let command = crate::model::chat::ConversationMemberAuthorityCommand::decode(bytes.as_slice())
        .map_err(|_| "messaging member-authority command bytes are invalid".to_string())?;
    let operator = command.operator.as_ref();
    let target_projection = input
        .state
        .projection
        .members
        .iter()
        .find(|member| member.ptid == input.target_ptid);
    if command.encode_to_vec() != bytes
        || command.command_id != input.command_id
        || command.conversation_id != input.state.conversation_id
        || operator.map(|value| value.ptid.as_str()) != Some(input.operator_ptid)
        || operator.map(|value| value.device_id.as_str()) != Some(input.operator_device_id)
        || command.action != input.action
        || action != input.action
        || command.target_ptid != input.target_ptid
        || target != input.target_ptid
        || command.authority_station_peer_id != input.state.projection.authority_station_id
        || command.federation_id != input.state.projection.federation_id
        || command.authority_sequence.saturating_add(1) != input.state.event_sequence
        || command.authority_hash != input.state.previous_event_hash
        || command.observed_membership_epoch.saturating_add(1)
            != input.state.projection.membership_epoch
        || command.observed_mls_epoch != input.state.projection.mls_epoch
        || target_projection.is_none()
        || command
            .role
            .is_some_and(|role| target_projection.unwrap().role != role)
        || command
            .muted
            .is_some_and(|muted| target_projection.unwrap().muted != muted)
        || command.muted_until.as_ref().is_some_and(|until| {
            target_projection.unwrap().muted_until_unix_ms
                != Some(
                    until
                        .seconds
                        .saturating_mul(1_000)
                        .saturating_add(i64::from(until.nanos) / 1_000_000),
                )
        })
    {
        return Err("messaging member-authority projection contradicts local intent".to_string());
    }
    Ok(true)
}

fn transition_non_message_intents(
    transaction: &Transaction<'_>,
    command_id: &str,
    next_state: &str,
) -> Result<usize, String> {
    let previous_states = match next_state {
        "submitted" | "retry_wait" => "'prepared', 'retry_wait', 'submitted'",
        "failed" | "superseded" => "'prepared', 'retry_wait', 'submitted', 'failed', 'superseded'",
        "committed" => "'prepared', 'retry_wait', 'submitted', 'failed', 'superseded', 'committed'",
        _ => return Err("messaging non-message intent transition is invalid".to_string()),
    };
    let mut changed = 0;
    for table in [
        "messaging_conversation_command_intents",
        "messaging_member_authority_intents",
    ] {
        changed += transaction
            .execute(
                &format!(
                    "UPDATE {table} SET state = ?2
                     WHERE command_id = ?1 AND state IN ({previous_states})"
                ),
                params![command_id, next_state],
            )
            .map_err(|error| error.to_string())?;
    }
    Ok(changed)
}

fn pending_owner_transition_is_valid(
    transaction: &Transaction<'_>,
    command_id: &str,
    pending_message_changes: usize,
    interaction_changes: usize,
    non_message_changes: usize,
) -> Result<bool, String> {
    let transition_count = transaction
        .query_row(
            "SELECT COUNT(*) FROM messaging_mls_pending_transitions
             WHERE command_id = ?1",
            params![command_id],
            |row| row.get::<_, i64>(0),
        )
        .map_err(|error| error.to_string())?;
    Ok(matches!(
        (
            pending_message_changes,
            transition_count,
            interaction_changes,
            non_message_changes
        ),
        (1, 0, 0, 0) | (0, 1, 0, 0) | (0, 0, 1, 0) | (0, 0, 0, 1)
    ))
}

fn apply_accepted_command_result(
    transaction: &Transaction<'_>,
    command_id: &str,
) -> Result<(), String> {
    let local_changed = transaction
        .execute(
            "UPDATE messaging_local_commands
             SET state = 'committed'
             WHERE command_id = ?1
               AND state IN ('prepared', 'submitted', 'failed', 'superseded', 'committed')",
            params![command_id],
        )
        .map_err(|error| error.to_string())?;
    let outbox_changed = transaction
        .execute(
            "UPDATE messaging_command_outbox
             SET state = 'committed', last_error_code = ''
             WHERE command_id = ?1
               AND state IN (
                   'pending', 'retry_wait', 'submitted',
                   'failed', 'superseded', 'committed'
               )",
            params![command_id],
        )
        .map_err(|error| error.to_string())?;
    let attempt_changed = transaction
        .execute(
            "UPDATE messaging_command_attempts
             SET state = 'committed'
             WHERE command_id = ?1
               AND state IN (
                   'prepared', 'retry_wait', 'submitted',
                   'failed', 'superseded', 'committed'
               )",
            params![command_id],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "UPDATE messaging_pending_messages AS pending
             SET state = 'accepted', last_error_code = ''
             WHERE EXISTS (
                 SELECT 1 FROM messaging_command_attempts attempt
                 WHERE attempt.command_id = ?1
                   AND attempt.conversation_id = pending.conversation_id
                   AND attempt.message_id = pending.message_id
             )",
            params![command_id],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "UPDATE messaging_interaction_intents
             SET state = 'committed'
             WHERE command_id = ?1",
            params![command_id],
        )
        .map_err(|error| error.to_string())?;
    transition_non_message_intents(transaction, command_id, "committed")?;
    if local_changed != 1 || outbox_changed != 1 || attempt_changed != 1 {
        return Err("messaging accepted command result was not fenced".to_string());
    }

    Ok(())
}

fn apply_not_found_command_result(
    transaction: &Transaction<'_>,
    command_id: &str,
    retry_at_unix_ms: i64,
) -> Result<(), String> {
    let outbox_changed = transaction
        .execute(
            "UPDATE messaging_command_outbox
             SET state = 'retry_wait',
                 next_attempt_at_unix_ms = ?2,
                 last_error_code = 'canonical_not_found'
             WHERE command_id = ?1 AND state = 'submitted'",
            params![command_id, retry_at_unix_ms],
        )
        .map_err(|error| error.to_string())?;
    let attempt_changed = transaction
        .execute(
            "UPDATE messaging_command_attempts
             SET state = 'retry_wait'
             WHERE command_id = ?1 AND state = 'submitted'",
            params![command_id],
        )
        .map_err(|error| error.to_string())?;
    let pending_changed = transaction
        .execute(
            "UPDATE messaging_pending_messages AS pending
             SET state = 'retry_wait',
                 next_attempt_at_unix_ms = ?2,
                 last_error_code = 'canonical_not_found'
             WHERE state = 'submitted'
               AND EXISTS (
                   SELECT 1 FROM messaging_command_attempts attempt
                   WHERE attempt.command_id = ?1
                     AND attempt.conversation_id = pending.conversation_id
                     AND attempt.message_id = pending.message_id
               )",
            params![command_id, retry_at_unix_ms],
        )
        .map_err(|error| error.to_string())?;
    let interaction_changed = transaction
        .execute(
            "UPDATE messaging_interaction_intents
             SET state = 'retry_wait'
             WHERE command_id = ?1 AND state = 'submitted'",
            params![command_id],
        )
        .map_err(|error| error.to_string())?;
    let non_message_changed =
        transition_non_message_intents(transaction, command_id, "retry_wait")?;
    if outbox_changed != 1
        || attempt_changed != 1
        || !pending_owner_transition_is_valid(
            transaction,
            command_id,
            pending_changed,
            interaction_changed,
            non_message_changed,
        )?
    {
        return Err("messaging command retry reconciliation was not fenced".to_string());
    }
    Ok(())
}

fn apply_terminal_command_result(
    transaction: &Transaction<'_>,
    command_id: &str,
    error_code: &str,
    superseded: bool,
    already_terminal: bool,
) -> Result<(), String> {
    if command_id.trim().is_empty() || error_code.trim().is_empty() {
        return Err("messaging terminal command result is incomplete".to_string());
    }
    let terminal_state = if superseded { "superseded" } else { "failed" };
    let local_changed = transaction
        .execute(
            "UPDATE messaging_local_commands
             SET state = ?2
             WHERE command_id = ?1
               AND state IN ('prepared', 'submitted', 'failed', 'superseded')",
            params![command_id, terminal_state],
        )
        .map_err(|error| error.to_string())?;
    let outbox_changed = transaction
        .execute(
            "UPDATE messaging_command_outbox
             SET state = ?2, last_error_code = ?3
             WHERE command_id = ?1
               AND state IN (
                   'pending', 'retry_wait', 'submitted', 'failed', 'superseded'
               )",
            params![command_id, terminal_state, error_code],
        )
        .map_err(|error| error.to_string())?;
    let attempt_changed = transaction
        .execute(
            "UPDATE messaging_command_attempts
             SET state = ?2
             WHERE command_id = ?1
               AND state IN (
                   'prepared', 'retry_wait', 'submitted', 'failed', 'superseded'
               )",
            params![command_id, terminal_state],
        )
        .map_err(|error| error.to_string())?;
    let pending_message_state = if superseded { "draft" } else { "failed" };
    let pending_changed = transaction
        .execute(
            "UPDATE messaging_pending_messages AS pending
             SET state = ?2, last_error_code = ?3
             WHERE state IN (
                 'pending', 'retry_wait', 'submitted', 'draft', 'failed'
             )
               AND EXISTS (
                   SELECT 1 FROM messaging_command_attempts attempt
                   WHERE attempt.command_id = ?1
                     AND attempt.conversation_id = pending.conversation_id
                     AND attempt.message_id = pending.message_id
               )",
            params![command_id, pending_message_state, error_code],
        )
        .map_err(|error| error.to_string())?;
    let interaction_changed = transaction
        .execute(
            "UPDATE messaging_interaction_intents
             SET state = ?2
             WHERE command_id = ?1
               AND state IN (
                   'prepared', 'retry_wait', 'submitted', 'failed', 'superseded'
               )",
            params![command_id, terminal_state],
        )
        .map_err(|error| error.to_string())?;
    let membership_changed = if superseded {
        transaction.execute(
            "UPDATE messaging_membership_intents
             SET state = 'superseded', command_id = ''
             WHERE command_id = ?1
               AND state IN ('prepared', 'failed', 'superseded')",
            params![command_id],
        )
    } else {
        transaction.execute(
            "UPDATE messaging_membership_intents
             SET state = 'failed'
             WHERE command_id = ?1
               AND state IN ('prepared', 'failed', 'superseded')",
            params![command_id],
        )
    }
    .map_err(|error| error.to_string())?;
    let pending_transition_deleted = transaction
        .execute(
            "DELETE FROM messaging_mls_pending_transitions
             WHERE command_id = ?1",
            params![command_id],
        )
        .map_err(|error| error.to_string())?;
    let non_message_changed =
        transition_non_message_intents(transaction, command_id, terminal_state)?;
    if local_changed != 1
        || outbox_changed != 1
        || attempt_changed != 1
        || (!already_terminal
            && !(pending_owner_transition_is_valid(
                transaction,
                command_id,
                pending_changed,
                interaction_changed,
                non_message_changed,
            )? || (pending_transition_deleted == 1 && membership_changed <= 1)))
    {
        return Err("messaging terminal command result was not fenced".to_string());
    }

    Ok(())
}

fn persist_sender_content(
    transaction: &Transaction<'_>,
    conversation_id: &str,
    message_id: &str,
    plaintext: &str,
    attachments: &[AttachmentPlaintextMetadata],
    private_content: &[u8],
) -> Result<(), String> {
    let decoded = super::private_content::decode_message_private_content(private_content)?;
    if decoded.text != plaintext || decoded.attachments != attachments {
        return Err("messaging sender private content does not match projection".to_string());
    }
    for attachment in attachments {
        let object = attachment
            .object
            .as_ref()
            .ok_or_else(|| "messaging attachment descriptor is missing".to_string())?;
        let changed = transaction
            .execute(
                "INSERT INTO messaging_attachment_projections(
                    message_id, attachment_id, object_id, storage_ref,
                    filename, mime_type, content_kind, duration_ms,
                    plaintext_size, plaintext_sha256, object_key, base_nonce, descriptor_bytes,
                    availability_state, local_cache_path
                 ) VALUES (
                    ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13,
                    'local', NULL
                 )
                 ON CONFLICT(message_id, attachment_id) DO UPDATE SET
                    availability_state=messaging_attachment_projections.availability_state
                 WHERE messaging_attachment_projections.object_id = excluded.object_id
                   AND messaging_attachment_projections.storage_ref = excluded.storage_ref
                   AND messaging_attachment_projections.filename = excluded.filename
                   AND messaging_attachment_projections.mime_type = excluded.mime_type
                   AND messaging_attachment_projections.content_kind = excluded.content_kind
                   AND messaging_attachment_projections.duration_ms = excluded.duration_ms
                   AND messaging_attachment_projections.plaintext_size = excluded.plaintext_size
                   AND messaging_attachment_projections.plaintext_sha256 = excluded.plaintext_sha256
                   AND messaging_attachment_projections.object_key = excluded.object_key
                   AND messaging_attachment_projections.base_nonce = excluded.base_nonce
                   AND messaging_attachment_projections.descriptor_bytes = excluded.descriptor_bytes",
                params![
                    message_id,
                    attachment.attachment_id,
                    object.object_id,
                    object.storage_ref,
                    attachment.filename,
                    attachment.mime_type,
                    attachment.content_kind,
                    attachment.duration_ms,
                    i64::try_from(attachment.plaintext_size)
                        .map_err(|_| "attachment plaintext size exceeds i64")?,
                    attachment.plaintext_sha256,
                    attachment.object_key,
                    attachment.base_nonce,
                    object.encode_to_vec(),
                ],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("messaging sender attachment projection conflicts".to_string());
        }
    }
    let stored_count = transaction
        .query_row(
            "SELECT COUNT(*) FROM messaging_attachment_projections WHERE message_id = ?1",
            params![message_id],
            |row| row.get::<_, i64>(0),
        )
        .map_err(|error| error.to_string())?;
    if stored_count
        != i64::try_from(attachments.len()).map_err(|_| "messaging attachment count exceeds i64")?
    {
        return Err("messaging sender attachment set conflicts".to_string());
    }
    transaction
        .execute(
            "DELETE FROM messaging_message_search_fts
             WHERE conversation_id = ?1 AND message_id = ?2",
            params![conversation_id, message_id],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "INSERT INTO messaging_message_search_fts(
                conversation_id, message_id, plaintext, attachment_filenames
             ) VALUES (?1, ?2, ?3, ?4)",
            params![
                conversation_id,
                message_id,
                fts_index_text(plaintext),
                fts_index_text(
                    &attachments
                        .iter()
                        .map(|attachment| attachment.filename.as_str())
                        .collect::<Vec<_>>()
                        .join("\n")
                ),
            ],
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn load_attachment_metadata(
    connection: &Connection,
    message_id: &str,
) -> Result<Vec<AttachmentPlaintextMetadata>, String> {
    let mut statement = connection
        .prepare(
            "SELECT attachment_id, filename, mime_type, plaintext_size,
                    plaintext_sha256, object_key, base_nonce, content_kind,
                    duration_ms, descriptor_bytes
             FROM messaging_attachment_projections
             WHERE message_id = ?1
             ORDER BY attachment_id",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map(params![message_id], |row| {
            let descriptor_bytes = row.get::<_, Vec<u8>>(9)?;
            let object = EncryptedObjectDescriptor::decode(descriptor_bytes.as_slice()).map_err(
                |error| {
                    rusqlite::Error::FromSqlConversionFailure(
                        descriptor_bytes.len(),
                        rusqlite::types::Type::Blob,
                        Box::new(error),
                    )
                },
            )?;
            Ok(AttachmentPlaintextMetadata {
                attachment_id: row.get(0)?,
                filename: row.get(1)?,
                mime_type: row.get(2)?,
                plaintext_size: row.get::<_, i64>(3)?.try_into().map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(
                        8,
                        rusqlite::types::Type::Integer,
                        Box::new(error),
                    )
                })?,
                plaintext_sha256: row.get(4)?,
                object_key: row.get(5)?,
                base_nonce: row.get(6)?,
                object: Some(object),
                content_kind: row.get(7)?,
                duration_ms: row.get::<_, i64>(8)?.try_into().map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(
                        8,
                        rusqlite::types::Type::Integer,
                        Box::new(error),
                    )
                })?,
                voice_note: None,
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    for attachment in &rows {
        super::private_content::validate_attachment_plaintext_metadata(attachment)?;
    }
    Ok(rows)
}

fn load_staged_attachment_metadata(
    connection: &Connection,
    message_id: &str,
) -> Result<Vec<AttachmentPlaintextMetadata>, String> {
    let total = connection
        .query_row(
            "SELECT COUNT(*) FROM messaging_attachment_drafts WHERE message_id = ?1",
            params![message_id],
            |row| row.get::<_, i64>(0),
        )
        .map_err(|error| error.to_string())?;
    if total == 0 {
        return Ok(Vec::new());
    }
    let mut statement = connection
        .prepare(
            "SELECT draft.attachment_id, draft.filename, draft.mime_type,
                    transfer.plaintext_size, draft.plaintext_sha256,
                    transfer.object_key, transfer.base_nonce, draft.content_kind,
                    draft.duration_ms, draft.descriptor_bytes
             FROM messaging_attachment_drafts draft
             JOIN messaging_attachment_transfers transfer
               ON transfer.attachment_id = draft.attachment_id
             WHERE draft.message_id = ?1
               AND draft.descriptor_bytes IS NOT NULL
               AND transfer.state = ?2
             ORDER BY draft.attachment_id",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map(
            params![message_id, AttachmentTransferState::Complete as i32],
            |row| {
                let descriptor_bytes = row.get::<_, Vec<u8>>(9)?;
                let object = EncryptedObjectDescriptor::decode(descriptor_bytes.as_slice())
                    .map_err(|error| {
                        rusqlite::Error::FromSqlConversionFailure(
                            descriptor_bytes.len(),
                            rusqlite::types::Type::Blob,
                            Box::new(error),
                        )
                    })?;
                Ok(AttachmentPlaintextMetadata {
                    attachment_id: row.get(0)?,
                    filename: row.get(1)?,
                    mime_type: row.get(2)?,
                    plaintext_size: row.get::<_, i64>(3)?.try_into().map_err(|error| {
                        rusqlite::Error::FromSqlConversionFailure(
                            8,
                            rusqlite::types::Type::Integer,
                            Box::new(error),
                        )
                    })?,
                    plaintext_sha256: row.get(4)?,
                    object_key: row.get(5)?,
                    base_nonce: row.get(6)?,
                    object: Some(object),
                    content_kind: row.get(7)?,
                    duration_ms: row.get::<_, i64>(8)?.try_into().map_err(|error| {
                        rusqlite::Error::FromSqlConversionFailure(
                            8,
                            rusqlite::types::Type::Integer,
                            Box::new(error),
                        )
                    })?,
                    voice_note: None,
                })
            },
        )
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    if rows.len() != total as usize {
        return Err("messaging attachment uploads are not complete".to_string());
    }
    for attachment in &rows {
        super::private_content::validate_attachment_plaintext_metadata(attachment)?;
    }
    Ok(rows)
}

fn load_pending_message_attachments(
    connection: &Connection,
    message_id: &str,
) -> Result<Vec<AttachmentPlaintextMetadata>, String> {
    let canonical = load_attachment_metadata(connection, message_id)?;
    if !canonical.is_empty() {
        return Ok(canonical);
    }
    load_staged_attachment_metadata(connection, message_id)
}

fn load_visible_message_attachments(
    connection: &Connection,
    message_id: &str,
) -> Result<Vec<AttachmentPlaintextMetadata>, String> {
    let canonical = load_attachment_metadata(connection, message_id)?;
    if !canonical.is_empty() {
        return Ok(canonical);
    }
    let (total, complete) = connection
        .query_row(
            "SELECT COUNT(*),
                    SUM(CASE WHEN descriptor_bytes IS NOT NULL THEN 1 ELSE 0 END)
             FROM messaging_attachment_drafts
             WHERE message_id = ?1",
            params![message_id],
            |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, Option<i64>>(1)?.unwrap_or(0),
                ))
            },
        )
        .map_err(|error| error.to_string())?;
    if total == 0 || total != complete {
        return Ok(Vec::new());
    }
    load_staged_attachment_metadata(connection, message_id)
}

fn persist_prepared_command(
    transaction: &Transaction<'_>,
    command_bytes: &[u8],
    projection: &PendingSenderProjection<'_>,
) -> Result<(), String> {
    let local_changed = transaction
        .execute(
            "INSERT INTO messaging_local_commands(
                command_id, conversation_id, command_bytes, state, created_at_unix_ms
             ) VALUES (?1, ?2, ?3, 'prepared', ?4)",
            params![
                projection.command_id,
                projection.conversation_id,
                command_bytes,
                projection.created_at_unix_ms
            ],
        )
        .map_err(|error| error.to_string())?;
    if local_changed != 1 {
        return Err("messaging local command was not persisted".to_string());
    }
    let outbox_changed = transaction
        .execute(
            "INSERT INTO messaging_command_outbox(
                command_id, conversation_id, command_bytes, state,
                attempt_count, next_attempt_at_unix_ms, last_error_code,
                created_at_unix_ms
             ) VALUES (?1, ?2, ?3, 'pending', 0, ?4, '', ?4)",
            params![
                projection.command_id,
                projection.conversation_id,
                command_bytes,
                projection.created_at_unix_ms
            ],
        )
        .map_err(|error| error.to_string())?;
    if outbox_changed != 1 {
        return Err("messaging command outbox was not persisted".to_string());
    }
    let pending_changed = transaction
        .execute(
            "INSERT INTO messaging_pending_messages(
                conversation_id, conversation_kind, message_id, sender_ptid,
                sender_device_id, plaintext, reply_to_message_id,
                thread_root_message_id, state, attempt_count,
                next_attempt_at_unix_ms, last_error_code, created_at_unix_ms
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'pending', 0, ?9, '', ?9)
             ON CONFLICT(conversation_id, message_id) DO UPDATE SET
                state='pending',
                conversation_kind=excluded.conversation_kind,
                last_error_code=''
             WHERE messaging_pending_messages.sender_ptid = excluded.sender_ptid
               AND messaging_pending_messages.sender_device_id = excluded.sender_device_id
               AND messaging_pending_messages.plaintext = excluded.plaintext
               AND messaging_pending_messages.reply_to_message_id = excluded.reply_to_message_id
               AND messaging_pending_messages.thread_root_message_id = excluded.thread_root_message_id",
            params![
                projection.conversation_id,
                projection.conversation_kind,
                projection.message_id,
                projection.sender_ptid,
                projection.sender_device_id,
                projection.plaintext,
                projection.reply_to_message_id,
                projection.thread_root_message_id,
                projection.created_at_unix_ms
            ],
        )
        .map_err(|error| error.to_string())?;
    if pending_changed != 1 {
        return Err("messaging pending logical message conflicts with existing draft".to_string());
    }
    persist_sender_content(
        transaction,
        projection.conversation_id,
        projection.message_id,
        projection.plaintext,
        projection.attachments,
        projection.private_content,
    )?;
    let staged_count = transaction
        .query_row(
            "SELECT COUNT(*) FROM messaging_attachment_drafts WHERE message_id = ?1",
            params![projection.message_id],
            |row| row.get::<_, i64>(0),
        )
        .map_err(|error| error.to_string())?;
    let staged_deleted = transaction
        .execute(
            "DELETE FROM messaging_attachment_drafts WHERE message_id = ?1",
            params![projection.message_id],
        )
        .map_err(|error| error.to_string())?;
    if staged_count > 0
        && (staged_count as usize != projection.attachments.len()
            || staged_deleted != projection.attachments.len())
    {
        return Err("messaging staged attachment promotion mismatch".to_string());
    }
    transaction
        .execute(
            "INSERT INTO messaging_command_attempts(
                command_id, conversation_id, message_id,
                delivery_plan_sha256, required_device_count, state,
                created_at_unix_ms
             ) VALUES (?1, ?2, ?3, ?4, ?5, 'prepared', ?6)",
            params![
                projection.command_id,
                projection.conversation_id,
                projection.message_id,
                projection.delivery_plan_sha256,
                i64::from(projection.required_device_count),
                projection.created_at_unix_ms
            ],
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn persist_interaction_command(
    transaction: &Transaction<'_>,
    input: &InteractionCommandCommit<'_>,
) -> Result<(), String> {
    let lineage_is_valid = match input.replaces_command_id {
        Some(command_id) => !command_id.trim().is_empty() && command_id != input.command_id,
        None => input.logical_intent_id == input.command_id,
    };
    if input.logical_intent_id.trim().is_empty()
        || !lineage_is_valid
        || input.command_id.trim().is_empty()
        || input.conversation_id.trim().is_empty()
        || input.target_message_id.trim().is_empty()
        || input.interaction_kind.trim().is_empty()
        || input.command_bytes.is_empty()
        || input.delivery_plan_sha256.len() != 32
        || input.created_at_unix_ms <= 0
        || (input.interaction_kind == "edit"
            && input
                .edited_text
                .is_none_or(|value| value.trim().is_empty()))
        || (input.interaction_kind != "edit" && input.edited_text.is_some())
    {
        return Err("messaging interaction command is incomplete".to_string());
    }
    let command_identity = decode_interaction_command_identity(
        input.command_bytes,
        input.command_id,
        input.conversation_id,
        input.target_message_id,
        input.interaction_kind,
    )?;
    if let Some(replaced_command_id) = input.replaces_command_id {
        let replaced = transaction
            .query_row(
                "SELECT intent.intent_id, intent.conversation_id,
                        intent.target_message_id, intent.interaction_kind,
                        intent.edited_text, intent.state, command.command_bytes
                 FROM messaging_interaction_intents intent
                 JOIN messaging_local_commands command
                   ON command.command_id = intent.command_id
                 WHERE intent.command_id = ?1",
                params![replaced_command_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, String>(3)?,
                        row.get::<_, Option<String>>(4)?,
                        row.get::<_, String>(5)?,
                        row.get::<_, Vec<u8>>(6)?,
                    ))
                },
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "messaging replaced interaction intent is unavailable".to_string())?;
        let replaced_identity = decode_interaction_command_identity(
            &replaced.6,
            replaced_command_id,
            &replaced.1,
            &replaced.2,
            &replaced.3,
        )?;
        if replaced.0 != input.logical_intent_id
            || replaced.1 != input.conversation_id
            || replaced.2 != input.target_message_id
            || replaced.3 != input.interaction_kind
            || replaced.4.as_deref() != input.edited_text
            || replaced.5 != "superseded"
            || replaced_identity != command_identity
        {
            return Err("messaging interaction replacement does not match intent".to_string());
        }
        let changed = transaction
            .execute(
                "UPDATE messaging_interaction_intents
                 SET state = 'replaced'
                 WHERE command_id = ?1 AND state = 'superseded'",
                params![replaced_command_id],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("messaging interaction replacement was not fenced".to_string());
        }
    }
    transaction
        .execute(
            "INSERT INTO messaging_local_commands(
                command_id, conversation_id, command_bytes, state, created_at_unix_ms
             ) VALUES (?1, ?2, ?3, 'prepared', ?4)",
            params![
                input.command_id,
                input.conversation_id,
                input.command_bytes,
                input.created_at_unix_ms
            ],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "INSERT INTO messaging_command_outbox(
                command_id, conversation_id, command_bytes, state,
                attempt_count, next_attempt_at_unix_ms,
                last_error_code, created_at_unix_ms
             ) VALUES (?1, ?2, ?3, 'pending', 0, ?4, '', ?4)",
            params![
                input.command_id,
                input.conversation_id,
                input.command_bytes,
                input.created_at_unix_ms
            ],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "INSERT INTO messaging_command_attempts(
                command_id, conversation_id, message_id,
                delivery_plan_sha256, state, created_at_unix_ms
             ) VALUES (?1, ?2, ?3, ?4, 'prepared', ?5)",
            params![
                input.command_id,
                input.conversation_id,
                input.target_message_id,
                input.delivery_plan_sha256,
                input.created_at_unix_ms
            ],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "INSERT INTO messaging_interaction_intents(
                command_id, intent_id, replaces_command_id,
                conversation_id, target_message_id,
                interaction_kind, edited_text, state, created_at_unix_ms
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'prepared', ?8)",
            params![
                input.command_id,
                input.logical_intent_id,
                input.replaces_command_id.unwrap_or_default(),
                input.conversation_id,
                input.target_message_id,
                input.interaction_kind,
                input.edited_text,
                input.created_at_unix_ms
            ],
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[derive(Debug, PartialEq, Eq)]
enum InteractionCommandIdentity {
    Edit(String),
    Retract(String),
    HideForActor(String),
    Moderate {
        message_id: String,
        reason_code: String,
    },
    Reaction {
        message_id: String,
        reaction: String,
        remove: bool,
    },
    Pin {
        message_id: String,
        remove: bool,
    },
}

fn decode_interaction_command_identity(
    command_bytes: &[u8],
    expected_command_id: &str,
    expected_conversation_id: &str,
    expected_target_message_id: &str,
    expected_interaction_kind: &str,
) -> Result<(String, String, InteractionCommandIdentity), String> {
    let command = ChatCommand::decode(command_bytes)
        .map_err(|error| format!("decode messaging interaction command: {error}"))?;
    if command.encode_to_vec() != command_bytes {
        return Err("messaging interaction command bytes are not canonical".to_string());
    }
    let sender = command
        .sender
        .as_ref()
        .ok_or_else(|| "messaging interaction command sender is missing".to_string())?;
    let identity = match command.payload.as_ref() {
        Some(chat_command::Payload::EditMessage(edit)) => {
            InteractionCommandIdentity::Edit(edit.message_id.clone())
        }
        Some(chat_command::Payload::RetractMessage(retract)) => {
            InteractionCommandIdentity::Retract(retract.message_id.clone())
        }
        Some(chat_command::Payload::HideMessageForActor(hide)) => {
            InteractionCommandIdentity::HideForActor(hide.message_id.clone())
        }
        Some(chat_command::Payload::ModerateMessage(moderate)) => {
            InteractionCommandIdentity::Moderate {
                message_id: moderate.message_id.clone(),
                reason_code: moderate.reason_code.clone(),
            }
        }
        Some(chat_command::Payload::Reaction(reaction)) => InteractionCommandIdentity::Reaction {
            message_id: reaction.message_id.clone(),
            reaction: reaction.reaction.clone(),
            remove: reaction.remove,
        },
        Some(chat_command::Payload::PinMessage(pin)) => InteractionCommandIdentity::Pin {
            message_id: pin.message_id.clone(),
            remove: pin.remove,
        },
        _ => {
            return Err("messaging interaction command payload is unsupported".to_string());
        }
    };
    let (interaction_kind, target_message_id) = match &identity {
        InteractionCommandIdentity::Edit(message_id) => ("edit", message_id.as_str()),
        InteractionCommandIdentity::Retract(message_id) => ("retract", message_id.as_str()),
        InteractionCommandIdentity::HideForActor(message_id) => {
            ("hide-for-actor", message_id.as_str())
        }
        InteractionCommandIdentity::Moderate { message_id, .. } => {
            ("moderate", message_id.as_str())
        }
        InteractionCommandIdentity::Reaction {
            message_id, remove, ..
        } => (
            if *remove {
                "reaction-remove"
            } else {
                "reaction-add"
            },
            message_id.as_str(),
        ),
        InteractionCommandIdentity::Pin { message_id, remove } => {
            (if *remove { "unpin" } else { "pin" }, message_id.as_str())
        }
    };
    if command.command_id != expected_command_id
        || command.conversation_id != expected_conversation_id
        || sender.ptid.trim().is_empty()
        || sender.device_id.trim().is_empty()
        || interaction_kind != expected_interaction_kind
        || target_message_id != expected_target_message_id
    {
        return Err("messaging interaction command identity mismatch".to_string());
    }
    Ok((sender.ptid.clone(), sender.device_id.clone(), identity))
}

fn persist_non_message_command(
    transaction: &Transaction<'_>,
    command_id: &str,
    conversation_id: &str,
    command_bytes: &[u8],
    authority_binding_sha256: &[u8],
    created_at_unix_ms: i64,
) -> Result<(), String> {
    if command_id.trim().is_empty()
        || conversation_id.trim().is_empty()
        || command_bytes.is_empty()
        || authority_binding_sha256.len() != 32
        || created_at_unix_ms <= 0
    {
        return Err("messaging non-message command is incomplete".to_string());
    }
    transaction
        .execute(
            "INSERT INTO messaging_local_commands(
                command_id, conversation_id, command_bytes, state, created_at_unix_ms
             ) VALUES (?1, ?2, ?3, 'prepared', ?4)",
            params![
                command_id,
                conversation_id,
                command_bytes,
                created_at_unix_ms
            ],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "INSERT INTO messaging_command_outbox(
                command_id, conversation_id, command_bytes, state,
                attempt_count, next_attempt_at_unix_ms,
                last_error_code, created_at_unix_ms
             ) VALUES (?1, ?2, ?3, 'pending', 0, ?4, '', ?4)",
            params![
                command_id,
                conversation_id,
                command_bytes,
                created_at_unix_ms
            ],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "INSERT INTO messaging_command_attempts(
                command_id, conversation_id, message_id,
                delivery_plan_sha256, state, created_at_unix_ms
             ) VALUES (?1, ?2, ?2, ?3, 'prepared', ?4)",
            params![
                command_id,
                conversation_id,
                authority_binding_sha256,
                created_at_unix_ms,
            ],
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn timestamp_millis(timestamp: Option<&prost_types::Timestamp>) -> Result<i64, String> {
    let timestamp =
        timestamp.ok_or_else(|| "messaging command timestamp is missing".to_string())?;
    if timestamp.seconds < 0
        || timestamp.nanos < 0
        || timestamp.nanos >= 1_000_000_000
        || timestamp.nanos % 1_000_000 != 0
    {
        return Err("messaging command timestamp is invalid".to_string());
    }
    timestamp
        .seconds
        .checked_mul(1_000)
        .and_then(|value| value.checked_add(i64::from(timestamp.nanos) / 1_000_000))
        .filter(|value| *value > 0)
        .ok_or_else(|| "messaging command timestamp is invalid".to_string())
}

fn desktop_pending_projection<'a>(
    projection: &'a CorePendingSenderProjection<'a>,
) -> PendingSenderProjection<'a> {
    PendingSenderProjection {
        command_id: projection.command_id,
        conversation_id: projection.conversation_id,
        conversation_kind: projection.conversation_kind,
        message_id: projection.message_id,
        sender_ptid: projection.sender_ptid,
        sender_device_id: projection.sender_device_id,
        plaintext: projection.plaintext,
        reply_to_message_id: projection.reply_to_message_id,
        thread_root_message_id: projection.thread_root_message_id,
        attachments: projection.attachments,
        private_content: projection.private_content,
        delivery_plan_sha256: projection.delivery_plan_sha256,
        created_at_unix_ms: projection.created_at_unix_ms,
        required_device_count: projection.required_device_count,
    }
}

fn validate_expected_authority_head(
    transaction: &Transaction<'_>,
    conversation_id: &str,
    expected_sequence: i64,
    expected_hash: &[u8],
) -> Result<(), String> {
    if conversation_id.trim().is_empty()
        || expected_sequence < 0
        || (expected_sequence == 0 && !expected_hash.is_empty())
        || (expected_sequence > 0 && expected_hash.len() != 32)
    {
        return Err("messaging expected authority head is invalid".to_string());
    }
    let actual = transaction
        .query_row(
            "SELECT event_sequence, event_hash FROM messaging_authority_heads
             WHERE conversation_id = ?1",
            params![conversation_id],
            |row| Ok((row.get::<_, i64>(0)?, row.get::<_, Vec<u8>>(1)?)),
        )
        .optional()
        .map_err(|error| error.to_string())?
        .unwrap_or((0, Vec::new()));
    if actual != (expected_sequence, expected_hash.to_vec()) {
        return Err("messaging local authority head changed during send preparation".to_string());
    }
    Ok(())
}

fn persist_direct_session_advances(
    transaction: &Transaction<'_>,
    advances: &[DirectSessionAdvance],
    conversation_id: &str,
    sender_ptid: &str,
    sender_device_id: &str,
) -> Result<(), String> {
    let mut session_ids = HashSet::with_capacity(advances.len());
    let mut peer_keys = HashSet::with_capacity(advances.len());
    for advance in advances {
        let advanced = &advance.advanced;
        advanced.key.validate()?;
        if !advanced.established
            || advanced.key.conversation_id != conversation_id
            || advanced.key.local.ptid != sender_ptid
            || advanced.key.local.device_id != sender_device_id
            || !session_ids.insert(advanced.session_id.as_str())
            || !peer_keys.insert((
                advanced.key.peer.ptid.as_str(),
                advanced.key.peer.device_id.as_str(),
            ))
        {
            return Err("messaging Direct session advance binding mismatch".to_string());
        }

        match advance.previous.as_ref() {
            Some(previous) => {
                if previous.session_id != advanced.session_id
                    || previous.key != advanced.key
                    || !previous.established
                {
                    return Err("messaging Direct previous session binding mismatch".to_string());
                }
                let current = load_direct_session(transaction, &advanced.session_id)?
                    .ok_or_else(|| "messaging Direct previous session disappeared".to_string())?;
                if !direct_session_state_matches(&current, previous) {
                    return Err(
                        "messaging Direct session changed during send preparation".to_string()
                    );
                }
            }
            None => {
                if advance.session_init.is_none() {
                    return Err("messaging Direct new session requires bootstrap bytes".to_string());
                }
                let conflict = transaction
                    .query_row(
                        "SELECT EXISTS(
                            SELECT 1 FROM direct_sessions
                            WHERE session_id = ?1 OR (
                                conversation_id = ?2
                                AND self_ptid = ?3
                                AND self_device_id = ?4
                                AND peer_ptid = ?5
                                AND peer_device_id = ?6
                                AND generation = ?7
                            )
                         )",
                        params![
                            advanced.session_id,
                            advanced.key.conversation_id,
                            advanced.key.local.ptid,
                            advanced.key.local.device_id,
                            advanced.key.peer.ptid,
                            advanced.key.peer.device_id,
                            i64::try_from(advanced.key.generation)
                                .map_err(|_| "session generation exceeds i64")?
                        ],
                        |row| row.get::<_, bool>(0),
                    )
                    .map_err(|error| error.to_string())?;
                if conflict {
                    return Err(
                        "messaging Direct new session conflicts with durable state".to_string()
                    );
                }
            }
        }

        upsert_direct_session(transaction, advanced)?;
        if let Some(init_bytes) = advance.session_init.as_ref() {
            if init_bytes.is_empty() {
                return Err("messaging Direct session init is empty".to_string());
            }
            let changed = transaction
                .execute(
                    "INSERT INTO direct_session_bootstraps(session_id, init_bytes)
                     VALUES (?1, ?2)
                     ON CONFLICT(session_id) DO UPDATE SET init_bytes=excluded.init_bytes
                     WHERE direct_session_bootstraps.init_bytes = excluded.init_bytes",
                    params![advanced.session_id, init_bytes],
                )
                .map_err(|error| error.to_string())?;
            if changed != 1 {
                return Err("messaging Direct session init conflicts with stored bytes".to_string());
            }
        }
    }
    Ok(())
}

fn direct_session_state_matches(actual: &DirectSession, expected: &DirectSession) -> bool {
    actual.session_id == expected.session_id
        && actual.key == expected.key
        && actual.protocol_version == expected.protocol_version
        && actual.established == expected.established
        && actual.peer_identity_key == expected.peer_identity_key
        && actual.ratchet.session_id == expected.ratchet.session_id
        && actual.ratchet.root_key == expected.ratchet.root_key
        && actual.ratchet.self_priv == expected.ratchet.self_priv
        && actual.ratchet.self_pub == expected.ratchet.self_pub
        && actual.ratchet.peer_pub == expected.ratchet.peer_pub
        && actual.ratchet.send_chain_key == expected.ratchet.send_chain_key
        && actual.ratchet.recv_chain_key == expected.ratchet.recv_chain_key
        && actual.ratchet.n_send == expected.ratchet.n_send
        && actual.ratchet.n_recv == expected.ratchet.n_recv
        && actual.ratchet.n_prev == expected.ratchet.n_prev
        && actual.updated_at_unix_ms == expected.updated_at_unix_ms
}

fn optional_key(value: &Option<[u8; 32]>) -> Option<&[u8]> {
    value.as_ref().map(|bytes| bytes.as_slice())
}

fn fixed_key(label: &str, value: Vec<u8>) -> Result<[u8; 32], String> {
    value
        .try_into()
        .map_err(|value: Vec<u8>| format!("{label}: expected 32 bytes, got {}", value.len()))
}

fn upsert_direct_session(connection: &Connection, session: &DirectSession) -> Result<(), String> {
    session.key.validate().map_err(|error| error.to_string())?;
    let ratchet = &session.ratchet;
    connection
        .execute(
            "INSERT INTO direct_sessions(
                session_id, conversation_id,
                self_ptid, self_device_id, peer_ptid, peer_device_id, generation,
                protocol_version, established, peer_identity_key,
                root_key, self_private_key, self_public_key, peer_ratchet_public_key,
                send_chain_key, receive_chain_key, send_counter, receive_counter,
                previous_counter, updated_at_unix_ms
             ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10,
                ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20
             )
             ON CONFLICT(session_id) DO UPDATE SET
                conversation_id=excluded.conversation_id,
                self_ptid=excluded.self_ptid,
                self_device_id=excluded.self_device_id,
                peer_ptid=excluded.peer_ptid,
                peer_device_id=excluded.peer_device_id,
                generation=excluded.generation,
                protocol_version=excluded.protocol_version,
                established=excluded.established,
                peer_identity_key=excluded.peer_identity_key,
                root_key=excluded.root_key,
                self_private_key=excluded.self_private_key,
                self_public_key=excluded.self_public_key,
                peer_ratchet_public_key=excluded.peer_ratchet_public_key,
                send_chain_key=excluded.send_chain_key,
                receive_chain_key=excluded.receive_chain_key,
                send_counter=excluded.send_counter,
                receive_counter=excluded.receive_counter,
                previous_counter=excluded.previous_counter,
                updated_at_unix_ms=excluded.updated_at_unix_ms",
            params![
                session.session_id,
                session.key.conversation_id,
                session.key.local.ptid,
                session.key.local.device_id,
                session.key.peer.ptid,
                session.key.peer.device_id,
                i64::try_from(session.key.generation)
                    .map_err(|_| "session generation exceeds i64")?,
                i64::from(session.protocol_version),
                session.established as i64,
                session.peer_identity_key.as_slice(),
                ratchet.root_key.as_slice(),
                ratchet.self_priv.as_slice(),
                ratchet.self_pub.as_slice(),
                optional_key(&ratchet.peer_pub),
                optional_key(&ratchet.send_chain_key),
                optional_key(&ratchet.recv_chain_key),
                i64::from(ratchet.n_send),
                i64::from(ratchet.n_recv),
                i64::from(ratchet.n_prev),
                session.updated_at_unix_ms
            ],
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn load_direct_session(
    connection: &Connection,
    session_id: &str,
) -> Result<Option<DirectSession>, String> {
    let row = connection
        .query_row(
            "SELECT conversation_id,
                    self_ptid, self_device_id, peer_ptid, peer_device_id, generation,
                    protocol_version, established, peer_identity_key,
                    root_key, self_private_key, self_public_key, peer_ratchet_public_key,
                    send_chain_key, receive_chain_key, send_counter, receive_counter,
                    previous_counter, updated_at_unix_ms
             FROM direct_sessions WHERE session_id = ?1",
            params![session_id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, i64>(5)?,
                    row.get::<_, i64>(6)?,
                    row.get::<_, i64>(7)?,
                    row.get::<_, Vec<u8>>(8)?,
                    row.get::<_, Vec<u8>>(9)?,
                    row.get::<_, Vec<u8>>(10)?,
                    row.get::<_, Vec<u8>>(11)?,
                    row.get::<_, Option<Vec<u8>>>(12)?,
                    row.get::<_, Option<Vec<u8>>>(13)?,
                    row.get::<_, Option<Vec<u8>>>(14)?,
                    row.get::<_, i64>(15)?,
                    row.get::<_, i64>(16)?,
                    row.get::<_, i64>(17)?,
                    row.get::<_, i64>(18)?,
                ))
            },
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let Some(row) = row else {
        return Ok(None);
    };
    let optional_fixed = |label: &str, value: Option<Vec<u8>>| {
        value.map(|bytes| fixed_key(label, bytes)).transpose()
    };
    let key = DirectSessionKey::new(
        row.0,
        CryptoEndpoint::new(row.1, row.2).map_err(|error| error.to_string())?,
        CryptoEndpoint::new(row.3, row.4).map_err(|error| error.to_string())?,
        u64::try_from(row.5).map_err(|_| "invalid session generation")?,
    )
    .map_err(|error| error.to_string())?;
    Ok(Some(DirectSession {
        session_id: session_id.to_string(),
        key,
        protocol_version: u32::try_from(row.6).map_err(|_| "invalid protocol version")?,
        established: row.7 != 0,
        peer_identity_key: fixed_key("peer identity key", row.8)?,
        ratchet: DrSessionState {
            session_id: session_id.to_string(),
            root_key: fixed_key("root key", row.9)?,
            self_priv: fixed_key("self private key", row.10)?,
            self_pub: fixed_key("self public key", row.11)?,
            peer_pub: optional_fixed("peer ratchet public key", row.12)?,
            send_chain_key: optional_fixed("send chain key", row.13)?,
            recv_chain_key: optional_fixed("receive chain key", row.14)?,
            n_send: u32::try_from(row.15).map_err(|_| "invalid send counter")?,
            n_recv: u32::try_from(row.16).map_err(|_| "invalid receive counter")?,
            n_prev: u32::try_from(row.17).map_err(|_| "invalid previous counter")?,
        },
        updated_at_unix_ms: row.18,
    }))
}

impl AttachmentTransferRepository for MessagingStore {
    fn attachment_transfer(
        &self,
        attachment_id: &str,
    ) -> Result<Option<AttachmentTransferRecord>, String> {
        MessagingStore::attachment_transfer(self, attachment_id)
    }

    fn attachment_upload_media_type(&self, attachment_id: &str) -> Result<String, String> {
        MessagingStore::attachment_upload_media_type(self, attachment_id)
    }

    fn update_attachment_transfer_prepared(
        &self,
        attachment_id: &str,
        descriptor_sha256: &[u8],
        partial_local_ref: &str,
        updated_at_unix_ms: i64,
    ) -> Result<(), String> {
        MessagingStore::update_attachment_transfer_prepared(
            self,
            attachment_id,
            descriptor_sha256,
            partial_local_ref,
            updated_at_unix_ms,
        )
    }

    fn update_attachment_transfer_progress(
        &self,
        attachment_id: &str,
        state: i32,
        upload_id: &str,
        generation: u64,
        completed_chunk_bitmap: &[u8],
        attempt_count: u32,
        next_attempt_at_unix_ms: i64,
        last_error_code: i32,
        updated_at_unix_ms: i64,
    ) -> Result<(), String> {
        MessagingStore::update_attachment_transfer_progress(
            self,
            attachment_id,
            state,
            upload_id,
            generation,
            completed_chunk_bitmap,
            attempt_count,
            next_attempt_at_unix_ms,
            last_error_code,
            updated_at_unix_ms,
        )
    }

    fn terminalize_attachment_transfer(
        &self,
        attachment_id: &str,
        attempt_count: u32,
        last_error_code: i32,
        updated_at_unix_ms: i64,
    ) -> Result<(), String> {
        MessagingStore::terminalize_attachment_transfer(
            self,
            attachment_id,
            attempt_count,
            last_error_code,
            updated_at_unix_ms,
        )
    }

    fn complete_attachment_upload(
        &self,
        transfer: &AttachmentTransferRecord,
        descriptor: &EncryptedObjectDescriptor,
        updated_at_unix_ms: i64,
    ) -> Result<(), String> {
        MessagingStore::complete_attachment_upload(self, transfer, descriptor, updated_at_unix_ms)
    }

    fn complete_attachment_download(
        &self,
        transfer: &AttachmentTransferRecord,
        descriptor: &EncryptedObjectDescriptor,
        cache_path: &str,
        updated_at_unix_ms: i64,
    ) -> Result<(), String> {
        MessagingStore::complete_attachment_download(
            self,
            transfer,
            descriptor,
            cache_path,
            updated_at_unix_ms,
        )
    }
}

/// Build the FTS5 MATCH expression for a user query. Segmented FTS content
/// is written through [`search_core::build_index_text`], so query and index
/// tokens share one CJK-aware tokenizer; every token is emitted as a quoted
/// phrase joined as implicit AND.
fn fts_phrase_query(query: &str) -> Result<String, String> {
    search_core::build_match_expression(query).map_err(|error| error.to_string())
}

/// Refresh the derived row inside the same transaction as an accepted edit.
/// Visibility policy is reapplied so an edit cannot resurrect redacted content.
fn refresh_message_search_index(
    transaction: &Transaction<'_>,
    conversation_id: &str,
    message_id: &str,
) -> Result<(), String> {
    transaction
        .execute(
            "DELETE FROM messaging_message_search_fts
         WHERE conversation_id = ?1 AND message_id = ?2",
            params![conversation_id, message_id],
        )
        .map_err(|error| error.to_string())?;
    let text = transaction
        .query_row(
            "SELECT COALESCE(edited_text, plaintext) FROM messaging_message_projections
         WHERE conversation_id = ?1 AND message_id = ?2
           AND retracted = 0 AND hidden_for_actor = 0 AND moderated = 0",
            params![conversation_id, message_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    if let Some(text) = text {
        let filenames = load_attachment_metadata(transaction, message_id)?
            .into_iter()
            .map(|a| a.filename)
            .collect::<Vec<_>>()
            .join("\n");
        transaction
            .execute(
                "INSERT INTO messaging_message_search_fts
             (conversation_id, message_id, plaintext, attachment_filenames)
             VALUES (?1, ?2, ?3, ?4)",
                params![
                    conversation_id,
                    message_id,
                    fts_index_text(&text),
                    fts_index_text(&filenames)
                ],
            )
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// Segment text at the original Messaging FTS write boundary.
fn fts_index_text(text: &str) -> String {
    search_core::build_index_text(text)
}

fn storage_redaction_physical_bytes(
    database_path: Option<&Path>,
    protected_paths: Vec<PathBuf>,
    journal_paths: Vec<PathBuf>,
) -> Result<u64, String> {
    let mut paths = Vec::new();
    if let Some(database_path) = database_path {
        paths.push((database_path.to_path_buf(), true));
        paths.push((
            PathBuf::from(format!("{}-wal", database_path.display())),
            false,
        ));
        paths.push((
            PathBuf::from(format!("{}-shm", database_path.display())),
            false,
        ));
    }
    paths.extend(protected_paths.into_iter().map(|path| (path, true)));
    paths.extend(journal_paths.into_iter().map(|path| (path, false)));
    let mut total = 0_u64;
    let mut seen = HashSet::new();
    for (path, required) in paths {
        match fs::symlink_metadata(&path) {
            Ok(metadata) if metadata.is_file() && !metadata.file_type().is_symlink() => {
                let identity = cleanup_file_physical_identity(&path)
                    .map_err(|error| error.to_string())?
                    .ok_or_else(|| {
                        format!(
                            "messaging storage path disappeared during measurement: {}",
                            path.display()
                        )
                    })?;
                if seen.insert(identity) {
                    total = total.saturating_add(metadata.len());
                }
            }
            Ok(_) => {
                return Err(format!(
                    "messaging database storage path is not a regular file: {}",
                    path.display()
                ))
            }
            Err(error) if !required && error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.to_string()),
        }
    }
    Ok(total)
}

fn message_redaction_candidate_paths(
    connection: &Connection,
    plan: &MessageRedactionPlan,
) -> Result<Vec<String>, String> {
    let mut statement = connection
        .prepare(
            "SELECT path FROM (
                SELECT local_cache_path AS path
                FROM messaging_attachment_projections
                WHERE message_id = ?1
                  AND local_cache_path IS NOT NULL
                  AND local_cache_path <> ''
                UNION
                SELECT source_local_ref AS path
                FROM messaging_attachment_transfers
                WHERE conversation_id = ?2 AND message_id = ?1
                  AND source_local_ref <> ''
                UNION
                SELECT partial_local_ref AS path
                FROM messaging_attachment_transfers
                WHERE conversation_id = ?2 AND message_id = ?1
                  AND partial_local_ref <> ''
             ) ORDER BY path",
        )
        .map_err(|error| error.to_string())?;
    let paths = statement
        .query_map(params![plan.message_id, plan.conversation_id], |row| {
            row.get::<_, String>(0)
        })
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    Ok(paths)
}

fn apply_message_redaction(
    transaction: &Transaction<'_>,
    plan: &MessageRedactionPlan,
    prepared_cleanup: &PreparedMessageRedactionCleanup,
) -> Result<(), String> {
    let candidate_paths = message_redaction_candidate_paths(transaction, plan)?;
    if candidate_paths
        != prepared_cleanup
            .candidates
            .iter()
            .map(|candidate| candidate.target_ref.clone())
            .collect::<Vec<_>>()
    {
        return Err("messaging redaction attachment references changed".to_string());
    }

    let (retracted, hidden_for_actor) = match plan.kind {
        MessageRedactionKind::Retracted => (1, 0),
        MessageRedactionKind::HiddenForActor => (0, 1),
    };
    transaction
        .execute(
            "UPDATE messaging_message_projections
             SET plaintext = '', edited_text = NULL, edited_at_unix_ms = NULL,
                 retracted = MAX(retracted, ?3),
                 hidden_for_actor = MAX(hidden_for_actor, ?4)
             WHERE conversation_id = ?1 AND message_id = ?2",
            params![
                plan.conversation_id,
                plan.message_id,
                retracted,
                hidden_for_actor,
            ],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "INSERT INTO message_redaction_tombstones(
                conversation_id, message_id, kind, authority_sequence,
                authority_event_hash, applied_at_unix_ms
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(conversation_id, message_id, kind) DO UPDATE SET
                authority_sequence=excluded.authority_sequence,
                authority_event_hash=excluded.authority_event_hash,
                applied_at_unix_ms=excluded.applied_at_unix_ms
             WHERE excluded.authority_sequence >
                   message_redaction_tombstones.authority_sequence",
            params![
                plan.conversation_id,
                plan.message_id,
                plan.kind.tombstone_name(),
                plan.authority_sequence,
                plan.authority_event_hash.as_slice(),
                plan.applied_at_unix_ms,
            ],
        )
        .map_err(|error| error.to_string())?;
    for (sql, parameters) in [
        (
            "DELETE FROM messaging_message_search_fts
             WHERE conversation_id = ?1 AND message_id = ?2",
            params![plan.conversation_id, plan.message_id],
        ),
        (
            "DELETE FROM message_reactions WHERE message_id = ?2",
            params![plan.conversation_id, plan.message_id],
        ),
        (
            "DELETE FROM message_pins
             WHERE conversation_id = ?1 AND message_id = ?2",
            params![plan.conversation_id, plan.message_id],
        ),
        (
            "DELETE FROM messaging_attachment_projections WHERE message_id = ?2",
            params![plan.conversation_id, plan.message_id],
        ),
        (
            "DELETE FROM messaging_attachment_drafts WHERE message_id = ?2",
            params![plan.conversation_id, plan.message_id],
        ),
        (
            "DELETE FROM messaging_attachment_transfers
             WHERE conversation_id = ?1 AND message_id = ?2",
            params![plan.conversation_id, plan.message_id],
        ),
    ] {
        transaction
            .execute(sql, parameters)
            .map_err(|error| error.to_string())?;
    }

    let mut cleanup_items = Vec::new();
    let mut cleanup_file_bytes = 0_u64;
    let mut physical_identities = HashSet::new();
    for candidate in &prepared_cleanup.candidates {
        let references: i64 = transaction
            .query_row(
                "SELECT
                    (SELECT COUNT(*) FROM messaging_attachment_projections
                     WHERE local_cache_path = ?1)
                  + (SELECT COUNT(*) FROM messaging_attachment_transfers
                     WHERE source_local_ref = ?1 OR partial_local_ref = ?1)",
                params![candidate.target_ref],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        if references == 0 {
            if let Some(item) = &candidate.cleanup_item {
                if item.state == CacheCleanupItemState::Pending
                    && candidate
                        .physical_identity
                        .as_ref()
                        .is_some_and(|identity| physical_identities.insert(identity.clone()))
                {
                    cleanup_file_bytes =
                        cleanup_file_bytes.saturating_add(item.expected_size_bytes);
                }
                cleanup_items.push(item.clone());
            }
        }
    }
    if prepared_cleanup.measurement_failed {
        cleanup_items.push(failed_file_cleanup_item(
            "chat-storage-physical-measurement",
            "CHAT_STORAGE_ERROR_CODE_IO_FAILED",
        ));
    }

    let capture_failed = prepared_cleanup.measurement_failed
        || cleanup_items
            .iter()
            .any(|item| item.state == CacheCleanupItemState::FailedTerminal);
    let operation_state = if cleanup_items
        .iter()
        .any(|item| item.state == CacheCleanupItemState::Pending)
    {
        ChatStorageOperationState::DeletingFiles
    } else {
        ChatStorageOperationState::Compacting
    };
    let estimated_reclaimable_bytes = prepared_cleanup
        .logical_reclaimable_bytes
        .saturating_add(cleanup_file_bytes);
    let physical_bytes_before = prepared_cleanup.physical_bytes_before;
    transaction
        .execute(
            "INSERT INTO chat_cleanup_journal(
                operation_id, scope_kind, conversation_id, scope_revision,
                state, estimated_reclaimable_bytes, physical_bytes_before,
                physical_bytes_after, retention_preset, policy_cutoff_unix_ms,
                last_error_code, created_at_unix_ms, updated_at_unix_ms
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, NULL, NULL, ?8, ?9, ?9)",
            params![
                plan.operation_id,
                plan.kind.cleanup_scope_kind(),
                plan.conversation_id,
                plan.scope_revision,
                storage_operation_state_name(operation_state),
                sql_i64(estimated_reclaimable_bytes, "redaction bytes")?,
                sql_i64(physical_bytes_before, "redaction physical bytes before")?,
                capture_failed.then_some("CHAT_STORAGE_ERROR_CODE_IO_FAILED"),
                plan.applied_at_unix_ms,
            ],
        )
        .map_err(|error| error.to_string())?;
    for item in cleanup_items {
        transaction
            .execute(
                "INSERT INTO chat_cleanup_items(
                    operation_id, item_id, item_kind, target_ref,
                    expected_size_bytes, expected_digest, state,
                    last_error_code, updated_at_unix_ms
                 ) VALUES (?1, ?2, 'file', ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    plan.operation_id,
                    item.item_id,
                    item.target_ref,
                    sql_i64(item.expected_size_bytes, "redaction file bytes")?,
                    item.expected_digest.as_slice(),
                    item.state.as_str(),
                    item.last_error_code,
                    plan.applied_at_unix_ms,
                ],
            )
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn validate_attachment_transfer(transfer: &AttachmentTransferRecord) -> Result<(), String> {
    validate_chat_attachment_transfer_record(transfer)
}

fn attachment_transfer_from_row(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<AttachmentTransferRecord> {
    Ok(AttachmentTransferRecord {
        attachment_id: row.get(0)?,
        conversation_id: row.get(1)?,
        message_id: row.get(2)?,
        authority_station_id: row.get(3)?,
        direction: row.get(4)?,
        state: row.get(5)?,
        upload_id: row.get(6)?,
        generation: row.get(7)?,
        descriptor_sha256: row.get(8)?,
        completed_chunk_bitmap: row.get(9)?,
        source_local_ref: row.get(10)?,
        partial_local_ref: row.get(11)?,
        object_key: row.get(12)?,
        base_nonce: row.get(13)?,
        plaintext_size: row.get(14)?,
        chunk_size: row.get(15)?,
        attempt_count: row.get(16)?,
        next_attempt_at_unix_ms: row.get(17)?,
        last_error_code: row.get(18)?,
        updated_at_unix_ms: row.get(19)?,
    })
}

impl CacheCleanupJournalRepository for MessagingStore {
    fn load_resumable_cache_cleanup(
        &self,
        scope_revision: &str,
    ) -> Result<Option<CacheCleanupOperation>, String> {
        let connection = self.connection()?;
        let row = connection
            .query_row(
                "SELECT operation_id, scope_revision, state,
                        estimated_reclaimable_bytes, physical_bytes_before,
                        physical_bytes_after, last_error_code,
                        created_at_unix_ms, updated_at_unix_ms
                 FROM chat_cleanup_journal
                 WHERE scope_kind = ?1 AND scope_revision = ?2
                   AND state IN (
                       'planned', 'deleting_files', 'compacting',
                       'compaction_pending', 'paused_scope_inactive',
                       'failed_retryable'
                   )
                 ORDER BY updated_at_unix_ms DESC, operation_id DESC
                 LIMIT 1",
                params![CACHE_SCOPE_KIND, scope_revision],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, i64>(3)?,
                        row.get::<_, i64>(4)?,
                        row.get::<_, Option<i64>>(5)?,
                        row.get::<_, Option<String>>(6)?,
                        row.get::<_, i64>(7)?,
                        row.get::<_, i64>(8)?,
                    ))
                },
            )
            .optional()
            .map_err(|error| error.to_string())?;
        row.map(cache_cleanup_operation_from_sql).transpose()
    }

    fn create_cache_cleanup(
        &self,
        operation: &CacheCleanupOperation,
        items: &[CacheCleanupItem],
    ) -> Result<(), String> {
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO chat_cleanup_journal(
                    operation_id, scope_kind, conversation_id, scope_revision,
                    state, estimated_reclaimable_bytes, physical_bytes_before,
                    physical_bytes_after, last_error_code,
                    created_at_unix_ms, updated_at_unix_ms
                 ) VALUES(?1, ?2, NULL, ?3, ?4, ?5, ?6, NULL, NULL, ?7, ?7)",
                params![
                    operation.operation_id,
                    CACHE_SCOPE_KIND,
                    operation.scope_revision,
                    storage_operation_state_name(operation.state),
                    sql_i64(
                        operation.estimated_reclaimable_bytes,
                        "estimated cache bytes"
                    )?,
                    sql_i64(operation.physical_bytes_before, "physical bytes before")?,
                    operation.created_at_unix_ms,
                ],
            )
            .map_err(|error| error.to_string())?;
        for item in items {
            transaction
                .execute(
                    "INSERT INTO chat_cleanup_items(
                        operation_id, item_id, item_kind, target_ref,
                        expected_size_bytes, expected_digest, state,
                        last_error_code, updated_at_unix_ms
                     ) VALUES(?1, ?2, 'file', ?3, ?4, ?5, ?6, NULL, ?7)",
                    params![
                        operation.operation_id,
                        item.item_id,
                        item.target_ref,
                        sql_i64(item.expected_size_bytes, "expected cache item bytes")?,
                        item.expected_digest.as_slice(),
                        item.state.as_str(),
                        operation.created_at_unix_ms,
                    ],
                )
                .map_err(|error| error.to_string())?;
        }
        transaction.commit().map_err(|error| error.to_string())
    }

    fn load_cache_cleanup_items(
        &self,
        operation_id: &str,
    ) -> Result<Vec<CacheCleanupItem>, String> {
        let connection = self.connection()?;
        let mut statement = connection
            .prepare(
                "SELECT item_id, target_ref, expected_size_bytes,
                        expected_digest, state, last_error_code
                 FROM chat_cleanup_items
                 WHERE operation_id = ?1
                 ORDER BY item_id",
            )
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map(params![operation_id], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, i64>(2)?,
                    row.get::<_, Vec<u8>>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, Option<String>>(5)?,
                ))
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        rows.into_iter().map(cache_cleanup_item_from_sql).collect()
    }

    fn update_cache_cleanup_item(
        &self,
        operation_id: &str,
        item_id: &str,
        state: CacheCleanupItemState,
        last_error_code: Option<&str>,
        updated_at_unix_ms: i64,
    ) -> Result<(), String> {
        let changed = self
            .connection()?
            .execute(
                "UPDATE chat_cleanup_items
                 SET state = ?3, last_error_code = ?4, updated_at_unix_ms = ?5
                 WHERE operation_id = ?1 AND item_id = ?2",
                params![
                    operation_id,
                    item_id,
                    state.as_str(),
                    last_error_code,
                    updated_at_unix_ms
                ],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("cache cleanup journal item is missing".to_string());
        }
        Ok(())
    }

    fn update_cache_cleanup_operation(
        &self,
        operation_id: &str,
        state: ChatStorageOperationState,
        physical_bytes_after: Option<u64>,
        last_error_code: Option<&str>,
        updated_at_unix_ms: i64,
    ) -> Result<CacheCleanupOperation, String> {
        let physical_bytes_after = physical_bytes_after
            .map(|value| sql_i64(value, "physical bytes after"))
            .transpose()?;
        let connection = self.connection()?;
        let changed = connection
            .execute(
                "UPDATE chat_cleanup_journal
                 SET state = ?2, physical_bytes_after = ?3,
                     last_error_code = ?4, updated_at_unix_ms = ?5
                 WHERE operation_id = ?1",
                params![
                    operation_id,
                    storage_operation_state_name(state),
                    physical_bytes_after,
                    last_error_code,
                    updated_at_unix_ms,
                ],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("cache cleanup journal operation is missing".to_string());
        }
        load_cache_cleanup_operation(&connection, operation_id)
    }
}

impl ConversationClearRepository for MessagingStore {
    fn load_resumable_conversation_clear(
        &self,
        scope: &ChatStorageScope,
        scope_revision: &str,
        conversation_id: &str,
    ) -> Result<Option<CacheCleanupOperation>, String> {
        if scope_revision.trim().is_empty() || conversation_id.trim().is_empty() {
            return Err("chat conversation clear identity is incomplete".to_string());
        }
        let connection = self.connection()?;
        validate_retention_scope_identity(&connection, scope)?;
        let row = connection
            .query_row(
                "SELECT operation_id, scope_revision, state,
                        estimated_reclaimable_bytes, physical_bytes_before,
                        physical_bytes_after, last_error_code,
                        created_at_unix_ms, updated_at_unix_ms
                 FROM chat_cleanup_journal
                 WHERE scope_kind = ?1 AND scope_revision = ?2
                   AND conversation_id = ?3
                   AND state IN (
                       'deleting_rows', 'deleting_files', 'compacting',
                       'compaction_pending', 'paused_scope_inactive',
                       'failed_retryable'
                   )
                 ORDER BY updated_at_unix_ms DESC, operation_id DESC
                 LIMIT 1",
                params![
                    CONVERSATION_CLEAR_SCOPE_KIND,
                    scope_revision,
                    conversation_id
                ],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, i64>(3)?,
                        row.get::<_, i64>(4)?,
                        row.get::<_, Option<i64>>(5)?,
                        row.get::<_, Option<String>>(6)?,
                        row.get::<_, i64>(7)?,
                        row.get::<_, i64>(8)?,
                    ))
                },
            )
            .optional()
            .map_err(|error| error.to_string())?;
        row.map(cache_cleanup_operation_from_sql).transpose()
    }

    fn load_conversation_clear_snapshot(
        &self,
        scope: &ChatStorageScope,
        conversation_id: &str,
    ) -> Result<ConversationClearSnapshot, String> {
        let connection = self.connection()?;
        validate_retention_scope_identity(&connection, scope)?;
        let (authority_sequence, authority_event_hash) = connection
            .query_row(
                "SELECT event_sequence, event_hash
                 FROM messaging_authority_heads
                 WHERE conversation_id = ?1",
                params![conversation_id],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, Vec<u8>>(1)?)),
            )
            .map_err(|error| error.to_string())?;
        let existing_floor = connection
            .query_row(
                "SELECT conversation_id, pruned_through_sequence,
                        authority_event_hash, policy_cutoff_unix_ms,
                        updated_at_unix_ms
                 FROM chat_retention_floor
                 WHERE station_peer_id = ?1 AND actor_ptid = ?2
                   AND device_id = ?3 AND conversation_id = ?4",
                params![
                    scope.station_peer_id,
                    scope.actor_ptid,
                    scope.device_id,
                    conversation_id,
                ],
                |row| {
                    Ok(RetentionFloor {
                        conversation_id: row.get(0)?,
                        pruned_through_sequence: row.get(1)?,
                        authority_event_hash: row
                            .get::<_, Vec<u8>>(2)?
                            .try_into()
                            .map_err(|_| rusqlite::Error::InvalidQuery)?,
                        policy_cutoff_unix_ms: row.get(3)?,
                        updated_at_unix_ms: row.get(4)?,
                    })
                },
            )
            .optional()
            .map_err(|error| error.to_string())?;
        let floor_sequence = existing_floor
            .as_ref()
            .map(|floor| floor.pruned_through_sequence)
            .unwrap_or(0);
        let mut statement = connection
            .prepare(
                "SELECT message.conversation_id, message.event_id,
                        message.event_sequence, authority.event_hash,
                        message.message_id, message.committed_at_unix_ms,
                        length(CAST(message.message_id AS BLOB))
                          + length(CAST(message.sender_ptid AS BLOB))
                          + length(CAST(message.sender_device_id AS BLOB))
                          + length(CAST(message.plaintext AS BLOB))
                          + length(CAST(COALESCE(message.edited_text, '') AS BLOB))
                          + COALESCE((
                              SELECT SUM(attachment.plaintext_size)
                              FROM messaging_attachment_projections attachment
                              WHERE attachment.message_id = message.message_id
                            ), 0) AS estimated_bytes,
                        EXISTS(
                            SELECT 1 FROM messaging_consumption_markers marker
                            WHERE marker.conversation_id = message.conversation_id
                              AND marker.event_id = message.event_id
                        ) AS durable_consumed,
                        EXISTS(
                            SELECT 1 FROM messaging_pending_messages pending
                            WHERE pending.conversation_id = message.conversation_id
                              AND pending.message_id = message.message_id
                              AND pending.state <> 'accepted'
                            UNION ALL
                            SELECT 1 FROM messaging_command_attempts attempt
                            WHERE attempt.conversation_id = message.conversation_id
                              AND attempt.message_id = message.message_id
                              AND attempt.state NOT IN (
                                  'committed', 'failed', 'superseded'
                              )
                            UNION ALL
                            SELECT 1 FROM messaging_receipt_outbox receipt
                            WHERE receipt.event_id = message.event_id
                              AND receipt.state = 'pending'
                            UNION ALL
                            SELECT 1 FROM messaging_attachment_drafts draft
                            WHERE draft.conversation_id = message.conversation_id
                              AND draft.message_id = message.message_id
                        ) AS reliability_protected,
                        EXISTS(
                            SELECT 1 FROM messaging_attachment_transfers transfer
                            WHERE transfer.conversation_id = message.conversation_id
                              AND transfer.message_id = message.message_id
                              AND transfer.state NOT IN (?4, ?5, ?6)
                        ) AS active_transfer
                 FROM messaging_message_projections message
                 JOIN messaging_authority_events authority
                   ON authority.conversation_id = message.conversation_id
                  AND authority.event_id = message.event_id
                  AND authority.event_sequence = message.event_sequence
                 WHERE message.conversation_id = ?1
                   AND message.event_sequence > ?2
                   AND message.event_sequence <= ?3
                 ORDER BY message.event_sequence, message.event_id",
            )
            .map_err(|error| error.to_string())?;
        let candidates = statement
            .query_map(
                params![
                    conversation_id,
                    floor_sequence,
                    authority_sequence,
                    AttachmentTransferState::Complete as i32,
                    AttachmentTransferState::Cancelled as i32,
                    AttachmentTransferState::Terminal as i32,
                ],
                |row| {
                    Ok(RetentionCandidate {
                        conversation_id: row.get(0)?,
                        event_id: row.get(1)?,
                        event_sequence: row.get(2)?,
                        authority_event_hash: row.get(3)?,
                        message_id: row.get(4)?,
                        committed_at_unix_ms: row.get(5)?,
                        estimated_reclaimable_bytes: u64::try_from(row.get::<_, i64>(6)?.max(0))
                            .unwrap_or(0),
                        durable_consumed: row.get(7)?,
                        reliability_protected: row.get(8)?,
                        active_transfer: row.get(9)?,
                    })
                },
            )
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        Ok(ConversationClearSnapshot {
            conversation_id: conversation_id.to_string(),
            authority_sequence,
            authority_event_hash,
            existing_floor,
            candidates,
        })
    }

    fn commit_conversation_clear(
        &self,
        scope: &ChatStorageScope,
        operation: &CacheCleanupOperation,
        plan: &ConversationClearPlan,
    ) -> Result<ConversationClearCommit, String> {
        if operation.scope_revision.trim().is_empty()
            || plan.conversation_id.trim().is_empty()
            || operation.state != ChatStorageOperationState::DeletingRows
        {
            return Err("chat conversation clear commit binding mismatch".to_string());
        }
        let mut connection = self.connection()?;
        validate_retention_scope_identity(&connection, scope)?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let persisted_hash = transaction
            .query_row(
                "SELECT event_hash FROM messaging_authority_events
                 WHERE conversation_id = ?1 AND event_sequence = ?2",
                params![plan.conversation_id, plan.pruned_through_sequence],
                |row| row.get::<_, Vec<u8>>(0),
            )
            .map_err(|error| error.to_string())?;
        if persisted_hash != plan.authority_event_hash {
            return Err("chat conversation clear authority hash changed".to_string());
        }
        let authority_head: i64 = transaction
            .query_row(
                "SELECT event_sequence FROM messaging_authority_heads
                 WHERE conversation_id = ?1",
                params![plan.conversation_id],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        if authority_head < plan.pruned_through_sequence {
            return Err("chat conversation clear boundary exceeds authority head".to_string());
        }
        let existing_sequence = transaction
            .query_row(
                "SELECT pruned_through_sequence
                 FROM chat_retention_floor
                 WHERE station_peer_id = ?1 AND actor_ptid = ?2
                   AND device_id = ?3 AND conversation_id = ?4",
                params![
                    scope.station_peer_id,
                    scope.actor_ptid,
                    scope.device_id,
                    plan.conversation_id,
                ],
                |row| row.get::<_, i64>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .unwrap_or(0);
        if existing_sequence > plan.pruned_through_sequence {
            return Err("chat conversation clear floor moved beyond the plan".to_string());
        }

        let mut current_statement = transaction
            .prepare(
                "SELECT message.message_id, message.event_id,
                        EXISTS(
                            SELECT 1 FROM messaging_consumption_markers marker
                            WHERE marker.conversation_id = message.conversation_id
                              AND marker.event_id = message.event_id
                        ),
                        EXISTS(
                            SELECT 1 FROM messaging_pending_messages pending
                            WHERE pending.conversation_id = message.conversation_id
                              AND pending.message_id = message.message_id
                              AND pending.state <> 'accepted'
                            UNION ALL
                            SELECT 1 FROM messaging_command_attempts attempt
                            WHERE attempt.conversation_id = message.conversation_id
                              AND attempt.message_id = message.message_id
                              AND attempt.state NOT IN (
                                  'committed', 'failed', 'superseded'
                              )
                            UNION ALL
                            SELECT 1 FROM messaging_receipt_outbox receipt
                            WHERE receipt.event_id = message.event_id
                              AND receipt.state = 'pending'
                            UNION ALL
                            SELECT 1 FROM messaging_attachment_drafts draft
                            WHERE draft.conversation_id = message.conversation_id
                              AND draft.message_id = message.message_id
                        ),
                        EXISTS(
                            SELECT 1 FROM messaging_attachment_transfers transfer
                            WHERE transfer.conversation_id = message.conversation_id
                              AND transfer.message_id = message.message_id
                              AND transfer.state NOT IN (?4, ?5, ?6)
                        )
                 FROM messaging_message_projections message
                 JOIN messaging_authority_events authority
                   ON authority.conversation_id = message.conversation_id
                  AND authority.event_id = message.event_id
                  AND authority.event_sequence = message.event_sequence
                 WHERE message.conversation_id = ?1
                   AND message.event_sequence > ?2
                   AND message.event_sequence <= ?3
                 ORDER BY message.event_sequence, message.event_id",
            )
            .map_err(|error| error.to_string())?;
        let current = current_statement
            .query_map(
                params![
                    plan.conversation_id,
                    existing_sequence,
                    plan.pruned_through_sequence,
                    AttachmentTransferState::Complete as i32,
                    AttachmentTransferState::Cancelled as i32,
                    AttachmentTransferState::Terminal as i32,
                ],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, bool>(2)?,
                        row.get::<_, bool>(3)?,
                        row.get::<_, bool>(4)?,
                    ))
                },
            )
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        drop(current_statement);
        let planned = plan
            .message_ids
            .iter()
            .cloned()
            .zip(plan.event_ids.iter().cloned())
            .collect::<Vec<_>>();
        if current
            .iter()
            .map(|row| (row.0.clone(), row.1.clone()))
            .collect::<Vec<_>>()
            != planned
        {
            return Err("chat conversation clear candidate set changed".to_string());
        }
        if let Some((message_id, _, _, _, _)) = current.iter().find(|row| !row.2 || row.3 || row.4)
        {
            return Err(format!(
                "chat conversation clear candidate became protected: {message_id}"
            ));
        }

        transaction
            .execute(
                "INSERT INTO chat_cleanup_journal(
                    operation_id, scope_kind, conversation_id, scope_revision,
                    state, estimated_reclaimable_bytes, physical_bytes_before,
                    physical_bytes_after, retention_preset, policy_cutoff_unix_ms,
                    last_error_code, created_at_unix_ms, updated_at_unix_ms
                 ) VALUES(?1, ?2, ?3, ?4, 'deleting_rows', ?5, ?6,
                          NULL, NULL, NULL, NULL, ?7, ?7)",
                params![
                    operation.operation_id,
                    CONVERSATION_CLEAR_SCOPE_KIND,
                    plan.conversation_id,
                    operation.scope_revision,
                    sql_i64(
                        operation.estimated_reclaimable_bytes,
                        "estimated conversation clear bytes"
                    )?,
                    sql_i64(
                        operation.physical_bytes_before,
                        "conversation clear physical bytes before"
                    )?,
                    operation.created_at_unix_ms,
                ],
            )
            .map_err(|error| error.to_string())?;

        let mut possible_media_paths = HashSet::<PathBuf>::new();
        for (message_id, event_id) in plan.message_ids.iter().zip(&plan.event_ids) {
            let mut paths = transaction
                .prepare(
                    "SELECT DISTINCT local_cache_path
                     FROM messaging_attachment_projections
                     WHERE message_id = ?1
                       AND local_cache_path IS NOT NULL
                       AND local_cache_path <> ''",
                )
                .map_err(|error| error.to_string())?;
            for path in paths
                .query_map(params![message_id], |row| row.get::<_, String>(0))
                .map_err(|error| error.to_string())?
            {
                possible_media_paths
                    .insert(PathBuf::from(path.map_err(|error| error.to_string())?));
            }
            drop(paths);
            for (sql, parameters) in [
                (
                    "DELETE FROM messaging_message_search_fts
                     WHERE conversation_id = ?1 AND message_id = ?2",
                    params![plan.conversation_id, message_id],
                ),
                (
                    "DELETE FROM message_reactions WHERE message_id = ?2",
                    params![plan.conversation_id, message_id],
                ),
                (
                    "DELETE FROM message_pins
                     WHERE conversation_id = ?1 AND message_id = ?2",
                    params![plan.conversation_id, message_id],
                ),
                (
                    "DELETE FROM messaging_attachment_projections WHERE message_id = ?2",
                    params![plan.conversation_id, message_id],
                ),
                (
                    "DELETE FROM messaging_attachment_transfers
                     WHERE conversation_id = ?1 AND message_id = ?2
                       AND state IN (?3, ?4, ?5)",
                    params![
                        plan.conversation_id,
                        message_id,
                        AttachmentTransferState::Complete as i32,
                        AttachmentTransferState::Cancelled as i32,
                        AttachmentTransferState::Terminal as i32,
                    ],
                ),
                (
                    "DELETE FROM messaging_pending_messages
                     WHERE conversation_id = ?1 AND message_id = ?2
                       AND state = 'accepted'",
                    params![plan.conversation_id, message_id],
                ),
            ] {
                transaction
                    .execute(sql, parameters)
                    .map_err(|error| error.to_string())?;
            }
            let deleted = transaction
                .execute(
                    "DELETE FROM messaging_message_projections
                     WHERE conversation_id = ?1 AND message_id = ?2 AND event_id = ?3",
                    params![plan.conversation_id, message_id, event_id],
                )
                .map_err(|error| error.to_string())?;
            if deleted != 1 {
                return Err(format!(
                    "chat conversation clear projection delete was not exact: {message_id}"
                ));
            }
            transaction
                .execute(
                    "DELETE FROM messaging_message_delivery_devices
                     WHERE conversation_id = ?1 AND message_id = ?2",
                    params![plan.conversation_id, message_id],
                )
                .map_err(|error| error.to_string())?;
        }
        if existing_sequence < plan.pruned_through_sequence {
            transaction
                .execute(
                    "INSERT INTO chat_retention_floor(
                        station_peer_id, actor_ptid, device_id, conversation_id,
                        pruned_through_sequence, authority_event_hash,
                        policy_cutoff_unix_ms, reason, updated_at_unix_ms
                     ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, NULL, 'manual_clear', ?7)
                     ON CONFLICT(station_peer_id, actor_ptid, device_id, conversation_id)
                     DO UPDATE SET
                        pruned_through_sequence=excluded.pruned_through_sequence,
                        authority_event_hash=excluded.authority_event_hash,
                        policy_cutoff_unix_ms=NULL,
                        reason='manual_clear',
                        updated_at_unix_ms=excluded.updated_at_unix_ms
                     WHERE excluded.pruned_through_sequence >
                           chat_retention_floor.pruned_through_sequence",
                    params![
                        scope.station_peer_id,
                        scope.actor_ptid,
                        scope.device_id,
                        plan.conversation_id,
                        plan.pruned_through_sequence,
                        plan.authority_event_hash.as_slice(),
                        operation.created_at_unix_ms,
                    ],
                )
                .map_err(|error| error.to_string())?;
        }

        let mut media_items = Vec::new();
        for path in possible_media_paths {
            let path_text = path.to_string_lossy().to_string();
            let references: i64 = transaction
                .query_row(
                    "SELECT
                        (SELECT COUNT(*) FROM messaging_attachment_projections
                         WHERE local_cache_path = ?1)
                      + (SELECT COUNT(*) FROM messaging_attachment_transfers
                         WHERE source_local_ref = ?1 OR partial_local_ref = ?1)",
                    params![path_text],
                    |row| row.get(0),
                )
                .map_err(|error| error.to_string())?;
            if references != 0 {
                continue;
            }
            if let Some(item) =
                immutable_file_cleanup_item(&path).map_err(|error| error.to_string())?
            {
                transaction
                    .execute(
                        "INSERT INTO chat_cleanup_items(
                            operation_id, item_id, item_kind, target_ref,
                            expected_size_bytes, expected_digest, state,
                            last_error_code, updated_at_unix_ms
                         ) VALUES(?1, ?2, 'file', ?3, ?4, ?5, ?6, NULL, ?7)",
                        params![
                            operation.operation_id,
                            item.item_id,
                            item.target_ref,
                            sql_i64(item.expected_size_bytes, "conversation clear media bytes")?,
                            item.expected_digest.as_slice(),
                            item.state.as_str(),
                            operation.created_at_unix_ms,
                        ],
                    )
                    .map_err(|error| error.to_string())?;
                media_items.push(item.target_ref);
            }
        }
        let mut committed_operation = operation.clone();
        committed_operation.state = if existing_sequence >= plan.pruned_through_sequence {
            ChatStorageOperationState::Succeeded
        } else if media_items.is_empty() {
            ChatStorageOperationState::Compacting
        } else {
            ChatStorageOperationState::DeletingFiles
        };
        committed_operation.physical_bytes_after = (committed_operation.state
            == ChatStorageOperationState::Succeeded)
            .then_some(committed_operation.physical_bytes_before);
        transaction
            .execute(
                "UPDATE chat_cleanup_journal
                 SET state = ?2, physical_bytes_after = ?3, updated_at_unix_ms = ?4
                 WHERE operation_id = ?1",
                params![
                    operation.operation_id,
                    storage_operation_state_name(committed_operation.state),
                    committed_operation
                        .physical_bytes_after
                        .map(|value| sql_i64(value, "conversation clear bytes after"))
                        .transpose()?,
                    operation.created_at_unix_ms,
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction.commit().map_err(|error| error.to_string())?;
        Ok(ConversationClearCommit {
            operation: committed_operation,
            pruned_projection_count: plan.message_ids.len() as u64,
            zero_reference_media_paths: media_items,
        })
    }
}

impl RetentionRepository for MessagingStore {
    fn load_resumable_retention(
        &self,
        scope: &ChatStorageScope,
        scope_revision: &str,
    ) -> Result<Option<RetentionResume>, String> {
        if scope_revision.trim().is_empty() {
            return Err("chat retention scope revision is empty".to_string());
        }
        let connection = self.connection()?;
        validate_retention_scope_identity(&connection, scope)?;
        let pending = connection
            .query_row(
                "SELECT operation_id, retention_preset
                 FROM chat_cleanup_journal
                 WHERE scope_kind = ?1 AND scope_revision = ?2
                   AND state IN (
                       'deleting_rows', 'deleting_files', 'compacting',
                       'compaction_pending', 'paused_scope_inactive',
                       'failed_retryable'
                   )
                 ORDER BY updated_at_unix_ms DESC, operation_id DESC
                 LIMIT 1",
                params![RETENTION_SCOPE_KIND, scope_revision],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, i32>(1)?)),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        let Some((operation_id, retention_preset)) = pending else {
            return Ok(None);
        };
        let operation = load_cache_cleanup_operation(&connection, &operation_id)?;
        Ok(Some(RetentionResume {
            policy: ChatStoragePolicy {
                scope: Some(scope.clone()),
                retention_preset,
                updated_at_unix_ms: operation.created_at_unix_ms,
            },
            operation,
        }))
    }

    fn load_retention_floors(
        &self,
        scope: &ChatStorageScope,
    ) -> Result<Vec<RetentionFloor>, String> {
        let connection = self.connection()?;
        validate_retention_scope_identity(&connection, scope)?;
        let mut statement = connection
            .prepare(
                "SELECT conversation_id, pruned_through_sequence,
                        authority_event_hash, policy_cutoff_unix_ms,
                        updated_at_unix_ms
                 FROM chat_retention_floor
                 WHERE station_peer_id = ?1 AND actor_ptid = ?2 AND device_id = ?3
                 ORDER BY conversation_id",
            )
            .map_err(|error| error.to_string())?;
        let floors = statement
            .query_map(
                params![scope.station_peer_id, scope.actor_ptid, scope.device_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, i64>(1)?,
                        row.get::<_, Vec<u8>>(2)?,
                        row.get::<_, Option<i64>>(3)?,
                        row.get::<_, i64>(4)?,
                    ))
                },
            )
            .map_err(|error| error.to_string())?
            .map(|row| {
                let (conversation_id, sequence, hash, cutoff, updated_at) =
                    row.map_err(|error| error.to_string())?;
                Ok(RetentionFloor {
                    conversation_id,
                    pruned_through_sequence: sequence,
                    authority_event_hash: hash
                        .try_into()
                        .map_err(|_| "chat retention floor hash is invalid".to_string())?,
                    policy_cutoff_unix_ms: cutoff,
                    updated_at_unix_ms: updated_at,
                })
            })
            .collect::<Result<Vec<_>, String>>()?;
        Ok(floors)
    }

    fn load_retention_candidates(
        &self,
        scope: &ChatStorageScope,
        cutoff_unix_ms: i64,
    ) -> Result<Vec<RetentionCandidate>, String> {
        let connection = self.connection()?;
        validate_retention_scope_identity(&connection, scope)?;
        let mut statement = connection
            .prepare(
                "SELECT message.conversation_id, message.event_id,
                        message.event_sequence, authority.event_hash,
                        message.message_id, message.committed_at_unix_ms,
                        length(CAST(message.message_id AS BLOB))
                          + length(CAST(message.sender_ptid AS BLOB))
                          + length(CAST(message.sender_device_id AS BLOB))
                          + length(CAST(message.plaintext AS BLOB))
                          + length(CAST(COALESCE(message.edited_text, '') AS BLOB))
                          + COALESCE((
                              SELECT SUM(attachment.plaintext_size)
                              FROM messaging_attachment_projections attachment
                              WHERE attachment.message_id = message.message_id
                            ), 0) AS estimated_bytes,
                        EXISTS(
                            SELECT 1 FROM messaging_consumption_markers marker
                            WHERE marker.conversation_id = message.conversation_id
                              AND marker.event_id = message.event_id
                        ) AS durable_consumed,
                        EXISTS(
                            SELECT 1 FROM messaging_pending_messages pending
                            WHERE pending.conversation_id = message.conversation_id
                              AND pending.message_id = message.message_id
                              AND pending.state <> 'accepted'
                            UNION ALL
                            SELECT 1 FROM messaging_command_attempts attempt
                            WHERE attempt.conversation_id = message.conversation_id
                              AND attempt.message_id = message.message_id
                              AND attempt.state NOT IN (
                                  'committed', 'failed', 'superseded'
                              )
                            UNION ALL
                            SELECT 1 FROM messaging_receipt_outbox receipt
                            WHERE receipt.event_id = message.event_id
                              AND receipt.state = 'pending'
                        ) AS reliability_protected,
                        EXISTS(
                            SELECT 1 FROM messaging_attachment_transfers transfer
                            WHERE transfer.conversation_id = message.conversation_id
                              AND transfer.message_id = message.message_id
                              AND transfer.state NOT IN (?2, ?3, ?4)
                        ) AS active_transfer
                 FROM messaging_message_projections message
                 LEFT JOIN messaging_authority_events authority
                   ON authority.conversation_id = message.conversation_id
                  AND authority.event_id = message.event_id
                  AND authority.event_sequence = message.event_sequence
                 WHERE message.event_sequence > COALESCE((
                           SELECT floor.pruned_through_sequence
                           FROM chat_retention_floor floor
                           WHERE floor.station_peer_id = ?5
                             AND floor.actor_ptid = ?6
                             AND floor.device_id = ?7
                             AND floor.conversation_id = message.conversation_id
                       ), 0)
                   AND message.event_sequence <= COALESCE((
                           SELECT MAX(expired.event_sequence)
                           FROM messaging_message_projections expired
                           WHERE expired.conversation_id = message.conversation_id
                             AND expired.committed_at_unix_ms < ?1
                       ), 0)
                 ORDER BY message.conversation_id, message.event_sequence, message.event_id",
            )
            .map_err(|error| error.to_string())?;
        let candidates = statement
            .query_map(
                params![
                    cutoff_unix_ms,
                    AttachmentTransferState::Complete as i32,
                    AttachmentTransferState::Cancelled as i32,
                    AttachmentTransferState::Terminal as i32,
                    scope.station_peer_id,
                    scope.actor_ptid,
                    scope.device_id,
                ],
                |row| {
                    Ok(RetentionCandidate {
                        conversation_id: row.get(0)?,
                        event_id: row.get(1)?,
                        event_sequence: row.get(2)?,
                        authority_event_hash: row.get::<_, Option<Vec<u8>>>(3)?.unwrap_or_default(),
                        message_id: row.get(4)?,
                        committed_at_unix_ms: row.get(5)?,
                        estimated_reclaimable_bytes: u64::try_from(row.get::<_, i64>(6)?.max(0))
                            .unwrap_or(0),
                        durable_consumed: row.get(7)?,
                        reliability_protected: row.get(8)?,
                        active_transfer: row.get(9)?,
                    })
                },
            )
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        Ok(candidates)
    }

    fn commit_retention_plan(
        &self,
        scope: &ChatStorageScope,
        policy: &ChatStoragePolicy,
        operation: &CacheCleanupOperation,
        plan: &RetentionPlan,
    ) -> Result<RetentionCommit, String> {
        if policy.scope.as_ref() != Some(scope)
            || policy.retention_preset != plan.preset as i32
            || operation.scope_revision.trim().is_empty()
        {
            return Err("chat retention commit binding mismatch".to_string());
        }
        let mut connection = self.connection()?;
        validate_retention_scope_identity(&connection, scope)?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO chat_storage_policy(
                    id, station_peer_id, actor_ptid, device_id,
                    retention_preset, updated_at_unix_ms
                 ) VALUES(1, ?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(id) DO UPDATE SET
                    station_peer_id=excluded.station_peer_id,
                    actor_ptid=excluded.actor_ptid,
                    device_id=excluded.device_id,
                    retention_preset=excluded.retention_preset,
                    updated_at_unix_ms=excluded.updated_at_unix_ms",
                params![
                    scope.station_peer_id,
                    scope.actor_ptid,
                    scope.device_id,
                    policy.retention_preset,
                    policy.updated_at_unix_ms,
                ],
            )
            .map_err(|error| error.to_string())?;

        if plan.boundaries.is_empty() {
            transaction.commit().map_err(|error| error.to_string())?;
            return Ok(RetentionCommit {
                operation: operation.clone(),
                pruned_projection_count: 0,
                zero_reference_media_paths: Vec::new(),
            });
        }
        let cutoff = plan
            .cutoff_unix_ms
            .ok_or_else(|| "chat retention cutoff is missing".to_string())?;
        transaction
            .execute(
                "INSERT INTO chat_cleanup_journal(
                    operation_id, scope_kind, conversation_id, scope_revision,
                    state, estimated_reclaimable_bytes, physical_bytes_before,
                    physical_bytes_after, retention_preset, policy_cutoff_unix_ms,
                    last_error_code, created_at_unix_ms, updated_at_unix_ms
                 ) VALUES(?1, ?2, NULL, ?3, ?4, ?5, ?6, NULL, ?7, ?8, NULL, ?9, ?9)",
                params![
                    operation.operation_id,
                    RETENTION_SCOPE_KIND,
                    operation.scope_revision,
                    storage_operation_state_name(operation.state),
                    sql_i64(
                        operation.estimated_reclaimable_bytes,
                        "estimated retention bytes"
                    )?,
                    sql_i64(operation.physical_bytes_before, "physical bytes before")?,
                    policy.retention_preset,
                    cutoff,
                    operation.created_at_unix_ms,
                ],
            )
            .map_err(|error| error.to_string())?;

        let mut pruned_projection_count = 0_u64;
        let mut possible_media_paths = HashSet::<PathBuf>::new();
        for boundary in &plan.boundaries {
            validate_retention_boundary(&transaction, scope, boundary)?;
            for (message_id, event_id) in boundary.message_ids.iter().zip(&boundary.event_ids) {
                let eligible: i64 = transaction
                    .query_row(
                        "SELECT COUNT(*)
                         FROM messaging_message_projections message
                         JOIN messaging_authority_events authority
                           ON authority.conversation_id = message.conversation_id
                          AND authority.event_id = message.event_id
                          AND authority.event_sequence = message.event_sequence
                         WHERE message.conversation_id = ?1
                           AND message.message_id = ?2
                           AND message.event_id = ?3
                           AND message.event_sequence <= ?4
                           AND message.committed_at_unix_ms < ?5
                           AND EXISTS(
                               SELECT 1 FROM messaging_consumption_markers marker
                               WHERE marker.conversation_id = message.conversation_id
                                 AND marker.event_id = message.event_id
                           )
                           AND NOT EXISTS(
                               SELECT 1 FROM messaging_pending_messages pending
                               WHERE pending.conversation_id = message.conversation_id
                                 AND pending.message_id = message.message_id
                                 AND pending.state <> 'accepted'
                           )
                           AND NOT EXISTS(
                               SELECT 1 FROM messaging_command_attempts attempt
                               WHERE attempt.conversation_id = message.conversation_id
                                 AND attempt.message_id = message.message_id
                                 AND attempt.state NOT IN (
                                     'committed', 'failed', 'superseded'
                                 )
                           )
                           AND NOT EXISTS(
                               SELECT 1 FROM messaging_receipt_outbox receipt
                               WHERE receipt.event_id = message.event_id
                                 AND receipt.state = 'pending'
                           )
                           AND NOT EXISTS(
                               SELECT 1 FROM messaging_attachment_transfers transfer
                               WHERE transfer.conversation_id = message.conversation_id
                                 AND transfer.message_id = message.message_id
                                 AND transfer.state NOT IN (?6, ?7, ?8)
                           )",
                        params![
                            boundary.conversation_id,
                            message_id,
                            event_id,
                            boundary.pruned_through_sequence,
                            cutoff,
                            AttachmentTransferState::Complete as i32,
                            AttachmentTransferState::Cancelled as i32,
                            AttachmentTransferState::Terminal as i32,
                        ],
                        |row| row.get(0),
                    )
                    .map_err(|error| error.to_string())?;
                if eligible != 1 {
                    return Err(format!(
                        "chat retention candidate became protected: {message_id}"
                    ));
                }
                let mut paths = transaction
                    .prepare(
                        "SELECT DISTINCT local_cache_path
                         FROM messaging_attachment_projections
                         WHERE message_id = ?1
                           AND local_cache_path IS NOT NULL
                           AND local_cache_path <> ''",
                    )
                    .map_err(|error| error.to_string())?;
                for path in paths
                    .query_map(params![message_id], |row| row.get::<_, String>(0))
                    .map_err(|error| error.to_string())?
                {
                    possible_media_paths
                        .insert(PathBuf::from(path.map_err(|error| error.to_string())?));
                }
                transaction
                    .execute(
                        "DELETE FROM messaging_message_search_fts
                         WHERE conversation_id = ?1 AND message_id = ?2",
                        params![boundary.conversation_id, message_id],
                    )
                    .map_err(|error| error.to_string())?;
                transaction
                    .execute(
                        "DELETE FROM message_reactions WHERE message_id = ?1",
                        params![message_id],
                    )
                    .map_err(|error| error.to_string())?;
                transaction
                    .execute(
                        "DELETE FROM message_pins
                         WHERE conversation_id = ?1 AND message_id = ?2",
                        params![boundary.conversation_id, message_id],
                    )
                    .map_err(|error| error.to_string())?;
                transaction
                    .execute(
                        "DELETE FROM messaging_attachment_projections WHERE message_id = ?1",
                        params![message_id],
                    )
                    .map_err(|error| error.to_string())?;
                transaction
                    .execute(
                        "DELETE FROM messaging_attachment_transfers
                         WHERE conversation_id = ?1 AND message_id = ?2
                           AND state IN (?3, ?4, ?5)",
                        params![
                            boundary.conversation_id,
                            message_id,
                            AttachmentTransferState::Complete as i32,
                            AttachmentTransferState::Cancelled as i32,
                            AttachmentTransferState::Terminal as i32,
                        ],
                    )
                    .map_err(|error| error.to_string())?;
                transaction
                    .execute(
                        "DELETE FROM messaging_pending_messages
                         WHERE conversation_id = ?1 AND message_id = ?2
                           AND state = 'accepted'",
                        params![boundary.conversation_id, message_id],
                    )
                    .map_err(|error| error.to_string())?;
                let deleted = transaction
                    .execute(
                        "DELETE FROM messaging_message_projections
                         WHERE conversation_id = ?1 AND message_id = ?2 AND event_id = ?3",
                        params![boundary.conversation_id, message_id, event_id],
                    )
                    .map_err(|error| error.to_string())?;
                if deleted != 1 {
                    return Err(format!(
                        "chat retention projection delete was not exact: {message_id}"
                    ));
                }
                transaction
                    .execute(
                        "DELETE FROM messaging_message_delivery_devices
                         WHERE conversation_id = ?1 AND message_id = ?2",
                        params![boundary.conversation_id, message_id],
                    )
                    .map_err(|error| error.to_string())?;
                pruned_projection_count = pruned_projection_count.saturating_add(1);
            }
            transaction
                .execute(
                    "INSERT INTO chat_retention_floor(
                        station_peer_id, actor_ptid, device_id, conversation_id,
                        pruned_through_sequence, authority_event_hash,
                        policy_cutoff_unix_ms, reason, updated_at_unix_ms
                     ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, 'policy', ?8)
                     ON CONFLICT(station_peer_id, actor_ptid, device_id, conversation_id)
                     DO UPDATE SET
                        pruned_through_sequence=excluded.pruned_through_sequence,
                        authority_event_hash=excluded.authority_event_hash,
                        policy_cutoff_unix_ms=excluded.policy_cutoff_unix_ms,
                        reason='policy',
                        updated_at_unix_ms=excluded.updated_at_unix_ms
                     WHERE excluded.pruned_through_sequence > chat_retention_floor.pruned_through_sequence",
                    params![
                        scope.station_peer_id,
                        scope.actor_ptid,
                        scope.device_id,
                        boundary.conversation_id,
                        boundary.pruned_through_sequence,
                        boundary.authority_event_hash.as_slice(),
                        boundary.policy_cutoff_unix_ms,
                        policy.updated_at_unix_ms,
                    ],
                )
                .map_err(|error| error.to_string())?;
        }

        let mut media_items = Vec::new();
        for path in possible_media_paths {
            let path_text = path.to_string_lossy().to_string();
            let references: i64 = transaction
                .query_row(
                    "SELECT
                        (SELECT COUNT(*) FROM messaging_attachment_projections
                         WHERE local_cache_path = ?1)
                      + (SELECT COUNT(*) FROM messaging_attachment_transfers
                         WHERE source_local_ref = ?1 OR partial_local_ref = ?1)",
                    params![path_text],
                    |row| row.get(0),
                )
                .map_err(|error| error.to_string())?;
            if references != 0 {
                continue;
            }
            if let Some(item) =
                immutable_file_cleanup_item(&path).map_err(|error| error.to_string())?
            {
                transaction
                    .execute(
                        "INSERT INTO chat_cleanup_items(
                            operation_id, item_id, item_kind, target_ref,
                            expected_size_bytes, expected_digest, state,
                            last_error_code, updated_at_unix_ms
                         ) VALUES(?1, ?2, 'file', ?3, ?4, ?5, ?6, NULL, ?7)",
                        params![
                            operation.operation_id,
                            item.item_id,
                            item.target_ref,
                            sql_i64(item.expected_size_bytes, "retention media bytes")?,
                            item.expected_digest.as_slice(),
                            item.state.as_str(),
                            policy.updated_at_unix_ms,
                        ],
                    )
                    .map_err(|error| error.to_string())?;
                media_items.push(item.target_ref);
            }
        }
        let mut committed_operation = operation.clone();
        committed_operation.state = if media_items.is_empty() {
            ChatStorageOperationState::Compacting
        } else {
            ChatStorageOperationState::DeletingFiles
        };
        transaction
            .execute(
                "UPDATE chat_cleanup_journal
                 SET state = ?2, updated_at_unix_ms = ?3
                 WHERE operation_id = ?1",
                params![
                    operation.operation_id,
                    storage_operation_state_name(committed_operation.state),
                    policy.updated_at_unix_ms,
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction.commit().map_err(|error| error.to_string())?;
        Ok(RetentionCommit {
            operation: committed_operation,
            pruned_projection_count,
            zero_reference_media_paths: media_items,
        })
    }
}

fn validate_retention_scope_identity(
    connection: &Connection,
    scope: &ChatStorageScope,
) -> Result<(), String> {
    if scope.station_peer_id.trim().is_empty()
        || scope.actor_ptid.trim().is_empty()
        || scope.device_id.trim().is_empty()
    {
        return Err("chat retention scope is incomplete".to_string());
    }
    let matches: i64 = connection
        .query_row(
            "SELECT COUNT(*) FROM messaging_device_identity
             WHERE id = 1 AND ptid = ?1 AND device_id = ?2",
            params![scope.actor_ptid, scope.device_id],
            |row| row.get(0),
        )
        .map_err(|error| error.to_string())?;
    if matches != 1 {
        return Err("chat retention scope does not match the active device".to_string());
    }
    Ok(())
}

fn validate_retention_boundary(
    transaction: &Transaction<'_>,
    scope: &ChatStorageScope,
    boundary: &RetentionBoundary,
) -> Result<(), String> {
    let persisted_hash = transaction
        .query_row(
            "SELECT event_hash FROM messaging_authority_events
             WHERE conversation_id = ?1 AND event_sequence = ?2",
            params![boundary.conversation_id, boundary.pruned_through_sequence],
            |row| row.get::<_, Vec<u8>>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "chat retention boundary has no authority event".to_string())?;
    if persisted_hash != boundary.authority_event_hash {
        return Err("chat retention boundary authority hash changed".to_string());
    }
    let authority_head: i64 = transaction
        .query_row(
            "SELECT event_sequence FROM messaging_authority_heads
             WHERE conversation_id = ?1",
            params![boundary.conversation_id],
            |row| row.get(0),
        )
        .map_err(|error| error.to_string())?;
    if authority_head < boundary.pruned_through_sequence {
        return Err("chat retention boundary exceeds authority head".to_string());
    }
    let existing_sequence = transaction
        .query_row(
            "SELECT pruned_through_sequence
             FROM chat_retention_floor
             WHERE station_peer_id = ?1 AND actor_ptid = ?2
               AND device_id = ?3 AND conversation_id = ?4",
            params![
                scope.station_peer_id,
                scope.actor_ptid,
                scope.device_id,
                boundary.conversation_id,
            ],
            |row| row.get::<_, i64>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    if existing_sequence.is_some_and(|sequence| sequence >= boundary.pruned_through_sequence) {
        return Err("chat retention floor is not monotonic".to_string());
    }
    Ok(())
}

pub(super) fn load_storage_retention_policy(
    store: &MessagingStore,
    scope: &ChatStorageScope,
) -> Result<ChatStoragePolicy, String> {
    let connection = store.connection()?;
    validate_retention_scope_identity(&connection, scope)?;
    connection
        .query_row(
            "SELECT retention_preset, updated_at_unix_ms
             FROM chat_storage_policy
             WHERE id = 1 AND station_peer_id = ?1
               AND actor_ptid = ?2 AND device_id = ?3",
            params![scope.station_peer_id, scope.actor_ptid, scope.device_id],
            |row| {
                Ok(ChatStoragePolicy {
                    scope: Some(scope.clone()),
                    retention_preset: row.get(0)?,
                    updated_at_unix_ms: row.get(1)?,
                })
            },
        )
        .optional()
        .map_err(|error| error.to_string())?
        .map(Ok)
        .unwrap_or_else(|| {
            Ok(ChatStoragePolicy {
                scope: Some(scope.clone()),
                retention_preset: ChatRetentionPreset::Forever as i32,
                updated_at_unix_ms: 0,
            })
        })
}

fn sql_i64(value: u64, field: &str) -> Result<i64, String> {
    i64::try_from(value).map_err(|_| format!("{field} exceeds SQLCipher range"))
}

fn cache_cleanup_operation_from_sql(
    row: (
        String,
        String,
        String,
        i64,
        i64,
        Option<i64>,
        Option<String>,
        i64,
        i64,
    ),
) -> Result<CacheCleanupOperation, String> {
    let (operation_id, scope_revision, state, estimated, before, after, error, created, updated) =
        row;
    Ok(CacheCleanupOperation {
        operation_id,
        scope_revision,
        state: parse_storage_operation_state(&state).map_err(|error| error.to_string())?,
        estimated_reclaimable_bytes: u64::try_from(estimated)
            .map_err(|_| "estimated cache bytes are invalid".to_string())?,
        physical_bytes_before: u64::try_from(before)
            .map_err(|_| "physical bytes before are invalid".to_string())?,
        physical_bytes_after: after
            .map(|value| {
                u64::try_from(value).map_err(|_| "physical bytes after are invalid".to_string())
            })
            .transpose()?,
        last_error_code: error,
        created_at_unix_ms: created,
        updated_at_unix_ms: updated,
    })
}

fn cache_cleanup_item_from_sql(
    row: (String, String, i64, Vec<u8>, String, Option<String>),
) -> Result<CacheCleanupItem, String> {
    let (item_id, target_ref, expected_size, digest, state, last_error_code) = row;
    let expected_digest: [u8; 32] = digest
        .try_into()
        .map_err(|_| "cache cleanup item digest is invalid".to_string())?;
    Ok(CacheCleanupItem {
        item_id,
        target_ref,
        expected_size_bytes: u64::try_from(expected_size)
            .map_err(|_| "expected cache item bytes are invalid".to_string())?,
        expected_digest,
        state: CacheCleanupItemState::from_str(&state).map_err(|error| error.to_string())?,
        last_error_code,
    })
}

fn load_cache_cleanup_operation(
    connection: &Connection,
    operation_id: &str,
) -> Result<CacheCleanupOperation, String> {
    let row = connection
        .query_row(
            "SELECT operation_id, scope_revision, state,
                    estimated_reclaimable_bytes, physical_bytes_before,
                    physical_bytes_after, last_error_code,
                    created_at_unix_ms, updated_at_unix_ms
             FROM chat_cleanup_journal WHERE operation_id = ?1",
            params![operation_id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, i64>(3)?,
                    row.get::<_, i64>(4)?,
                    row.get::<_, Option<i64>>(5)?,
                    row.get::<_, Option<String>>(6)?,
                    row.get::<_, i64>(7)?,
                    row.get::<_, i64>(8)?,
                ))
            },
        )
        .map_err(|error| error.to_string())?;
    cache_cleanup_operation_from_sql(row)
}

struct RusqliteMessagingSchema<'a>(&'a Connection);

impl MessagingSchemaBackend for RusqliteMessagingSchema<'_> {
    fn execute_batch(&self, sql: &str) -> Result<(), String> {
        self.0.execute_batch(sql).map_err(|error| error.to_string())
    }

    fn table_exists(&self, table: &str) -> Result<bool, String> {
        self.0
            .query_row(
                "SELECT EXISTS(
                    SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1
                 )",
                params![table],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())
    }

    fn column_exists(&self, table: &str, column: &str) -> Result<bool, String> {
        self.0
            .prepare(&format!("PRAGMA table_info({table})"))
            .map_err(|error| error.to_string())?
            .query_map([], |row| row.get::<_, String>(1))
            .map_err(|error| error.to_string())?
            .find_map(|result| match result {
                Ok(name) if name == column => Some(Ok(true)),
                Ok(_) => None,
                Err(error) => Some(Err(error.to_string())),
            })
            .unwrap_or(Ok(false))
    }

    fn query_i64(&self, sql: &str) -> Result<i64, String> {
        self.0
            .query_row(sql, [], |row| row.get(0))
            .map_err(|error| error.to_string())
    }
}

fn migrate(connection: &Connection) -> Result<(), String> {
    ensure_messaging_schema(&RusqliteMessagingSchema(connection))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::crypto::IdentityKeyPair;
    use crate::messaging::attachment_transfer;
    use crate::messaging::private_content::test_attachment_metadata;
    use crate::model::chat::{
        AttachmentTransferErrorCode, HideMessageForActorIntent, ModerateMessageIntent,
        ReactionIntent,
    };
    use messaging_core::identity::{
        generate_device_identity_for_device_from_parts, generate_fresh_device_identity,
    };

    fn reaction_command(command_id: &str, reaction: &str) -> Vec<u8> {
        ChatCommand {
            command_id: command_id.to_string(),
            conversation_id: "conversation-1".to_string(),
            sender: Some(crate::model::chat::CryptoEndpoint {
                ptid: "ptid:alice".to_string(),
                device_id: "alice-device".to_string(),
            }),
            observed_membership_epoch: 1,
            observed_mls_epoch: 0,
            client_timestamp: Some(prost_types::Timestamp {
                seconds: 1,
                nanos: 0,
            }),
            delivery_plan_sha256: vec![7; 32],
            authority_station_peer_id: "station-local".to_string(),
            payload: Some(chat_command::Payload::Reaction(ReactionIntent {
                message_id: "message-1".to_string(),
                reaction: reaction.to_string(),
                remove: false,
            })),
        }
        .encode_to_vec()
    }

    #[test]
    fn interaction_command_identity_accepts_actor_hide_and_moderation() {
        for (interaction_kind, payload, expected) in [
            (
                "hide-for-actor",
                chat_command::Payload::HideMessageForActor(HideMessageForActorIntent {
                    message_id: "message-1".to_string(),
                }),
                InteractionCommandIdentity::HideForActor("message-1".to_string()),
            ),
            (
                "moderate",
                chat_command::Payload::ModerateMessage(ModerateMessageIntent {
                    message_id: "message-1".to_string(),
                    reason_code: "group_policy_violation".to_string(),
                }),
                InteractionCommandIdentity::Moderate {
                    message_id: "message-1".to_string(),
                    reason_code: "group_policy_violation".to_string(),
                },
            ),
        ] {
            let command = ChatCommand {
                command_id: "command-1".to_string(),
                conversation_id: "conversation-1".to_string(),
                sender: Some(crate::model::chat::CryptoEndpoint {
                    ptid: "ptid:alice".to_string(),
                    device_id: "alice-device".to_string(),
                }),
                payload: Some(payload),
                ..Default::default()
            };

            assert_eq!(
                decode_interaction_command_identity(
                    &command.encode_to_vec(),
                    "command-1",
                    "conversation-1",
                    "message-1",
                    interaction_kind,
                )
                .unwrap()
                .2,
                expected,
            );
        }
    }

    fn direct_conversation_projection() -> ConversationProjection {
        ConversationProjection {
            conversation_id: "direct-1".to_string(),
            authority_station_id: "station-local".to_string(),
            federation_id: "federation-1".to_string(),
            kind: ConversationKind::Direct as i32,
            name: String::new(),
            description: String::new(),
            avatar_object_id: String::new(),
            owner_ptid: "ptid:alice".to_string(),
            members: vec![
                ConversationMemberProjection {
                    ptid: "ptid:alice".to_string(),
                    role: MemberRole::Member as i32,
                    ..Default::default()
                },
                ConversationMemberProjection {
                    ptid: "ptid:bob".to_string(),
                    role: MemberRole::Member as i32,
                    ..Default::default()
                },
            ],
            membership_epoch: 1,
            mls_epoch: 0,
            active: true,
            updated_at_unix_ms: 100,
        }
    }

    #[test]
    fn storage_logical_usage_reads_conversation_owned_plaintext_bytes() {
        let store = MessagingStore::in_memory().unwrap();
        let connection = store.connection().unwrap();
        connection
            .execute(
                "INSERT INTO messaging_conversations(
                    conversation_id, authority_station_id, federation_id, kind,
                    name, owner_ptid, membership_epoch, mls_epoch, active,
                    updated_at_unix_ms
                 ) VALUES('conversation-1', 'station-1', 'federation-1', 2,
                    'Family', 'ptid:alice', 1, 1, 1, 100)",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO messaging_message_projections(
                    conversation_id, event_id, event_sequence, message_id,
                    sender_ptid, sender_device_id, plaintext, delivery_state,
                    committed_at_unix_ms
                 ) VALUES('conversation-1', 'event-1', 1, 'message-1',
                    'ptid:alice', 'device-1', 'hello', 'committed', 200)",
                [],
            )
            .unwrap();
        drop(connection);

        let usage = store.storage_logical_usage().unwrap();

        assert_eq!(usage.len(), 1);
        assert_eq!(usage[0].conversation_name, "Family");
        assert_eq!(usage[0].conversation_kind, 2);
        assert!(usage[0].message_bytes >= 5);
        assert_eq!(
            usage[0].reclaimable_bytes,
            usage[0].message_bytes.saturating_add(usage[0].media_bytes)
        );
        assert!(usage[0].reclaimable_bytes > 0);
        assert_eq!(usage[0].last_activity_unix_ms, 200);
    }

    #[test]
    fn conversation_clear_commits_floor_and_removes_plaintext_projection() {
        let store = MessagingStore::in_memory().unwrap();
        let scope = ChatStorageScope {
            station_peer_id: "station-five".to_string(),
            actor_ptid: "ptid:alice".to_string(),
            device_id: "alice-device".to_string(),
        };
        {
            let connection = store.connection().unwrap();
            connection
                .execute_batch(
                    "INSERT INTO messaging_device_identity(
                        id, ptid, device_id, device_signing_seed,
                        actor_identity_public_key, actor_identity_key_fingerprint,
                        device_signing_public_key, actor_cross_signature,
                        signing_key_id, profile_version
                     ) VALUES(
                        1, 'ptid:alice', 'alice-device', zeroblob(32),
                        zeroblob(32), zeroblob(32), zeroblob(32), zeroblob(64),
                        'key-1', 1
                     );
                     INSERT INTO messaging_conversations(
                        conversation_id, authority_station_id, federation_id, kind,
                        name, description, owner_ptid, membership_epoch, mls_epoch,
                        active, updated_at_unix_ms
                     ) VALUES(
                        'conversation-1', 'station-five', 'federation-1', 1,
                        'Alice', '', 'ptid:alice', 1, 0, 1, 100
                     );
                     INSERT INTO messaging_authority_events(
                        conversation_id, event_id, event_sequence, event_hash,
                        committed_at_unix_ms
                     ) VALUES
                        ('conversation-1', 'event-1', 1, zeroblob(32), 100),
                        ('conversation-1', 'event-2', 2, X'0202020202020202020202020202020202020202020202020202020202020202', 200);
                     UPDATE messaging_authority_events
                     SET event_hash = X'0101010101010101010101010101010101010101010101010101010101010101'
                     WHERE event_sequence = 1;
                     INSERT INTO messaging_authority_heads(
                        conversation_id, event_sequence, event_hash, updated_at_unix_ms
                     ) VALUES(
                        'conversation-1', 2,
                        X'0202020202020202020202020202020202020202020202020202020202020202',
                        200
                     );
                     INSERT INTO messaging_message_projections(
                        conversation_id, event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext, delivery_state,
                        committed_at_unix_ms
                     ) VALUES
                        ('conversation-1', 'event-1', 1, 'message-1',
                         'ptid:bob', 'bob-device', 'first plaintext', 'consumed', 100),
                        ('conversation-1', 'event-2', 2, 'message-2',
                         'ptid:bob', 'bob-device', 'second plaintext', 'consumed', 200);
                     INSERT INTO messaging_consumption_markers(
                        item_id, event_id, conversation_id, payload_sha256,
                        consumed_at_unix_ms
                     ) VALUES
                        ('item-1', 'event-1', 'conversation-1', zeroblob(32), 100),
                        ('item-2', 'event-2', 'conversation-1', zeroblob(32), 200);
                     INSERT INTO messaging_message_search_fts(
                        conversation_id, message_id, plaintext, attachment_filenames
                     ) VALUES
                        ('conversation-1', 'message-1', 'first plaintext', ''),
                        ('conversation-1', 'message-2', 'second plaintext', '');
                     INSERT INTO messaging_pending_messages(
                        conversation_id, conversation_kind, message_id,
                        sender_ptid, sender_device_id, plaintext, state,
                        attempt_count, next_attempt_at_unix_ms, last_error_code,
                        created_at_unix_ms
                     ) VALUES
                        ('conversation-1', 1, 'message-1',
                         'ptid:alice', 'alice-device', 'first plaintext',
                         'accepted', 1, 0, '', 100),
                        ('conversation-1', 1, 'message-2',
                         'ptid:alice', 'alice-device', 'second plaintext',
                         'accepted', 1, 0, '', 200);
                     INSERT INTO messaging_local_commands(
                        command_id, conversation_id, command_bytes, state,
                        created_at_unix_ms
                     ) VALUES
                        ('command-active', 'conversation-1', X'01', 'prepared', 100),
                        ('command-superseded', 'conversation-1', X'02', 'superseded', 200),
                        ('command-failed', 'conversation-1', X'03', 'failed', 200);
                     INSERT INTO messaging_command_attempts(
                        command_id, conversation_id, message_id,
                        delivery_plan_sha256, state, created_at_unix_ms
                     ) VALUES
                        ('command-active', 'conversation-1', 'message-1',
                         zeroblob(32), 'prepared', 100),
                        ('command-superseded', 'conversation-1', 'message-2',
                         zeroblob(32), 'superseded', 200),
                        ('command-failed', 'conversation-1', 'message-2',
                         zeroblob(32), 'failed', 200);
                     INSERT INTO messaging_receipt_outbox(
                        receipt_id, event_id, receipt_bytes, state,
                        created_at_unix_ms
                     ) VALUES
                        ('device-consumed:item-1', 'event-1', X'01', 'pending', 100),
                        ('device-consumed:item-2', 'event-2', X'02', 'rejected', 200);",
                )
                .unwrap();
        }

        assert_eq!(
            messaging_core::storage_governance::conversation_clear::clear_conversation(
                &store,
                messaging_core::storage_governance::conversation_clear::ConversationClearInput {
                    scope: scope.clone(),
                    scope_revision: "scope-pending-receipt".to_string(),
                    conversation_id: "conversation-1".to_string(),
                    physical_bytes_before: 4096,
                    now_unix_ms: 299,
                },
            )
            .unwrap_err(),
            messaging_core::storage_governance::conversation_clear::ConversationClearError::ProtectedCandidate(
                "message-1".to_string(),
            )
        );
        store
            .connection()
            .unwrap()
            .execute(
                "UPDATE messaging_receipt_outbox
                 SET state = 'submitted'
                 WHERE receipt_id = 'device-consumed:item-1'",
                [],
            )
            .unwrap();

        assert_eq!(
            messaging_core::storage_governance::conversation_clear::clear_conversation(
                &store,
                messaging_core::storage_governance::conversation_clear::ConversationClearInput {
                    scope: scope.clone(),
                    scope_revision: "scope-active-attempt".to_string(),
                    conversation_id: "conversation-1".to_string(),
                    physical_bytes_before: 4096,
                    now_unix_ms: 299,
                },
            )
            .unwrap_err(),
            messaging_core::storage_governance::conversation_clear::ConversationClearError::ProtectedCandidate(
                "message-1".to_string(),
            )
        );
        store
            .connection()
            .unwrap()
            .execute(
                "UPDATE messaging_command_attempts
                 SET state = 'committed'
                 WHERE command_id = 'command-active'",
                [],
            )
            .unwrap();

        let progress = messaging_core::storage_governance::conversation_clear::clear_conversation(
            &store,
            messaging_core::storage_governance::conversation_clear::ConversationClearInput {
                scope: scope.clone(),
                scope_revision: "scope-1".to_string(),
                conversation_id: "conversation-1".to_string(),
                physical_bytes_before: 4096,
                now_unix_ms: 300,
            },
        )
        .unwrap();

        assert_eq!(
            progress.commit.operation.state,
            ChatStorageOperationState::Compacting
        );
        assert_eq!(progress.commit.pruned_projection_count, 2);
        assert!(store
            .conversation_message_projections("conversation-1")
            .unwrap()
            .is_empty());
        assert!(store
            .search_message_projections("conversation-1", "plaintext", None, 10)
            .unwrap()
            .is_empty());
        let floor = store.load_retention_floors(&scope).unwrap();
        assert_eq!(floor.len(), 1);
        assert_eq!(floor[0].pruned_through_sequence, 2);
        assert_eq!(floor[0].authority_event_hash, [2; 32]);
    }

    #[test]
    fn conversation_clear_compaction_reclaims_desktop_database_bytes() {
        let root = std::env::temp_dir().join(format!(
            "peers-touch-desktop-conversation-clear-{}",
            ulid::Ulid::new()
        ));
        fs::create_dir_all(&root).unwrap();
        let database_path = root.join("chat.sqlite3");
        let store = MessagingStore::from_connection_with_path(
            Connection::open(&database_path).unwrap(),
            Some(database_path),
        )
        .unwrap();
        let scope = ChatStorageScope {
            station_peer_id: "station-five".to_string(),
            actor_ptid: "ptid:alice".to_string(),
            device_id: "alice-device".to_string(),
        };
        let plaintext = "d".repeat(4 * 1024 * 1024);
        {
            let connection = store.connection().unwrap();
            connection
                .execute_batch(
                    "INSERT INTO messaging_device_identity(
                        id, ptid, device_id, device_signing_seed,
                        actor_identity_public_key, actor_identity_key_fingerprint,
                        device_signing_public_key, actor_cross_signature,
                        signing_key_id, profile_version
                     ) VALUES(
                        1, 'ptid:alice', 'alice-device', zeroblob(32),
                        zeroblob(32), zeroblob(32), zeroblob(32), zeroblob(64),
                        'key-1', 1
                     );
                     INSERT INTO messaging_conversations(
                        conversation_id, authority_station_id, federation_id, kind,
                        name, description, owner_ptid, membership_epoch, mls_epoch,
                        active, updated_at_unix_ms
                     ) VALUES(
                        'conversation-1', 'station-five', 'federation-1', 1,
                        'Alice', '', 'ptid:alice', 1, 0, 1, 100
                     );
                     INSERT INTO messaging_authority_events(
                        conversation_id, event_id, event_sequence, event_hash,
                        committed_at_unix_ms
                     ) VALUES(
                        'conversation-1', 'event-1', 1,
                        X'0101010101010101010101010101010101010101010101010101010101010101',
                        100
                     );
                     INSERT INTO messaging_authority_heads(
                        conversation_id, event_sequence, event_hash, updated_at_unix_ms
                     ) VALUES(
                        'conversation-1', 1,
                        X'0101010101010101010101010101010101010101010101010101010101010101',
                        100
                     );
                     INSERT INTO messaging_consumption_markers(
                        item_id, event_id, conversation_id, payload_sha256,
                        consumed_at_unix_ms
                     ) VALUES(
                        'item-1', 'event-1', 'conversation-1', zeroblob(32), 100
                     );",
                )
                .unwrap();
            connection
                .execute(
                    "INSERT INTO messaging_message_projections(
                        conversation_id, event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext, delivery_state,
                        committed_at_unix_ms
                     ) VALUES(
                        'conversation-1', 'event-1', 1, 'message-1',
                        'ptid:bob', 'bob-device', ?1, 'consumed', 100
                     )",
                    params![&plaintext],
                )
                .unwrap();
            connection
                .execute(
                    "INSERT INTO messaging_message_search_fts(
                        conversation_id, message_id, plaintext, attachment_filenames
                     ) VALUES('conversation-1', 'message-1', ?1, '')",
                    params![&plaintext],
                )
                .unwrap();
        }
        store.storage_checkpoint().unwrap();
        let physical_bytes_before = store.storage_redaction_physical_bytes().unwrap();

        let progress = messaging_core::storage_governance::conversation_clear::clear_conversation(
            &store,
            messaging_core::storage_governance::conversation_clear::ConversationClearInput {
                scope,
                scope_revision: "scope-1".to_string(),
                conversation_id: "conversation-1".to_string(),
                physical_bytes_before,
                now_unix_ms: 300,
            },
        )
        .unwrap();
        store.storage_compact().unwrap();
        let physical_bytes_after = store.storage_redaction_physical_bytes().unwrap();
        let completed = messaging_core::storage_governance::cache::finalize_cache_cleanup(
            &store,
            &progress.commit.operation,
            physical_bytes_after,
            400,
        )
        .unwrap();

        assert_eq!(
            completed.operation.state,
            ChatStorageOperationState::Succeeded
        );
        assert!(physical_bytes_after < physical_bytes_before);
        drop(store);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn cache_cleanup_journal_round_trips_resumable_items() {
        let store = MessagingStore::in_memory().unwrap();
        let operation = CacheCleanupOperation {
            operation_id: "cache-operation-1".to_string(),
            scope_revision: "scope-1".to_string(),
            state: ChatStorageOperationState::Planned,
            estimated_reclaimable_bytes: 4096,
            physical_bytes_before: 8192,
            physical_bytes_after: None,
            last_error_code: None,
            created_at_unix_ms: 100,
            updated_at_unix_ms: 100,
        };
        let item = CacheCleanupItem {
            item_id: "cache-item-1".to_string(),
            target_ref: "/managed/cache/item".to_string(),
            expected_size_bytes: 4096,
            expected_digest: [7; 32],
            state: CacheCleanupItemState::Pending,
            last_error_code: None,
        };

        store
            .create_cache_cleanup(&operation, std::slice::from_ref(&item))
            .unwrap();
        assert_eq!(
            store.load_resumable_cache_cleanup("scope-1").unwrap(),
            Some(operation.clone())
        );
        assert_eq!(
            store.load_cache_cleanup_items("cache-operation-1").unwrap(),
            vec![item.clone()]
        );

        store
            .update_cache_cleanup_item(
                "cache-operation-1",
                "cache-item-1",
                CacheCleanupItemState::Deleted,
                None,
                200,
            )
            .unwrap();
        let completed = store
            .update_cache_cleanup_operation(
                "cache-operation-1",
                ChatStorageOperationState::Succeeded,
                Some(4096),
                None,
                200,
            )
            .unwrap();

        assert_eq!(completed.state, ChatStorageOperationState::Succeeded);
        assert_eq!(completed.physical_bytes_after, Some(4096));
        assert_eq!(
            store.load_cache_cleanup_items("cache-operation-1").unwrap()[0].state,
            CacheCleanupItemState::Deleted
        );
        assert!(store
            .load_resumable_cache_cleanup("scope-1")
            .unwrap()
            .is_none());
    }

    #[test]
    fn prekey_replenishment_preserves_existing_material_and_consumption() {
        let store = MessagingStore::in_memory().unwrap();
        let identity = IdentityKeyPair::from_seed(&[12; 32]);
        let fresh = generate_fresh_device_identity("ptid:alice", identity.seed_bytes(), 1).unwrap();
        store.install_fresh_device_identity(&fresh).unwrap();
        let device_id = fresh
            .enrollment
            .certificate
            .device
            .as_ref()
            .unwrap()
            .device_id
            .clone();
        store.complete_device_enrollment(&device_id).unwrap();
        store
            .install_fresh_prekey_bundle(7, &[7; 32], &[(1, [1; 32]), (2, [2; 32])], 100)
            .unwrap();
        store.complete_prekey_publication(7).unwrap();
        store.consume_one_time_prekey(1).unwrap();

        assert_eq!(store.next_one_time_prekey_id().unwrap(), 3);
        store
            .install_prekey_replenishment(&[(3, [3; 32]), (4, [4; 32])])
            .unwrap();
        let pending = store.pending_prekey_replenishment().unwrap().unwrap();
        assert_eq!(pending.signed_prekey_id, 7);
        assert_eq!(pending.signed_prekey_private, [7; 32]);
        assert_eq!(
            pending
                .one_time_prekeys
                .iter()
                .map(|(id, _)| *id)
                .collect::<Vec<_>>(),
            vec![3, 4]
        );
        assert_eq!(store.load_one_time_prekey(3).unwrap(), [3; 32]);
        store.consume_one_time_prekey(3).unwrap();
        store.complete_prekey_replenishment(&[3, 4]).unwrap();

        let connection = store.connection().unwrap();
        let states = [1, 2, 3, 4]
            .into_iter()
            .map(|id| {
                connection
                    .query_row(
                        "SELECT state FROM messaging_one_time_prekeys WHERE prekey_id = ?1",
                        params![id],
                        |row| row.get::<_, String>(0),
                    )
                    .unwrap()
            })
            .collect::<Vec<_>>();
        assert_eq!(
            states,
            vec!["consumed", "available", "consumed", "available"]
        );
        drop(connection);
        assert_eq!(store.next_one_time_prekey_id().unwrap(), 5);
        assert_eq!(store.load_signed_prekey(7).unwrap(), [7; 32]);
    }

    #[test]
    fn actor_identity_scope_rebind_preserves_device_and_signing_key() {
        let store = MessagingStore::in_memory().unwrap();
        let old_identity = IdentityKeyPair::from_seed(&[9; 32]);
        let installed =
            generate_fresh_device_identity("ptid:alice", old_identity.seed_bytes(), 3).unwrap();
        let device_id = installed
            .enrollment
            .certificate
            .device
            .as_ref()
            .unwrap()
            .device_id
            .clone();
        let signing_public_key = installed
            .enrollment
            .certificate
            .device_signing_public_key
            .clone();
        let signing_key_id = installed.enrollment.certificate.signing_key_id.clone();
        store.install_fresh_device_identity(&installed).unwrap();
        store.complete_device_enrollment(&device_id).unwrap();

        let signing_seed = store.device_signing_seed().unwrap().unwrap().0;
        let rebound = generate_device_identity_for_device_from_parts(
            "ptid:alice",
            &device_id,
            &[7; 32],
            3,
            Some(&signing_seed),
        )
        .unwrap();
        store
            .refresh_device_identity(&rebound, true)
            .expect("Station-anchored actor identity must rebind in place");

        let enrollment = store.device_enrollment().unwrap().unwrap();
        assert_eq!(
            enrollment.certificate.device.as_ref().unwrap().device_id,
            device_id,
        );
        assert_eq!(
            enrollment.certificate.device_signing_public_key,
            signing_public_key,
        );
        assert_eq!(enrollment.certificate.signing_key_id, signing_key_id);
        assert_eq!(
            enrollment.certificate.actor_identity_public_key,
            IdentityKeyPair::from_seed(&[7; 32])
                .verifying_key()
                .as_bytes(),
        );
        assert!(store.pending_device_enrollment().unwrap().is_some());
    }

    #[test]
    fn prekey_replenishment_fails_closed_when_local_opk_history_has_a_gap() {
        for missing_id in [2, 3] {
            let store = MessagingStore::in_memory().unwrap();
            let identity = IdentityKeyPair::from_seed(&[13; 32]);
            let fresh =
                generate_fresh_device_identity("ptid:alice", identity.seed_bytes(), 1).unwrap();
            store.install_fresh_device_identity(&fresh).unwrap();
            let device_id = fresh
                .enrollment
                .certificate
                .device
                .as_ref()
                .unwrap()
                .device_id
                .clone();
            store.complete_device_enrollment(&device_id).unwrap();
            store
                .install_fresh_prekey_bundle(
                    7,
                    &[7; 32],
                    &[(1, [1; 32]), (2, [2; 32]), (3, [3; 32])],
                    100,
                )
                .unwrap();
            store.complete_prekey_publication(7).unwrap();
            store
                .connection()
                .unwrap()
                .execute(
                    "DELETE FROM messaging_one_time_prekeys WHERE prekey_id = ?1",
                    params![missing_id],
                )
                .unwrap();

            assert_eq!(
                store.next_one_time_prekey_id().unwrap_err(),
                "messaging one-time prekey history is incomplete"
            );
        }
    }

    #[test]
    fn mls_key_package_repository_requires_enrollment_and_tracks_publication() {
        let store = MessagingStore::in_memory().unwrap();
        let packages = vec![b"package-a".to_vec(), b"package-b".to_vec()];
        let error = MlsKeyPackageRepository::install_fresh_mls_key_packages(
            &store,
            &packages,
            b"provider-pool",
            100,
        )
        .unwrap_err();
        assert_eq!(
            error,
            "messaging MLS KeyPackages require active device enrollment"
        );

        let identity = IdentityKeyPair::from_seed(&[12; 32]);
        let fresh = generate_fresh_device_identity("ptid:alice", identity.seed_bytes(), 1).unwrap();
        store.install_fresh_device_identity(&fresh).unwrap();
        let device_id = fresh
            .enrollment
            .certificate
            .device
            .as_ref()
            .unwrap()
            .device_id
            .clone();
        store.complete_device_enrollment(&device_id).unwrap();
        MlsKeyPackageRepository::install_fresh_mls_key_packages(
            &store,
            &packages,
            b"provider-pool",
            100,
        )
        .unwrap();

        let pending = MlsKeyPackageRepository::pending_mls_key_packages(&store).unwrap();
        assert_eq!(pending.len(), 2);
        MlsKeyPackageRepository::complete_mls_key_package_publication(
            &store,
            &pending[0].package_id,
        )
        .unwrap();
        assert_eq!(
            MlsKeyPackageRepository::pending_mls_key_packages(&store)
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn conversation_projection_round_trip_preserves_member_roles() {
        let store = MessagingStore::in_memory().unwrap();
        let projection = ConversationProjection {
            conversation_id: "group-role-projection".to_string(),
            authority_station_id: "station-local".to_string(),
            federation_id: "federation-1".to_string(),
            kind: 2,
            name: "Role group".to_string(),
            description: "Role-aware group".to_string(),
            avatar_object_id: "oss://chat/role-group-avatar".to_string(),
            owner_ptid: "ptid:alice".to_string(),
            members: vec![
                ConversationMemberProjection {
                    ptid: "ptid:alice".to_string(),
                    role: MemberRole::Owner as i32,
                    ..Default::default()
                },
                ConversationMemberProjection {
                    ptid: "ptid:bob".to_string(),
                    role: MemberRole::Admin as i32,
                    ..Default::default()
                },
            ],
            membership_epoch: 1,
            mls_epoch: 1,
            active: true,
            updated_at_unix_ms: 100,
        };

        assert!(store
            .bootstrap_conversation_projection(&projection)
            .unwrap());
        let persisted = &store.conversation_projections().unwrap()[0];
        assert_eq!(persisted.federation_id, projection.federation_id);
        assert_eq!(persisted.description, projection.description);
        assert_eq!(persisted.avatar_object_id, projection.avatar_object_id);
        assert_eq!(persisted.members, projection.members);
    }

    #[test]
    fn self_direct_conversation_projection_accepts_singleton_owner_member() {
        let store = MessagingStore::in_memory().unwrap();
        let projection = ConversationProjection {
            conversation_id: "direct-self-1".to_string(),
            authority_station_id: "station-local".to_string(),
            federation_id: String::new(),
            kind: ConversationKind::Direct as i32,
            name: String::new(),
            description: String::new(),
            avatar_object_id: String::new(),
            owner_ptid: "ptid:alice".to_string(),
            members: vec![ConversationMemberProjection {
                ptid: "ptid:alice".to_string(),
                role: MemberRole::Member as i32,
                ..Default::default()
            }],
            membership_epoch: 1,
            mls_epoch: 0,
            active: true,
            updated_at_unix_ms: 100,
        };

        assert!(store
            .bootstrap_conversation_projection(&projection)
            .unwrap());
        let persisted = &store.conversation_projections().unwrap()[0];
        assert_eq!(persisted.members.len(), 1);
        assert_eq!(persisted.members[0].ptid, "ptid:alice");

        // A singleton member that is not the owner must still fail closed.
        let invalid = ConversationProjection {
            conversation_id: "direct-self-bad".to_string(),
            owner_ptid: "ptid:alice".to_string(),
            members: vec![ConversationMemberProjection {
                ptid: "ptid:bob".to_string(),
                role: MemberRole::Member as i32,
                ..Default::default()
            }],
            ..projection.clone()
        };
        assert_eq!(
            store
                .bootstrap_conversation_projection(&invalid)
                .unwrap_err(),
            mark_item_rejection(
                ItemRejectionCode::PayloadInvalid,
                "messaging Direct conversation membership projection is invalid",
            )
        );
    }

    #[test]
    fn rejected_endpoint_payload_advances_lane_without_authority_chain_or_projection() {
        let store = MessagingStore::in_memory().unwrap();
        store
            .persist_claimed_item(
                "poison-item",
                "poison-event",
                "direct-self-poison",
                1,
                7,
                &[11; 32],
                b"poison-delivery",
                201,
            )
            .unwrap();
        store
            .persist_claimed_item(
                "healthy-item",
                "healthy-event",
                "direct-other",
                2,
                7,
                &[12; 32],
                b"healthy-delivery",
                202,
            )
            .unwrap();

        let first = RejectedItemReceiveCommit {
            item_id: "poison-item",
            event_id: "poison-event",
            conversation_id: "direct-self-poison",
            lane_sequence: 1,
            consumer_epoch: 7,
            payload_sha256: &[11; 32],
            reject_code: "PAYLOAD_INVALID",
            reject_detail: "messaging Direct conversation membership projection is invalid",
            receipt_id: "device-rejected:poison-item",
            receipt_bytes: b"poison-receipt",
            rejected_at_unix_ms: 201,
        };
        assert_eq!(
            store.commit_rejected_endpoint_payload(&first).unwrap(),
            ReceiveCommitResult::Committed
        );
        // Idempotent replay (crash before Station ack) short-circuits.
        assert_eq!(
            store.commit_rejected_endpoint_payload(&first).unwrap(),
            ReceiveCommitResult::AlreadyCommitted
        );

        assert_eq!(store.lane_checkpoint().unwrap(), (1, 7));
        assert!(store
            .consumption_marker_matches("poison-item", &[11; 32])
            .unwrap());
        let (code, detail, state): (String, String, String) = store
            .connection()
            .unwrap()
            .query_row(
                "SELECT reject_code, reject_detail, state
                 FROM messaging_rejected_items
                 JOIN messaging_inbox_items USING(item_id)
                 WHERE item_id = 'poison-item'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(code, "PAYLOAD_INVALID");
        assert_eq!(
            detail,
            "messaging Direct conversation membership projection is invalid"
        );
        assert_eq!(state, "rejected");
        let authority_rows: i64 = store
            .connection()
            .unwrap()
            .query_row(
                "SELECT COUNT(*) FROM messaging_authority_events WHERE conversation_id = 'direct-self-poison'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(authority_rows, 0, "rejected items never advance the authority chain");

        // The next lane item from a different conversation commits normally.
        let second = RejectedItemReceiveCommit {
            item_id: "healthy-item",
            event_id: "healthy-event",
            conversation_id: "direct-other",
            lane_sequence: 2,
            consumer_epoch: 7,
            payload_sha256: &[12; 32],
            reject_code: "INTEGRITY_FAILED",
            reject_detail: "messaging Direct ciphertext hash mismatch",
            receipt_id: "device-rejected:healthy-item",
            receipt_bytes: b"healthy-receipt",
            rejected_at_unix_ms: 202,
        };
        assert_eq!(
            store.commit_rejected_endpoint_payload(&second).unwrap(),
            ReceiveCommitResult::Committed
        );
        assert_eq!(store.lane_checkpoint().unwrap(), (2, 7));
    }

    #[test]
    fn conversation_projection_bootstrap_backfills_missing_federation_identity() {
        let store = MessagingStore::in_memory().unwrap();
        let projection = ConversationProjection {
            conversation_id: "direct-federation-backfill".to_string(),
            authority_station_id: "station-local".to_string(),
            federation_id: "federation-1".to_string(),
            kind: ConversationKind::Direct as i32,
            name: String::new(),
            description: String::new(),
            avatar_object_id: String::new(),
            owner_ptid: "ptid:alice".to_string(),
            members: vec![
                ConversationMemberProjection {
                    ptid: "ptid:alice".to_string(),
                    role: MemberRole::Member as i32,
                    ..Default::default()
                },
                ConversationMemberProjection {
                    ptid: "ptid:bob".to_string(),
                    role: MemberRole::Member as i32,
                    ..Default::default()
                },
            ],
            membership_epoch: 1,
            mls_epoch: 0,
            active: true,
            updated_at_unix_ms: 100,
        };

        assert!(store
            .bootstrap_conversation_projection(&projection)
            .unwrap());
        store
            .connection()
            .unwrap()
            .execute(
                "UPDATE messaging_conversations
                 SET federation_id = ''
                 WHERE conversation_id = ?1",
                params![projection.conversation_id],
            )
            .unwrap();

        assert!(store
            .bootstrap_conversation_projection(&projection)
            .unwrap());
        assert_eq!(
            store.conversation_projections().unwrap()[0].federation_id,
            projection.federation_id
        );
    }

    #[test]
    fn conversation_projection_bootstrap_backfills_missing_members() {
        let store = MessagingStore::in_memory().unwrap();
        let projection = ConversationProjection {
            conversation_id: "direct-member-backfill".to_string(),
            authority_station_id: "station-local".to_string(),
            federation_id: "federation-1".to_string(),
            kind: ConversationKind::Direct as i32,
            name: String::new(),
            description: String::new(),
            avatar_object_id: String::new(),
            owner_ptid: "ptid:alice".to_string(),
            members: vec![
                ConversationMemberProjection {
                    ptid: "ptid:alice".to_string(),
                    role: MemberRole::Member as i32,
                    ..Default::default()
                },
                ConversationMemberProjection {
                    ptid: "ptid:bob".to_string(),
                    role: MemberRole::Member as i32,
                    ..Default::default()
                },
            ],
            membership_epoch: 1,
            mls_epoch: 0,
            active: true,
            updated_at_unix_ms: 100,
        };

        assert!(store
            .bootstrap_conversation_projection(&projection)
            .unwrap());
        store
            .connection()
            .unwrap()
            .execute(
                "DELETE FROM messaging_conversation_members
                 WHERE conversation_id = ?1",
                params![projection.conversation_id],
            )
            .unwrap();

        assert!(store
            .bootstrap_conversation_projection(&projection)
            .unwrap());
        assert_eq!(
            store.conversation_projections().unwrap()[0].members,
            projection.members
        );
    }

    #[test]
    fn self_direct_conversation_projection_with_one_member_is_valid() {
        // Station's Saved Messages self-direct carries a single member (the
        // owner); the desktop store must accept it instead of rejecting every
        // Direct that is not a two-member peer conversation.
        let store = MessagingStore::in_memory().unwrap();
        let projection = ConversationProjection {
            conversation_id: "direct-self".to_string(),
            authority_station_id: "station-local".to_string(),
            federation_id: String::new(),
            kind: ConversationKind::Direct as i32,
            name: String::new(),
            description: String::new(),
            avatar_object_id: String::new(),
            owner_ptid: "ptid:alice".to_string(),
            members: vec![ConversationMemberProjection {
                ptid: "ptid:alice".to_string(),
                role: MemberRole::Member as i32,
                ..Default::default()
            }],
            membership_epoch: 1,
            mls_epoch: 0,
            active: true,
            updated_at_unix_ms: 100,
        };

        assert!(store
            .bootstrap_conversation_projection(&projection)
            .unwrap());
        assert_eq!(
            store.conversation_projections().unwrap()[0].members.len(),
            1
        );
    }

    #[test]
    fn self_direct_projection_rejects_sole_member_that_is_not_owner() {
        let store = MessagingStore::in_memory().unwrap();
        let projection = ConversationProjection {
            conversation_id: "direct-self-bad".to_string(),
            authority_station_id: "station-local".to_string(),
            federation_id: String::new(),
            kind: ConversationKind::Direct as i32,
            name: String::new(),
            description: String::new(),
            avatar_object_id: String::new(),
            owner_ptid: "ptid:alice".to_string(),
            members: vec![ConversationMemberProjection {
                // Sole member differs from the owner: must stay invalid.
                ptid: "ptid:bob".to_string(),
                role: MemberRole::Member as i32,
                ..Default::default()
            }],
            membership_epoch: 1,
            mls_epoch: 0,
            active: true,
            updated_at_unix_ms: 100,
        };

        assert!(store
            .bootstrap_conversation_projection(&projection)
            .is_err());
    }

    #[test]
    fn direct_authority_checkpoint_is_atomic_idempotent_and_projection_bound() {
        let store = MessagingStore::in_memory().unwrap();
        let projection = direct_conversation_projection();
        store
            .bootstrap_conversation_projection(&projection)
            .unwrap();
        let checkpoint = DirectAuthorityCheckpoint {
            projection: &projection,
            event_sequence: 2,
            event_hash: &[7; 32],
            observed_at_unix_ms: 101,
        };

        assert!(store.bootstrap_direct_authority_head(&checkpoint).unwrap());
        assert_eq!(
            store.authority_head(&projection.conversation_id).unwrap(),
            (2, vec![7; 32])
        );
        assert_eq!(store.lane_checkpoint().unwrap(), (0, 0));
        assert!(store
            .conversation_message_projections(&projection.conversation_id)
            .unwrap()
            .is_empty());
        let connection = store.connection().unwrap();
        for table in [
            "messaging_consumption_markers",
            "messaging_local_commands",
            "direct_sessions",
        ] {
            let count: i64 = connection
                .query_row(
                    &format!("SELECT COUNT(*) FROM {table} WHERE conversation_id = ?1"),
                    params![projection.conversation_id],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(count, 0, "{table} must remain empty");
        }
        drop(connection);
        assert!(store.next_delivery_receipt().unwrap().is_none());
        assert!(!store.bootstrap_direct_authority_head(&checkpoint).unwrap());

        let mut mismatched = projection;
        mismatched.federation_id = "federation-other".to_string();
        assert_eq!(
            store
                .bootstrap_direct_authority_head(&DirectAuthorityCheckpoint {
                    projection: &mismatched,
                    event_sequence: 2,
                    event_hash: &[7; 32],
                    observed_at_unix_ms: 102,
                })
                .unwrap_err(),
            "messaging Direct authority checkpoint projection mismatch"
        );
    }

    #[test]
    fn direct_authority_checkpoint_rejects_conflict_and_committed_state() {
        let projection = direct_conversation_projection();
        let conflicting = MessagingStore::in_memory().unwrap();
        conflicting
            .bootstrap_conversation_projection(&projection)
            .unwrap();
        conflicting
            .install_test_authority_head(&projection.conversation_id, 1, &[8; 32])
            .unwrap();
        assert_eq!(
            conflicting
                .bootstrap_direct_authority_head(&DirectAuthorityCheckpoint {
                    projection: &projection,
                    event_sequence: 1,
                    event_hash: &[7; 32],
                    observed_at_unix_ms: 101,
                })
                .unwrap_err(),
            "messaging Direct authority checkpoint conflicts with local head"
        );

        let committed = MessagingStore::in_memory().unwrap();
        committed
            .bootstrap_conversation_projection(&projection)
            .unwrap();
        committed
            .connection()
            .unwrap()
            .execute(
                "INSERT INTO messaging_local_commands(
                    command_id, conversation_id, command_bytes, state, created_at_unix_ms
                 ) VALUES ('command-1', ?1, X'01', 'pending', 100)",
                params![projection.conversation_id],
            )
            .unwrap();
        assert_eq!(
            committed
                .bootstrap_direct_authority_head(&DirectAuthorityCheckpoint {
                    projection: &projection,
                    event_sequence: 1,
                    event_hash: &[7; 32],
                    observed_at_unix_ms: 101,
                })
                .unwrap_err(),
            "messaging Direct authority checkpoint requires empty committed state"
        );
    }

    #[test]
    fn command_status_projects_terminal_outbox_state() {
        let store = MessagingStore::in_memory().unwrap();
        let connection = store.connection().unwrap();
        connection
            .execute(
                "INSERT INTO messaging_local_commands(
                    command_id, conversation_id, command_bytes, state, created_at_unix_ms
                 ) VALUES ('group-command', 'group-1', X'01', 'failed', 100)",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO messaging_command_outbox(
                    command_id, conversation_id, command_bytes, state,
                    attempt_count, next_attempt_at_unix_ms, last_error_code,
                    created_at_unix_ms
                 ) VALUES ('group-command', 'group-1', X'01', 'failed', 1, 0,
                           'authority_rejected', 100)",
                [],
            )
            .unwrap();
        drop(connection);

        let status = store.command_status("group-command").unwrap().unwrap();
        assert_eq!(status.conversation_id, "group-1");
        assert_eq!(status.state, "failed");
        assert_eq!(status.last_error_code, "authority_rejected");
    }

    #[test]
    fn mls_transition_repository_persists_pending_state_and_command_atomically() {
        let store = MessagingStore::in_memory().unwrap();
        store
            .create_membership_intent(&PendingMembershipIntent {
                intent_id: "intent-1".to_string(),
                conversation_id: "group-1".to_string(),
                action: 1,
                target_ptid: "ptid:bob".to_string(),
                target_device_id: String::new(),
                role: "member".to_string(),
                created_at_unix_ms: 100,
            })
            .unwrap();

        MlsTransitionRepository::persist_mls_transition(
            &store,
            &MlsTransitionSendCommit {
                logical_intent_id: Some("intent-1"),
                command_id: "command-1",
                conversation_id: "group-1",
                transition_id: "transition-1",
                delivery_plan_sha256: &[7; 32],
                command_bytes: b"command",
                pending_transition_state: b"pending-state",
                created_at_unix_ms: 100,
            },
        )
        .unwrap();

        assert!(store.pending_membership_intents().unwrap().is_empty());
        assert_eq!(
            store.next_command(100).unwrap().unwrap().command_bytes,
            b"command"
        );
        let pending = store.pending_mls_transition("group-1").unwrap().unwrap();
        assert_eq!(pending.transition_id, "transition-1");
        assert_eq!(pending.command_id, "command-1");
        assert_eq!(pending.state, b"pending-state");
    }

    #[test]
    fn mls_sender_genesis_atomically_commits_projection_session_and_marker() {
        let store = MessagingStore::in_memory().unwrap();
        MlsTransitionRepository::persist_mls_transition(
            &store,
            &MlsTransitionSendCommit {
                logical_intent_id: None,
                command_id: "genesis-command",
                conversation_id: "group-genesis",
                transition_id: "genesis-transition",
                delivery_plan_sha256: &[7; 32],
                command_bytes: b"genesis-command-bytes",
                pending_transition_state: b"pending-genesis-state",
                created_at_unix_ms: 100,
            },
        )
        .unwrap();
        store
            .persist_claimed_item(
                "genesis-item",
                "genesis-event",
                "group-genesis",
                1,
                1,
                &[8; 32],
                b"genesis-delivery",
                101,
            )
            .unwrap();
        let projection = ConversationProjection {
            conversation_id: "group-genesis".to_string(),
            authority_station_id: "station-authority".to_string(),
            federation_id: "federation-1".to_string(),
            kind: ConversationKind::Group as i32,
            name: "Genesis group".to_string(),
            description: String::new(),
            avatar_object_id: String::new(),
            owner_ptid: "ptid:alice".to_string(),
            members: vec![
                ConversationMemberProjection {
                    ptid: "ptid:alice".to_string(),
                    role: MemberRole::Owner as i32,
                    ..Default::default()
                },
                ConversationMemberProjection {
                    ptid: "ptid:bob".to_string(),
                    role: MemberRole::Member as i32,
                    ..Default::default()
                },
            ],
            membership_epoch: 1,
            mls_epoch: 1,
            active: true,
            updated_at_unix_ms: 101,
        };
        let commit = MlsSenderTransitionReceiveCommit {
            item_id: "genesis-item",
            event_id: "genesis-event",
            conversation_id: "group-genesis",
            command_id: "genesis-command",
            transition_id: "genesis-transition",
            event_sequence: 1,
            lane_sequence: 1,
            consumer_epoch: 1,
            payload_sha256: &[8; 32],
            event_hash: &[9; 32],
            previous_event_hash: &[],
            session_state: b"committed-genesis-state",
            membership_epoch: 1,
            mls_epoch: 1,
            authority_projection: &projection,
            receipt_id: "genesis-receipt",
            receipt_bytes: b"genesis-receipt-bytes",
            consumed_at_unix_ms: 101,
        };

        assert_eq!(
            store.commit_mls_sender_transition(&commit).unwrap(),
            ReceiveCommitResult::Committed
        );
        assert_eq!(
            store.commit_mls_sender_transition(&commit).unwrap(),
            ReceiveCommitResult::AlreadyCommitted
        );
        assert_eq!(
            store.load_mls_session_state("group-genesis").unwrap(),
            Some(b"committed-genesis-state".to_vec())
        );
        assert!(store
            .pending_mls_transition("group-genesis")
            .unwrap()
            .is_none());
        assert_eq!(store.conversation_projections().unwrap(), vec![projection]);
        assert_eq!(store.lane_checkpoint().unwrap(), (1, 1));
        assert!(store
            .consumption_marker_matches("genesis-item", &[8; 32])
            .unwrap());
        assert!(store.next_command(101).unwrap().is_none());
    }

    #[test]
    fn mls_sender_membership_commit_atomically_replaces_authority_members() {
        let store = MessagingStore::in_memory().unwrap();
        let initial = ConversationProjection {
            conversation_id: "group-membership".to_string(),
            authority_station_id: "station-authority".to_string(),
            federation_id: "federation-1".to_string(),
            kind: ConversationKind::Group as i32,
            name: "Membership group".to_string(),
            description: String::new(),
            avatar_object_id: String::new(),
            owner_ptid: "ptid:alice".to_string(),
            members: vec![
                ConversationMemberProjection {
                    ptid: "ptid:alice".to_string(),
                    role: MemberRole::Owner as i32,
                    ..Default::default()
                },
                ConversationMemberProjection {
                    ptid: "ptid:bob".to_string(),
                    role: MemberRole::Member as i32,
                    ..Default::default()
                },
                ConversationMemberProjection {
                    ptid: "ptid:charlie".to_string(),
                    role: MemberRole::Member as i32,
                    ..Default::default()
                },
            ],
            membership_epoch: 1,
            mls_epoch: 1,
            active: true,
            updated_at_unix_ms: 100,
        };
        store.bootstrap_conversation_projection(&initial).unwrap();
        store
            .install_test_authority_head(&initial.conversation_id, 1, &[7; 32])
            .unwrap();
        MlsTransitionRepository::persist_mls_transition(
            &store,
            &MlsTransitionSendCommit {
                logical_intent_id: None,
                command_id: "membership-command",
                conversation_id: &initial.conversation_id,
                transition_id: "membership-transition",
                delivery_plan_sha256: &[6; 32],
                command_bytes: b"membership-command-bytes",
                pending_transition_state: b"pending-membership-state",
                created_at_unix_ms: 101,
            },
        )
        .unwrap();
        store
            .persist_claimed_item(
                "membership-item",
                "membership-event",
                &initial.conversation_id,
                1,
                1,
                &[8; 32],
                b"membership-delivery",
                102,
            )
            .unwrap();
        let authority_projection = ConversationProjection {
            members: initial.members[..2].to_vec(),
            membership_epoch: 2,
            mls_epoch: 2,
            updated_at_unix_ms: 102,
            ..initial.clone()
        };
        let commit = MlsSenderTransitionReceiveCommit {
            item_id: "membership-item",
            event_id: "membership-event",
            conversation_id: &initial.conversation_id,
            command_id: "membership-command",
            transition_id: "membership-transition",
            event_sequence: 2,
            lane_sequence: 1,
            consumer_epoch: 1,
            payload_sha256: &[8; 32],
            event_hash: &[9; 32],
            previous_event_hash: &[7; 32],
            session_state: b"committed-membership-state",
            membership_epoch: 2,
            mls_epoch: 2,
            authority_projection: &authority_projection,
            receipt_id: "membership-receipt",
            receipt_bytes: b"membership-receipt-bytes",
            consumed_at_unix_ms: 102,
        };

        assert_eq!(
            store.commit_mls_sender_transition(&commit).unwrap(),
            ReceiveCommitResult::Committed
        );
        assert_eq!(
            store.commit_mls_sender_transition(&commit).unwrap(),
            ReceiveCommitResult::AlreadyCommitted
        );
        assert_eq!(
            store.conversation_projections().unwrap(),
            vec![authority_projection]
        );
    }

    #[test]
    fn mls_recipient_membership_commit_atomically_replaces_authority_members() {
        let store = MessagingStore::in_memory().unwrap();
        let initial = ConversationProjection {
            conversation_id: "group-recipient-membership".to_string(),
            authority_station_id: "station-authority".to_string(),
            federation_id: "federation-1".to_string(),
            kind: ConversationKind::Group as i32,
            name: "Recipient membership group".to_string(),
            description: String::new(),
            avatar_object_id: String::new(),
            owner_ptid: "ptid:alice".to_string(),
            members: vec![
                ConversationMemberProjection {
                    ptid: "ptid:alice".to_string(),
                    role: MemberRole::Owner as i32,
                    ..Default::default()
                },
                ConversationMemberProjection {
                    ptid: "ptid:bob".to_string(),
                    role: MemberRole::Member as i32,
                    ..Default::default()
                },
                ConversationMemberProjection {
                    ptid: "ptid:charlie".to_string(),
                    role: MemberRole::Member as i32,
                    ..Default::default()
                },
            ],
            membership_epoch: 1,
            mls_epoch: 1,
            active: true,
            updated_at_unix_ms: 100,
        };
        store.bootstrap_conversation_projection(&initial).unwrap();
        store
            .install_test_authority_head(&initial.conversation_id, 1, &[7; 32])
            .unwrap();
        store
            .persist_claimed_item(
                "recipient-membership-item",
                "recipient-membership-event",
                &initial.conversation_id,
                1,
                1,
                &[8; 32],
                b"recipient-membership-delivery",
                102,
            )
            .unwrap();
        let authority_projection = ConversationProjection {
            members: initial.members[..2].to_vec(),
            membership_epoch: 2,
            mls_epoch: 2,
            updated_at_unix_ms: 102,
            ..initial.clone()
        };
        let commit = MlsTransitionReceiveCommit {
            item_id: "recipient-membership-item",
            event_id: "recipient-membership-event",
            conversation_id: &initial.conversation_id,
            event_sequence: 2,
            lane_sequence: 1,
            consumer_epoch: 1,
            payload_sha256: &[8; 32],
            event_hash: &[9; 32],
            previous_event_hash: &[7; 32],
            transition_id: "recipient-membership-transition",
            transition_kind: 1,
            session_state: b"recipient-membership-state",
            provider_pool_state: None,
            from_membership_epoch: 1,
            to_membership_epoch: 2,
            from_mls_epoch: 1,
            to_mls_epoch: 2,
            authority_projection: &authority_projection,
            allow_join_checkpoint: false,
            receipt_id: "recipient-membership-receipt",
            receipt_bytes: b"recipient-membership-receipt-bytes",
            consumed_at_unix_ms: 102,
        };

        assert_eq!(
            store.commit_mls_transition(&commit).unwrap(),
            ReceiveCommitResult::Committed
        );
        assert_eq!(
            store.commit_mls_transition(&commit).unwrap(),
            ReceiveCommitResult::AlreadyCommitted
        );
        assert_eq!(
            store.conversation_projections().unwrap(),
            vec![authority_projection]
        );
    }

    #[test]
    fn terminal_membership_failure_removes_durable_pending_transition() {
        let store = MessagingStore::in_memory().unwrap();
        store
            .create_membership_intent(&PendingMembershipIntent {
                intent_id: "intent-1".to_string(),
                conversation_id: "group-1".to_string(),
                action: 1,
                target_ptid: "ptid:bob".to_string(),
                target_device_id: String::new(),
                role: "member".to_string(),
                created_at_unix_ms: 100,
            })
            .unwrap();
        MlsTransitionRepository::persist_mls_transition(
            &store,
            &MlsTransitionSendCommit {
                logical_intent_id: Some("intent-1"),
                command_id: "command-1",
                conversation_id: "group-1",
                transition_id: "transition-1",
                delivery_plan_sha256: &[7; 32],
                command_bytes: b"command",
                pending_transition_state: b"pending-state",
                created_at_unix_ms: 100,
            },
        )
        .unwrap();

        store
            .mark_command_failed("command-1", b"command", 0, "authority_rejected")
            .unwrap();

        assert!(store.pending_mls_transition("group-1").unwrap().is_none());
        let connection = store.connection().unwrap();
        let intent_state: String = connection
            .query_row(
                "SELECT state FROM messaging_membership_intents
                 WHERE intent_id = 'intent-1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(intent_state, "failed");
    }

    #[test]
    fn stale_genesis_removes_durable_pending_transition_without_logical_intent() {
        let store = MessagingStore::in_memory().unwrap();
        MlsTransitionRepository::persist_mls_transition(
            &store,
            &MlsTransitionSendCommit {
                logical_intent_id: None,
                command_id: "genesis-command",
                conversation_id: "group-1",
                transition_id: "genesis-transition",
                delivery_plan_sha256: &[7; 32],
                command_bytes: b"genesis-command-bytes",
                pending_transition_state: b"pending-genesis-state",
                created_at_unix_ms: 100,
            },
        )
        .unwrap();

        store
            .mark_command_superseded("genesis-command", b"genesis-command-bytes", 0)
            .unwrap();

        assert!(store.pending_mls_transition("group-1").unwrap().is_none());
    }

    fn attachment_transfer() -> AttachmentTransferRecord {
        AttachmentTransferRecord {
            attachment_id: "attachment-1".to_string(),
            conversation_id: "conversation-1".to_string(),
            message_id: "message-1".to_string(),
            authority_station_id: "station-authority".to_string(),
            direction: 1,
            state: 1,
            upload_id: String::new(),
            generation: 0,
            descriptor_sha256: vec![1; 32],
            completed_chunk_bitmap: vec![0],
            source_local_ref: "source-ref".to_string(),
            partial_local_ref: String::new(),
            object_key: vec![2; 32],
            base_nonce: vec![0; 12],
            plaintext_size: 17,
            chunk_size: 16,
            attempt_count: 0,
            next_attempt_at_unix_ms: 10,
            last_error_code: 0,
            updated_at_unix_ms: 10,
        }
    }

    fn completed_chunk_bitmap(chunk_count: u32) -> Vec<u8> {
        let mut bitmap = vec![u8::MAX; chunk_count.div_ceil(8) as usize];
        if chunk_count % 8 != 0 {
            *bitmap.last_mut().unwrap() = (1_u8 << (chunk_count % 8)) - 1;
        }
        bitmap
    }

    fn direct_session(receive_counter: u32) -> DirectSession {
        let session_id = "session-1".to_string();
        DirectSession {
            session_id: session_id.clone(),
            key: DirectSessionKey::new(
                "conversation-1",
                CryptoEndpoint::new("ptid:alice", "alice-device").unwrap(),
                CryptoEndpoint::new("ptid:bob", "bob-device").unwrap(),
                1,
            )
            .unwrap(),
            protocol_version: 1,
            established: true,
            peer_identity_key: [1; 32],
            ratchet: DrSessionState {
                session_id,
                root_key: [2; 32],
                self_priv: [3; 32],
                self_pub: [4; 32],
                peer_pub: Some([5; 32]),
                send_chain_key: Some([6; 32]),
                recv_chain_key: Some([7; 32]),
                n_send: 2,
                n_recv: receive_counter,
                n_prev: 1,
            },
            updated_at_unix_ms: 100,
        }
    }

    fn persist_direct_command(
        store: &MessagingStore,
        command_id: &str,
        command_bytes: &[u8],
        created_at_unix_ms: i64,
    ) -> Result<(), String> {
        let private_content =
            crate::messaging::encode_message_private_content("sender plaintext", &[])?;
        store.persist_direct_send(&DirectSendCommit {
            command_bytes,
            expected_authority_sequence: 0,
            expected_authority_hash: &[],
            advanced_sessions: &[direct_session(0)],
            session_inits: &[],
            projection: PendingSenderProjection {
                command_id,
                conversation_id: "conversation-1",
                conversation_kind: 1,
                message_id: command_id,
                sender_ptid: "ptid:alice",
                sender_device_id: "alice-device",
                plaintext: "sender plaintext",
                reply_to_message_id: "",
                thread_root_message_id: "",
                attachments: &[],
                private_content: &private_content,
                delivery_plan_sha256: &[1; 32],
                created_at_unix_ms,
                required_device_count: 0,
            },
        })
    }

    fn projection() -> MessageProjection {
        MessageProjection {
            conversation_id: "conversation-1".to_string(),
            event_id: "event-1".to_string(),
            event_sequence: 1,
            message_id: "message-1".to_string(),
            sender_ptid: "ptid:bob".to_string(),
            sender_device_id: "bob-device".to_string(),
            plaintext: "exact plaintext".to_string(),
            attachments: Vec::new(),
            committed_at_unix_ms: 100,
            reply_to_message_id: None,
            thread_root_message_id: None,
            edited_text: None,
            edited_at_unix_ms: None,
            retracted: false,
            mentions: Default::default(),
        }
    }

    fn recovery_archive() -> MessagingRecoveryArchive {
        MessagingRecoveryArchive {
            ptid: "ptid:alice".to_string(),
            actor_identity_seed: [42; 32],
            actor_profile_version: 3,
            conversations: vec![RecoveryConversationProjection {
                conversation_id: "restored-conversation".to_string(),
                authority_station_id: "station-local".to_string(),
                federation_id: "federation-1".to_string(),
                scope_kind: messaging_core::proto::chat::ConversationScopeKind::Federation
                    as i32,
                kind: 1,
                name: String::new(),
                description: "Restored description".to_string(),
                avatar_object_id: "oss://chat/restored-avatar".to_string(),
                owner_ptid: "ptid:alice".to_string(),
                member_ptids: vec!["ptid:alice".to_string(), "ptid:bob".to_string()],
                member_roles: BTreeMap::from([
                    ("ptid:alice".to_string(), MemberRole::Owner as i32),
                    ("ptid:bob".to_string(), MemberRole::Member as i32),
                ]),
                membership_epoch: 1,
                mls_epoch: 0,
                active: true,
                updated_at_unix_ms: 77,
            }],
            messages: vec![
                RecoveryMessageProjection {
                    conversation_id: "restored-conversation".to_string(),
                    event_id: "restored-event".to_string(),
                    event_sequence: 7,
                    authority_event_hash: vec![7; 32],
                    message_id: "restored-message".to_string(),
                    sender_ptid: "ptid:bob".to_string(),
                    sender_device_id: "bob-device".to_string(),
                    plaintext: "restored plaintext".to_string(),
                    retracted: false,
                    committed_at_unix_ms: 77,
                },
                RecoveryMessageProjection {
                    conversation_id: "restored-conversation".to_string(),
                    event_id: "redacted-message-event".to_string(),
                    event_sequence: 8,
                    authority_event_hash: vec![8; 32],
                    message_id: "redacted-message".to_string(),
                    sender_ptid: "ptid:alice".to_string(),
                    sender_device_id: "alice-device".to_string(),
                    plaintext: String::new(),
                    retracted: true,
                    committed_at_unix_ms: 78,
                },
            ],
            retention_floors: vec![RecoveryRetentionFloor {
                station_peer_id: "station-local".to_string(),
                conversation_id: "restored-conversation".to_string(),
                pruned_through_sequence: 6,
                authority_event_hash: vec![6; 32],
                policy_cutoff_unix_ms: Some(60),
                reason: "policy".to_string(),
                updated_at_unix_ms: 70,
            }],
            authority_heads: vec![RecoveryAuthorityHead {
                conversation_id: "restored-conversation".to_string(),
                event_sequence: 9,
                event_hash: vec![9; 32],
                updated_at_unix_ms: 79,
            }],
            redaction_tombstones: vec![RecoveryMessageRedactionTombstone {
                conversation_id: "restored-conversation".to_string(),
                message_id: "redacted-message".to_string(),
                kind: "retracted".to_string(),
                authority_sequence: 9,
                authority_event_hash: vec![9; 32],
                applied_at_unix_ms: 79,
            }],
            attachments: vec![RecoveryAttachmentMetadata {
                message_id: "restored-message".to_string(),
                attachment_id: "attachment-1".to_string(),
                metadata: test_attachment_metadata("attachment-1").encode_to_vec(),
            }],
            trust: vec![RecoveryTrustRecord {
                peer_ptid: "ptid:bob".to_string(),
                fingerprint: "abcd".to_string(),
                verified_at_unix_ms: 78,
            }],
        }
    }

    #[test]
    fn command_and_outbox_are_one_transaction() {
        let store = MessagingStore::in_memory().unwrap();
        persist_direct_command(&store, "command-1", b"exact bytes", 10).unwrap();
        let next = store.next_command(10).unwrap().unwrap();
        assert_eq!(next.command_id, "command-1");
        assert_eq!(next.command_bytes, b"exact bytes");

        assert!(persist_direct_command(&store, "command-1", b"different", 11).is_err());
        let next = store.next_command(11).unwrap().unwrap();
        assert_eq!(next.command_bytes, b"exact bytes");
        let connection = store.connection().unwrap();
        for table in [
            "direct_sessions",
            "messaging_local_commands",
            "messaging_command_outbox",
            "messaging_pending_messages",
            "messaging_command_attempts",
        ] {
            let count: i64 = connection
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                    row.get(0)
                })
                .unwrap();
            assert_eq!(count, 1, "table {table}");
        }
    }

    #[test]
    fn conversation_message_page_and_summary_are_durable_and_actor_scoped() {
        let store = MessagingStore::in_memory().unwrap();
        let connection = store.connection().unwrap();
        for (sequence, sender_ptid, hidden_for_actor) in
            [(1, "ptid:bob", 0), (2, "ptid:bob", 1), (3, "ptid:alice", 0)]
        {
            connection
                .execute(
                    "INSERT INTO messaging_message_projections(
                        conversation_id, event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext, delivery_state,
                        committed_at_unix_ms, retracted, hidden_for_actor
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'committed', ?8, 0, ?9)",
                    params![
                        "conversation-1",
                        format!("event-{sequence}"),
                        sequence,
                        format!("message-{sequence}"),
                        sender_ptid,
                        format!("device-{sequence}"),
                        format!("message body {sequence}"),
                        sequence * 100,
                        hidden_for_actor,
                    ],
                )
                .unwrap();
        }
        connection
            .execute(
                "INSERT INTO read_cursors(
                    conversation_id, actor_ptid, last_read_sequence, updated_at_unix_ms
                 ) VALUES (?1, ?2, 1, 100)",
                params!["conversation-1", "ptid:alice"],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO messaging_pending_messages(
                    conversation_id, conversation_kind, message_id, sender_ptid,
                    sender_device_id, plaintext, state, attempt_count,
                    next_attempt_at_unix_ms, last_error_code, created_at_unix_ms
                 ) VALUES (?1, 1, ?2, ?3, ?4, ?5, 'failed', 1, 0, 'rejected', 400)",
                params![
                    "conversation-1",
                    "message-pending",
                    "ptid:alice",
                    "alice-device",
                    "pending body",
                ],
            )
            .unwrap();
        drop(connection);

        let newest = store
            .conversation_message_page("conversation-1", None, 2)
            .unwrap();
        assert_eq!(
            newest
                .messages
                .iter()
                .map(|message| message.message_id.as_str())
                .collect::<Vec<_>>(),
            vec!["message-1", "message-3", "message-pending"]
        );
        assert!(!newest.has_more);
        assert_eq!(newest.next_before_sequence, None);

        let older = store
            .conversation_message_page("conversation-1", Some(2), 2)
            .unwrap();
        assert_eq!(older.messages.len(), 1);
        assert_eq!(older.messages[0].message_id, "message-1");
        assert!(!older.has_more);
        assert_eq!(older.next_before_sequence, None);

        let summary = store
            .conversation_summary_projection("conversation-1", "ptid:alice")
            .unwrap();
        assert_eq!(summary.unread_count, 0);
        assert_eq!(
            summary.latest_message.unwrap().message_id,
            "message-pending"
        );
    }

    #[test]
    fn search_message_anchor_preserves_loaded_thread_metadata_and_scope() {
        let store = MessagingStore::in_memory().unwrap();
        let connection = store.connection().unwrap();
        connection.execute_batch(
            "INSERT INTO messaging_conversations(
                conversation_id, authority_station_id, federation_id, kind, name,
                owner_ptid, membership_epoch, mls_epoch, active, updated_at_unix_ms
             ) VALUES ('conversation-1', 'station', '', 1, 'Direct', 'ptid:alice', 1, 0, 1, 100);
             INSERT INTO messaging_conversation_members(conversation_id, ptid, role, active)
             VALUES ('conversation-1', 'ptid:alice', 1, 1);
             INSERT INTO read_cursors(conversation_id, actor_ptid, last_read_sequence, updated_at_unix_ms)
             VALUES ('conversation-1', 'ptid:alice', 2, 200);"
        ).unwrap();
        for (id, sequence, root) in [("root", 1, None), ("reply", 2, Some("root"))] {
            connection.execute(
                "INSERT INTO messaging_message_projections(
                    conversation_id, event_id, event_sequence, message_id, sender_ptid,
                    sender_device_id, plaintext, delivery_state, committed_at_unix_ms,
                    reply_to_message_id, thread_root_message_id, mentions_json
                 ) VALUES ('conversation-1', ?1, ?2, ?1, 'ptid:bob', 'bob-device', ?1,
                           'delivered', 12345, ?3, ?3, '{\"all\":true,\"m\":[]}')",
                params![id, sequence, root],
            ).unwrap();
            connection.execute(
                "INSERT INTO message_pins(conversation_id, message_id, actor_ptid, pinned_at_unix_ms)
                 VALUES ('conversation-1', ?1, 'ptid:alice', 150)",
                params![id],
            ).unwrap();
            connection.execute(
                "INSERT INTO messaging_local_commands(command_id, conversation_id, command_bytes,
                    state, created_at_unix_ms) VALUES (?1, 'conversation-1', X'01', 'committed', 100)",
                params![id],
            ).unwrap();
            connection.execute(
                "INSERT INTO messaging_command_attempts(command_id, conversation_id, message_id,
                    delivery_plan_sha256, required_device_count, state, created_at_unix_ms)
                 VALUES (?1, 'conversation-1', ?1,
                    X'0000000000000000000000000000000000000000000000000000000000000000',
                    2, 'committed', 100)",
                params![id],
            ).unwrap();
            connection.execute(
                "INSERT INTO messaging_message_delivery_devices(conversation_id, message_id,
                    consumer_ptid, consumer_device_id, delivered_at_unix_ms)
                 VALUES ('conversation-1', ?1, 'ptid:alice', 'alice-device', 200)",
                params![id],
            ).unwrap();
        }
        drop(connection);

        let thread = store.thread_message_projections("conversation-1", "root").unwrap();
        for id in ["root", "reply"] {
            let loaded = thread.iter().find(|message| message.message_id == id).unwrap();
            assert_eq!(loaded.read_by_ptids, vec!["ptid:alice"]);
            assert_eq!(loaded.pinned_by_ptid.as_deref(), Some("ptid:alice"));
            assert_eq!((loaded.required_device_count, loaded.delivered_device_count), (2, 1));
            let anchor = store.message_anchor("conversation-1", id, "ptid:alice").unwrap().unwrap();
            assert_eq!(&anchor, loaded, "Search anchor must retain the complete loaded {id}");
            assert!(store.message_anchor("conversation-1", id, "ptid:outsider").unwrap().is_none());
        }
        let page = store.conversation_message_page("conversation-1", None, 50).unwrap();
        assert_eq!(page.messages, vec![thread[0].clone()]);
        for flag in ["hidden_for_actor", "moderated", "retracted"] {
            let connection = store.connection().unwrap();
            connection.execute_batch(
                "UPDATE messaging_message_projections
                 SET hidden_for_actor = 0, moderated = 0, retracted = 0;"
            ).unwrap();
            connection.execute(
                &format!("UPDATE messaging_message_projections SET {flag} = 1 WHERE message_id = 'reply'"),
                [],
            ).unwrap();
            drop(connection);
            assert!(store.message_anchor("conversation-1", "reply", "ptid:alice").unwrap().is_none());
        }
    }

    #[test]
    fn delivery_device_receipts_project_required_and_delivered_counts() {
        let store = MessagingStore::in_memory().unwrap();
        let connection = store.connection().unwrap();
        // Committed own message; authority accepted, no receipt yet.
        connection
            .execute(
                "INSERT INTO messaging_message_projections(
                    conversation_id, event_id, event_sequence, message_id,
                    sender_ptid, sender_device_id, plaintext, delivery_state,
                    committed_at_unix_ms, retracted
                 ) VALUES ('conversation-1', 'event-1', 1, 'message-1',
                           'ptid:alice', 'alice-device', 'body', 'accepted',
                           500, 0)",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO messaging_local_commands(
                    command_id, conversation_id, command_bytes, state, created_at_unix_ms
                 ) VALUES ('command-1', 'conversation-1', X'01', 'committed', 100)",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO messaging_command_attempts(
                    command_id, conversation_id, message_id, delivery_plan_sha256,
                    required_device_count, state, created_at_unix_ms
                 ) VALUES ('command-1', 'conversation-1', 'message-1',
                           X'0000000000000000000000000000000000000000000000000000000000000000',
                           2, 'committed', 100)",
                [],
            )
            .unwrap();
        // A legacy committed message without an attempt row keeps unknown
        // denominator instead of fabricating zero recipients.
        connection
            .execute(
                "INSERT INTO messaging_message_projections(
                    conversation_id, event_id, event_sequence, message_id,
                    sender_ptid, sender_device_id, plaintext, delivery_state,
                    committed_at_unix_ms, retracted
                 ) VALUES ('conversation-1', 'event-2', 2, 'message-legacy',
                           'ptid:alice', 'alice-device', 'body two', 'delivered',
                           400, 0)",
                [],
            )
            .unwrap();
        drop(connection);

        let first = store
            .conversation_message_page("conversation-1", None, 50)
            .unwrap();
        let fresh = first
            .messages
            .iter()
            .find(|message| message.message_id == "message-1")
            .unwrap();
        assert_eq!(fresh.state, "accepted");
        assert_eq!(fresh.required_device_count, 2);
        assert_eq!(fresh.delivered_device_count, 0);
        let legacy = first
            .messages
            .iter()
            .find(|message| message.message_id == "message-legacy")
            .unwrap();
        assert_eq!(legacy.required_device_count, 0);
        assert_eq!(legacy.delivered_device_count, 0);

        let connection = store.connection().unwrap();
        connection
            .execute(
                "INSERT INTO messaging_message_delivery_devices(
                    conversation_id, message_id, consumer_ptid,
                    consumer_device_id, delivered_at_unix_ms
                 ) VALUES ('conversation-1', 'message-1', 'ptid:bob', 'bob-phone', 600)",
                [],
            )
            .unwrap();
        drop(connection);

        let partial = store
            .conversation_message_page("conversation-1", None, 50)
            .unwrap();
        let partial_row = partial
            .messages
            .iter()
            .find(|message| message.message_id == "message-1")
            .unwrap();
        assert_eq!(partial_row.delivered_device_count, 1);
        assert_eq!(partial_row.required_device_count, 2);

        let connection = store.connection().unwrap();
        connection
            .execute(
                "INSERT INTO messaging_message_delivery_devices(
                    conversation_id, message_id, consumer_ptid,
                    consumer_device_id, delivered_at_unix_ms
                 ) VALUES ('conversation-1', 'message-1', 'ptid:carol', 'carol-tablet', 700)",
                [],
            )
            .unwrap();
        // Duplicate receipts stay idempotent.
        connection
            .execute(
                "INSERT OR IGNORE INTO messaging_message_delivery_devices(
                    conversation_id, message_id, consumer_ptid,
                    consumer_device_id, delivered_at_unix_ms
                 ) VALUES ('conversation-1', 'message-1', 'ptid:bob', 'bob-phone', 601)",
                [],
            )
            .unwrap();
        drop(connection);

        let full = store
            .conversation_message_page("conversation-1", None, 50)
            .unwrap();
        let full_row = full
            .messages
            .iter()
            .find(|message| message.message_id == "message-1")
            .unwrap();
        assert_eq!(full_row.delivered_device_count, 2);
        assert_eq!(full_row.required_device_count, 2);
    }

    #[test]
    fn pending_page_exposes_live_outbox_attempt_metadata() {
        let store = MessagingStore::in_memory().unwrap();
        let connection = store.connection().unwrap();
        connection
            .execute(
                "INSERT INTO messaging_pending_messages(
                    conversation_id, conversation_kind, message_id, sender_ptid,
                    sender_device_id, plaintext, state, attempt_count,
                    next_attempt_at_unix_ms, last_error_code, created_at_unix_ms
                 ) VALUES ('conversation-1', 1, 'message-pending', 'ptid:alice',
                           'alice-device', 'body', 'retry_wait', 0, 0, '', 100)",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO messaging_local_commands(
                    command_id, conversation_id, command_bytes, state, created_at_unix_ms
                 ) VALUES ('command-active', 'conversation-1', X'02', 'submitted', 100),
                        ('command-stale', 'conversation-1', X'03', 'superseded', 200)",
                [],
            )
            .unwrap();
        // A newer superseded attempt must not shadow the active one.
        connection
            .execute(
                "INSERT INTO messaging_command_attempts(
                    command_id, conversation_id, message_id, delivery_plan_sha256,
                    required_device_count, state, created_at_unix_ms
                 ) VALUES ('command-stale', 'conversation-1', 'message-pending',
                           X'0303030303030303030303030303030303030303030303030303030303030303',
                           9, 'superseded', 200),
                        ('command-active', 'conversation-1', 'message-pending',
                           X'0202020202020202020202020202020202020202020202020202020202020202',
                           2, 'retry_wait', 100)",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO messaging_command_outbox(
                    command_id, conversation_id, command_bytes, state, attempt_count,
                    next_attempt_at_unix_ms, last_error_code, created_at_unix_ms
                 ) VALUES ('command-stale', 'conversation-1', X'03', 'superseded', 9,
                           999, 'stale_delivery_plan', 200),
                        ('command-active', 'conversation-1', X'02', 'retry_wait', 3,
                           800, 'network', 100)",
                [],
            )
            .unwrap();
        // A deferred draft has no command attempt yet: its own scheduled
        // retry metadata remains the source of truth.
        connection
            .execute(
                "INSERT INTO messaging_pending_messages(
                    conversation_id, conversation_kind, message_id, sender_ptid,
                    sender_device_id, plaintext, state, attempt_count,
                    next_attempt_at_unix_ms, last_error_code, created_at_unix_ms
                 ) VALUES ('conversation-1', 1, 'message-draft', 'ptid:alice',
                           'alice-device', 'draft body', 'draft', 2, 700,
                           'prepare_failed', 200)",
                [],
            )
            .unwrap();
        drop(connection);

        let page = store
            .conversation_message_page("conversation-1", None, 50)
            .unwrap();
        let row = page
            .messages
            .iter()
            .find(|message| message.message_id == "message-pending")
            .unwrap();
        assert_eq!(row.state, "retry_wait");
        assert_eq!(row.attempt_count, 3);
        assert_eq!(row.next_attempt_at_unix_ms, Some(800));
        assert_eq!(row.last_error_code.as_deref(), Some("network"));
        assert_eq!(row.required_device_count, 0);
        assert_eq!(row.delivered_device_count, 0);

        let draft = page
            .messages
            .iter()
            .find(|message| message.message_id == "message-draft")
            .unwrap();
        assert_eq!(draft.state, "draft");
        assert_eq!(draft.attempt_count, 2);
        assert_eq!(draft.next_attempt_at_unix_ms, Some(700));
        assert_eq!(draft.last_error_code.as_deref(), Some("prepare_failed"));
    }

    #[test]
    fn additive_schema_migration_real_sqlite_adds_required_device_count() {
        let store = MessagingStore::in_memory().unwrap();
        let connection = store.connection().unwrap();
        connection
            .execute_batch(
                "ALTER TABLE messaging_command_attempts DROP COLUMN required_device_count;",
            )
            .unwrap();

        migrate(&connection).unwrap();

        let has_column = connection
            .prepare("PRAGMA table_info(messaging_command_attempts)")
            .unwrap()
            .query_map([], |row| row.get::<_, String>(1))
            .unwrap()
            .any(|name| name.as_deref() == Ok("required_device_count"));
        assert!(has_column);

        let delivery_table: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master
                 WHERE type = 'table'
                   AND name = 'messaging_message_delivery_devices'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(delivery_table, 1);

        migrate(&connection).unwrap();
    }

    #[test]
    fn manual_retry_preserves_message_identity_and_selects_safe_command_path() {
        let exact_store = MessagingStore::in_memory().unwrap();
        persist_direct_command(&exact_store, "message-1", b"exact bytes", 10).unwrap();
        exact_store
            .mark_command_retry("message-1", b"exact bytes", 0, 1_000, "offline")
            .unwrap();
        assert_eq!(
            exact_store
                .prepare_message_retry("conversation-1", "message-1", 20)
                .unwrap(),
            MessageRetryDisposition::ExactCommand {
                command_id: "message-1".to_string(),
            }
        );
        let exact = exact_store.next_command(20).unwrap().unwrap();
        assert_eq!(exact.command_id, "message-1");
        assert_eq!(exact.command_bytes, b"exact bytes");

        let failed_store = MessagingStore::in_memory().unwrap();
        persist_direct_command(&failed_store, "message-2", b"terminal bytes", 10).unwrap();
        failed_store
            .mark_command_failed("message-2", b"terminal bytes", 0, "rejected")
            .unwrap();
        assert_eq!(
            failed_store
                .prepare_message_retry("conversation-1", "message-2", 20)
                .unwrap(),
            MessageRetryDisposition::DraftReady
        );
        let draft = failed_store.message_draft("message-2").unwrap().unwrap();
        assert_eq!(draft.message_id, "message-2");
        assert_eq!(
            failed_store
                .command_status("message-2")
                .unwrap()
                .unwrap()
                .state,
            "failed"
        );

        // An authority-accepted command is never re-prepared (that would
        // duplicate the message): manual retry only re-drives its delivery
        // reconciliation and keeps the exact outbox state/bytes.
        let submitted_store = MessagingStore::in_memory().unwrap();
        persist_direct_command(&submitted_store, "message-3", b"submitted bytes", 10).unwrap();
        submitted_store
            .mark_command_submitted("message-3", b"submitted bytes", 0)
            .unwrap();
        assert_eq!(
            submitted_store
                .prepare_message_retry("conversation-1", "message-3", 20)
                .unwrap(),
            MessageRetryDisposition::SubmittedRedrive {
                command_id: "message-3".to_string(),
            }
        );
        assert_eq!(
            submitted_store.command_status("message-3").unwrap().unwrap().state,
            "submitted"
        );
        assert_eq!(
            submitted_store
                .submitted_commands()
                .unwrap()
                .iter()
                .filter(|command| command.command_id == "message-3")
                .count(),
            1
        );
    }

    #[test]
    fn manual_retry_redrives_committed_message_after_pending_cleanup() {
        let store = MessagingStore::in_memory().unwrap();
        let exact_bytes = b"committed exact bytes";
        persist_direct_command(&store, "message-1", exact_bytes, 10).unwrap();
        store
            .mark_command_submitted("message-1", exact_bytes, 0)
            .unwrap();
        store
            .persist_claimed_item(
                "item-1",
                "event-1",
                "conversation-1",
                1,
                1,
                &[2; 32],
                b"authority accepted event",
                20,
            )
            .unwrap();
        store
            .commit_public_event(&PublicEventReceiveCommit {
                item_id: "item-1",
                event_id: "event-1",
                conversation_id: "conversation-1",
                command_id: "message-1",
                message_id: "message-1",
                event_sequence: 1,
                lane_sequence: 1,
                consumer_epoch: 1,
                payload_sha256: &[2; 32],
                event_hash: &[3; 32],
                previous_event_hash: &[],
                sender_ptid: "ptid:alice",
                sender_device_id: "alice-device",
                attachments: &[],
                reply_to_message_id: None,
                thread_root_message_id: None,
                committed_at_unix_ms: 20,
                receipt_id: "receipt-1",
                receipt_bytes: b"receipt",
                consumed_at_unix_ms: 20,
            })
            .unwrap();
        assert!(store.message_draft("message-1").unwrap().is_none());
        let before = store
            .conversation_message_page("conversation-1", None, 50)
            .unwrap();
        assert_eq!(before.messages[0].state, "accepted");
        assert_eq!(before.messages[0].delivered_device_count, 0);

        for now in [86_400_020, 86_400_021] {
            assert_eq!(
                store
                    .prepare_message_retry("conversation-1", "message-1", now)
                    .unwrap(),
                MessageRetryDisposition::SubmittedRedrive {
                    command_id: "message-1".to_string(),
                }
            );
        }
        assert!(store.message_draft("message-1").unwrap().is_none());
        assert!(store.next_command(86_400_021).unwrap().is_none());
        assert_eq!(store.lane_checkpoint().unwrap(), (1, 1));
        let connection = store.connection().unwrap();
        let ledger: (String, Vec<u8>, i64) = connection
            .query_row(
                "SELECT state, command_bytes,
                        (SELECT COUNT(*) FROM messaging_command_attempts
                         WHERE message_id = 'message-1')
                 FROM messaging_command_outbox WHERE command_id = 'message-1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(ledger, ("committed".to_string(), exact_bytes.to_vec(), 1));
        drop(connection);
        assert_eq!(
            store
                .prepare_message_retry("other-conversation", "message-1", 86_400_022)
                .unwrap_err(),
            "messaging retry target is unavailable"
        );
        assert_eq!(
            store
                .prepare_message_retry("conversation-1", "missing-message", 86_400_022)
                .unwrap_err(),
            "messaging retry target is unavailable"
        );
    }

    #[test]
    fn submitted_command_reconciliation_is_bounded_exact_and_cursor_neutral() {
        let store = MessagingStore::in_memory().unwrap();
        for index in 0..65 {
            let command_id = format!("command-{index:02}");
            let command_bytes = format!("exact-command-{index:02}").into_bytes();
            persist_direct_command(&store, &command_id, &command_bytes, 10 + index).unwrap();
            store
                .mark_command_submitted(&command_id, &command_bytes, 0)
                .unwrap();
        }

        let submitted = store.submitted_commands().unwrap();
        assert_eq!(submitted.len(), COMMAND_RECONCILIATION_BATCH_LIMIT);
        assert_eq!(submitted[0].command_id, "command-00");
        assert_eq!(
            submitted[0].command_sha256,
            Sha256::digest(&submitted[0].command_bytes).to_vec()
        );

        let first = submitted[0].clone();
        store
            .apply_command_reconciliations(
                &[CommandReconciliation {
                    command_id: first.command_id.clone(),
                    conversation_id: first.conversation_id.clone(),
                    command_bytes: first.command_bytes.clone(),
                    command_sha256: first.command_sha256.clone(),
                    disposition: CommandReconciliationDisposition::NotFound,
                }],
                500,
            )
            .unwrap();

        let retried = store.next_command(500).unwrap().unwrap();
        assert_eq!(retried.command_id, first.command_id);
        assert_eq!(retried.command_bytes, first.command_bytes);
        assert_eq!(retried.attempt_count, 0);
        assert_eq!(store.lane_checkpoint().unwrap(), (0, 0));
        let marker_count: i64 = store
            .connection()
            .unwrap()
            .query_row(
                "SELECT COUNT(*) FROM messaging_consumption_markers",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(marker_count, 0);
    }

    #[test]
    fn reconciliation_integrity_failure_rolls_back_the_whole_batch() {
        let store = MessagingStore::in_memory().unwrap();
        for command_id in ["command-accepted", "command-mismatch"] {
            let command_bytes = format!("exact-{command_id}").into_bytes();
            persist_direct_command(&store, command_id, &command_bytes, 10).unwrap();
            store
                .mark_command_submitted(command_id, &command_bytes, 0)
                .unwrap();
        }
        let submitted = store.submitted_commands().unwrap();
        let accepted = submitted
            .iter()
            .find(|command| command.command_id == "command-accepted")
            .unwrap();
        let mismatch = submitted
            .iter()
            .find(|command| command.command_id == "command-mismatch")
            .unwrap();

        assert!(store
            .apply_command_reconciliations(
                &[
                    CommandReconciliation {
                        command_id: accepted.command_id.clone(),
                        conversation_id: accepted.conversation_id.clone(),
                        command_bytes: accepted.command_bytes.clone(),
                        command_sha256: accepted.command_sha256.clone(),
                        disposition: CommandReconciliationDisposition::Accepted,
                    },
                    CommandReconciliation {
                        command_id: mismatch.command_id.clone(),
                        conversation_id: mismatch.conversation_id.clone(),
                        command_bytes: mismatch.command_bytes.clone(),
                        command_sha256: vec![9; 32],
                        disposition: CommandReconciliationDisposition::NotFound,
                    },
                ],
                500,
            )
            .is_err());
        for command_id in ["command-accepted", "command-mismatch"] {
            assert_eq!(
                store.command_status(command_id).unwrap().unwrap().state,
                "submitted"
            );
        }
    }

    #[test]
    fn acceptance_fixture_restores_exact_submitted_state_without_cursor_mutation() {
        let store = MessagingStore::in_memory().unwrap();
        let command_id = "command-retained";
        let command_bytes = b"exact-retained-command";
        persist_direct_command(&store, command_id, command_bytes, 10).unwrap();
        store
            .mark_command_superseded(command_id, command_bytes, 0)
            .unwrap();
        store
            .connection()
            .unwrap()
            .execute(
                "UPDATE messaging_pending_messages SET state = 'failed'
                 WHERE conversation_id = ?1 AND message_id = ?2",
                params!["conversation-1", command_id],
            )
            .unwrap();
        let before_cursor = store.lane_checkpoint().unwrap();

        let snapshot = store
            .acceptance_prepare_submitted_command_fixture("conversation-1", command_id, command_id)
            .unwrap();

        assert_eq!(store.lane_checkpoint().unwrap(), before_cursor);
        assert!(snapshot.get("projection").unwrap().is_null());
        assert_eq!(snapshot["outbox"]["state"], "submitted");
        assert_eq!(snapshot["outbox"]["lastErrorCode"], "");
        assert_eq!(snapshot["commandLedger"][0]["commandId"], command_id);
        assert_eq!(snapshot["commandLedger"][0]["attemptState"], "submitted");
        assert_eq!(snapshot["commandLedger"][0]["localState"], "submitted");
        assert_eq!(snapshot["commandLedger"][0]["outboxState"], "submitted");
        assert_eq!(snapshot["commandLedger"][0]["draftState"], "submitted");
        assert_eq!(
            snapshot["outbox"]["commandSha256"],
            hex::encode(Sha256::digest(command_bytes)),
        );
    }

    #[test]
    fn acceptance_fixture_fences_a_ui_prepared_command_without_replacing_bytes() {
        let store = MessagingStore::in_memory().unwrap();
        let command_id = "ui-prepared-command";
        let command_bytes = b"exact-ui-command";
        persist_direct_command(&store, command_id, command_bytes, 10).unwrap();
        let checkpoint = store.lane_checkpoint().unwrap();
        assert!(store
            .acceptance_prepare_submitted_command_fixture(
                "conversation-1",
                "another-message",
                command_id,
            )
            .is_err());
        assert_eq!(
            store.command_status(command_id).unwrap().unwrap().state,
            "prepared"
        );
        let snapshot = store
            .acceptance_prepare_submitted_command_fixture(
                "conversation-1",
                command_id,
                command_id,
            )
            .unwrap();
        assert_eq!(store.lane_checkpoint().unwrap(), checkpoint);
        assert!(snapshot["projection"].is_null());
        assert_eq!(snapshot["outbox"]["state"], "submitted");
        assert_eq!(
            snapshot["outbox"]["commandSha256"],
            hex::encode(Sha256::digest(command_bytes))
        );
        assert_eq!(snapshot["commandLedger"][0]["commandId"], command_id);
        assert_eq!(snapshot["commandLedger"][0]["draftState"], "submitted");
    }

    #[test]
    fn acceptance_fixture_stages_a_fresh_command_for_recovery() {
        let store = MessagingStore::in_memory().unwrap();
        let command_id = "command-fresh";
        let command_bytes = b"exact-fresh-command";
        persist_direct_command(&store, command_id, command_bytes, 10).unwrap();
        let before_cursor = store.lane_checkpoint().unwrap();

        let staged = store
            .acceptance_stage_restorable_command_fixture("conversation-1", command_id, command_id)
            .unwrap();

        assert_eq!(store.lane_checkpoint().unwrap(), before_cursor);
        assert!(staged.get("projection").unwrap().is_null());
        assert_eq!(staged["outbox"]["state"], "superseded");
        assert_eq!(staged["outbox"]["lastErrorCode"], "stale_delivery_plan",);
        assert_eq!(staged["commandLedger"][0]["attemptState"], "superseded");
        assert_eq!(staged["commandLedger"][0]["localState"], "superseded");
        assert_eq!(staged["commandLedger"][0]["outboxState"], "superseded");
        assert_eq!(staged["commandLedger"][0]["draftState"], "failed");

        let restored = store
            .acceptance_prepare_submitted_command_fixture("conversation-1", command_id, command_id)
            .unwrap();
        assert_eq!(store.lane_checkpoint().unwrap(), before_cursor);
        assert!(restored.get("projection").unwrap().is_null());
        assert_eq!(restored["outbox"]["state"], "submitted");
        assert_eq!(restored["outbox"]["lastErrorCode"], "");
        assert_eq!(
            restored["outbox"]["commandSha256"],
            hex::encode(Sha256::digest(command_bytes)),
        );
        assert_eq!(restored["commandLedger"][0]["commandId"], command_id);
        assert_eq!(restored["commandLedger"][0]["attemptState"], "submitted");
        assert_eq!(restored["commandLedger"][0]["localState"], "submitted");
        assert_eq!(restored["commandLedger"][0]["outboxState"], "submitted");
        assert_eq!(restored["commandLedger"][0]["draftState"], "submitted");
    }

    #[test]
    fn conversation_projection_orders_committed_messages_by_authority_sequence() {
        let store = MessagingStore::in_memory().unwrap();
        let connection = store.connection().unwrap();
        for (event_id, event_sequence, message_id, committed_at_unix_ms) in [
            ("event-third", 3, "message-third", 100),
            ("event-first", 1, "message-first", 900),
            ("event-second", 2, "message-second", 500),
        ] {
            connection
                .execute(
                    "INSERT INTO messaging_message_projections(
                        conversation_id, event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext,
                        delivery_state, committed_at_unix_ms
                     ) VALUES (
                        'conversation-1', ?1, ?2, ?3,
                        'ptid:alice', 'alice-device', ?3,
                        'consumed', ?4
                     )",
                    params![event_id, event_sequence, message_id, committed_at_unix_ms],
                )
                .unwrap();
        }
        for (message_id, created_at_unix_ms) in [
            ("pending-z", 950),
            ("pending-a", 950),
            ("message-second", 25),
        ] {
            connection
                .execute(
                    "INSERT INTO messaging_pending_messages(
                        conversation_id, conversation_kind, message_id,
                        sender_ptid, sender_device_id, plaintext,
                        reply_to_message_id, thread_root_message_id, state,
                        attempt_count, next_attempt_at_unix_ms, last_error_code,
                        created_at_unix_ms
                     ) VALUES (
                        'conversation-1', 1, ?1,
                        'ptid:alice', 'alice-device', ?1,
                        '', '', 'pending',
                        0, ?2, '', ?2
                     )",
                    params![message_id, created_at_unix_ms],
                )
                .unwrap();
        }
        drop(connection);

        let transcript = store
            .conversation_message_projections("conversation-1")
            .unwrap();

        assert_eq!(
            transcript
                .iter()
                .map(|message| message.message_id.as_str())
                .collect::<Vec<_>>(),
            vec![
                "message-first",
                "message-second",
                "message-third",
                "pending-a",
                "pending-z"
            ]
        );
        assert_eq!(
            transcript
                .iter()
                .map(|message| message.event_sequence)
                .collect::<Vec<_>>(),
            vec![Some(1), Some(2), Some(3), None, None]
        );
    }

    #[test]
    fn conversation_projection_distinguishes_moderation_and_actor_hide() {
        let store = MessagingStore::in_memory().unwrap();
        let connection = store.connection().unwrap();
        for (event_sequence, message_id, hidden, moderated, reason) in [
            (1, "visible", 0, 0, None),
            (2, "moderated", 0, 1, Some("group_policy_violation")),
            (3, "hidden", 1, 0, None),
        ] {
            connection
                .execute(
                    "INSERT INTO messaging_message_projections(
                        conversation_id, event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext,
                        delivery_state, committed_at_unix_ms,
                        hidden_for_actor, moderated, moderation_reason_code
                     ) VALUES (
                        'conversation-1', ?1, ?2, ?3,
                        'ptid:alice', 'alice-device', ?3,
                        'consumed', ?2, ?4, ?5, ?6
                     )",
                    params![
                        format!("event-{message_id}"),
                        event_sequence,
                        message_id,
                        hidden,
                        moderated,
                        reason
                    ],
                )
                .unwrap();
        }
        drop(connection);

        let transcript = store
            .conversation_message_projections("conversation-1")
            .unwrap();

        assert_eq!(
            transcript
                .iter()
                .map(|message| message.message_id.as_str())
                .collect::<Vec<_>>(),
            vec!["visible", "moderated"]
        );
        assert_eq!(transcript[0].plaintext, "visible");
        assert!(transcript[1].moderated);
        assert_eq!(transcript[1].plaintext, "");
        assert_eq!(
            transcript[1].moderation_reason_code.as_deref(),
            Some("group_policy_violation")
        );
    }

    #[test]
    fn redaction_atomically_clears_content_and_advances_consumption() {
        for (kind, scope_kind, mutation) in [
            ("retracted", "retract", InteractionMutation::Retract),
            (
                "hidden_for_actor",
                "actor_hide",
                InteractionMutation::HideForActor,
            ),
        ] {
            let store = MessagingStore::in_memory().unwrap();
            let first_hash = [3_u8; 32];
            let redaction_hash = [4_u8; 32];
            {
                let connection = store.connection().unwrap();
                connection
                    .execute(
                        "INSERT INTO messaging_message_projections(
                            conversation_id, event_id, event_sequence, message_id,
                            sender_ptid, sender_device_id, plaintext,
                            delivery_state, committed_at_unix_ms,
                            edited_text, edited_at_unix_ms
                         ) VALUES (
                            'conversation-1', 'message-event', 1, 'message-1',
                            'ptid:alice', 'alice-device', 'secret',
                            'consumed', 10, 'edited secret', 11
                         )",
                        [],
                    )
                    .unwrap();
                connection
                    .execute(
                        "INSERT INTO messaging_message_search_fts(
                            conversation_id, message_id, plaintext, attachment_filenames
                         ) VALUES ('conversation-1', 'message-1', 'secret', '')",
                        [],
                    )
                    .unwrap();
            }
            store
                .install_test_authority_head("conversation-1", 1, &first_hash)
                .unwrap();
            store
                .persist_claimed_item(
                    "redaction-item",
                    "redaction-event",
                    "conversation-1",
                    1,
                    1,
                    &redaction_hash,
                    b"redaction",
                    20,
                )
                .unwrap();

            assert_eq!(
                store
                    .commit_interaction_event(&InteractionReceiveCommit {
                        item_id: "redaction-item",
                        event_id: "redaction-event",
                        command_id: "",
                        conversation_id: "conversation-1",
                        event_sequence: 2,
                        lane_sequence: 1,
                        consumer_epoch: 1,
                        payload_sha256: &redaction_hash,
                        event_hash: &redaction_hash,
                        previous_event_hash: &first_hash,
                        message_id: "message-1",
                        mutation,
                        mls_session_state: None,
                        membership_epoch: 0,
                        mls_epoch: 0,
                        receipt_id: "redaction-receipt",
                        receipt_bytes: b"receipt",
                        consumed_at_unix_ms: 20,
                    })
                    .unwrap(),
                ReceiveCommitResult::Committed
            );

            let connection = store.connection().unwrap();
            let projection = connection
                .query_row(
                    "SELECT plaintext, edited_text, retracted, hidden_for_actor
                     FROM messaging_message_projections
                     WHERE conversation_id = 'conversation-1'
                       AND message_id = 'message-1'",
                    [],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, Option<String>>(1)?,
                            row.get::<_, bool>(2)?,
                            row.get::<_, bool>(3)?,
                        ))
                    },
                )
                .unwrap();
            assert_eq!(projection.0, "");
            assert_eq!(projection.1, None);
            assert_eq!(projection.2, kind == "retracted");
            assert_eq!(projection.3, kind == "hidden_for_actor");
            assert_eq!(
                connection
                    .query_row(
                        "SELECT authority_sequence, authority_event_hash
                         FROM message_redaction_tombstones
                         WHERE conversation_id = 'conversation-1'
                           AND message_id = 'message-1'
                           AND kind = ?1",
                        params![kind],
                        |row| Ok((row.get::<_, i64>(0)?, row.get::<_, Vec<u8>>(1)?)),
                    )
                    .unwrap(),
                (2, redaction_hash.to_vec())
            );
            assert_eq!(
                connection
                    .query_row(
                        "SELECT COUNT(*) FROM messaging_message_search_fts
                         WHERE conversation_id = 'conversation-1'
                           AND message_id = 'message-1'",
                        [],
                        |row| row.get::<_, i64>(0),
                    )
                    .unwrap(),
                0
            );
            assert_eq!(
                connection
                    .query_row(
                        "SELECT state FROM chat_cleanup_journal
                         WHERE operation_id = ?1",
                        params![format!("{scope_kind}:redaction-event")],
                        |row| row.get::<_, String>(0),
                    )
                    .unwrap(),
                "compacting"
            );
            drop(connection);
            assert_eq!(store.lane_checkpoint().unwrap(), (1, 1));
            assert!(store
                .consumption_marker_matches("redaction-item", &redaction_hash)
                .unwrap());
            let evidence = store
                .acceptance_interaction_snapshot("conversation-1", "message-1", "")
                .unwrap();
            assert_eq!(evidence["projection"]["plaintextEmpty"], true);
            assert_eq!(evidence["projection"]["retracted"], kind == "retracted");
            assert_eq!(
                evidence["projection"]["hiddenForActor"],
                kind == "hidden_for_actor"
            );
            assert_eq!(evidence["redactionTombstones"][0]["kind"], kind);
            assert_eq!(evidence["authorityHead"]["eventSequence"], 2);
            assert_eq!(
                evidence["authorityHead"]["eventHash"],
                hex::encode(redaction_hash),
            );
            assert_eq!(evidence["searchEntryCount"], 0);
            assert_eq!(evidence["attachmentProjectionCount"], 0);
            assert_eq!(evidence["attachmentTransferCount"], 0);
            assert_eq!(evidence["redactionCleanup"][0]["scopeKind"], scope_kind);
        }
    }

    #[test]
    fn redaction_after_retention_advances_without_a_projection_row() {
        let store = MessagingStore::in_memory().unwrap();
        let first_hash = [31_u8; 32];
        let redaction_hash = [32_u8; 32];
        store
            .install_test_authority_head("conversation-1", 1, &first_hash)
            .unwrap();
        store
            .persist_claimed_item(
                "retained-redaction-item",
                "retained-redaction-event",
                "conversation-1",
                1,
                1,
                &redaction_hash,
                b"redaction",
                20,
            )
            .unwrap();

        assert_eq!(
            store
                .commit_interaction_event(&InteractionReceiveCommit {
                    item_id: "retained-redaction-item",
                    event_id: "retained-redaction-event",
                    command_id: "",
                    conversation_id: "conversation-1",
                    event_sequence: 2,
                    lane_sequence: 1,
                    consumer_epoch: 1,
                    payload_sha256: &redaction_hash,
                    event_hash: &redaction_hash,
                    previous_event_hash: &first_hash,
                    message_id: "retained-message",
                    mutation: InteractionMutation::Retract,
                    mls_session_state: None,
                    membership_epoch: 0,
                    mls_epoch: 0,
                    receipt_id: "retained-redaction-receipt",
                    receipt_bytes: b"receipt",
                    consumed_at_unix_ms: 20,
                })
                .unwrap(),
            ReceiveCommitResult::Committed
        );
        assert_eq!(
            store.authority_head("conversation-1").unwrap(),
            (2, redaction_hash.to_vec())
        );
        assert_eq!(store.lane_checkpoint().unwrap(), (1, 1));
        assert!(store
            .consumption_marker_matches("retained-redaction-item", &redaction_hash)
            .unwrap());
        let connection = store.connection().unwrap();
        assert_eq!(
            connection
                .query_row(
                    "SELECT COUNT(*) FROM message_redaction_tombstones
                     WHERE conversation_id = 'conversation-1'
                       AND message_id = 'retained-message'",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap(),
            1
        );
    }

    #[test]
    fn redaction_physical_measurement_includes_transfer_and_journal_paths() {
        let store = MessagingStore::in_memory().unwrap();
        let root = std::env::temp_dir().join(format!(
            "desktop-redaction-measurement-{}",
            ulid::Ulid::new()
        ));
        let source_path = root.join("source.bin");
        let partial_path = root.join("partial.bin");
        let journal_path = root.join("journal.bin");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(&source_path, b"source").unwrap();
        std::fs::write(&partial_path, b"partial").unwrap();
        std::fs::write(&journal_path, b"journal").unwrap();
        let transfer = AttachmentTransferRecord {
            attachment_id: "measurement-transfer".to_string(),
            source_local_ref: source_path.to_string_lossy().into_owned(),
            partial_local_ref: partial_path.to_string_lossy().into_owned(),
            ..attachment_transfer()
        };
        assert!(store.create_attachment_transfer(&transfer).unwrap());
        let operation = CacheCleanupOperation {
            operation_id: "measurement-operation".to_string(),
            scope_revision: "measurement-scope".to_string(),
            state: ChatStorageOperationState::FailedTerminal,
            estimated_reclaimable_bytes: 7,
            physical_bytes_before: 20,
            physical_bytes_after: Some(20),
            last_error_code: Some("STORAGE_IO_FAILED".to_string()),
            created_at_unix_ms: 10,
            updated_at_unix_ms: 10,
        };
        let item = immutable_file_cleanup_item(&journal_path).unwrap().unwrap();
        store.create_cache_cleanup(&operation, &[item]).unwrap();

        assert_eq!(store.storage_redaction_physical_bytes().unwrap(), 20);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn redaction_persists_an_immutable_file_identity_with_the_receive_commit() {
        let store = MessagingStore::in_memory().unwrap();
        let root = std::env::temp_dir().join(format!("desktop-redaction-{}", ulid::Ulid::new()));
        let path = root.join("attachment.bin");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(&path, b"redacted attachment").unwrap();
        let first_hash = [3_u8; 32];
        let redaction_hash = [4_u8; 32];
        {
            let connection = store.connection().unwrap();
            connection
                .execute(
                    "INSERT INTO messaging_message_projections(
                        conversation_id, event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext,
                        delivery_state, committed_at_unix_ms
                     ) VALUES (
                        'conversation-1', 'message-event', 1, 'message-1',
                        'ptid:alice', 'alice-device', 'secret', 'consumed', 10
                     )",
                    [],
                )
                .unwrap();
            connection
                .execute(
                    "INSERT INTO messaging_attachment_projections(
                        message_id, attachment_id, object_id, storage_ref,
                        filename, mime_type, content_kind, duration_ms,
                        plaintext_size, plaintext_sha256, object_key, base_nonce, descriptor_bytes,
                        availability_state, local_cache_path
                     ) VALUES (
                        'message-1', 'attachment-redacted', 'object-1', 'storage-1',
                        'secret.bin', 'application/octet-stream', 1, 0, 19, zeroblob(32),
                        zeroblob(32), zeroblob(12), X'01', 'local', ?1
                     )",
                    params![path.to_string_lossy()],
                )
                .unwrap();
        }
        store
            .install_test_authority_head("conversation-1", 1, &first_hash)
            .unwrap();
        store
            .persist_claimed_item(
                "redaction-file-item",
                "redaction-file-event",
                "conversation-1",
                1,
                1,
                &redaction_hash,
                b"redaction",
                20,
            )
            .unwrap();
        store
            .commit_interaction_event(&InteractionReceiveCommit {
                item_id: "redaction-file-item",
                event_id: "redaction-file-event",
                command_id: "",
                conversation_id: "conversation-1",
                event_sequence: 2,
                lane_sequence: 1,
                consumer_epoch: 1,
                payload_sha256: &redaction_hash,
                event_hash: &redaction_hash,
                previous_event_hash: &first_hash,
                message_id: "message-1",
                mutation: InteractionMutation::Retract,
                mls_session_state: None,
                membership_epoch: 0,
                mls_epoch: 0,
                receipt_id: "redaction-file-receipt",
                receipt_bytes: b"receipt",
                consumed_at_unix_ms: 20,
            })
            .unwrap();

        assert!(path.is_file());
        assert_eq!(store.lane_checkpoint().unwrap(), (1, 1));
        let operations = store.pending_redaction_cleanup_operations().unwrap();
        assert_eq!(operations.len(), 1);
        assert_eq!(
            operations[0].state,
            ChatStorageOperationState::DeletingFiles
        );
        assert_eq!(operations[0].physical_bytes_before, 19);
        assert_eq!(store.storage_redaction_physical_bytes().unwrap(), 19);
        let prepared = store
            .load_cache_cleanup_items(&operations[0].operation_id)
            .unwrap();
        assert_eq!(prepared.len(), 1);
        assert_eq!(prepared[0].expected_size_bytes, 19);
        assert_ne!(prepared[0].expected_digest, [0; 32]);
        assert_eq!(prepared[0].state, CacheCleanupItemState::Pending);
        std::fs::write(&path, b"replacement").unwrap();
        let changed = messaging_core::storage_governance::cache::execute_cache_cleanup(
            &store,
            &NativeMessagingFilesystem,
            &operations[0],
            &[path_ref(&root)],
            &[],
            21,
        )
        .unwrap();
        assert_eq!(
            changed.operation.state,
            ChatStorageOperationState::FailedTerminal
        );
        assert!(path.is_file());

        std::fs::write(&path, b"redacted attachment").unwrap();
        store
            .update_cache_cleanup_item(
                &operations[0].operation_id,
                &prepared[0].item_id,
                CacheCleanupItemState::Pending,
                None,
                22,
            )
            .unwrap();
        let retry = store
            .update_cache_cleanup_operation(
                &operations[0].operation_id,
                ChatStorageOperationState::DeletingFiles,
                None,
                None,
                22,
            )
            .unwrap();
        let progress = messaging_core::storage_governance::cache::execute_cache_cleanup(
            &store,
            &NativeMessagingFilesystem,
            &retry,
            &[path_ref(&root)],
            &[],
            23,
        )
        .unwrap();
        assert_eq!(
            progress.operation.state,
            ChatStorageOperationState::Compacting
        );
        assert!(!path.exists());
        assert_eq!(store.storage_redaction_physical_bytes().unwrap(), 0);
        let resumable = store.pending_redaction_cleanup_operations().unwrap();
        assert_eq!(resumable.len(), 1);
        assert_eq!(resumable[0].state, ChatStorageOperationState::Compacting);
        store
            .update_cache_cleanup_operation(
                &operations[0].operation_id,
                ChatStorageOperationState::CompactionPending,
                Some(0),
                Some("CHAT_STORAGE_ERROR_CODE_COMPACTION_PENDING"),
                24,
            )
            .unwrap();
        assert_eq!(
            store.pending_redaction_cleanup_operations().unwrap()[0].state,
            ChatStorageOperationState::CompactionPending
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn conversation_projection_places_pending_draft_at_its_creation_time() {
        let store = MessagingStore::in_memory().unwrap();
        let connection = store.connection().unwrap();
        for (event_id, event_sequence, message_id, committed_at_unix_ms) in [
            ("event-first", 1, "message-first", 100),
            ("event-second", 2, "message-second", 300),
        ] {
            connection
                .execute(
                    "INSERT INTO messaging_message_projections(
                        conversation_id, event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext,
                        delivery_state, committed_at_unix_ms
                     ) VALUES (
                        'conversation-1', ?1, ?2, ?3,
                        'ptid:alice', 'alice-device', ?3,
                        'consumed', ?4
                     )",
                    params![event_id, event_sequence, message_id, committed_at_unix_ms],
                )
                .unwrap();
        }
        connection
            .execute(
                "INSERT INTO messaging_pending_messages(
                    conversation_id, conversation_kind, message_id,
                    sender_ptid, sender_device_id, plaintext,
                    reply_to_message_id, thread_root_message_id, state,
                    attempt_count, next_attempt_at_unix_ms, last_error_code,
                    created_at_unix_ms
                 ) VALUES (
                    'conversation-1', 1, 'pending-middle',
                    'ptid:alice', 'alice-device', 'pending-middle',
                    '', '', 'submitted',
                    0, 200, '', 200
                 )",
                [],
            )
            .unwrap();
        drop(connection);

        let transcript = store
            .conversation_message_projections("conversation-1")
            .unwrap();

        assert_eq!(
            transcript
                .iter()
                .map(|message| message.message_id.as_str())
                .collect::<Vec<_>>(),
            vec!["message-first", "pending-middle", "message-second"]
        );
        assert_eq!(transcript[1].state, "submitted");
        assert_eq!(transcript[1].event_sequence, None);
    }

    #[test]
    fn thread_projection_orders_root_committed_replies_and_pending_replies() {
        let store = MessagingStore::in_memory().unwrap();
        let connection = store.connection().unwrap();
        for (event_id, event_sequence, message_id, committed_at_unix_ms, thread_root_message_id) in [
            ("event-root", 10, "root", 100, None),
            ("event-reply-late", 13, "reply-late", 500, Some("root")),
            ("event-reply-early", 11, "reply-early", 300, Some("root")),
            ("event-unrelated", 12, "unrelated", 600, None),
        ] {
            connection
                .execute(
                    "INSERT INTO messaging_message_projections(
                        conversation_id, event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext,
                        delivery_state, committed_at_unix_ms,
                        reply_to_message_id, thread_root_message_id
                     ) VALUES (
                        'conversation-1', ?1, ?2, ?3,
                        'ptid:alice', 'alice-device', ?3,
                        'consumed', ?4, NULL, ?5
                     )",
                    params![
                        event_id,
                        event_sequence,
                        message_id,
                        committed_at_unix_ms,
                        thread_root_message_id
                    ],
                )
                .unwrap();
        }
        for (message_id, created_at_unix_ms, thread_root_message_id) in [
            ("pending-z", 400, "root"),
            ("pending-a", 400, "root"),
            ("reply-early", 25, "root"),
            ("pending-other-thread", 1, "other-root"),
        ] {
            connection
                .execute(
                    "INSERT INTO messaging_pending_messages(
                        conversation_id, conversation_kind, message_id,
                        sender_ptid, sender_device_id, plaintext,
                        reply_to_message_id, thread_root_message_id, state,
                        attempt_count, next_attempt_at_unix_ms, last_error_code,
                        created_at_unix_ms
                     ) VALUES (
                        'conversation-1', 1, ?1,
                        'ptid:alice', 'alice-device', ?1,
                        'root', ?3, 'pending',
                        0, ?2, '', ?2
                     )",
                    params![message_id, created_at_unix_ms, thread_root_message_id],
                )
                .unwrap();
        }
        drop(connection);

        let thread = store
            .thread_message_projections("conversation-1", "root")
            .unwrap();

        assert_eq!(
            thread
                .iter()
                .map(|message| message.message_id.as_str())
                .collect::<Vec<_>>(),
            vec![
                "root",
                "reply-early",
                "pending-a",
                "pending-z",
                "reply-late"
            ]
        );
        assert_eq!(
            thread
                .iter()
                .map(|message| message.event_sequence)
                .collect::<Vec<_>>(),
            vec![Some(10), Some(11), None, None, Some(13)]
        );

        store
            .update_read_cursor("conversation-1", "ptid:bob", 11, 1_000)
            .unwrap();
        store
            .connection()
            .unwrap()
            .execute(
                "UPDATE messaging_message_projections
                 SET hidden_for_actor = 1
                 WHERE conversation_id = 'conversation-1'
                   AND message_id = 'reply-late'",
                [],
            )
            .unwrap();
        let counts = store
            .thread_count_projections(
                "conversation-1",
                &[
                    "root".to_string(),
                    "missing-root".to_string(),
                    "root".to_string(),
                ],
                "ptid:bob",
            )
            .unwrap();
        assert_eq!(
            counts,
            vec![
                ThreadCountProjection {
                    root_message_id: "root".to_string(),
                    reply_count: 3,
                    latest_reply_id: "pending-z".to_string(),
                    latest_reply_at_unix_ms: 400,
                    unread_count: 0,
                },
                ThreadCountProjection {
                    root_message_id: "missing-root".to_string(),
                    reply_count: 0,
                    latest_reply_id: String::new(),
                    latest_reply_at_unix_ms: 0,
                    unread_count: 0,
                },
            ]
        );
    }

    #[test]
    fn interaction_command_uses_the_shared_durable_outbox_owner() {
        let store = MessagingStore::in_memory().unwrap();
        let command_bytes = reaction_command("interaction-1", "thumbs-up");
        store
            .persist_interaction_command(&InteractionCommandCommit {
                logical_intent_id: "interaction-1",
                replaces_command_id: None,
                command_id: "interaction-1",
                conversation_id: "conversation-1",
                target_message_id: "message-1",
                interaction_kind: "reaction-add",
                edited_text: None,
                command_bytes: &command_bytes,
                delivery_plan_sha256: &[7; 32],
                created_at_unix_ms: 10,
            })
            .unwrap();
        let next = store.next_command(10).unwrap().unwrap();
        assert_eq!(next.command_id, "interaction-1");
        assert_eq!(next.command_bytes, command_bytes);

        store
            .mark_command_submitted("interaction-1", &command_bytes, 0)
            .unwrap();
        let connection = store.connection().unwrap();
        for table in [
            "messaging_local_commands",
            "messaging_command_outbox",
            "messaging_command_attempts",
            "messaging_interaction_intents",
        ] {
            let state: String = connection
                .query_row(
                    &format!("SELECT state FROM {table} WHERE command_id = 'interaction-1'"),
                    [],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(state, "submitted", "table {table}");
        }
    }

    #[test]
    fn canonical_terminal_result_overrides_provisional_interaction_terminal_state() {
        for (provisional, canonical, superseded) in [
            ("superseded", "failed", false),
            ("failed", "superseded", true),
        ] {
            let store = MessagingStore::in_memory().unwrap();
            let command_id = format!("{provisional}-to-{canonical}");
            let command_bytes = reaction_command(&command_id, "thumbs-up");
            store
                .persist_interaction_command(&InteractionCommandCommit {
                    logical_intent_id: &command_id,
                    replaces_command_id: None,
                    command_id: &command_id,
                    conversation_id: "conversation-1",
                    target_message_id: "message-1",
                    interaction_kind: "reaction-add",
                    edited_text: None,
                    command_bytes: &command_bytes,
                    delivery_plan_sha256: &[7; 32],
                    created_at_unix_ms: 10,
                })
                .unwrap();
            if provisional == "superseded" {
                store
                    .mark_command_superseded(&command_id, &command_bytes, 0)
                    .unwrap();
            } else {
                store
                    .mark_command_failed(&command_id, &command_bytes, 0, "provisional")
                    .unwrap();
            }

            let mut connection = store.connection().unwrap();
            let transaction = connection.transaction().unwrap();
            apply_terminal_command_result(
                &transaction,
                &command_id,
                "canonical",
                superseded,
                false,
            )
            .unwrap();
            transaction.commit().unwrap();

            for table in [
                "messaging_local_commands",
                "messaging_command_outbox",
                "messaging_command_attempts",
                "messaging_interaction_intents",
            ] {
                let state: String = connection
                    .query_row(
                        &format!("SELECT state FROM {table} WHERE command_id = ?1"),
                        params![command_id],
                        |row| row.get(0),
                    )
                    .unwrap();
                assert_eq!(state, canonical, "table {table}");
            }
        }
    }

    fn prepare_non_message_test_command(store: &MessagingStore, member: bool) -> &'static str {
        let command_id = if member {
            "member-command"
        } else {
            "conversation-command"
        };
        store
            .connection()
            .unwrap()
            .execute(
                "INSERT INTO messaging_authority_heads(
                    conversation_id, event_sequence, event_hash, updated_at_unix_ms
                 ) VALUES ('conversation-1', 1, ?1, 10)",
                params![vec![7_u8; 32]],
            )
            .unwrap();
        let sender = crate::model::chat::CryptoEndpoint {
            ptid: "ptid:alice".to_string(),
            device_id: "alice-device".to_string(),
        };
        if member {
            store
                .persist_member_authority_command(
                    &crate::model::chat::ConversationMemberAuthorityCommand {
                        command_id: command_id.to_string(),
                        conversation_id: "conversation-1".to_string(),
                        operator: Some(sender),
                        target_ptid: "ptid:bob".to_string(),
                        action: crate::model::chat::ConversationMemberAuthorityAction::UpdateMember
                            as i32,
                        authority_station_peer_id: "station-local".to_string(),
                        federation_id: "federation-1".to_string(),
                        authority_sequence: 1,
                        authority_hash: vec![7; 32],
                        client_timestamp: Some(prost_types::Timestamp {
                            seconds: 1,
                            nanos: 0,
                        }),
                        ..Default::default()
                    },
                )
                .unwrap();
        } else {
            let command = ChatCommand {
                command_id: command_id.to_string(),
                conversation_id: "conversation-1".to_string(),
                sender: Some(sender),
                authority_station_peer_id: "station-local".to_string(),
                delivery_plan_sha256: vec![7; 32],
                payload: Some(chat_command::Payload::UpdateConversation(
                    crate::model::chat::UpdateConversationIntent {
                        name: Some("renamed group".to_string()),
                        ..Default::default()
                    },
                )),
                ..Default::default()
            };
            store
                .persist_conversation_command(&ConversationCommandCommit {
                    command: &command,
                    expected_authority_sequence: 1,
                    expected_authority_hash: &[7; 32],
                    created_at_unix_ms: 10,
                })
                .unwrap();
        }
        command_id
    }

    #[test]
    fn core_member_authority_adapter_commits_the_exact_local_intent() {
        let store = MessagingStore::in_memory().unwrap();
        let command_id = prepare_non_message_test_command(&store, true);
        let command = store.next_command(1_000).unwrap().unwrap();
        store
            .mark_command_submitted(command_id, &command.command_bytes, 0)
            .unwrap();
        <MessagingStore as MessagingRepository>::persist_claimed_item(
            &store,
            "member-item",
            "member-event",
            "conversation-1",
            1,
            1,
            &[3; 32],
            b"verified-member-delivery",
            1_000,
        )
        .unwrap();
        let projection = core_conversation_projection(ConversationProjection {
            conversation_id: "conversation-1".to_string(),
            authority_station_id: "station-local".to_string(),
            federation_id: "federation-1".to_string(),
            kind: ConversationKind::Group as i32,
            name: "Group".to_string(),
            description: String::new(),
            avatar_object_id: String::new(),
            owner_ptid: "ptid:alice".to_string(),
            members: vec![
                ConversationMemberProjection {
                    ptid: "ptid:alice".to_string(),
                    role: MemberRole::Owner as i32,
                    home_station_peer_id: "station-local".to_string(),
                    muted: false,
                    muted_until_unix_ms: None,
                },
                ConversationMemberProjection {
                    ptid: "ptid:bob".to_string(),
                    role: MemberRole::Member as i32,
                    home_station_peer_id: "station-local".to_string(),
                    muted: false,
                    muted_until_unix_ms: None,
                },
            ],
            membership_epoch: 1,
            mls_epoch: 0,
            active: true,
            updated_at_unix_ms: 1_000,
        });
        let commit = CoreMemberAuthorityReceiveCommit {
            state: CoreConversationStateReceiveCommit {
                item_id: "member-item",
                event_id: "member-event",
                conversation_id: "conversation-1",
                event_sequence: 2,
                lane_sequence: 1,
                consumer_epoch: 1,
                payload_sha256: &[3; 32],
                event_hash: &[8; 32],
                previous_event_hash: &[7; 32],
                projection: &projection,
                receipt_id: "member-receipt",
                receipt_bytes: b"member-receipt",
                consumed_at_unix_ms: 1_000,
            },
            command_id,
            operator_ptid: "ptid:alice",
            operator_device_id: "alice-device",
            action: crate::model::chat::ConversationMemberAuthorityAction::UpdateMember as i32,
            target_ptid: "ptid:bob",
        };

        assert_eq!(
            <MessagingStore as MessagingRepository>::commit_member_authority_state(
                &store, &commit,
            )
            .unwrap(),
            CoreReceiveCommitResult::Committed,
        );
        let state: String = store
            .connection()
            .unwrap()
            .query_row(
                "SELECT state FROM messaging_member_authority_intents
                 WHERE command_id = ?1",
                params![command_id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(state, "committed");
        assert_eq!(store.lane_checkpoint().unwrap(), (1, 1));
    }

    #[test]
    fn conversation_mutation_readback_mismatch_rolls_back_lane_and_local_intent() {
        let store = MessagingStore::in_memory().unwrap();
        let command_id = prepare_non_message_test_command(&store, false);
        store
            .install_test_conversation_projection("conversation-1", 1, 0)
            .unwrap();
        let command = store.next_command(1_000).unwrap().unwrap();
        store
            .mark_command_submitted(command_id, &command.command_bytes, 0)
            .unwrap();
        store
            .persist_claimed_item(
                "mutation-item",
                "mutation-event",
                "conversation-1",
                1,
                1,
                &[3; 32],
                b"verified-delivery",
                1_000,
            )
            .unwrap();
        let mut commit = ConversationMutationReceiveCommit {
            item_id: "mutation-item",
            event_id: "mutation-event",
            conversation_id: "conversation-1",
            command_id,
            event_sequence: 2,
            lane_sequence: 1,
            consumer_epoch: 1,
            payload_sha256: &[3; 32],
            event_hash: &[8; 32],
            previous_event_hash: &[7; 32],
            membership_epoch: 1,
            mls_epoch: 0,
            mutation: ConversationMutation::Update {
                name: Some("contradiction"),
                description: None,
                avatar_object_id: None,
            },
            receipt_id: "mutation-receipt",
            receipt_bytes: b"receipt",
            consumed_at_unix_ms: 1_000,
        };
        assert_eq!(
            store
                .commit_conversation_mutation_event(&commit)
                .unwrap_err(),
            "messaging Conversation command readback mismatch",
        );
        assert_eq!(store.lane_checkpoint().unwrap(), (0, 0));
        assert_eq!(
            store.authority_head("conversation-1").unwrap(),
            (1, vec![7; 32])
        );
        assert_eq!(
            store.command_status(command_id).unwrap().unwrap().state,
            "submitted"
        );
        assert_eq!(
            store.conversation_projections().unwrap()[0].name,
            "test group"
        );
        assert!(!store
            .consumption_marker_matches("mutation-item", &[3; 32])
            .unwrap());
        assert!(store.next_delivery_receipt().unwrap().is_none());
        commit.mutation = ConversationMutation::Update {
            name: Some("renamed group"),
            description: None,
            avatar_object_id: None,
        };
        assert_eq!(
            store.commit_conversation_mutation_event(&commit).unwrap(),
            ReceiveCommitResult::Committed,
        );
        assert_eq!(
            store.commit_conversation_mutation_event(&commit).unwrap(),
            ReceiveCommitResult::AlreadyCommitted,
        );
        assert_eq!(store.lane_checkpoint().unwrap(), (1, 1));
        assert_eq!(
            store.command_status(command_id).unwrap().unwrap().state,
            "committed"
        );
        assert_eq!(
            store.conversation_projections().unwrap()[0].name,
            "renamed group"
        );
    }

    #[test]
    fn non_message_command_retry_and_result_settle_the_exact_intent_owner() {
        for member in [false, true] {
            let store = MessagingStore::in_memory().unwrap();
            let command_id = prepare_non_message_test_command(&store, member);
            let command = store.next_command(1_000).unwrap().unwrap();
            store
                .mark_command_retry(command_id, &command.command_bytes, 0, 1_010, "network")
                .unwrap();
            let retry = store.next_command(1_010).unwrap().unwrap();
            assert_eq!(retry.command_bytes, command.command_bytes);
            store
                .mark_command_submitted(command_id, &retry.command_bytes, retry.attempt_count)
                .unwrap();
            let submitted = store.submitted_commands().unwrap().remove(0);
            let mut reconciliation = CommandReconciliation {
                command_id: command_id.to_string(),
                conversation_id: submitted.conversation_id,
                command_bytes: submitted.command_bytes,
                command_sha256: submitted.command_sha256,
                disposition: CommandReconciliationDisposition::NotFound,
            };
            store
                .apply_command_reconciliations(&[reconciliation.clone()], 1_020)
                .unwrap();
            let exact_retry = store.next_command(1_020).unwrap().unwrap();
            assert_eq!(exact_retry.command_bytes, command.command_bytes);
            store
                .mark_command_submitted(
                    command_id,
                    &exact_retry.command_bytes,
                    exact_retry.attempt_count,
                )
                .unwrap();
            reconciliation.disposition = CommandReconciliationDisposition::Accepted;
            store
                .apply_command_reconciliations(&[reconciliation], 1_030)
                .unwrap();
            let table = if member {
                "messaging_member_authority_intents"
            } else {
                "messaging_conversation_command_intents"
            };
            let state: String = store
                .connection()
                .unwrap()
                .query_row(
                    &format!("SELECT state FROM {table} WHERE command_id = ?1"),
                    params![command_id],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(state, "committed");
            assert_eq!(
                store.authority_head("conversation-1").unwrap(),
                (1, vec![7; 32])
            );
            assert_eq!(store.lane_checkpoint().unwrap(), (0, 0));
        }
    }

    #[test]
    fn non_message_command_terminal_transitions_preserve_owner_and_rollback_conflicts() {
        for member in [false, true] {
            for superseded in [false, true] {
                let store = MessagingStore::in_memory().unwrap();
                let command_id = prepare_non_message_test_command(&store, member);
                let command = store.next_command(1_000).unwrap().unwrap();
                if superseded {
                    store
                        .mark_command_superseded(command_id, &command.command_bytes, 0)
                        .unwrap();
                } else {
                    store
                        .mark_command_failed(command_id, &command.command_bytes, 0, "forbidden")
                        .unwrap();
                }
                let table = if member {
                    "messaging_member_authority_intents"
                } else {
                    "messaging_conversation_command_intents"
                };
                let state: String = store
                    .connection()
                    .unwrap()
                    .query_row(
                        &format!("SELECT state FROM {table} WHERE command_id = ?1"),
                        params![command_id],
                        |row| row.get(0),
                    )
                    .unwrap();
                assert_eq!(state, if superseded { "superseded" } else { "failed" });
            }
        }
        let store = MessagingStore::in_memory().unwrap();
        let command_id = prepare_non_message_test_command(&store, false);
        let command = store.next_command(1_000).unwrap().unwrap();
        store
            .connection()
            .unwrap()
            .execute(
                "INSERT INTO messaging_member_authority_intents(
                command_id, conversation_id, action, target_ptid, state, created_at_unix_ms
             ) VALUES (?1, 'conversation-1', 1, 'ptid:bob', 'prepared', 10)",
                params![command_id],
            )
            .unwrap();
        assert!(store
            .mark_command_submitted(command_id, &command.command_bytes, 0)
            .is_err());
        assert_eq!(
            store.next_command(1_000).unwrap().unwrap().command_bytes,
            command.command_bytes
        );
        let state: String = store
            .connection()
            .unwrap()
            .query_row(
                "SELECT state FROM messaging_conversation_command_intents WHERE command_id = ?1",
                params![command_id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(state, "prepared");
    }

    #[test]
    fn attachment_transfer_checkpoint_is_exact_and_durable() {
        let store = MessagingStore::in_memory().unwrap();
        let transfer = attachment_transfer();
        assert!(store.create_attachment_transfer(&transfer).unwrap());
        assert!(!store.create_attachment_transfer(&transfer).unwrap());

        let mut conflicting = transfer.clone();
        conflicting.message_id = "message-conflict".to_string();
        assert!(store.create_attachment_transfer(&conflicting).is_err());

        store
            .update_attachment_transfer_progress(
                &transfer.attachment_id,
                2,
                "upload-1",
                7,
                &[1],
                1,
                20,
                8,
                11,
            )
            .unwrap();
        let persisted = store
            .attachment_transfer(&transfer.attachment_id)
            .unwrap()
            .unwrap();
        assert_eq!(persisted.state, 2);
        assert_eq!(persisted.upload_id, "upload-1");
        assert_eq!(persisted.generation, 7);
        assert_eq!(persisted.completed_chunk_bitmap, vec![1]);
        assert_eq!(persisted.object_key, vec![2; 32]);
        assert_eq!(persisted.base_nonce, vec![0; 12]);
        assert_eq!(persisted.attempt_count, 1);
        assert_eq!(persisted.next_attempt_at_unix_ms, 20);
        assert_eq!(persisted.last_error_code, 8);
    }

    #[test]
    fn malformed_attachment_checkpoint_can_be_terminalized() {
        let store = MessagingStore::in_memory().unwrap();
        let transfer = attachment_transfer();
        assert!(store.create_attachment_transfer(&transfer).unwrap());
        store
            .connection()
            .unwrap()
            .execute(
                "UPDATE messaging_attachment_transfers
                 SET completed_chunk_bitmap = X''
                 WHERE attachment_id = ?1",
                params![transfer.attachment_id],
            )
            .unwrap();

        store
            .terminalize_attachment_transfer(
                &transfer.attachment_id,
                1,
                AttachmentTransferErrorCode::IntegrityFailed as i32,
                12,
            )
            .unwrap();
        let persisted = store
            .attachment_transfer(&transfer.attachment_id)
            .unwrap()
            .unwrap();
        assert_eq!(persisted.state, AttachmentTransferState::Terminal as i32);
        assert!(persisted.completed_chunk_bitmap.is_empty());
        assert_eq!(
            persisted.last_error_code,
            AttachmentTransferErrorCode::IntegrityFailed as i32
        );
    }

    #[test]
    fn completed_upload_preserves_private_mime_with_canonical_transport_type() {
        let store = MessagingStore::in_memory().unwrap();
        let metadata = test_attachment_metadata("attachment-1");
        let descriptor = metadata.object.clone().unwrap();
        assert_eq!(metadata.mime_type, "text/plain");
        assert_eq!(descriptor.media_type, "application/octet-stream");
        let upload_spec = EncryptedObjectUploadSpec {
            ciphertext_size: descriptor.ciphertext_size,
            ciphertext_sha256: descriptor.ciphertext_sha256.clone(),
            media_type: descriptor.media_type.clone(),
            chunk_size: descriptor.chunk_size,
            chunk_count: descriptor.chunk_count,
            encryption_suite: descriptor.encryption_suite,
            tag_size: descriptor.tag_size,
            nonce_strategy: descriptor.nonce_strategy,
            chunk_ciphertext_sha256: descriptor.chunk_ciphertext_sha256.clone(),
        };
        let mut transfer = attachment_transfer();
        transfer.plaintext_size = metadata.plaintext_size;
        transfer.chunk_size = descriptor.chunk_size;
        transfer.object_key = metadata.object_key.clone();
        transfer.base_nonce = metadata.base_nonce.clone();
        transfer.descriptor_sha256 = attachment_transfer::upload_commitment_fields(
            &transfer.conversation_id,
            &transfer.message_id,
            &transfer.attachment_id,
            &transfer.authority_station_id,
            &upload_spec,
        )
        .to_vec();
        let draft = PendingMessageDraft {
            conversation_id: transfer.conversation_id.clone(),
            conversation_kind: ConversationKind::Group as i32,
            message_id: transfer.message_id.clone(),
            sender_ptid: "ptid:alice".to_string(),
            sender_device_id: "alice-device".to_string(),
            send_intent_id: String::new(),
            plaintext: String::new(),
            reply_to_message_id: String::new(),
            thread_root_message_id: String::new(),
            attachments: Vec::new(),
            attempt_count: 0,
            created_at_unix_ms: 10,
            mentions: Default::default(),
        };
        store
            .create_message_draft_with_uploads(
                &draft,
                &[PendingAttachmentUpload {
                    transfer: transfer.clone(),
                    filename: metadata.filename.clone(),
                    mime_type: metadata.mime_type.clone(),
                    plaintext_sha256: metadata.plaintext_sha256.clone(),
                    content_kind: metadata.content_kind,
                    duration_ms: metadata.duration_ms,
                }],
            )
            .unwrap();
        transfer.state = AttachmentTransferState::Transferring as i32;
        transfer.upload_id = "upload-1".to_string();
        transfer.generation = 1;
        transfer.completed_chunk_bitmap = vec![1];
        store
            .update_attachment_transfer_progress(
                &transfer.attachment_id,
                transfer.state,
                &transfer.upload_id,
                transfer.generation,
                &transfer.completed_chunk_bitmap,
                transfer.attempt_count,
                0,
                0,
                11,
            )
            .unwrap();

        store
            .complete_attachment_upload(&transfer, &descriptor, 12)
            .unwrap();

        let completed = store.message_draft(&transfer.message_id).unwrap().unwrap();
        assert_eq!(completed.attachments.len(), 1);
        assert_eq!(completed.attachments[0].mime_type, "text/plain");
        assert_eq!(
            completed.attachments[0].object.as_ref().unwrap().media_type,
            "application/octet-stream"
        );
    }

    #[test]
    fn completed_sender_attachment_source_requires_projection_and_completed_upload() {
        let store = MessagingStore::in_memory().unwrap();
        let transfer = attachment_transfer();
        let plaintext_sha256 = vec![3_u8; 32];
        let connection = store.connection().unwrap();
        connection
            .execute(
                "INSERT INTO messaging_pending_messages(
                    conversation_id, conversation_kind, message_id,
                    sender_ptid, sender_device_id, plaintext,
                    reply_to_message_id, thread_root_message_id, state,
                    attempt_count, next_attempt_at_unix_ms, last_error_code,
                    created_at_unix_ms
                 ) VALUES (
                    ?1, 2, ?2, 'ptid:alice', 'alice-device', '',
                    '', '', 'submitted', 0, 0, '', 10
                 )",
                params![transfer.conversation_id, transfer.message_id],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO messaging_attachment_drafts(
                    attachment_id, conversation_id, message_id, filename,
                    mime_type, plaintext_sha256, descriptor_bytes, created_at_unix_ms
                 ) VALUES (?1, ?2, ?3, 'proof.txt', 'text/plain', ?4, X'01', 10)",
                params![
                    transfer.attachment_id,
                    transfer.conversation_id,
                    transfer.message_id,
                    plaintext_sha256,
                ],
            )
            .unwrap();
        drop(connection);
        assert!(store.create_attachment_transfer(&transfer).unwrap());
        assert!(store
            .completed_sender_attachment_source(&transfer.attachment_id)
            .unwrap()
            .is_none());
        store
            .connection()
            .unwrap()
            .execute(
                "UPDATE messaging_attachment_transfers SET state = ?2
                 WHERE attachment_id = ?1",
                params![
                    transfer.attachment_id,
                    AttachmentTransferState::Complete as i32,
                ],
            )
            .unwrap();

        assert!(store
            .completed_sender_attachment_source(&transfer.attachment_id)
            .unwrap()
            .is_none());

        store
            .connection()
            .unwrap()
            .execute(
                "DELETE FROM messaging_pending_messages
                 WHERE conversation_id = ?1 AND message_id = ?2",
                params![transfer.conversation_id, transfer.message_id],
            )
            .unwrap();
    }

    #[test]
    fn descriptor_backed_upload_reconciles_stale_terminal_state() {
        let store = MessagingStore::in_memory().unwrap();
        let mut transfer = attachment_transfer();
        transfer.state = AttachmentTransferState::Terminal as i32;
        transfer.next_attempt_at_unix_ms = 20;
        transfer.last_error_code = AttachmentTransferErrorCode::PartConflict as i32;
        assert!(store.create_attachment_transfer(&transfer).unwrap());
        store
            .connection()
            .unwrap()
            .execute(
                "INSERT INTO messaging_attachment_drafts(
                    attachment_id, conversation_id, message_id, filename,
                    mime_type, plaintext_sha256, descriptor_bytes, created_at_unix_ms
                 ) VALUES (?1, ?2, ?3, 'proof.txt', 'text/plain', ?4, ?5, 10)",
                params![
                    transfer.attachment_id,
                    transfer.conversation_id,
                    transfer.message_id,
                    vec![3_u8; 32],
                    vec![4_u8],
                ],
            )
            .unwrap();

        assert_eq!(store.reconcile_completed_attachment_uploads().unwrap(), 1);
        let reconciled = store
            .attachment_transfer(&transfer.attachment_id)
            .unwrap()
            .unwrap();
        assert_eq!(reconciled.state, AttachmentTransferState::Complete as i32);
        assert_eq!(reconciled.next_attempt_at_unix_ms, 0);
        assert_eq!(reconciled.last_error_code, 0);
        assert_eq!(store.reconcile_completed_attachment_uploads().unwrap(), 0);
    }

    #[test]
    fn direct_send_failure_rolls_back_command_projection_and_ratchet() {
        let store = MessagingStore::in_memory().unwrap();
        let mut session = direct_session(0);
        session.session_id = "overflow-session".to_string();
        session.ratchet.session_id = session.session_id.clone();
        session.key = DirectSessionKey::new(
            "conversation-1",
            CryptoEndpoint::new("ptid:alice", "alice-device").unwrap(),
            CryptoEndpoint::new("ptid:bob", "bob-device").unwrap(),
            u64::MAX,
        )
        .unwrap();
        let private_content =
            crate::messaging::encode_message_private_content("must roll back", &[]).unwrap();
        let result = store.persist_direct_send(&DirectSendCommit {
            command_bytes: b"exact bytes",
            expected_authority_sequence: 0,
            expected_authority_hash: &[],
            advanced_sessions: &[session],
            session_inits: &[],
            projection: PendingSenderProjection {
                command_id: "command-overflow",
                conversation_id: "conversation-1",
                conversation_kind: 1,
                message_id: "message-overflow",
                sender_ptid: "ptid:alice",
                sender_device_id: "alice-device",
                plaintext: "must roll back",
                reply_to_message_id: "",
                thread_root_message_id: "",
                attachments: &[],
                private_content: &private_content,
                delivery_plan_sha256: &[1; 32],
                created_at_unix_ms: 10,
                required_device_count: 0,
            },
        });
        assert!(result.is_err());
        let connection = store.connection().unwrap();
        for table in [
            "direct_sessions",
            "messaging_local_commands",
            "messaging_command_outbox",
            "messaging_pending_messages",
            "messaging_command_attempts",
        ] {
            let count: i64 = connection
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                    row.get(0)
                })
                .unwrap();
            assert_eq!(count, 0, "table {table}");
        }
    }

    #[test]
    fn self_direct_outbound_send_with_zero_sessions_is_persisted() {
        let store = MessagingStore::in_memory().unwrap();
        let private_content =
            crate::messaging::encode_message_private_content("note to self", &[]).unwrap();
        let plan_sha = [7u8; 32];
        let result = store.persist_direct_outbound_send(&DirectOutboundSendCommit {
            command_bytes: b"self-direct public-event command",
            expected_authority_sequence: 0,
            expected_authority_hash: &[],
            session_advances: &[],
            projection: CorePendingSenderProjection {
                command_id: "command-self",
                conversation_id: "direct-self-abcdef0123456789",
                conversation_kind: 1,
                message_id: "message-self",
                sender_ptid: "ptid:alice",
                sender_device_id: "alice-device",
                plaintext: "note to self",
                reply_to_message_id: "",
                thread_root_message_id: "",
                attachments: &[],
                private_content: &private_content,
                delivery_plan_sha256: &plan_sha,
                created_at_unix_ms: 10,
                required_device_count: 0,
            },
        });
        assert!(result.is_ok(), "self-direct send should persist: {result:?}");

        {
            let connection = store.connection().unwrap();
            for table in [
                "messaging_local_commands",
                "messaging_command_outbox",
                "messaging_pending_messages",
                "messaging_command_attempts",
            ] {
                let count: i64 = connection
                    .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                        row.get(0)
                    })
                    .unwrap();
                assert_eq!(count, 1, "table {table}");
            }
            // Public-event-only delivery must not create a peer session row.
            let session_count: i64 = connection
                .query_row("SELECT COUNT(*) FROM direct_sessions", [], |row| {
                    row.get(0)
                })
                .unwrap();
            assert_eq!(session_count, 0);
            // The prepared command promotes the logical message to pending.
            let pending_state: String = connection
                .query_row(
                    "SELECT state FROM messaging_pending_messages WHERE message_id = ?1",
                    params!["message-self"],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(pending_state, "pending");
        }
    }

    #[test]
    fn peer_direct_outbound_send_without_session_advances_is_rejected() {
        let store = MessagingStore::in_memory().unwrap();
        let private_content =
            crate::messaging::encode_message_private_content("hello bob", &[]).unwrap();
        let plan_sha = [7u8; 32];
        let result = store.persist_direct_outbound_send(&DirectOutboundSendCommit {
            command_bytes: b"peer command missing sessions",
            expected_authority_sequence: 0,
            expected_authority_hash: &[],
            session_advances: &[],
            projection: CorePendingSenderProjection {
                command_id: "command-peer",
                conversation_id: "direct-pair",
                conversation_kind: 1,
                message_id: "message-peer",
                sender_ptid: "ptid:alice",
                sender_device_id: "alice-device",
                plaintext: "hello bob",
                reply_to_message_id: "",
                thread_root_message_id: "",
                attachments: &[],
                private_content: &private_content,
                delivery_plan_sha256: &plan_sha,
                created_at_unix_ms: 10,
                required_device_count: 1,
            },
        });
        let error = result.unwrap_err();
        assert!(
            error.contains("session advances for planned recipients"),
            "unexpected error: {error}"
        );
        let connection = store.connection().unwrap();
        let count: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM messaging_local_commands",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 0, "rejected send must roll back");
    }

    #[test]
    fn self_direct_outbound_send_without_command_bytes_is_rejected() {
        let store = MessagingStore::in_memory().unwrap();
        let private_content =
            crate::messaging::encode_message_private_content("note to self", &[]).unwrap();
        let plan_sha = [7u8; 32];
        let result = store.persist_direct_outbound_send(&DirectOutboundSendCommit {
            command_bytes: &[],
            expected_authority_sequence: 0,
            expected_authority_hash: &[],
            session_advances: &[],
            projection: CorePendingSenderProjection {
                command_id: "command-empty",
                conversation_id: "direct-self-abcdef0123456789",
                conversation_kind: 1,
                message_id: "message-empty",
                sender_ptid: "ptid:alice",
                sender_device_id: "alice-device",
                plaintext: "note to self",
                reply_to_message_id: "",
                thread_root_message_id: "",
                attachments: &[],
                private_content: &private_content,
                delivery_plan_sha256: &plan_sha,
                created_at_unix_ms: 10,
                required_device_count: 0,
            },
        });
        let error = result.unwrap_err();
        assert!(error.contains("requires command bytes"), "unexpected error: {error}");
    }

    #[test]
    fn mls_send_persists_state_command_and_pending_projection_atomically() {
        let store = MessagingStore::in_memory().unwrap();
        let private_content =
            crate::messaging::encode_message_private_content("group plaintext", &[]).unwrap();
        store
            .persist_mls_send(&MlsSendCommit {
                command_bytes: b"exact MLS command",
                expected_authority_sequence: 0,
                expected_authority_hash: &[],
                session_state: b"advanced OpenMLS session",
                membership_epoch: 3,
                mls_epoch: 7,
                projection: PendingSenderProjection {
                    command_id: "group-command",
                    conversation_id: "group-1",
                    conversation_kind: 2,
                    message_id: "group-message",
                    sender_ptid: "ptid:alice",
                    sender_device_id: "alice-device",
                    plaintext: "group plaintext",
                    reply_to_message_id: "",
                    thread_root_message_id: "",
                    attachments: &[],
                    private_content: &private_content,
                    delivery_plan_sha256: &[1; 32],
                    created_at_unix_ms: 10,
                    required_device_count: 0,
                },
            })
            .unwrap();
        assert_eq!(
            store.load_mls_session_state("group-1").unwrap().unwrap(),
            b"advanced OpenMLS session"
        );
        assert_eq!(
            store.next_command(10).unwrap().unwrap().command_bytes,
            b"exact MLS command"
        );
        let connection = store.connection().unwrap();
        let pending: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM messaging_command_attempts
                 WHERE command_id = 'group-command'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(pending, 1);
    }

    #[test]
    fn draft_intent_is_projected_and_retried_with_durable_backoff() {
        let store = MessagingStore::in_memory().unwrap();
        let draft = PendingMessageDraft {
            conversation_id: "group-1".to_string(),
            conversation_kind: 2,
            message_id: "message-draft".to_string(),
            sender_ptid: "ptid:alice".to_string(),
            sender_device_id: "alice-device".to_string(),
            send_intent_id: String::new(),
            plaintext: "survives prepare failure".to_string(),
            reply_to_message_id: String::new(),
            thread_root_message_id: String::new(),
            attachments: Vec::new(),
            attempt_count: 0,
            created_at_unix_ms: 100,
            mentions: Default::default(),
        };
        store.create_message_draft(&draft).unwrap();
        assert_eq!(
            store.next_due_message_draft(100).unwrap(),
            Some(draft.clone())
        );
        let projection = store.conversation_message_projections("group-1").unwrap();
        assert_eq!(projection.len(), 1);
        assert_eq!(projection[0].message_id, "message-draft");
        assert_eq!(projection[0].state, "draft");
        assert_eq!(projection[0].plaintext, "survives prepare failure");

        store
            .schedule_message_draft_retry("group-1", "message-draft", 1_100, "prepare_failed")
            .unwrap();
        assert_eq!(store.next_due_message_draft(1_099).unwrap(), None);
        let retried = store.next_due_message_draft(1_100).unwrap().unwrap();
        assert_eq!(retried.attempt_count, 1);
        assert_eq!(retried.message_id, draft.message_id);
    }

    #[test]
    fn draft_mentions_round_trip_through_pending_row_and_union_projection() {
        use crate::messaging::private_content::MessageMentions;
        use crate::model::chat::MessageMention;

        let store = MessagingStore::in_memory().unwrap();
        let mentions = MessageMentions {
            mentions: vec![MessageMention {
                actor_ptid: "ptid:bob".to_string(),
                offset: 0,
                length: 4,
                display: "bob".to_string(),
            }],
            mention_all: true,
        };
        let draft = PendingMessageDraft {
            conversation_id: "group-1".to_string(),
            conversation_kind: ConversationKind::Group as i32,
            message_id: "message-mentions".to_string(),
            sender_ptid: "ptid:alice".to_string(),
            sender_device_id: "alice-device".to_string(),
            send_intent_id: String::new(),
            plaintext: "@bob hi".to_string(),
            reply_to_message_id: String::new(),
            thread_root_message_id: String::new(),
            attachments: Vec::new(),
            attempt_count: 0,
            created_at_unix_ms: 100,
            mentions: mentions.clone(),
        };
        store.create_message_draft(&draft).unwrap();

        assert_eq!(
            store.next_due_message_draft(100).unwrap().unwrap().mentions,
            mentions
        );
        let projection = store.conversation_message_projections("group-1").unwrap();
        assert_eq!(projection.len(), 1);
        assert_eq!(
            crate::messaging::private_content::decode_mentions_json(&projection[0].mentions_json),
            mentions
        );
    }

    #[test]
    fn send_intent_admission_is_idempotent_per_device() {
        let store = MessagingStore::in_memory().unwrap();
        let draft = PendingMessageDraft {
            conversation_id: "group-1".to_string(),
            conversation_kind: ConversationKind::Group as i32,
            message_id: "message-intent".to_string(),
            sender_ptid: "ptid:alice".to_string(),
            sender_device_id: "alice-device".to_string(),
            send_intent_id: "01JINTENT000000000000000001".to_string(),
            plaintext: "one action, one admission".to_string(),
            reply_to_message_id: String::new(),
            thread_root_message_id: String::new(),
            attachments: Vec::new(),
            attempt_count: 0,
            created_at_unix_ms: 100,
            mentions: Default::default(),
        };
        store.create_message_draft(&draft).unwrap();

        let admission = store
            .find_pending_message_admission("alice-device", &draft.send_intent_id)
            .unwrap()
            .expect("admission exists");
        assert_eq!(admission.message_id, "message-intent");
        assert_eq!(admission.state, "draft");
        assert!(admission.command_id.is_none());

        // Another device with the same intent value has no admission.
        assert!(store
            .find_pending_message_admission("other-device", &draft.send_intent_id)
            .unwrap()
            .is_none());

        // The durable uniqueness constraint blocks a second row for the
        // same (device, intent): the engine lock is not the only defence.
        let duplicate = PendingMessageDraft {
            message_id: "message-intent-duplicate".to_string(),
            ..draft.clone()
        };
        let error = store.create_message_draft(&duplicate).unwrap_err();
        assert!(
            error.contains("UNIQUE") || error.to_lowercase().contains("unique"),
            "expected unique constraint violation, got: {error}"
        );

        // Legacy/empty-intent rows remain allowed and never collide.
        let legacy = PendingMessageDraft {
            message_id: "legacy-message".to_string(),
            send_intent_id: String::new(),
            ..draft.clone()
        };
        store.create_message_draft(&legacy).unwrap();

        // The admission survives pending-row deletion (commit cleanup):
        // a late duplicate and the intent status query still resolve to the
        // same message instead of admitting a second one.
        store
            .connection()
            .unwrap()
            .execute(
                "DELETE FROM messaging_pending_messages
                 WHERE sender_device_id = ?1 AND send_intent_id = ?2",
                params!["alice-device", &draft.send_intent_id],
            )
            .unwrap();
        let after_commit = store
            .find_pending_message_admission("alice-device", &draft.send_intent_id)
            .unwrap()
            .expect("admission survives pending row deletion");
        assert_eq!(after_commit.message_id, "message-intent");
    }

    #[test]
    fn additive_schema_migration_real_sqlite_adds_send_intent_before_indexes() {
        // Regression for the startup failure "no such column:
        // send_intent_id" on a frozen-baseline database: the canonical
        // batch creates the partial unique index, so the additive column
        // migration must run first inside the same schema ensure.
        let store = MessagingStore::in_memory().unwrap();
        let connection = store.connection().unwrap();
        connection
            .execute_batch(
                "DROP INDEX uidx_messaging_pending_messages_send_intent;
                 ALTER TABLE messaging_pending_messages DROP COLUMN send_intent_id;",
            )
            .unwrap();

        migrate(&connection).unwrap();

        let has_column: bool = connection
            .prepare("PRAGMA table_info(messaging_pending_messages)")
            .unwrap()
            .query_map([], |row| row.get::<_, String>(1))
            .unwrap()
            .any(|name| name.as_deref() == Ok("send_intent_id"));
        assert!(has_column);

        let index_count: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master
                 WHERE type = 'index'
                   AND name = 'uidx_messaging_pending_messages_send_intent'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(index_count, 1);

        // Idempotent on a second ensure.
        migrate(&connection).unwrap();
    }

    #[test]
    fn recovery_export_excludes_pre_cut_conversations_and_messages() {
        let store = MessagingStore::in_memory().unwrap();
        let connection = store.connection().unwrap();
        for (conversation_id, authority_station_id, message_id) in [
            ("legacy-conversation", "", "legacy-message"),
            (
                "canonical-conversation",
                "station-authority",
                "canonical-message",
            ),
        ] {
            connection
                .execute(
                    "INSERT INTO messaging_conversations(
                        conversation_id, authority_station_id, federation_id,
                        kind, name, owner_ptid,
                        membership_epoch, mls_epoch, active, updated_at_unix_ms
                     ) VALUES (
                        ?1, ?2, 'federation-1',
                        1, '', 'ptid:alice', 1, 0, 1, 100
                     )",
                    params![conversation_id, authority_station_id],
                )
                .unwrap();
            connection
                .execute(
                    "INSERT INTO messaging_conversation_members(conversation_id, ptid, role, active)
                     VALUES (?1, 'ptid:alice', 3, 1), (?1, 'ptid:bob', 1, 1)",
                    params![conversation_id],
                )
                .unwrap();
            connection
                .execute(
                    "INSERT INTO messaging_message_projections(
                        conversation_id, event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext,
                        delivery_state, committed_at_unix_ms,
                        reply_to_message_id, edited_text, edited_at_unix_ms, retracted
                     ) VALUES (?1, ?2, 1, ?3, 'ptid:alice', 'alice-device',
                               'plaintext', 'consumed', 100,
                               NULL, NULL, NULL, 0)",
                    params![conversation_id, format!("event-{message_id}"), message_id],
                )
                .unwrap();
            connection
                .execute(
                    "INSERT INTO messaging_authority_events(
                        conversation_id, event_id, event_sequence,
                        event_hash, committed_at_unix_ms
                     ) VALUES (?1, ?2, 1, ?3, 100)",
                    params![
                        conversation_id,
                        format!("event-{message_id}"),
                        [7_u8; 32].as_slice(),
                    ],
                )
                .unwrap();
            connection
                .execute(
                    "INSERT INTO messaging_authority_heads(
                        conversation_id, event_sequence, event_hash, updated_at_unix_ms
                     ) VALUES (?1, 1, ?2, 100)",
                    params![conversation_id, [7_u8; 32].as_slice()],
                )
                .unwrap();
        }
        drop(connection);

        let archive = store
            .build_recovery_archive("ptid:alice", &[42; 32], 1)
            .unwrap();
        assert_eq!(archive.conversations.len(), 1);
        assert_eq!(
            archive.conversations[0].conversation_id,
            "canonical-conversation"
        );
        assert_eq!(archive.conversations[0].federation_id, "federation-1");
        assert_eq!(archive.messages.len(), 1);
        assert_eq!(archive.messages[0].message_id, "canonical-message");
        assert_eq!(archive.authority_heads.len(), 1);
        assert_eq!(
            archive.authority_heads[0].conversation_id,
            "canonical-conversation"
        );
        assert_eq!(archive.authority_heads[0].event_sequence, 1);
        assert_eq!(archive.authority_heads[0].event_hash, vec![7_u8; 32]);
    }

    #[test]
    fn recovery_export_waits_for_authority_head_before_including_hydrated_projection() {
        let store = MessagingStore::in_memory().unwrap();
        let projection = direct_conversation_projection();
        store
            .bootstrap_conversation_projection(&projection)
            .unwrap();

        let headless = store
            .build_recovery_archive("ptid:alice", &[42; 32], 1)
            .unwrap();
        assert!(headless.conversations.is_empty());
        assert!(headless.authority_heads.is_empty());

        store
            .install_test_authority_head(&projection.conversation_id, 1, &[7; 32])
            .unwrap();
        let verified = store
            .build_recovery_archive("ptid:alice", &[42; 32], 1)
            .unwrap();
        assert_eq!(verified.conversations.len(), 1);
        assert_eq!(
            verified.conversations[0].conversation_id,
            projection.conversation_id
        );
        assert_eq!(verified.authority_heads.len(), 1);
    }

    #[test]
    fn claimed_item_replay_requires_same_payload_hash() {
        let store = MessagingStore::in_memory().unwrap();
        let hash = [1_u8; 32];
        store
            .persist_claimed_item(
                "item-1",
                "event-1",
                "conversation-1",
                1,
                1,
                &hash,
                b"payload",
                10,
            )
            .unwrap();
        store
            .persist_claimed_item(
                "item-1",
                "event-1",
                "conversation-1",
                1,
                2,
                &hash,
                b"payload",
                20,
            )
            .unwrap();
        let changed = [2_u8; 32];
        let result = store.persist_claimed_item(
            "item-1",
            "event-1",
            "conversation-1",
            1,
            2,
            &changed,
            b"tampered",
            20,
        );
        assert!(result.is_err());
        let connection = store.connection().unwrap();
        let stored: Vec<u8> = connection
            .query_row(
                "SELECT payload_sha256 FROM messaging_inbox_items WHERE item_id = 'item-1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(stored, hash);
    }

    #[test]
    fn direct_session_survives_store_round_trip() {
        let store = MessagingStore::in_memory().unwrap();
        let session = direct_session(9);
        store.save_direct_session(&session).unwrap();
        let loaded = store
            .load_direct_session(&session.session_id)
            .unwrap()
            .unwrap();
        assert_eq!(loaded.key, session.key);
        assert_eq!(loaded.ratchet.n_recv, 9);
        assert_eq!(loaded.ratchet.root_key, session.ratchet.root_key);
        assert_eq!(
            loaded.ratchet.recv_chain_key,
            session.ratchet.recv_chain_key
        );
    }

    #[test]
    fn receive_commit_is_atomic_and_duplicate_is_idempotent() {
        let store = MessagingStore::in_memory().unwrap();
        let payload_hash = [8_u8; 32];
        store
            .persist_claimed_item(
                "item-1",
                "event-1",
                "conversation-1",
                1,
                3,
                &payload_hash,
                b"delivery",
                90,
            )
            .unwrap();
        let session = direct_session(4);
        let mut projection = projection();
        projection.attachments = vec![test_attachment_metadata("attachment-1")];
        let input = DirectReceiveCommit {
            item_id: "item-1",
            event_id: "event-1",
            conversation_id: "conversation-1",
            lane_sequence: 1,
            consumer_epoch: 3,
            payload_sha256: &payload_hash,
            event_hash: &[11; 32],
            previous_event_hash: &[],
            session: &session,
            new_skipped: &[],
            consumed_skipped: None,
            consumed_one_time_prekey_id: None,
            projection: &projection,
            reply_to_message_id: None,
            thread_root_message_id: None,
            receipt_id: "receipt-1",
            receipt_bytes: b"receipt",
            consumed_at_unix_ms: 100,
        };
        assert_eq!(
            store.commit_direct_receive(&input).unwrap(),
            ReceiveCommitResult::Committed
        );
        assert_eq!(
            store.commit_direct_receive(&input).unwrap(),
            ReceiveCommitResult::AlreadyCommitted
        );

        let connection = store.connection().unwrap();
        for table in [
            "direct_sessions",
            "messaging_message_projections",
            "messaging_attachment_projections",
            "messaging_message_search_fts",
            "messaging_consumption_markers",
            "messaging_lane_cursor",
            "messaging_authority_heads",
            "messaging_receipt_outbox",
        ] {
            let count: i64 = connection
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                    row.get(0)
                })
                .unwrap();
            assert_eq!(count, 1, "table {table}");
        }
        let state: String = connection
            .query_row(
                "SELECT state FROM messaging_inbox_items WHERE item_id = 'item-1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(state, "consumed");
    }

    #[test]
    fn received_mentions_persist_and_surface_on_every_projection_read() {
        use crate::messaging::private_content::{
            decode_mentions_json, encode_mentions_json, MessageMentions,
        };
        use crate::model::chat::MessageMention;

        let store = MessagingStore::in_memory().unwrap();
        let payload_hash = [12_u8; 32];
        store
            .persist_claimed_item(
                "item-mentions",
                "event-1",
                "conversation-1",
                1,
                2,
                &payload_hash,
                b"delivery",
                90,
            )
            .unwrap();
        let session = direct_session(2);
        let mentions = MessageMentions {
            mentions: vec![MessageMention {
                actor_ptid: "ptid:bob".to_string(),
                offset: 6,
                length: 4,
                display: "bob".to_string(),
            }],
            mention_all: false,
        };
        let mut projection = projection();
        projection.mentions = mentions.clone();
        let input = DirectReceiveCommit {
            item_id: "item-mentions",
            event_id: "event-1",
            conversation_id: "conversation-1",
            lane_sequence: 1,
            consumer_epoch: 2,
            payload_sha256: &payload_hash,
            event_hash: &[13; 32],
            previous_event_hash: &[],
            session: &session,
            new_skipped: &[],
            consumed_skipped: None,
            consumed_one_time_prekey_id: None,
            projection: &projection,
            reply_to_message_id: None,
            thread_root_message_id: None,
            receipt_id: "receipt-mentions",
            receipt_bytes: b"receipt",
            consumed_at_unix_ms: 100,
        };
        store.commit_direct_receive(&input).unwrap();

        let expected_json = encode_mentions_json(&mentions);
        // Scope the raw connection guard: the public projection methods
        // lock the same connection mutex and must not be called while the
        // guard is still held (std::sync::Mutex is not re-entrant).
        let stored_json: String = {
            let connection = store.connection().unwrap();
            connection
                .query_row(
                    "SELECT mentions_json FROM messaging_message_projections
                     WHERE message_id = 'message-1'",
                    [],
                    |row| row.get(0),
                )
                .unwrap()
        };
        assert_eq!(stored_json, expected_json);

        let full = store
            .conversation_message_projections("conversation-1")
            .unwrap();
        assert_eq!(full.len(), 1);
        assert_eq!(full[0].mentions_json, expected_json);
        assert_eq!(
            decode_mentions_json(&full[0].mentions_json).mentions,
            mentions.mentions
        );

        let page = store
            .conversation_message_page("conversation-1", None, 20)
            .unwrap();
        assert_eq!(page.messages.len(), 1);
        assert_eq!(page.messages[0].mentions_json, expected_json);
    }

    #[test]
    fn receive_failpoints_roll_back_crypto_projection_marker_cursor_and_receipt() {
        for fail_point in [
            ReceiveFailPoint::AfterCrypto,
            ReceiveFailPoint::AfterProjection,
            ReceiveFailPoint::AfterAttachments,
            ReceiveFailPoint::AfterSearch,
            ReceiveFailPoint::BeforeCommit,
        ] {
            let store = MessagingStore::in_memory().unwrap();
            store
                .connection()
                .unwrap()
                .execute(
                    "INSERT INTO messaging_one_time_prekeys(
                        prekey_id, private_key, state
                     ) VALUES (7, ?1, 'available')",
                    params![[7_u8; 32].as_slice()],
                )
                .unwrap();
            let payload_hash = [9_u8; 32];
            store
                .persist_claimed_item(
                    "item-1",
                    "event-1",
                    "conversation-1",
                    1,
                    1,
                    &payload_hash,
                    b"delivery",
                    90,
                )
                .unwrap();
            let session = direct_session(5);
            let mut projection = projection();
            projection.attachments = vec![test_attachment_metadata("attachment-1")];
            let input = DirectReceiveCommit {
                item_id: "item-1",
                event_id: "event-1",
                conversation_id: "conversation-1",
                lane_sequence: 1,
                consumer_epoch: 1,
                payload_sha256: &payload_hash,
                event_hash: &[11; 32],
                previous_event_hash: &[],
                session: &session,
                new_skipped: &[],
                consumed_skipped: None,
                consumed_one_time_prekey_id: Some(7),
                projection: &projection,
                reply_to_message_id: None,
                thread_root_message_id: None,
                receipt_id: "receipt-1",
                receipt_bytes: b"receipt",
                consumed_at_unix_ms: 100,
            };
            assert!(store
                .commit_direct_receive_inner(&input, fail_point)
                .is_err());
            let connection = store.connection().unwrap();
            for table in [
                "direct_sessions",
                "messaging_message_projections",
                "messaging_attachment_projections",
                "messaging_message_search_fts",
                "messaging_consumption_markers",
                "messaging_lane_cursor",
                "messaging_authority_heads",
                "messaging_receipt_outbox",
            ] {
                let count: i64 = connection
                    .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                        row.get(0)
                    })
                    .unwrap();
                assert_eq!(count, 0, "fail point {fail_point:?}, table {table}");
            }
            let state: String = connection
                .query_row(
                    "SELECT state FROM messaging_inbox_items WHERE item_id = 'item-1'",
                    [],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(state, "claimed");
            let prekey_state: String = connection
                .query_row(
                    "SELECT state FROM messaging_one_time_prekeys WHERE prekey_id = 7",
                    [],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(prekey_state, "available");
        }
    }

    #[test]
    fn subsumed_event_advances_lane_without_replaying_crypto_or_projection() {
        let store = MessagingStore::in_memory().unwrap();
        let payload_hash = [13_u8; 32];
        store
            .persist_claimed_item(
                "subsumed-item-1",
                "event-1",
                "conversation-1",
                1,
                1,
                &payload_hash,
                b"subsumed delivery",
                90,
            )
            .unwrap();
        store
            .connection()
            .unwrap()
            .execute(
                "INSERT INTO messaging_authority_heads(
                    conversation_id, event_sequence, event_hash, updated_at_unix_ms
                 ) VALUES ('conversation-1', 2, ?1, 90)",
                params![[22_u8; 32].as_slice()],
            )
            .unwrap();
        let session = direct_session(5);
        let projection = projection();
        let input = DirectReceiveCommit {
            item_id: "subsumed-item-1",
            event_id: "event-1",
            conversation_id: "conversation-1",
            lane_sequence: 1,
            consumer_epoch: 1,
            payload_sha256: &payload_hash,
            event_hash: &[11; 32],
            previous_event_hash: &[],
            session: &session,
            new_skipped: &[],
            consumed_skipped: None,
            consumed_one_time_prekey_id: None,
            projection: &projection,
            reply_to_message_id: None,
            thread_root_message_id: None,
            receipt_id: "subsumed-receipt-1",
            receipt_bytes: b"receipt",
            consumed_at_unix_ms: 100,
        };

        assert_eq!(
            store.commit_direct_receive(&input).unwrap(),
            ReceiveCommitResult::Committed
        );
        let connection = store.connection().unwrap();
        for table in ["direct_sessions", "messaging_message_projections"] {
            let count: i64 = connection
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                    row.get(0)
                })
                .unwrap();
            assert_eq!(count, 0, "subsumed event mutated {table}");
        }
        for table in [
            "messaging_consumption_markers",
            "messaging_lane_cursor",
            "messaging_receipt_outbox",
        ] {
            let count: i64 = connection
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                    row.get(0)
                })
                .unwrap();
            assert_eq!(count, 1, "subsumed event omitted {table}");
        }
        let head: (i64, Vec<u8>) = connection
            .query_row(
                "SELECT event_sequence, event_hash
                 FROM messaging_authority_heads WHERE conversation_id = 'conversation-1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(head, (2, vec![22_u8; 32]));
    }

    #[test]
    fn mls_receive_uses_same_atomic_projection_and_ack_boundary() {
        let store = MessagingStore::in_memory().unwrap();
        let payload_hash = [13_u8; 32];
        store
            .persist_claimed_item(
                "mls-item-1",
                "event-1",
                "conversation-1",
                1,
                1,
                &payload_hash,
                b"mls delivery",
                90,
            )
            .unwrap();
        let projection = projection();
        let input = MlsReceiveCommit {
            item_id: "mls-item-1",
            event_id: "event-1",
            conversation_id: "conversation-1",
            lane_sequence: 1,
            consumer_epoch: 1,
            payload_sha256: &payload_hash,
            event_hash: &[14; 32],
            previous_event_hash: &[],
            session_state: b"openmls session state",
            membership_epoch: 2,
            mls_epoch: 3,
            projection: &projection,
            reply_to_message_id: None,
            thread_root_message_id: None,
            receipt_id: "mls-receipt-1",
            receipt_bytes: b"receipt",
            consumed_at_unix_ms: 100,
        };
        assert_eq!(
            store.commit_mls_receive(&input).unwrap(),
            ReceiveCommitResult::Committed
        );
        assert_eq!(
            store.commit_mls_receive(&input).unwrap(),
            ReceiveCommitResult::AlreadyCommitted
        );
        assert_eq!(
            store
                .load_mls_session_state("conversation-1")
                .unwrap()
                .unwrap(),
            b"openmls session state"
        );
    }

    #[test]
    fn mls_receive_failure_rolls_back_session_and_common_receive_state() {
        let store = MessagingStore::in_memory().unwrap();
        let payload_hash = [15_u8; 32];
        store
            .persist_claimed_item(
                "mls-item-1",
                "event-1",
                "conversation-1",
                1,
                1,
                &payload_hash,
                b"mls delivery",
                90,
            )
            .unwrap();
        let projection = projection();
        let input = MlsReceiveCommit {
            item_id: "mls-item-1",
            event_id: "event-1",
            conversation_id: "conversation-1",
            lane_sequence: 1,
            consumer_epoch: 1,
            payload_sha256: &payload_hash,
            event_hash: &[16; 32],
            previous_event_hash: &[],
            session_state: b"openmls session state",
            membership_epoch: 2,
            mls_epoch: 3,
            projection: &projection,
            reply_to_message_id: None,
            thread_root_message_id: None,
            receipt_id: "mls-receipt-1",
            receipt_bytes: b"receipt",
            consumed_at_unix_ms: 100,
        };
        assert!(store
            .commit_mls_receive_inner(&input, ReceiveFailPoint::AfterCrypto)
            .is_err());
        let connection = store.connection().unwrap();
        for table in [
            "messaging_mls_groups",
            "messaging_message_projections",
            "messaging_consumption_markers",
            "messaging_lane_cursor",
            "messaging_authority_heads",
            "messaging_receipt_outbox",
        ] {
            let count: i64 = connection
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                    row.get(0)
                })
                .unwrap();
            assert_eq!(count, 0, "table {table}");
        }
    }

    #[test]
    fn recovery_staging_restores_history_and_clears_all_live_state() {
        let store = MessagingStore::in_memory().unwrap();
        persist_direct_command(&store, "old-command", b"command", 1).unwrap();
        store.save_direct_session(&direct_session(3)).unwrap();
        store
            .save_mls_actor_identity("ptid:alice", "alice-device", b"live MLS identity")
            .unwrap();
        store
            .populate_recovery_staging(&recovery_archive())
            .unwrap();
        let identity = IdentityKeyPair::from_seed(&[42; 32]);
        let fresh = generate_fresh_device_identity("ptid:alice", identity.seed_bytes(), 3).unwrap();
        let fresh_device_id = fresh
            .enrollment
            .certificate
            .device
            .as_ref()
            .unwrap()
            .device_id
            .clone();
        store.install_fresh_device_identity(&fresh).unwrap();

        let exported = store
            .build_recovery_archive("ptid:alice", &[42; 32], 3)
            .unwrap();
        assert_eq!(exported, recovery_archive());
        assert_eq!(
            store.authority_head("restored-conversation").unwrap(),
            (9, vec![9; 32])
        );
        let floors = store
            .load_retention_floors(&ChatStorageScope {
                station_peer_id: "station-local".to_string(),
                actor_ptid: "ptid:alice".to_string(),
                device_id: fresh_device_id,
            })
            .unwrap();
        assert_eq!(floors.len(), 1);
        assert_eq!(floors[0].pruned_through_sequence, 6);
        let restored = store
            .message_projection("restored-conversation", "restored-message")
            .unwrap()
            .unwrap()
            .0;
        assert_eq!(
            restored.attachments,
            vec![test_attachment_metadata("attachment-1")]
        );
        let retracted = store
            .message_projection("restored-conversation", "redacted-message")
            .unwrap()
            .unwrap()
            .0;
        assert!(retracted.retracted);
        assert!(retracted.plaintext.is_empty());
        assert!(retracted.attachments.is_empty());
        assert_eq!(
            store
                .search_message_projections(
                    "restored-conversation",
                    "restored plaintext",
                    None,
                    10,
                )
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            store
                .search_message_projections("restored-conversation", "report.txt", None, 10,)
                .unwrap()
                .len(),
            1
        );
        assert!(store
            .search_message_projections("other-conversation", "report.txt", None, 10)
            .unwrap()
            .is_empty());
        let connection = store.connection().unwrap();
        for table in [
            "direct_sessions",
            "direct_skipped_message_keys",
            "messaging_mls_actor_identity",
            "messaging_mls_groups",
            "messaging_mls_join_provider_pool",
            "messaging_mls_applied_transitions",
            "messaging_local_commands",
            "messaging_command_outbox",
            "messaging_pending_messages",
            "messaging_command_attempts",
            "messaging_inbox_items",
            "messaging_consumption_markers",
            "messaging_lane_cursor",
            "messaging_receipt_outbox",
        ] {
            let count: i64 = connection
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                    row.get(0)
                })
                .unwrap();
            assert_eq!(count, 0, "live table {table}");
        }
    }

    #[test]
    fn in_place_recovery_preserves_device_continuity_without_restoring_sessions() {
        let source = MessagingStore::in_memory().unwrap();
        let actor_identity = IdentityKeyPair::from_seed(&[42; 32]);
        let device_identity =
            generate_fresh_device_identity("ptid:alice", actor_identity.seed_bytes(), 3).unwrap();
        let device_id = device_identity
            .enrollment
            .certificate
            .device
            .as_ref()
            .unwrap()
            .device_id
            .clone();
        source
            .install_fresh_device_identity(&device_identity)
            .unwrap();
        source.complete_device_enrollment(&device_id).unwrap();
        source
            .install_fresh_prekey_bundle(7, &[7; 32], &[(1, [1; 32]), (2, [2; 32])], 100)
            .unwrap();
        source.complete_prekey_publication(7).unwrap();
        source.consume_one_time_prekey(1).unwrap();
        source
            .save_mls_actor_identity("ptid:alice", &device_id, b"MLS actor identity")
            .unwrap();
        MlsKeyPackageRepository::install_fresh_mls_key_packages(
            &source,
            &[b"MLS KeyPackage".to_vec()],
            b"MLS join provider pool",
            101,
        )
        .unwrap();
        let package_id = hex::encode(Sha256::digest(b"MLS KeyPackage"));
        MlsKeyPackageRepository::complete_mls_key_package_publication(&source, &package_id)
            .unwrap();
        source.save_direct_session(&direct_session(3)).unwrap();
        source
            .save_mls_session_state("restored-conversation", b"live MLS group", 3, 3, 102)
            .unwrap();
        {
            let connection = source.connection().unwrap();
            connection
                .execute(
                    "INSERT INTO messaging_lane_cursor(
                        id, lane_sequence, consumer_epoch, updated_at_unix_ms
                     ) VALUES(1, 12, 4, 103)",
                    [],
                )
                .unwrap();
            connection
                .execute(
                    "INSERT INTO messaging_consumption_markers(
                        item_id, event_id, conversation_id,
                        payload_sha256, consumed_at_unix_ms
                     ) VALUES('item-12', 'event-12', 'restored-conversation', ?1, 103)",
                    params![[8_u8; 32].as_slice()],
                )
                .unwrap();
            connection
                .execute(
                    "INSERT INTO messaging_authority_heads(
                        conversation_id, event_sequence, event_hash, updated_at_unix_ms
                     ) VALUES('restored-conversation', 12, ?1, 103)",
                    params![[12_u8; 32].as_slice()],
                )
                .unwrap();
            connection
                .execute(
                    "INSERT INTO messaging_mls_retired_checkpoints(
                        conversation_id, transition_id, event_id,
                        retirement_sequence, retirement_hash,
                        endpoint_ptid, endpoint_device_id,
                        membership_epoch, mls_epoch, retired_at_unix_ms
                     ) VALUES(
                        'retired-conversation', 'transition-12', 'event-12',
                        12, ?1, 'ptid:alice', ?2, 4, 4, 103
                     )",
                    params![[12_u8; 32].as_slice(), device_id],
                )
                .unwrap();
        }

        let staging = MessagingStore::in_memory().unwrap();
        staging
            .populate_recovery_staging(&recovery_archive())
            .unwrap();
        staging
            .install_fresh_device_identity(&device_identity)
            .unwrap();
        staging
            .install_in_place_recovery_continuity_from(&source, &device_identity)
            .unwrap();

        assert_eq!(staging.pending_device_enrollment().unwrap(), None);
        assert_eq!(staging.lane_checkpoint().unwrap(), (12, 4));
        assert!(staging
            .consumption_marker_matches("item-12", &[8; 32])
            .unwrap());
        assert_eq!(
            staging.authority_head("restored-conversation").unwrap(),
            (12, vec![12; 32])
        );
        assert_eq!(staging.load_signed_prekey(7).unwrap(), [7; 32]);
        assert!(staging.load_one_time_prekey(1).is_err());
        assert_eq!(staging.load_one_time_prekey(2).unwrap(), [2; 32]);
        assert_eq!(staging.next_one_time_prekey_id().unwrap(), 3);
        assert_eq!(
            staging.load_mls_actor_identity().unwrap(),
            Some((
                "ptid:alice".to_string(),
                device_id.clone(),
                b"MLS actor identity".to_vec()
            ))
        );
        assert_eq!(
            staging.load_mls_join_provider_pool().unwrap(),
            Some(b"MLS join provider pool".to_vec())
        );
        assert!(MlsKeyPackageRepository::pending_mls_key_packages(&staging)
            .unwrap()
            .is_empty());

        let connection = staging.connection().unwrap();
        for table in [
            "direct_sessions",
            "direct_skipped_message_keys",
            "direct_session_bootstraps",
            "messaging_mls_groups",
            "messaging_mls_pending_transitions",
            "messaging_mls_applied_transitions",
        ] {
            let count: i64 = connection
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                    row.get(0)
                })
                .unwrap();
            assert_eq!(count, 0, "session table {table}");
        }
        for table in [
            "messaging_prekey_bundle",
            "messaging_mls_actor_identity",
            "messaging_mls_join_provider_pool",
            "messaging_mls_key_packages",
            "messaging_mls_retired_checkpoints",
        ] {
            let count: i64 = connection
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                    row.get(0)
                })
                .unwrap();
            assert_eq!(count, 1, "continuity table {table}");
        }
    }

    #[test]
    fn recovery_reconciliation_redacts_staging_without_advancing_the_replay_head() {
        let store = MessagingStore::in_memory().unwrap();
        store
            .populate_recovery_staging(&recovery_archive())
            .unwrap();
        store
            .apply_recovery_reconciliation(&RecoveryReconciliation {
                redactions: vec![RecoveryMessageRedactionTombstone {
                    conversation_id: "restored-conversation".to_string(),
                    message_id: "restored-message".to_string(),
                    kind: "hidden_for_actor".to_string(),
                    authority_sequence: 10,
                    authority_event_hash: vec![10; 32],
                    applied_at_unix_ms: 80,
                }],
            })
            .unwrap();

        assert_eq!(
            store.authority_head("restored-conversation").unwrap(),
            (9, vec![9; 32])
        );
        assert!(store
            .conversation_message_projections("restored-conversation")
            .unwrap()
            .iter()
            .all(|message| message.message_id != "restored-message"));
        assert!(store
            .search_message_projections("restored-conversation", "restored plaintext", None, 10,)
            .unwrap()
            .is_empty());
        assert!(store
            .attachment_download_projection("attachment-1")
            .unwrap()
            .is_none());
        let connection = store.connection().unwrap();
        let tombstone: (String, i64, Vec<u8>) = connection
            .query_row(
                "SELECT kind, authority_sequence, authority_event_hash
                 FROM message_redaction_tombstones
                 WHERE conversation_id = 'restored-conversation'
                   AND message_id = 'restored-message'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(
            tombstone,
            ("hidden_for_actor".to_string(), 10, vec![10; 32])
        );
    }

    #[test]
    fn completed_download_atomically_promotes_recipient_cache_projection() {
        let store = MessagingStore::in_memory().unwrap();
        store
            .populate_recovery_staging(&recovery_archive())
            .unwrap();
        let projection = store
            .attachment_download_projection("attachment-1")
            .unwrap()
            .unwrap();
        let descriptor = projection.metadata.object.clone().unwrap();
        let descriptor_sha256 = Sha256::digest(descriptor.encode_to_vec()).to_vec();
        let transfer = AttachmentTransferRecord {
            attachment_id: "attachment-1".to_string(),
            conversation_id: projection.conversation_id,
            message_id: projection.message_id,
            authority_station_id: projection.authority_station_id,
            direction: 2,
            state: AttachmentTransferState::Transferring as i32,
            upload_id: String::new(),
            generation: 0,
            descriptor_sha256,
            completed_chunk_bitmap: completed_chunk_bitmap(descriptor.chunk_count),
            source_local_ref: String::new(),
            partial_local_ref: "/tmp/attachment-1.part".to_string(),
            object_key: projection.metadata.object_key,
            base_nonce: projection.metadata.base_nonce,
            plaintext_size: projection.metadata.plaintext_size,
            chunk_size: descriptor.chunk_size,
            attempt_count: 0,
            next_attempt_at_unix_ms: 100,
            last_error_code: 0,
            updated_at_unix_ms: 100,
        };
        store.create_attachment_transfer(&transfer).unwrap();
        store
            .complete_attachment_download(&transfer, &descriptor, "/tmp/attachment-1.cache", 101)
            .unwrap();

        let promoted = store
            .attachment_download_projection("attachment-1")
            .unwrap()
            .unwrap();
        assert_eq!(
            promoted.local_cache_path.as_deref(),
            Some("/tmp/attachment-1.cache")
        );
        assert_eq!(
            store
                .attachment_transfer("attachment-1")
                .unwrap()
                .unwrap()
                .state,
            AttachmentTransferState::Complete as i32
        );
    }

    #[test]
    fn completed_upload_becomes_fenced_sender_download_checkpoint() {
        let store = MessagingStore::in_memory().unwrap();
        store
            .populate_recovery_staging(&recovery_archive())
            .unwrap();
        let projection = store
            .attachment_download_projection("attachment-1")
            .unwrap()
            .unwrap();
        let descriptor = projection.metadata.object.as_ref().unwrap();
        let upload = AttachmentTransferRecord {
            attachment_id: projection.metadata.attachment_id.clone(),
            conversation_id: projection.conversation_id.clone(),
            message_id: projection.message_id.clone(),
            authority_station_id: projection.authority_station_id.clone(),
            direction: 1,
            state: AttachmentTransferState::Complete as i32,
            upload_id: "upload-1".to_string(),
            generation: 7,
            descriptor_sha256: Sha256::digest(descriptor.encode_to_vec()).to_vec(),
            completed_chunk_bitmap: completed_chunk_bitmap(descriptor.chunk_count),
            source_local_ref: "/tmp/completed-upload-source".to_string(),
            partial_local_ref: String::new(),
            object_key: projection.metadata.object_key.clone(),
            base_nonce: projection.metadata.base_nonce.clone(),
            plaintext_size: projection.metadata.plaintext_size,
            chunk_size: descriptor.chunk_size,
            attempt_count: 2,
            next_attempt_at_unix_ms: 0,
            last_error_code: 0,
            updated_at_unix_ms: 100,
        };
        store.create_attachment_transfer(&upload).unwrap();
        assert!(store
            .owns_attachment_source(&upload.source_local_ref)
            .unwrap());
        store
            .connection()
            .unwrap()
            .execute(
                "INSERT INTO messaging_pending_messages(
                    conversation_id, conversation_kind, message_id,
                    sender_ptid, sender_device_id, plaintext,
                    reply_to_message_id, thread_root_message_id, state,
                    attempt_count, next_attempt_at_unix_ms, last_error_code,
                    created_at_unix_ms
                 ) VALUES (
                    ?1, 2, ?2, 'ptid:alice', 'alice-device', '',
                    '', '', 'pending', 0, 0, '', 100
                 )",
                params![upload.conversation_id, upload.message_id],
            )
            .unwrap();
        let source = CompletedSenderAttachmentSource {
            attachment_id: upload.attachment_id.clone(),
            message_id: upload.message_id.clone(),
            source_local_ref: upload.source_local_ref.clone(),
            plaintext_sha256: projection.metadata.plaintext_sha256.clone(),
            local_cache_path: None,
        };
        assert_eq!(
            store
                .completed_sender_attachment_source(&upload.attachment_id)
                .unwrap(),
            Some(source.clone())
        );
        assert!(store.completed_attachment_sources().unwrap().is_empty());
        assert!(store
            .clear_completed_attachment_source(&source, "/tmp/sender-cache")
            .is_err());
        store
            .promote_completed_upload_cache(&source, "/tmp/sender-cache")
            .unwrap();
        store
            .promote_completed_upload_cache(&source, "/tmp/sender-cache")
            .unwrap();
        assert!(store
            .promote_completed_upload_cache(&source, "/tmp/other-sender-cache")
            .is_err());
        assert!(store
            .clear_completed_attachment_source(&source, "/tmp/sender-cache")
            .is_err());
        store
            .connection()
            .unwrap()
            .execute(
                "DELETE FROM messaging_pending_messages
                 WHERE conversation_id = ?1 AND message_id = ?2",
                params![upload.conversation_id, upload.message_id],
            )
            .unwrap();
        assert_eq!(
            store.completed_attachment_sources().unwrap(),
            vec![CompletedSenderAttachmentSource {
                local_cache_path: Some("/tmp/sender-cache".to_string()),
                ..source.clone()
            }]
        );
        assert_eq!(
            store
                .attachment_download_projection(&upload.attachment_id)
                .unwrap()
                .unwrap()
                .local_cache_path
                .as_deref(),
            Some("/tmp/sender-cache")
        );
        store
            .clear_completed_attachment_source(&source, "/tmp/sender-cache")
            .unwrap();
        assert!(store.completed_attachment_sources().unwrap().is_empty());
        assert!(!store
            .owns_attachment_source(&upload.source_local_ref)
            .unwrap());

        let download = AttachmentTransferRecord {
            direction: 2,
            state: AttachmentTransferState::Queued as i32,
            upload_id: String::new(),
            generation: 0,
            descriptor_sha256: vec![0; 32],
            completed_chunk_bitmap: vec![0; descriptor.chunk_count.div_ceil(8) as usize],
            source_local_ref: String::new(),
            partial_local_ref: "/tmp/sender-cache.part".to_string(),
            attempt_count: 0,
            next_attempt_at_unix_ms: 101,
            updated_at_unix_ms: 101,
            ..upload.clone()
        };
        store
            .replace_completed_upload_with_download(&download)
            .unwrap();

        assert_eq!(
            store.attachment_transfer("attachment-1").unwrap().unwrap(),
            download
        );
        assert!(store
            .replace_completed_upload_with_download(&download)
            .is_err());
    }

    #[test]
    fn failed_recovery_staging_preserves_existing_database() {
        let store = MessagingStore::in_memory().unwrap();
        persist_direct_command(&store, "keep-command", b"command", 1).unwrap();
        let mut invalid = recovery_archive();
        invalid.messages.push(invalid.messages[0].clone());
        assert!(store.populate_recovery_staging(&invalid).is_err());
        assert_eq!(
            store.next_command(1).unwrap().unwrap().command_id,
            "keep-command"
        );
        let connection = store.connection().unwrap();
        let restored_count: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM messaging_message_projections",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(restored_count, 0);
    }

    #[test]
    fn retention_prunes_only_durable_old_projection_and_advances_verified_floor() {
        let store = MessagingStore::in_memory().unwrap();
        let scope = ChatStorageScope {
            station_peer_id: "station-five".to_string(),
            actor_ptid: "ptid:alice".to_string(),
            device_id: "alice-device".to_string(),
        };
        let now = 40 * 24 * 60 * 60 * 1_000_i64;
        let connection = store.connection().unwrap();
        connection
            .execute(
                "INSERT INTO messaging_device_identity(
                    id, ptid, device_id, device_signing_seed,
                    actor_identity_public_key, actor_identity_key_fingerprint,
                    device_signing_public_key, actor_cross_signature,
                    signing_key_id, profile_version
                 ) VALUES(1, ?1, ?2, ?3, ?3, ?3, ?3, ?4, 'key-1', 1)",
                params![
                    scope.actor_ptid,
                    scope.device_id,
                    [3_u8; 32].as_slice(),
                    [4_u8; 64].as_slice()
                ],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO messaging_conversations(
                    conversation_id, authority_station_id, federation_id,
                    kind, name, owner_ptid, membership_epoch, mls_epoch,
                    active, updated_at_unix_ms
                 ) VALUES('conversation-1', 'authority-five', 'federation-1',
                          1, 'Alice', 'ptid:alice', 1, 0, 1, ?1)",
                params![now],
            )
            .unwrap();
        for (sequence, committed_at) in [(1_i64, 1_i64), (2_i64, now - 1), (3_i64, 2_i64)] {
            let event_id = format!("event-{sequence}");
            let message_id = format!("message-{sequence}");
            let event_hash = [sequence as u8; 32];
            connection
                .execute(
                    "INSERT INTO messaging_message_projections(
                        conversation_id, event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext,
                        delivery_state, committed_at_unix_ms
                     ) VALUES('conversation-1', ?1, ?2, ?3,
                              'ptid:bob', 'bob-device', ?3, 'consumed', ?4)",
                    params![event_id, sequence, message_id, committed_at],
                )
                .unwrap();
            connection
                .execute(
                    "INSERT INTO messaging_authority_events(
                        conversation_id, event_id, event_sequence,
                        event_hash, committed_at_unix_ms
                     ) VALUES('conversation-1', ?1, ?2, ?3, ?4)",
                    params![event_id, sequence, event_hash.as_slice(), committed_at],
                )
                .unwrap();
            connection
                .execute(
                    "INSERT INTO messaging_consumption_markers(
                        item_id, event_id, conversation_id,
                        payload_sha256, consumed_at_unix_ms
                     ) VALUES(?1, ?2, 'conversation-1', ?3, ?4)",
                    params![
                        format!("item-{sequence}"),
                        event_id,
                        [8_u8; 32].as_slice(),
                        committed_at,
                    ],
                )
                .unwrap();
        }
        connection
            .execute(
                "INSERT INTO messaging_attachment_transfers(
                    attachment_id, conversation_id, message_id,
                    authority_station_id, direction, state, upload_id,
                    generation, descriptor_sha256, completed_chunk_bitmap,
                    source_local_ref, partial_local_ref, object_key, base_nonce,
                    plaintext_size, chunk_size, attempt_count,
                    next_attempt_at_unix_ms, last_error_code, updated_at_unix_ms
                 ) VALUES('attachment-terminal', 'conversation-1', 'message-1',
                          'authority-five', 1, ?1, 'upload-1', 1, ?2, X'',
                          '', '', ?2, ?3, 1, 1, 0, 0, 0, ?4)",
                params![
                    AttachmentTransferState::Cancelled as i32,
                    [9_u8; 32].as_slice(),
                    [5_u8; 12].as_slice(),
                    now,
                ],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO messaging_pending_messages(
                    conversation_id, conversation_kind, message_id,
                    sender_ptid, sender_device_id, plaintext, state,
                    attempt_count, next_attempt_at_unix_ms, last_error_code,
                    created_at_unix_ms
                 ) VALUES(
                    'conversation-1', 1, 'message-1',
                    'ptid:alice', 'alice-device', 'message-1',
                    'accepted', 1, 0, '', 1
                 )",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO messaging_receipt_outbox(
                    receipt_id, event_id, receipt_bytes, state,
                    created_at_unix_ms
                 ) VALUES(
                    'device-consumed:item-1', 'event-1', X'01',
                    'submitted', 1
                 )",
                [],
            )
            .unwrap();
        connection
            .execute_batch(
                "INSERT INTO messaging_local_commands(
                    command_id, conversation_id, command_bytes, state,
                    created_at_unix_ms
                 ) VALUES
                    ('command-superseded', 'conversation-1', X'01', 'superseded', 1),
                    ('command-failed', 'conversation-1', X'02', 'failed', 1);
                 INSERT INTO messaging_command_attempts(
                    command_id, conversation_id, message_id,
                    delivery_plan_sha256, state, created_at_unix_ms
                 ) VALUES
                    ('command-superseded', 'conversation-1', 'message-1',
                     zeroblob(32), 'superseded', 1),
                    ('command-failed', 'conversation-1', 'message-1',
                     zeroblob(32), 'failed', 1);",
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO messaging_authority_heads(
                    conversation_id, event_sequence, event_hash, updated_at_unix_ms
                 ) VALUES('conversation-1', 3, ?1, ?2)",
                params![[3_u8; 32].as_slice(), now],
            )
            .unwrap();
        drop(connection);

        let progress = messaging_core::storage_governance::retention::apply_retention(
            &store,
            messaging_core::storage_governance::retention::RetentionApplyInput {
                scope: scope.clone(),
                scope_revision: "scope-1".to_string(),
                retention_preset: ChatRetentionPreset::ChatRetentionPreset30Days as i32,
                physical_bytes_before: 1_024,
                now_unix_ms: now,
            },
        )
        .unwrap();

        assert_eq!(progress.commit.pruned_projection_count, 1);
        assert_eq!(
            progress.commit.operation.state,
            ChatStorageOperationState::Compacting
        );
        assert!(store
            .message_projection("conversation-1", "message-1")
            .unwrap()
            .is_none());
        assert!(store
            .message_projection("conversation-1", "message-2")
            .unwrap()
            .is_some());
        assert!(store
            .message_projection("conversation-1", "message-3")
            .unwrap()
            .is_some());
        assert!(store
            .conversation_message_projections("conversation-1")
            .unwrap()
            .iter()
            .all(|message| message.message_id != "message-1"));
        let connection = store.connection().unwrap();
        let terminal_transfer_count: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM messaging_attachment_transfers
                 WHERE attachment_id = 'attachment-terminal'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        drop(connection);
        assert_eq!(terminal_transfer_count, 0);
        let resume = store
            .load_resumable_retention(&scope, "scope-1")
            .unwrap()
            .unwrap();
        assert_eq!(
            resume.operation.operation_id,
            progress.commit.operation.operation_id
        );
        assert_eq!(
            resume.policy.retention_preset,
            ChatRetentionPreset::ChatRetentionPreset30Days as i32
        );
        let floor = store.load_retention_floors(&scope).unwrap();
        assert_eq!(floor.len(), 1);
        assert_eq!(floor[0].pruned_through_sequence, 1);
        assert_eq!(floor[0].authority_event_hash, [1; 32]);
        assert_eq!(
            store
                .conversation_message_page("conversation-1", Some(2), 50)
                .unwrap()
                .messages
                .len(),
            0
        );
    }

    #[test]
    fn rejected_delivery_receipt_leaves_pending_head() {
        let store = MessagingStore::in_memory().unwrap();
        store
            .connection()
            .unwrap()
            .execute(
                "INSERT INTO messaging_receipt_outbox(
                    receipt_id, event_id, receipt_bytes, state, created_at_unix_ms
                 ) VALUES ('device-consumed:item-1', 'event-1', X'01', 'pending', 100)",
                [],
            )
            .unwrap();
        assert!(store.next_delivery_receipt().unwrap().is_some());

        store
            .mark_delivery_receipt_rejected("device-consumed:item-1", &[1u8], "http_409")
            .unwrap();

        // A permanently rejected receipt must not block the FIFO head: the
        // pending queue is empty while the row is retained for audit.
        assert!(store.next_delivery_receipt().unwrap().is_none());
        let (state, code): (String, String) = store
            .connection()
            .unwrap()
            .query_row(
                "SELECT state, last_error_code FROM messaging_receipt_outbox WHERE receipt_id = 'device-consumed:item-1'",
                [],
                |row| Ok((row.get(0).unwrap(), row.get(1).unwrap())),
            )
            .unwrap();
        assert_eq!(state, "rejected");
        assert_eq!(code, "http_409");

        // A newer pending receipt now dispatches.
        store
            .connection()
            .unwrap()
            .execute(
                "INSERT INTO messaging_receipt_outbox(
                    receipt_id, event_id, receipt_bytes, state, created_at_unix_ms
                 ) VALUES ('device-consumed:item-2', 'event-2', X'02', 'pending', 200)",
                [],
            )
            .unwrap();
        let next = store.next_delivery_receipt().unwrap().unwrap();
        assert_eq!(next.receipt_id, "device-consumed:item-2");
    }

    /// Insert a conversation, one committed message projection, and its
    /// generation-2 segmented FTS row — mirroring the production write path.
    fn insert_generation_two_message(
        store: &MessagingStore,
        conversation_id: &str,
        event_id: &str,
        sequence: i64,
        message_id: &str,
        plaintext: &str,
        attachment_filenames: &str,
        committed_at_unix_ms: i64,
    ) {
        let connection = store.connection().unwrap();
        connection
            .execute(
                "INSERT INTO messaging_conversations(
                    conversation_id, authority_station_id, federation_id, kind, name,
                    owner_ptid, membership_epoch, mls_epoch, active, updated_at_unix_ms
                 ) VALUES (?1, '', '', 1, ?2, 'ptid:alice', 0, 0, 1, ?3)",
                params![conversation_id, conversation_id, committed_at_unix_ms],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO messaging_message_projections(
                    conversation_id, event_id, event_sequence, message_id,
                    sender_ptid, sender_device_id, plaintext, delivery_state,
                    committed_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4, 'ptid:alice', 'alice-device', ?5, 'consumed', ?6)",
                params![
                    conversation_id,
                    event_id,
                    sequence,
                    message_id,
                    plaintext,
                    committed_at_unix_ms
                ],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO messaging_message_search_fts(
                    conversation_id, message_id, plaintext, attachment_filenames
                 ) VALUES (?1, ?2, ?3, ?4)",
                params![
                    conversation_id,
                    message_id,
                    fts_index_text(plaintext),
                    fts_index_text(attachment_filenames)
                ],
            )
            .unwrap();
    }

    #[test]
    fn search_fts_cjk_probe_finds_short_terms_across_conversations() {
        let store = MessagingStore::in_memory().unwrap();
        insert_generation_two_message(
            &store,
            "conversation-hike",
            "event-1",
            1,
            "message-hike",
            "这个周六徒步改到早上八点集合，林场北门",
            "",
            100,
        );
        insert_generation_two_message(
            &store,
            "conversation-vlog",
            "event-2",
            1,
            "message-vlog",
            "雨崩三天两夜徒步 vlog 剪好了",
            "林场日出.jpg",
            200,
        );

        // Two-character CJK term that the legacy quoted-phrase query missed.
        let hits = store
            .search_message_hits(None, "徒步", 20)
            .expect("cross-conversation CJK search");
        assert_eq!(hits.len(), 2, "both conversations match the bigram");

        // Cross-conversation scope stays time ordered.
        assert_eq!(hits[0].message_id, "message-vlog");

        // Scoping to one conversation narrows to its message.
        let scoped = store
            .search_message_hits(Some("conversation-hike"), "徒步", 20)
            .unwrap();
        assert_eq!(scoped.len(), 1);
        assert_eq!(scoped[0].message_id, "message-hike");

        // A different bigram appearing in only one message.
        let thursday = store.search_message_hits(None, "早上", 20).unwrap();
        assert_eq!(thursday.len(), 1);
        assert_eq!(thursday[0].conversation_id, "conversation-hike");

        // Attachment filename (CJK + latin suffix) is searchable.
        let by_attachment = store.search_message_hits(None, "林场", 20).unwrap();
        assert_eq!(by_attachment.len(), 2);
        let jpg = store.search_message_hits(None, "jpg", 20).unwrap();
        assert_eq!(jpg.len(), 1);
        assert_eq!(jpg[0].message_id, "message-vlog");

        // Hidden/retracted rows never surface.
        store
            .connection()
            .unwrap()
            .execute(
                "UPDATE messaging_message_projections SET hidden_for_actor = 1
                 WHERE message_id = 'message-vlog'",
                [],
            )
            .unwrap();
        assert!(store.search_message_hits(None, "徒步", 20).unwrap().len() == 1);
    }

    #[test]
    fn search_pages_cover_more_than_one_hundred_equal_timestamp_hits_without_repetition() {
        let store = MessagingStore::in_memory().unwrap();
        for n in 0..120 {
            insert_generation_two_message(
                &store,
                &format!("conversation-{n:03}"),
                &format!("event-{n:03}"),
                1,
                &format!("message-{n:03}"),
                "完整分页 corpus",
                "",
                100,
            );
        }
        let first = store
            .search_message_hits_page(None, "分页", None, 101)
            .unwrap();
        assert_eq!(first.len(), 101);
        let boundary = &first[99];
        let second = store
            .search_message_hits_page(
                None,
                "分页",
                Some((
                    boundary.committed_at_unix_ms,
                    &boundary.message_id,
                    &boundary.conversation_id,
                )),
                101,
            )
            .unwrap();
        assert_eq!(second.len(), 20);
        let ids = first[..100]
            .iter()
            .chain(&second)
            .map(|hit| (&hit.conversation_id, &hit.message_id))
            .collect::<HashSet<_>>();
        assert_eq!(ids.len(), 120);
    }

    #[test]
    fn search_kana_punctuation_never_becomes_an_empty_required_fts_phrase() {
        let store = MessagingStore::in_memory().unwrap();
        insert_generation_two_message(
            &store,
            "kana",
            "kana-event",
            1,
            "kana-message",
            "ア・イ",
            "",
            100,
        );
        let hits = store.search_message_hits(None, "ア・イ", 20).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].plaintext, "ア・イ");
    }

    #[test]
    fn search_device_e2ee_page_excludes_service_plaintext_before_limiting() {
        let store = MessagingStore::in_memory().unwrap();
        insert_generation_two_message(
            &store,
            "normal",
            "event-normal",
            1,
            "message-normal",
            "设备消息",
            "",
            100,
        );
        insert_generation_two_message(
            &store,
            "service",
            "event-service",
            1,
            "message-service",
            "设备消息",
            "",
            200,
        );
        store
            .connection()
            .unwrap()
            .execute(
                "INSERT INTO messaging_service_messages
             (conversation_id, event_id, event_sequence, message_id, sender_ptid,
              sender_device_id, fallback_text, committed_at_unix_ms)
             VALUES ('service', 'event-service', 1, 'message-service',
                     'ptid:service', 'service', '设备消息', 200)",
                [],
            )
            .unwrap();
        let hits = store
            .search_message_hits_page(None, "设备消息", None, 1)
            .unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].message_id, "message-normal");
    }
}
